import * as THREE from 'three';
import {GLTFLoader, type GLTF} from 'three/addons/loaders/GLTFLoader.js';
import {WebXRController} from 'three/src/renderers/webxr/WebXRController.js';
import {afterEach, describe, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect: () => {}}), destination: {}};
  });
});

import {SimulatorUserAction} from 'xrblocks';

import {Registry} from '../../core/components/Registry';
import {ScriptsManager} from '../../core/components/ScriptsManager';
import {WaitFrame} from '../../core/components/WaitFrame';
import {XRSystems} from '../../core/components/XRSystems';
import {Options} from '../../core/Options';
import {Depth} from '../../depth/Depth';
import {Input} from '../../input/Input';
import {Interaction} from '../../interaction/Interaction';
import {World} from '../../world/World';
import {EMPTY_SIMULATOR_ENVIRONMENT} from '../DefaultManifests';
import {SimulatorHandPose} from '../handPoses/HandPoses';
import {SimulatorNavMesh} from '../internal/navmesh/SimulatorNavMesh';
import {Simulator} from '../Simulator';
import {PinchOnButtonAction} from './PinchOnButtonAction';
import {WalkTowardsPanelAction} from './WalkTowardsPanelAction';

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createPinchTestContext() {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 20);
  camera.position.set(0, 1.5, 0);
  camera.updateMatrixWorld(true);

  const spaces = Array.from({length: 4}, () => new WebXRController());
  const renderer = {
    xr: {getController: (index: number) => spaces[index].getTargetRaySpace()},
  } as unknown as THREE.WebGLRenderer;

  const options = new Options();
  options.controllers.visualization = false;
  options.controllers.visualizeRays = false;
  options.hands.enabled = false;

  const input = new Input();
  input.init({systemsGroup: new XRSystems(), options, renderer});

  const simulator = new Simulator(() => {});
  simulator.hands.input = input;

  const waitFrame = new WaitFrame();
  const timer = new THREE.Timer();
  const registry = new Registry();
  registry.register(simulator);
  registry.register(camera, THREE.Camera);
  registry.register(timer);
  registry.register(waitFrame);
  registry.register(registry);

  simulator.simulatorUser.init({waitFrame, registry});

  return {
    camera,
    input,
    simulator,
    waitFrame,
    timer,
    registry,
    dispose() {
      simulator.dispose();
      input.dispose();
      timer.dispose();
    },
  };
}

