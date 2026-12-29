import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as THREE from 'three';

import {VolumeCategory} from './CategoryVolumes';
import {CoreSound} from './CoreSound';
import {SoundOptions} from './SoundOptions';

const chunk = btoa('\0'.repeat(4800));

describe('CoreSound AI speech volume', () => {
  let sound: CoreSound;
  let output: GainNode | undefined;

  beforeEach(() => {
    output = undefined;
    vi.stubGlobal(
      'AudioContext',
      class {
        state = 'running';
        currentTime = 0;
        destination = {};
        createGain() {
          return {gain: {value: 1}, connect() {}};
        }
        createBuffer(_channels: number, length: number, sampleRate: number) {
          return {
            duration: length / sampleRate,
            getChannelData: () => new Float32Array(length),
          };
        }
        createBufferSource() {
          return {
            connect(node: GainNode) {
              output = node;
            },
            start() {},
          };
        }
        close() {}
      }
    );
    const soundOptions = new SoundOptions();
    soundOptions.speechRecognizer.enabled = false;
    soundOptions.speechSynthesizer.enabled = false;
    sound = new CoreSound();
    sound.init({camera: new THREE.PerspectiveCamera(), soundOptions});
  });

  afterEach(() => {
    sound.audioPlayer.dispose();
    vi.unstubAllGlobals();
  });

  it('mutes and unmutes speech that is already playing', async () => {
    await sound.playAIAudio(chunk);
    expect(output!.gain.value).toBe(1);

    sound.muteAll();
    expect(output!.gain.value).toBe(0);

    sound.unmuteAll();
    expect(output!.gain.value).toBe(1);
  });

  it('applies only the speech category to speech that is already playing', async () => {
    await sound.playAIAudio(chunk);
    sound.setCategoryVolume(VolumeCategory.speech, 0.2);
    expect(output!.gain.value).toBe(0.2);

    sound.setCategoryVolume(VolumeCategory.music, 0.5);
    expect(output!.gain.value).toBe(0.2);
  });

  it('keeps speech muted through volume changes and applies them on unmute', async () => {
    await sound.playAIAudio(chunk);
    sound.muteAll();
    sound.setMasterVolume(0.5);
    sound.setCategoryVolume(VolumeCategory.speech, 0.5);
    expect(output!.gain.value).toBe(0);

    sound.unmuteAll();
    expect(output!.gain.value).toBe(0.25);
  });

  it('applies changes made before playback and after a stop', async () => {
    sound.muteAll();
    await sound.playAIAudio(chunk);
    expect(output!.gain.value).toBe(0);

    sound.audioPlayer.stop();
    sound.unmuteAll();
    sound.setCategoryVolume(VolumeCategory.speech, 0.2);
    await sound.playAIAudio(chunk);
    expect(output!.gain.value).toBe(0.2);

    sound.muteAll();
    expect(output!.gain.value).toBe(0);
  });
});
