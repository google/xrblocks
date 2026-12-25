/**
 * GNMBodyFace.js: reads webcam landmarks as an expression, a head turn and a
 * glance of the body. Dependency-free, like the solver of the GNM head demo
 * whose fitting helpers it uses.
 *
 * Everything is measured as a change from the person's own relaxed face. That
 * cancels the shape of the face, the tilt of the camera and the bias of the
 * landmarker together, so no identity has to be fitted first.
 */

import {
  applySimilarity,
  choleskySolve,
  fitSimilarity,
  landmarksToModelAxes,
} from '../gnm/FaceFit.js';
import {FEATURE_POINTS, SKULL_POINTS} from './GNMBodyFacePoints.js';
import {CLOSED_EYE} from './GNMBodyMotions.js';
import {clamp, headAngles} from './GNMBodyPoser.js';

const POINTS = [...FEATURE_POINTS, ...SKULL_POINTS];
const LANDMARKS = POINTS.filter((_, i) => i % 2 === 0);
const VERTICES = POINTS.filter((_, i) => i % 2 === 1);
const COUNT = LANDMARKS.length;
const SKULL_START = FEATURE_POINTS.length / 2;
/** The landmarks of lips, eyelids and brows. */
export const FACE_LANDMARKS = LANDMARKS.slice(0, SKULL_START);

/**
 * The expression components that landmarks can show. Left out are one subtle
 * component of each eye and of the lower face, the tongue and the pupils.
 */
const COMPONENTS = [0, 1, 3, 4, 5, 7, 8, 9, 10, 11];
/** Brows and lids move farther than the landmarker says. */
const EYE_GAIN = 1.3;
const COEFFICIENT_LIMIT = 3;
/** Keeps barely visible components from chasing noise, in square metres. */
const DAMPING = 3e-6;
const SKULL_WEIGHT = 0.3;

/** Frames that are averaged into the relaxed face. */
const REST_FRAMES = 20;
/** Scores above this mean that the face is not relaxed... */
const CALM_LIMIT = 0.4;
const CALM_SCORES = [
  'jawOpen',
  'mouthPucker',
  'mouthSmileLeft',
  'mouthSmileRight',
  'browInnerUp',
  'eyeBlinkLeft',
  'eyeBlinkRight',
];
/** ...but after this many frames it is taken as it is. */
const PATIENCE = 90;

/** Blink score of a closed eye. */
const CLOSED_SCORE = 0.6;
/** Degrees of eye rotation per unit of the gaze scores. */
const SIDEWAYS_DEGREES = 36;
const DOWN_DEGREES = 60;
/** Largest yaw, pitch and roll of the head in degrees. */
const HEAD_LIMITS = [40, 28, 28];

export class GNMBodyFace {
  constructor(model) {
    this._template = Float64Array.from(
      VERTICES.flatMap((v) => [
        ...model.templateVertices.subarray(v * 3, v * 3 + 3),
      ])
    );
    this._solver = createSolver(model, this._template);
    this.reset();
  }

  /** Whether the relaxed face is known. */
  get isReady() {
    return this._rest !== null;
  }

  /** Forgets the person; the next frames measure a relaxed face again. */
  reset() {
    this._rest = null;
    this._samples = [];
    this._frameCount = 0;
    this._eyes = [0, 0];
  }

