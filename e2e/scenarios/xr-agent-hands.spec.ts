import {test, expect} from '../fixtures/boot';
import {installEmulatedHeadset} from '../drivers/webxr';
import type {} from '../../build/xrblocks.js';
import type {
  AgentGestureAnimator,
  AgentWorld,
} from '../../build/addons/agenthands/index.js';
import type {Page, Route} from '@playwright/test';
import type {XRDevice} from 'iwer';
import {Matrix4, Vector3, type WebXRArrayCamera} from 'three';

test.use({
  userAgent: 'Mozilla/5.0 (Quest 3) OculusBrowser/40.0',
  launchOptions: async ({launchOptions}, use) => {
    await use({
      ...launchOptions,
      args: [
        ...(launchOptions.args ?? []),
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    });
  },
});

const lamp = JSON.stringify([
  {objectName: 'lamp', xmin: 550, xmax: 750, ymin: 350, ymax: 550},
]);

function detectionResponse(text: string) {
  return {
    json: {
      status: 'completed',
      steps: [{type: 'model_output', content: [{type: 'text', text}]}],
    },
  };
}

async function openDemo(page: Page) {
  await installEmulatedHeadset(page);
  await page.goto(
    `${process.env.E2E_BASE_URL}/demos/agent_hands/index.html?key=fixture-only&debug=1`
  );
  await expect(page.locator('#scan')).toBeVisible();
}

function rgbProjection() {
  const xb = window.xb!;
  const {camera, renderer, deviceCamera} = xb.core;
  if (!deviceCamera) throw new Error('Camera not ready');
  return xb
    .getDeviceCameraWorldFromClip(
      camera,
      renderer.xr.getCamera() as WebXRArrayCamera,
      deviceCamera,
      deviceCamera.targetDevice
    )
    .invert()
    .toArray();
}

async function requestSpokenReply(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, {
      SpeechRecognition: class {
        onresult!: (event: unknown) => void;
        onend!: () => void;
        start() {
          queueMicrotask(() => {
            this.onresult({
              resultIndex: 0,
              results: [{0: {transcript: 'Where is the lamp?'}, isFinal: true}],
            });
            this.onend();
          });
        }
      },
    });
  });
  let speech: Route | undefined;
  let scans = 0;
  await page.route('https://generativelanguage.googleapis.com/**', (route) => {
    const {input, response_format} = route.request().postDataJSON();
    if (response_format?.type === 'audio') {
      speech = route;
      return; // Keep the request pending until the test releases it or it aborts.
    }
    if (JSON.stringify(input).includes('"type":"image"')) {
      return route.fulfill(detectionResponse(++scans === 1 ? lamp : '[]'));
    }
    return route.fulfill(detectionResponse('[point:lamp] Over there.'));
  });
  await openDemo(page);
  await page.getByRole('button', {name: 'Enter XR', exact: true}).click();
  const status = page.locator('#status');
  await expect(status).toContainText('found 1');
  const talk = page.locator('#talk');
  await talk.press('Enter');
  await expect.poll(() => !!speech).toBe(true);
  return {speech: speech!, status, talk, scan: page.locator('#scan')};
}

test('Agent Hands keeps the reply and its target until speech ends, then rescans', async ({
  page,
}) => {
  const {speech, status, talk, scan} = await requestSpokenReply(page);
  await scan.press('Enter');
  await expect(status).toHaveText('agent: "Over there."');
  await talk.press('Enter');
  await expect(status).toContainText('preparing speech');

  // Two seconds of silence, mono 8-bit PCM at 8 kHz.
  const data = Buffer.concat([
    Buffer.from(
      'UklGRqQ+AABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YYA+AAA=',
      'base64'
    ),
    Buffer.alloc(16000, 128),
  ]).toString('base64');
  const content = [{type: 'audio', mime_type: 'audio/wav', data}];
  await speech.fulfill({
    json: {status: 'completed', steps: [{type: 'model_output', content}]},
  });
  await page.waitForFunction(() => {
    const {agentHandsDemo} = window as Window & {
      agentHandsDemo?: {animator: AgentGestureAnimator; world: AgentWorld};
    };
    const lamp = agentHandsDemo?.world.pointFor('lamp');
    return lamp && agentHandsDemo?.animator.target?.equals(lamp);
  });
  await expect(status).toHaveText('agent: "Over there."');
  await expect(status).toContainText('no objects found');
});

test('Agent Hands shows preparation on talk and aborts stalled speech before falling back', async ({
  page,
}) => {
  const {speech, status, talk, scan} = await requestSpokenReply(page);
  const spoken = await page.evaluateHandle(() => {
    const replies: string[] = [];
    speechSynthesis.speak = (utterance) => replies.push(utterance.text);
    return replies;
  });
  await talk.press('Enter');
  await expect(status).toContainText('preparing speech');
  await expect.poll(() => speech.request().failure()).not.toBeNull();
  await expect(status).toContainText('voice unavailable');
  await expect.poll(() => spoken.jsonValue()).toEqual(['Over there.']);
  await scan.press('Enter');
  await expect(status).toContainText('voice unavailable');
  await expect(status).toContainText('no objects found');
});

