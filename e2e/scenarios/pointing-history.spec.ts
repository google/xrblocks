import {expect, test, type Page, type Route} from '@playwright/test';
import type {} from '../../build/xrblocks.js';
import {waitForFrames} from '../fixtures/session-replay';

const sample = '/samples/xr_interaction/pointing_history/index.html';
const frameMs = 50;
const speechPcm = 6000;
const quietPcm = 550;

test.use({viewport: {width: 640, height: 360}});

test.beforeEach(() => {
  test.skip(
    test.info().project.name !== 'sim-webgl',
    'One desktop renderer suffices.'
  );
});

async function open(page: Page, query = '') {
  await page.clock.install();
  await page.goto(
    `${process.env.E2E_BASE_URL}${sample}?formFactor=desktop&debug=1${query}`
  );
  await page.waitForFunction(() => window.xb?.core.simulatorRunning);
  await page.evaluate(async () => {
    await window.xbReady;
  });
  await waitForFrames(page);
  await page.clock.pauseAt(
    new Date(await page.evaluate(() => Date.now() + 1000))
  );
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

// Advance one frame per audio chunk, independent of software rendering speed.
async function advance(page: Page, ms: number) {
  for (let elapsed = 0; elapsed < ms; elapsed += frameMs) {
    await page.clock.fastForward(frameMs);
  }
}

async function press(page: Page, name: string) {
  await point(page, name);
  await advance(page, 2 * frameMs);
  await page.mouse.down();
  await advance(page, 2 * frameMs);
  await page.mouse.up();
  await advance(page, 2 * frameMs);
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

function cardText(page: Page) {
  return page.evaluate(() => {
    const xb = window.xb!;
    const lines: string[] = [];
    xb.core.scene.traverse((object) => {
      if (object instanceof xb.UIText) lines.push(object.text);
    });
    return lines.join('\n');
  });
}

test('copies the second colour to the first object without a mic or clicks', async ({
  page,
}) => {
  await open(page);
  const [lamp, vase, knot] = await colors(page);
  expect(lamp).not.toBe(vase);
  // Leaving the simulator's initial ray at screen centre must not pick the vase.
  await advance(page, 1200);
  await point(page, 'Lamp');
  await advance(page, 1500);
  expect(await colors(page)).toEqual([lamp, vase, knot]);
  await point(page, 'Vase');
  await advance(page, 1500);
  await expect.poll(() => colors(page)).toEqual([vase, vase, knot]);
  await press(page, 'Reset colours');
  await expect.poll(() => colors(page)).toEqual([lamp, vase, knot]);
});

async function startVoice(page: Page, query = '') {
  // Substitute the microphone and the remote transcription service.
  await page.route('**/keys.json', (route) =>
    route.fulfill({json: {gemini: {apiKey: 'local-test-only'}}})
  );
  await page.addInitScript((ms) => {
    navigator.mediaDevices.getUserMedia = async () =>
      new AudioContext().createMediaStreamDestination().stream;
    // Web Audio's hardware clock doesn't follow Playwright's clock.
    class Microphone extends GainNode {
      readonly port = new MessageChannel().port1;

      constructor(context: AudioContext) {
        super(context);
        const pcm = new Int16Array((context.sampleRate * ms) / 1000);
        const setLevel = (event: Event) => {
          if (event instanceof CustomEvent) pcm.fill(event.detail);
        };
        window.addEventListener('level', setLevel);
        const timer = setInterval(() => {
          const data = {type: 'audioData', data: pcm.slice().buffer};
          this.port.dispatchEvent(new MessageEvent('message', {data}));
        }, ms);
        context.onstatechange = () => {
          if (context.state !== 'closed') return;
          clearInterval(timer);
          window.removeEventListener('level', setLevel);
        };
      }
    }
    Object.defineProperty(window, 'AudioWorkletNode', {value: Microphone});
  }, frameMs);
  const requests: Route[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    requests.push(route);
  });
  await open(page, `&live=1${query}`);
  await press(page, 'Microphone');
  await expect.poll(() => cardText(page)).toContain('Read this aloud:');
  return {
    sound: async (ms: number, level = 0) => {
      await page.evaluate(
        (detail) => window.dispatchEvent(new CustomEvent('level', {detail})),
        level
      );
      await advance(page, ms);
    },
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
      const first = samples.findIndex((s) => s !== 0);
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
  await sound(500, speechPcm);
  await point(page, 'Knot');
  await sound(650, speechPcm);
  await point(page, 'Lamp');
  await sound(750);
  await point(page, 'Vase');
  await sound(600, speechPcm);
  await point(page, 'Knot');
  await sound(1200);
  const {reply, word} = await next();
  // The response arrives after a full history window.
  await page.clock.fastForward(10_000 + frameMs);
  expect(await colors(page)).toEqual(initial);
  await reply([word('that', 0.7, 0.9), word('this.', 2.1, 2.35)]);
  await expect.poll(() => colors(page)).toEqual([lamp, vase, vase]);

  await sound(150, speechPcm);
  await sound(1300);
  expect(requests).toHaveLength(0);
  await press(page, 'Microphone');
  expect(
    await page.evaluate(() => window.xb!.core.sound.isAudioEnabled())
  ).toBe(false);
});

test('matches short words to the targets before delayed mic delivery', async ({
  page,
}) => {
  const {sound, next} = await startVoice(page, '&micLatencyMs=150');
  const [, vase, knot] = await colors(page);
  await point(page, 'Lamp');
  await sound(400, speechPcm);
  await point(page, 'Vase');
  await sound(500, speechPcm);
  await point(page, 'Knot');
  await sound(300, speechPcm);
  await sound(1200);
  const {word, reply} = await next();
  // With 150 ms of input delay, the words span 300-400 and 800-900 ms.
  await reply([word('that', 0.45, 0.55), word('this', 0.95, 1.05)]);
  await expect.poll(() => colors(page)).toEqual([vase, vase, knot]);
});

test('does not guess missing, ambiguous or cancelled references', async ({
  page,
}) => {
  const {sound, next} = await startVoice(page);
  const initial = await colors(page);
  for (const [scenario, feedback] of Object.entries({
    missing: 'Missing word timing',
    same: 'Point at different objects',
    split: 'Point steadily at the colour to copy',
    negated: 'Say the full phrase',
    reset: 'Read this aloud:',
    quiet: 'Knot now matches Vase',
  })) {
    await point(page, 'Knot');
    await sound(150);
    if (scenario === 'quiet') {
      await sound(100, quietPcm);
      await sound(400);
      await sound(100, quietPcm);
    } else {
      await sound(600, speechPcm);
    }
    await point(page, 'Vase');
    if (scenario === 'quiet') {
      await sound(400);
      await sound(100, quietPcm);
    } else {
      await sound(600, speechPcm);
    }
    await sound(1200);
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
    await expect.poll(() => cardText(page)).toContain(feedback);
    if (scenario !== 'quiet') expect(await colors(page)).toEqual(initial);
  }
  const [lamp, vase] = initial;
  await expect.poll(() => colors(page)).toEqual([lamp, vase, vase]);
  await press(page, 'Microphone');
});
