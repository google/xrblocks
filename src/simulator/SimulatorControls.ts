import * as THREE from 'three';

import type {WebGLOrWebGPURenderer} from '../core/RendererTypes';
import {Handedness} from '../input/Hands';
import {Input} from '../input/Input';
import {Interaction} from '../interaction/Interaction';
import {Keycodes} from '../utils/Keycodes';

import {SimulatorControllerMode} from './controlModes/SimulatorControllerMode';
import {SimulatorControlMode} from './controlModes/SimulatorControlMode';
import {SimulatorEditorMode} from './controlModes/SimulatorEditorMode';
import {SimulatorPoseMode} from './controlModes/SimulatorPoseMode';
import {SimulatorPointerLockMode} from './controlModes/SimulatorPointerLockMode';
import {SimulatorUserMode} from './controlModes/SimulatorUserMode';
import {SetSimulatorModeEvent} from './events/SimulatorModeEvents';
import {SimulatorRenderMode} from './SimulatorConstants';
import {SimulatorControllerState} from './SimulatorControllerState';
import {SimulatorHands} from './SimulatorHands';
import {SimulatorInterface} from './SimulatorInterface';
import {SimulatorMode, SimulatorOptions} from './SimulatorOptions';
import {SimulatorNavMesh} from './internal/navmesh/SimulatorNavMesh';
import {ISimulatorSettingsPanelElement} from './interfaces/ISimulatorSettingsPanelElement';

function preventDefault(event: Event) {
  event.preventDefault();
}

function isTextEntry(event: Event): boolean {
  return [...event.composedPath(), document.activeElement].some(
    (target) =>
      target instanceof HTMLElement &&
      (target.matches('input, textarea, select') || target.isContentEditable)
  );
}

function isIgnorablePointerCaptureError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return false;
  }
  return error.name === 'NotFoundError' || error.name === 'InvalidStateError';
}

export class SimulatorControls {
  pointerDown = false;
  downKeys = new Set<Keycodes>();

  // Custom HTML element for simulator settings.
  simulatorSettingsPanelElement?: ISimulatorSettingsPanelElement;

  simulatorMode = SimulatorMode.USER;

  simulatorModeControls: SimulatorControlMode;
  simulatorModes: {[key: string]: SimulatorControlMode};
  renderer?: WebGLOrWebGPURenderer;
  private simulatorOptions?: SimulatorOptions;
  private activePointerId?: number;
  /** The canvas's own touch-action, restored when touch is handed back. */
  private previousTouchAction = '';
  private claimsTouch = false;
  private connected = false;
  private initialized = false;
  #enabled = true;
  get enabled() {
    return this.#enabled;
  }
  set enabled(value) {
    this.setEnabled(value);
  }

  /**
   * Create the simulator controls.
   * @param hands - The simulator hands manager.
   * @param setStereoRenderMode - A function to set the stereo mode.
   * @param userInterface - The simulator user interface manager.
   */
  constructor(
    public simulatorControllerState: SimulatorControllerState,
    public hands: SimulatorHands,
    private readonly navMesh: SimulatorNavMesh,
    setStereoRenderMode: (_: SimulatorRenderMode) => void,
    private userInterface: SimulatorInterface
  ) {
    const toggleUserInterface = () => {
      this.userInterface.toggleInterfaceVisible();
    };
    const cycleSimulatorMode = () => {
      if (!this.simulatorOptions) return;
      this.setSimulatorMode(
        this.simulatorOptions.modeToggle.toggleOrder[this.simulatorMode]
      );
    };
    this.simulatorModes = {
      [SimulatorMode.USER]: new SimulatorUserMode(
        this.simulatorControllerState,
        this.downKeys,
        hands,
        navMesh,
        setStereoRenderMode,
        toggleUserInterface,
        cycleSimulatorMode
      ),
      [SimulatorMode.POSE]: new SimulatorPoseMode(
        this.simulatorControllerState,
        this.downKeys,
        hands,
        navMesh,
        setStereoRenderMode,
        toggleUserInterface,
        cycleSimulatorMode
      ),
      [SimulatorMode.CONTROLLER]: new SimulatorControllerMode(
        this.simulatorControllerState,
        this.downKeys,
        hands,
        navMesh,
        setStereoRenderMode,
        toggleUserInterface,
        cycleSimulatorMode
      ),
      [SimulatorMode.POINTER_LOCK]: new SimulatorPointerLockMode(
        this.simulatorControllerState,
        this.downKeys,
        hands,
        navMesh,
        setStereoRenderMode,
        toggleUserInterface,
        cycleSimulatorMode
      ),
      [SimulatorMode.EDITOR]: new SimulatorEditorMode(
        this.simulatorControllerState,
        this.downKeys,
        hands,
        navMesh,
        setStereoRenderMode,
        toggleUserInterface,
        cycleSimulatorMode
      ),
    };

    this.simulatorModeControls = this.simulatorModes[this.simulatorMode];
  }

