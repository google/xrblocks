import {Handedness} from '../input/Hands';
import {deepMerge} from '../utils/OptionsUtils';
import {DeepPartial, DeepReadonly} from '../utils/Types';
import {Keycodes} from '../utils/Keycodes';
import {DEFAULT_ENVIRONMENTS} from './DefaultManifests';
import {
  copySimulatorOptionsOverrides,
  registerSimulatorOptionsState,
} from './internal/SimulatorOptionsState';

export enum SimulatorMode {
  USER = 'User',
  POSE = 'Navigation',
  CONTROLLER = 'Hands',
  POINTER_LOCK = 'PointerLock',
  EDITOR = 'Editor',
}

const DEFAULT_MODE_TOGGLE_ORDER = {
  [SimulatorMode.USER]: SimulatorMode.POSE,
  [SimulatorMode.POSE]: SimulatorMode.CONTROLLER,
  [SimulatorMode.CONTROLLER]: SimulatorMode.POINTER_LOCK,
  [SimulatorMode.POINTER_LOCK]: SimulatorMode.EDITOR,
  [SimulatorMode.EDITOR]: SimulatorMode.USER,
};

export interface SimulatorCustomInstruction {
  header: string;
  videoSrc?: string;
  description: string;
}

export interface SimulatorEnvironment {
  /** Optional display name; otherwise the manifest name is used. */
  name?: string;
  manifestPath: string;
}

export const SIMULATOR_PLANE_TRACKING_MODES = [
  'auto',
  'hardcoded',
  'realistic',
] as const;

export type SimulatorPlaneTrackingMode =
  (typeof SIMULATOR_PLANE_TRACKING_MODES)[number];

export interface SimulatorPlaneTrackingOptions {
  /**
   * Controls how planes are produced in the desktop simulator:
   * - `'auto'`: uses manifest hardcoded planes when available, otherwise falls
   *   back to realistic depth-based WebWorker plane tracking.
   * - `'hardcoded'`: uses only manifest hardcoded planes.
   * - `'realistic'`: always runs depth-based WebWorker plane tracking.
   */
  mode: SimulatorPlaneTrackingMode;
  /** Minimum interval in milliseconds between frames dispatched to the tracker. */
  updateIntervalMs: number;
  /** Maximum depth distance in meters included in plane detection. */
  maxDepthMeters: number;
  /** Maximum number of simultaneously tracked planes. */
  maxTrackedPlanes: number;
}

export interface SimulatorHandPhysicsOptions {
  enabled: boolean;
  radius: number;
  mass: number;
  contactOffset: number;
  friction: number;
  restitution: number;
}

export class SimulatorOptions {
  /**
   * Initial simulator camera position in meters.
   *
   * When left at its default without explicit assignment or mutation, the active
   * environment manifest's `initialCameraPose.position` is used on startup.
   * Setting or mutating this field overrides only the camera position;
   * `manifest.initialCameraPose.quaternion` (when set) still supplies the
   * initial orientation.
   */
  initialCameraPosition!: {x: number; y: number; z: number};
  environments = DEFAULT_ENVIRONMENTS.map((environment) => ({...environment}));
  activeEnvironmentIndex = 0;
  defaultMode = SimulatorMode.USER;
  defaultHand = Handedness.LEFT;
  modeToggle = {
    enabled: false,
    toggleKey: Keycodes.LEFT_SHIFT_CODE as Keycodes | null,
    toggleOrder: DEFAULT_MODE_TOGGLE_ORDER,
  };
  simulatorSettingsPanel = {
    enabled: true,
    element: 'xrblocks-simulator-settings',
  };
  instructions = {
    enabled: true,
    showAutomatically: false,
    element: 'xrblocks-simulator-instructions',
    overlayEnabled: true,
    overlayElement: 'xrblocks-simulator-overlay-instructions',
    fadeInDelayMs: 5000,
    customInstructions: [] as SimulatorCustomInstruction[],
  };
  handPosePanel = {
    enabled: true,
    element: 'xrblocks-simulator-hand-pose-panel',
  };
  /** An on-screen thumbstick for walking, shown only on touchscreens. */
  touchJoystick = {
    enabled: true,
    element: 'xrblocks-simulator-touch-joystick',
  };
  /** Walking by dragging two fingers on a touchscreen. */
  twoFingerWalk = {
    enabled: true,
  };
  geminiLivePanel = {
    enabled: false,
    element: 'xrblocks-simulator-geminilive',
  };
  stereo = {
    enabled: false,
  };
  navMesh!: {
    enabled: boolean;
    showDebugVisualizations: boolean;
    /** Eye height above the navmesh in meters; tracks the initial camera height until explicitly set. */
    eyeHeight: number;
  };
  /** Controls the isolated physics world used by the desktop simulator. */
  physics = {
    enabled: true,
  };
  deviceCamera = {
    // Whether to enable the simulator camera feed.
    // If disabled, the actual device camera will be used instead.
    enabled: true,
  };
  // Whether to render the main scene to a render texture before rendering the simulator scene
  // or directly to the canvas after rendering the simulator scene.
  renderToRenderTexture = true;
  // Blending mode when rendering the virtual scene.
  blendingMode: 'normal' | 'screen' = 'normal';
  /** Optional diagonal field of view in degrees for a glasses display. */
  displayDiagonalFov?: number;
  /** Shoulder/chest origin of the left hand in local camera space. */
  leftHandOrigin = {x: -0.2, y: -0.2, z: 0};
  /** Shoulder/chest origin of the right hand in local camera space. */
  rightHandOrigin = {x: 0.2, y: -0.2, z: 0};
  /** Optional physical constraints for simulated hands. Requires Rapier. */
  handPhysics: SimulatorHandPhysicsOptions = {
    enabled: false,
    radius: 0.075,
    mass: 1,
    contactOffset: 0.002,
    friction: 0.8,
    restitution: 0,
  };
  /** Limits how far each hand controller can travel from the user's shoulder origin. */
  reachDistance = {
    enabled: false,
    /** The maximum distance in meters a controller can move from its origin point. */
    radius: 0.75,
  };
  /** Limits the angular cone in front of the user within which controllers can move. */
  reachAngle = {
    enabled: false,
    /** The maximum full cone angle in radians around the camera's forward direction (default is Math.PI, a front hemisphere). */
    angle: Math.PI,
  };

