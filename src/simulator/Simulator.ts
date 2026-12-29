import * as THREE from 'three';

import {XRDeviceCamera} from '../camera/XRDeviceCamera.js';
import {Registry} from '../core/components/Registry';
import {Options} from '../core/Options';
import type {WebGLOrWebGPURenderer} from '../core/RendererTypes';
import {Script} from '../core/Script';
import {Depth} from '../depth/Depth';
import {Input} from '../input/Input';
import {Interaction} from '../interaction/Interaction';
import {Physics} from '../physics/Physics';

import {SimulatorBackgroundVideo} from './internal/compositing/SimulatorBackgroundVideo';
import {
  createSimulatorCompositor,
  type SimulatorCompositor,
} from './internal/compositing/SimulatorCompositor';
import {SimulatorCamera} from './SimulatorCamera';
import {AVERAGE_IPD_METERS, SimulatorRenderMode} from './SimulatorConstants';
import {SimulatorControllerState} from './SimulatorControllerState';
import {SimulatorControls} from './SimulatorControls';
import {SimulatorDisplayFov} from './SimulatorDisplayFov';
import {SimulatorDepth} from './scene/SimulatorDepth';
import {SimulatorHands} from './SimulatorHands';
import {SimulatorInterface} from './SimulatorInterface';
import {SimulatorNavMesh} from './internal/navmesh/SimulatorNavMesh';
import {hasInitialCameraPositionOverride} from './internal/SimulatorOptionsState';
import {SimulatorOptions} from './SimulatorOptions';
import type {
  SimulatorEnvironment,
  SimulatorPlaneTrackingMode,
} from './SimulatorOptions';
import {SimulatorPlaneTracker} from './planes/SimulatorPlaneTracker';
import {SimulatorScene} from './scene/SimulatorScene';
import {SimulatorUser} from './SimulatorUser';
import {SimulatorEnvironmentManager} from './scene/SimulatorEnvironmentManager';
import type {
  ResolvedSimulatorSceneManifest,
  SimulatorLocations,
} from './scene/SimulatorEnvironmentManifest';
import {SimulatorObjectDetectionSource} from '../world/objects/SimulatorObjectDetectionSource';
import {
  type SimulatorObjects,
  SimulatorObjectsManager,
} from './scene/SimulatorObjects';
import {SimulatorPhysics} from './scene/SimulatorPhysics';
import {SimulatorWorld} from './scene/SimulatorWorld';
import {World} from '../world/World';

export interface SimulatorUserPath {
  target: THREE.Vector3;
  path: THREE.Vector3[];
}

export interface SimulatorSetEnvironmentOptions {
  /**
   * When true, resets the simulator camera to the loaded environment's initial
   * camera pose using the same precedence as startup. Defaults to false so
   * runtime environment switches preserve the user's current camera pose.
   */
  resetCameraPose?: boolean;
}

export class Simulator extends Script {
  private static readonly dependencies = {
    simulatorOptions: SimulatorOptions,
    input: Input,
    interaction: Interaction,
    timer: THREE.Timer,
    camera: THREE.Camera,
    scene: THREE.Scene,
    registry: Registry,
    options: Options,
    depth: Depth,
    world: World,
  };
  editorIcon = 'simulation';
  simulatorScene = new SimulatorScene();
  simulatorWorld = new SimulatorWorld();
  private readonly navMesh = new SimulatorNavMesh();
  private simulatorObjects = new SimulatorObjectsManager();
  objects: SimulatorObjects = this.simulatorObjects;
  private environment?: SimulatorEnvironmentManager;
  private simulatorPhysics?: SimulatorPhysics;
  depth = new SimulatorDepth(this.simulatorScene);
  // Controller poses relative to the camera.
  simulatorControllerState = new SimulatorControllerState();
  hands = new SimulatorHands(
    this.simulatorControllerState,
    this.simulatorScene
  );
  simulatorUser = new SimulatorUser();
  userInterface = new SimulatorInterface();
  controls = new SimulatorControls(
    this.simulatorControllerState,
    this.hands,
    this.navMesh,
    this.setStereoRenderMode.bind(this),
    this.userInterface
  );
  renderDepthPass = false;
  renderMode = SimulatorRenderMode.DEFAULT;
  stereoCameras: THREE.Camera[] = [];

  simulatorCamera?: SimulatorCamera;
  options!: SimulatorOptions;
  mainCamera!: THREE.Camera;
  mainScene!: THREE.Scene;

