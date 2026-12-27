/**
 * GNMBodyPoser.js: named joint channels, limb IK, gaze and floor contact for a
 * GNMBodyModel. Everything works in the body's own space: metres, y up, facing
 * +z, with the left hand on +x and the floor at y = 0.
 *
 * Dependency-free, like the model it drives.
 */

const RADIANS = Math.PI / 180;
const FINGERS = ['index', 'middle', 'ring', 'pinky'];

/** Sole contact points are sampled from vertices this close to the floor. */
const SOLE_HEIGHT = 0.008;
const SOLE_SAMPLES = 32;

/**
 * Channels in degrees: [joint, bone-frame axis, share]. In every bone frame,
 * axis 1 is the main hinge and axis 2 runs along the bone. Left and right
 * frames are mirrored, so one sign convention serves both sides.
 */
const CENTER_CHANNELS = {
  hipsYaw: [['hips', 2, 1]],
  hipsPitch: [['hips', 1, 1]],
  hipsRoll: [['hips', 0, 1]],
  spineYaw: spine(2),
  spinePitch: spine(1),
  spineRoll: spine(0),
  headYaw: neck(2),
  headPitch: neck(1),
  headRoll: neck(0),
};

const SIDE_CHANNELS = {
  shrug: [['shoulder', 0, -1]],
  armLift: [
    ['shoulder', 0, -0.15],
    ['arm', 0, -0.85],
  ],
  armForward: [['arm', 1, 1]],
  armTwist: [['arm', 2, 1]],
  elbow: [['elbow', 1, 1]],
  forearmTwist: [['hand', 2, 1]],
  wrist: [['hand', 1, 1]],
  grip: FINGERS.flatMap((finger) =>
    [1, 2, 3].map((i) => [`hand_${finger}_${i}`, 1, 1])
  ),
  spread: [
    ['hand_index_1', 0, -1],
    ['hand_ring_1', 0, 0.7],
    ['hand_pinky_1', 0, 1.4],
  ],
  thumb: [
    ['hand_thumb_2', 1, 1],
    ['hand_thumb_3', 1, 1],
  ],
  curlIndex: curl('index'),
  curlMiddle: curl('middle'),
  curlRing: curl('ring'),
  curlPinky: curl('pinky'),
  hip: [['leg', 1, -1]],
  hipOut: [['leg', 0, 1]],
  hipTwist: [['leg', 2, 1]],
  knee: [['knee', 1, 1]],
  ankle: [['foot', 1, -1]],
  toes: [['toe_base', 1, -1]],
};

/** Two-bone chains. `pole` is where the elbow or knee points by default. */
const LIMBS = {
  arm: {joints: ['arm', 'elbow', 'hand'], pole: [0.35, -0.55, -0.75]},
  leg: {joints: ['leg', 'knee', 'foot'], pole: [0.12, 0, 1]},
};

const FLAT = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** People turn the head most of the way to the side; the eyes do the rest. */
export const HEAD_YAW_SHARE = 0.8;

/** Farthest that the neck and the eyes turn, in degrees. */
const NECK_LIMITS = [
  ['headYaw', 75],
  ['headPitch', 45],
  ['headRoll', 40],
];
const EYE_YAW_LIMIT = 30;
const EYE_PITCH_LIMIT = 20;

export class GNMBodyPoser {
  constructor(model) {
    this.model = model;
    this.channels = this._resolveChannels();
    this.limbs = {
      leftArm: this._createLimb('left', 'arm'),
      rightArm: this._createLimb('right', 'arm'),
      leftLeg: this._createLimb('left', 'leg'),
      rightLeg: this._createLimb('right', 'leg'),
    };
    this._eyes = ['left_eye', 'right_eye'].map((name) =>
      model.jointIndex.get(name)
    );
    this.soleVertices = this._sampleSoles();
    /** Extra degrees between the hanging arms and a wide torso. */
    this.armClearance = 0;
    this._contact = new Float64Array(3);
    this._rotation = new Float64Array(9);
    this._delta = new Float64Array(9);
  }

  /** Returns every joint to the A-pose the model is defined in. */
  reset() {
    this.model.rotations.fill(0);
    this.model.translation.fill(0);
    return this;
  }

  /**
   * Adds degrees to channels, for example `{headYaw: 12, leftElbow: 80}`. A
   * side channel without a prefix, such as `elbow`, applies to both sides.
   */
  turn(angles) {
    const {rotations} = this.model;
    for (const name in angles) {
      const degrees = angles[name];
      if (!degrees) continue;
      const targets = this.channels.get(name);
      if (!targets) throw new Error(`Unknown pose channel "${name}".`);
      for (let i = 0; i < targets.length; i += 2) {
        rotations[targets[i]] += degrees * targets[i + 1] * RADIANS;
      }
    }
    return this;
  }

