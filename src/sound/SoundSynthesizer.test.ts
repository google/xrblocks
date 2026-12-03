import {afterEach, describe, expect, it, vi} from 'vitest';

import {SoundSynthesizer} from './SoundSynthesizer';

interface ScheduledParamEvent {
  param: 'frequency' | 'gain';
  method:
    | 'setValueAtTime'
    | 'exponentialRampToValueAtTime'
    | 'linearRampToValueAtTime';
  value: number;
  time: number;
  previousValue?: number;
}

interface ScheduledOscillator {
  startTime?: number;
  stopTime?: number;
}

function assertFiniteNonNegativeTime(method: string, time: number) {
  if (!Number.isFinite(time) || time < 0) {
    throw new RangeError(
      `Failed to execute '${method}': Time must be a finite non-negative number: ${time}`
    );
  }
}

function createAudioBoundary(initialTime = 0) {
  let currentTime = initialTime;
  const events: ScheduledParamEvent[] = [];
  const oscillators: ScheduledOscillator[] = [];

  function createParam(param: 'frequency' | 'gain', initialValue: number) {
    let lastValue = initialValue;
    return {
      value: initialValue,
      setValueAtTime(value: number, startTime: number) {
        if (!Number.isFinite(value)) {
          throw new TypeError(`Non-finite value: ${value}`);
        }
        assertFiniteNonNegativeTime('setValueAtTime', startTime);
        events.push({param, method: 'setValueAtTime', value, time: startTime});
        lastValue = value;
      },
      exponentialRampToValueAtTime(value: number, endTime: number) {
        if (!Number.isFinite(value) || value <= 0) {
          throw new RangeError(
            `exponentialRampToValueAtTime requires positive finite value: ${value}`
          );
        }
        assertFiniteNonNegativeTime('exponentialRampToValueAtTime', endTime);
        events.push({
          param,
          method: 'exponentialRampToValueAtTime',
          value,
          time: endTime,
          previousValue: lastValue,
        });
        lastValue = value;
      },
      linearRampToValueAtTime(value: number, endTime: number) {
        if (!Number.isFinite(value)) {
          throw new TypeError(`Non-finite value: ${value}`);
        }
        assertFiniteNonNegativeTime('linearRampToValueAtTime', endTime);
        events.push({
          param,
          method: 'linearRampToValueAtTime',
          value,
          time: endTime,
          previousValue: lastValue,
        });
        lastValue = value;
      },
    };
  }

  class FakeAudioContext {
    destination = {};

    get currentTime() {
      return currentTime;
    }

    createOscillator() {
      const oscillator: ScheduledOscillator = {};
      oscillators.push(oscillator);
      return {
        type: 'sine' as OscillatorType,
        frequency: createParam('frequency', 440),
        connect() {},
        start(when = 0) {
          assertFiniteNonNegativeTime('start', when);
          oscillator.startTime = when;
        },
        stop(when = 0) {
          assertFiniteNonNegativeTime('stop', when);
          oscillator.stopTime = when;
        },
      };
    }

    createGain() {
      return {
        gain: createParam('gain', 1),
        connect() {},
      };
    }
  }

  vi.stubGlobal(
    'AudioContext',
    FakeAudioContext as unknown as typeof AudioContext
  );

  return {
    events,
    oscillators,
    setCurrentTime(time: number) {
      currentTime = time;
    },
    clear() {
      events.length = 0;
      oscillators.length = 0;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SoundSynthesizer', () => {
  it.each([0, 2.5])(
    'keeps AudioParam ramp times within [currentTime, stopTime] for very short tones at currentTime=%s',
    (currentTime) => {
      const audio = createAudioBoundary(currentTime);
      const synth = new SoundSynthesizer();
      const duration = 0.001;

      expect(() => synth.playTone(440, duration, 0.5, 'sine')).not.toThrow();

      expect(audio.oscillators).toHaveLength(1);
      expect(audio.oscillators[0].stopTime).toBeCloseTo(currentTime + duration);
      for (const event of audio.events) {
        expect(Number.isFinite(event.time)).toBe(true);
        expect(event.time).toBeGreaterThanOrEqual(currentTime);
        expect(event.time).toBeLessThanOrEqual(currentTime + duration);
      }

      const rampEvents = audio.events.filter(
        (event) =>
          event.param === 'gain' &&
          event.method === 'exponentialRampToValueAtTime'
      );
      expect(rampEvents).toHaveLength(1);
      expect(rampEvents[0].time).toBeGreaterThan(currentTime);
      expect(rampEvents[0].previousValue).toBeGreaterThan(0);
    }
  );

  it('handles zero or negative volume and invalid durations without invalid AudioParam timestamps', () => {
    const audio = createAudioBoundary(0);
    const synth = new SoundSynthesizer();

    expect(() => synth.playTone(0, 0.001, 0, 'sine')).not.toThrow();
    expect(audio.oscillators).toHaveLength(1);
    expect(audio.oscillators[0].stopTime).toBeCloseTo(0.001);
    for (const event of audio.events) {
      expect(event.time).toBeGreaterThanOrEqual(0);
      expect(event.time).toBeLessThanOrEqual(0.001);
    }
    expect(
      audio.events.filter(
        (event) =>
          event.param === 'gain' &&
          event.method === 'exponentialRampToValueAtTime'
      )
    ).toHaveLength(0);

    audio.clear();
    audio.setCurrentTime(1.0);
    expect(() => synth.playTone(440, 0.05, -0.5, 'sine')).not.toThrow();
    expect(audio.oscillators).toHaveLength(1);
    const gainEvents = audio.events.filter((event) => event.param === 'gain');
    expect(gainEvents.length).toBeGreaterThan(0);
    for (const event of gainEvents) {
      expect(event.value).toBe(0);
      expect(event.time).toBeGreaterThanOrEqual(1.0);
      expect(event.time).toBeLessThanOrEqual(1.05);
      expect(event.method).not.toBe('exponentialRampToValueAtTime');
    }

    audio.clear();
    expect(() => synth.playTone(440, 0, 0.5, 'sine')).not.toThrow();
    expect(() => synth.playTone(0, 0, 0, 'sine')).not.toThrow();
    expect(() => synth.playTone(440, -0.1, 0.5, 'sine')).not.toThrow();
    expect(() => synth.playTone(440, Number.NaN, 0.5, 'sine')).not.toThrow();
    expect(() =>
      synth.playTone(440, Number.POSITIVE_INFINITY, 0.5, 'sine')
    ).not.toThrow();
    expect(() => synth.playTone(Number.NaN, 0.05, 0.5, 'sine')).not.toThrow();
    expect(() => synth.playTone(440, 0.05, Number.NaN, 'sine')).not.toThrow();
    expect(audio.oscillators).toHaveLength(0);
    expect(audio.events).toHaveLength(0);
  });

  it('fades out a preset tone before stopping', () => {
    const audio = createAudioBoundary(1.0);
    const synth = new SoundSynthesizer();

    synth.playPresetTone('BEEP', 0.5);

    expect(audio.oscillators).toHaveLength(1);
    expect(audio.oscillators[0].stopTime).toBeCloseTo(1.07);
    const gainEvents = audio.events.filter((event) => event.param === 'gain');
    expect(gainEvents[0]).toMatchObject({
      method: 'setValueAtTime',
      value: 0.5,
      time: 1.0,
    });
    const ramp = gainEvents.find(
      (event) => event.method === 'exponentialRampToValueAtTime'
    );
    expect(ramp).toBeDefined();
    expect(ramp!.value).toBeGreaterThan(0);
    expect(ramp!.value).toBeLessThan(0.5);
    expect(ramp!.time).toBeGreaterThan(1.0);
    expect(ramp!.time).toBeLessThan(1.07);
  });
});