  private initialized = false;
  private disposed = false;
  private compositor?: SimulatorCompositor;
  private readonly backgroundVideo = new SimulatorBackgroundVideo();
  private currentVideoTexture?: THREE.Texture;
  private registry?: Registry;
  private world?: World;
  private objectDetectionSource?: SimulatorObjectDetectionSource;
  private deviceCamera?: XRDeviceCamera;
  private useSimulatorObjectDetection = false;
  private planesEnabled = false;
  private planeTracker?: SimulatorPlaneTracker;
  private depthInitPromise?: Promise<void>;
  private displayFov?: SimulatorDisplayFov;

  constructor(
    private renderMainScene: (cameraOverride?: THREE.Camera) => void,
    public renderer?: WebGLOrWebGPURenderer
  ) {
    super();
    this.renderer = renderer;
    this.add(this.simulatorUser);
  }

  get userMovementConstrained() {
    return this.navMesh.constrained;
  }

  moveUser(desiredCameraPosition: THREE.Vector3) {
    this.navMesh.applyUserMovement(this.mainCamera, desiredCameraPosition);
  }

  findRandomUserPath(): SimulatorUserPath | null {
    return this.navMesh.findRandomPathFrom(this.mainCamera.position);
  }

  async init({
    simulatorOptions,
    input,
    interaction,
    timer,
    camera,
    scene,
    registry,
    options,
    depth,
    world,
  }: {
    simulatorOptions: SimulatorOptions;
    input: Input;
    interaction: Interaction;
    timer: THREE.Timer;
    camera: THREE.Camera;
    scene: THREE.Scene;
    registry: Registry;
    options: Options;
    depth: Depth;
    world: World;
  }) {
    if (this.initialized) return;
    this.disposed = false;
    const renderer = this.renderer ?? registry.get(THREE.WebGLRenderer);
    if (!renderer) {
      throw new Error('Simulator requires a renderer instance.');
    }
    this.renderer = renderer;
    // Get optional dependencies from the registry.
    const deviceCamera = registry.get(XRDeviceCamera);
    this.deviceCamera = deviceCamera;
    const physics = registry.get(Physics);
    this.simulatorPhysics =
      physics && simulatorOptions.physics.enabled
        ? new SimulatorPhysics(physics, simulatorOptions.handPhysics)
        : undefined;
    this.options = simulatorOptions;
    this.mainCamera = camera;
    this.displayFov = new SimulatorDisplayFov(
      camera,
      this.stereoCameras,
      simulatorOptions
    );
    this.displayFov.apply();
    this.mainScene = scene;
    this.registry = registry;
    registry.register(this.navMesh);
    this.world = world;
    this.simulatorScene.add(this.navMesh.debugVisualization);
    this.navMesh.showDebugVisualizations(
      this.options.navMesh.showDebugVisualizations
    );
    if (
      deviceCamera &&
      !this.simulatorCamera &&
      this.options.deviceCamera.enabled
    ) {
      this.simulatorCamera = new SimulatorCamera(renderer);
      this.simulatorCamera.init();
      deviceCamera.registerSimulatorCamera(this.simulatorCamera);
    }
    deviceCamera?.init();
    this.compositor = await createSimulatorCompositor(
      {
        renderer,
        simulatorScene: this.simulatorScene,
        renderMainScene: this.renderMainScene,
        registry,
        simulatorCamera: this.simulatorCamera,
        stencil: options.stencil,
        blendingMode: this.options.blendingMode,
      },
      this.options.renderToRenderTexture
    );
    await this.simulatorWorld.init(options, world);
    this.planesEnabled = options.world.planes.enabled;
    if (this.planesEnabled) {
      this.planeTracker = SimulatorPlaneTracker.fromSimulatorOptions(
        simulatorOptions.planeTracking,
        {
          onPlanesUpdated: (planes) => {
            this.simulatorWorld.setTrackedPlanes(planes);
          },
        }
      );
    }
    this.simulatorObjects.init(renderer, this.simulatorPhysics);
    this.environment = new SimulatorEnvironmentManager(
      simulatorOptions,
      renderer,
      this.simulatorScene,
      this.simulatorObjects,
      this.navMesh,
      this.simulatorWorld,
      this.simulatorPhysics,
      this.setVideoPath.bind(this),
      () => {
        if (this.planeTracker) {
          this.planeTracker.reset();
          this.planeTracker.setActive(this.isRealisticPlaneTrackingActive);
        }
      }
    );
    const initialEnvironment =
      this.options.environments[this.options.activeEnvironmentIndex];
    if (!initialEnvironment) {
      throw new Error(
        `Simulator environment index ${this.options.activeEnvironmentIndex} does not exist.`
      );
    }
    const committed = await this.environment.setEnvironment(initialEnvironment);
    if (!committed || this.disposed) return;
    this.applyInitialCameraPose(this.activeEnvironmentManifest);
    await this.environment.resolveEnvironmentNames(this.options.environments);
    await this.userInterface.init(
      simulatorOptions,
      this.controls,
      this.hands,
      input,
      this.activateEnvironment.bind(this),
      !!this.simulatorPhysics,
      {
        isAvailable: () => !!this.activeEnvironmentManifest?.lighting,
        isEnabled: () => this.dayNightEnabled,
        getTimeOfDay: () => this.environment?.timeOfDay ?? 0,
        setEnabled: (enabled) => this.setDayNightEnabled(enabled),
        setTimeOfDay: (timeOfDay) => void this.setTimeOfDay(timeOfDay),
      },
      {
        isAvailable: () => this.planesEnabled,
        getMode: () => this.planeTrackingMode,
        setMode: (mode) => this.setPlaneTrackingMode(mode),
      }
    );
    this.useSimulatorObjectDetection =
      options.world.objects.enabled && options.world.objects.simulatorOverride;
    if (this.useSimulatorObjectDetection && world.objects) {
      this.objectDetectionSource = new SimulatorObjectDetectionSource(
        camera,
        this.simulatorScene,
        this.objects
      );
      world.objects.setSimulatorSource(this.objectDetectionSource);
    }
    await this.hands.init({
      input,
      physics: this.simulatorPhysics,
      camera,
      simulatorOptions,
    });
    this.controls.init({
      camera,
      input,
      interaction,
      timer,
      renderer,
      simulatorOptions,
    });

    if (options.depth.enabled) {
      this.renderDepthPass = true;
      await this.depth.init(renderer, camera, depth, {publishToDepth: true});
      this.depth.setExcludedObjects([this.navMesh.debugVisualization]);
    }
    if (this.planeTracker) {
      this.depth.setDepthFrameListener((frame) => {
        this.planeTracker?.submitDepthFrame(frame);
      });
      await this.syncPlaneTrackingState({resetTracker: true});
    }
    scene.add(camera);

    if (this.options.stereo.enabled) {
      this.setupStereoCameras(camera);
    }

    this.initialized = true;
    this.userInterface.startOverlayInstructionsTimer(
      this.options,
      this.controls.simulatorMode
    );
  }