  /** Controls realistic depth-based plane tracking in the desktop simulator. */
  planeTracking: SimulatorPlaneTrackingOptions = {
    mode: 'auto',
    updateIntervalMs: 200,
    maxDepthMeters: 6.0,
    maxTrackedPlanes: 48,
  };

  constructor(options?: DeepReadonly<DeepPartial<SimulatorOptions>>) {
    const overrides = {
      initialCameraPosition: false,
      navMeshEyeHeight: false,
    };

    const cameraPosition = {x: 0, y: 1.5, z: 0};
    const trackedCameraPosition = {
      get x() {
        return cameraPosition.x;
      },
      set x(value: number) {
        cameraPosition.x = value;
        overrides.initialCameraPosition = true;
      },
      get y() {
        return cameraPosition.y;
      },
      set y(value: number) {
        cameraPosition.y = value;
        overrides.initialCameraPosition = true;
      },
      get z() {
        return cameraPosition.z;
      },
      set z(value: number) {
        cameraPosition.z = value;
        overrides.initialCameraPosition = true;
      },
    };
    Object.defineProperty(this, 'initialCameraPosition', {
      enumerable: true,
      configurable: true,
      get: () => trackedCameraPosition,
      set: (value: {x: number; y: number; z: number}) => {
        cameraPosition.x = value.x;
        cameraPosition.y = value.y;
        cameraPosition.z = value.z;
        overrides.initialCameraPosition = true;
      },
    });

    const navMeshState = {
      enabled: false,
      showDebugVisualizations: false,
      eyeHeightOverride: undefined as number | undefined,
    };
    registerSimulatorOptionsState(this, {
      overrides,
      clearNavMeshEyeHeightOverride: () => {
        navMeshState.eyeHeightOverride = undefined;
      },
    });
    const trackedNavMesh = {
      get enabled() {
        return navMeshState.enabled;
      },
      set enabled(value: boolean) {
        navMeshState.enabled = value;
      },
      get showDebugVisualizations() {
        return navMeshState.showDebugVisualizations;
      },
      set showDebugVisualizations(value: boolean) {
        navMeshState.showDebugVisualizations = value;
      },
      get eyeHeight() {
        return navMeshState.eyeHeightOverride ?? cameraPosition.y;
      },
      set eyeHeight(value: number) {
        if (value !== undefined) {
          navMeshState.eyeHeightOverride = value;
          overrides.navMeshEyeHeight = true;
        } else {
          navMeshState.eyeHeightOverride = undefined;
          overrides.navMeshEyeHeight = false;
        }
      },
    };
    Object.defineProperty(this, 'navMesh', {
      enumerable: true,
      configurable: true,
      get: () => trackedNavMesh,
      set: (value: {
        enabled?: boolean;
        showDebugVisualizations?: boolean;
        eyeHeight?: number;
      }) => {
        navMeshState.enabled = value.enabled ?? false;
        navMeshState.showDebugVisualizations =
          value.showDebugVisualizations ?? false;
        if (value.eyeHeight !== undefined) {
          navMeshState.eyeHeightOverride = value.eyeHeight;
          overrides.navMeshEyeHeight = true;
        } else {
          navMeshState.eyeHeightOverride = undefined;
          overrides.navMeshEyeHeight = false;
        }
      },
    });

    deepMerge(this, options);
    if (options instanceof SimulatorOptions) {
      copySimulatorOptionsOverrides(this, options);
    }
  }
}
