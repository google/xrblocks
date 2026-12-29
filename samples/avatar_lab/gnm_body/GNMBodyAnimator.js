/**
 * GNMBodyAnimator.js: turns motions, a mirrored person, a tracked face,
 * hand-made poses, eye contact, expressions and blinks into one pose per frame.
 * Dependency-free.
 */

import {GNMBodyFollower} from './GNMBodyFollower.js';
import {GNMBodyMeasure} from './GNMBodyMeasure.js';
import {GNMBodyMirror} from './GNMBodyMirror.js';
import {blink, EXPRESSIONS, MOTIONS, smoothstep} from './GNMBodyMotions.js';
import {
  clamp,
  GNMBodyPoser,
  HEAD_YAW_SHARE,
  read,
  subtract,
} from './GNMBodyPoser.js';

const CROSSFADE_SECONDS = 0.55;
const IDENTITY_BLEND_SECONDS = 0.7;
const BLINK_SECONDS = 0.24;
/** How quickly the body follows its footing; lower values are softer. */
const CUSHION_RATE = 24;

/** Beyond this bearing the body stops trying to look at the viewer. */
const GAZE_LIMIT_DEGREES = 105;

/** How quickly the body follows a tracked face; lower values are softer. */
const FACE_RATE = 28;
/** A tracked face takes over, and lets go again, within this time. */
const FACE_FADE_SECONDS = 0.4;
/** Smaller yaws and pitches of a glance are likely to be measuring errors. */
const GLANCE_THRESHOLDS = [6, 12];

/** What each drag handle moves, and where it sits relative to its joint. */
export const GRIPS = {
  chest: {joint: 'spine_3', offset: [0, 0.06, 0.15]},
  hips: {joint: 'hips', offset: [0, 0, 0.16]},
  leftHand: {joint: 'left_hand', limb: 'leftArm', offset: [0, 0, 0]},
  rightHand: {joint: 'right_hand', limb: 'rightArm', offset: [0, 0, 0]},
  leftFoot: {joint: 'left_foot', limb: 'leftLeg', offset: [0, 0, 0]},
  rightFoot: {joint: 'right_foot', limb: 'rightLeg', offset: [0, 0, 0]},
};

export class GNMBodyAnimator {
  constructor(model) {
    this.model = model;
    this.poser = new GNMBodyPoser(model);
    this.measure = new GNMBodyMeasure(model, this.poser);
    this.mirror = new GNMBodyMirror(this.poser);
    this.follower = new GNMBodyFollower(this.poser);
    this.motion = 'idle';
    this.expression = 'neutral';
    this.eyeContact = true;

    this._clock = 0;
    this._motionStart = 0;
    this._isMirroring = false;
    this._fade = null;
    this._identityBlend = null;
    this._isShapeDirty = true;
    this._face = Float32Array.from(EXPRESSIONS.neutral.coefficients);
    this._blinkAt = 1.6;
    this._tracked = {
      presence: 0,
      expression: new Float32Array(16),
      head: [0, 0, 0],
      eyes: [0, 0],
    };
    this._headTurn = [0, 0, 0];
    this._gaze = null;
    this._gazeAmount = 0;
    this._heldPose = null;
    this._drag = null;
    this._isReleased = false;
    this._hover = 0;
    this._lift = 0;
  }

  /** Crossfades to a motion or still pose from `MOTIONS`. */
  play(name) {
    if (!MOTIONS[name]) throw new Error(`Unknown motion "${name}".`);
    this._leaveMode();
    this.motion = name;
    this._motionStart = this._clock;
  }

  /** Copies the person passed to `update` like a mirror, until `play`. */
  startMirroring() {
    this._leaveMode();
    this.mirror.reset();
    this._isMirroring = true;
  }

  /**
   * Freezes the body for the drag handles, until `play`. It stays as it is, or
   * moves smoothly to a `pose` from `capture`.
   */
  holdPose(pose) {
    this._leaveMode();
    this._heldPose = pose ?? this._capturePose();
    if (!pose) this._fade = null;
  }

  /** The chosen shape, expression, motion and, if there is one, held pose. */
  capture() {
    return {
      identity: this._identityBlend?.target ?? this.model.identity,
      expression: this.expression,
      motion: this.motion,
      pose: this._heldPose,
    };
  }

  /** Moves smoothly to a new set of identity coefficients. */
  blendIdentity(target) {
    this._identityBlend = {
      target,
      step: this.model.createIdentityBlend(target),
      elapsed: 0,
    };
  }

  /** Changes one identity coefficient at once, for example from a slider. */
  setIdentityCoefficient(index, value) {
    this._identityBlend?.step(1);
    this._identityBlend = null;
    this.model.setIdentityCoefficient(index, value);
    this._isShapeDirty = true;
  }

