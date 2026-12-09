import {expect, test, type Page} from '@playwright/test';
import {installEmulatedHeadset} from '../drivers/webxr';

type Vec3 = [number, number, number];
type Quat = [number, number, number, number];

type Object3DLike = {
  visible: boolean;
  matrixWorld: {elements: number[]};
  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void;
  getObjectByName(name: string): Object3DLike | undefined;
  traverse(callback: (object: Object3DLike) => void): void;
};

type IwerDebugWindow = {
  xb?: {
    UICard: new () => unknown;
    core?: {
      lifecycle?: string;
      camera: Object3DLike;
      scene: Object3DLike;
      webXRSessionManager: {startSession(): Promise<void>};
      renderer: {
        xr: {
          isPresenting: boolean;
          getSession(): {
            requestAnimationFrame(cb: () => void): number;
            end(): Promise<void>;
          } | null;
        };
      };
    };
  };
  __xrDevice: {
    position: {set(x: number, y: number, z: number): unknown};
    quaternion: {set(x: number, y: number, z: number, w: number): unknown};
  };
};

type ObjectKind = 'color-cylinder' | 'ui-card';

type WorldPose = {
  cameraPos: Vec3;
  objectPos: Vec3;
  objectUp: Vec3;
  objectForward: Vec3;
  objectVisible: boolean;
};

/** Quaternion for YXZ Euler (yaw around Y, then pitch around local X). */
function yawPitchQuaternion(yaw: number, pitch: number): Quat {
  const sy = Math.sin(yaw / 2);
  const cy = Math.cos(yaw / 2);
  const sx = Math.sin(pitch / 2);
  const cx = Math.cos(pitch / 2);
  return [cy * sx, cx * sy, -sy * sx, cy * cx];
}

async function bootTemplateWithHeadset(
  page: Page,
  templatePath: string
): Promise<string[]> {
  const base = process.env.E2E_BASE_URL;
  if (!base) {
    throw new Error('E2E_BASE_URL is not set (global setup did not run).');
  }
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(`${err.name}: ${err.message}`);
  });

  await installEmulatedHeadset(page);
  await page.goto(`${base}/${templatePath}?debug=1`);
  await page.waitForFunction(
    () =>
      (window as unknown as IwerDebugWindow).xb?.core?.lifecycle === 'running',
    null,
    {timeout: 30_000}
  );
  return pageErrors;
}

async function setHeadsetPose(
  page: Page,
  position: Vec3,
  yaw: number,
  pitch: number
): Promise<void> {
  const quat = yawPitchQuaternion(yaw, pitch);
  await page.evaluate(
    ([pos, q]) => {
      const device = (window as unknown as IwerDebugWindow).__xrDevice;
      device.position.set(pos[0], pos[1], pos[2]);
      device.quaternion.set(q[0], q[1], q[2], q[3]);
    },
    [position, quat] as const
  );
}

async function enterXRAndWaitFrames(page: Page, frames = 5): Promise<void> {
  await page.evaluate(async () => {
    const core = (window as unknown as IwerDebugWindow).xb?.core;
    if (!core) throw new Error('window.xb.core is not initialized.');
    await core.webXRSessionManager.startSession();
  });
  await page.waitForFunction(
    () =>
      (window as unknown as IwerDebugWindow).xb?.core?.renderer.xr
        .isPresenting === true,
    null,
    {timeout: 20_000}
  );
  await waitForXRFrames(page, frames);
}

async function waitForXRFrames(page: Page, frames = 5): Promise<void> {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve, reject) => {
        const session = (
          window as unknown as IwerDebugWindow
        ).xb?.core?.renderer.xr.getSession();
        if (!session) {
          reject(new Error('No active XR session.'));
          return;
        }
        let remaining = count;
        const onFrame = () => {
          if (--remaining <= 0) {
            resolve();
          } else {
            session.requestAnimationFrame(onFrame);
          }
        };
        session.requestAnimationFrame(onFrame);
      }),
    frames
  );
}

function readWorldPose(page: Page, kind: ObjectKind): Promise<WorldPose> {
  return page.evaluate((kind) => {
    const xb = (window as unknown as IwerDebugWindow).xb;
    if (!xb?.core) {
      throw new Error('window.xb.core is not initialized.');
    }
    const {camera, scene} = xb.core;
    let target: Object3DLike | undefined;

    if (kind === 'color-cylinder') {
      target = scene.getObjectByName('Color cylinder');
    } else {
      scene.traverse((object) => {
        if (!target && object instanceof xb.UICard) {
          target = object;
        }
      });
    }

    if (!target) {
      throw new Error(`Could not find ${kind} in scene.`);
    }

    camera.updateWorldMatrix(true, false);
    target.updateWorldMatrix(true, false);
    const cam = camera.matrixWorld.elements;
    const obj = target.matrixWorld.elements;
    return {
      cameraPos: [cam[12], cam[13], cam[14]] as Vec3,
      objectPos: [obj[12], obj[13], obj[14]] as Vec3,
      objectUp: [obj[4], obj[5], obj[6]] as Vec3,
      objectForward: [-obj[8], -obj[9], -obj[10]] as Vec3,
      objectVisible: target.visible,
    };
  }, kind);
}

