import './SerializerSupport';
import {AIOptions} from '../ai/AIOptions';
import {
  DeviceCameraOptions,
  xrDeviceCameraEnvironmentOptions,
  xrDeviceCameraUserOptions,
} from '../camera/CameraOptions.js';
import {ContextOptions} from '../context/ContextOptions';
import {DepthOptions, xrDepthMeshOptions} from '../depth/DepthOptions.js';
import {
  type HandMeshVisualizationOptions,
  HandsOptions,
} from '../input/HandsOptions.js';
import {LayersOptions} from '../layers/LayersOptions.js';
import {GestureRecognitionOptions} from '../input/gestures/GestureRecognitionOptions.js';
import {HeadGestureRecognitionOptions} from '../input/headGestures/HeadGestureRecognitionOptions.js';
import {StrokeRecognitionOptions} from '../input/strokes/StrokeRecognitionOptions';
import {LightingOptions} from '../lighting/LightingOptions.js';
import {PhysicsOptions} from '../physics/PhysicsOptions';
import {
  DEFAULT_ENVIRONMENTS,
  EMPTY_SIMULATOR_ENVIRONMENT,
} from '../simulator/DefaultManifests';
import {
  SIMULATOR_PLANE_TRACKING_MODES,
  SimulatorMode,
  SimulatorOptions,
  type SimulatorEnvironment,
  type SimulatorPlaneTrackingMode,
} from '../simulator/SimulatorOptions';
import {copySimulatorOptionsOverrides} from '../simulator/internal/SimulatorOptionsState';
import {SoundOptions} from '../sound/SoundOptions';
import {SplatsOptions} from '../splats/SplatsOptions';
import {deepMerge} from '../utils/OptionsUtils';
import {DeepPartial, DeepReadonly} from '../utils/Types';
import {WorldOptions} from '../world/WorldOptions';
import {getUrlParamBool, getUrlParameter} from '../utils/utils';
import {Handedness} from '../input/Hands';
import type {
  SerializerRenderer,
  SerializerRendererFactory,
} from './SerializerTypes';

export type {SerializerRendererFactory};

function hasDefaultSimulatorEnvironments(
  environments: SimulatorEnvironment[]
): boolean {
  return (
    environments.length === DEFAULT_ENVIRONMENTS.length &&
    environments.every(
      (environment, index) =>
        environment.name === DEFAULT_ENVIRONMENTS[index].name &&
        environment.manifestPath === DEFAULT_ENVIRONMENTS[index].manifestPath
    )
  );
}

const OPTIONAL_REFERENCE_SPACES = [
  'local-floor', // Height/floor tracking relative to user
  'bounded-floor', // Room-scale boundary tracking (XRBoundedReferenceSpace)
  'unbounded', // World-scale continuous movement tracking
] as const;

/**
 * Default options for XR controllers, which encompass hands by default in
 * Android XR, mouse input on desktop, tracked controllers, and gamepads.
 */
export class InputOptions {
  /** Whether controller input is enabled. */
  enabled = true;
  /** Whether mouse input should act as a controller on desktop. */
  enabledMouse = true;
  /** Whether to enable debugging features for controllers. */
  debug = false;
  /** Whether to show controller models. */
  visualization = false;
  /** Whether to show the ray lines extending from the controllers. */
  visualizeRays = false;
}

/**
 * Default options for the reticle (pointing cursor).
 */
export class ReticleOptions {
  enabled = true;
  /** Whether reticles use the real-world depth mesh as a surface. */
  projectOnDepthMesh = false;
  /**
   * Maximum reticle drawing distance in meters. It does not limit targeting.
   */
  maxDistance?: number;
  /**
   * Distance in meters at which to render the reticle when no valid hit is
   * found. Set to 0 to hide the reticle on a miss.
   */
  defaultRenderDistance = 0;
  /**
   * Scales reticles with their distance from the viewer, so they stay legible
   * far away without covering nearby UI. Turn off to keep a fixed world size.
   */
  scaleWithDistance = true;
  /**
   * Shows a ring around a reticle over interactive targets. The reticle's dark
   * border already outlines it, so this is off by default.
   */
  hoverRing = false;
}

export type RaycastMode = 'continuous' | 'select';

