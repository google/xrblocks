import {expect, type Page} from '@playwright/test';

export const DEMO_PATH = 'demos/session_replay/index.html';

type DemoWindow = {
  xb: {
    UIButton: new () => unknown;
    core: {
      simulatorRunning: boolean;
      scene: {traverse(fn: (object: DemoObject) => void): void};
      camera: {
        position: {x: number; y: number; z: number; clone(): unknown};
      };
      renderer: {domElement: HTMLCanvasElement};
      input: {
        mouseController: {userData: {connected: boolean}};
        controllers: {userData: {selected?: boolean}}[];
      };
      simulator: {
        options: {environments: {name?: string; manifestPath: string}[]};
        activeEnvironment?: {name?: string};
        simulatorControllerState: {
          currentControllerIndex: number;
          localControllerPositions: {x: number; y: number; z: number}[];
          localControllerOrientations: {identity(): void}[];
        };
        setEnvironment(name: string, manifestPath: string): Promise<void>;
      };
    };
  };
};

type DemoObject = {
  label?: string;
  colorIndex?: number;
  position: {x: number};
  getWorldPosition(target: unknown): {
    x: number;
    y: number;
    z: number;
    project(camera: unknown): {x: number; y: number};
  };
};

export function demoUrl(): string {
  const base = process.env.E2E_BASE_URL;
  if (!base) {
    throw new Error('E2E_BASE_URL is not set (global setup did not run).');
  }
  return `${base}/${DEMO_PATH}?debug=1`;
}

/** Opens the demo in the desktop simulator and waits for its panel. */
export async function bootDemoInSimulator(page: Page): Promise<void> {
  await page.goto(demoUrl());
  await page.waitForFunction(
    () => (window as unknown as DemoWindow).xb?.core?.simulatorRunning === true,
    undefined,
    {timeout: 30_000}
  );
  // The panel is laid out once the Record button sits left of the card centre.
  await expect
    .poll(async () => (await buttonWorldX(page, 'Record')) ?? 0, {
      timeout: 20_000,
    })
    .toBeLessThan(-0.05);
}

async function buttonWorldX(page: Page, label: string) {
  return page.evaluate((label) => {
    const {xb} = window as unknown as DemoWindow;
    let x: number | undefined;
    xb.core.scene.traverse((object) => {
      if (object instanceof xb.UIButton && object.label === label) {
        x = object.getWorldPosition(xb.core.camera.position.clone()).x;
      }
    });
    return x;
  }, label);
}

/** Page coordinates of a 3D panel button's centre. */
export async function panelButtonCenter(page: Page, label: string) {
  const [point] = await projectObjects(page, {button: label});
  if (!point) throw new Error(`No panel button labelled ${label}.`);
  return point;
}

export async function clickPanelButton(page: Page, label: string) {
  const {x, y} = await panelButtonCenter(page, label);
  await page.mouse.click(x, y);
}

/** Page coordinates of each cube's centre. */
export function cubeCenters(page: Page) {
  return projectObjects(page, {cubes: true});
}

function projectObjects(
  page: Page,
  query: {button?: string; cubes?: boolean}
): Promise<{x: number; y: number}[]> {
  return page.evaluate((query) => {
    const {xb} = window as unknown as DemoWindow;
    const found: DemoObject[] = [];
    xb.core.scene.traverse((object) => {
      const isButton =
        object instanceof xb.UIButton && object.label === query.button;
      const isCube = query.cubes && typeof object.colorIndex === 'number';
      if (isButton || isCube) found.push(object);
    });
    const rect = xb.core.renderer.domElement.getBoundingClientRect();
    return found.map((object) => {
      const ndc = object
        .getWorldPosition(xb.core.camera.position.clone())
        .project(xb.core.camera);
      return {
        x: rect.left + ((ndc.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - ndc.y) / 2) * rect.height,
      };
    });
  }, query);
}

export function isMouseConnected(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      (window as unknown as DemoWindow).xb.core.input.mouseController.userData
        .connected
  );
}

