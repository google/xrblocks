import {AI} from '../ai/AI';
import {Registry} from '../core/components/Registry';
import {Script} from '../core/Script.js';

export interface AudioListenerOptions {
  sampleRate?: number;
  channelCount?: number;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}

export type AudioListenerState =
  | {kind: 'idle'}
  | {kind: 'starting'; generation: number; promise: Promise<void>}
  | {
      kind: 'capturing';
      generation: number;
      stream: MediaStream;
      audioContext: AudioContext;
      sourceNode: MediaStreamAudioSourceNode;
      processorNode: AudioWorkletNode;
    }
  | {kind: 'disposed'};

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export class AudioListener extends Script {
  static dependencies = {registry: Registry};
  private options: AudioListenerOptions;
  private state: AudioListenerState = {kind: 'idle'};
  private generation = 0;
  private latestAudioBuffer: ArrayBuffer | null = null;
  private accumulatedChunks: ArrayBuffer[] = [];
  private isAccumulating = false;
  private registry!: Registry;
  aiService?: AI;
  private onAudioData?: (audioBuffer: ArrayBuffer) => void;
  private onError?: (error: Error) => void;

  constructor(options: AudioListenerOptions = {}) {
    super();
    this.options = {
      sampleRate: 16000,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...options,
    };
  }

  get audioContext(): AudioContext | undefined {
    return this.state.kind === 'capturing'
      ? this.state.audioContext
      : undefined;
  }

  getState(): AudioListenerState['kind'] {
    return this.state.kind;
  }

  /**
   * Init the AudioListener.
   */
  init({registry}: {registry: Registry}) {
    this.registry = registry;
  }

  startCapture(
    callbacks: {
      onAudioData?: (audioBuffer: ArrayBuffer) => void;
      onError?: (error: Error) => void;
      accumulate?: boolean;
    } = {}
  ): Promise<void> {
    if (this.state.kind === 'capturing' || this.state.kind === 'disposed') {
      return Promise.resolve();
    }
    if (this.state.kind === 'starting') {
      return this.state.promise;
    }

    this.onAudioData = callbacks.onAudioData;
    this.onError = callbacks.onError;
    this.isAccumulating = callbacks.accumulate || false;

    if (this.isAccumulating) {
      this.accumulatedChunks = [];
    }

    const generation = ++this.generation;
    const promise = this.setupAudioCapture(generation);
    this.state = {kind: 'starting', generation, promise};
    return promise;
  }

  stopCapture() {
    if (this.state.kind === 'idle' || this.state.kind === 'disposed') {
      return;
    }
    this.generation++;
    if (this.state.kind === 'capturing') {
      this.releaseResources(
        this.state.stream,
        this.state.audioContext,
        this.state.sourceNode,
        this.state.processorNode
      );
    }
    this.resetStateData();
    this.state = {kind: 'idle'};
  }

  private isStaleStart(generation: number): boolean {
    return (
      this.state.kind !== 'starting' || this.state.generation !== generation
    );
  }

  private releaseResources(
    stream?: MediaStream,
    audioContext?: AudioContext,
    sourceNode?: MediaStreamAudioSourceNode,
    processorNode?: AudioWorkletNode
  ) {
    if (processorNode) {
      processorNode.port.onmessage = null;
      processorNode.disconnect();
    }
    sourceNode?.disconnect();
    if (audioContext && audioContext.state !== 'closed') {
      audioContext.close();
    }
    stream?.getTracks().forEach((track) => track.stop());
  }

  private resetStateData() {
    this.onAudioData = undefined;
    this.onError = undefined;
    this.latestAudioBuffer = null;
    this.accumulatedChunks = [];
    this.isAccumulating = false;
    this.aiService = undefined;
  }

  private async setupAudioCapture(generation: number): Promise<void> {
    let stream: MediaStream | undefined;
    let audioContext: AudioContext | undefined;
    let sourceNode: MediaStreamAudioSourceNode | undefined;
    let processorNode: AudioWorkletNode | undefined;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: this.options.echoCancellation,
          noiseSuppression: this.options.noiseSuppression,
          autoGainControl: this.options.autoGainControl,
        },
        video: false,
      });

      if (this.isStaleStart(generation)) {
        this.releaseResources(stream);
        return;
      }

      const actualSampleRate = stream
        .getAudioTracks()[0]
        ?.getSettings().sampleRate;
      audioContext = new AudioContext({sampleRate: actualSampleRate});
      await this.setupAudioWorklet(audioContext);

      if (this.isStaleStart(generation)) {
        this.releaseResources(stream, audioContext);
        return;
      }

      sourceNode = audioContext.createMediaStreamSource(stream);
      processorNode = new AudioWorkletNode(
        audioContext,
        'audio-capture-processor'
      );

      processorNode.port.onmessage = (event) => {
        if (
          this.state.kind !== 'capturing' ||
          this.state.generation !== generation
        ) {
          return;
        }
        if (event.data.type === 'audioData') {
          this.latestAudioBuffer = event.data.data;

          // Accumulate chunks if requested
          if (this.isAccumulating) {
            this.accumulatedChunks.push(event.data.data);
          }

          this.onAudioData?.(event.data.data);
          this.streamToAI(event.data.data);
        }
      };

      // Check if the AudioContext is running, resume if necessary
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      if (this.isStaleStart(generation)) {
        this.releaseResources(stream, audioContext, sourceNode, processorNode);
        return;
      }

      sourceNode.connect(processorNode);
      this.state = {
        kind: 'capturing',
        generation,
        stream,
        audioContext,
        sourceNode,
        processorNode,
      };
    } catch (error) {
      this.releaseResources(stream, audioContext, sourceNode, processorNode);
      if (!this.isStaleStart(generation)) {
        console.error('Failed to start audio capture:', error);
        this.onError?.(error as Error);
        this.resetStateData();
        this.state = {kind: 'idle'};
      }
    }
  }

  private async setupAudioWorklet(audioContext: AudioContext) {
    const processorCode = `
      class AudioCaptureProcessor extends AudioWorkletProcessor {
        process(inputs, outputs, parameters) {
          const input = inputs[0];
          if (input && input[0]) {
            const inputData = input[0];
            const pcmData = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) {
              pcmData[i] = Math.max(-32768, Math.min(32767, inputData[i] * 32768));
            }
            this.port.postMessage({type: 'audioData', data: pcmData.buffer});
          }
          return true;
        }
      }
      registerProcessor('audio-capture-processor', AudioCaptureProcessor);
    `;

    const blob = new Blob([processorCode], {type: 'application/javascript'});
    const processorURL = URL.createObjectURL(blob);
    try {
      await audioContext.audioWorklet.addModule(processorURL);
    } finally {
      URL.revokeObjectURL(processorURL);
    }
  }

  streamToAI(audioBuffer: ArrayBuffer) {
    if (this.state.kind !== 'capturing' || !this.aiService?.sendRealtimeInput) {
      return;
    }
    const base64Audio = arrayBufferToBase64(audioBuffer);
    const actualSampleRate =
      this.state.audioContext.sampleRate || this.options.sampleRate;
    this.aiService.sendRealtimeInput({
      audio: {
        data: base64Audio,
        mimeType: `audio/pcm;rate=${actualSampleRate}`,
      },
    });
  }

  setAIStreaming(enabled: boolean) {
    if (this.state.kind === 'disposed') return;
    this.aiService = enabled ? this.registry?.get(AI) : undefined;
  }

  cleanup() {
    this.stopCapture();
  }

  static isSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  getIsCapturing() {
    return this.state.kind === 'capturing';
  }

  getLatestAudioBuffer() {
    return this.latestAudioBuffer;
  }

  clearLatestAudioBuffer() {
    this.latestAudioBuffer = null;
  }

  /**
   * Gets all accumulated audio chunks as a single combined buffer
   */
  getAccumulatedBuffer(): ArrayBuffer | null {
    if (this.accumulatedChunks.length === 0) return null;

    const totalLength = this.accumulatedChunks.reduce(
      (sum, chunk) => sum + chunk.byteLength,
      0
    );
    const combined = new ArrayBuffer(totalLength);
    const combinedArray = new Uint8Array(combined);

    let offset = 0;
    for (const chunk of this.accumulatedChunks) {
      combinedArray.set(new Uint8Array(chunk), offset);
      offset += chunk.byteLength;
    }

    return combined;
  }

  /**
   * Clears accumulated chunks
   */
  clearAccumulatedBuffer() {
    this.accumulatedChunks = [];
  }

  /**
   * Gets the number of accumulated chunks
   */
  getAccumulatedChunkCount(): number {
    return this.accumulatedChunks.length;
  }

  override dispose() {
    if (this.state.kind === 'disposed') return;
    this.generation++;
    if (this.state.kind === 'capturing') {
      this.releaseResources(
        this.state.stream,
        this.state.audioContext,
        this.state.sourceNode,
        this.state.processorNode
      );
    }
    this.resetStateData();
    this.state = {kind: 'disposed'};
    super.dispose();
  }
}