export class InteractionOptions {
  /** When to sample ray intersections for interaction. */
  raycastMode: RaycastMode = 'continuous';
  /** Seconds a stable object selection must be held before long-select. */
  longSelectDuration = 0.75;
}

/**
 * Options for the XR transition effect.
 */
export class XRTransitionOptions {
  /** Whether the transition effect is enabled. */
  enabled = false;
  /** The duration of the transition in seconds. */
  transitionTime = 0.5;
  /** The default background color for VR transitions. */
  defaultBackgroundColor = 0xffffff;
}

const FORM_FACTORS = ['auto', 'xr', 'hud', 'vr', 'desktop', 'mobile'] as const;
export type FormFactor = (typeof FORM_FACTORS)[number];

export const RENDERER_BACKENDS = ['webgl', 'webgpu', 'serializer'] as const;
export type RendererBackend = (typeof RENDERER_BACKENDS)[number];

export type FramebufferScaleFactor = number | 'native';

export interface WebGPURendererOptions {
  /**
   * Uses the WebGL2 backend of `WebGPURenderer`. When unset, the SDK checks
   * WebXR+WebGPU availability separately from 2D `navigator.gpu` and enables
   * this automatically on XR devices lacking `XRGPUBinding` or an
   * `xrCompatible` WebGPU adapter so immersive sessions and TSL subsystems
   * (such as `@sparkjsdev/radix`) still start on WebGL2.
   */
  forceWebGL?: boolean;
  /**
   * Optional WebGPU device limits to request (clamped to the adapter's
   * supported limits). Pass `'adapter'` to request the full hardware maximum
   * for a given limit.
   */
  requiredLimits?: Record<string, number | 'adapter'>;
}

export type AutomationModeOptions = {
  hideSimulatorUi?: boolean;
  defaultHand?: Handedness;
  defaultMode?: SimulatorMode;
  enableHands?: boolean;
  enableCamera?: boolean;
};

/**
 * A central configuration class for the entire XR Blocks system. It aggregates
 * all settings and provides chainable methods for enabling common features.
 */
export class Options {
  private _antialias = true;
  private hasExplicitAntialias = false;

  /**
   * Whether to use antialiasing.
   */
  get antialias(): boolean {
    return this._antialias;
  }

  set antialias(value: boolean) {
    this._antialias = value;
    this.hasExplicitAntialias = true;
  }
  /**
   * Whether to use a logarithmic depth buffer. Useful for depth-aware
   * occlusions.
   */
  logarithmicDepthBuffer = false;
  /**
   * Global flag for enabling various debugging features.
   */
  debugging = false;
  /**
   * Whether to request a stencil buffer.
   */
  stencil = false;
  /**
   * Canvas element to use for rendering.
   * If not defined, a new element will be added to document body.
   */
  canvas?: HTMLCanvasElement;

  private _rendererBackend: RendererBackend = 'webgl';
  private hasExplicitRendererBackend = false;

  /**
   * The rendering backend to use.
   */
  get rendererBackend(): RendererBackend {
    return this._rendererBackend;
  }

  set rendererBackend(value: RendererBackend) {
    this._rendererBackend = value;
    this.hasExplicitRendererBackend = true;
  }

  /**
   * Optional configuration for WebGPU renderer.
   */
  webgpuOptions?: WebGPURendererOptions;

  /**
   * Optional Split Engine serializer instance or factory function used when
   * `rendererBackend` is `'serializer'`.
   */
  serializer?: SerializerRenderer | SerializerRendererFactory;

  /**
   * Optional WebXR framebuffer scale factor. Set to a number (e.g., `1.5`) or
   * `'native'` to query `XRWebGLLayer.getNativeFramebufferScaleFactor(session)`
   * before the XR session starts.
   */
  framebufferScaleFactor?: FramebufferScaleFactor;

  /**
   * Optional target WebXR session frame rate in frames per second. The browser
   * applies this only when the active session advertises the rate in
   * `supportedFrameRates` and supports `updateTargetFrameRate()`.
   */
  targetFrameRate?: number;

  /**
   * Optional fixed foveation level from 0 (none) to 1 (maximum), applied by
   * the three.js XR manager when supported by the renderer and device. Finite
   * values are clamped to this range; unset values leave three.js's default
   * foveation level of 1 unchanged.
   */
  foveationLevel?: number;

