import {Script} from '../core/Script.js';

interface SoundPresetTone {
  frequency: number;
  duration: number;
  waveformType: OscillatorType;
  delay?: number;
}

/**
 * Defines common UI sound presets with their default parameters.
 * Each preset specifies frequency, duration, and waveform type.
 */
export const SOUND_PRESETS = {
  BEEP: {frequency: 1000, duration: 0.07, waveformType: 'sine'},
  CLICK: [
    {frequency: 1500, duration: 0.02, waveformType: 'triangle', delay: 0},
  ],
  ACTIVATE: [
    {frequency: 800, duration: 0.05, waveformType: 'sine', delay: 0},
    {frequency: 1200, duration: 0.07, waveformType: 'sine', delay: 50},
  ],
  DEACTIVATE: [
    {frequency: 1200, duration: 0.05, waveformType: 'sine', delay: 0},
    {frequency: 800, duration: 0.07, waveformType: 'sine', delay: 50},
  ],
} as const;

export type SoundSynthesizerState =
  | {kind: 'idle'}
  | {kind: 'ready'; audioContext: AudioContext}
  | {kind: 'disposed'};

export class SoundSynthesizer extends Script {
  private state: SoundSynthesizerState = {kind: 'idle'};
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  debug = false;

  get audioContext(): AudioContext | undefined {
    return this.state.kind === 'ready' ? this.state.audioContext : undefined;
  }

  get isInitialized(): boolean {
    return this.state.kind === 'ready';
  }

  /**
   * Initializes the AudioContext.
   */
  private _initAudioContext(): AudioContext | undefined {
    if (this.state.kind === 'disposed') {
      return undefined;
    }
    if (this.state.kind === 'idle') {
      const audioContext = new AudioContext();
      this.state = {kind: 'ready', audioContext};
      if (this.debug) {
        console.log('SoundSynthesizer: AudioContext initialized.');
      }
    }
    return this.state.audioContext;
  }

  /**
   * Plays a single tone with specified parameters.
   * @param frequency - The frequency of the tone in Hz.
   * @param duration - The duration of the tone in seconds.
   * @param volume - The volume of the tone (0.0 to 1.0).
   * @param waveformType - The type of waveform ('sine', 'square', 'sawtooth',
   *     'triangle').
   */
  playTone(
    frequency: number,
    duration: number,
    volume: number,
    waveformType: OscillatorType
  ) {
    if (this.state.kind === 'disposed') {
      return;
    }
    const audioContext = this._initAudioContext(); // Initialize context on first interaction

    if (!audioContext) {
      console.error(
        'SoundSynthesizer: AudioContext not available. Cannot play tone.'
      );
      return;
    }

    const oscillator = audioContext.createOscillator();
    oscillator.type = waveformType;
    oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
    const gainNode = audioContext.createGain();
    gainNode.gain.setValueAtTime(volume, audioContext.currentTime);
    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    oscillator.start();

    // Stop the sound after the specified duration with a slight fade out to
    // prevent clicks
    const stopTime = audioContext.currentTime + duration;
    const fadeOutTime = Math.max(0.01, duration * 0.1); // Fade out over 10% of duration, min 0.01s

    gainNode.gain.exponentialRampToValueAtTime(0.00001, stopTime - fadeOutTime);
    oscillator.stop(stopTime);
  }

  /**
   * Plays a predefined sound preset.
   * @param presetName - The name of the preset (e.g., 'BEEP', 'CLICK',
   *     'ACTIVATE', 'DEACTIVATE').
   * @param volume - The volume for the preset (overrides default
   *     if present, otherwise uses this).
   */
  playPresetTone(presetName: keyof typeof SOUND_PRESETS, volume = 0.5) {
    if (this.state.kind === 'disposed') {
      return;
    }
    const preset = SOUND_PRESETS[presetName];

    if (!preset) {
      console.warn(`SoundSynthesizer: Preset '${presetName}' not found.`);
      return;
    }

    // Handle single tone presets
    if (!Array.isArray(preset)) {
      const tone = preset as SoundPresetTone;
      this.playTone(tone.frequency, tone.duration, volume, tone.waveformType);
    } else {
      // Handle multi-tone sequences
      preset.forEach((toneConfig) => {
        const timerId = setTimeout(() => {
          this.pendingTimers.delete(timerId);
          if (this.state.kind === 'disposed') {
            return;
          }
          this.playTone(
            toneConfig.frequency,
            toneConfig.duration,
            volume,
            toneConfig.waveformType
          );
        }, toneConfig.delay || 0);
        this.pendingTimers.add(timerId);
      });
    }
  }

  override dispose() {
    if (this.state.kind === 'disposed') {
      return;
    }
    for (const timerId of this.pendingTimers) {
      clearTimeout(timerId);
    }
    this.pendingTimers.clear();
    if (
      this.state.kind === 'ready' &&
      this.state.audioContext.state !== 'closed'
    ) {
      this.state.audioContext.close();
    }
    this.state = {kind: 'disposed'};
    super.dispose();
  }
}
