import * as THREE from 'three';
import {Core, Script, type Simulator} from 'xrblocks';

import {EmbodiedControlExecutor} from './EmbodiedControlExecutor';
import {
  DEFAULT_EMBODIED_CONTROL_OPTIONS,
  type EmbodiedControlOptions,
  type EmbodiedControlStep,
  type XRCompoundControl,
} from './EmbodiedControlTypes';

type EmbodiedControlLifecycle =
  | {kind: 'uninitialized'}
  | {kind: 'waiting-for-simulator'}
  | {kind: 'auto-pausing'; cancelScheduledFrame: () => void}
  | {kind: 'ready'}
  | {kind: 'disposed'};

export type EmbodiedControlState = EmbodiedControlLifecycle['kind'];

export class EmbodiedControl extends Script {
  static dependencies = {
    core: Core,
    camera: THREE.Camera,
  };

  editorIcon = 'sports_martial_arts';
  executor?: EmbodiedControlExecutor;
  private options: Required<EmbodiedControlOptions>;
  private core?: Core;
  private camera?: THREE.Camera;
  private lifecycleState: EmbodiedControlLifecycle = {kind: 'uninitialized'};
  private readySettled = false;
  private resolveReady!: () => void;

  /** Resolves after initialization and any requested auto-pause complete. */
  readonly ready = new Promise<void>((resolve) => {
    this.resolveReady = resolve;
  });

  constructor(options: EmbodiedControlOptions = {}) {
    super();
    this.options = {
      ...DEFAULT_EMBODIED_CONTROL_OPTIONS,
      ...options,
    };
  }

  get state(): EmbodiedControlState {
    return this.lifecycleState.kind;
  }

  init(dependencies: {core: Core; camera: THREE.Camera}) {
    if (this.lifecycleState.kind === 'disposed') return;
    this.core = dependencies.core;
    this.camera = dependencies.camera;
    this.initializeExecutor();
    if (!this.options.autoPause) {
      this.markReady();
      return;
    }
    if (dependencies.core.simulatorRunning) {
      this.scheduleAutoPause();
      return;
    }
    const simulatorDisabled =
      dependencies.core.options?.enableSimulator === false;
    const xrPresenting = Boolean(dependencies.core.renderer?.xr?.isPresenting);
    if (simulatorDisabled || xrPresenting) {
      this.markReady();
      return;
    }
    this.lifecycleState = {kind: 'waiting-for-simulator'};
  }

  override onSimulatorStarted() {
    if (this.lifecycleState.kind === 'disposed') return;
    this.initializeExecutor();
    if (this.options.autoPause) {
      this.scheduleAutoPause();
    } else {
      this.markReady();
    }
  }

  override onXRSessionStarted() {
    if (this.lifecycleState.kind === 'waiting-for-simulator') {
      this.markReady();
    }
  }

  cancel(reason?: string) {
    this.executor?.cancel(reason);
  }

  override dispose() {
    if (this.lifecycleState.kind === 'disposed') return;
    if (this.lifecycleState.kind === 'auto-pausing') {
      this.lifecycleState.cancelScheduledFrame();
    }
    this.lifecycleState = {kind: 'disposed'};
    this.executor?.dispose();
    this.executor = undefined;
    this.core = undefined;
    this.camera = undefined;
    this.settleReady();
    super.dispose();
  }

  private initializeExecutor() {
    if (
      this.lifecycleState.kind === 'disposed' ||
      this.executor ||
      !this.core ||
      !this.camera
    ) {
      return;
    }
    const simulator: Simulator | undefined = this.core.simulator;
    if (!simulator) return;
    this.executor = new EmbodiedControlExecutor(
      {core: this.core, simulator, camera: this.camera},
      this.options
    );
  }

  private scheduleAutoPause() {
    if (
      this.lifecycleState.kind === 'auto-pausing' ||
      this.lifecycleState.kind === 'ready' ||
      this.lifecycleState.kind === 'disposed'
    ) {
      return;
    }
    const autoPauseState: Extract<
      EmbodiedControlLifecycle,
      {kind: 'auto-pausing'}
    > = {
      kind: 'auto-pausing',
      cancelScheduledFrame: () => {},
    };
    this.lifecycleState = autoPauseState;
    const cancelScheduledFrame = this.afterRenderedFrame(() => {
      if (this.lifecycleState !== autoPauseState || !this.core) return;
      this.core.pause();
      this.markReady();
    });
    autoPauseState.cancelScheduledFrame = cancelScheduledFrame;
  }

  private markReady() {
    if (
      this.lifecycleState.kind === 'ready' ||
      this.lifecycleState.kind === 'disposed'
    ) {
      return;
    }
    this.lifecycleState = {kind: 'ready'};
    this.settleReady();
  }

  private settleReady() {
    if (this.readySettled) return;
    this.readySettled = true;
    this.resolveReady();
  }

  private afterRenderedFrame(callback: () => void): () => void {
    let cancelled = false;
    let rafId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const scheduleOneFrame = (next: () => void) => {
      if (cancelled) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = undefined;
          if (!cancelled) next();
        });
      } else {
        timeoutId = setTimeout(() => {
          timeoutId = undefined;
          if (!cancelled) next();
        }, 0);
      }
    };

    scheduleOneFrame(() => {
      scheduleOneFrame(() => {
        if (!cancelled) callback();
      });
    });

    return () => {
      cancelled = true;
      if (rafId !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    };
  }

  step(step: EmbodiedControlStep): Promise<void> {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    return this.executor.step({
      ...step,
      control: step.control || {},
    });
  }

  applyControl(control: XRCompoundControl) {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    this.executor.applyControl(control);
  }

  get busy() {
    return this.executor?.busy ?? false;
  }

  teleportTo(
    target: THREE.Vector3 | [number, number, number] | THREE.Object3D,
    options?: {distance?: number; faceTarget?: boolean; snapToGround?: boolean}
  ): Promise<void> {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    return this.executor.teleportTo(target, options);
  }

  lookAtTarget(
    target: THREE.Object3D | THREE.Vector3 | [number, number, number],
    options?: {velocity?: number}
  ): Promise<void> {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    return this.executor.lookAtTarget(target, options);
  }

  pointTo(
    handIndex: number,
    target: THREE.Object3D | THREE.Vector3 | [number, number, number],
    options?: {velocity?: number}
  ): Promise<void> {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    return this.executor.pointTo(handIndex, target, options);
  }

  /** Moves the index fingertip or palm center to a world-space target. */
  reachTo(
    handIndex: number,
    target: THREE.Vector3 | [number, number, number] | THREE.Object3D,
    options?: {
      velocity?: number;
      anchor?: 'index-tip' | 'palm-center';
    }
  ): Promise<void> {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    return this.executor.reachTo(handIndex, target, options);
  }

  click(handIndex = 1, options?: {durationMs?: number}): Promise<void> {
    if (!this.executor) {
      throw new Error('EmbodiedControl is not initialized.');
    }
    return this.executor.click(handIndex, options);
  }
}