  /**
   * Loads and activates a simulator environment at runtime.
   */
  async setEnvironment(
    manifestPath: string,
    options?: SimulatorSetEnvironmentOptions
  ): Promise<void>;
  async setEnvironment(
    name: string,
    manifestPath: string,
    options?: SimulatorSetEnvironmentOptions
  ): Promise<void>;
  async setEnvironment(
    nameOrPath: string,
    manifestPathOrOptions?: string | SimulatorSetEnvironmentOptions,
    options?: SimulatorSetEnvironmentOptions
  ) {
    const environment: SimulatorEnvironment =
      typeof manifestPathOrOptions === 'string'
        ? {name: nameOrPath, manifestPath: manifestPathOrOptions}
        : {manifestPath: nameOrPath};
    const resolvedOptions =
      typeof manifestPathOrOptions === 'string'
        ? options
        : manifestPathOrOptions;
    await this.activateEnvironment(environment, resolvedOptions);
  }

  private async activateEnvironment(
    environment: SimulatorEnvironment,
    {resetCameraPose = false}: SimulatorSetEnvironmentOptions = {}
  ) {
    if (!this.initialized || !this.environment) {
      throw new Error('Simulator is not initialized.');
    }
    const index = this.options.environments.findIndex(
      (candidate) => candidate.manifestPath === environment.manifestPath
    );
    if (index !== -1) {
      this.options.activeEnvironmentIndex = index;
    }
    const committed = await this.environment.setEnvironment(environment);
    if (!committed || this.disposed) return;
    if (resetCameraPose) {
      this.applyInitialCameraPose(this.activeEnvironmentManifest);
    }
    await this.syncPlaneTrackingState({resetTracker: false});
    if (this.disposed) return;
    this.userInterface.syncLightingState();
    this.userInterface.syncPlaneTrackingState();
  }

  private applyInitialCameraPose(
    manifest: ResolvedSimulatorSceneManifest | undefined
  ) {
    const manifestPose = manifest?.initialCameraPose;
    if (hasInitialCameraPositionOverride(this.options)) {
      this.mainCamera.position.copy(this.options.initialCameraPosition);
    } else if (manifestPose?.position) {
      this.mainCamera.position.fromArray(manifestPose.position);
    } else {
      this.mainCamera.position.copy(this.options.initialCameraPosition);
    }
    if (manifestPose?.quaternion) {
      this.mainCamera.quaternion.fromArray(manifestPose.quaternion).normalize();
    } else {
      this.mainCamera.quaternion.identity();
    }
    this.mainCamera.updateMatrixWorld(true);
    this.navMesh.setDefaultEyeHeight(this.mainCamera.position.y);
  }

