/**
 * GNMBodyMirror.js: lets a tracked person drive the body like a reflection.
 *
 * Only the head and hands are tracked, so everything else is inferred: the feet
 * stay planted, the hips go where the eyes need them to be, and IK places the
 * elbows and knees. Dependency-free.
 */

import {clamp, headAngles, normalize, read, subtract} from './GNMBodyPoser.js';
import {relax} from './GNMBodyMotions.js';

/** How far the body may lean from its footing before the footing follows. */
const LEAN_LIMIT = 0.2;
/** Deepest crouch, as a share of the eye height. */
const CROUCH_LIMIT = 0.42;
/** Farthest turn of the head in degrees that planted feet allow. */
const TURN_LIMIT = 80;
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];

export class GNMBodyMirror {
  constructor(poser) {
    this.poser = poser;
    this.model = poser.model;
    this.reset();
  }

  /** Forgets the person, so that the next frame measures them again. */
  reset() {
    this._eyeHeight = 0;
    this._footing = null;
    this._head = null;
    this._hands = {left: {presence: 0}, right: {presence: 0}};
  }

  /**
   * Poses the body from one tracked frame. All points and directions are in the
   * body's space, where the person stands on +z and looks towards -z.
   *
   * @param person - `eyes` is a point, `forward` and `up` are head directions.
   *     `hands.left` and `hands.right` are null while untracked; otherwise they
   *     hold a `wrist` point, `fingers` and `palm` directions, and `curls`, the
   *     bend in degrees of the index, middle, ring and little finger and thumb.
   * @param delta - Seconds since the last frame.
   */
  pose(person, delta) {
    const {poser, model} = this;
    const {eyes, scale} = this._followHead(person, delta);
    const {
      yaw: turn,
      pitch,
      roll,
    } = headAngles(this._head.forward, this._head.up);
    const yaw = limitTurn(turn);
    const crouch = clamp((this._restEyes()[1] - eyes[1]) / 0.6, 0, 1);

    relax(poser.reset()).turn({
      hipsYaw: 0.12 * yaw,
      hipsPitch: 30 * crouch,
      spineYaw: 0.33 * yaw,
      spinePitch: 22 * crouch + 35 * eyes[2],
      spineRoll: -45 * eyes[0],
      headYaw: 0.55 * yaw,
      headPitch: pitch - 52 * crouch - 35 * eyes[2],
      headRoll: roll + 45 * eyes[0],
    });
    // Two passes put the eyes on target, because bending the legs moves them.
    for (let pass = 0; pass < 2; pass++) {
      model.updatePose();
      poser.shift(...subtract(eyes, poser.eyePosition()));
    }
    poser.plantFeet();
    model.updatePose();

    this._followHand('right', person.hands.left, person.eyes, scale, delta);
    this._followHand('left', person.hands.right, person.eyes, scale, delta);
    model.updatePose();
  }

  /** Smoothed head pose, mirrored and scaled to this body's height. */
  _followHead({eyes, forward, up}, delta) {
    // Standing up straight after calibration corrects a height that was too low.
    this._eyeHeight = Math.max(this._eyeHeight, eyes[1]);
    this._footing ??= [eyes[0], eyes[2]];
    const rest = this._restEyes();
    const scale = rest[1] / this._eyeHeight;

    const lean = [
      (eyes[0] - this._footing[0]) * scale,
      -(eyes[2] - this._footing[1]) * scale,
    ];
    const distance = Math.hypot(...lean);
    if (distance > LEAN_LIMIT) {
      const excess = (1 - LEAN_LIMIT / distance) / scale;
      this._footing[0] += lean[0] * excess;
      this._footing[1] -= lean[1] * excess;
      lean[0] *= LEAN_LIMIT / distance;
      lean[1] *= LEAN_LIMIT / distance;
    }
    const lowest = rest[1] * (1 - CROUCH_LIMIT);
    const target = {
      eyes: [
        lean[0],
        clamp(eyes[1] * scale, lowest, rest[1] - 0.004),
        rest[2] + lean[1],
      ],
      forward: mirror(forward),
      up: mirror(up),
    };
    this._head = blendTracking(this._head, target, delta);
    return {eyes: this._head.eyes, scale};
  }

  /** Where the eyes are when the body stands upright. */
  _restEyes() {
    const {bindJoints, jointIndex} = this.model;
    const left = read(bindJoints, jointIndex.get('left_eye'));
    const right = read(bindJoints, jointIndex.get('right_eye'));
    return left.map((value, k) => (value + right[k]) / 2);
  }

  /** Moves one arm. A mirror swaps sides, so `side` is the body's own side. */
  _followHand(side, hand, eyes, scale, delta) {
    const {poser, model} = this;
    const state = this._hands[side];
    const step = delta / 0.25;
    state.presence = clamp(state.presence + (hand ? step : -step), 0, 1);
    if (hand) {
      const fromEyes = subtract(hand.wrist, eyes).map((k) => k * scale);
      state.pose = blendTracking(
        state.pose,
        {
          wrist: mirror(fromEyes),
          fingers: mirror(hand.fingers),
          palm: mirror(hand.palm),
          curls: hand.curls,
        },
        delta
      );
    }
    if (state.presence === 0) {
      state.pose = null;
      return;
    }

    const relaxed = model.rotations.slice();
    const {wrist, fingers, palm, curls} = state.pose;
    const target = poser.eyePosition().map((value, k) => value + wrist[k]);
    poser.solveLimb(poser.limbs[`${side}Arm`], target, {
      rotation: poser.aimHand(side, normalize(fingers), normalize(palm)),
    });
    const bend = {[`${side}Grip`]: -18, [`${side}Thumb`]: curls[4] / 2 - 10};
    FINGERS.forEach((finger, i) => (bend[`${side}Curl${finger}`] = curls[i]));
    poser.turn(bend).mix(relaxed, 1 - state.presence);
  }
}

/** A mirror facing the person flips the axis that runs from them to it. */
function mirror([x, y, z]) {
  return [x, y, -z];
}

/**
 * Turns back to the front while the person looks behind them. A plain limit
 * would make the head jump from one side to the other at 180 degrees.
 */
function limitTurn(yaw) {
  const angle = Math.abs(yaw);
  const returning = ((180 - angle) * TURN_LIMIT) / (180 - TURN_LIMIT);
  return Math.sign(yaw) * Math.min(angle, returning);
}

/** Low-pass filter over every array in a tracked pose. */
export function blendTracking(previous, next, delta) {
  if (!previous) return next;
  const rate = 1 - Math.exp(-delta * 22);
  const result = {};
  for (const key in next) {
    result[key] = next[key].map(
      (value, k) => previous[key][k] + (value - previous[key][k]) * rate
    );
  }
  return result;
}
