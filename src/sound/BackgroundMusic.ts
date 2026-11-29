import * as THREE from 'three';

import {XR_BLOCKS_ASSETS_PATH} from '../constants';
import {Script} from '../core/Script';

import {CategoryVolumes} from './CategoryVolumes';

const MUSIC_LIBRARY_PATH = XR_BLOCKS_ASSETS_PATH + 'musicLibrary/';

const musicLibrary = {
  ambient: MUSIC_LIBRARY_PATH + 'AmbientLoop.opus',
  background: MUSIC_LIBRARY_PATH + 'BackgroundMusic4.mp3',
  buttonHover: MUSIC_LIBRARY_PATH + 'ButtonHover.opus',
  buttonPress: MUSIC_LIBRARY_PATH + 'ButtonPress.opus',
  menuDismiss: MUSIC_LIBRARY_PATH + 'MenuDismiss.opus',
} as const;

export type BackgroundMusicState =
  | {kind: 'idle'}
  | {kind: 'loading'; generation: number; category: string}
  | {
      kind: 'playing';
      generation: number;
      audio: THREE.Audio;
      category: string;
    }
  | {kind: 'disposed'};

class BackgroundMusic extends Script {
  private audioLoader = new THREE.AudioLoader();

  private state: BackgroundMusicState = {kind: 'idle'};
  private generation = 0;
  private musicLibrary = musicLibrary;

  private specificVolume = 0.5;

  constructor(
    private listener: THREE.AudioListener,
    private categoryVolumes: CategoryVolumes
  ) {
    super();
  }

  getState(): BackgroundMusicState['kind'] {
    return this.state.kind;
  }

  getIsPlaying(): boolean {
    return this.state.kind === 'playing';
  }

  // Set the volume for this instance of BackgroundMusic
  setVolume(level: number) {
    this.specificVolume = THREE.MathUtils.clamp(level, 0.0, 1.0);
    if (this.state.kind === 'playing' && this.categoryVolumes) {
      const effectiveVolume = this.categoryVolumes.getEffectiveVolume(
        this.state.category,
        this.specificVolume
      );
      this.state.audio.setVolume(effectiveVolume);
      console.log(
        `BackgroundMusic volume updated to: ${
          effectiveVolume
        } (specific: ${this.specificVolume})`
      );
    }
  }

  playMusic(musicKey: keyof typeof musicLibrary, category = 'music') {
    if (this.state.kind === 'disposed') {
      return;
    }
    if (!this.categoryVolumes || !this.listener || !this.audioLoader) {
      console.error('BackgroundMusic not properly initialized.');
      return;
    }
    const soundPath = this.musicLibrary[musicKey];

    if (!soundPath) {
      console.error(`BackgroundMusic: Music key "${musicKey}" not found.`);
      return;
    }

    this.stopMusic();
    console.log(`BackgroundMusic: Loading sound: ${soundPath}`);
    const generation = ++this.generation;
    this.state = {kind: 'loading', generation, category};

    const listener = this.listener;

    this.audioLoader.load(
      soundPath,
      (buffer) => {
        if (
          this.state.kind !== 'loading' ||
          this.state.generation !== generation
        ) {
          return;
        }
        console.log(`BackgroundMusic: Successfully loaded ${soundPath}`);
        const audio = new THREE.Audio(listener);
        audio.setBuffer(buffer);
        audio.setLoop(category === 'music' || category === 'ambient');

        const effectiveVolume = this.categoryVolumes.getEffectiveVolume(
          category,
          this.specificVolume
        );
        audio.setVolume(effectiveVolume);
        console.log(
          `BackgroundMusic: Setting volume for "${musicKey}" to ${
            effectiveVolume
          }`
        );

        audio.play();
        this.state = {kind: 'playing', generation, audio, category};
        console.log(
          `BackgroundMusic: Playing "${musicKey}" in category "${category}"`
        );
      },
      (xhr) => {
        console.log(
          `BackgroundMusic: Loading ${soundPath} - ${(
            (xhr.loaded / xhr.total) *
            100
          ).toFixed(0)}% loaded`
        );
      },
      (error) => {
        console.error(
          `BackgroundMusic: Error loading sound ${soundPath}:`,
          error
        );
        if (
          this.state.kind === 'loading' &&
          this.state.generation === generation
        ) {
          this.state = {kind: 'idle'};
        }
      }
    );
  }

  stopMusic() {
    if (this.state.kind === 'disposed' || this.state.kind === 'idle') {
      return;
    }
    this.generation++;
    if (this.state.kind === 'playing') {
      console.log('BackgroundMusic: Stopping current audio.');
      if (this.state.audio.isPlaying) {
        this.state.audio.stop();
      }
      this.state.audio.disconnect();
    }
    this.state = {kind: 'idle'};
  }

  override dispose() {
    if (this.state.kind === 'disposed') {
      return;
    }
    console.log('BackgroundMusic Disposing...');
    this.stopMusic();
    this.state = {kind: 'disposed'};
    super.dispose();
  }
}

export {BackgroundMusic};
