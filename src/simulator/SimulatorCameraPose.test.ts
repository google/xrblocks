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
          position: [0.25, 1.2, -0.5],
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

describe('Simulator camera pose and navmesh eyeHeight', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies manifest initialCameraPose on startup and environment switches', async () => {
    const f = await createSimulator();
    try {
      expect(f.camera.position.toArray()).toEqual([0.25, 1.2, -0.5]);
      const expectedQuat = new THREE.Quaternion(0, 2, 0, 2).normalize();
      expect(f.camera.quaternion.angleTo(expectedQuat)).toBeCloseTo(0, 5);

      // Switching to a manifest with its own initialCameraPose moves the camera.
      await f.simulator.setEnvironment(
        'Room B',
        manifestUrl({
          objects: [],
          initialCameraPose: {position: [-1, 1.35, 2]},
        })
      );
      expect(f.camera.position.toArray()).toEqual([-1, 1.35, 2]);
      expect(f.camera.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(
        0,
        5
      );

      // Switching to a manifest without initialCameraPose keeps the current pose.
      f.camera.position.set(0.4, 1.35, -0.8);
      await f.simulator.setEnvironment('Room C', manifestUrl({objects: []}));
      expect(f.camera.position.toArray()).toEqual([0.4, 1.35, -0.8]);
    } finally {
      f.dispose();
    }
  });

  it('prefers explicit initialCameraPosition on startup and falls back when manifest omits pose', async () => {
    const overridden = await createSimulator((options) => {
      options.simulator.initialCameraPosition = {x: 1, y: 1.65, z: -2};
    });
    try {
      expect(overridden.camera.position.toArray()).toEqual([1, 1.65, -2]);
    } finally {
      overridden.dispose();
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

  it('keeps camera height on a y = 0 navmesh when navMesh.eyeHeight is unset, and honors explicit overrides', async () => {
    const floorGeometry = new THREE.PlaneGeometry(6, 6);
    floorGeometry.rotateX(-Math.PI / 2);

    const navMesh = new SimulatorNavMesh();
    try {
      navMesh.enabled = true;
      await navMesh.setGeometry(floorGeometry);
      navMesh.setDefaultEyeHeight(1.2);

      const camera = new THREE.PerspectiveCamera();
      camera.position.set(0, 1.2, 0);
      navMesh.applyUserMovement(camera, new THREE.Vector3(0.5, 1.2, -0.5));
      expect(camera.position.x).toBeCloseTo(0.5, 4);
      expect(camera.position.y).toBeCloseTo(1.2, 4);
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
