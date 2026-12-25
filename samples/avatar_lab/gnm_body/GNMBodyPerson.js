/**
 * GNMBodyPerson.js: reads body and hand landmarks of a webcam picture as a pose
 * for `GNMBodyFollower`. Dependency-free; the tracking worker uses it as well.
 *
 * Landmarks are accurate within the picture, but their depth is a vague guess.
 * So sideways and up come from the picture, and depth only plays a small part.
 * The picture has to be mirrored, so that left and right are those of the body,
 * which is a reflection.
 */

import {clamp, length, normalize, subtract} from './GNMBodyPoser.js';

/** Landmarks of MediaPipe's `PoseLandmarker`. */
const HEAD = [0, 2, 5, 7, 8];
const SHOULDERS = [11, 12];
const HIPS = [23, 24];
const SIDES = {
  left: {arm: [11, 13, 15], palm: [15, 17, 19], leg: [23, 25, 27]},
  right: {arm: [12, 14, 16], palm: [16, 18, 20], leg: [24, 26, 28]},
};
/** Lines between the joints, to draw a person. */
export const BONES = [
  [11, 12],
  [11, 23],
  [12, 24],
  [23, 24],
  ...Object.values(SIDES).flatMap(({arm, leg}) =>
    [arm, leg].flatMap(([a, b, c]) => [
      [a, b],
      [b, c],
    ])
  ),
];
/** Joints that tell how large the person is in the picture. */
const SCALE_JOINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24];

/** Landmarks of MediaPipe's `HandLandmarker`. */
const WRIST = 0;
const INDEX = 5;
const MIDDLE = 9;
const PINKY = 17;
/** From the wrist to the knuckle, and the last bone, of the four fingers. */
const FINGER_BONES = [
  [0, 5, 7, 8],
  [0, 9, 11, 12],
  [0, 13, 15, 16],
  [0, 17, 19, 20],
];

/** Joints below this visibility are the landmarker's imagination. */
const VISIBLE = 0.55;
/** How far outside of the picture a joint may be, in picture heights. */
const MARGIN = 0.05;
/** Vertical viewing angle of a typical webcam, as metres per metre away. */
const VIEW_HEIGHT = 2 * Math.tan((42 / 2) * (Math.PI / 180));

/** Shoulder to wrist and hip to ankle of the landmarker's average person. */
const ARM_LENGTH = 0.49;
const LEG_LENGTH = 0.73;
/**
 * How far to trust the depth of a joint. The rest is a typical value: hands are
 * mostly held in front of the body.
 */
const DEPTH_GAIN = 0.5;
const WRIST_DEPTH = 0.1;
const YAW_GAIN = 0.6;
/**
 * Legs that are almost at full length count as straight: from this length on,
 * they get longer and reach their full length `gain` earlier.
 */
const STRAIGHT = {from: 0.8, gain: 0.06};
/** A foot this much higher than the other one, in metres, carries no weight. */
const LIFTED = 0.12;
/** Turns the bend of a finger's landmarks into the bend of a finger. */
const CURL_GAIN = 1.6;
const CURL_START = 22;
const CURL_LIMIT = 220;

/**
 * A hand seen from its edge is easily misread: its palm seems to turn over and
 * back between pictures, faster than any hand can. From the first jump in
 * degrees on, a reading is in doubt, and from the second on it is ignored.
 */
const PALM_JUMP = [20, 60];
/** Doubt fades with this time constant, and gaps this long are forgotten. */
const DOUBT_SECONDS = 0.3;

/** How far the person may walk before the body stays behind, in metres. */
const WALK_LIMIT = 0.5;
/** Time constants in seconds: people come closer or walk away slowly... */
const SCALE_SECONDS = 0.6;
/** ...and the longest leg seen lately is the straight one. */
const LEG_SECONDS = {longer: 0.4, shorter: 60};

/** One picture of a person: where its parts are, in the picture and in metres. */
export class PersonPicture {
  /**
   * @param frame - `pose` and `world` hold the 33 landmarks of a person, in the
   *     picture and in metres. `aspect` is the width of the picture by height.
   */
  constructor({pose, world, aspect}) {
    this.pose = pose;
    this.world = world;
    this.aspect = aspect;
    /** Metres that the height of the picture covers where the person stands. */
    this.scale = this._measureScale();
  }

  /** Squares around both hands, `meters` wide; see `_areaAround`. */
  handAreas(meters) {
    return [SIDES.left.palm, SIDES.right.palm].map((joints) =>
      this._areaAround(joints, meters)
    );
  }

  /** A square around the head, `meters` wide; see `_areaAround`. */
  headArea(meters) {
    return this._areaAround(HEAD, meters);
  }

  /** Picture position in picture heights from the middle, with y up. */
  flat({x, y}) {
    return [(x - 0.5) * this.aspect, 0.5 - y];
  }

