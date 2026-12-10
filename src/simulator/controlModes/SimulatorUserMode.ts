import {SimulatorControlMode} from './SimulatorControlMode.js';

// Approximate one line-mode wheel unit as 16 CSS pixels.
const WHEEL_LINE_HEIGHT = 16;

/** Meters a two-finger drag walks per screen height. */
const TOUCH_WALK_DISTANCE = 3;

function isTouch(event?: MouseEvent): event is PointerEvent {
  return !!event && 'pointerType' in event && event.pointerType === 'touch';
}

export class SimulatorUserMode extends SimulatorControlMode {
  /** Where each finger on the canvas last was, in the order they went down. */
  private touches = new Map<number, {x: number; y: number}>();
  /**
   * Whether extra fingers walk. Decided on the first multi-finger move, once
   * interaction knows whether the first finger landed on empty space.
   */
  private walking?: boolean;

  onModeActivated() {
    this.disableSimulatorHands();
    this.input.mouseController.connect();
  }

  onModeDeactivated() {
    this.touches.clear();
    this.walking = undefined;
    this.input.mouseController.disconnect();
  }

  /**
   * In User mode, hands are hidden — switch to a hand-visible mode
   * before cycling so the change is visible.
   */
  override cycleHandPose(direction: number) {
    this.cycleSimulatorMode();
    super.cycleHandPose(direction);
  }

  onPointerDown(event: MouseEvent) {
    if (isTouch(event)) {
      this.touches.set(event.pointerId, {x: event.clientX, y: event.clientY});
      // Only the first finger points and selects.
      if (this.touches.size > 1) return;
    }
    if (event.buttons & 1) {
      this.input.mouseController.updateMousePositionFromEvent(event);
      this.input.mouseController.callSelectStart();
    }
  }

  onPointerUp(event?: MouseEvent) {
    if (isTouch(event)) {
      this.touches.delete(event.pointerId);
      if (this.touches.size > 0) return;
    }
    this.touches.clear();
    this.walking = undefined;
    if (this.input.mouseController.userData.selected) {
      this.input.mouseController.callSelectEnd();
    }
  }

  onPointerMove(event: MouseEvent) {
    if (isTouch(event)) {
      this.onTouchMove(event);
      return;
    }
    this.input.mouseController.updateMousePositionFromEvent(event);
    if (event.buttons & 2) {
      this.rotateOnPointerMove(event, this.camera.quaternion);
    }
  }

  /**
   * Touch has no right button or keys. A finger dragged from empty space
   * turns the view, and two fingers walk. A drag that starts on something
   * interactive stays with it.
   */
  private onTouchMove(event: PointerEvent) {
    const last = this.touches.get(event.pointerId);
    if (!last) return;
    const movementX = event.clientX - last.x;
    const movementY = event.clientY - last.y;
    last.x = event.clientX;
    last.y = event.clientY;

    if (this.touches.size > 1) {
      this.walking ??=
        (this.simulatorOptions?.twoFingerWalk.enabled ?? true) &&
        this.isSelectingNothing();
    }
    if (this.walking) {
      // Each finger's share adds up to how far their midpoint moved.
      const meters =
        TOUCH_WALK_DISTANCE /
        ((this.domElement?.clientHeight || window.innerHeight) *
          this.touches.size);
      this.applyYawRelativeMovement(
        movementX * meters,
        0,
        movementY * meters,
        1
      );
      return;
    }
    if (event.pointerId !== this.touches.keys().next().value) return;
    this.input.mouseController.updateMousePositionFromEvent(event);
    if (this.isSelectingNothing()) {
      this.rotateOnPointerMove({movementX, movementY}, this.camera.quaternion);
    }
  }

  private isSelectingNothing() {
    return (
      this.interaction?.isSelectingNothing(this.input.mouseController) ?? false
    );
  }

  override onWheel(event: WheelEvent) {
    let deltaY = event.deltaY;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
      deltaY *= WHEEL_LINE_HEIGHT;
    } else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
      deltaY *= this.domElement?.clientHeight || window.innerHeight;
    }
    if (deltaY === 0) {
      return false;
    }

    const mouseController = this.input.mouseController;
    mouseController.updateMousePositionFromEvent(event);
    if (!mouseController.userData.connected) {
      return false;
    }

    return this.interaction?.queueWheelIntent(mouseController, deltaY) ?? false;
  }
}
