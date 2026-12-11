import {expect, test, type Page} from '@playwright/test';

type Vec3 = [number, number, number];

type Object3DLike = {
  name?: string;
  isMesh?: boolean;
  geometry?: {type?: string};
  children: Object3DLike[];
  rotation: {y: number};
  matrixWorld: {elements: number[]};
  updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void;
  getObjectByName(name: string): Object3DLike | undefined;
  traverse(callback: (object: Object3DLike) => void): void;
};

type DebugWindow = {
  xb?: {
    PlaceInFront: new () => unknown;
    UICard: new () => unknown;
    core?: {
      lifecycle?: string;
      camera: Object3DLike;
      scene: Object3DLike;
    };
  };
};

type ObjectKind = 'color-cylinder' | 'ui-card' | 'showcase-cube';

type CameraAndObjectPose = {
  cameraPos: Vec3;
  objectPos: Vec3;
  objectRotationY: number;
};

test.describe.configure({mode: 'parallel'});

test.beforeEach(({browserName: _browserName}, info) => {
  test.skip(
    info.project.name !== 'sim-webgl',
    'Templates use the default WebGL renderer.'
  );
});

async function bootTemplateInSimulator(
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

  await page.goto(`${base}/${templatePath}?debug=1&xrAutomation=1`);
  await page.waitForFunction(
    () => (window as unknown as DebugWindow).xb?.core?.lifecycle === 'running',
    null,
    {timeout: 30_000}
  );
  await waitForAnimationFrames(page, 2);
  return pageErrors;
}

function readCameraAndObjectPose(
  page: Page,
  kind: ObjectKind
): Promise<CameraAndObjectPose> {
  return page.evaluate((kind) => {
    const xb = (window as unknown as DebugWindow).xb;
    if (!xb?.core) {
      throw new Error('window.xb.core is not initialized.');
    }
    const {camera, scene} = xb.core;
    let target: Object3DLike | undefined;

    if (kind === 'color-cylinder') {
      target = scene.getObjectByName('Color cylinder');
    } else if (kind === 'ui-card') {
      scene.traverse((object) => {
        if (!target && object instanceof xb.UICard) {
          target = object;
        }
      });
    } else {
      scene.traverse((object) => {
        if (
          !target &&
          object.isMesh &&
          object.geometry?.type === 'BoxGeometry' &&
          object.children.some((child) => child instanceof xb.PlaceInFront)
        ) {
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
      objectRotationY: target.rotation.y,
    };
  }, kind);
}

function expectOffsetFromCamera(
  pose: CameraAndObjectPose,
  expectedOffset: Vec3
) {
  // Simulator should place the camera at an eye height above the floor, while
  // staying resilient to simulator eye-height changes (e.g. 1.5m vs 1.2m).
  expect(pose.cameraPos[1]).toBeGreaterThan(0.5);
  expect(pose.objectPos[0] - pose.cameraPos[0]).toBeCloseTo(
    expectedOffset[0],
    2
  );
  expect(pose.objectPos[1] - pose.cameraPos[1]).toBeCloseTo(
    expectedOffset[1],
    2
  );
  expect(pose.objectPos[2] - pose.cameraPos[2]).toBeCloseTo(
    expectedOffset[2],
    2
  );
}

async function waitForAnimationFrames(page: Page, count = 4): Promise<void> {
  await page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let remaining = frames;
        const step = () => {
          if (--remaining <= 0) {
            resolve();
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

test('places templates/00_basic Color cylinder at its eye-relative offset', async ({
  page,
}) => {
  const pageErrors = await bootTemplateInSimulator(
    page,
    'templates/00_basic/index.html'
  );
  expect(pageErrors).toEqual([]);

  const pose = await readCameraAndObjectPose(page, 'color-cylinder');
  expectOffsetFromCamera(pose, [0, -0.3, -1.5]);
});

test('places templates/01_spatial_ui UICard at its eye-relative offset', async ({
  page,
}) => {
  const pageErrors = await bootTemplateInSimulator(
    page,
    'templates/01_spatial_ui/index.html'
  );
  expect(pageErrors).toEqual([]);

  const pose = await readCameraAndObjectPose(page, 'ui-card');
  expectOffsetFromCamera(pose, [0, 0, -1.1]);
});

test('places templates/14_simulator_setup showcase cube and keeps its update loop running', async ({
  page,
}) => {
  const pageErrors = await bootTemplateInSimulator(
    page,
    'templates/14_simulator_setup/index.html'
  );
  expect(pageErrors).toEqual([]);

  const initial = await readCameraAndObjectPose(page, 'showcase-cube');
  expectOffsetFromCamera(initial, [0, -0.05, -1.2]);

  await waitForAnimationFrames(page, 6);
  const later = await readCameraAndObjectPose(page, 'showcase-cube');
  expect(later.objectRotationY).not.toBeCloseTo(initial.objectRotationY, 3);
  expectOffsetFromCamera(later, [0, -0.05, -1.2]);
  expect(pageErrors).toEqual([]);
});