  /** Shifts the hips from where they stand in the A-pose, in metres. */
  shift(x, y, z) {
    const {translation} = this.model;
    translation[0] += x;
    translation[1] += y;
    translation[2] += z;
    return this;
  }

  /** Blends every joint towards a saved copy of `model.rotations`. */
  mix(rotations, amount) {
    const current = this.model.rotations;
    for (let i = 0; i < current.length; i++) {
      current[i] += (rotations[i] - current[i]) * amount;
    }
    return this;
  }

  /**
   * Stands both feet flat on the floor and bends the knees to match the hips.
   * `width` scales the stance; 1 is the A-pose, which stands wide.
   */
  plantFeet(width = 0.68) {
    const {model} = this;
    model.updatePose();
    for (const limb of [this.limbs.leftLeg, this.limbs.rightLeg]) {
      const ankle = limb.end * 3;
      const target = [
        model.bindJoints[ankle] * width,
        model.bindJoints[ankle + 1],
        model.bindJoints[ankle + 2],
      ];
      this.solveLimb(limb, target, {rotation: FLAT});
    }
    return this;
  }

  /**
   * Bends a limb so that its wrist or ankle reaches `target`, or comes as close
   * as its bones allow. The joints above the limb must be up to date.
   *
   * @param limb - One of `limbs`.
   * @param target - Body-space position.
   * @param options - `pole` steers the elbow or knee. `rotation` is a row-major
   *     world rotation for the hand or foot; without it, the end joint keeps
   *     its current angle to the limb.
   */
  solveLimb(limb, target, {pole = limb.pole, rotation} = {}) {
    const {model} = this;
    const {bindJoints, jointPositions} = model;
    const origin = read(jointPositions, limb.root);
    const restUpper = subtract(
      read(bindJoints, limb.mid),
      read(bindJoints, limb.root)
    );
    const restLower = subtract(
      read(bindJoints, limb.end),
      read(bindJoints, limb.mid)
    );
    const upper = length(restUpper);
    const lower = length(restLower);

    const reach = subtract(target, origin);
    const limit = (upper + lower) * 0.9995;
    const distance = clamp(
      length(reach),
      Math.abs(upper - lower) + 0.02,
      limit
    );
    const direction = normalize(reach);
    // A pole along the limb cannot choose a bend, so fall back to the hinge.
    let bend = reject(pole, direction);
    if (length(bend) < 1e-3) {
      bend = cross(direction, this._hingeAxis(limb));
    }
    bend = normalize(bend);

    const cosine =
      (upper * upper + distance * distance - lower * lower) /
      (2 * upper * distance);
    const along = upper * clamp(cosine, -1, 1);
    const aside = Math.sqrt(Math.max(upper * upper - along * along, 0));
    const middle = [0, 1, 2].map((k) => direction[k] * along + bend[k] * aside);
    const end = direction.map((k) => k * distance);
    const hinge = cross(bend, direction);

    model.setJointWorldRotation(
      limb.root,
      this._align(limb.hinge, restUpper, hinge, middle)
    );
    model.setJointWorldRotation(
      limb.mid,
      this._align(limb.hinge, restLower, hinge, subtract(end, middle))
    );
    if (rotation) model.setJointWorldRotation(limb.end, rotation);
    return this;
  }

  /** Length of a straight limb, from the shoulder or hip to its end. */
  limbLength({root, mid, end}) {
    const [a, b, c] = [root, mid, end].map((joint) =>
      read(this.model.bindJoints, joint)
    );
    return length(subtract(b, a)) + length(subtract(c, b));
  }

  /**
   * World rotation that points the fingers one way and the palm another. Both
   * are body-space directions; the palm gives way if they are not square.
   */
  aimHand(side, fingers, palm) {
    const {model} = this;
    const hand = model.jointIndex.get(`${side}_hand`);
    const knuckle = model.jointIndex.get(`${side}_hand_middle_1`);
    const along = normalize(
      subtract(read(model.bindJoints, knuckle), read(model.bindJoints, hand))
    );
    // Curling turns the finger towards the palm, about axis 1 of the knuckle.
    const curl = [1, 4, 7].map((k) => model.boneFrames[knuckle * 9 + k]);
    const restPalm = normalize(reject(cross(curl, along), along));
    const aim = normalize(fingers);
    const face = normalize(reject(palm, aim));
    return basisRotation(along, restPalm, aim, face);
  }

