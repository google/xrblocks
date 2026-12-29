/**
 * GNMBodyTracking.js: reads the viewer's head and hands for `GNMBodyMirror`.
 */

import * as THREE from 'three';
import * as xb from 'xrblocks';

const SIDES = ['left', 'right'];
const FINGERS = [
  'index-finger',
  'middle-finger',
  'ring-finger',
  'pinky-finger',
];
/** Bend of each finger around a controller, in degrees; the thumb is last. */
const HOLDING_CURLS = [150, 190, 200, 200, 40];

const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _origin = new THREE.Vector3();
const _facing = new THREE.Quaternion();

export class GNMBodyTracking {
  /**
   * Returns the person in metres above the real floor, in a frame that is
   * centred on `body` and turned like it.
   */
  readPerson(body) {
    body.getWorldPosition(_origin).setY(0);
    body.getWorldQuaternion(_facing).invert();
    const {camera} = xb.core;
    camera.getWorldPosition(_position);
    camera.getWorldQuaternion(_quaternion);
    return {
      eyes: toFrame(_position),
      forward: toDirection(0, 0, -1),
      up: toDirection(0, 1, 0),
      hands: Object.fromEntries(
        SIDES.map((side, i) => [
          side,
          this._readHand(i) ?? this._readController(side),
        ])
      ),
    };
  }

  /** A tracked hand; its wrist joint points along the fingers with -z. */
  _readHand(index) {
    const hand = xb.user.hands?.hands[index];
    if (!hand?.visible || !hand.joints?.wrist) return null;
    const {joints} = hand;
    joints.wrist.getWorldPosition(_position);
    joints.wrist.getWorldQuaternion(_quaternion);
    return {
      wrist: toFrame(_position),
      fingers: toDirection(0, 0, -1),
      palm: toDirection(0, -1, 0),
      curls: [
        ...FINGERS.map((finger) =>
          bend(joints, [
            `${finger}-metacarpal`,
            `${finger}-phalanx-proximal`,
            `${finger}-phalanx-distal`,
            `${finger}-tip`,
          ])
        ),
        bend(joints, [
          'thumb-metacarpal',
          'thumb-phalanx-proximal',
          'thumb-phalanx-distal',
          'thumb-tip',
        ]),
      ],
    };
  }

  /** A fist around a controller. WebXR defines the axes of its grip space. */
  _readController(side) {
    const {controllerGrips, controllers} = xb.core.input;
    const index = controllers.findIndex(
      ({inputSource}) =>
        inputSource?.handedness === side &&
        inputSource.gripSpace &&
        !inputSource.hand
    );
    const grip = controllerGrips[index];
    if (!grip?.visible) return null;
    grip.getWorldPosition(_position);
    grip.getWorldQuaternion(_quaternion);
    return {
      wrist: toFrame(_position),
      fingers: toDirection(0, -1, 0),
      palm: toDirection(side === 'left' ? 1 : -1, 0, 0),
      curls: HOLDING_CURLS,
    };
  }
}

function toFrame(worldPosition) {
  return worldPosition.sub(_origin).applyQuaternion(_facing).toArray();
}

function toDirection(x, y, z) {
  return new THREE.Vector3(x, y, z)
    .applyQuaternion(_quaternion)
    .applyQuaternion(_facing)
    .toArray();
}

/** Angle between the first and the last of three finger segments. */
function bend(joints, names) {
  const [a, b, c, d] = names.map((name) =>
    joints[name].getWorldPosition(new THREE.Vector3())
  );
  return THREE.MathUtils.radToDeg(b.sub(a).angleTo(d.sub(c)));
}