function expectYawAlignedPlacement(
  pose: WorldPose,
  headsetPos: Vec3,
  yaw: number,
  offset: Vec3
) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  // Live XR camera should track the posed headset (Three.js places the stereo
  // union camera ~1.7cm behind the eye midpoint so its frustum covers both eyes).
  expect(Math.abs(pose.cameraPos[0] - headsetPos[0])).toBeLessThan(0.05);
  expect(Math.abs(pose.cameraPos[1] - headsetPos[1])).toBeLessThan(0.05);
  expect(Math.abs(pose.cameraPos[2] - headsetPos[2])).toBeLessThan(0.05);

  const expectedPos: Vec3 = [
    pose.cameraPos[0] + offset[0] * cos + offset[2] * sin,
    pose.cameraPos[1] + offset[1],
    pose.cameraPos[2] - offset[0] * sin + offset[2] * cos,
  ];

  // Placed object should sit at the yaw-rotated offset relative to the live XR
  // camera with pitch ignored (vertical offset equals offset.y, local up +Y).
  expect(pose.objectPos[0]).toBeCloseTo(expectedPos[0], 2);
  expect(pose.objectPos[1]).toBeCloseTo(expectedPos[1], 2);
  expect(pose.objectPos[2]).toBeCloseTo(expectedPos[2], 2);
  expect(pose.objectUp[0]).toBeCloseTo(0, 2);
  expect(pose.objectUp[1]).toBeCloseTo(1, 2);
  expect(pose.objectUp[2]).toBeCloseTo(0, 2);
  expect(pose.objectForward[0]).toBeCloseTo(-sin, 2);
  expect(pose.objectForward[1]).toBeCloseTo(0, 2);
  expect(pose.objectForward[2]).toBeCloseTo(-cos, 2);
}

test('moves templates/00_basic Color cylinder from desktop fallback to live XR pose', async ({
  page,
}) => {
  const pageErrors = await bootTemplateWithHeadset(
    page,
    'templates/00_basic/index.html'
  );

  // Before XR starts, PlaceInFront uses the desktop origin fallback.
  const beforeXR = await readWorldPose(page, 'color-cylinder');
  expect(beforeXR.objectPos[0]).toBeCloseTo(0, 2);
  expect(beforeXR.objectPos[1]).toBeCloseTo(-0.3, 2);
  expect(beforeXR.objectPos[2]).toBeCloseTo(-1.5, 2);

  const headsetPos: Vec3 = [0.4, 1.65, -0.3];
  const yaw = Math.PI / 3;
  const pitch = -0.2;
  await setHeadsetPose(page, headsetPos, yaw, pitch);
  await enterXRAndWaitFrames(page);

  const placed = await readWorldPose(page, 'color-cylinder');
  expectYawAlignedPlacement(placed, headsetPos, yaw, [0, -0.3, -1.5]);

  // Moving the headset later must not drag the placed object along.
  await setHeadsetPose(page, [1.2, 1.8, 0.5], -Math.PI / 4, 0.15);
  await waitForXRFrames(page);

  const afterMove = await readWorldPose(page, 'color-cylinder');
  expect(afterMove.objectPos[0]).toBeCloseTo(placed.objectPos[0], 2);
  expect(afterMove.objectPos[1]).toBeCloseTo(placed.objectPos[1], 2);
  expect(afterMove.objectPos[2]).toBeCloseTo(placed.objectPos[2], 2);
  expect(pageErrors).toEqual([]);
});

test('moves templates/01_spatial_ui UICard from desktop fallback to live XR pose', async ({
  page,
}) => {
  const pageErrors = await bootTemplateWithHeadset(
    page,
    'templates/01_spatial_ui/index.html'
  );

  const beforeXR = await readWorldPose(page, 'ui-card');
  expect(beforeXR.objectPos[0]).toBeCloseTo(0, 2);
  expect(beforeXR.objectPos[1]).toBeCloseTo(0, 2);
  expect(beforeXR.objectPos[2]).toBeCloseTo(-1.1, 2);

  const headsetPos: Vec3 = [-0.5, 1.7, 0.25];
  const yaw = -Math.PI / 4;
  const pitch = 0.25;
  await setHeadsetPose(page, headsetPos, yaw, pitch);
  await enterXRAndWaitFrames(page);

  const placed = await readWorldPose(page, 'ui-card');
  expectYawAlignedPlacement(placed, headsetPos, yaw, [0, 0, -1.1]);
  expect(pageErrors).toEqual([]);
});

test('reveals templates/16_system_keyboard UICard on first tracked XR frame via onPlaced', async ({
  page,
}) => {
  const pageErrors = await bootTemplateWithHeadset(
    page,
    'templates/16_system_keyboard/index.html'
  );

  const beforeXR = await readWorldPose(page, 'ui-card');
  expect(beforeXR.objectVisible).toBe(false);

  const headsetPos: Vec3 = [0.25, 1.6, -0.4];
  const yaw = Math.PI / 6;
  const pitch = -0.15;
  await setHeadsetPose(page, headsetPos, yaw, pitch);
  await enterXRAndWaitFrames(page);

  const placed = await readWorldPose(page, 'ui-card');
  expect(placed.objectVisible).toBe(true);
  expectYawAlignedPlacement(placed, headsetPos, yaw, [0, 0, -1.1]);
  expect(pageErrors).toEqual([]);
});
