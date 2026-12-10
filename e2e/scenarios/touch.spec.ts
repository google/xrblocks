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
        options: {twoFingerWalk: {enabled: boolean}};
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

/** How far the camera moved along `from`'s level heading. */
function forwardTravel(page: Page, from: CameraPose): Promise<number> {
  return page.evaluate(({position, forward}) => {
    const {camera} = (window as DebugWindow).xb.core;
    const [x, , z] = camera.position.toArray();
    return (x - position[0]) * forward[0] + (z - position[2]) * forward[2];
  }, from);
}

type CameraPose = {position: number[]; forward: number[]};

/** Camera position and level heading. */
function cameraPose(page: Page): Promise<CameraPose> {
  return page.evaluate(() => {
    const {camera} = (window as DebugWindow).xb.core;
    const forward = camera.getWorldDirection(camera.position.clone());
    forward.y = 0;
    forward.normalize();
    return {position: camera.position.toArray(), forward: forward.toArray()};
  });
}

/**
 * Drags each finger from its start to its end point together, stepping frames
 * so interaction sees every move. Fingers go down one frame apart.
 */
async function touchDrag(
  cdp: CDPSession,
  driver: XRTestDriver,
  ...fingers: [start: Point, end: Point][]
) {
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: Point[]
  ) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({x, y, id})),
    });
  const starts = fingers.map(([start]) => start);
  for (let i = 1; i <= starts.length; i++) {
    await touch('touchStart', starts.slice(0, i));
    await driver.step(50);
  }
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    await touch(
      'touchMove',
      fingers.map(([[x0, y0], [x1, y1]]) => [
        x0 + (x1 - x0) * t,
        y0 + (y1 - y0) * t,
      ])
    );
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
    await touchDrag(cdp, driver, [[120, 420], end]);
    expect(await rayAngleTo(page, end)).toBeLessThan(0.01);
  });

  test('a one-finger drag on empty space turns the view', async ({
    driver,
    page,
  }) => {
    const before = await cameraYaw(page);
    await touchDrag(cdp, driver, [
      [100, 80],
      [300, 80],
    ]);
    expect(await cameraYaw(page)).toBeGreaterThan(before + 0.2);
  });

  test('a drag that starts on a button leaves the view alone', async ({
    driver,
    page,
  }) => {
    const before = await cameraYaw(page);
    const [x, y] = await screenPositionOf(page, 'E2E button A');
    await touchDrag(cdp, driver, [
      [x, y],
      [x + 60, y],
    ]);
    expect(await cameraYaw(page)).toBeCloseTo(before, 5);
  });

  test('a two-finger drag up on empty space walks forward', async ({
    driver,
    page,
  }) => {
    const before = await cameraPose(page);
    const yaw = await cameraYaw(page);
    await touchDrag(
      cdp,
      driver,
      [
        [100, 760],
        [100, 620],
      ],
      [
        [300, 760],
        [300, 620],
      ]
    );
    // 140 of the harness's 1996 layout pixels, at 3 m per screen height.
    expect(await forwardTravel(page, before)).toBeGreaterThan(0.15);
    expect(await cameraYaw(page)).toBeCloseTo(yaw, 5);
  });

  test('a two-finger drag stays put when two-finger move is off', async ({
    driver,
    page,
  }) => {
    await page.evaluate(() => {
      (window as DebugWindow).xb.core.simulator.options.twoFingerWalk.enabled =
        false;
    });
    const before = await cameraPose(page);
    await touchDrag(
      cdp,
      driver,
      [
        [100, 760],
        [100, 620],
      ],
      [
        [300, 760],
        [300, 620],
      ]
    );
    expect(await forwardTravel(page, before)).toBeCloseTo(0, 5);
  });

  test('lifting one of two walking fingers stops the walk', async ({
    driver,
    page,
  }) => {
    const touch = (
      type: 'touchStart' | 'touchMove',
      points: [id: number, x: number, y: number][]
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([id, x, y]) => ({id, x, y})),
      });
    await touch('touchStart', [[0, 100, 760]]);
    await driver.step(50);
    await touch('touchStart', [
      [0, 100, 760],
      [1, 300, 760],
    ]);
    await driver.step(50);
    for (let y = 740; y >= 640; y -= 20) {
      await touch('touchMove', [
        [0, 100, y],
        [1, 300, y],
      ]);
      await driver.step(20);
    }
    // Lift the first finger; the second keeps dragging up on its own.
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{id: 0, x: 100, y: 640}],
    });
    await driver.step(50);
    const before = await cameraPose(page);
    const yaw = await cameraYaw(page);
    for (let y = 620; y >= 420; y -= 20) {
      await touch('touchMove', [[1, 300, y]]);
      await driver.step(20);
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    expect(await forwardTravel(page, before)).toBeCloseTo(0, 5);
    expect(await cameraYaw(page)).toBeCloseTo(yaw, 5);
  });

  test('lifting the first finger releases what it pressed', async ({
    driver,
    page,
  }) => {
    const clicks = () =>
      page.evaluate(() => window.__e2e.buttonClicks().a as number);
    const [x, y] = await screenPositionOf(page, 'E2E button A');
    const before = await clicks();
    const touch = (points: [id: number, x: number, y: number][]) =>
      cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: points.map(([id, x, y]) => ({id, x, y})),
      });
    await touch([[0, x, y]]);
    await driver.step(50);
    await touch([
      [0, x, y],
      [1, 300, 120],
    ]);
    await driver.step(50);
    // Lift the first finger while the second stays down.
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{id: 0, x, y}],
    });
    await driver.step(100);
    expect(await clicks()).toBe(before + 1);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  });

  test('touch goes back to the browser while the controls are disabled', async ({
    page,
  }) => {
    expect(await canvasTouchAction(page, false)).toBe('auto');
    expect(await canvasTouchAction(page, true)).toBe('none');
  });

  test('holding the joystick up walks forward without turning', async ({
    driver,
    page,
  }) => {
    const joystick = page.locator('xrblocks-simulator-touch-joystick');
    await expect(joystick).toBeVisible();
    const box = (await joystick.boundingBox())!;
    const center: Point = [box.x + box.width / 2, box.y + box.height / 2];
    const before = await cameraPose(page);
    const yaw = await cameraYaw(page);
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      points: Point[]
    ) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y]) => ({x, y})),
      });
    await touch('touchStart', [center]);
    await touch('touchMove', [[center[0], center[1] - box.height]]);
    await driver.step(1000);
    await touch('touchEnd', []);
    const walked = await forwardTravel(page, before);
    // A full push walks about 1 m/s, like a gamepad's left stick.
    expect(walked).toBeGreaterThan(0.5);
    expect(await cameraYaw(page)).toBeCloseTo(yaw, 5);

    await driver.step(500);
    expect(await forwardTravel(page, before)).toBeCloseTo(walked, 5);
  });
});

test.describe('the touch joystick with a mouse', () => {
  test.use({hasTouch: false, isMobile: false});

  test('is not shown', async ({driver, page}) => {
    test.skip(driver.webgpu, 'Touch handling does not depend on the backend.');
    await expect(
      page.locator('xrblocks-simulator-touch-joystick')
    ).not.toBeVisible();
  });
});