  /**
   * Initialize the simulator controls.
   */
  init({
    camera,
    input,
    interaction,
    timer,
    renderer,
    simulatorOptions,
  }: {
    camera: THREE.Camera;
    input: Input;
    interaction: Interaction;
    timer: THREE.Timer;
    renderer: WebGLOrWebGPURenderer;
    simulatorOptions: SimulatorOptions;
  }) {
    for (const mode in this.simulatorModes) {
      this.simulatorModes[mode].init({
        camera,
        input,
        interaction,
        timer,
        domElement: renderer.domElement,
        simulatorOptions,
      });
    }
    this.renderer = renderer;
    this.setSimulatorMode(simulatorOptions.defaultMode);
    this.simulatorControllerState.currentControllerIndex =
      simulatorOptions.defaultHand === Handedness.LEFT ? 0 : 1;
    this.simulatorOptions = simulatorOptions;
    this.initialized = true;
    this.connect();
  }

  connect() {
    if (this.connected) return;
    const domElement = this.renderer?.domElement;
    if (!domElement) throw new Error('SimulatorControls is not initialized.');
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('focusin', this.onFocusIn);
    domElement.addEventListener('pointermove', this.onPointerMove);
    domElement.addEventListener('pointerdown', this.onPointerDown);
    domElement.addEventListener('pointerup', this.onPointerUp);
    domElement.addEventListener('pointercancel', this.onPointerCancel);
    domElement.addEventListener(
      'lostpointercapture',
      this.onLostPointerCapture
    );
    domElement.addEventListener('wheel', this.onWheel, {passive: false});
    domElement.addEventListener('contextmenu', preventDefault);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onBlur);
    this.connected = true;
    this.syncTouchAction();
  }

  disconnect() {
    if (!this.connected) return;
    const domElement = this.renderer?.domElement;
    if (!domElement) {
      this.connected = false;
      return;
    }
    document.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('focusin', this.onFocusIn);
    domElement.removeEventListener('pointermove', this.onPointerMove);
    domElement.removeEventListener('pointerdown', this.onPointerDown);
    domElement.removeEventListener('pointerup', this.onPointerUp);
    domElement.removeEventListener('pointercancel', this.onPointerCancel);
    domElement.removeEventListener(
      'lostpointercapture',
      this.onLostPointerCapture
    );
    domElement.removeEventListener('wheel', this.onWheel);
    domElement.removeEventListener('contextmenu', preventDefault);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.connected = false;
    this.syncTouchAction();
    this.onBlur();
  }

  update() {
    this.simulatorModeControls.update();
  }

  onPointerMove = (event: MouseEvent) => {
    if (!this.enabled) return;
    if (
      this.pointerDown ||
      event.buttons > 0 ||
      (this.renderer?.domElement &&
        document.pointerLockElement === this.renderer.domElement)
    ) {
      this.userInterface.notifyUserInteraction?.();
    }
    this.simulatorModeControls.onPointerMove(event);
  };

  onPointerDown = (event: PointerEvent) => {
    if (!this.enabled) return;
    this.userInterface.notifyUserInteraction?.();
    this.simulatorModeControls.onPointerDown(event);
    this.pointerDown = true;
    if (this.simulatorMode !== SimulatorMode.POINTER_LOCK) {
      this.capturePointer(event.pointerId);
    }
  };

  onPointerUp = (event: PointerEvent) => {
    if (!this.enabled) return;
    this.endPointerInteraction(event);
    this.releasePointerCapture(event.pointerId);
  };

  onPointerCancel = (event: PointerEvent) => {
    this.endPointerInteraction(event);
    this.releasePointerCapture(event.pointerId);
  };

  onLostPointerCapture = (event: PointerEvent) => {
    if (
      this.activePointerId === undefined ||
      event.pointerId !== this.activePointerId
    ) {
      return;
    }
    this.activePointerId = undefined;
    this.endPointerInteraction(event);
  };

  onWheel = (event: WheelEvent) => {
    if (!this.enabled) return;
    if (this.simulatorModeControls.onWheel(event)) {
      this.userInterface.notifyUserInteraction?.();
      event.preventDefault();
    }
  };

  onKeyDown = (event: KeyboardEvent) => {
    if (!this.enabled) return;
    if (event.isComposing || isTextEntry(event)) {
      this.downKeys.clear();
      return;
    }
    // On macOS, keyup events are not fired for keys held when Command (Meta)
    // is pressed. Clear all keys to prevent stuck movement.
    if (
      event.metaKey ||
      event.code === 'MetaLeft' ||
      event.code === 'MetaRight'
    ) {
      this.downKeys.clear();
      return;
    }
    this.userInterface.notifyUserInteraction?.();
    this.downKeys.add(event.code as Keycodes);
    if (
      this.simulatorOptions?.modeToggle.enabled &&
      event.code === this.simulatorOptions.modeToggle.toggleKey
    ) {
      this.setSimulatorMode(
        this.simulatorOptions.modeToggle.toggleOrder[this.simulatorMode]
      );
    }
    this.simulatorModeControls.onKeyDown(event);
  };

  onKeyUp = (event: KeyboardEvent) => {
    if (!this.enabled) return;
    this.downKeys.delete(event.code as Keycodes);
  };

  onBlur = () => {
    this.downKeys.clear();
    this.cancelPointerInteraction();
  };

  private onFocusIn = (event: FocusEvent) => {
    if (isTextEntry(event)) this.downKeys.clear();
  };

  setSimulatorMode(mode: SimulatorMode) {
    this.simulatorMode = mode;
    this.simulatorModeControls.onModeDeactivated();
    this.simulatorModeControls = this.simulatorModes[this.simulatorMode];
    this.simulatorModeControls.onModeActivated();
    if (this.simulatorSettingsPanelElement) {
      this.simulatorSettingsPanelElement.simulatorMode = mode;
    }
    this.userInterface.setSimulatorMode?.(mode);
  }

  setSimulatorSettingsPanelElement(element: ISimulatorSettingsPanelElement) {
    this.simulatorSettingsPanelElement?.removeEventListener(
      'setSimulatorMode',
      this.onSetSimulatorMode
    );
    element.simulatorMode = this.simulatorMode;
    element.addEventListener('setSimulatorMode', this.onSetSimulatorMode);
    this.simulatorSettingsPanelElement = element;
  }

  private onSetSimulatorMode = (event: Event) => {
    if (event instanceof SetSimulatorModeEvent) {
      this.setSimulatorMode(event.simulatorMode);
    }
  };

  dispose() {
    this.disconnect();
    if (this.initialized) {
      this.simulatorModeControls.onModeDeactivated();
      this.initialized = false;
    }
    this.simulatorSettingsPanelElement?.removeEventListener(
      'setSimulatorMode',
      this.onSetSimulatorMode
    );
    this.simulatorSettingsPanelElement = undefined;
    this.simulatorOptions = undefined;
    this.setEnabled(false);
    this.renderer = undefined;
  }

  setEnabled(value: boolean) {
    if (value == this.#enabled) {
      return;
    }
    this.#enabled = value;
    if (!value) {
      this.downKeys.clear();
      this.cancelPointerInteraction();
    }
    this.syncTouchAction();
  }

  /**
   * Claims touch on the canvas while the controls handle input. Otherwise the
   * browser turns touch drags into panning and cancels them.
   */
  private syncTouchAction() {
    const domElement = this.renderer?.domElement;
    const claim = this.connected && this.#enabled;
    if (!domElement || claim === this.claimsTouch) return;
    if (claim) {
      this.previousTouchAction = domElement.style.touchAction;
      domElement.style.touchAction = 'none';
    } else {
      domElement.style.touchAction = this.previousTouchAction;
    }
    this.claimsTouch = claim;
  }

  private cancelPointerInteraction() {
    if (!this.pointerDown && this.activePointerId === undefined) return;
    this.endPointerInteraction(new MouseEvent('mouseup'));
    this.releasePointerCapture();
  }

  private endPointerInteraction(event: MouseEvent) {
    this.simulatorModeControls.onPointerUp(event);
    this.pointerDown = false;
  }

  private capturePointer(pointerId: number) {
    if (!Number.isFinite(pointerId)) return;
    const domElement = this.renderer?.domElement;
    if (!domElement?.setPointerCapture) return;
    try {
      domElement.setPointerCapture(pointerId);
      this.activePointerId = pointerId;
    } catch (error) {
      if (!isIgnorablePointerCaptureError(error)) {
        throw error;
      }
    }
  }

  private releasePointerCapture(pointerId = this.activePointerId) {
    if (pointerId === undefined) return;
    const domElement = this.renderer?.domElement;
    if (!domElement) return;
    if (pointerId === this.activePointerId) {
      this.activePointerId = undefined;
    }
    if (domElement.hasPointerCapture?.(pointerId)) {
      domElement.releasePointerCapture(pointerId);
    }
  }
}
