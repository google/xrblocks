export class SetSimulatorTouchJoystickEvent extends Event {
  static type = 'setSimulatorTouchJoystick';

  constructor(public enabled: boolean) {
    super(SetSimulatorTouchJoystickEvent.type, {
      bubbles: true,
      composed: true,
    });
  }
}
