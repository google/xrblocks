import {Script} from '../core/Script.js';

import {CategoryVolumes} from './CategoryVolumes';

const DEFAULT_SCHEDULE_AHEAD_TIME = 1.0;

export interface AudioPlayerOptions {
  sampleRate?: number;
  channelCount?: number;
  category?: string;
}

export type AudioPlayerState =
  | {kind: 'idle'}
  | {
      kind: 'initializing';
      generation: number;
      audioContext: AudioContext;
      gainNode: GainNode;
      resumePromise: Promise<void>;
    }
  | {
      kind: 'ready';
      generation: number;
      audioContext: AudioContext;
      gainNode: GainNode;
      activeSources: Set<AudioBufferSourceNode>;
      nextStartTime: number;
    }
  | {kind: 'disposed'};

export class AudioPlayer extends Script {
  private options: AudioPlayerOptions = {};
  private state: AudioPlayerState = {kind: 'idle'};
  private contextGeneration = 0;
  private playbackGeneration = 0;
  private audioQueue: AudioBuffer[] = [];
  private categoryVolumes?: CategoryVolumes;
  private volume = 1.0;
  private category = 'speech';
  scheduleAheadTime = DEFAULT_SCHEDULE_AHEAD_TIME;

  constructor(options: AudioPlayerOptions = {}) {
    super();
    this.options = {sampleRate: 24000, channelCount: 1, ...options};
    if (options.category) {
      this.category = options.category;
    }
  }

  getState(): AudioPlayerState['kind'] {
    return this.state.kind;
  }

  getSampleRate(): number {
    return this.options.sampleRate ?? 24000;
  }

  setSampleRate(sampleRate: number) {
    if (this.options.sampleRate === sampleRate) return;
    this.options.sampleRate = sampleRate;
    if (this.state.kind === 'initializing' || this.state.kind === 'ready') {
      this.stop();
    }
  }

  /**
   * Sets the CategoryVolumes instance for this player to respect
   * master/category volumes
   */
  setCategoryVolumes(categoryVolumes: CategoryVolumes) {
    this.categoryVolumes = categoryVolumes;
    this.updateGainNodeVolume();
  }

  /**
   * Sets the specific volume for this player (0.0 to 1.0)
   */
  setVolume(level: number) {
    this.volume = Math.max(0, Math.min(1, level));
    this.updateGainNodeVolume();
  }

  /**
   * Updates the gain node volume based on category volumes
   * Public so CoreSound can update it when master volume changes
   */
  updateGainNodeVolume() {
    if (this.state.kind !== 'initializing' && this.state.kind !== 'ready') {
      return;
    }
    const {gainNode} = this.state;
    if (this.categoryVolumes) {
      const effectiveVolume = this.categoryVolumes.getEffectiveVolume(
        this.category,
        this.volume
      );
      gainNode.gain.value = effectiveVolume;
    } else {
      gainNode.gain.value = this.volume;
    }
  }

  async initializeAudioContext(): Promise<void> {
    if (this.state.kind === 'disposed') return;

    if (this.state.kind === 'initializing') {
      await this.state.resumePromise;
      return;
    }

    if (this.state.kind === 'ready') {
      const {audioContext, generation} = this.state;
      if (audioContext.state === 'suspended') {
        await audioContext.resume();
        if (
          this.state.kind !== 'ready' ||
          this.state.generation !== generation
        ) {
          return;
        }
      }
      return;
    }

    const generation = ++this.contextGeneration;
    const audioContext = new AudioContext({
      sampleRate: this.options.sampleRate,
    });
    const gainNode = audioContext.createGain();
    gainNode.connect(audioContext.destination);

    if (audioContext.state === 'suspended') {
      const resumePromise = audioContext
        .resume()
        .then(() => {
          if (
            this.state.kind === 'initializing' &&
            this.state.generation === generation
          ) {
            this.state = {
              kind: 'ready',
              generation,
              audioContext,
              gainNode,
              activeSources: new Set(),
              nextStartTime: audioContext.currentTime,
            };
            this.updateGainNodeVolume();
          } else if (audioContext.state !== 'closed') {
            audioContext.close();
          }
        })
        .catch((error) => {
          if (
            this.state.kind === 'initializing' &&
            this.state.generation === generation
          ) {
            if (audioContext.state !== 'closed') {
              audioContext.close();
            }
            this.state = {kind: 'idle'};
          }
          throw error;
        });

      this.state = {
        kind: 'initializing',
        generation,
        audioContext,
        gainNode,
        resumePromise,
      };
      this.updateGainNodeVolume();
      await resumePromise;
      return;
    }

    this.state = {
      kind: 'ready',
      generation,
      audioContext,
      gainNode,
      activeSources: new Set(),
      nextStartTime: audioContext.currentTime,
    };
    this.updateGainNodeVolume();
  }

