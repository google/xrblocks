/**
 * GNMBodyFollower.js: puts a person whom the webcam sees on top of the current
 * motion. Whatever is in the picture leads, from a single hand to the whole
 * person, and the rest of the body carries on. Dependency-free.
 */

import {blendTracking} from './GNMBodyMirror.js';
import {relax, smoothstep} from './GNMBodyMotions.js';
import {clamp, length, normalize, read} from './GNMBodyPoser.js';

/** A part takes over, and lets go again, within this time. */
const FADE_SECONDS = 0.35;
const SIDES = ['left', 'right'];
const FINGERS = ['Index', 'Middle', 'Ring', 'Pinky'];
const FLAT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Largest yaw and roll of the torso in degrees. */
const TURN_LIMITS = [50, 35];
/** The hips take this share of the yaw when the legs can follow. */
const HIPS_SHARE = 0.4;
/** Knees bend forwards. A picture hardly shows it, only their way sideways. */
const KNEE_FORWARD = 0.7;
/** Feet are flat up to the first height in metres and hang from the second. */
const FOOT_HEIGHTS = [0.03, 0.16];
/** Farthest that a hand bends sideways, bends and twists, in degrees. */
const HAND_LIMITS = [35, 75, 110];
/** Hands turned further than this against the arm are misread, in degrees. */
const TURNED = [130, 180];
const THUMB_BEND = 12;

export class GNMBodyFollower {
  constructor(poser) {
    this.poser = poser;
    this.model = poser.model;
    this._torso = new TrackedPart();
    this._legs = new TrackedPart();
    this._arms = {left: new TrackedPart(), right: new TrackedPart()};
    this._hands = {left: new TrackedPart(), right: new TrackedPart()};
    this._fingerJoints = Object.fromEntries(
      SIDES.map((side) => [
        side,
        this.model.jointNames.flatMap((name, joint) =>
          name.startsWith(`${side}_hand_`) ? [joint] : []
        ),
      ])
    );
    /** Yaw and roll in degrees that the last frame added to the torso. */
    this.turn = [0, 0];
  }

  /**
   * Moves the posed body like the person.
   *
   * @param person - A reading of `GNMBodyPerson`, or null to let go.
   * @param delta - Seconds since the last frame.
   */
  follow(person, delta) {
    this._torso.update(person && {turn: person.turn}, delta);
    this._legs.update(
      person?.legs && {...person.legs, walk: person.walk},
      delta
    );
    for (const side of SIDES) {
      this._arms[side].update(person?.arms[side], delta);
      const hand = this._hands[side];
      hand.update(person?.hands[side], delta);
      if (!hand.pose) continue;
      // Keeps a hand that turns over from passing through no direction at all.
      hand.pose.fingers = normalize(hand.pose.fingers);
      hand.pose.palm = normalize(hand.pose.palm);
    }
    this.turn = [0, 0];
    // No part is seen without the torso, and all of them fade equally fast.
    if (this._torso.share === 0) return;
    this._followTorso();
    this.model.updatePose();
    for (const side of SIDES) this._followArm(side);
    this.model.updatePose();
  }

  /** The stance of the person replaces the motion once their legs are seen. */
  _followTorso() {
    const {model, poser, _torso: torso, _legs: legs} = this;
    const [yaw, roll] = torso.pose.turn.map((angle, k) =>
      clamp(angle, -TURN_LIMITS[k], TURN_LIMITS[k])
    );
    this.turn = [yaw * torso.share, roll * torso.share];
    const inHips = this.turn[0] * HIPS_SHARE * legs.share;
    if (legs.share > 0) {
      const motion = model.rotations.slice();
      const shift = model.translation.slice();
      this._stand(legs.pose, inHips);
      poser.mix(motion, 1 - legs.share);
      shift.forEach((value, k) => {
        model.translation[k] +=
          (value - model.translation[k]) * (1 - legs.share);
      });
    }
    poser.turn({spineYaw: this.turn[0] - inHips, spineRoll: this.turn[1]});
  }

