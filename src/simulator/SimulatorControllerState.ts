import * as THREE from 'three';

export class SimulatorControllerState {
  localControllerPositions = [
    new THREE.Vector3(-0.3, -0.1, -0.3),
    new THREE.Vector3(0.3, -0.1, -0.3),
  ];
  localControllerOrientations = [
    new THREE.Quaternion(),
    new THREE.Quaternion(),
  ];

  currentControllerIndex = 0;

  /**
   * On-screen touch joystick deflection, -1 to 1 on each axis. Positive y is
   * pulled back, matching a gamepad's left stick.
   */
  touchJoystick = new THREE.Vector2();
}