  isVisible(joint) {
    const [x, y] = this.flat(this.pose[joint]);
    return (
      this.world[joint].visibility > VISIBLE &&
      Math.abs(x) < this.aspect / 2 + MARGIN &&
      Math.abs(y) < 0.5 + MARGIN
    );
  }

  /** Left and top edge, width and height as fractions of the picture. */
  _areaAround(joints, meters) {
    const height = meters / this.scale;
    const width = height / this.aspect;
    const x = average(joints.map((joint) => this.pose[joint].x));
    const y = average(joints.map((joint) => this.pose[joint].y));
    return {x: x - width / 2, y: y - height / 2, width, height};
  }

  /** Least squares between the picture and the metres of the visible joints. */
  _measureScale() {
    const joints = SCALE_JOINTS.map((joint) => ({
      weight: this.world[joint].visibility + 1e-3,
      flat: this.flat(this.pose[joint]),
      meters: [this.world[joint].x, -this.world[joint].y],
    }));
    const total = joints.reduce((sum, {weight}) => sum + weight, 0);
    let shared = 0;
    let own = 1e-6;
    for (const axis of [0, 1]) {
      const [flatCenter, metersCenter] = ['flat', 'meters'].map(
        (key) =>
          joints.reduce((sum, j) => sum + j.weight * j[key][axis], 0) / total
      );
      for (const {weight, flat, meters} of joints) {
        const offset = flat[axis] - flatCenter;
        shared += weight * offset * (meters[axis] - metersCenter);
        own += weight * offset * offset;
      }
    }
    return clamp(shared / own, 0.3, 6);
  }
}

/** Reads one picture after the other. */
export class GNMBodyPerson {
  constructor() {
    this.reset();
  }

  /** Forgets the person. */
  reset() {
    this._scale = null;
    this._legLength = LEG_LENGTH;
    this._start = null;
    this._palms = {left: null, right: null};
  }

  /**
   * Reads one picture as a pose in the space of the body: +x is its left, y is
   * up and +z points to the camera. Lengths are in arm or leg lengths.
   *
   * - `distance`: metres between the person and the camera,
   * - `turn`: yaw and roll of the torso in degrees,
   * - `walk`: how far the person has moved sideways, in metres,
   * - `arms.left` and `.right`: `wrist` and `elbow`, seen from the shoulder,
   * - `hands.left` and `.right`: directions `fingers` and `palm`, and `curls`,
   *     the bend in degrees of the index, middle, ring and little finger,
   * - `legs`: `left` and `right` ankle, `leftKnee` and `rightKnee`, all seen
   *     from the hip.
   *
   * Parts that are not in the picture are null.
   *
   * @param frame - See `PersonPicture`. `hands` is a list with the landmarks of
   *     the left and right hand in the picture (`image`) and in metres
   *     (`world`), or null.
   * @param seconds - Time since the previous picture.
   */
  read(frame, seconds) {
    const picture = new PersonPicture(frame);
    this._picture = picture;
    this._scale ??= picture.scale;
    this._scale += (picture.scale - this._scale) * ease(seconds, SCALE_SECONDS);
    const hasLegs = Object.values(SIDES).every(({leg}) =>
      leg.every((joint) => picture.isVisible(joint))
    );
    return {
      distance: this._scale / VIEW_HEIGHT,
      turn: this._readTurn(),
      walk: hasLegs ? this._readWalk() : null,
      arms: {
        left: this._readArm('left', frame.hands[0]),
        right: this._readArm('right', frame.hands[1]),
      },
      hands: {
        left: this._readHand('left', frame.hands[0], seconds),
        right: this._readHand('right', frame.hands[1], seconds),
      },
      legs: hasLegs ? this._readLegs(seconds) : null,
    };
  }

  /** Position in metres; the depth is seen from the hips. */
  _point(joint) {
    const {pose, world} = this._picture;
    const [x, y] = this._picture.flat(pose[joint]);
    return [x * this._scale, y * this._scale, -world[joint].z];
  }

  _middle(joints) {
    const points = joints.map((joint) => this._point(joint));
    return [0, 1, 2].map((axis) => average(points.map((p) => p[axis])));
  }

  _readTurn() {
    const [left, right] = SHOULDERS.map((joint) => this._point(joint));
    const across = subtract(left, right);
    const spine = subtract(this._middle(SHOULDERS), this._middle(HIPS));
    return [
      YAW_GAIN * degrees(Math.atan2(-across[2], across[0])),
      degrees(Math.atan2(-spine[0], spine[1])),
    ];
  }

  /** The body follows sideways steps, but only so far. */
  _readWalk() {
    const [x] = this._middle(HIPS);
    this._start ??= x;
    this._start = clamp(this._start, x - WALK_LIMIT, x + WALK_LIMIT);
    return [x - this._start];
  }