  /** Stands or squats on the legs of the person. */
  _stand(pose, yaw) {
    const {model, poser} = this;
    relax(poser.reset()).turn({hipsYaw: yaw}).shift(pose.walk[0], 0, 0);
    model.updatePose();
    const lowest = Math.min(pose.left[1], pose.right[1]);
    for (const side of SIDES) {
      const limb = poser.limbs[`${side}Leg`];
      const reach = poser.limbLength(limb);
      const target = read(model.jointPositions, limb.root).map(
        (value, k) => value + pose[side][k] * reach
      );
      // Ankles are naturally a little behind the hips.
      const {bindJoints} = model;
      target[2] += bindJoints[limb.end * 3 + 2] - bindJoints[limb.root * 3 + 2];
      const [x, y] = pose[`${side}Knee`];
      poser.solveLimb(limb, target, {pole: [2 * x, 2 * y, KNEE_FORWARD]});
      const height = (pose[side][1] - lowest) * reach;
      this._turnEnd(limb, FLAT, 1 - smoothstep(...FOOT_HEIGHTS, height));
    }
  }

  _followArm(side) {
    const {model, poser} = this;
    const arm = this._arms[side];
    const hand = this._hands[side];
    if (arm.share === 0) return;
    const motion = model.rotations.slice();
    const limb = poser.limbs[`${side}Arm`];
    const reach = poser.limbLength(limb);
    const shoulder = read(model.jointPositions, limb.root);
    const {wrist, elbow} = arm.pose;
    // A broad torso is in the way of an arm that points down.
    const down = smoothstep(0, 0.7, -wrist[1] / (length(wrist) || 1));
    const open = (side === 'left' ? 1 : -1) * poser.armClearance * down;
    const target = swing(wrist, open);
    poser.solveLimb(
      limb,
      shoulder.map((value, k) => value + target[k] * reach),
      // The usual pole decides for an arm that is almost straight.
      {pole: swing(elbow, open).map((value, k) => value + 0.2 * limb.pole[k])}
    );
    if (hand.share > 0) this._followHand(side, limb, hand);
    poser.mix(motion, 1 - arm.share);
  }

  _followHand(side, limb, {pose, share}) {
    const {model, poser} = this;
    const {fingers, palm, curls} = pose;
    this._turnEnd(limb, poser.aimHand(side, fingers, palm), share, HAND_LIMITS);

    const relaxed = model.rotations.slice();
    for (const joint of this._fingerJoints[side]) {
      model.rotations.fill(0, joint * 3, joint * 3 + 3);
    }
    const bend = {[`${side}Thumb`]: THUMB_BEND};
    FINGERS.forEach((finger, i) => (bend[`${side}Curl${finger}`] = curls[i]));
    poser.turn(bend).mix(relaxed, 1 - share);
  }

  /** Turns a hand or foot by a share of the way to a world rotation. */
  _turnEnd({end}, rotation, share, limits = [180, 180, 180]) {
    const {rotations} = this.model;
    const before = read(rotations, end);
    this.model.setJointWorldRotation(end, rotation);
    const degrees = read(rotations, end).map(
      (value) => (value * 180) / Math.PI
    );
    const trust = 1 - smoothstep(...TURNED, length(degrees));
    before.forEach((value, k) => {
      const goal = clamp(degrees[k] * trust, -limits[k], limits[k]);
      const change = (goal * Math.PI) / 180 - value;
      rotations[end * 3 + k] = value + change * share;
    });
  }
}

/** Rotates a direction sideways; positive degrees lead from down to +x. */
function swing([x, y, z], degrees) {
  const cosine = Math.cos((degrees * Math.PI) / 180);
  const sine = Math.sin((degrees * Math.PI) / 180);
  return [x * cosine - y * sine, x * sine + y * cosine, z];
}

/** A smoothed part of the person that fades in and out. */
class TrackedPart {
  constructor() {
    this.pose = null;
    this._presence = 0;
  }

  /** From 0, not seen, to 1. */
  get share() {
    return smoothstep(0, 1, this._presence);
  }

  /** `pose` holds arrays of numbers, or is null while the part is not seen. */
  update(pose, delta) {
    const step = delta / FADE_SECONDS;
    this._presence = clamp(this._presence + (pose ? step : -step), 0, 1);
    if (pose) this.pose = blendTracking(this.pose, pose, delta);
    else if (this._presence === 0) this.pose = null;
  }
}
