/**
 * GNMBodyMotions.js: procedural motions, still poses and expression presets.
 *
 * A motion is a function of time that starts from the A-pose and calls into a
 * GNMBodyPoser. Feet are planted and hands are placed with IK rather than with
 * recorded joint angles, so the same motion fits a short or a tall body.
 */

import {read} from './GNMBodyPoser.js';

const TAU = Math.PI * 2;

/** Arms hanging naturally, with the palms towards the thighs. */
const RELAXED = {
  armLift: -36,
  armTwist: -27,
  elbow: 8,
  grip: 18,
  thumb: 10,
  spread: 2,
};

/** The relaxed stance, with room for the torso of the current body shape. */
export function relax(body) {
  return body.turn(RELAXED).turn({armLift: body.armClearance});
}

// Joint angles over one stride at every 10%, starting at heel strike. The curves
// follow published averages for healthy adults walking at a comfortable speed.
const GAIT = {
  hip: [26, 23, 15, 5, -4, -10, -5, 12, 25, 29],
  knee: [4, 16, 14, 8, 5, 12, 36, 60, 48, 16],
  ankle: [0, -6, 3, 8, 11, 5, -16, -6, 2, 2],
  toes: [0, 0, 0, 0, 5, 20, 22, 6, 0, 0],
};
const STRIDE_SECONDS = 1.12;

const DANCE_BEAT_SECONDS = 60 / 112;

function idle(body, t) {
  const breath = Math.sin((t * TAU) / 4.2);
  const sway = Math.sin((t * TAU) / 7.3);
  relax(body)
    .turn({
      hipsRoll: 1.3 * sway,
      spineRoll: -1.7 * sway,
      spinePitch: 1 - 0.8 * breath,
      shrug: 1.2 * breath,
      armForward: 0.9 * breath,
      headYaw: 3 * Math.sin(t * 0.53) + 2 * Math.sin(t * 0.91 + 1),
      headPitch: 1.5 * Math.sin(t * 0.37 + 2),
    })
    .shift(0.013 * sway, -0.006, 0)
    .plantFeet();
}

function walk(body, t) {
  const stride = t / STRIDE_SECONDS;
  const swing = Math.cos(stride * TAU);
  const sway = Math.sin(stride * TAU);
  relax(body).turn({
    hipsYaw: -5 * swing,
    hipsRoll: 2.6 * sway,
    spineYaw: 11 * swing,
    spineRoll: -2.4 * sway,
    spinePitch: 3,
    headYaw: -6 * swing,
    hipOut: -2.6,
    armTwist: 12,
    leftArmForward: -19 * swing,
    rightArmForward: 19 * swing,
    leftElbow: 10 - 9 * swing,
    rightElbow: 10 + 9 * swing,
  });
  for (const [side, offset] of [
    ['left', 0],
    ['right', 0.5],
  ]) {
    const phase = stride + offset;
    body.turn({
      [`${side}Hip`]: sampleCycle(GAIT.hip, phase),
      [`${side}Knee`]: sampleCycle(GAIT.knee, phase),
      [`${side}Ankle`]: sampleCycle(GAIT.ankle, phase),
      [`${side}Toes`]: sampleCycle(GAIT.toes, phase),
    });
  }
  body.shift(0.016 * sway, 0, 0);
}

function wave(body, t) {
  idle(body, t);
  const cycle = t % 4.6;
  const raised = smoothstep(0, 0.55, cycle) - smoothstep(3.1, 3.75, cycle);
  if (raised <= 0) return;
  const {model} = body;
  const relaxed = model.rotations.slice();
  model.updatePose();
  const arm = body.limbs.rightArm;
  const shoulder = read(model.jointPositions, arm.root);
  const reach = 0.5 * body.limbLength(arm);
  const angle = Math.sin((cycle - 0.55) * TAU * 1.45);
  const target = [
    shoulder[0] - reach * (1.02 + 0.16 * angle),
    shoulder[1] + reach * (0.86 - 0.05 * Math.abs(angle)),
    shoulder[2] + reach * 0.58,
  ];
  body
    .solveLimb(arm, target, {
      pole: [-0.75, -1, -0.15],
      rotation: body.aimHand('right', [-0.34 * angle, 1, 0], [0.12, 0, 1]),
    })
    .turn({rightGrip: -12, rightSpread: 5, headRoll: 4 * raised});
  body.mix(relaxed, 1 - raised);
}