  _readArm(side, hand) {
    const [shoulder, elbow, wrist] = SIDES[side].arm;
    if (!hand && !this._picture.isVisible(wrist)) return null;
    const distance = this._scale / VIEW_HEIGHT;
    const origin = this._point(shoulder);
    const end = this._point(wrist);
    if (hand) {
      // The landmarks of the hand find the wrist more precisely.
      const [x, y] = this._picture.flat(hand.image[WRIST]);
      end[0] = x * this._scale;
      end[1] = y * this._scale;
    }
    const place = ([x, y, z], depth) => {
      const ahead = (z - origin[2]) * DEPTH_GAIN + depth * ARM_LENGTH;
      // Whatever is closer to the camera looks further out than it is.
      const shrink = 1 - ahead / distance;
      return [x * shrink - origin[0], y * shrink - origin[1], ahead].map(
        (value) => value / ARM_LENGTH
      );
    };
    return {
      wrist: place(end, WRIST_DEPTH),
      elbow: place(this._point(elbow), WRIST_DEPTH / 2),
    };
  }

  /** The palm stays as it was after a jump, until its readings agree again. */
  _readHand(side, hand, seconds) {
    let last = this._palms[side];
    if (!hand) {
      if (last) last.unseen += seconds;
      return null;
    }
    const reading = readHand(side, hand.world);
    const {palm} = reading;
    if (!last || last.unseen > DOUBT_SECONDS) {
      last = {seen: palm, steady: palm, doubt: 0};
    }
    const doubt = Math.max(
      angleBetween(palm, last.seen),
      last.doubt * Math.exp(-seconds / DOUBT_SECONDS)
    );
    const [first, second] = PALM_JUMP;
    const trust = clamp((second - doubt) / (second - first), 0, 1);
    const steady = normalize(
      last.steady.map((value, k) => value + (palm[k] - value) * trust)
    );
    this._palms[side] = {seen: palm, steady, doubt, unseen: 0};
    return {...reading, palm: steady};
  }

  /**
   * A knee that comes forward is hard to see, but it makes the leg shorter in
   * the picture. So the legs are measured against the longest one seen lately.
   * Depth is seen from the foot that carries the weight, because that foot has
   * to be below the hips, whatever the landmarker thinks.
   */
  _readLegs(seconds) {
    const legs = Object.entries(SIDES).map(([side, {leg}]) => {
      const [hip, knee, ankle] = leg.map((joint) => this._point(joint));
      return {side, knee: subtract(knee, hip), ankle: subtract(ankle, hip)};
    });
    for (const {ankle} of legs) {
      const seen = Math.hypot(ankle[0], ankle[1]);
      const {longer, shorter} = LEG_SECONDS;
      const time = seen > this._legLength ? longer : shorter;
      this._legLength += (seen - this._legLength) * ease(seconds, time);
    }
    const [left, right] = legs.map(({ankle}) => ankle);
    const lifted = clamp((left[1] - right[1]) / LIFTED, -1, 1);
    const support = (left[2] * (1 - lifted) + right[2] * (1 + lifted)) / 2;
    const result = {};
    for (const {side, knee, ankle} of legs) {
      const [x, y, z] = ankle;
      const reach = [x, y, (z - support) * DEPTH_GAIN].map(
        (value) => value / this._legLength
      );
      const share = length(reach);
      const {from, gain} = STRAIGHT;
      const gained = gain * clamp((share - from) / (1 - gain - from), 0, 1);
      const stretch = Math.min(share + gained, 1) / share;
      result[side] = reach.map((value) => value * stretch);
      result[`${side}Knee`] = knee.map((value) => value / this._legLength);
    }
    return result;
  }
}

function readHand(side, landmarks) {
  const bone = (from, to) => {
    const {x, y, z} = landmarks[to];
    const start = landmarks[from];
    return [x - start.x, start.y - y, start.z - z];
  };
  const [a, b] = [bone(WRIST, INDEX), bone(WRIST, PINKY)];
  const mirror = side === 'left' ? -1 : 1;
  return {
    fingers: normalize(bone(WRIST, MIDDLE)),
    palm: normalize([
      mirror * (a[1] * b[2] - a[2] * b[1]),
      mirror * (a[2] * b[0] - a[0] * b[2]),
      mirror * (a[0] * b[1] - a[1] * b[0]),
    ]),
    curls: FINGER_BONES.map(([wrist, knuckle, joint, tip]) => {
      const bend = angleBetween(bone(wrist, knuckle), bone(joint, tip));
      return clamp((bend - CURL_START) * CURL_GAIN, 0, CURL_LIMIT);
    }),
  };
}

/** Share of a gap that a value closes in `seconds`. */
function ease(seconds, timeConstant) {
  return 1 - Math.exp(-seconds / timeConstant);
}

function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function degrees(radians) {
  return (radians * 180) / Math.PI;
}

function angleBetween(a, b) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return degrees(Math.acos(clamp(dot / (length(a) * length(b) || 1), -1, 1)));
}