  /** Bearing of a body-space point seen from the chest, in degrees. */
  bearingTo(target) {
    const {model} = this;
    const chest = model.jointIndex.get('spine_3');
    const head = model.jointIndex.get('head');
    return aimAngles(
      rotateBack(
        model.jointRotations,
        chest,
        subtract(target, read(model.jointPositions, head))
      )
    ).yaw;
  }

  /**
   * Turns the neck and head towards a body-space point. `amount` fades the
   * effect from 0 to 1.
   */
  turnHead(target, amount = 1) {
    if (amount <= 0) return this;
    const {model} = this;
    const chest = model.jointIndex.get('spine_3');
    model.updatePose();
    const fromChest = aimAngles(
      rotateBack(
        model.jointRotations,
        chest,
        subtract(target, this.eyePosition())
      )
    );
    const yaw = clamp(fromChest.yaw * HEAD_YAW_SHARE, -62, 62);
    const pitch = clamp(fromChest.pitch * 0.7, -32, 32);
    this._setHead(yaw, pitch, amount);
    model.updatePose();
    return this;
  }

  /**
   * Turns the head further by a yaw, pitch and roll in degrees. Returns how far
   * the neck could follow.
   */
  turnHeadBy(angles) {
    const {rotations} = this.model;
    const turns = NECK_LIMITS.map(([name, limit], k) => {
      const [neck, , head] = this.channels.get(name);
      const current = (rotations[neck] + rotations[head]) / RADIANS;
      const turn = clamp(current + angles[k], -limit, limit) - current;
      this.turn({[name]: turn});
      return turn;
    });
    this.model.updatePose();
    return turns;
  }

  /**
   * Turns the eyes towards a body-space point. The pose must be up to date.
   * `amount` fades from straight ahead to the point, and `glance` is a yaw and
   * pitch in degrees that is added at the end.
   */
  turnEyes(target, amount = 1, glance = [0, 0]) {
    const {model} = this;
    const head = model.jointIndex.get('head');
    for (const eye of this._eyes) {
      const fromHead = aimAngles(
        rotateBack(
          model.jointRotations,
          head,
          subtract(target, read(model.jointPositions, eye))
        )
      );
      const turn = (aim, extra, limit) =>
        clamp(clamp(aim, -limit, limit) * amount + extra, -limit, limit);
      const pitch = turn(fromHead.pitch, glance[1], EYE_PITCH_LIMIT);
      const yaw = turn(fromHead.yaw, glance[0], EYE_YAW_LIMIT);
      // Eye frames match the head's axes: x is pitch and y is yaw.
      model.rotations[eye * 3] = pitch * RADIANS;
      model.rotations[eye * 3 + 1] = yaw * RADIANS;
    }
    return this;
  }

  /** The point between the eyes. The pose must be up to date. */
  eyePosition() {
    const [left, right] = this._eyes;
    const {jointPositions} = this.model;
    return midpoint(read(jointPositions, left), read(jointPositions, right));
  }

  /** Moves the body so that its lowest sole point rests on the floor. */
  standOnFloor() {
    const {model} = this;
    model.updatePose();
    let lowest = Infinity;
    for (const vertex of this.soleVertices) {
      model.skinVertex(vertex, this._contact);
      if (this._contact[1] < lowest) lowest = this._contact[1];
    }
    model.translation[1] -= lowest;
    model.updatePose();
    return lowest;
  }

  _setHead(yaw, pitch, amount) {
    const {rotations} = this.model;
    const channels = [
      ['headYaw', yaw],
      ['headPitch', pitch],
    ];
    for (const [name, degrees] of channels) {
      const targets = this.channels.get(name);
      for (let i = 0; i < targets.length; i += 2) {
        const goal = degrees * targets[i + 1] * RADIANS;
        rotations[targets[i]] += (goal - rotations[targets[i]]) * amount;
      }
    }
  }

  _hingeAxis(limb) {
    return rotateBy(this.model.jointRotations, limb.root, limb.hinge);
  }

  _align(restHinge, restBone, hinge, bone) {
    const restAlong = normalize(restBone);
    const along = normalize(bone);
    return basisRotation(
      restAlong,
      normalize(reject(restHinge, restAlong)),
      along,
      normalize(reject(hinge, along))
    );
  }

  _createLimb(side, kind) {
    const {joints, pole} = LIMBS[kind];
    const [root, mid, end] = joints.map((name) =>
      this.model.jointIndex.get(`${side}_${name}`)
    );
    const mirror = side === 'left' ? 1 : -1;
    return {
      side,
      kind,
      root,
      mid,
      end,
      pole: [pole[0] * mirror, pole[1], pole[2]],
      hinge: [1, 4, 7].map((k) => this.model.boneFrames[mid * 9 + k]),
    };
  }