  /** Current simulator plane tracking mode (`'auto'`, `'hardcoded'`, or `'realistic'`). */
  get planeTrackingMode(): SimulatorPlaneTrackingMode {
    return this.simulatorWorld.currentPlaneTrackingMode;
  }

  /** True when realistic depth-based WebWorker plane tracking is currently active. */
  get isRealisticPlaneTrackingActive(): boolean {
    return this.simulatorWorld.isRealisticPlaneTrackingActive;
  }

  /**
   * Switches the simulator plane tracking mode at runtime.
   */
  async setPlaneTrackingMode(mode: SimulatorPlaneTrackingMode): Promise<void> {
    const wasRealistic = this.isRealisticPlaneTrackingActive;
    if (mode !== 'realistic') {
      this.planeTracker?.setActive(false);
    }
    await this.simulatorWorld.setPlaneTrackingMode(mode);
    if (this.disposed) return;
    const isNowRealistic = this.isRealisticPlaneTrackingActive;
    await this.syncPlaneTrackingState({
      resetTracker: isNowRealistic && !wasRealistic,
    });
    this.userInterface.syncPlaneTrackingState();
  }

  private async syncPlaneTrackingState({
    resetTracker,
  }: {
    resetTracker: boolean;
  }): Promise<void> {
    if (!this.planeTracker || this.disposed) return;
    const realisticActive = this.isRealisticPlaneTrackingActive;
    if (resetTracker) {
      this.planeTracker.reset();
    }
    this.planeTracker.setActive(realisticActive);
    if (realisticActive) {
      await this.ensureDepthInitializedForPlaneTracking();
      if (!this.disposed && this.isRealisticPlaneTrackingActive) {
        this.depth.invalidateCache();
      }
    }
  }

  private async ensureDepthInitializedForPlaneTracking(): Promise<void> {
    if (this.disposed || this.depth.isInitialized || !this.renderer) {
      return;
    }
    if (!this.depthInitPromise) {
      const renderer = this.renderer;
      const camera = this.mainCamera;
      this.depthInitPromise = this.depth
        .init(renderer, camera, undefined, {publishToDepth: false})
        .then(() => {
          if (this.disposed) return;
          this.depth.setExcludedObjects([
            this.navMesh.debugVisualization,
            this.hands.leftController,
            this.hands.rightController,
          ]);
        })
        .finally(() => {
          this.depthInitPromise = undefined;
        });
    }
    await this.depthInitPromise;
  }

  get activeEnvironment() {
    return this.environment?.activeEnvironment;
  }

  get activeEnvironmentManifest() {
    return this.environment?.manifest;
  }

  /** Returns the named world-space locations for the active environment. */
  getLocations(): SimulatorLocations {
    return this.environment?.manifest?.locations ?? {};
  }

  /**
   * Sets the time of day for the active environment's day/night lighting
   * (0 = day endpoint, 1 = night endpoint). Initializes the lighting lazily
   * on first use. No-op when the active environment declares no day/night
   * lighting.
   */
  async setTimeOfDay(t: number): Promise<void> {
    await this.environment?.setTimeOfDay(t);
    this.userInterface.syncLightingState();
  }

  /**
   * Fetches the active environment's night bake ahead of first use so the
   * day/night lighting can start without a visible delay. No-op when the
   * active environment declares no day/night lighting.
   */
  async preloadDayNight(): Promise<void> {
    await this.environment?.preloadDayNight();
  }

  /**
   * Enables or disables day/night lighting for the active environment. The
   * DayNightCycle chunk and the night bake are only fetched on first enable,
   * never at environment load. No-op when the active environment declares no
   * day/night lighting.
   */
  async setDayNightEnabled(enabled: boolean): Promise<void> {
    await this.environment?.setDayNightEnabled(enabled);
    this.userInterface.syncLightingState();
  }

  /** True when day/night lighting is enabled for the active environment. */
  get dayNightEnabled(): boolean {
    return this.environment?.dayNightEnabled ?? false;
  }

  physicsStep() {
    this.simulatorPhysics?.step();
    this.simulatorObjects.physicsStep();
  }

  override onXRSessionStarted() {
    this.planeTracker?.pause();
    if (this.useSimulatorObjectDetection) {
      this.world?.objects?.clear();
    }
    this.world?.objects?.setSimulatorSource(undefined);
    this.environment?.suspendSensing();
  }