  /**
   * Reads one frame of `FaceTracker`. Returns null while the relaxed face is
   * being measured, and then
   *
   * - `expression`: the 16 expression coefficients,
   * - `head`: yaw, pitch and roll in degrees, for the poser's head channels,
   * - `eyes`: yaw and pitch of the eyes in the head, in degrees.
   */
  read({landmarks, blendshapes, aspect}) {
    const observed = landmarksToModelAxes(
      landmarks,
      LANDMARKS,
      aspect,
      new Float64Array(COUNT * 3)
    );
    const scores = readScores(blendshapes);
    if (!this._rest) {
      this._measure(observed, scores, blendshapes);
      return null;
    }
    const {points, rotation} = align(observed, this._rest.points);
    const head = headTurn(rotation, this._rest.rotation);
    const expression = this._solve(points);
    copyNearEye(expression, head[0]);
    const closing = this._closeEyes(expression, scores);
    // Closed lids hide the eyes, so the last glance stays.
    if (closing < 0.3) {
      this._eyes = [
        (scores[2] - this._rest.scores[2]) * SIDEWAYS_DEGREES,
        (scores[3] - this._rest.scores[3]) * DOWN_DEGREES,
      ];
    }
    return {expression, head, eyes: this._eyes};
  }

  /** Collects relaxed frames until there are enough for an average. */
  _measure(observed, scores, blendshapes) {
    this._frameCount++;
    const isCalm = CALM_SCORES.every(
      (name) => (blendshapes.get(name) ?? 0) < CALM_LIMIT
    );
    if (isCalm || this._frameCount > PATIENCE) {
      this._samples.push({observed, scores});
    }
    if (this._samples.length < REST_FRAMES) return;
    const clouds = this._samples.map((sample) => sample.observed);
    const points = average(clouds.map((c) => align(c, this._template).points));
    this._rest = {
      points,
      rotation: average(clouds.map((c) => align(c, points).rotation)),
      scores: average(this._samples.map((sample) => sample.scores)),
    };
    this._samples = [];
  }

  _solve(points) {
    const expression = new Float32Array(16);
    COMPONENTS.forEach((component, k) => {
      const weights = this._solver[k];
      let value = 0;
      for (let i = 0; i < COUNT; ++i) {
        for (let axis = 0; axis < 2; axis++) {
          const offset = points[i * 3 + axis] - this._rest.points[i * 3 + axis];
          value += weights[i * 2 + axis] * offset;
        }
      }
      expression[component] = clamp(
        value * (component < 8 ? EYE_GAIN : 1),
        -COEFFICIENT_LIMIT,
        COEFFICIENT_LIMIT
      );
    });
    return expression;
  }

  /**
   * Closes each lid by its blink score, which is far more reliable than the
   * landmarks of the lids. Returns how far the eyes are closed, from 0 to 1.
   */
  _closeEyes(expression, scores) {
    let largest = 0;
    for (let eye = 0; eye < 2; eye++) {
      const score = scores[eye];
      // One closed eye scores lower than two.
      const wink = Math.max(score - scores[1 - eye], 0) * 0.35;
      const rest = Math.min(this._rest.scores[eye], CALM_LIMIT);
      const share = clamp((score + wink - rest) / (CLOSED_SCORE - rest), 0, 1);
      const closing = share * share;
      for (let k = 0; k < 4; k++) {
        const index = eye * 4 + k;
        expression[index] += (CLOSED_EYE[k] - expression[index]) * closing;
      }
      largest = Math.max(largest, closing);
    }
    return largest;
  }
}

/** Blink of the left and right eye, and gaze to the left and down. */
function readScores(blendshapes) {
  const score = (name) => blendshapes.get(name) ?? 0;
  return [
    score('eyeBlinkLeft'),
    score('eyeBlinkRight'),
    (score('eyeLookOutLeft') +
      score('eyeLookInRight') -
      score('eyeLookInLeft') -
      score('eyeLookOutRight')) /
      2,
    (score('eyeLookDownLeft') +
      score('eyeLookDownRight') -
      score('eyeLookUpLeft') -
      score('eyeLookUpRight')) /
      2,
  ];
}

/** Moves a tracked face onto `target` by its skull points. */
function align(observed, target) {
  const transform = fitSimilarity(
    observed.subarray(SKULL_START * 3),
    target.subarray(SKULL_START * 3)
  );
  return {
    points: applySimilarity(
      observed,
      transform,
      new Float64Array(observed.length)
    ),
    rotation: transform.rotation,
  };
}