async function expectScanTimeTarget(page: Page, beforeMove: Matrix4) {
  await expect(page.locator('#status')).toContainText('found 1');
  const {target, detected} = await page.evaluate(() => {
    const {agentHandsDemo} = window as Window & {
      agentHandsDemo?: {world: AgentWorld};
    };
    const detector = window.xb?.core.world?.objects;
    const target = agentHandsDemo?.world.pointFor('lamp');
    if (!target || !detector) throw new Error('Missing lamp detection');
    return {
      target: target.toArray(),
      detected: detector.get()[0].position.toArray(),
    };
  });
  expect(target).toEqual(detected);
  // The lamp's box is centred at (0.65, 0.45), or (0.3, 0.1) in NDC.
  const point = new Vector3().fromArray(target);
  const projected = point.clone().applyMatrix4(beforeMove);
  expect(projected.x).toBeCloseTo(0.3);
  expect(projected.y).toBeCloseTo(0.1);
  const afterMove = new Matrix4().fromArray(await page.evaluate(rgbProjection));
  expect(point.applyMatrix4(afterMove).x).not.toBeCloseTo(0.3);
}

test('Agent Hands keeps the scan-time target when the headset moves during a rescan', async ({
  page,
}) => {
  const scan = page.getByRole('button', {name: 'Scan', exact: true});
  let scans = 0;
  const beforeMove = new Matrix4();
  await page.route(
    'https://generativelanguage.googleapis.com/**',
    async (route) => {
      const {input} = route.request().postDataJSON();
      if (JSON.stringify(input).includes('"type":"image"')) scans++;
      if (scans === 1) {
        // Request another scan while the first one is still in flight.
        // IWER's immersive canvas covers the page, so use the keyboard.
        await scan.press('Enter');
        await expect(page.locator('#status')).toContainText('scan queued');
      }
      if (scans === 2) {
        beforeMove.fromArray(await page.evaluate(rgbProjection));
        await page.evaluate(() => {
          const device = window.__xrDevice as XRDevice;
          device.position.x += 0.25;
        });
        await page.waitForFunction(
          () => window.xb!.core.camera.position.x > 0.2
        );
      }
      return route.fulfill(detectionResponse(scans === 2 ? lamp : '[]'));
    }
  );
  await openDemo(page);
  expect(scans).toBe(0);
  await page.getByRole('button', {name: 'Enter XR', exact: true}).click();
  await expect.poll(() => scans).toBe(2);
  await expectScanTimeTarget(page, beforeMove);
});

test('Agent Hands uses the raw camera pose before encoding and lets users retry a lost frame', async ({
  page,
}) => {
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill(detectionResponse(lamp))
  );
  await openDemo(page);
  const scan = page.getByRole('button', {name: 'Scan', exact: true});
  await page.evaluate(() => {
    // IWER supplies depth but not the optional WebXR camera stream.
    navigator.mediaDevices.enumerateDevices = async () => [];
    const features: string[] = (window.__xrDevice as XRDevice)
      .supportedFeatures;
    features.push('camera-access');
    const gl = window.xb!.core.renderer.domElement!.getContext('webgl2')!;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 64, 64);
    gl.bindTexture(gl.TEXTURE_2D, null);
    Object.assign(XRView.prototype, {camera: {width: 64, height: 64}});
    Object.assign(XRWebGLBinding.prototype, {getCameraImage: () => texture});
  });
  const status = page.locator('#status');
  await page.getByRole('button', {name: 'Enter XR', exact: true}).click();
  await expect(status).toContainText('found 1');
  expect(
    await page.evaluate(
      () => window.xb!.core.deviceCamera!.isUsingXRCameraAccess
    )
  ).toBe(true);
  const beforeMove = new Matrix4().fromArray(
    await page.evaluate(rgbProjection)
  );
  // Delay the camera's JPEG until the next headset pose is visible.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      if (this.width !== 64 || this.height !== 64) {
        return original.call(this, callback, ...args);
      }
      HTMLCanvasElement.prototype.toBlob = original;
      (window.__xrDevice as XRDevice).position.x += 0.25;
      const encode = () => {
        if (window.xb!.core.camera.position.x > 0.2)
          original.call(this, callback, ...args);
        else requestAnimationFrame(encode);
      };
      encode();
    };
  });
  await scan.press('Enter');
  await page.waitForFunction(() => window.xb!.core.camera.position.x > 0.2);
  await expectScanTimeTarget(page, beforeMove);

  await page.evaluate(() => {
    Object.assign(XRView.prototype, {camera: null});
  });
  await scan.press('Enter');
  await expect(status).toContainText('scan failed');
  await page.evaluate(() => {
    Object.assign(XRView.prototype, {camera: {width: 64, height: 64}});
  });
  await scan.press('Enter');
  await expect(status).toContainText('found 1');
});