  override onXRSessionEnded() {
    if (this.useSimulatorObjectDetection) {
      this.world?.objects?.clear();
      this.world?.objects?.setSimulatorSource(this.objectDetectionSource);
    }
    this.environment?.resumeSensing();
    this.planeTracker?.resume();
    if (this.isRealisticPlaneTrackingActive) {
      this.depth.invalidateCache();
    }
  }

  override dispose() {
    this.disposed = true;
    let firstError: unknown;
    const cleanups = [
      () => {
        const displayFov = this.displayFov;
        this.displayFov = undefined;
        displayFov?.dispose();
      },
      () => {
        if (this.registry?.get(SimulatorNavMesh) === this.navMesh) {
          this.registry.unregister(SimulatorNavMesh);
        }
        this.registry = undefined;
      },
      () => this.controls.dispose(),
      () => this.userInterface.dispose(),
      () => this.hands.dispose(),
      () => {
        const planeTracker = this.planeTracker;
        this.planeTracker = undefined;
        planeTracker?.dispose();
      },
      () => this.depth.dispose(),
      () => {
        const deviceCamera = this.deviceCamera;
        this.deviceCamera = undefined;
        deviceCamera?.registerSimulatorCamera(undefined);
      },
      () => {
        const simulatorCamera = this.simulatorCamera;
        this.simulatorCamera = undefined;
        simulatorCamera?.dispose();
      },
      () => this.world?.objects?.setSimulatorSource(undefined),
      () => {
        const environment = this.environment;
        this.environment = undefined;
        environment?.dispose();
      },
      () => {
        const simulatorPhysics = this.simulatorPhysics;
        this.simulatorPhysics = undefined;
        simulatorPhysics?.dispose();
      },
      () => this.setVideoPath(undefined),
      () => this.backgroundVideo.dispose(),
      () => {
        const compositor = this.compositor;
        this.compositor = undefined;
        compositor?.dispose();
      },
    ];
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch (error: unknown) {
        firstError ??= error;
      }
    }
    this.renderDepthPass = false;
    this.planesEnabled = false;
    this.depthInitPromise = undefined;
    this.renderer = undefined;
    this.initialized = false;
    if (firstError !== undefined) throw firstError;
  }

  simulatorUpdate() {
    this.controls.update();
    this.hands.update();

    if (this.renderDepthPass) {
      this.depth.update();
    } else if (
      this.isRealisticPlaneTrackingActive &&
      this.depth.isInitialized &&
      this.planeTracker?.wantsDepthFrame(this.mainCamera)
    ) {
      this.depth.update();
    }
  }

  setStereoRenderMode(mode: SimulatorRenderMode) {
    if (!this.options.stereo.enabled) return;
    this.renderMode = mode;
  }

  setupStereoCameras(camera: THREE.Camera) {
    const leftCamera = camera.clone();
    const rightCamera = camera.clone();
    leftCamera.layers.disableAll();
    leftCamera.layers.enable(0);
    leftCamera.layers.enable(1);
    rightCamera.layers.disableAll();
    rightCamera.layers.enable(0);
    rightCamera.layers.enable(2);
    leftCamera.position.set(-AVERAGE_IPD_METERS / 2, 0, 0);
    rightCamera.position.set(AVERAGE_IPD_METERS / 2, 0, 0);
    leftCamera.updateWorldMatrix(true, false);
    rightCamera.updateWorldMatrix(true, false);
    this.stereoCameras.length = 0;
    this.stereoCameras.push(leftCamera, rightCamera);
    camera.add(leftCamera, rightCamera);
    this.setStereoRenderMode(SimulatorRenderMode.STEREO_LEFT);
  }

  getRenderCamera() {
    return {
      [SimulatorRenderMode.DEFAULT]: this.mainCamera,
      [SimulatorRenderMode.STEREO_LEFT]: this.stereoCameras[0],
      [SimulatorRenderMode.STEREO_RIGHT]: this.stereoCameras[1],
    }[this.renderMode];
  }

  /**
   * Renders one complete simulator frame (physical environment + virtual scene)
   * to the default framebuffer. Called by Core when the simulator is running.
   */
  renderFrame() {
    if (!this.initialized || !this.compositor) return;
    this.displayFov?.apply();
    this.compositor.renderFrame(this.getRenderCamera(), this.mainCamera);
  }

  private setVideoPath(path?: string) {
    this.currentVideoTexture = this.backgroundVideo.setPath(path);
    this.compositor?.setBackgroundVideo(this.currentVideoTexture);
  }
}
