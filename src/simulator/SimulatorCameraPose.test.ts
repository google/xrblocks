import * as THREE from 'three';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {Registry} from '../core/components/Registry';
import {ScriptsManager} from '../core/components/ScriptsManager';
import {WaitFrame} from '../core/components/WaitFrame';
import {Options} from '../core/Options';
import {Depth} from '../depth/Depth';
import {Input} from '../input/Input';
import {Interaction} from '../interaction/Interaction';
import {World} from '../world/World';
import {Simulator} from './Simulator';
import {SimulatorOptions} from './SimulatorOptions';
import {SimulatorNavMesh} from './internal/navmesh/SimulatorNavMesh';

function manifestUrl(manifest: Record<string, unknown>) {
  return `data:application/json,${encodeURIComponent(JSON.stringify(manifest))}`;
}

async function createSimulator(configure?: (options: Options) => void) {
  const options = new Options();
  options.world.enabled = false;
  options.world.planes.enabled = false;
  options.depth.enabled = false;
  options.simulator.deviceCamera.enabled = false;
  options.simulator.simulatorSettingsPanel.enabled = false;
  options.simulator.instructions.enabled = false;
  options.simulator.handPosePanel.enabled = false;
  options.simulator.renderToRenderTexture = false;
  options.simulator.environments = [
    {
      name: 'Room A',
      manifestPath: manifestUrl({
        objects: [],
        initialCameraPose: {
          position: [0.25, 1.35, -0.5],
          quaternion: [0, 2, 0, 2],
        },
      }),
    },
  ];
  configure?.(options);

  const renderer = {
    isWebGLRenderer: true,
    domElement: document.createElement('canvas'),
    extensions: {has: () => false},
    shadowMap: {enabled: false, type: THREE.BasicShadowMap},
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getSize: (target: THREE.Vector2) => target.set(128, 128),
    getPixelRatio: () => 1,
    render: () => {},
    clearDepth: () => {},
  };
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 20);
  const scene = new THREE.Scene();
  const timer = new THREE.Timer();
  const world = new World();
  await world.init({
    options: options.world,
    camera,
    timer,
    waitFrame: new WaitFrame(),
  });
  const input = new Input();
  const interaction = new Interaction({
    callbacks: new ScriptsManager(async () => {}),
  });
  const depth = new Depth();
  const registry = new Registry();
  const simulator = new Simulator(() => {}, renderer as never);

  await simulator.init({
    simulatorOptions: options.simulator,
    input,
    interaction,
    timer,
    camera,
    scene,
    registry,
    options,
    depth,
    world,
  });

  return {
    simulator,
    camera,
    dispose() {
      simulator.dispose();
      world.dispose();
      input.dispose();
      timer.dispose();
    },
  };
}

