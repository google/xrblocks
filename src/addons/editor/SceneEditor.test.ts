import * as THREE from 'three';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect() {}}), destination: {}};
  });
});

vi.mock('three', async (importOriginal) => {
  const original = await importOriginal<typeof import('three')>();
  return {
    ...original,
    WebGLRenderer: class {
      setPixelRatio() {}
      setSize() {}
      render() {}
      dispose() {}
    },
  };
});

import * as xb from 'xrblocks';
import {ScriptsManager} from '../../core/components/ScriptsManager';
import {SceneEditor} from './SceneEditor';

const cleanup: Array<() => void | Promise<void>> = [];

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', {status: 200}))
  );
});

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
  xb.core.simulatorRunning = false;
  xb.core.simulator = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('starts inert and refreshes editorActive before child updates on mode switches', async () => {
  const scene = new THREE.Scene();
  const scripts = new ScriptsManager(async (script) => {
    await script.init({});
  });
  const editor = new SceneEditor();
  cleanup.push(async () => {
    await scripts.dispose();
    editor.dispose();
  });

  // Immediately inert at construction before any update() frame runs.
  expect(editor.selectionManager.editorActive).toBe(false);
  expect(editor.commandHistory.editorActive).toBe(false);
  expect(editor.root.style.display).toBe('none');

  scene.add(editor);
  // Mirror Core.syncInitialScripts(): settle Pass 1 (SceneEditor) and Pass 2
  // (child scripts added during SceneEditor.init()).
  for (let pass = 0; pass < 4; pass++) {
    const settled = await scripts.syncScriptsWithScene(scene);
    if (settled.length === 0) break;
  }

  // Select a dummy object so TransformGizmo visibility tracks editorActive.
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial()
  );
  scene.add(mesh);
  const instance = {
    id: 'box-1',
    fileName: 'box.glb',
    assetPath: './Models/box.glb',
    object: mesh,
    definition: {id: 'box-1', model: './Models/box.glb'},
    locked: false,
  };
  editor.sceneManager.instances.set(instance.id, instance);
  editor.selectionManager.select(instance);

  // Frame 1 outside Editor mode: gizmo and highlights remain hidden.
  scripts.update(16, {} as XRFrame);
  expect(editor.selectionManager.editorActive).toBe(false);
  expect(editor.transformGizmo.visible).toBe(false);
  expect(editor.selectionManager.highlights.get(instance)?.visible).toBe(false);

  // Switch into Editor mode: SceneEditor.update() must run before its children
  // so TransformGizmo and SelectionManager observe editorActive === true on the
  // very same frame (no one-frame lag).
  const controls = {simulatorMode: xb.SimulatorMode.EDITOR};
  xb.core.simulatorRunning = true;
  xb.core.simulator = {
    controls,
  } as unknown as xb.Core['simulator'];

  scripts.update(32, {} as XRFrame);
  expect(editor.selectionManager.editorActive).toBe(true);
  expect(editor.commandHistory.editorActive).toBe(true);
  expect(editor.root.style.display).toBe('');
  expect(editor.transformGizmo.visible).toBe(true);
  expect(editor.selectionManager.highlights.get(instance)?.visible).toBe(true);

  // Switch out of Editor mode: children immediately become inert on the same frame.
  controls.simulatorMode = xb.SimulatorMode.USER;
  scripts.update(48, {} as XRFrame);
  expect(editor.selectionManager.editorActive).toBe(false);
  expect(editor.commandHistory.editorActive).toBe(false);
  expect(editor.root.style.display).toBe('none');
  expect(editor.transformGizmo.visible).toBe(false);
  expect(editor.selectionManager.highlights.get(instance)?.visible).toBe(false);

  // Entering a real XR session immediately forces editorActive false.
  controls.simulatorMode = xb.SimulatorMode.EDITOR;
  scripts.update(64, {} as XRFrame);
  expect(editor.selectionManager.editorActive).toBe(true);
  editor.onXRSessionStarted();
  expect(editor.selectionManager.editorActive).toBe(false);
  expect(editor.commandHistory.editorActive).toBe(false);
  expect(editor.root.style.display).toBe('none');
});
