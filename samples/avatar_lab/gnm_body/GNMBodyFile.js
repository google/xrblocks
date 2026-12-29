/**
 * GNMBodyFile.js: saves a body as a JSON document and reads it back.
 *
 * The document holds what the viewer has chosen: shape, expression, move and a
 * pose made by hand. What a webcam or headset tracks is not part of it. Joints
 * and groups of coefficients have names, so it can be read and edited by hand.
 * The layout follows the presets of the GNM head sample (GNMPresets.js).
 */

import {IDENTITY_LIMIT, IDENTITY_RANGES} from './GNMBodyModel.js';
import {EXPRESSIONS, MOTIONS} from './GNMBodyMotions.js';
import {clamp} from './GNMBodyPoser.js';

const KIND = 'gnm-body';
const VERSION = 1;
const STORAGE_KEY = 'gnm-body.last-saved';

/** Describes a body from `GNMBodyAnimator.capture` as JSON text. */
export function writeBody({identity, expression, motion, pose}, model) {
  const body = {
    kind: KIND,
    version: VERSION,
    savedAt: new Date().toISOString(),
    model: {gnmVersion: model.version},
    params: {
      identity: split(identity, IDENTITY_RANGES),
      expression,
      motion,
      pose: pose && {
        translation: round(pose.translation),
        rotations: split(pose.rotations, rotationRanges(model)),
      },
    },
  };
  // One line per list of numbers keeps the file readable.
  return JSON.stringify(body, null, 2).replace(/\[[^\]]*\]/g, (list) =>
    JSON.stringify(JSON.parse(list)).replaceAll(',', ', ')
  );
}

/** The inverse of `writeBody`. Throws if the text does not describe a body. */
export function readBody(text, model) {
  const {kind, version, params} = JSON.parse(text);
  if (kind !== KIND || version !== VERSION) {
    throw new Error(`Expected a "${KIND}" document of version ${VERSION}.`);
  }
  const {identity, expression, motion, pose} = params;
  if (!Object.hasOwn(EXPRESSIONS, expression)) {
    throw new Error(`Unknown expression "${expression}".`);
  }
  if (!Object.hasOwn(MOTIONS, motion)) {
    throw new Error(`Unknown motion "${motion}".`);
  }
  return {
    identity: join(identity, IDENTITY_RANGES).map((value) =>
      clamp(value, -IDENTITY_LIMIT, IDENTITY_LIMIT)
    ),
    expression,
    motion,
    pose: pose && {
      translation: join(pose, {translation: [0, 3]}),
      rotations: join(pose.rotations, rotationRanges(model)),
    },
  };
}

/** Lets the browser download the text as a file. */
export function downloadBody(text) {
  const now = new Date();
  const local = new Date(now - now.getTimezoneOffset() * 60_000);
  const stamp = local.toISOString().slice(0, 19).replace(/\D/g, '-');
  const url = URL.createObjectURL(new Blob([text], {type: 'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `gnm-body-${stamp}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Kept here, so that it is not collected while its dialog is open. */
let picker = null;

/** Asks for a file and resolves with its text, or never if none is chosen. */
export async function pickBody() {
  picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.json,application/json';
  const [file] = await new Promise((resolve) => {
    picker.onchange = ({target}) => resolve(target.files);
    picker.click();
  });
  return file.text();
}

/** Keeps the text in this browser, unless the browser does not allow that. */
export function keepBody(text) {
  try {
    localStorage.setItem(STORAGE_KEY, text);
  } catch (error) {
    console.warn('This browser cannot keep the body.', error);
  }
}

/** The text of the last `keepBody`, or null. */
export function keptBody() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Where the axis-angle rotation of each joint is in a pose, by joint name. */
function rotationRanges({jointNames}) {
  return Object.fromEntries(
    jointNames.map((name, joint) => [name, [joint * 3, joint * 3 + 3]])
  );
}

/** Splits a flat array into named lists; `ranges` holds their [start, end]. */
function split(values, ranges) {
  return Object.fromEntries(
    Object.entries(ranges).map(([name, range]) => [
      name,
      round(values.slice(...range)),
    ])
  );
}

/** The inverse of `split`. Every list has to be there and complete. */
function join(lists, ranges) {
  const entries = Object.entries(ranges);
  const values = new Float32Array(
    Math.max(...entries.map(([, [, end]]) => end))
  );
  for (const [name, [start, end]] of entries) {
    const list = lists[name];
    const isComplete = Array.isArray(list) && list.length === end - start;
    if (!isComplete || !list.every(Number.isFinite)) {
      throw new Error(`"${name}" needs ${end - start} numbers.`);
    }
    values.set(list, start);
  }
  return values;
}

/** Far below what is visible, and it keeps the file small. */
function round(values) {
  return Array.from(values, (value) => Number(value.toFixed(5)));
}
