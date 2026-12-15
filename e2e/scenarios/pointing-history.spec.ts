import {expect, test, type Page, type Route} from '@playwright/test';
import type {} from '../../build/xrblocks.js';

const sample = '/samples/xr_interaction/pointing_history/index.html';

test.beforeEach(() => {
  test.skip(
    test.info().project.name !== 'sim-webgl',
    'One desktop renderer suffices.'
  );
});

async function open(page: Page, voice = false) {
  await page.goto(
    `${process.env.E2E_BASE_URL}${sample}?formFactor=desktop&debug=1${voice ? '&live=1' : ''}`
  );
  await page.waitForFunction(() => window.xb?.core.simulatorRunning);
  await page.evaluate(async () => {
    await window.xbReady;
    for (let i = 0; i < 15; i++) await new Promise(requestAnimationFrame);
  });
}

async function point(page: Page, name: string) {
  const {x, y} = await page.evaluate((name) => {
    const {camera, scene} = window.xb!.core;
    const target = scene.getObjectByName(name);
    if (!target) throw new Error(`Missing target: ${name}`);
    const p = target.getWorldPosition(camera.position.clone()).project(camera);
    return {x: (innerWidth * (1 + p.x)) / 2, y: (innerHeight * (1 - p.y)) / 2};
  }, name);
  await page.mouse.move(x, y);
}

async function press(page: Page, name: string) {
  await point(page, name);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
}

function colors(page: Page) {
  return page.evaluate(() => {
    const {scene} = window.xb!.core;
    return ['Lamp', 'Vase', 'Knot'].map((name) => {
      const piece = scene.getObjectByName(name);
      if (!piece || !('material' in piece)) throw new Error(`Missing ${name}`);
      return (
        piece.material as import('three').MeshStandardMaterial
      ).color.getHex();
    });
  });
}

test('copies the second colour to the first object without a mic or clicks', async ({
  page,
}) => {
  await open(page);
  const [lamp, vase, knot] = await colors(page);
  expect(lamp).not.toBe(vase);
  // Leaving the simulator's initial ray at screen centre must not pick the vase.
  await page.waitForTimeout(1200);
  await point(page, 'Lamp');
  await page.waitForTimeout(1500);
  expect(await colors(page)).toEqual([lamp, vase, knot]);
  await point(page, 'Vase');
  await expect.poll(() => colors(page)).toEqual([vase, vase, knot]);
  await press(page, 'Reset colours');
  await expect.poll(() => colors(page)).toEqual([lamp, vase, knot]);
});

