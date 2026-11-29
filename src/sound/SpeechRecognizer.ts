import * as THREE from 'three';

import {Script} from '../core/Script.js';

import {SoundOptions, SpeechRecognizerOptions} from './SoundOptions.js';
import {SoundSynthesizer} from './SoundSynthesizer.js';
import type {
  SpeechRecognition,
  SpeechRecognitionErrorCode,
  SpeechRecognitionErrorEvent,
  SpeechRecognitionEvent,
} from './SpeechRecognitionTypes.js';

type WindowWithSpeechRecognition = Window & {
  SpeechRecognition?: new () => SpeechRecognition;
  webkitSpeechRecognition?: new () => SpeechRecognition;
};

const NON_RESTARTABLE_ERRORS = new Set<string>([
  'aborted',
  'no-speech',
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'language-not-supported',
  'bad-grammar',
  'phrases-not-supported',
]);

const CONTINUOUS_RESTART_DELAY_MS = 100;

export type SpeechRecognizerState =
  | {kind: 'idle'}
  | {kind: 'starting'}
  | {kind: 'listening'}
  | {kind: 'stopping'; restartOnEnd: boolean}
  | {kind: 'restart-scheduled'; timerId: ReturnType<typeof setTimeout>}
  | {
      kind: 'error-ending';
      error: string;
      fatal: boolean;
      restartOnEnd: boolean;
    }
  | {kind: 'fatal-error'; error: string}
  | {kind: 'disposed'};

interface SpeechRecognizerEventMap extends THREE.Object3DEventMap {
  start: object;
  error: {error: string};
  end: object;
  result: {
    originalEvent: SpeechRecognitionEvent;
    transcript: string;
    confidence: number;
    command?: string;
    isFinal: boolean;
  };
}

export class SpeechRecognizer extends Script<SpeechRecognizerEventMap> {
  static dependencies = {soundOptions: SoundOptions};

  options!: SpeechRecognizerOptions;
  recognition?: SpeechRecognition;
  private state: SpeechRecognizerState = {kind: 'idle'};
  lastTranscript = '';
  lastCommand?: string;
  lastConfidence = 0;
  error?: string;
  playActivationSounds = false;

  constructor(private soundSynthesizer: SoundSynthesizer) {
    super();
  }

  get isListening(): boolean {
    return this.state.kind === 'listening';
  }

  get isActive(): boolean {
    return (
      this.state.kind === 'starting' ||
      this.state.kind === 'listening' ||
      this.state.kind === 'restart-scheduled'
    );
  }

  getState(): SpeechRecognizerState['kind'] {
    return this.state.kind;
  }

  override init({soundOptions}: {soundOptions: SoundOptions}) {
    this.options = soundOptions.speechRecognizer;
    const SpeechRecognitionAPI =
      (window as WindowWithSpeechRecognition).SpeechRecognition ||
      (window as WindowWithSpeechRecognition).webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) {
      console.warn(
        'SpeechRecognizer: Speech Recognition API not supported in this browser.'
      );
      this.error = 'API not supported';
      return;
    }

    this.recognition = new SpeechRecognitionAPI();
    this.recognition.lang = this.options.lang;
    this.recognition.continuous = this.options.continuous;
    this.recognition.interimResults = this.options.interimResults;

