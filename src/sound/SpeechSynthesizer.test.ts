import {afterEach, describe, expect, it, vi} from 'vitest';

import {CategoryVolumes} from './CategoryVolumes';
import {SpeechSynthesizer} from './SpeechSynthesizer';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SpeechSynthesizer', () => {
  it('warns without logging an error when window.speechSynthesis is unavailable', async () => {
    vi.stubGlobal('speechSynthesis', undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const synthesizer = new SpeechSynthesizer(new CategoryVolumes());

    expect(warnSpy).toHaveBeenCalledWith(
      'SpeechSynthesizer: Speech Synthesis API not supported.'
    );
    expect(errorSpy).not.toHaveBeenCalled();
    await expect(synthesizer.speak('hello')).rejects.toThrow(
      'Speech Synthesis API not supported.'
    );
    expect(errorSpy).not.toHaveBeenCalled();

    synthesizer.cancel();
    synthesizer.destroy();
  });

  it('warns without throwing or logging an error when window is undefined', () => {
    vi.stubGlobal('window', undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => new SpeechSynthesizer(new CategoryVolumes())).not.toThrow();
    expect(warnSpy).toHaveBeenCalledWith(
      'SpeechSynthesizer: Speech Synthesis API not supported.'
    );
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
