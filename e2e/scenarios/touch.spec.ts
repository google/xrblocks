import type {CDPSession, Page} from '@playwright/test';
import type * as THREE from 'three';

import type {XRTestDriver} from '../drivers/types';
import {expect, test} from '../fixtures/boot';

/** The parts of `?debug=1`'s `window.xb` this spec drives. */
type DebugWindow = typeof window & {
  xb: {
    SimulatorMode: {USER: string};
    core: {
      camera: THREE.Camera;
      scene: THREE.Scene;
      renderer: {domElement: HTMLCanvasElement};
      input: {
        mouseController: THREE.Object3D & {forwardVector: THREE.Vector3};
      };
      simulator: {
        controls: {enabled: boolean; setSimulatorMode(mode: string): void};
      };
    };
  };
};

test.use({hasTouch: true, isMobile: true, viewport: {width: 412, height: 839}});

type Point = [number, number];

/** Radians between the mouse controller's ray and the ray through `point`. */
function rayAngleTo(page: Page, [x, y]: Point): Promise<number> {
  return page.evaluate(
    ([x, y]) => {
      const {camera, input} = (window as DebugWindow).xb.core;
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

/** Camera heading in radians, positive when turned left. */
function cameraYaw(page: Page): Promise<number> {
  return page.evaluate(() => {
    const {camera} = (window as DebugWindow).xb.core;
    const forward = camera.getWorldDirection(camera.position.clone());
    return Math.atan2(-forward.x, -forward.z);
  });
}

/** Screen position of a named object's origin, in CSS pixels. */
function screenPositionOf(page: Page, name: string): Promise<Point> {
  return page.evaluate((name) => {
    const {camera, scene} = (window as DebugWindow).xb.core;
    const object = scene.getObjectByName(name)!;
    const ndc = object.getWorldPosition(camera.position.clone());
    ndc.project(camera);
    return [
      ((ndc.x + 1) / 2) * innerWidth,
      ((1 - ndc.y) / 2) * innerHeight,
    ] as Point;
  }, name);
}

/** The browser's touch-action for the canvas while controls are on or off. */
function canvasTouchAction(page: Page, enabled: boolean): Promise<string> {
  return page.evaluate((enabled) => {
    const {core} = (window as DebugWindow).xb;
    core.simulator.controls.enabled = enabled;
    return getComputedStyle(core.renderer.domElement).touchAction;
  }, enabled);
}

/** A one-finger drag, stepping frames so interaction sees each move. */
async function touchDrag(
  cdp: CDPSession,
  driver: XRTestDriver,
  start: Point,
  end: Point
) {
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: Point[]
  ) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y]) => ({x, y})),
    });
  await touch('touchStart', [start]);
  await driver.step(50);
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    await touch('touchMove', [
      [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t],
    ]);
    await driver.step(20);
  }
  await touch('touchEnd', []);
  await driver.step(50);
}

test.describe('touch in the simulator', () => {
  let cdp: CDPSession;
  test.beforeEach(async ({driver, page}) => {
    test.skip(driver.webgpu, 'Touch handling does not depend on the backend.');
    // Automation boots in pose mode; phones get the default user mode.
    await page.evaluate(() => {
      const {xb} = window as DebugWindow;
      xb.core.simulator.controls.setSimulatorMode(xb.SimulatorMode.USER);
    });
    cdp = await page.context().newCDPSession(page);
  });

  test('a drag on the canvas follows the finger to its end', async ({
    driver,
    page,
  }) => {
    const end: Point = [300, 420];
    await touchDrag(cdp, driver, [120, 420], end);
    expect(await rayAngleTo(page, end)).toBeLessThan(0.01);
  });

  test('a one-finger drag on empty space turns the view', async ({
    driver,
    page,
  }) => {
    const before = await cameraYaw(page);
    await touchDrag(cdp, driver, [100, 80], [300, 80]);
    expect(await cameraYaw(page)).toBeGreaterThan(before + 0.2);
  });

  test('a drag that starts on a button leaves the view alone', async ({
    driver,
    page,
  }) => {
    const before = await cameraYaw(page);
    const [x, y] = await screenPositionOf(page, 'E2E button A');
    await touchDrag(cdp, driver, [x, y], [x + 60, y]);
    expect(await cameraYaw(page)).toBeCloseTo(before, 5);
  });

  test('touch goes back to the browser while the controls are disabled', async ({
    page,
  }) => {
    expect(await canvasTouchAction(page, false)).toBe('auto');
    expect(await canvasTouchAction(page, true)).toBe('none');
  });
});