  /**
   * Makes an alpha-blend passthrough session composite like an additive
   * display by preserving destination RGB while forcing output alpha to zero.
   * Has no effect in opaque or additive sessions.
   */
  simulateAdditiveDisplay = false;

  /**
   * Constant alpha written by additive display simulation. `0` preserves all
   * passthrough; `1` fully dims it. Read every frame while simulation is active.
   */
  simulatedDimming = 0;

  /**
   * Any additional required features when initializing webxr.
   */
  webxrRequiredFeatures: string[] = [];

  /**
   * Any additional optional features when initializing webxr.
   */
  webxrOptionalFeatures: string[] = [...OPTIONAL_REFERENCE_SPACES];

  // "local-floor" sets the scene origin at the user's feet,
  // "local" sets the scene origin near their head.
  referenceSpaceType: XRReferenceSpaceType = 'local-floor';

  controllers = new InputOptions();
  depth = new DepthOptions();
  lighting = new LightingOptions();
  deviceCamera = new DeviceCameraOptions();
  hands = new HandsOptions();
  gestures = new GestureRecognitionOptions();
  headGestures = new HeadGestureRecognitionOptions();
  strokes = new StrokeRecognitionOptions();
  reticles = new ReticleOptions();
  interaction = new InteractionOptions();
  sound = new SoundOptions();
  ai = new AIOptions();
  simulator = new SimulatorOptions();
  world = new WorldOptions();
  context = new ContextOptions();
  physics = new PhysicsOptions();
  layers = new LayersOptions();
  splats = new SplatsOptions();
  transition = new XRTransitionOptions();
  camera = {
    fov: 75,
    near: 0.01,
    far: 500,
  };

  /**
   * Whether to use post-processing effects.
   */
  usePostprocessing = false;

  enableSimulator = true;

  /**
   * Whether to catch all exceptions thrown by developer scripts in the main update loop
   * and physics step, and log them using console.error instead of crashing the application.
   * When enabled, exceptions in one script will not prevent other scripts or subsystems from updating.
   */
  catchScriptExceptions = true;

  /**
   * Configuration for the XR session button.
   */
  xrButton = {
    appTitle: '',
    appDescription: '',
    enabled: true,
    startText: 'Enter XR',
    endText: 'Exit XR',
    invalidText: 'XR Not Supported',
    startSimulatorText: 'Enter Simulator',
    showEnterSimulatorButton: false,
    // Whether to autostart the simulator even if WebXR is available.
    alwaysAutostartSimulator: false,
  };

  /**
   * Which permissions to request before entering the XR session.
   */
  permissions = {
    geolocation: false,
    camera: false,
    microphone: false,
  };

  xrSessionMode: XRSessionMode = 'immersive-ar';

  /**
   * Falls back to `immersive-vr` when the browser supports it but not
   * `immersive-ar`, unless `camera-access` or `depth-sensing` is required.
   */
  fallbackToVR = true;

  private _formFactor: FormFactor = 'auto';

  get formFactor() {
    return this._formFactor;
  }

  /**
   * Form factor is a preset that configures the experience for a specific
   * device type. Currently it only controls whether the simulator is enabled
   * and should always be autostarted.
   */
  set formFactor(formFactor: FormFactor) {
    this._formFactor = formFactor;
    this.enableSimulator =
      formFactor === 'desktop' ||
      formFactor === 'auto' ||
      formFactor === 'mobile';
    this.xrButton.alwaysAutostartSimulator = formFactor === 'desktop';
    if (formFactor === 'vr') {
      this.enableVR();
    }
  }

  /**
   * Constructs the Options object by merging default values with provided
   * custom options.
   * @param options - A custom options object to override the defaults.
   */
  constructor(options?: DeepReadonly<DeepPartial<Options>>) {
    deepMerge(this, options);
    if (options?.simulator instanceof SimulatorOptions) {
      copySimulatorOptionsOverrides(this.simulator, options.simulator);
    }
    this.parseUrlParams();
  }