    // Setup native event listeners
    this.recognition.onstart = this._handleStart;
    this.recognition.onresult = this._handleResult;
    this.recognition.onend = this._handleEnd;
    this.recognition.onerror = this._handleError;
  }

  onSimulatorStarted() {
    this.playActivationSounds = this.options.playSimulatorActivationSounds;
  }

  start() {
    if (this.state.kind === 'disposed') {
      return;
    }
    if (!this.recognition) {
      console.error('SpeechRecognizer: Not initialized.');
      return;
    }
    if (this.state.kind === 'starting' || this.state.kind === 'listening') {
      console.warn('SpeechRecognizer: Already listening.');
      return;
    }
    if (this.state.kind === 'restart-scheduled') {
      clearTimeout(this.state.timerId);
      this.state = {kind: 'idle'};
    } else if (this.state.kind === 'stopping') {
      // Native recognition has not ended yet; defer restart until onend fires.
      this.state = {kind: 'stopping', restartOnEnd: true};
      return;
    } else if (this.state.kind === 'error-ending') {
      // Native recognition has not ended yet; defer start until onend fires
      // so we do not trigger InvalidStateError.
      this.state = {
        ...this.state,
        restartOnEnd: true,
      };
      return;
    }

    try {
      this.lastTranscript = '';
      this.lastCommand = undefined;
      this.lastConfidence = 0;
      this.error = undefined;
      this.state = {kind: 'starting'};
      this.recognition.start();
      console.debug('SpeechRecognizer: Start requested.');
    } catch (e: unknown) {
      console.error('SpeechRecognizer: Error starting recognition:', e);
      this.error = (e as Partial<Error>).message || 'Start failed';
      this.state = {kind: 'fatal-error', error: this.error};
      this.dispatchEvent({type: 'error', error: this.error});
    }
  }

  stop() {
    if (this.state.kind === 'disposed' || this.state.kind === 'idle') {
      return;
    }
    if (this.state.kind === 'restart-scheduled') {
      clearTimeout(this.state.timerId);
      this.state = {kind: 'idle'};
      if (this.playActivationSounds) {
        this.soundSynthesizer.playPresetTone('DEACTIVATE');
      }
      return;
    }
    if (this.state.kind === 'fatal-error') {
      this.state = {kind: 'idle'};
      return;
    }
    if (this.state.kind === 'stopping') {
      this.state = {kind: 'stopping', restartOnEnd: false};
      return;
    }

    this.state = {kind: 'stopping', restartOnEnd: false};
    this.stopNativeRecognition();
  }

  private stopNativeRecognition() {
    if (!this.recognition) {
      this.state = {kind: 'idle'};
      return;
    }
    try {
      this.recognition.stop();
      console.debug('SpeechRecognizer: Stop requested.');
    } catch (e) {
      console.error('SpeechRecognizer: Error stopping recognition:', e);
      this.error = (e as Partial<Error>).message || 'Stop failed';
      this.state = {kind: 'idle'};
    }
  }

  getLastTranscript() {
    return this.lastTranscript;
  }

  getLastCommand() {
    return this.lastCommand;
  }

  getLastConfidence() {
    return this.lastConfidence;
  }

  // Private handler for the 'start' event
  private _handleStart = () => {
    if (this.state.kind === 'disposed') {
      return;
    }
    if (this.state.kind === 'stopping') {
      // Stop was requested while native recognition was starting.
      this.stopNativeRecognition();
      return;
    }
    this.state = {kind: 'listening'};
    console.debug('SpeechRecognizer: Listening started.');
    this.dispatchEvent({type: 'start'});
    if (this.playActivationSounds) {
      this.soundSynthesizer.playPresetTone('ACTIVATE');
    }
  };

  // Private handler for the 'result' event
  private _handleResult = (event: SpeechRecognitionEvent) => {
    if (this.state.kind === 'disposed' || this.state.kind === 'stopping') {
      return;
    }
    let interimTranscript = '';
    let finalTranscript = '';
    let currentConfidence = 0;

    for (let i = event.resultIndex; i < event.results.length; ++i) {
      const result = event.results[i];
      const transcript = result[0].transcript;
      if (result.isFinal) {
        finalTranscript += transcript;
        currentConfidence = result[0].confidence;
      } else {
        interimTranscript += transcript;
      }
    }

    this.lastTranscript = finalTranscript.trim() || interimTranscript.trim();
    this.lastConfidence = currentConfidence;
    this.lastCommand = undefined;

    if (finalTranscript && this.options.commands.length > 0) {
      const upperTranscript = finalTranscript.trim().toUpperCase();
      for (const command of this.options.commands) {
        if (
          upperTranscript.includes(command.toUpperCase()) &&
          this.lastConfidence >= this.options.commandConfidenceThreshold
        ) {
          this.lastCommand = command;
          console.debug(
            `SpeechRecognizer Detected Command: ${this.lastCommand}`
          );
          break;
        }
      }
    }

    // Dispatch a 'result' event with all the relevant data
    this.dispatchEvent({
      type: 'result',
      originalEvent: event,
      transcript: this.lastTranscript,
      confidence: this.lastConfidence,
      command: this.lastCommand,
      isFinal: !!finalTranscript,
    });
  };

  private scheduleRestart() {
    console.debug('SpeechRecognizer: Restarting continuous listening...');
    const timerId = setTimeout(() => {
      if (this.state.kind !== 'restart-scheduled') {
        return;
      }
      this.state = {kind: 'idle'};
      this.start();
    }, CONTINUOUS_RESTART_DELAY_MS);
    this.state = {kind: 'restart-scheduled', timerId};
  }

  // Private handler for the 'end' event (e.g., when silence is detected)
  private _handleEnd = () => {
    if (this.state.kind === 'disposed') {
      return;
    }

    const prevState = this.state;

    if (prevState.kind === 'stopping') {
      this.state = {kind: 'idle'};
      this.dispatchEvent({type: 'end'});
      if (prevState.restartOnEnd && this.state.kind === 'idle') {
        this.start();
      } else if (this.playActivationSounds) {
        this.soundSynthesizer.playPresetTone('DEACTIVATE');
      }
      return;
    }

    if (prevState.kind === 'error-ending') {
      if (prevState.restartOnEnd) {
        this.state = {kind: 'idle'};
        this.dispatchEvent({type: 'end'});
        if (this.state.kind === 'idle') {
          this.start();
        }
      } else if (!prevState.fatal && this.options?.continuous) {
        this.scheduleRestart();
        this.dispatchEvent({type: 'end'});
      } else {
        this.state = prevState.fatal
          ? {kind: 'fatal-error', error: prevState.error}
          : {kind: 'idle'};
        this.dispatchEvent({type: 'end'});
        if (this.playActivationSounds) {
          this.soundSynthesizer.playPresetTone('DEACTIVATE');
        }
      }
      return;
    }

    const shouldAutoRestart =
      this.options?.continuous &&
      (prevState.kind === 'listening' || prevState.kind === 'starting');

    if (shouldAutoRestart) {
      this.scheduleRestart();
      this.dispatchEvent({type: 'end'});
    } else {
      this.state = {kind: 'idle'};
      this.dispatchEvent({type: 'end'});
      if (this.playActivationSounds) {
        this.soundSynthesizer.playPresetTone('DEACTIVATE');
      }
    }
  };

  // Private handler for the 'error' event
  private _handleError = (event: SpeechRecognitionErrorEvent) => {
    if (this.state.kind === 'disposed') {
      return;
    }
    const errorCode: SpeechRecognitionErrorCode | string = event.error;
    console.error('SpeechRecognizer: Error:', errorCode);
    this.error = errorCode;

    if (this.state.kind !== 'stopping') {
      this.state = {
        kind: 'error-ending',
        error: errorCode,
        fatal: NON_RESTARTABLE_ERRORS.has(errorCode),
        restartOnEnd: false,
      };
    }

    this.dispatchEvent({type: 'error', error: errorCode});
  };

  override dispose() {
    if (this.state.kind === 'disposed') {
      return;
    }
    if (this.state.kind === 'restart-scheduled') {
      clearTimeout(this.state.timerId);
    }
    const recognition = this.recognition;
    this.state = {kind: 'disposed'};
    this.recognition = undefined;

    if (recognition) {
      recognition.onstart = null;
      recognition.onresult = null;
      recognition.onend = null;
      recognition.onerror = null;
      try {
        if (typeof recognition.abort === 'function') {
          recognition.abort();
        } else {
          recognition.stop();
        }
      } catch {
        // Ignore errors when stopping/aborting during disposal
      }
    }
    super.dispose();
  }
}