/** A turned head half hides the far eye, so that eye follows the near one. */
function copyNearEye(expression, yaw) {
  const share = clamp((Math.abs(yaw) - 5) / 20, 0, 1);
  const far = yaw > 0 ? 0 : 4;
  for (let k = far; k < far + 4; k++) {
    expression[k] += (expression[(k + 4) % 8] - expression[k]) * share;
  }
}

/** Yaw, pitch and roll from the relaxed head to the current one. */
function headTurn(current, rest) {
  // Both matrices undo the head's rotation, so this is rest * inverse(current).
  const axis = (column) =>
    [0, 1, 2].map(
      (row) =>
        rest[row * 3] * current[column * 3] +
        rest[row * 3 + 1] * current[column * 3 + 1] +
        rest[row * 3 + 2] * current[column * 3 + 2]
    );
  const {yaw, pitch, roll} = headAngles(axis(2), axis(1));
  return [yaw, pitch, roll].map((angle, k) =>
    clamp(angle, -HEAD_LIMITS[k], HEAD_LIMITS[k])
  );
}

/**
 * Solves the least-squares fit once for all frames. The result has one row per
 * component, which weighs the x and y offsets of all points; the landmarker's
 * depth is too vague to help. Six more unknowns take up what is left of the
 * head's motion, so that it is not mistaken for an expression.
 */
function createSolver(model, points) {
  const size = COMPONENTS.length + 6;
  const rows = COUNT * 2;
  const design = new Float64Array(rows * size);
  const pointOf = new Map(VERTICES.map((vertex, i) => [vertex, i]));
  const {offsets, indices, deltas, scales} = model.expressionBasis;
  COMPONENTS.forEach((component, k) => {
    for (let i = offsets[component]; i < offsets[component + 1]; ++i) {
      const point = pointOf.get(indices[i]);
      if (point === undefined) continue;
      for (let axis = 0; axis < 2; axis++) {
        design[(point * 2 + axis) * size + k] =
          deltas[i * 3 + axis] * scales[component];
      }
    }
  });
  const center = [0, 1, 2].map(
    (axis) => average(VERTICES.map((_, i) => [points[i * 3 + axis]]))[0]
  );
  for (let i = 0; i < COUNT; ++i) {
    const [x, y, z] = center.map((value, axis) => points[i * 3 + axis] - value);
    // Columns: shift in x and y, turn about x, y and z, and scale.
    design.set([0.1, 0, 0, z, -y, x], i * 2 * size + COMPONENTS.length);
    design.set([0, 0.1, -z, 0, x, y], (i * 2 + 1) * size + COMPONENTS.length);
  }

  const weightOf = (row) => (row < SKULL_START * 2 ? 1 : SKULL_WEIGHT);
  const normal = new Float64Array(size * size);
  for (let row = 0; row < rows; row++) {
    for (let a = 0; a < size; ++a) {
      const value = weightOf(row) * design[row * size + a];
      for (let b = 0; b < size; b++) {
        normal[a * size + b] += value * design[row * size + b];
      }
    }
  }
  for (let a = 0; a < size; ++a) {
    normal[a * size + a] += a < COMPONENTS.length ? DAMPING : 1e-9;
  }
  return COMPONENTS.map((_, k) => {
    const unit = new Float64Array(size);
    unit[k] = 1;
    const inverseRow = choleskySolve(normal, unit, size);
    return Float64Array.from({length: rows}, (_, row) => {
      let sum = 0;
      for (let a = 0; a < size; ++a) {
        sum += inverseRow[a] * design[row * size + a];
      }
      return sum * weightOf(row);
    });
  });
}

/** The mean of several arrays of equal length. */
function average(arrays) {
  const mean = new Float64Array(arrays[0].length);
  for (const array of arrays) {
    for (let i = 0; i < mean.length; ++i) {
      mean[i] += array[i] / arrays.length;
    }
  }
  return mean;
}