  async playAudioChunk(base64AudioData: string) {
    if (!base64AudioData || this.state.kind === 'disposed') return;

    const playbackGeneration = this.playbackGeneration;
    await this.initializeAudioContext();

    if (
      this.state.kind !== 'ready' ||
      this.playbackGeneration !== playbackGeneration
    ) {
      return;
    }

    const arrayBuffer = this.base64ToArrayBuffer(base64AudioData);
    const frameCount = Math.floor(arrayBuffer.byteLength / 2);
    if (frameCount === 0) return;

    const audioBuffer = this.state.audioContext.createBuffer(
      this.options.channelCount!,
      frameCount,
      this.options.sampleRate!
    );

    const channelData = audioBuffer.getChannelData(0);
    const int16View = new Int16Array(arrayBuffer, 0, frameCount);

    for (let i = 0; i < int16View.length; i++) {
      channelData[i] = int16View[i] / 32768.0;
    }

    this.audioQueue.push(audioBuffer);
    this.scheduleAudioBuffers();
  }

  private scheduleAudioBuffers() {
    if (this.state.kind !== 'ready') return;
    const readyState = this.state;
    const playbackGeneration = this.playbackGeneration;

    while (
      this.audioQueue.length > 0 &&
      readyState.nextStartTime <=
        readyState.audioContext.currentTime + this.scheduleAheadTime
    ) {
      const audioBuffer = this.audioQueue.shift()!;
      const currentTime = readyState.audioContext.currentTime;
      const startTime = Math.max(readyState.nextStartTime, currentTime);

      const source = readyState.audioContext.createBufferSource();
      source.buffer = audioBuffer;

      // Connect through gain node for volume control
      source.connect(readyState.gainNode);
      readyState.activeSources.add(source);
      source.onended = () => {
        readyState.activeSources.delete(source);
        source.disconnect();
        if (
          this.state === readyState &&
          this.playbackGeneration === playbackGeneration
        ) {
          this.scheduleAudioBuffers();
        }
      };

      // Start playback
      source.start(startTime);

      readyState.nextStartTime = startTime + audioBuffer.duration;
    }
  }

  private stopActiveSources(activeSources: Set<AudioBufferSourceNode>) {
    for (const source of activeSources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ignore if source already ended or was never started
      }
      source.disconnect();
    }
    activeSources.clear();
  }

  clearQueue() {
    this.playbackGeneration++;
    this.audioQueue = [];
    if (this.state.kind === 'ready') {
      this.stopActiveSources(this.state.activeSources);
      this.state.nextStartTime = this.state.audioContext.currentTime;
    }
  }

  getIsPlaying(): boolean {
    if (this.state.kind !== 'ready') return false;
    return (
      this.state.activeSources.size > 0 ||
      this.state.nextStartTime > this.state.audioContext.currentTime
    );
  }

  getQueueLength() {
    return this.audioQueue.length;
  }

  base64ToArrayBuffer(base64: string) {
    const binaryString = atob(base64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
  }

  stop() {
    if (this.state.kind === 'idle' || this.state.kind === 'disposed') {
      return;
    }
    this.playbackGeneration++;
    this.contextGeneration++;
    this.audioQueue = [];
    if (this.state.kind === 'ready') {
      this.stopActiveSources(this.state.activeSources);
      if (this.state.audioContext.state !== 'closed') {
        this.state.audioContext.close();
      }
    } else if (this.state.kind === 'initializing') {
      if (this.state.audioContext.state !== 'closed') {
        this.state.audioContext.close();
      }
    }
    this.state = {kind: 'idle'};
  }

  static isSupported() {
    return !!('AudioContext' in window);
  }

  override dispose() {
    if (this.state.kind === 'disposed') return;
    this.stop();
    this.state = {kind: 'disposed'};
    super.dispose();
  }
}
