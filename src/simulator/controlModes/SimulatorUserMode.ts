import {SimulatorControlMode} from './SimulatorControlMode.js';

// Approximate one line-mode wheel unit as 16 CSS pixels.
const WHEEL_LINE_HEIGHT = 16;

function isTouch(event: MouseEvent): event is PointerEvent {
  return 'pointerType' in event && event.pointerType === 'touch';
}

export class SimulatorUserMode extends SimulatorControlMode {
  /** The finger that can turn the view, and where it last was. */
  private lookTouch?: {pointerId: number; x: number; y: number};

  onModeActivated() {
    this.disableSimulatorHands();
    this.input.mouseController.connect();
  }

  onModeDeactivated() {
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
    if (event.buttons & 1) {
      this.input.mouseController.updateMousePositionFromEvent(event);
      this.input.mouseController.callSelectStart();
    }
    if (isTouch(event) && !this.lookTouch) {
      this.lookTouch = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
    }
  }

  onPointerUp() {
    this.lookTouch = undefined;
    if (this.input.mouseController.userData.selected) {
      this.input.mouseController.callSelectEnd();
    }
  }

  onPointerMove(event: MouseEvent) {
    this.input.mouseController.updateMousePositionFromEvent(event);
    if (event.buttons & 2) {
      this.rotateOnPointerMove(event, this.camera.quaternion);
    }
    this.lookOnTouchDrag(event);
  }

  /**
   * Touch has no right button, so a finger dragged from empty space turns the
   * view. A drag that starts on something interactive stays with it.
   */
  private lookOnTouchDrag(event: MouseEvent) {
    const touch = this.lookTouch;
    if (!touch || !isTouch(event) || event.pointerId !== touch.pointerId) {
      return;
    }
    const movementX = event.clientX - touch.x;
    const movementY = event.clientY - touch.y;
    touch.x = event.clientX;
    touch.y = event.clientY;
    if (this.interaction?.isSelectingNothing(this.input.mouseController)) {
      this.rotateOnPointerMove({movementX, movementY}, this.camera.quaternion);
    }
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