  protected parseUrlParams() {
    const formFactorUrlParam = getUrlParameter('formFactor');
    if (
      formFactorUrlParam &&
      FORM_FACTORS.includes(formFactorUrlParam as FormFactor)
    ) {
      this.formFactor = formFactorUrlParam as FormFactor;
    }

    const rendererBackendUrlParam = getUrlParameter('rendererBackend');
    if (
      rendererBackendUrlParam &&
      RENDERER_BACKENDS.includes(rendererBackendUrlParam as RendererBackend)
    ) {
      this.rendererBackend = rendererBackendUrlParam as RendererBackend;
    }

    if (getUrlParameter('antialias') !== null) {
      this.antialias = getUrlParamBool('antialias', this.antialias);
    }

    const scaleFactorUrlParam = getUrlParameter('framebufferScaleFactor');
    if (scaleFactorUrlParam === 'native') {
      this.framebufferScaleFactor = 'native';
    } else if (scaleFactorUrlParam !== null && scaleFactorUrlParam !== '') {
      const parsedScale = Number(scaleFactorUrlParam);
      if (Number.isFinite(parsedScale) && parsedScale > 0) {
        this.framebufferScaleFactor = parsedScale;
      }
    }

    if (getUrlParameter('forceWebGL') !== null) {
      this.webgpuOptions = {
        ...this.webgpuOptions,
        forceWebGL: getUrlParamBool('forceWebGL', false),
      };
    }

    const planeTrackingUrlParam = getUrlParameter('simulatorPlaneTracking');
    if (
      planeTrackingUrlParam &&
      SIMULATOR_PLANE_TRACKING_MODES.includes(
        planeTrackingUrlParam as SimulatorPlaneTrackingMode
      )
    ) {
      this.simulator.planeTracking.mode =
        planeTrackingUrlParam as SimulatorPlaneTrackingMode;
    }

    if (getUrlParamBool('xrAutomation')) {
      this.enableAutomationMode();
    }
  }

  /**
   * Configures Core to use THREE.WebGPURenderer instead of THREE.WebGLRenderer.
   * @param options - Optional WebGPU renderer settings such as `forceWebGL`.
   */
  enableWebGPU(options?: WebGPURendererOptions): this {
    this.rendererBackend = 'webgpu';
    if (options !== undefined) {
      this.webgpuOptions = {...this.webgpuOptions, ...options};
    }
    return this;
  }

  /**
   * Enables 3D Gaussian Splatting (`@sparkjsdev/radix`) and switches the
   * renderer backend to `WebGPURenderer` unless another backend was explicitly
   * selected (for example `'serializer'` or `?rendererBackend=webgl`).
   *
   * On XR devices where WebXR+WebGPU is not yet enabled (such as default
   * Chrome on Android XR), `Core.init()` automatically initializes
   * `WebGPURenderer` on its WebGL2 backend and Radix uses its built-in WebGL2 +
   * Web Worker sort fallback.
   *
   * @param options - Optional Radix splat rendering settings.
   * @returns The instance for chaining.
   */
  enableSplats(options?: DeepReadonly<DeepPartial<SplatsOptions>>): this {
    this.splats.enable(options);
    if (!this.hasExplicitRendererBackend && this._rendererBackend === 'webgl') {
      this._rendererBackend = 'webgpu';
    }
    // 3DGS uses analytic EWA Gaussian filtering rather than polygon edge MSAA;
    // disabling 4x MSAA by default avoids multiplying alpha-blended overdraw and
    // XR MSAA resolve bandwidth unless explicitly requested by the app.
    if (!this.hasExplicitAntialias) {
      this._antialias = false;
    }
    // Keep stereo fill-rate and WebGPU-XR swapchain copy bandwidth within
    // mobile/tethered 72 Hz budgets unless the app or URL set a scale factor.
    this.framebufferScaleFactor ??= 0.8;
    return this;
  }

  /**
   * Configures Core to use a SplitEngineSerializer renderer backend instead of
   * THREE.WebGLRenderer.
   * @param serializer - Optional SplitEngineSerializer instance or factory function.
   */
  enableSerializer(
    serializer?: SerializerRenderer | SerializerRendererFactory
  ): this {
    this.rendererBackend = 'serializer';
    if (serializer !== undefined) {
      this.serializer = serializer;
    }
    return this;
  }

  /**
   * Alias for `enableSerializer` that configures Core to use a
   * SplitEngineSerializer renderer backend.
   * @param serializer - Optional SplitEngineSerializer instance or factory function.
   */
  useSerializer(
    serializer?: SerializerRenderer | SerializerRendererFactory
  ): this {
    return this.enableSerializer(serializer);
  }

