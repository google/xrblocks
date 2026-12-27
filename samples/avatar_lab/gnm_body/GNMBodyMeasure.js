/**
 * GNMBodyMeasure.js: measurements of the current body shape, taken directly
 * from the model's vertices and joints. Dependency-free.
 */

import {length, read, subtract} from './GNMBodyPoser.js';

/** Angle between a relaxed arm and the vertical, in degrees. */
const RELAXED_ARM_ANGLE = 8;
/** Room between a relaxed arm and the torso, in metres. */
const ARM_MARGIN = 0.008;
/** Closer to the shoulder than this, an arm naturally rests on the ribs. */
const RIBS_DROP = 0.27;
const FLANK_SAMPLES = 160;

export class GNMBodyMeasure {
  constructor(model, poser) {
    this.model = model;
    this.poser = poser;
    this._landmarks = this._findLandmarks();
    this._flank = this._sampleFlank();
    this._armSkin = this._sampleArmSkin();
  }

  /** Standing height in metres. */
  get height() {
    const {bindVertices} = this.model;
    let floor = Infinity;
    for (const v of this.poser.soleVertices) {
      floor = Math.min(floor, bindVertices[v * 3 + 1]);
    }
    return bindVertices[this._landmarks.crown * 3 + 1] - floor;
  }

  /** Distance between the fingertips in the T-pose, in metres. */
  get armSpan() {
    const {model, poser} = this;
    const {leftTip, rightTip} = this._landmarks;
    const rotations = model.rotations.slice();
    const translation = model.translation.slice();
    poser.reset().turn({armLift: 46});
    model.updatePose();
    const tips = [leftTip, rightTip].map((vertex) => {
      const tip = [0, 0, 0];
      model.skinVertex(vertex, tip);
      return tip;
    });
    model.rotations.set(rotations);
    model.translation.set(translation);
    model.updatePose();
    return length(subtract(...tips));
  }

  /**
   * Volume inside the skin in cubic metres. The skin is a closed surface, so
   * the signed tetrahedra between its triangles and the origin add up to it.
   */
  get volume() {
    const {bindVertices: p, skinTriangles, skinVertices} = this.model;
    let sixfold = 0;
    for (let i = 0; i < skinTriangles.length; i += 3) {
      const a = skinVertices[skinTriangles[i]] * 3;
      const b = skinVertices[skinTriangles[i + 1]] * 3;
      const c = skinVertices[skinTriangles[i + 2]] * 3;
      sixfold +=
        p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
        p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return sixfold / 6;
  }

  /** Extra degrees a hanging arm has to open to stay clear of the torso. */
  get armClearance() {
    const {bindVertices: p, bindJoints} = this.model;
    const {root, mid, end} = this.poser.limbs.leftArm;
    const shoulder = read(bindJoints, root);
    const elbow = read(bindJoints, mid);
    const wrist = read(bindJoints, end);
    const reach =
      length(subtract(elbow, shoulder)) + length(subtract(wrist, elbow));
    const radius = this._armRadius(shoulder, elbow, wrist) + ARM_MARGIN;
    let widest = 0;
    for (const v of this._flank) {
      const drop = shoulder[1] - p[v * 3 + 1];
      if (drop < RIBS_DROP || drop > reach * 1.25) continue;
      widest = Math.max(widest, (p[v * 3] + radius - shoulder[0]) / drop);
    }
    const needed = (Math.atan(widest) * 180) / Math.PI;
    return Math.max(needed - RELAXED_ARM_ANGLE, 0);
  }

  /** Mean distance between the skin of the arm and its bones. */
  _armRadius(shoulder, elbow, wrist) {
    const {bindVertices} = this.model;
    const {upper, lower} = this._armSkin;
    const mean = (vertices, from, to) => {
      const bone = subtract(to, from);
      const squared = bone[0] ** 2 + bone[1] ** 2 + bone[2] ** 2;
      let sum = 0;
      for (const v of vertices) {
        const offset = subtract(read(bindVertices, v), from);
        const along =
          (offset[0] * bone[0] + offset[1] * bone[1] + offset[2] * bone[2]) /
          squared;
        sum += length(
          subtract(
            offset,
            bone.map((x) => x * along)
          )
        );
      }
      return sum / vertices.length;
    };
    return Math.max(mean(upper, shoulder, elbow), mean(lower, elbow, wrist));
  }

  /** The highest vertex, and the outermost one on each side of the A-pose. */
  _findLandmarks() {
    const {templateVertices: p, vertexCount} = this.model;
    let crown = 0;
    let leftTip = 0;
    let rightTip = 0;
    for (let v = 1; v < vertexCount; v++) {
      if (p[v * 3 + 1] > p[crown * 3 + 1]) crown = v;
      if (p[v * 3] > p[leftTip * 3]) leftTip = v;
      if (p[v * 3] < p[rightTip * 3]) rightTip = v;
    }
    return {crown, leftTip, rightTip};
  }

  /** Vertices on the left side of the trunk and thigh, next to the arm. */
  _sampleFlank() {
    const {model} = this;
    const {templateVertices, templateJoints} = model;
    const shoulder = read(templateJoints, this.poser.limbs.leftArm.root);
    return this._sampleSkin(/^(hips|spine_|left_leg)/, (v) => {
      const drop = shoulder[1] - templateVertices[v * 3 + 1];
      const depth = Math.abs(templateVertices[v * 3 + 2] - shoulder[2]);
      return (
        templateVertices[v * 3] > 0.1 &&
        drop > RIBS_DROP &&
        drop < 0.75 &&
        depth < 0.1
      );
    });
  }

  /** Vertices around the middle of the left upper arm and forearm. */
  _sampleArmSkin() {
    const {templateVertices, templateJoints} = this.model;
    const {root, mid, end} = this.poser.limbs.leftArm;
    const around = (pattern, from, to) => {
      const a = read(templateJoints, from);
      const b = read(templateJoints, to);
      return this._sampleSkin(pattern, (v) => {
        const along = (templateVertices[v * 3] - a[0]) / (b[0] - a[0]);
        return along > 0.4 && along < 0.6;
      });
    };
    return {
      upper: around(/^left_arm/, root, mid),
      lower: around(/^left_elbow/, mid, end),
    };
  }

  /** Evenly picks skin vertices that mainly follow a matching joint. */
  _sampleSkin(jointPattern, accept) {
    const {model} = this;
    const {jointNames, rigJoints, skinIndices, skinWeights} = model;
    const found = [];
    for (const v of new Set(model.skinVertices)) {
      let main = 0;
      for (let k = 1; k < 4; k++) {
        if (skinWeights[v * 4 + k] > skinWeights[v * 4 + main]) main = k;
      }
      const joint = jointNames[rigJoints[skinIndices[v * 4 + main]]];
      if (jointPattern.test(joint) && accept(v)) found.push(v);
    }
    const step = Math.max(1, Math.floor(found.length / FLANK_SAMPLES));
    return found.filter((_, i) => i % step === 0);
  }
}
