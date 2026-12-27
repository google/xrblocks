import * as THREE from 'three';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {AI} from '../ai/AI';
import {Registry} from '../core/components/Registry';

import {CoreSound} from './CoreSound';
import {SoundOptions} from './SoundOptions';

describe('CoreSound AI audio status', () => {
  let sound: CoreSound;

  beforeEach(() => {
    vi.stubGlobal(
      'AudioContext',
      class {
        createGain() {
          return {connect() {}};
        }
      }
    );
    sound = new CoreSound();
    sound.init({
      camera: new THREE.PerspectiveCamera(),
      soundOptions: new SoundOptions(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports that no AI audio is playing before the first reply', () => {
    expect(sound.isAIAudioPlaying()).toBe(false);
  });

  it('reports AI streaming only while it is switched on', () => {
    const registry = new Registry();
    registry.register(new AI());
    sound.audioListener.init({registry});
    expect(sound.isAIStreamingEnabled()).toBe(false);

    sound.setAIStreaming(true);
    expect(sound.isAIStreamingEnabled()).toBe(true);

    sound.setAIStreaming(false);
    expect(sound.isAIStreamingEnabled()).toBe(false);
  });
});