async function startVoice(page: Page) {
  // Substitute the microphone and the remote transcription service.
  await page.route('**/keys.json', (route) =>
    route.fulfill({json: {gemini: {apiKey: 'local-test-only'}}})
  );
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      const mic = ctx.createMediaStreamDestination();
      gain.gain.value = 0;
      tone.connect(gain).connect(mic);
      tone.start();
      await ctx.resume();
      window.addEventListener('speak', () => {
        gain.gain.cancelScheduledValues(0);
        gain.gain.value = 0.2;
      });
      window.addEventListener('silence', () => (gain.gain.value = 0));
      window.addEventListener('burst', () => {
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.setValueAtTime(0, ctx.currentTime + 0.13);
      });
      window.addEventListener('quietSpeech', () => {
        for (const offset of [0, 0.5, 1]) {
          gain.gain.setValueAtTime(0.017, ctx.currentTime + offset);
          gain.gain.setValueAtTime(0, ctx.currentTime + offset + 0.12);
        }
      });
      return mic.stream;
    };
  });
  const requests: Route[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    requests.push(route);
  });
  await open(page, true);
  await press(page, 'Microphone');
  await page.waitForFunction(() => window.xb?.core.sound.isAudioEnabled());
  return {
    sound: (event: string) =>
      page.evaluate((name) => window.dispatchEvent(new Event(name)), event),
    requests,
    next: async () => {
      await expect.poll(() => requests.length, {timeout: 5000}).toBe(1);
      const route = requests.shift()!;
      const request = route.request();
      expect(request.url()).toContain('/v1beta/interactions');
      const body = request.postDataJSON();
      expect(body).toMatchObject({
        model: 'gemini-transcribe-1',
        store: false,
        input: [{type: 'audio', mime_type: 'audio/wav'}],
        generation_config: {
          transcription_config: {
            mode: {type: 'verbatim', timestamp_granularities: ['word']},
          },
        },
      });
      // Timings refer to the actual audio sent, including any leading silence.
      const wav = Buffer.from(body.input[0].data, 'base64');
      expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
      expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
      const samples = new Int16Array(
        wav.buffer,
        wav.byteOffset + 44,
        (wav.length - 44) / 2
      );
      const first = samples.findIndex((s) => Math.abs(s) > 300);
      expect(first).toBeGreaterThanOrEqual(0);
      const onset = first / wav.readUInt32LE(24);
      const word = (text: string, start: number, end: number) => ({
        type: 'word_info',
        text,
        start_offset: `${(onset + start).toFixed(3)}s`,
        end_offset: `${(onset + end).toFixed(3)}s`,
      });
      return {
        word,
        reply: (
          annotations: object[],
          text = 'Make that the same colour as this.'
        ) =>
          route.fulfill({
            json: {
              status: 'completed',
              steps: [
                {
                  type: 'model_output',
                  content: [{type: 'text', text, annotations}],
                },
              ],
            },
          }),
      };
    },
  };
}

test('uses the points during "that" and "this", not other steady hovers', async ({
  page,
}) => {
  const {sound, next, requests} = await startVoice(page);
  const initial = await colors(page);
  const [lamp, vase] = initial;
  await point(page, 'Lamp');
  await sound('speak');
  await page.waitForTimeout(500);
  await point(page, 'Knot');
  await page.waitForTimeout(650);
  await point(page, 'Lamp');
  await sound('silence');
  await page.waitForTimeout(750);
  await point(page, 'Vase');
  await sound('speak');
  await page.waitForTimeout(600);
  await sound('silence');
  await point(page, 'Knot');
  const {reply, word} = await next();
  await page.waitForTimeout(10050);
  expect(await colors(page)).toEqual(initial);
  await reply([word('that', 0.7, 0.9), word('this.', 2.1, 2.35)]);
  await expect.poll(() => colors(page)).toEqual([lamp, vase, vase]);

  await sound('burst');
  await page.waitForTimeout(1300);
  expect(requests).toHaveLength(0);
  await press(page, 'Microphone');
  await page.waitForFunction(() => !window.xb!.core.sound.isAudioEnabled());
});

test('does not guess missing, ambiguous or cancelled references', async ({
  page,
}) => {
  const {sound, next} = await startVoice(page);
  const initial = await colors(page);
  for (const scenario of [
    'missing',
    'same',
    'split',
    'negated',
    'reset',
    'quiet',
  ]) {
    await point(page, 'Knot');
    await sound(scenario === 'quiet' ? 'quietSpeech' : 'speak');
    await page.waitForTimeout(600);
    await point(page, 'Vase');
    await page.waitForTimeout(600);
    await sound('silence');
    const {word, reply} = await next();
    const that = word('that', 0.1, 0.25);
    const source =
      scenario === 'same'
        ? word('this', 0.3, 0.45)
        : scenario === 'split'
          ? word('this', 0.26, 0.94)
          : word('this', 0.9, 1.08);
    if (scenario === 'reset') await press(page, 'Reset colours');
    await reply(
      scenario === 'missing' ? [that] : [that, source],
      scenario === 'negated'
        ? "Don't make that the same color as this."
        : 'Make that the same color as this.'
    );
    if (scenario === 'quiet') break;
    await page.waitForTimeout(250);
    expect(await colors(page)).toEqual(initial);
  }
  const [lamp, vase] = initial;
  await expect.poll(() => colors(page)).toEqual([lamp, vase, vase]);
  await press(page, 'Microphone');
});