  /** Flattens channels to [rotation index, share, ...] pairs. */
  _resolveChannels() {
    const {jointIndex} = this.model;
    const channels = new Map();
    const resolve = (targets, prefix) =>
      targets.flatMap(([joint, axis, share]) => {
        const index = jointIndex.get(prefix + joint);
        if (index === undefined) throw new Error(`No joint ${prefix}${joint}.`);
        return [index * 3 + axis, share];
      });
    for (const [name, targets] of Object.entries(CENTER_CHANNELS)) {
      channels.set(name, resolve(targets, ''));
    }
    for (const [name, targets] of Object.entries(SIDE_CHANNELS)) {
      const left = resolve(targets, 'left_');
      const right = resolve(targets, 'right_');
      const suffix = name[0].toUpperCase() + name.slice(1);
      channels.set(name, [...left, ...right]);
      channels.set(`left${suffix}`, left);
      channels.set(`right${suffix}`, right);
    }
    return channels;
  }

  _sampleSoles() {
    const {templateVertices, vertexCount} = this.model;
    const soles = [];
    for (let v = 0; v < vertexCount; v++) {
      if (templateVertices[v * 3 + 1] < SOLE_HEIGHT) soles.push(v);
    }
    // Spread the samples over heel, ball and toes of both feet.
    soles.sort((a, b) => {
      const sides =
        Math.sign(templateVertices[a * 3]) - Math.sign(templateVertices[b * 3]);
      return sides || templateVertices[a * 3 + 2] - templateVertices[b * 3 + 2];
    });
    const step = Math.max(1, Math.floor(soles.length / SOLE_SAMPLES));
    return soles.filter((_, i) => i % step === 0);
  }
}

// ---------------------------------------------------------------- body layout

function spine(axis) {
  return [
    ['spine_1', axis, 0.35],
    ['spine_2', axis, 0.35],
    ['spine_3', axis, 0.3],
  ];
}

function neck(axis) {
  return [
    ['neck', axis, 0.4],
    ['head', axis, 0.6],
  ];
}

/** Bends one finger; the shares add up to the angle at the fingertip. */
function curl(finger) {
  return [0.36, 0.4, 0.24].map((share, i) => [
    `hand_${finger}_${i + 1}`,
    1,
    share,
  ]);
}

// -------------------------------------------------------------------- vectors

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function read(array, index) {
  return [array[index * 3], array[index * 3 + 1], array[index * 3 + 2]];
}

export function subtract(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function length(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

export function normalize(v) {
  const scale = 1 / (length(v) || 1);
  return [v[0] * scale, v[1] * scale, v[2] * scale];
}

function midpoint(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** The part of `v` that is perpendicular to the unit vector `axis`. */
function reject(v, axis) {
  const along = v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  return [
    v[0] - axis[0] * along,
    v[1] - axis[1] * along,
    v[2] - axis[2] * along,
  ];
}

function rotateBy(matrices, joint, v) {
  const o = joint * 9;
  return [0, 3, 6].map(
    (r) =>
      matrices[o + r] * v[0] +
      matrices[o + r + 1] * v[1] +
      matrices[o + r + 2] * v[2]
  );
}

function rotateBack(matrices, joint, v) {
  const o = joint * 9;
  return [0, 1, 2].map(
    (c) =>
      matrices[o + c] * v[0] +
      matrices[o + 3 + c] * v[1] +
      matrices[o + 6 + c] * v[2]
  );
}

/** Heading of a direction in degrees, relative to +z. */
function aimAngles([x, y, z]) {
  return {
    yaw: Math.atan2(x, z) / RADIANS,
    pitch: -Math.atan2(y, Math.hypot(x, z)) / RADIANS,
  };
}

/** Yaw, pitch and roll in degrees of a head that looks along `forward`. */
export function headAngles(forward, up) {
  const side = normalize([forward[2], 0, -forward[0]]);
  const tilt = -(side[0] * up[0] + side[2] * up[2]);
  return {
    ...aimAngles(forward),
    roll: Math.asin(clamp(tilt, -1, 1)) / RADIANS,
  };
}

/** Rotation that takes one pair of square unit axes to another. */
function basisRotation(fromA, fromB, toA, toB) {
  const fromC = cross(fromA, fromB);
  const toC = cross(toA, toB);
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        toA[r] * fromA[c] + toB[r] * fromB[c] + toC[r] * fromC[c];
    }
  }
  return out;
}