  /**
   * Sets the session mode to VR and replaces the default simulator environments
   * with an empty virtual environment (resetting `activeEnvironmentIndex` to
   * `0`), unless custom simulator environments were already configured.
   */
  enableVR() {
    this.xrSessionMode = 'immersive-vr';
    if (hasDefaultSimulatorEnvironments(this.simulator.environments)) {
      this.simulator.environments = [{...EMPTY_SIMULATOR_ENVIRONMENT}];
      this.simulator.activeEnvironmentIndex = 0;
    }
    return this;
  }

  /**
   * Enables a standard simulator-driven setup for automation and external test
   * harnesses.
   * @returns The instance for chaining.
   */
  enableAutomationMode(config: AutomationModeOptions = {}) {
    const {
      hideSimulatorUi = true,
      defaultHand = Handedness.RIGHT,
      defaultMode = SimulatorMode.POSE,
      enableHands = true,
      enableCamera = true,
    } = config;

    this.formFactor = 'desktop';
    this.xrButton.enabled = false;
    this.xrButton.alwaysAutostartSimulator = true;

    if (enableHands) {
      this.enableHands();
    }
    if (enableCamera) {
      this.enableCamera();
    }
    this.enableContext();

    this.simulator.defaultMode = defaultMode;
    this.simulator.defaultHand = defaultHand;

    if (hideSimulatorUi) {
      this.simulator.simulatorSettingsPanel.enabled = false;
      this.simulator.instructions.enabled = false;
      this.simulator.instructions.overlayEnabled = false;
      this.simulator.handPosePanel.enabled = false;
    }

    return this;
  }

  /**
   * Enables reticles for visualizing targets of hand rays in WebXR.
   * @returns The instance for chaining.
   */
  enableReticles() {
    this.reticles.enabled = true;
    return this;
  }

  /**
   * Enables depth sensing in WebXR with default options.
   * @returns The instance for chaining.
   */
  enableDepth() {
    this.depth = new DepthOptions(xrDepthMeshOptions);
    return this;
  }

  /**
   * Enables WebXR composition layers.
   *
   * Content presented as a layer is composited once at its own resolution
   * rather than being drawn into the eye buffer and resampled again, so video
   * and text come out sharper, and the compositor keeps reprojecting it to the
   * latest head pose even when the app's own frame rate dips.
   *
   * Requested optionally, and each layer falls back to ordinary in-scene
   * rendering where the platform cannot present one.
   *
   * @returns The instance for chaining.
   */
  enableLayers() {
    this.layers.enabled = true;
    return this;
  }

  /**
   * Enables plane detection.
   * @returns The instance for chaining.
   */
  enablePlaneDetection() {
    this.world.enablePlaneDetection();
    return this;
  }

  /**
   * Enables object detection.
   * @returns The instance for chaining.
   */
  enableObjectDetection() {
    this.permissions.camera = true;
    this.enableCamera();
    this.world.enableObjectDetection();
    return this;
  }

  /**
   * Enables human pose detection.
   * @returns The instance for chaining.
   */
  enableHumanDetection() {
    this.permissions.camera = true;
    this.enableCamera();
    this.enableDepth();
    this.world.enableHumanDetection();
    return this;
  }

  /**
   * Enables face landmark detection. Provides 478 per-face landmarks in
   * world space, optional 52 ARKit-style blendshape weights, and an
   * optional rigid 4x4 facial transformation matrix per detected face.
   * @returns The instance for chaining.
   */
  enableFaceDetection() {
    this.permissions.camera = true;
    this.enableCamera();
    this.enableDepth();
    this.world.enableFaceDetection();
    return this;
  }

  /**
   * Enables semantic segmentation. Produces per-pixel person / background
   * category masks from the device camera (MediaPipe, on-device). Unlike face
   * and human detection it does not require depth.
   * @returns The instance for chaining.
   */
  enableSegmentation() {
    this.permissions.camera = true;
    this.enableCamera();
    this.world.enableSegmentation();
    return this;
  }

