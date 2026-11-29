import * as THREE from 'three';
import {
  Core,
  getObjectTargetPoint,
  type Simulator,
  type SimulatorHandPose,
  type SimulatorHandPoseRotations,
  User,
  World,
} from 'xrblocks';

import {
  DEFAULT_EMBODIED_CONTROL_OPTIONS,
  type XRCompoundControl,
  type EmbodiedControlExecutorOptions,
  type EmbodiedControlOptions,
  type EmbodiedControlStep,
  type HandControl,
  type LocomotionControl,
} from './EmbodiedControlTypes';
import {
  EmbodiedControlAbortedError,
  runTimedMotion,
  type TimedMotionTick,
} from './EmbodiedControlTiming';

export type EmbodiedControlExecutorDependencies = {
  core: Core;
  simulator: Simulator;
  camera: THREE.Camera;
};

const vector = new THREE.Vector3();
const targetCameraPosition = new THREE.Vector3();
const euler = new THREE.Euler();
const quaternion = new THREE.Quaternion();

function requirePositiveFinite(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number greater than zero.`);
  }
  return value;
}

function mergeOptions(
  options: EmbodiedControlOptions
): EmbodiedControlExecutorOptions {
  const tickMs = options.tickMs ?? DEFAULT_EMBODIED_CONTROL_OPTIONS.tickMs;
  return {
    tickMs: requirePositiveFinite(tickMs, 'tickMs'),
    applyHandRotationConstraints:
      options.applyHandRotationConstraints ??
      DEFAULT_EMBODIED_CONTROL_OPTIONS.applyHandRotationConstraints,
    realTime: options.realTime ?? DEFAULT_EMBODIED_CONTROL_OPTIONS.realTime,
  };
}

export class EmbodiedControlBusyError extends Error {
  constructor() {
    super('EmbodiedControl already has an active step.');
    this.name = 'EmbodiedControlBusyError';
  }
}

export class EmbodiedControlDisposedError extends Error {
  constructor() {
    super('EmbodiedControl has been disposed.');
    this.name = 'EmbodiedControlDisposedError';
  }
}

type ActiveClickState = {
  kind: 'clicking-pressing' | 'clicking-releasing';
  generation: number;
  controller: AbortController;
  handIndex: number;
  selected: boolean;
  originalLerpSpeed: number;
  lerpSpeedRestored: boolean;
};

type ExecutorState =
  | {kind: 'idle'}
  | {kind: 'running'; generation: number; controller: AbortController}
  | ActiveClickState
  | {kind: 'disposed'};

export type EmbodiedControlExecutorState = ExecutorState['kind'];

export class EmbodiedControlExecutor {
  private executorState: ExecutorState = {kind: 'idle'};
  private generation = 0;
  private options: EmbodiedControlExecutorOptions;

  constructor(
    private dependencies: EmbodiedControlExecutorDependencies,
    options: EmbodiedControlOptions = {}
  ) {
    this.options = mergeOptions(options);
  }

  configure(options: EmbodiedControlOptions) {
    this.options = mergeOptions({
      ...this.options,
      ...options,
    });
  }

  get state(): EmbodiedControlExecutorState {
    return this.executorState.kind;
  }

  get busy() {
    return (
      this.executorState.kind === 'running' ||
      this.executorState.kind === 'clicking-pressing' ||
      this.executorState.kind === 'clicking-releasing'
    );
  }

  cancel(reason?: string) {
    if (
      this.executorState.kind === 'idle' ||
      this.executorState.kind === 'disposed'
    ) {
      return;
    }
    const active = this.executorState;
    if (
      active.kind === 'clicking-pressing' ||
      active.kind === 'clicking-releasing'
    ) {
      this.cleanupClickState(active);
    }
    active.controller.abort(new EmbodiedControlAbortedError(reason));
  }

  dispose() {
    if (this.executorState.kind === 'disposed') return;
    const previous = this.executorState;
    this.executorState = {kind: 'disposed'};
    if (previous.kind !== 'idle') {
      if (
        previous.kind === 'clicking-pressing' ||
        previous.kind === 'clicking-releasing'
      ) {
        this.cleanupClickState(previous);
      }
      previous.controller.abort(
        new EmbodiedControlAbortedError('EmbodiedControl was disposed.')
      );
    }
  }

  private assertIdle() {
    if (this.executorState.kind === 'disposed') {
      throw new EmbodiedControlDisposedError();
    }
    if (this.executorState.kind !== 'idle') {
      throw new EmbodiedControlBusyError();
    }
  }

  private cleanupClickState(clickState: ActiveClickState) {
    if (clickState.selected) {
      clickState.selected = false;
      this.applyHandSelect(clickState.handIndex, false);
    }
    if (!clickState.lerpSpeedRestored) {
      clickState.lerpSpeedRestored = true;
      this.dependencies.simulator.hands.lerpSpeed =
        clickState.originalLerpSpeed;
    }
  }

  private async runTimedMotion(
    requestedDurationMs: number,
    applyTick: TimedMotionTick,
    signal?: AbortSignal
  ) {
    return runTimedMotion({
      requestedDurationMs: requirePositiveFinite(
        requestedDurationMs,
        'durationMs'
      ),
      tickMs: this.options.tickMs,
      realTime: this.options.realTime,
      applyTick,
      signal,
    });
  }

  applyControl(control: XRCompoundControl) {
    this.assertIdle();
    this.validateControl(control);
    this.applyControlFraction(
      control,
      1,
      this.dependencies.camera.quaternion.clone()
    );
  }

  async step(step: EmbodiedControlStep): Promise<void> {
    const control = step.control ?? {};
    this.validateControl(control);
    return this.executeAction(async (signal) => {
      await this.runStepInternal(control, step.durationMs, signal);
    });
  }

  private async runStepInternal(
    control: XRCompoundControl,
    requestedDurationMs: number | undefined,
    signal: AbortSignal
  ): Promise<void> {
    const durationMs = requestedDurationMs ?? this.options.tickMs;
    const initialCameraQuaternion = this.dependencies.camera.quaternion.clone();

    await this.runTimedMotion(
      durationMs,
      (_elapsed, currentTick, total) => {
        this.applyControlFraction(
          control,
          currentTick / total,
          initialCameraQuaternion
        );
        this.dependencies.core.stepFrame(currentTick);
      },
      signal
    );
  }

  private applyControlFraction(
    control: XRCompoundControl,
    fraction: number,
    initialCameraQuaternion: THREE.Quaternion
  ) {
    this.applyInstantHandControls(control.leftHand, 0);
    this.applyInstantHandControls(control.rightHand, 1);
    this.applyLocomotion(control.locomotion, fraction, initialCameraQuaternion);
    this.applyHandMotion(control.leftHand, 0, fraction);
    this.applyHandMotion(control.rightHand, 1, fraction);
  }

  private applyLocomotion(
    control: LocomotionControl | undefined,
    fraction: number,
    initialCameraQuaternion: THREE.Quaternion
  ) {
    if (!control) return;
    const {camera} = this.dependencies;

    if (control.move) {
      vector
        .fromArray(control.move)
        .multiplyScalar(fraction)
        .applyQuaternion(initialCameraQuaternion);
      vector.add(camera.position);
      this.dependencies.simulator.moveUser(vector);
    }

    if (control.rotate) {
      euler.set(
        THREE.MathUtils.degToRad(control.rotate[0]) * fraction,
        THREE.MathUtils.degToRad(control.rotate[1]) * fraction,
        THREE.MathUtils.degToRad(control.rotate[2]) * fraction,
        'YXZ'
      );
      quaternion.setFromEuler(euler);
      camera.quaternion.multiply(quaternion);
    }
  }

  private applyHandMotion(
    control: HandControl | undefined,
    handIndex: number,
    fraction: number
  ) {
    if (!control) return;
    const controllerState =
      this.dependencies.simulator.simulatorControllerState;

    if (control.move) {
      vector.fromArray(control.move).multiplyScalar(fraction);
      controllerState.localControllerPositions[handIndex].add(vector);
    }

    if (control.rotate) {
      euler.set(
        THREE.MathUtils.degToRad(control.rotate[0]) * fraction,
        THREE.MathUtils.degToRad(control.rotate[1]) * fraction,
        THREE.MathUtils.degToRad(control.rotate[2]) * fraction,
        'YXZ'
      );
      quaternion.setFromEuler(euler);
      controllerState.localControllerOrientations[handIndex].multiply(
        quaternion
      );
    }
  }

  private applyInstantHandControls(
    control: HandControl | undefined,
    handIndex: number
  ) {
    if (!control) return;
    const {simulator} = this.dependencies;

    if (control.visible !== undefined) {
      const controller =
        handIndex === 0
          ? simulator.hands.leftController
          : simulator.hands.rightController;
      controller.visible = control.visible;
    }

    if (control.selectStart) {
      this.applyHandSelect(handIndex, true);
      return;
    }
    if (control.selectEnd) {
      this.applyHandSelect(handIndex, false);
      return;
    }
    if (control.pose) {
      this.applyHandPose(handIndex, control.pose);
    }
    if (control.rotations) {
      this.applyHandRotations(handIndex, control.rotations);
    }
  }

  private applyHandPose(handIndex: number, pose: SimulatorHandPose) {
    const {hands} = this.dependencies.simulator;
    if (handIndex === 0) {
      hands.setLeftHandLerpPose(pose);
    } else {
      hands.setRightHandLerpPose(pose);
    }
  }

  private applyHandSelect(handIndex: number, selected: boolean) {
    const {hands} = this.dependencies.simulator;
    if (handIndex === 0) {
      hands.setLeftHandPinching(selected);
    } else {
      hands.setRightHandPinching(selected);
    }
  }

  private applyHandRotations(
    handIndex: number,
    rotations: SimulatorHandPoseRotations
  ) {
    const {hands} = this.dependencies.simulator;
    const mergedRotations =
      handIndex === 0
        ? {...hands.leftHandTargetRotations, ...rotations}
        : {...hands.rightHandTargetRotations, ...rotations};
    if (handIndex === 0) {
      hands.setLeftHandRotations(
        mergedRotations,
        this.options.applyHandRotationConstraints
      );
    } else {
      hands.setRightHandRotations(
        mergedRotations,
        this.options.applyHandRotationConstraints
      );
    }
  }

  private validateControl(control: XRCompoundControl) {
    for (const hand of [control.leftHand, control.rightHand]) {
      if (!hand) continue;
      if (hand?.selectStart && hand.selectEnd) {
        throw new Error(
          'A hand control cannot contain both selectStart and selectEnd.'
        );
      }
      if (hand.pose && hand.rotations) {
        throw new Error(
          'A hand control cannot contain both pose and rotations.'
        );
      }
      if (
        (hand.selectStart || hand.selectEnd) &&
        (hand.pose || hand.rotations)
      ) {
        throw new Error(
          'A hand control cannot combine selection with pose or rotations.'
        );
      }
    }
  }

  private async executeAction(
    actionFn: (signal: AbortSignal) => Promise<void>
  ): Promise<void> {
    this.assertIdle();
    const generation = ++this.generation;
    const controller = new AbortController();
    this.executorState = {kind: 'running', generation, controller};
    try {
      await actionFn(controller.signal);
    } finally {
      if (
        this.executorState.kind !== 'disposed' &&
        this.executorState.kind !== 'idle' &&
        this.executorState.generation === generation
      ) {
        this.executorState = {kind: 'idle'};
      }
    }
  }

  private getTargetWorldPosition(
    target: THREE.Object3D | THREE.Vector3 | [number, number, number],
    out: THREE.Vector3,
    from?: THREE.Vector3
  ) {
    if (target instanceof THREE.Vector3) {
      out.copy(target);
    } else if (Array.isArray(target)) {
      out.fromArray(target);
    } else if (target instanceof THREE.Object3D) {
      if (from) getObjectTargetPoint(target, from, out, 'closest');
      else target.getWorldPosition(out);
    }
  }

  async teleportTo(
    target: THREE.Vector3 | [number, number, number] | THREE.Object3D,
    options: {
      distance?: number;
      faceTarget?: boolean;
      snapToGround?: boolean;
    } = {}
  ): Promise<void> {
    return this.executeAction(async () => {
      const {distance = 1.5, faceTarget = true, snapToGround = false} = options;
      const {camera, core} = this.dependencies;
      const user = core.registry.get(User);
      const world = core.registry.get(World);
      const targetWorldPos = new THREE.Vector3();
      this.getTargetWorldPosition(target, targetWorldPos);
      targetCameraPosition.copy(targetWorldPos);

      if (target instanceof THREE.Object3D) {
        const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(
          target.quaternion
        );
        targetCameraPosition.addScaledVector(forward, distance);
      }
      this.dependencies.simulator.moveUser(targetCameraPosition);

      if (
        snapToGround &&
        !this.dependencies.simulator.userMovementConstrained &&
        world?.planes &&
        user
      ) {
        const horizontalPlanes = world.planes.get().filter((p) => {
          const orientation = (p.orientation || '').toLowerCase();
          const label = (p.label || '').toLowerCase();
          return (
            orientation === 'horizontal' ||
            label === 'floor' ||
            label === 'horizontal'
          );
        });
        if (horizontalPlanes.length > 0) {
          const raycaster = new THREE.Raycaster();
          raycaster.set(
            new THREE.Vector3(
              camera.position.x,
              camera.position.y + 10,
              camera.position.z
            ),
            new THREE.Vector3(0, -1, 0)
          );
          const hits = raycaster.intersectObjects(horizontalPlanes);
          if (hits.length > 0) {
            camera.position.y = hits[0].point.y + user.height;
          }
        }
      }

      if (faceTarget && target instanceof THREE.Object3D) {
        camera.lookAt(targetWorldPos);
      }
      core.stepFrame(this.options.tickMs);
    });
  }

  async lookAtTarget(
    target: THREE.Object3D | THREE.Vector3 | [number, number, number],
    options: {velocity?: number} = {}
  ): Promise<void> {
    return this.executeAction(async (signal) => {
      const {velocity} = options;
      const {camera, core} = this.dependencies;
      const targetWorldPos = new THREE.Vector3();
      this.getTargetWorldPosition(target, targetWorldPos);

      if (velocity === undefined) {
        camera.lookAt(targetWorldPos);
        core.stepFrame(this.options.tickMs);
        return;
      }
      requirePositiveFinite(velocity, 'velocity');

      const Q_s = camera.quaternion.clone();
      camera.lookAt(targetWorldPos);
      const Q_t = camera.quaternion.clone();
      camera.quaternion.copy(Q_s);

      const angle = Q_s.angleTo(Q_t);
      if (angle === 0) {
        core.stepFrame(this.options.tickMs);
        return;
      }
      const durationMs = (angle / velocity) * 1000;

      await this.runTimedMotion(
        durationMs,
        (elapsed, currentTick, total) => {
          const u = elapsed / total;
          camera.quaternion.slerpQuaternions(Q_s, Q_t, u);
          core.stepFrame(currentTick);
        },
        signal
      );
    });
  }

  async pointTo(
    handIndex: number,
    target: THREE.Object3D | THREE.Vector3 | [number, number, number],
    options: {velocity?: number} = {}
  ): Promise<void> {
    return this.executeAction(async (signal) => {
      const {velocity} = options;
      const {camera, simulator, core} = this.dependencies;
      const controllerPos =
        simulator.simulatorControllerState.localControllerPositions[handIndex];
      const controllerWorldPos = controllerPos
        .clone()
        .applyMatrix4(camera.matrixWorld);
      const targetWorldPos = new THREE.Vector3();
      this.getTargetWorldPosition(target, targetWorldPos, controllerWorldPos);
      const targetCamSpace = targetWorldPos
        .clone()
        .applyMatrix4(camera.matrixWorldInverse);
      const up = new THREE.Vector3(0, 1, 0);
      const matrix = new THREE.Matrix4().lookAt(
        controllerPos,
        targetCamSpace,
        up
      );
      const targetQuat = new THREE.Quaternion().setFromRotationMatrix(matrix);

      if (velocity === undefined) {
        simulator.simulatorControllerState.localControllerOrientations[
          handIndex
        ].copy(targetQuat);
        core.stepFrame(this.options.tickMs);
        return;
      }
      requirePositiveFinite(velocity, 'velocity');

      const startQuat =
        simulator.simulatorControllerState.localControllerOrientations[
          handIndex
        ].clone();

      const angle = startQuat.angleTo(targetQuat);
      if (angle === 0) {
        core.stepFrame(this.options.tickMs);
        return;
      }
      const durationMs = (angle / velocity) * 1000;

      await this.runTimedMotion(
        durationMs,
        (elapsed, currentTick, total) => {
          const u = elapsed / total;
          simulator.simulatorControllerState.localControllerOrientations[
            handIndex
          ].slerpQuaternions(startQuat, targetQuat, u);
          core.stepFrame(currentTick);
        },
        signal
      );
    });
  }

  async reachTo(
    handIndex: number,
    target: THREE.Vector3 | [number, number, number] | THREE.Object3D,
    options: {
      velocity?: number;
      anchor?: 'index-tip' | 'palm-center';
    } = {}
  ): Promise<void> {
    return this.executeAction(async (signal) => {
      const {velocity, anchor = 'index-tip'} = options;
      const {camera, simulator, core} = this.dependencies;
      const targetWorldPos = new THREE.Vector3();
      const controller =
        handIndex === 0
          ? simulator.hands.leftController
          : simulator.hands.rightController;
      const controllerPosition = controller.getWorldPosition(
        new THREE.Vector3()
      );
      const anchorPosition = getHandAnchorPosition(
        handIndex,
        anchor,
        core.input.hands
      );
      const targetSource = anchorPosition ?? controllerPosition;
      this.getTargetWorldPosition(target, targetWorldPos, targetSource);
      if (anchorPosition) {
        targetWorldPos.sub(anchorPosition.sub(controllerPosition));
      }

      const targetCamSpace = targetWorldPos
        .clone()
        .applyMatrix4(camera.matrixWorldInverse);

      if (velocity === undefined) {
        simulator.simulatorControllerState.localControllerPositions[
          handIndex
        ].copy(targetCamSpace);
        core.stepFrame(this.options.tickMs);
        return;
      }
      requirePositiveFinite(velocity, 'velocity');

      const startPos =
        simulator.simulatorControllerState.localControllerPositions[
          handIndex
        ].clone();

      const distance = startPos.distanceTo(targetCamSpace);
      if (distance === 0) {
        core.stepFrame(this.options.tickMs);
        return;
      }
      const durationMs = (distance / velocity) * 1000;

      await this.runTimedMotion(
        durationMs,
        (elapsed, currentTick, total) => {
          const u = elapsed / total;
          simulator.simulatorControllerState.localControllerPositions[
            handIndex
          ].lerpVectors(startPos, targetCamSpace, u);
          core.stepFrame(currentTick);
        },
        signal
      );
    });
  }

  async click(
    handIndex = 1,
    options: {durationMs?: number} = {}
  ): Promise<void> {
    const {durationMs = 200} = options;
    requirePositiveFinite(durationMs, 'durationMs');
    this.assertIdle();

    const {simulator} = this.dependencies;
    const generation = ++this.generation;
    const controller = new AbortController();
    // Change the lerp speed only after acquiring the exclusive action lock so
    // concurrent or rejected calls can never corrupt the saved speed.
    const clickState: ActiveClickState = {
      kind: 'clicking-pressing',
      generation,
      controller,
      handIndex,
      selected: false,
      originalLerpSpeed: simulator.hands.lerpSpeed,
      lerpSpeedRestored: false,
    };
    this.executorState = clickState;
    simulator.hands.lerpSpeed = 0.3;

    try {
      const pressControl: XRCompoundControl =
        handIndex === 0
          ? {leftHand: {selectStart: true}}
          : {rightHand: {selectStart: true}};
      clickState.selected = true;
      await this.runStepInternal(pressControl, durationMs, controller.signal);

      clickState.kind = 'clicking-releasing';
      const releaseControl: XRCompoundControl =
        handIndex === 0
          ? {leftHand: {selectEnd: true}}
          : {rightHand: {selectEnd: true}};
      await this.runStepInternal(releaseControl, durationMs, controller.signal);
      clickState.selected = false;
    } finally {
      this.cleanupClickState(clickState);
      if (
        this.executorState.kind !== 'disposed' &&
        this.executorState.kind !== 'idle' &&
        this.executorState.generation === generation
      ) {
        this.executorState = {kind: 'idle'};
      }
    }
  }
}

function getHandAnchorPosition(
  handIndex: number,
  anchor: 'index-tip' | 'palm-center',
  hands: THREE.XRHandSpace[]
): THREE.Vector3 | undefined {
  const hand = hands[handIndex];
  const joints = hand?.visible ? hand.joints : undefined;
  if (!joints) return undefined;

  if (anchor === 'index-tip') {
    const fingertip = joints['index-finger-tip'];
    return fingertip?.getWorldPosition(new THREE.Vector3());
  }

  const wrist = joints.wrist;
  const indexBase = joints['index-finger-metacarpal'];
  const pinkyBase = joints['pinky-finger-metacarpal'];
  if (!wrist || !indexBase || !pinkyBase) return undefined;

  return wrist
    .getWorldPosition(new THREE.Vector3())
    .add(indexBase.getWorldPosition(new THREE.Vector3()))
    .add(pinkyBase.getWorldPosition(new THREE.Vector3()))
    .multiplyScalar(1 / 3);
}
