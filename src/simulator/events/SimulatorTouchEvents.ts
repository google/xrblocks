export class SetSimulatorTouchJoystickEvent extends Event {
  static type = 'setSimulatorTouchJoystick';

  constructor(public enabled: boolean) {
    super(SetSimulatorTouchJoystickEvent.type, {
      bubbles: true,
      composed: true,
    });
  }
}

export class SetSimulatorTwoFingerWalkEvent extends Event {
  static type = 'setSimulatorTwoFingerWalk';

  constructor(public enabled: boolean) {
    super(SetSimulatorTwoFingerWalkEvent.type, {
      bubbles: true,
      composed: true,
    });
  }
}