  /**
   * Enables device camera (passthrough) with a specific facing mode.
   * @param facingMode - The desired camera facing mode, either 'environment' or
   *     'user'.
   * @returns The instance for chaining.
   */
  enableCamera(facingMode: 'environment' | 'user' = 'environment') {
    this.permissions.camera = true;
    const preset =
      facingMode === 'environment'
        ? xrDeviceCameraEnvironmentOptions
        : xrDeviceCameraUserOptions;
    // The detection helpers call this, so keep settings made before them,
    // such as targetDevice, and only switch the camera on and its facing mode.
    this.deviceCamera = new DeviceCameraOptions({
      ...this.deviceCamera,
      enabled: preset.enabled,
      videoConstraints: preset.videoConstraints,
    });
    return this;
  }

  /**
   * Enables hand tracking.
   * @returns The instance for chaining.
   */
  enableHands() {
    this.hands.enabled = true;
    return this;
  }

  /**
   * Enables hand tracking and stylized hand mesh visualization.
   * @param meshOptions - Optional overrides for hand mesh appearance.
   * @returns The instance for chaining.
   */
  enableHandsVisualization(
    meshOptions?: DeepReadonly<DeepPartial<HandMeshVisualizationOptions>>
  ) {
    this.hands.enableHandsVisualization(meshOptions);
    return this;
  }

  /**
   * Enables the gesture recognition block and ensures hands are available.
   * @returns The instance for chaining.
   */
  enableGestures() {
    this.enableHands();
    this.gestures.enable();
    return this;
  }

  /**
   * Enables completed nod and shake recognition from the user's head pose.
   * @returns The instance for chaining.
   */
  enableHeadGestures() {
    this.headGestures.enable();
    return this;
  }

  /**
   * Enables the stroke recognition block and ensures gestures are available.
   * @returns The instance for chaining.
   */
  enableStrokes() {
    this.enableGestures();
    this.strokes.enable();
    return this;
  }

  /**
   * Enables the visualization of rays for hand tracking.
   * @returns The instance for chaining.
   */
  enableHandRays() {
    this.controllers.visualizeRays = true;
    return this;
  }

  /**
   * Enables a standard set of AI features, including Gemini Live.
   * @returns The instance for chaining.
   */
  enableAI() {
    this.ai.enabled = true;
    this.ai.gemini.enabled = true;
    return this;
  }

  /**
   * Enables agent-facing context detectors such as semantic trees,
   * view visibility, and Set-of-Mark observations.
   * @returns The instance for chaining.
   */
  enableContext() {
    this.context.enable();
    return this;
  }

  /**
   * Enables agent-facing scene context.
   * @returns The instance for chaining.
   */
  enableSceneContext() {
    this.context.enableScene();
    return this;
  }

  /**
   * Enables agent-facing visible objects context.
   * @returns The instance for chaining.
   */
  enableVisibleObjectsContext() {
    this.context.enableVisibleObjects();
    return this;
  }

  /**
   * Enables agent-facing Set-of-Mark context.
   * @returns The instance for chaining.
   */
  enableSetOfMarkContext() {
    this.context.enableSetOfMark();
    return this;
  }

  /**
   * Enables the XR transition component for toggling VR.
   * @returns The instance for chaining.
   */
  enableXRTransitions() {
    this.transition.enabled = true;
    return this;
  }

  /**
   * Enables input from hands and controllers.
   * Note that this is enabled by default and can also be changed at runtime with
   * xb.core.input.enableControllers() and xb.core.input.disableControllers().
   * @returns The instance for chaining.
   */
  enableControllers() {
    this.controllers.enabled = true;
    return this;
  }

  /**
   * Sets the title of the app to be displayed above the XR button.
   * @param title - The title of the app.
   * @returns The instance for chaining.
   */
  setAppTitle(title: string) {
    this.xrButton.appTitle = title;
    return this;
  }

  /**
   * Sets the description of the app to be displayed above the XR button.
   * @param description - The description of the app.
   * @returns The instance for chaining.
   */
  setAppDescription(description: string) {
    this.xrButton.appDescription = description;
    return this;
  }

  /**
   * Sets the WebXR framebuffer scale factor (a numeric multiplier or `'native'`
   * to use `XRWebGLLayer.getNativeFramebufferScaleFactor(session)`).
   * @param scaleFactor - Numeric scale factor or `'native'`.
   * @returns The instance for chaining.
   */
  setFramebufferScaleFactor(scaleFactor: FramebufferScaleFactor) {
    this.framebufferScaleFactor = scaleFactor;
    return this;
  }
}
