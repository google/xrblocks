import * as THREE from 'three';

import {WaitFrame} from '../../core/components/WaitFrame';
import {UP} from '../../utils/HelperConstants';
import {clampRotationToAngle, lookAtRotation} from '../../utils/RotationUtils';
import {Simulator} from '../Simulator';
import {SimulatorControls} from '../SimulatorControls';
import {SimulatorUser} from '../SimulatorUser.js';

import {SimulatorUserAction} from './SimulatorUserAction';

const LOOK_AT_ANGLE_THRESHOLD = (3 * Math.PI) / 180;
const ROTATION_SPEED_RADIANS_PER_SECOND = 1;

const controllerToTargetVector = new THREE.Vector3();
const targetWorldPosition = new THREE.Vector3();
const targetPositionRelativeToCamera = new THREE.Vector3();
const inverseControllerRotation = new THREE.Quaternion();
const finalRotation = new THREE.Quaternion();
const deltaRotation = new THREE.Quaternion();

/**
 * Rotates the active simulator controller toward `target`, pinches for one
 * frame (`selectstart`), and releases on the next frame (even if the journey
 * is cancelled) (`selectend`).
 */
export class PinchOnButtonAction extends SimulatorUserAction {
  static dependencies = {
    simulator: Simulator,
    camera: THREE.Camera,
    timer: THREE.Timer,
  };
  private simulator!: Simulator;
  private camera!: THREE.Camera;
  private timer!: THREE.Timer;

  constructor(private target: THREE.Object3D) {
    super();
  }

  async init({
    simulator,
    camera,
    timer,
  }: {
    simulator: Simulator;
    camera: THREE.Camera;
    timer: THREE.Timer;
  }) {
    this.simulator = simulator;
    this.camera = camera;
    this.timer = timer;
  }

  controllerIsPointingAtButton(
    controls: SimulatorControls,
    camera: THREE.Camera
  ) {
    const controllerState = controls.simulatorControllerState;
    const controllerIndex = controllerState.currentControllerIndex;
    const localControllerPosition =
      controllerState.localControllerPositions[controllerIndex];
    const localControllerRotation =
      controllerState.localControllerOrientations[controllerIndex];
    this.target.getWorldPosition(targetWorldPosition);
    targetPositionRelativeToCamera
      .copy(targetWorldPosition)
      .applyMatrix4(camera.matrixWorldInverse);

    inverseControllerRotation.copy(localControllerRotation).invert();
    controllerToTargetVector
      .copy(targetPositionRelativeToCamera)
      .sub(localControllerPosition);
    lookAtRotation(controllerToTargetVector, UP, finalRotation);
    const angle =
      ((finalRotation.angleTo(localControllerRotation) + Math.PI) %
        (2 * Math.PI)) -
      Math.PI;
    return angle < LOOK_AT_ANGLE_THRESHOLD;
  }

  rotateControllerTowardsButton(
    controls: SimulatorControls,
    camera: THREE.Camera,
    deltaTime: number
  ) {
    const controllerState = controls.simulatorControllerState;
    const controllerIndex = controllerState.currentControllerIndex;
    const localControllerPosition =
      controllerState.localControllerPositions[controllerIndex];
    const localControllerRotation =
      controllerState.localControllerOrientations[controllerIndex];
    this.target.getWorldPosition(targetWorldPosition);
    targetPositionRelativeToCamera
      .copy(targetWorldPosition)
      .applyMatrix4(camera.matrixWorldInverse);

    inverseControllerRotation.copy(localControllerRotation).invert();
    controllerToTargetVector
      .copy(targetPositionRelativeToCamera)
      .sub(localControllerPosition);
    lookAtRotation(controllerToTargetVector, UP, finalRotation);
    deltaRotation.copy(finalRotation).multiply(inverseControllerRotation);
    clampRotationToAngle(
      deltaRotation,
      ROTATION_SPEED_RADIANS_PER_SECOND * deltaTime
    );
    localControllerRotation.premultiply(deltaRotation);
  }

  pinchController(
    pinching = true,
    controllerIndex = this.simulator.controls.simulatorControllerState
      .currentControllerIndex
  ) {
    if (controllerIndex == 0) {
      this.simulator.hands.setLeftHandPinching(pinching);
    } else {
      this.simulator.hands.setRightHandPinching(pinching);
    }
  }

  async play({
    simulatorUser,
    journeyId,
    waitFrame,
  }: {
    simulatorUser: SimulatorUser;
    journeyId: number;
    waitFrame: WaitFrame;
  }) {
    let pinchedControllerIndex: number | undefined;

    try {
      while (
        simulatorUser.isOnJourneyId(journeyId) &&
        pinchedControllerIndex === undefined
      ) {
        const deltaTime = this.timer.getDelta();
        if (
          !this.controllerIsPointingAtButton(
            this.simulator.controls,
            this.camera
          )
        ) {
          this.rotateControllerTowardsButton(
            this.simulator.controls,
            this.camera,
            deltaTime
          );
        } else {
          pinchedControllerIndex =
            this.simulator.controls.simulatorControllerState
              .currentControllerIndex;
          this.pinchController(true, pinchedControllerIndex);
        }
        await waitFrame.waitFrame();
      }
    } finally {
      if (pinchedControllerIndex !== undefined) {
        this.pinchController(false, pinchedControllerIndex);
      }
    }
  }
}