/** Cube color indices, ordered left to right. */
export function cubeColors(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const {xb} = window as unknown as DemoWindow;
    const cubes: DemoObject[] = [];
    xb.core.scene.traverse((object) => {
      if (typeof object.colorIndex === 'number') cubes.push(object);
    });
    return cubes
      .sort((a, b) => a.position.x - b.position.x)
      .map((cube) => cube.colorIndex as number);
  });
}

export function toolbar(page: Page) {
  const bar = page.locator('body > div').filter({has: page.locator('input')});
  return {
    status: bar.locator('span'),
    record: bar.getByRole('button', {name: /^(Record|Stop)$/}),
    replay: bar.getByRole('button', {name: 'Replay'}),
    save: bar.getByRole('button', {name: 'Save'}),
    load: bar.getByRole('button', {name: 'Load'}),
    file: bar.locator('input[type=file]'),
  };
}

/** Waits until the app has drawn `count` more frames. */
export async function waitForFrames(page: Page, count = 2) {
  await page.evaluate(async (count) => {
    // The app draws in requestAnimationFrame, so `count` whole frames have
    // run once one more tick than that has passed.
    for (let i = 0; i <= count; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, count);
}

/** Waits until a controller or hand is selecting, or until none is. */
export async function waitForSelection(page: Page, selected: boolean) {
  await page.waitForFunction(
    (selected) =>
      (window as unknown as DemoWindow).xb.core.input.controllers.some(
        (controller) => controller.userData.selected === true
      ) === selected,
    selected
  );
}

/** Aligns the active simulator hand with the leftmost cube regardless of camera height. */
async function aimActiveHandAtCube(page: Page) {
  const moved = await page.evaluate(() => {
    const {xb} = window as unknown as DemoWindow;
    const cubes: DemoObject[] = [];
    xb.core.scene.traverse((object) => {
      if (typeof object.colorIndex === 'number') cubes.push(object);
    });
    const target = cubes.sort((a, b) => a.position.x - b.position.x)[0];
    if (!target) return false;
    const cubeWorld = target.getWorldPosition(xb.core.camera.position.clone());
    const state = xb.core.simulator.simulatorControllerState;
    const localPos =
      state.localControllerPositions[state.currentControllerIndex];
    const desiredX = cubeWorld.x - xb.core.camera.position.x;
    const desiredY = cubeWorld.y - xb.core.camera.position.y;
    if (
      Math.abs(localPos.x - desiredX) < 0.005 &&
      Math.abs(localPos.y - desiredY) < 0.005
    ) {
      return false;
    }
    localPos.x = desiredX;
    localPos.y = desiredY;
    state.localControllerOrientations[state.currentControllerIndex].identity();
    return true;
  });
  if (moved) {
    await waitForFrames(page);
  }
}

/** Pinches and releases the active simulator hand (Space toggles pinch). */
export async function pinch(page: Page) {
  await aimActiveHandAtCube(page);
  for (const selected of [true, false]) {
    await page.keyboard.press('Space');
    await waitForSelection(page, selected);
    // Space changes the selection right away, so let the app's scripts see it.
    await waitForFrames(page);
  }
}

/** Clicks Save and returns the downloaded recording. */
export async function saveRecording(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    toolbar(page).save.dispatchEvent('click'),
  ]);
  const path = await download.path();
  const {readFileSync} = await import('node:fs');
  return {
    name: download.suggestedFilename(),
    text: readFileSync(path, 'utf8'),
  };
}

export function loadRecording(page: Page, name: string, text: string) {
  return toolbar(page).file.setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
}

/** Name of the simulator room that is currently loaded. */
export function activeRoom(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () =>
      (window as unknown as DemoWindow).xb.core.simulator.activeEnvironment
        ?.name
  );
}

/** Switches the simulator to one of its configured rooms, by name. */
export function switchRoom(page: Page, name: string): Promise<void> {
  return page.evaluate(async (name) => {
    const {simulator} = (window as unknown as DemoWindow).xb.core;
    const room = simulator.options.environments.find((e) => e.name === name);
    if (!room) throw new Error(`No simulator room named ${name}.`);
    await simulator.setEnvironment(name, room.manifestPath);
  }, name);
}
