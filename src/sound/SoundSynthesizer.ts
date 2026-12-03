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

const MIN_FADE_OUT_GAIN = 0.00001;

export class SoundSynthesizer extends Script {
  audioContext?: AudioContext;
  isInitialized = false;
  debug = false;

  /**
   * Initializes the AudioContext.
   */
  private _initAudioContext() {
    if (!this.isInitialized) {
      this.audioContext = new AudioContext();
      this.isInitialized = true;
      if (this.debug) {
        console.log('SoundSynthesizer: AudioContext initialized.');
      }
    }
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
    this._initAudioContext(); // Initialize context on first interaction

    if (!this.audioContext) {
      console.error(
        'SoundSynthesizer: AudioContext not available. Cannot play tone.'
      );
      return;
    }

    if (
      !Number.isFinite(frequency) ||
      !Number.isFinite(duration) ||
      !Number.isFinite(volume) ||
      duration <= 0
    ) {
      return;
    }

    const now = Math.max(0, this.audioContext.currentTime);
    const stopTime = now + duration;
    const safeVolume = Math.max(0, volume);

    const oscillator = this.audioContext.createOscillator();
    oscillator.type = waveformType;
    oscillator.frequency.setValueAtTime(frequency, now);
    const gainNode = this.audioContext.createGain();
    gainNode.gain.setValueAtTime(safeVolume, now);
    oscillator.connect(gainNode);
    gainNode.connect(this.audioContext.destination);
    oscillator.start(now);

    // Stop the sound after the specified duration with a slight fade out to
    // prevent clicks. Cap fadeOutTime so the ramp stays within [now, stopTime].
    const fadeOutTime = Math.min(
      duration * 0.5,
      Math.max(0.01, duration * 0.1)
    );
    const fadeOutEndTime = Math.max(now, now + (duration - fadeOutTime));

    if (safeVolume > 0 && fadeOutEndTime > now) {
      gainNode.gain.exponentialRampToValueAtTime(
        Math.min(safeVolume, MIN_FADE_OUT_GAIN),
        fadeOutEndTime
      );
    }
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
        setTimeout(() => {
          this.playTone(
            toneConfig.frequency,
            toneConfig.duration,
            volume,
            toneConfig.waveformType
          );
        }, toneConfig.delay || 0);
      });
    }
  }
}