  /**
   * Advances one frame and returns which vertices changed: 'body', 'face' or
   * 'none'. `viewer` is the point to look at in body space. `person` is the
   * tracked person to mirror; see `GNMBodyMirror.pose`. `webcam` is what a
   * `GNMBodyWebcam` sees: its `face` replaces the expression and the blinks, and
   * its `person` leads the parts of the body that are in the picture.
   */
  update(delta, viewer, {person, webcam} = {}) {
    this._clock += delta;
    this._followFace(delta, webcam?.face);
    const isShapeNew = this._updateIdentity(delta);
    const isFaceNew = this._updateFace(delta);
    if (isShapeNew) {
      this.model.updateBind();
      this.poser.armClearance = this.measure.armClearance;
    } else if (isFaceNew) {
      this.model.updateExpression();
    }
    this._updatePose(delta, person, webcam?.person);
    this._updateGaze(delta, viewer);
    this.model.updatePose();
    return isShapeNew ? 'body' : isFaceNew ? 'face' : 'none';
  }

  // ------------------------------------------------------------- drag handles

  /** Body-space position of a drag handle. */
  gripPosition(name) {
    const {joint, offset} = GRIPS[name];
    const {jointIndex, jointPositions, jointRotations: r} = this.model;
    const index = jointIndex.get(joint);
    return read(jointPositions, index).map((value, k) => {
      const row = index * 9 + k * 3;
      return (
        value +
        r[row] * offset[0] +
        r[row + 1] * offset[1] +
        r[row + 2] * offset[2]
      );
    });
  }

  /** Starts moving one part of the held pose. */
  beginDrag(name) {
    if (this._heldPose) this._drag = {name, target: null, isOver: false};
  }

  /**
   * Sets the body-space point that the dragged part should reach. The body
   * follows in the next `update`. Pointers move between an update and the
   * drawing of its frame, so changing the pose here would show it half done.
   */
  dragTo(position) {
    if (this._drag) this._drag.target = position;
  }

  endDrag() {
    if (this._drag) this._drag.isOver = true;
  }

  // -------------------------------------------------------------------- modes

  /** Remembers the current pose, so that the next mode can fade from it. */
  _leaveMode() {
    // Every frame adds this turn again, so it must not stay in the pose.
    this.poser.turnHeadBy(this._headTurn.map((angle) => -angle));
    this._headTurn = [0, 0, 0];
    this._fade = {...this._capturePose(), elapsed: 0};
    this._isMirroring = false;
    this._heldPose = null;
    this._drag = null;
    this._hover = 0;
    this._lift = 0;
  }

  _capturePose() {
    const {rotations, translation} = this.model;
    return {rotations: rotations.slice(), translation: translation.slice()};
  }

  _applyPose({rotations, translation}) {
    this.model.rotations.set(rotations);
    this.model.translation.set(translation);
  }

  // ------------------------------------------------------------------- layers

  _updateIdentity(delta) {
    const blend = this._identityBlend;
    const isNew = this._isShapeDirty || blend !== null;
    this._isShapeDirty = false;
    if (blend) {
      blend.elapsed += delta;
      const t = blend.elapsed / IDENTITY_BLEND_SECONDS;
      blend.step(smoothstep(0, 1, t));
      if (t >= 1) this._identityBlend = null;
    }
    return isNew;
  }

  /** Eases towards the tracked face, or lets go of it once it is gone. */
  _followFace(delta, face) {
    const tracked = this._tracked;
    // A new face has nothing to ease from yet.
    const rate = tracked.presence === 0 ? 1 : 1 - Math.exp(-delta * FACE_RATE);
    const step = delta / FACE_FADE_SECONDS;
    tracked.presence = clamp(tracked.presence + (face ? step : -step), 0, 1);
    if (!face) return;
    for (const part of ['expression', 'head', 'eyes']) {
      face[part].forEach((value, k) => {
        tracked[part][k] += (value - tracked[part][k]) * rate;
      });
    }
  }

  _updateFace(delta) {
    const goal = EXPRESSIONS[this.expression].coefficients;
    const {expression} = this.model;
    const rate = 1 - Math.exp(-delta * 11);
    this._face.forEach((value, k) => {
      const gap = goal[k] - value;
      this._face[k] = Math.abs(gap) < 1e-3 ? goal[k] : value + gap * rate;
    });
    const next = this._face.slice();
    blink(next, this._blinkAmount());
    const share = smoothstep(0, 1, this._tracked.presence);
    this._tracked.expression.forEach((value, k) => {
      next[k] += (value - next[k]) * share;
    });
    if (next.every((value, k) => value === expression[k])) return false;
    expression.set(next);
    return true;
  }

  /** Lids close quickly and open more slowly. */
  _blinkAmount() {
    const t = (this._clock - this._blinkAt) / BLINK_SECONDS;
    if (t >= 1) this._blinkAt = this._clock + 2 + Math.random() * 3.5;
    if (t <= 0 || t >= 1) return 0;
    return smoothstep(0, 0.35, t) - smoothstep(0.45, 1, t);
  }