describe('PinchOnButtonAction and SimulatorUser actions', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    vi.restoreAllMocks();
  });

  it('dispatches selectstart once then selectend once and returns hand pose to RELAXED', async () => {
    const ctx = createPinchTestContext();
    cleanups.push(() => ctx.dispose());

    const events: string[] = [];
    ctx.input.bindSelectStart(() => events.push('selectstart'));
    ctx.input.bindSelectEnd(() => events.push('selectend'));

    const target = new THREE.Object3D();
    target.position.set(-0.3, 1.4, -2);
    target.updateMatrixWorld(true);

    const journey = ctx.simulator.simulatorUser.loadJourney([
      new PinchOnButtonAction(target),
    ]);
    await flushMicrotasks();

    expect(events).toEqual(['selectstart']);
    expect(ctx.simulator.hands.leftHandPose).toBe(SimulatorHandPose.PINCHING);

    ctx.waitFrame.onFrame();
    await journey;

    expect(events).toEqual(['selectstart', 'selectend']);
    expect(ctx.simulator.hands.leftHandPose).toBe(SimulatorHandPose.RELAXED);
  });

  it('releases pinch and returns hand pose to RELAXED when cancelled mid-pinch', async () => {
    const ctx = createPinchTestContext();
    cleanups.push(() => ctx.dispose());

    const events: string[] = [];
    ctx.input.bindSelectStart(() => events.push('selectstart'));
    ctx.input.bindSelectEnd(() => events.push('selectend'));

    const target = new THREE.Object3D();
    target.position.set(-0.3, 1.4, -2);
    target.updateMatrixWorld(true);

    const journey = ctx.simulator.simulatorUser.loadJourney([
      new PinchOnButtonAction(target),
    ]);
    await flushMicrotasks();

    expect(events).toEqual(['selectstart']);
    expect(ctx.simulator.hands.leftHandPose).toBe(SimulatorHandPose.PINCHING);

    ctx.simulator.simulatorUser.stopJourney();
    ctx.waitFrame.onFrame();
    await journey;

    expect(events).toEqual(['selectstart', 'selectend']);
    expect(ctx.simulator.hands.leftHandPose).toBe(SimulatorHandPose.RELAXED);
  });

  it('awaits async action init and injects SimulatorNavMesh for WalkTowardsPanelAction', async () => {
    vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation(
      (_url, onLoad) => {
        onLoad({scene: new THREE.Group()} as GLTF);
      }
    );

    const options = new Options();
    options.world.enabled = false;
    options.world.planes.enabled = false;
    options.depth.enabled = false;
    options.simulator.deviceCamera.enabled = false;
    options.simulator.simulatorSettingsPanel.enabled = false;
    options.simulator.instructions.enabled = false;
    options.simulator.handPosePanel.enabled = false;
    options.simulator.renderToRenderTexture = false;
    options.simulator.environments = [{...EMPTY_SIMULATOR_ENVIRONMENT}];
    options.simulator.activeEnvironmentIndex = 0;

    const renderer = {
      isWebGLRenderer: true,
      domElement: document.createElement('canvas'),
      xr: {
        getController: () => new WebXRController().getTargetRaySpace(),
      },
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
    const waitFrame = new WaitFrame();
    const world = new World();
    await world.init({
      options: options.world,
      camera,
      timer,
      waitFrame,
    });
    const input = new Input();
    const interaction = new Interaction({
      callbacks: new ScriptsManager(async () => {}),
    });
    const depth = new Depth();
    const registry = new Registry();
    registry.register(camera, THREE.Camera);
    registry.register(timer);
    registry.register(waitFrame);
    registry.register(registry);
    const simulator = new Simulator(() => {}, renderer as never);
    cleanups.push(() => {
      simulator.dispose();
      world.dispose();
      input.dispose();
      timer.dispose();
    });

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
    simulator.simulatorUser.init({waitFrame, registry});

    expect(registry.get(SimulatorNavMesh)).toBeInstanceOf(SimulatorNavMesh);

    let resolveInit!: () => void;
    let initResolved = false;
    const playLog: string[] = [];
    class AsyncInitAction extends SimulatorUserAction {
      override async init() {
        await new Promise<void>((resolve) => {
          resolveInit = () => {
            initResolved = true;
            resolve();
          };
        });
      }

      override async play() {
        playLog.push(`play:${initResolved}`);
      }
    }

    const panel = new THREE.Object3D();
    panel.position.set(0, 1.5, -1.2);
    panel.updateMatrixWorld(true);

    const walkAction = new WalkTowardsPanelAction(panel);
    const journey = simulator.simulatorUser.loadJourney([
      new AsyncInitAction(),
      walkAction,
    ]);
    await flushMicrotasks();

    expect(playLog).toEqual([]);

    resolveInit();
    await flushMicrotasks();

    expect(playLog).toEqual(['play:true']);

    let timeMs = 1000;
    timer.update(0);
    for (let frame = 0; frame < 5; frame++) {
      timeMs += 1000;
      timer.update(timeMs);
      waitFrame.onFrame();
      await flushMicrotasks();
    }
    await journey;

    expect(camera.position.z).toBeCloseTo(-0.7, 2);

    simulator.dispose();
    expect(registry.get(SimulatorNavMesh)).toBeUndefined();
  });

  it('rejects loadJourney when an action declares a missing required dependency', async () => {
    const ctx = createPinchTestContext();
    cleanups.push(() => ctx.dispose());

    class MissingDependency {}
    let played = false;
    class MissingDepAction extends SimulatorUserAction {
      static override dependencies = {missing: MissingDependency};
      override async play() {
        played = true;
      }
    }

    await expect(
      ctx.simulator.simulatorUser.loadJourney([new MissingDepAction()])
    ).rejects.toThrow('Dependency not found for key: MissingDependency');
    expect(played).toBe(false);
  });

  it('releases the originally pinched hand when active handedness toggles mid-frame', async () => {
    const ctx = createPinchTestContext();
    cleanups.push(() => ctx.dispose());

    const events: Array<{type: string; handedness?: string}> = [];
    ctx.input.bindSelectStart((event) =>
      events.push({type: 'selectstart', handedness: event.data?.handedness})
    );
    ctx.input.bindSelectEnd((event) =>
      events.push({type: 'selectend', handedness: event.data?.handedness})
    );

    const target = new THREE.Object3D();
    target.position.set(-0.3, 1.4, -2);
    target.updateMatrixWorld(true);

    const journey = ctx.simulator.simulatorUser.loadJourney([
      new PinchOnButtonAction(target),
    ]);
    await flushMicrotasks();

    expect(events).toEqual([{type: 'selectstart', handedness: 'left'}]);
    expect(ctx.simulator.hands.leftHandPose).toBe(SimulatorHandPose.PINCHING);

    ctx.simulator.hands.toggleHandedness();
    ctx.waitFrame.onFrame();
    await journey;

    expect(events).toEqual([
      {type: 'selectstart', handedness: 'left'},
      {type: 'selectend', handedness: 'left'},
    ]);
    expect(ctx.simulator.hands.leftHandPose).toBe(SimulatorHandPose.RELAXED);
    expect(ctx.simulator.hands.rightHandPose).toBe(SimulatorHandPose.RELAXED);
  });

  it('skips play when stopJourney is called while action init is pending', async () => {
    const ctx = createPinchTestContext();
    cleanups.push(() => ctx.dispose());

    let resolveInit!: () => void;
    let played = false;
    class PendingInitAction extends SimulatorUserAction {
      override async init() {
        await new Promise<void>((resolve) => {
          resolveInit = resolve;
        });
      }

      override async play() {
        played = true;
      }
    }

    const journey = ctx.simulator.simulatorUser.loadJourney([
      new PendingInitAction(),
    ]);
    await flushMicrotasks();

    ctx.simulator.simulatorUser.stopJourney();
    resolveInit();
    await journey;

    expect(played).toBe(false);
  });
});
