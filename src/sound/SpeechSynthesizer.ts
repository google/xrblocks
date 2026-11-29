import * as THREE from 'three';

import {Script} from '../core/Script.js';

import {CategoryVolumes} from './CategoryVolumes.js';
import {SoundOptions, SpeechSynthesizerOptions} from './SoundOptions.js';

export type SpeechSynthesizerState =
  | {kind: 'idle'}
  | {
      kind: 'pending' | 'speaking';
      generation: number;
      utterance: SpeechSynthesisUtterance;
      resolve: () => void;
      reject: (reason?: unknown) => void;
    }
  | {kind: 'disposed'};

export class SpeechSynthesizer extends Script {
  static dependencies = {soundOptions: SoundOptions};

  private synth = window.speechSynthesis;
  private voices: SpeechSynthesisVoice[] = [];
  private selectedVoice?: SpeechSynthesisVoice;
  private state: SpeechSynthesizerState = {kind: 'idle'};
  private generation = 0;
  private debug = false;
  private specificVolume = 1.0;
  private speechCategory = 'speech';
  private options: SpeechSynthesizerOptions = new SpeechSynthesizerOptions();

  /**
   * Optional callback invoked on each word boundary while speaking, with the
   * character index into the spoken text. Lets callers sync visuals (e.g.
   * gestures) to the actual spoken words.
   */
  onBoundaryCallback?: (charIndex: number) => void;

  constructor(
    private categoryVolumes: CategoryVolumes,
    private onStartCallback = () => {},
    private onEndCallback = () => {},
    private onErrorCallback = (_: Error) => {}
  ) {
    super();

    if (!this.synth) {
      console.error('SpeechSynthesizer: Speech Synthesis API not supported.');
    } else {
      this.loadVoices();
      if (this.synth.onvoiceschanged !== undefined) {
        this.synth.onvoiceschanged = this.loadVoices;
      }
    }
    if (!this.categoryVolumes && this.synth) {
      console.warn(
        'SpeechSynthesizer: CategoryVolumes not found. Volume control will use specificVolume only.'
      );
    }
  }

  get isSpeaking(): boolean {
    return this.state.kind === 'pending' || this.state.kind === 'speaking';
  }

  getState(): SpeechSynthesizerState['kind'] {
    return this.state.kind;
  }

  override init({soundOptions}: {soundOptions: SoundOptions}) {
    this.options = soundOptions.speechSynthesizer;
    if (this.debug) {
      console.log('SpeechSynthesizer initialized.');
    }
  }

  loadVoices = () => {
    if (!this.synth || this.state.kind === 'disposed') return;
    this.voices = this.synth.getVoices();
    if (this.debug) {
      console.log('SpeechSynthesizer: Voices loaded:', this.voices.length);
    }
    this.selectedVoice =
      this.voices.find(
        (voice) => voice.name.includes('Google') && voice.lang.startsWith('en')
      ) || this.voices.find((voice) => voice.lang.startsWith('en'));
    if (this.selectedVoice) {
      if (this.debug) {
        console.log(
          'SpeechSynthesizer: Selected voice:',
          this.selectedVoice.name
        );
      }
    } else {
      console.warn('SpeechSynthesizer: No suitable default voice found.');
    }
  };

  setVolume(level: number) {
    this.specificVolume = THREE.MathUtils.clamp(level, 0.0, 1.0);
    console.log(
      `SpeechSynthesizer specific volume set to: ${this.specificVolume}`
    );
  }

  private isActiveGeneration(generation: number): boolean {
    return (
      (this.state.kind === 'pending' || this.state.kind === 'speaking') &&
      this.state.generation === generation
    );
  }

  private detachUtteranceHandlers(utterance: SpeechSynthesisUtterance) {
    utterance.onstart = null;
    utterance.onend = null;
    utterance.onerror = null;
    utterance.onboundary = null;
  }