describe('Simulator camera pose, options compatibility, and navmesh eyeHeight', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies manifest initialCameraPose on startup, preserves pose on runtime switches, and resets only when requested', async () => {
    const f = await createSimulator();
    try {
      expect(f.camera.position.toArray()).toEqual([0.25, 1.35, -0.5]);
      const expectedQuat = new THREE.Quaternion(0, 2, 0, 2).normalize();
      expect(f.camera.quaternion.angleTo(expectedQuat)).toBeCloseTo(0, 5);

      // Default runtime switch preserves the user's current camera pose.
      f.camera.position.set(0.4, 1.6, -0.8);
      await f.simulator.setEnvironment(
        'Room B',
        manifestUrl({
          objects: [],
          initialCameraPose: {position: [-1, 1.2, 2]},
        })
      );
      expect(f.camera.position.toArray()).toEqual([0.4, 1.6, -0.8]);
      expect(f.camera.quaternion.angleTo(expectedQuat)).toBeCloseTo(0, 5);

      // Opt-in resetCameraPose applies the new manifest's initialCameraPose.
      await f.simulator.setEnvironment(
        'Room B',
        manifestUrl({
          objects: [],
          initialCameraPose: {position: [-1, 1.2, 2]},
        }),
        {resetCameraPose: true}
      );
      expect(f.camera.position.toArray()).toEqual([-1, 1.2, 2]);
      expect(f.camera.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(
        0,
        5
      );
    } finally {
      f.dispose();
    }
  });

  it('uses consistent initialCameraPosition override precedence on startup and opt-in reset, via assignment, mutation, or constructor merge', async () => {
    const mutated = await createSimulator((options) => {
      options.simulator.initialCameraPosition.y = 1.65;
    });
    try {
      expect(mutated.camera.position.toArray()).toEqual([0, 1.65, 0]);
      // Manifest quaternion still pairs with the overridden position on startup.
      const expectedQuat = new THREE.Quaternion(0, 2, 0, 2).normalize();
      expect(mutated.camera.quaternion.angleTo(expectedQuat)).toBeCloseTo(0, 5);

      // Opt-in reset on switch respects the same initialCameraPosition override.
      mutated.camera.position.set(3, 2, 3);
      await mutated.simulator.setEnvironment(
        'Room B',
        manifestUrl({
          objects: [],
          initialCameraPose: {position: [-1, 1.2, 2]},
        }),
        {resetCameraPose: true}
      );
      expect(mutated.camera.position.toArray()).toEqual([0, 1.65, 0]);
    } finally {
      mutated.dispose();
    }

    const merged = await createSimulator((options) => {
      options.simulator = new SimulatorOptions({
        initialCameraPosition: {x: 1, y: 1.7, z: -2},
        deviceCamera: {enabled: false},
        simulatorSettingsPanel: {enabled: false},
        instructions: {enabled: false},
        handPosePanel: {enabled: false},
        renderToRenderTexture: false,
        environments: options.simulator.environments,
      });
    });
    try {
      expect(merged.camera.position.toArray()).toEqual([1, 1.7, -2]);
    } finally {
      merged.dispose();
    }

    const fallback = await createSimulator((options) => {
      options.simulator.environments = [
        {name: 'Empty', manifestPath: manifestUrl({objects: []})},
      ];
    });
    try {
      expect(fallback.camera.position.toArray()).toEqual([0, 1.5, 0]);
    } finally {
      fallback.dispose();
    }
  });

  it('keeps SimulatorOptions camera position, navMesh.eyeHeight, and Options.camera.fov non-optional', () => {
    const options = new Options();
    expect(options.camera.fov).toBe(75);
    expect(options.simulator.initialCameraPosition).toEqual({
      x: 0,
      y: 1.5,
      z: 0,
    });
    expect(options.simulator.navMesh.eyeHeight).toBe(1.5);

    options.simulator.initialCameraPosition.y = 1.6;
    expect(options.simulator.navMesh.eyeHeight).toBe(1.6);

    options.simulator.navMesh.eyeHeight = 1.8;
    expect(options.simulator.navMesh.eyeHeight).toBe(1.8);
  });

  it('keeps camera height on a y = 0 navmesh when navMesh.eyeHeight is unset, and honors explicit overrides', async () => {
    const floorGeometry = new THREE.PlaneGeometry(6, 6);
    floorGeometry.rotateX(-Math.PI / 2);

    const navMesh = new SimulatorNavMesh();
    try {
      navMesh.enabled = true;
      await navMesh.setGeometry(floorGeometry);
      navMesh.setDefaultEyeHeight(1.35);

      const camera = new THREE.PerspectiveCamera();
      camera.position.set(0, 1.35, 0);
      navMesh.applyUserMovement(camera, new THREE.Vector3(0.5, 1.35, -0.5));
      expect(camera.position.x).toBeCloseTo(0.5, 4);
      expect(camera.position.y).toBeCloseTo(1.35, 4);
      expect(camera.position.z).toBeCloseTo(-0.5, 4);

      // Explicit eyeHeight override lifts the camera to that height above the y = 0 navmesh.
      navMesh.commitEnvironment({enabled: true, eyeHeight: 1.65});
      await navMesh.setGeometry(floorGeometry);
      camera.position.set(0, 1.65, 0);
      navMesh.applyUserMovement(camera, new THREE.Vector3(0.2, 1.65, -0.2));
      expect(camera.position.y).toBeCloseTo(1.65, 4);
    } finally {
      navMesh.dispose();
      floorGeometry.dispose();
    }
  });
});
