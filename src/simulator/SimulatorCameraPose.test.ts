import * as THREE from 'three';
import {GLTFLoader, type GLTF} from 'three/addons/loaders/GLTFLoader.js';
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
import {parseSimulatorSceneManifest} from './scene/SimulatorEnvironmentManifest';

function manifestUrl(manifest: Record<string, unknown>) {
  return `data:application/json,${encodeURIComponent(JSON.stringify(manifest))}`;
}

function configureMinimalSimulatorOptions(simulator: SimulatorOptions) {
  simulator.deviceCamera.enabled = false;
  simulator.simulatorSettingsPanel.enabled = false;
  simulator.instructions.enabled = false;
  simulator.handPosePanel.enabled = false;
  simulator.renderToRenderTexture = false;
}

async function createSimulator(
  configure?: (options: Options) => Options | void
) {
  const defaultOptions = new Options();
  defaultOptions.world.enabled = false;
  defaultOptions.world.planes.enabled = false;
  defaultOptions.depth.enabled = false;
  configureMinimalSimulatorOptions(defaultOptions.simulator);
  defaultOptions.simulator.environments = [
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
  const options = configure?.(defaultOptions) ?? defaultOptions;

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

  it('does not overwrite the camera pose when a resetCameraPose environment switch is superseded or disposed mid-load', async () => {
    let finishSlowRoom: (() => void) | undefined;
    const originalLoad = GLTFLoader.prototype.load;
    vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation(function (
      this: GLTFLoader,
      url,
      loaded,
      onProgress,
      onError
    ) {
      if (url.endsWith('slow-room.glb')) {
        finishSlowRoom = () => {
          loaded({scene: new THREE.Group()} as GLTF);
        };
        return;
      }
      return originalLoad.call(this, url, loaded, onProgress, onError);
    });

    const f = await createSimulator();
    let superseded: Promise<void> | undefined;
    try {
      superseded = f.simulator.setEnvironment(
        'Slow Room',
        manifestUrl({
          scenePath: 'https://example.com/slow-room.glb',
          objects: [],
          initialCameraPose: {position: [5, 5, 5]},
        }),
        {resetCameraPose: true}
      );
      await vi.waitFor(() => {
        expect(finishSlowRoom).toBeDefined();
      });

      // Switch to Room B preserving the current pose before Slow Room finishes.
      f.camera.position.set(0.4, 1.6, -0.8);
      await f.simulator.setEnvironment(
        'Room B',
        manifestUrl({
          objects: [],
          initialCameraPose: {position: [-1, 1.2, 2]},
        })
      );
      finishSlowRoom!();
      await superseded;

      expect(f.simulator.activeEnvironment?.name).toBe('Room B');
      expect(f.camera.position.toArray()).toEqual([0.4, 1.6, -0.8]);

      // Disposing mid-manifest-fetch also prevents the stale switch from touching camera pose.
      let resolveFetch: ((response: Response) => void) | undefined;
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (String(input) === 'https://example.com/disposed-room.json') {
          return new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          });
        }
        return realFetch(input, init);
      });

      const pendingAfterDispose = f.simulator.setEnvironment(
        'Disposed Room',
        'https://example.com/disposed-room.json',
        {resetCameraPose: true}
      );
      await vi.waitFor(() => {
        expect(resolveFetch).toBeDefined();
      });
      f.camera.position.set(1, 2, 3);
      f.simulator.dispose();
      resolveFetch!(
        new Response(
          JSON.stringify({
            objects: [],
            initialCameraPose: {position: [9, 9, 9]},
          }),
          {status: 200, headers: {'content-type': 'application/json'}}
        )
      );
      await pendingAfterDispose;
      expect(f.camera.position.toArray()).toEqual([1, 2, 3]);
    } finally {
      finishSlowRoom?.();
      await superseded;
      f.dispose();
    }
  });

  it('does not lock navMesh.eyeHeight when assigning a partial options.simulator.navMesh object', async () => {
    const originalLoad = GLTFLoader.prototype.load;
    vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation(function (
      this: GLTFLoader,
      url,
      loaded,
      onProgress,
      onError
    ) {
      if (url === 'https://example.com/floor-navmesh.glb') {
        const geometry = new THREE.PlaneGeometry(6, 6);
        geometry.rotateX(-Math.PI / 2);
        const group = new THREE.Group();
        group.add(new THREE.Mesh(geometry));
        loaded({scene: group} as GLTF);
        return;
      }
      return originalLoad.call(this, url, loaded, onProgress, onError);
    });

    const options = new Options();
    options.simulator.navMesh.eyeHeight = 1.9;
    options.simulator.navMesh = {
      enabled: true,
      showDebugVisualizations: true,
    } as unknown as SimulatorOptions['navMesh'];

    // Re-tracks initialCameraPosition.y instead of staying locked at 1.9 or 1.5.
    expect(options.simulator.navMesh.eyeHeight).toBe(1.5);
    options.simulator.initialCameraPosition.y = 1.6;
    expect(options.simulator.navMesh.eyeHeight).toBe(1.6);

    const manifest = parseSimulatorSceneManifest(
      {
        navMeshPath: 'https://example.com/floor-navmesh.glb',
        initialCameraPose: {position: [0, 1.2, 0]},
      },
      'https://example.com/manifest.json'
    );
    const navMesh = new SimulatorNavMesh();
    try {
      const prepared = await navMesh.prepareEnvironment(
        manifest,
        options.simulator
      );
      navMesh.commitEnvironment(prepared);
      navMesh.setDefaultEyeHeight(1.2);

      const camera = new THREE.PerspectiveCamera();
      camera.position.set(0, 1.2, 0);
      navMesh.applyUserMovement(camera, new THREE.Vector3(0.4, 1.2, -0.4));
      expect(camera.position.y).toBeCloseTo(1.2, 4);
    } finally {
      navMesh.dispose();
    }
  });

  it('preserves unset and set override flags when merging an existing SimulatorOptions instance', async () => {
    const originalLoad = GLTFLoader.prototype.load;
    vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation(function (
      this: GLTFLoader,
      url,
      loaded,
      onProgress,
      onError
    ) {
      if (url === 'https://example.com/floor-navmesh.glb') {
        const geometry = new THREE.PlaneGeometry(6, 6);
        geometry.rotateX(-Math.PI / 2);
        const group = new THREE.Group();
        group.add(new THREE.Mesh(geometry));
        loaded({scene: group} as GLTF);
        return;
      }
      return originalLoad.call(this, url, loaded, onProgress, onError);
    });
    const navMeshManifest = parseSimulatorSceneManifest(
      {
        navMeshPath: 'https://example.com/floor-navmesh.glb',
        initialCameraPose: {position: [0, 1.2, 0]},
      },
      'https://example.com/manifest.json'
    );

    const roomEnvironments = [
      {
        name: 'Room A',
        manifestPath: manifestUrl({
          navMeshPath: 'https://example.com/floor-navmesh.glb',
          objects: [],
          initialCameraPose: {position: [0.25, 1.35, -0.5]},
        }),
      },
    ];

    // 1. Existing default SimulatorOptions keeps both override flags unset.
    const untouched = new SimulatorOptions();
    configureMinimalSimulatorOptions(untouched);
    untouched.environments = roomEnvironments;
    untouched.navMesh.enabled = true;

    const clonedUntouched = new SimulatorOptions(untouched);
    const wrappedUntouched = new Options({simulator: untouched});
    wrappedUntouched.world.enabled = false;
    wrappedUntouched.world.planes.enabled = false;
    wrappedUntouched.depth.enabled = false;

    const simFromClone = await createSimulator((opts) => {
      opts.simulator = clonedUntouched;
    });
    const simFromWrapped = await createSimulator(() => wrappedUntouched);
    const navMeshUntouched = new SimulatorNavMesh();
    try {
      expect(simFromClone.camera.position.toArray()).toEqual([
        0.25, 1.35, -0.5,
      ]);
      expect(simFromWrapped.camera.position.toArray()).toEqual([
        0.25, 1.35, -0.5,
      ]);

      const prepared = await navMeshUntouched.prepareEnvironment(
        navMeshManifest,
        wrappedUntouched.simulator
      );
      navMeshUntouched.commitEnvironment(prepared);
      navMeshUntouched.setDefaultEyeHeight(1.2);
      const camera = new THREE.PerspectiveCamera();
      camera.position.set(0, 1.2, 0);
      navMeshUntouched.applyUserMovement(
        camera,
        new THREE.Vector3(0.3, 1.2, -0.3)
      );
      expect(camera.position.y).toBeCloseTo(1.2, 4);

      // navMesh.eyeHeight still tracks initialCameraPosition.y on cloned/wrapped instances.
      clonedUntouched.initialCameraPosition.y = 1.65;
      expect(clonedUntouched.navMesh.eyeHeight).toBe(1.65);
      wrappedUntouched.simulator.initialCameraPosition.y = 1.7;
      expect(wrappedUntouched.simulator.navMesh.eyeHeight).toBe(1.7);
    } finally {
      simFromClone.dispose();
      simFromWrapped.dispose();
      navMeshUntouched.dispose();
    }

    // 2. Existing SimulatorOptions with explicit camera position keeps camera override set and navMesh eyeHeight unset.
    const withCameraOverride = new SimulatorOptions();
    configureMinimalSimulatorOptions(withCameraOverride);
    withCameraOverride.environments = roomEnvironments;
    withCameraOverride.initialCameraPosition.y = 1.75;

    const wrappedCamera = new Options({simulator: withCameraOverride});
    wrappedCamera.world.enabled = false;
    wrappedCamera.world.planes.enabled = false;
    wrappedCamera.depth.enabled = false;

    const simFromCamera = await createSimulator(() => wrappedCamera);
    try {
      expect(simFromCamera.camera.position.toArray()).toEqual([0, 1.75, 0]);
      wrappedCamera.simulator.initialCameraPosition.y = 1.85;
      expect(wrappedCamera.simulator.navMesh.eyeHeight).toBe(1.85);
    } finally {
      simFromCamera.dispose();
    }

    // 3. Existing SimulatorOptions with explicit navMesh.eyeHeight keeps camera override unset and eyeHeight override set.
    const withEyeHeightOverride = new SimulatorOptions();
    configureMinimalSimulatorOptions(withEyeHeightOverride);
    withEyeHeightOverride.environments = roomEnvironments;
    withEyeHeightOverride.navMesh.enabled = true;
    withEyeHeightOverride.navMesh.eyeHeight = 1.85;

    const clonedEyeHeight = new SimulatorOptions(withEyeHeightOverride);
    const wrappedEyeHeight = new Options({simulator: withEyeHeightOverride});
    wrappedEyeHeight.world.enabled = false;
    wrappedEyeHeight.world.planes.enabled = false;
    wrappedEyeHeight.depth.enabled = false;

    const simFromEyeHeight = await createSimulator(() => wrappedEyeHeight);
    const navMeshExplicit = new SimulatorNavMesh();
    try {
      expect(simFromEyeHeight.camera.position.toArray()).toEqual([
        0.25, 1.35, -0.5,
      ]);
      expect(clonedEyeHeight.navMesh.eyeHeight).toBe(1.85);
      clonedEyeHeight.initialCameraPosition.y = 1.4;
      expect(clonedEyeHeight.navMesh.eyeHeight).toBe(1.85);

      const prepared = await navMeshExplicit.prepareEnvironment(
        navMeshManifest,
        wrappedEyeHeight.simulator
      );
      navMeshExplicit.commitEnvironment(prepared);
      navMeshExplicit.setDefaultEyeHeight(1.2);
      const camera = new THREE.PerspectiveCamera();
      camera.position.set(0, 1.85, 0);
      navMeshExplicit.applyUserMovement(
        camera,
        new THREE.Vector3(0.3, 1.85, -0.3)
      );
      expect(camera.position.y).toBeCloseTo(1.85, 4);
    } finally {
      simFromEyeHeight.dispose();
      navMeshExplicit.dispose();
    }
  });
});
