import {existsSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import type {WebGLRenderer} from 'three';
import {installEmulatedHeadset} from '../drivers/webxr';

const sample = 'samples/avatar_lab/gnm';
const assetDir = new URL(`../../${sample}/assets/`, import.meta.url);
const assets = ['gnm_head_web.bin', 'gnm_samplers_web.bin'];

// Keep the XR entry overlay clear of the sample's import controls.
test.use({viewport: {width: 1600, height: 900}});
test.skip(
  !assets.every((name) => existsSync(new URL(name, assetDir))),
  'Requires local GNM model and sampler binaries (see e2e/README.md).'
);

type GnmWindow = typeof window & {
  xb: {core: {renderer: WebGLRenderer}};
  gnm: {
    scene: {
      capturePreset(): {
        identity: number[];
        expression: number[];
        rotations: number[];
        translation: number[];
      };
    };
  };
  requestedMode?: XRSessionMode;
};

for (const mode of ['immersive-ar', 'immersive-vr'] as const) {
  test(`GNM Head Explorer keeps an imported preset in ${mode}`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await installEmulatedHeadset(page);
    await page.addInitScript((mode) => {
      const xr = navigator.xr!;
      // The sample prefers AR. On a VR-only headset the SDK falls back to VR.
      if (mode === 'immersive-vr') {
        const supports = xr.isSessionSupported.bind(xr);
        xr.isSessionSupported = (m) =>
          m === 'immersive-ar' ? Promise.resolve(false) : supports(m);
      }
      const request = xr.requestSession.bind(xr);
      xr.requestSession = (m, options) => {
        (window as GnmWindow).requestedMode = m;
        return request(m, options);
      };
    }, mode);

    await page.goto(
      `${process.env.E2E_BASE_URL}/${sample}/index.html?debug=1&localAssets=1`
    );
    await expect(page.locator('#gnm-loading')).toBeHidden({timeout: 30_000});
    // Wide windows start with the panel collapsed to show the spatial cards.
    await page.getByTitle('Expand panel').click();
    const tabs = page.locator('#gnm-tabs');
    await tabs.getByText('Pose', {exact: true}).click();
    // Gaze tracking would otherwise overwrite the imported eye rotations.
    await page.getByLabel('Eyes follow camera').uncheck();
    const capture = () =>
      page.evaluate(() => (window as GnmWindow).gnm.scene.capturePreset());
    const params = await capture();
    // Use values that survive the model's Float32 conversion exactly.
    params.identity[0] = 1.5;
    params.expression[0] = -1.25;
    params.rotations[4] = 0.25;
    params.rotations[7] = -0.125;
    params.translation[0] = 0.015625;

    await tabs.getByText('Save', {exact: true}).click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByText('Import from file', {exact: true}).click(),
    ]);
    await chooser.setFiles({
      name: 'tilt.gnmhead.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({kind: 'gnm-face', version: 1, name: 'Tilt', params})
      ),
    });
    await expect(page.locator('#gnm-status')).toHaveText('loaded "Tilt"');
    // Identity and expression crossfade independently after import.
    await expect.poll(capture).toEqual(params);

    await page.getByText('EXPLORE IN XR', {exact: true}).click();
    await page.waitForFunction(
      () => (window as GnmWindow).xb.core.renderer.xr.isPresenting
    );
    const state = await page.evaluate(async () => {
      const {xb, requestedMode} = window as GnmWindow;
      const {renderer} = xb.core;
      const session = renderer.xr.getSession()!;
      const start = renderer.info.render.frame;
      for (let i = 0; i < 20; ++i) {
        await new Promise<void>((resolve) =>
          session.requestAnimationFrame(() => resolve())
        );
      }
      return {
        requestedMode,
        presenting: renderer.xr.isPresenting,
        renderedFrames: renderer.info.render.frame - start,
      };
    });
    expect(state.requestedMode).toBe(mode);
    expect(state.presenting).toBe(true);
    expect(state.renderedFrames).toBeGreaterThan(0);
    expect(await capture()).toEqual(params);
    expect(errors).toEqual([]);
  });
}