  speak(text: string, lang = 'en-US', pitch = 1.0, rate = 1.0) {
    return new Promise<void>((resolve, reject) => {
      if (this.state.kind === 'disposed') {
        return reject(new Error('SpeechSynthesizer is disposed.'));
      }
      if (!this.synth) {
        console.warn('SpeechSynthesizer: Cannot speak. API not supported.');
        return reject(new Error('Speech Synthesis API not supported.'));
      }

      if (this.state.kind === 'pending' || this.state.kind === 'speaking') {
        if (this.options.allowInterruptions) {
          console.warn(
            'SpeechSynthesizer: Already speaking. Interrupting current speech.'
          );
          this.cancel();
        } else {
          const errorMsg =
            'Already speaking and interruptions are not allowed.';
          console.warn(`SpeechSynthesizer: ${errorMsg}`);
          return reject(new Error(errorMsg));
        }
      }

      const utterance = new SpeechSynthesisUtterance(text);
      const generation = ++this.generation;

      utterance.onstart = () => {
        if (!this.isActiveGeneration(generation)) return;
        if (this.state.kind === 'pending') {
          this.state = {...this.state, kind: 'speaking'};
        }
        console.log('SpeechSynthesizer: Speaking started.');
        if (this.onStartCallback) this.onStartCallback();
      };

      utterance.onend = () => {
        if (!this.isActiveGeneration(generation)) return;
        const active = this.state;
        this.detachUtteranceHandlers(utterance);
        this.state = {kind: 'idle'};
        console.log('SpeechSynthesizer: Speaking ended.');
        if (this.onEndCallback) this.onEndCallback();
        if (active.kind === 'pending' || active.kind === 'speaking') {
          active.resolve();
        }
      };

      utterance.onerror = (event) => {
        if (!this.isActiveGeneration(generation)) return;
        const active = this.state;
        this.detachUtteranceHandlers(utterance);
        this.state = {kind: 'idle'};

        if (
          this.options.allowInterruptions &&
          (event.error === 'interrupted' || event.error === 'canceled')
        ) {
          console.warn(
            `SpeechSynthesizer: Speech utterance interrupted: ${event.error}`
          );
          if (active.kind === 'pending' || active.kind === 'speaking') {
            active.resolve();
          }
          return;
        }

        // For all other errors, reject the promise.
        console.error('SpeechSynthesizer: Error occurred:', event.error);
        this.onErrorCallback(
          new Error(`Speech synthesis error code ${event.error}`)
        );
        if (active.kind === 'pending' || active.kind === 'speaking') {
          active.reject(event.error);
        }
      };

      // Find a suitable voice if not already selected or if lang changed
      let voice = this.selectedVoice;
      if (!voice || !voice.lang.startsWith(lang.substring(0, 2))) {
        voice =
          this.voices.find(
            (v) => v.lang === lang && v.name.includes('Google')
          ) ||
          this.voices.find(
            (v) =>
              v.lang.startsWith(lang.substring(0, 2)) &&
              v.name.includes('Google')
          ) ||
          this.voices.find((v) => v.lang === lang) ||
          this.voices.find((v) => v.lang.startsWith(lang.substring(0, 2)));
      }

      if (voice) {
        utterance.voice = voice;
        console.log(
          `SpeechSynthesizer: Using voice: ${voice.name} for lang ${lang}`
        );
      } else {
        utterance.lang = lang;
        console.warn(
          `SpeechSynthesizer: No specific voice found for lang ${
            lang
          }. Using browser default.`
        );
      }

      utterance.pitch = THREE.MathUtils.clamp(pitch, 0, 2);
      utterance.rate = THREE.MathUtils.clamp(rate, 0.1, 10);

      let effectiveVolume = this.specificVolume;
      if (this.categoryVolumes) {
        effectiveVolume = this.categoryVolumes.getEffectiveVolume(
          this.speechCategory,
          this.specificVolume
        );
      } else {
        effectiveVolume = THREE.MathUtils.clamp(this.specificVolume, 0.0, 1.0);
      }
      utterance.volume = effectiveVolume;
      console.log(
        `SpeechSynthesizer: Setting utterance volume to ${effectiveVolume}`
      );

      if (this.onBoundaryCallback) {
        utterance.onboundary = (event) => {
          if (!this.isActiveGeneration(generation)) return;
          this.onBoundaryCallback?.(event.charIndex);
        };
      }

      this.state = {
        kind: 'pending',
        generation,
        utterance,
        resolve,
        reject,
      };
      try {
        this.synth.speak(utterance);
      } catch (error) {
        if (this.isActiveGeneration(generation)) {
          this.detachUtteranceHandlers(utterance);
          this.state = {kind: 'idle'};
        }
        reject(error);
      }
    });
  }

  tts(text: string, lang?: string, pitch?: number, rate?: number) {
    return this.speak(text, lang, pitch, rate);
  }

  cancel() {
    if (this.state.kind === 'pending' || this.state.kind === 'speaking') {
      const active = this.state;
      this.generation++;
      this.detachUtteranceHandlers(active.utterance);
      this.state = {kind: 'idle'};
      if (this.synth) {
        this.synth.cancel();
      }
      console.log('SpeechSynthesizer: Speech cancelled.');
      active.resolve();
      return;
    }

    if (this.synth && (this.synth.speaking || this.synth.pending)) {
      this.synth.cancel();
      console.log('SpeechSynthesizer: Speech cancelled.');
    }
  }

  override dispose() {
    if (this.state.kind === 'disposed') return;
    this.cancel();
    this.state = {kind: 'disposed'};
    if (this.synth && this.synth.onvoiceschanged !== undefined) {
      this.synth.onvoiceschanged = null;
    }
    this.voices = [];
    this.selectedVoice = undefined;
    console.log('SpeechSynthesizer disposed.');
    super.dispose();
  }
}
