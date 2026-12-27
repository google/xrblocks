import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {AudioPlayer} from './AudioPlayer';

const SAMPLE_RATE = 24000;

function createChunk(seconds: number) {
  return btoa('\0'.repeat(seconds * SAMPLE_RATE * 2));
}

class FakeSource {
  buffer!: {duration: number};
  startTime = 0;
  endTime = 0;
  ended = false;
  onended?: () => void;

  constructor(private context: FakeAudioContext) {}

  connect() {}

  start(when: number) {
    this.startTime = when;
    this.endTime = when + this.buffer.duration;
  }

  stop() {
    this.endTime = Math.min(this.endTime, this.context.currentTime);
  }
}

class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  sources: FakeSource[] = [];
  resume = () => Promise.resolve();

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
    const source = new FakeSource(this);
    this.sources.push(source);
    return source;
  }

  close() {}

  advanceTo(time: number) {
    this.currentTime = time;
    for (const source of this.sources) {
      if (source.ended || source.endTime > time) continue;
      source.ended = true;
      source.onended?.();
    }
  }

  audibleRanges() {
    return this.sources
      .filter(({startTime, endTime}) => endTime > startTime)
      .map(({startTime, endTime}) => [startTime, endTime]);
  }
}

describe('AudioPlayer interruption', () => {
  let context: FakeAudioContext;
  let player: AudioPlayer;

  beforeEach(() => {
    context = new FakeAudioContext();
    vi.stubGlobal('AudioContext', function () {
      return context;
    });
    player = new AudioPlayer();
  });

  afterEach(() => {
    player.dispose();
    vi.unstubAllGlobals();
  });

  it('silences scheduled audio and plays the next reply right away', async () => {
    for (let i = 0; i < 8; i++) await player.playAudioChunk(createChunk(0.25));
    context.advanceTo(0.375);
    expect(player.getIsPlaying()).toBe(true);

    player.clearQueue();
    player.clearQueue();
    expect(player.getIsPlaying()).toBe(false);
    expect(player.getQueueLength()).toBe(0);

    context.advanceTo(0.5);
    await player.playAudioChunk(createChunk(0.25));
    expect(player.getIsPlaying()).toBe(true);
    context.advanceTo(5);
    expect(context.audibleRanges()).toEqual([
      [0, 0.25],
      [0.25, 0.375],
      [0.5, 0.75],
    ]);
  });

  it('keeps playing new audio when interrupted while idle', async () => {
    player.clearQueue();
    await player.playAudioChunk(createChunk(0.25));
    context.advanceTo(1);

    player.clearQueue();
    await player.playAudioChunk(createChunk(0.25));
    expect(context.audibleRanges()).toEqual([
      [0, 0.25],
      [1, 1.25],
    ]);
  });

  it.each(['clearQueue', 'stop'] as const)(
    'drops audio still waiting for the browser to resume on %s',
    async (interrupt) => {
      await player.initializeAudioContext();
      let resume!: () => void;
      context.state = 'suspended';
      context.resume = () => new Promise((resolve) => (resume = resolve));
      const pending = player.playAudioChunk(createChunk(0.25));

      player[interrupt]();
      resume();
      await pending;
      expect(context.audibleRanges()).toEqual([]);
      expect(player.getQueueLength()).toBe(0);
    }
  );
});