function dance(body, t) {
  const beat = t / DANCE_BEAT_SECONDS;
  const side = Math.sin(beat * Math.PI);
  const turn = Math.sin((beat * Math.PI) / 2);
  const bounce = Math.cos(beat * TAU);
  const pump = Math.sin(beat * Math.PI + 0.6);
  body
    .turn({
      hipsRoll: 6 * side,
      hipsYaw: 9 * turn,
      hipsPitch: 4,
      spineRoll: -10 * Math.sin(beat * Math.PI - 0.35),
      spineYaw: -15 * turn,
      spinePitch: 3 + 2.5 * bounce,
      headPitch: 4 * bounce - 3,
      headRoll: 5 * side,
      shrug: 4 + 3 * bounce,
      armTwist: -18,
      elbow: 92,
      grip: 48,
      thumb: 22,
      leftArmLift: -22 + 9 * pump + 0.8 * body.armClearance,
      rightArmLift: -22 - 9 * pump + 0.8 * body.armClearance,
      leftArmForward: 14 + 24 * pump,
      rightArmForward: 14 - 24 * pump,
    })
    .shift(0.048 * side, -0.052 - 0.022 * bounce, 0)
    .plantFeet(0.86);
}

function squat(body, t) {
  const depth = 0.5 - 0.5 * Math.cos((t * TAU) / 3.8);
  body
    .turn({
      hipsPitch: 24 * depth,
      spinePitch: 14 * depth,
      headPitch: -26 * depth,
      armLift: -36 + 27 * depth + body.armClearance,
      armTwist: -27 + 30 * depth,
      armForward: 92 * depth,
      elbow: 8,
      grip: 18 - 8 * depth,
      thumb: 10,
    })
    .shift(0, -0.008 - 0.34 * depth, -0.15 * depth)
    .plantFeet(0.92);
}

function tPose(body) {
  body.turn({armLift: 46});
}

/** Motions and still poses in the order the panel shows them. */
export const MOTIONS = {
  idle: {label: 'Idle', icon: 'accessibility_new', pose: idle},
  walk: {label: 'Walk', icon: 'directions_walk', pose: walk},
  wave: {label: 'Wave', icon: 'waving_hand', pose: wave},
  dance: {label: 'Dance', icon: 'nightlife', pose: dance},
  squat: {label: 'Squat', icon: 'fitness_center', pose: squat},
  tpose: {label: 'T-pose', icon: 'open_with', pose: tPose},
};

/** Builds the 16 expression coefficients; the eyes match unless `right` is set. */
function face({eyes = [0, 0, 0, 0], right = eyes, mouth, tongue = 0}) {
  return [...eyes, ...right, ...mouth, 0, tongue, 0];
}

/** The four coefficients of an eye with closed lids. */
export const CLOSED_EYE = [-1.4, -2.6, 0, -1.2];

/** Hand-tuned from the leading components of each facial region. */
export const EXPRESSIONS = {
  neutral: {label: 'Neutral', coefficients: face({mouth: [0, 0, 0, 0, 0]})},
  smile: {
    label: 'Smile',
    coefficients: face({
      eyes: [-0.2, -0.2, 0.3, -0.4],
      mouth: [-0.3, -1.3, 0, -1.5, -0.3],
    }),
  },
  laugh: {
    label: 'Laugh',
    coefficients: face({
      eyes: [-0.5, -0.5, 0.4, -0.9],
      mouth: [-1.5, -1.3, 0.2, -1.9, -0.6],
    }),
  },
  surprise: {
    label: 'Surprise',
    coefficients: face({
      eyes: [2.3, -0.4, 0, 0.8],
      mouth: [-1.9, 1.2, 0, 0.3, 0],
    }),
  },
  pucker: {
    label: 'Pucker',
    coefficients: face({
      eyes: [0.6, -0.3, 0, 0.2],
      mouth: [0.2, 2.3, 0, 0.2, 0],
    }),
  },
  frown: {
    label: 'Frown',
    coefficients: face({
      eyes: [-0.6, 1.6, 0.2, 0],
      mouth: [0.9, -0.2, 0, 1, 0],
    }),
  },
  wink: {
    label: 'Wink',
    coefficients: face({
      eyes: [0.3, 0.1, 0.2, -0.1],
      right: CLOSED_EYE,
      mouth: [-0.3, -1.4, 0, -1.3, -0.3],
    }),
  },
  tongue: {
    label: 'Tongue',
    coefficients: face({
      eyes: [1, -0.2, 0, 0.4],
      mouth: [-1.3, 0, 0, -0.8, 0],
      tongue: 2.2,
    }),
  },
};

/** Closes both eyes by `amount` without disturbing the rest of the face. */
export function blink(coefficients, amount) {
  if (amount <= 0) return;
  for (let k = 0; k < 8; k++) {
    coefficients[k] += (CLOSED_EYE[k % 4] - coefficients[k]) * amount;
  }
}

// -------------------------------------------------------------------- helpers

/** Smooth periodic interpolation through evenly spaced keys. */
function sampleCycle(keys, phase) {
  const n = keys.length;
  const x = (phase - Math.floor(phase)) * n;
  const i = Math.floor(x);
  const t = x - i;
  const a = keys[(i + n - 1) % n];
  const b = keys[i % n];
  const c = keys[(i + 1) % n];
  const d = keys[(i + 2) % n];
  return (
    b +
    0.5 *
      t *
      (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  );
}

export function smoothstep(from, to, value) {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
}