  _updatePose(delta, person, webcamPerson) {
    const {model, poser} = this;
    if (this._heldPose) {
      if (this._drag) this._followDrag();
      this._applyPose(this._heldPose);
      this._crossfade(delta);
      model.updatePose();
      if (!this._drag) this._settle(delta);
      return;
    }
    const isMirroring = this._isMirroring && Boolean(person);
    if (isMirroring) {
      this.mirror.pose(person, delta);
    } else {
      poser.reset();
      MOTIONS[this.motion].pose(poser, this._clock - this._motionStart);
    }
    // A headset knows better where its own head and hands are.
    this.follower.follow(isMirroring ? null : webcamPerson, delta);
    this._crossfade(delta);
    // The weight moves from foot to foot at once, but a body absorbs that.
    const lift = poser.standOnFloor();
    this._lift += (lift - this._lift) * (1 - Math.exp(-delta * CUSHION_RATE));
    model.translation[1] += lift - this._lift;
    model.updatePose();
  }

  /** Mixes what is left of the pose before the last change into this one. */
  _crossfade(delta) {
    const {_fade: fade, model, poser} = this;
    if (!fade) return;
    fade.elapsed += delta;
    const left = 1 - smoothstep(0, CROSSFADE_SECONDS, fade.elapsed);
    poser.mix(fade.rotations, left);
    fade.translation.forEach((value, k) => {
      model.translation[k] += (value - model.translation[k]) * left;
    });
    if (left <= 0) this._fade = null;
  }

  /** Brings the dragged part as close to its target as it can reach. */
  _followDrag() {
    const {_drag: drag, model, poser} = this;
    const {name, target} = drag;
    if (target) {
      drag.origin ??= this._takeHold(name);
      const {pose, position, feet} = drag.origin;
      const move = subtract(target, position);
      this._applyPose(pose);
      if (name === 'hips') {
        // The feet stay where they are, so the knees take up the difference.
        poser.shift(
          clamp(move[0], -0.35, 0.35),
          clamp(move[1], -0.6, 0.12),
          clamp(move[2], -0.35, 0.35)
        );
        model.updatePose();
        for (const {limb, position: ankle, rotation} of feet) {
          poser.solveLimb(limb, ankle, {rotation});
        }
      } else if (name === 'chest') {
        // Treats the spine as a lever that is half a metre long.
        poser.turn({
          spinePitch: clamp(move[2] * 115, -30, 55),
          spineRoll: clamp(-move[0] * 115, -40, 40),
        });
      } else {
        model.updatePose();
        const limb = poser.limbs[GRIPS[name].limb];
        const foot = feet.find((entry) => entry.limb === limb);
        poser.solveLimb(limb, target, foot && {rotation: foot.rotation});
      }
      this._heldPose = this._capturePose();
    }
    if (!drag.isOver) return;
    this._drag = null;
    this._isReleased = true;
  }

  /** The held pose at the start of a drag, and where its parts are. */
  _takeHold(name) {
    const {model, poser} = this;
    this._applyPose(this._heldPose);
    model.updatePose();
    return {
      pose: this._heldPose,
      position: this.gripPosition(name),
      feet: [poser.limbs.leftLeg, poser.limbs.rightLeg].map((limb) => ({
        limb,
        position: read(model.jointPositions, limb.end),
        rotation: model.jointRotations.slice(limb.end * 9, limb.end * 9 + 9),
      })),
    };
  }

  /** Lowers a body whose feet were both lifted back onto the floor. */
  _settle(delta) {
    const lifted = this.poser.standOnFloor();
    if (this._isReleased) this._hover = lifted;
    this._isReleased = false;
    this._hover *= Math.exp(-delta * 9);
    if (Math.abs(this._hover) < 1e-4) return;
    this.model.translation[1] += this._hover;
    this.model.updatePose();
  }

  _updateGaze(delta, viewer) {
    this._gaze ??= [...viewer];
    const follow = 1 - Math.exp(-delta * 10);
    viewer.forEach((value, k) => {
      this._gaze[k] += (value - this._gaze[k]) * follow;
    });
    const isInView =
      Math.abs(this.poser.bearingTo(viewer)) < GAZE_LIMIT_DEGREES;
    const step = delta * 2.5;
    const change = this.eyeContact && isInView ? step : -step;
    this._gazeAmount = clamp(this._gazeAmount + change, 0, 1);
    const amount = smoothstep(0, 1, this._gazeAmount);
    const {presence, head, eyes} = this._tracked;
    const share = smoothstep(0, 1, presence);
    // The webcam sees the turn of the head itself, whatever the torso does.
    const [torsoYaw, torsoRoll] = this.follower.turn;
    const carried = [torsoYaw * (1 - HEAD_YAW_SHARE * amount), 0, torsoRoll];
    // A reflection copies the head, so only its eyes are free to look back.
    if (!this._isMirroring) {
      this.poser.turnHead(this._gaze, amount);
      const turn = head.map((angle, k) => angle * share - carried[k]);
      this._headTurn = this.poser.turnHeadBy(turn);
    }
    const glance = GLANCE_THRESHOLDS.map((threshold, k) => {
      const away = head[k] + eyes[k];
      const size = Math.max(Math.abs(away) - threshold, 0);
      // Without eye contact, nothing else turns the eyes against the head.
      const turned = this._headTurn[k] + carried[k];
      return share * Math.sign(away) * size - turned * (1 - amount);
    });
    this.poser.turnEyes(this._gaze, amount, glance);
  }
}
