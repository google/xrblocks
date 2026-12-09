import type {Page} from '@playwright/test';
import type * as THREE from 'three';

import {expect, test} from '../fixtures/boot';

/** The parts of `?debug=1`'s `window.xb` this spec drives. */
declare global {
  interface Window {
    xb: {
      SimulatorMode: {USER: string};
      core: {
        camera: THREE.Camera;
        input: {
          mouseController: THREE.Object3D & {forwardVector: THREE.Vector3};
        };
        simulator: {controls: {setSimulatorMode(mode: string): void}};
      };
    };
  }
}

test.use({hasTouch: true, isMobile: true, viewport: {width: 412, height: 839}});

type Point = [number, number];

/** Radians between the mouse controller's ray and the ray through `point`. */
function rayAngleTo(page: Page, [x, y]: Point): Promise<number> {
  return page.evaluate(
    ([x, y]) => {
      const {camera, input} = window.xb.core;
      const controller = input.mouseController;
      const ray = controller.forwardVector
        .clone()
        .applyQuaternion(controller.quaternion);
      const expected = ray
        .clone()
        .set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1, 0.5)
        .unproject(camera)
        .sub(camera.position)
        .normalize();
      return ray.angleTo(expected);
    },
    [x, y]
  );
}

test('a touch drag on the canvas follows the finger to its end', async ({
  driver,
  page,
}) => {
  test.skip(driver.webgpu, 'Touch handling does not depend on the backend.');
  // Automation boots in pose mode; phones get the default user mode.
  await page.evaluate(() =>
    window.xb.core.simulator.controls.setSimulatorMode(
      window.xb.SimulatorMode.USER
    )
  );
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: Point[]
  ) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y]) => ({x, y})),
    });
  const start: Point = [120, 420];
  const end: Point = [300, 420];
  await touch('touchStart', [start]);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', [
      [start[0] + ((end[0] - start[0]) * i) / 10, start[1]],
    ]);
  }
  await touch('touchEnd', []);

  expect(await rayAngleTo(page, end)).toBeLessThan(0.01);
});
