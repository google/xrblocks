/**
 * GNMBodyModel.js: the GNM Body v4 forward pass in plain JavaScript.
 *
 *   identity  z -> vertices and joints of the person standing in the A-pose
 *   expression e -> face, eyelid, tongue and pupil offsets on top of that
 *   pose      r -> 64 control joints, plus 24 twist helpers derived from them
 *
 * Shape is evaluated here on the CPU, only when it changes. Posing produces one
 * matrix per deformation joint, so linear blend skinning can run on the GPU and
 * an animated frame costs a few microseconds of JavaScript.
 *
 * The maths follows gnm/shape in https://github.com/google/GNM and the solver of
 * its interactive viewer (both Apache 2.0). This file has no dependencies, so it
 * also runs in Node.
 */

/** Interactive model data published with the official GNM Body page. */
export const GNM_BODY_DATA_URL =
  'https://google.github.io/GNM/body/assets/model/gnm_body_data.js';

/** Quad-topology texture published with the official GNM Body page. */
export const GNM_BODY_TEXTURE_URL =
  'https://google.github.io/GNM/body/assets/model/edgeflow_body_4k.png';

/** Influences stored per vertex in the data, and used per vertex on the GPU. */
const DATA_INFLUENCES = 5;
const GPU_INFLUENCES = 4;

/** Bone frames store the bone direction, which is also the twist axis, in z. */
const TWIST_AXIS = 2;

/** Order of the identity coefficients in the published data. */
export const IDENTITY_RANGES = {
  skeleton: [0, 8],
  proportions: [8, 16],
  body: [16, 24],
  face: [24, 34],
  hands: [34, 42],
};

/** Identity coefficients beyond this many standard deviations look odd. */
export const IDENTITY_LIMIT = 2.5;

/** Order of the expression coefficients in the published data. */
export const EXPRESSION_RANGES = {
  leftEye: [0, 4],
  rightEye: [4, 8],
  lowerFace: [8, 13],
  tongue: [13, 15],
  pupils: [15, 16],
};

/**
 * Downloads the published data. The file is a script that assigns one JSON
 * literal; it is only ever parsed as JSON and never executed.
 */
export async function loadBodyData(url = GNM_BODY_DATA_URL, onProgress) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`The body model request failed (${response.status}).`);
  }
  return parseBodyData(await readText(response, onProgress));
}

/** Extracts and checks the JSON literal in the published data file. */
export function parseBodyData(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) {
    throw new Error('The body model file has no data in it.');
  }
  const data = JSON.parse(text.slice(start, end + 1));
  if (data.variant !== 'body' || !String(data.version).startsWith('4.')) {
    throw new Error(
      `Expected GNM Body v4 data but found ${data.variant} v${data.version}.`
    );
  }
  return data;
}

export class GNMBodyModel {
  constructor(data) {
    this.version = data.version;
    this.vertexCount = data.numVertices;
    this.jointCount = data.numControlJoints;
    this.deformationJointCount = data.numDeformationJoints;
    this.jointNames = data.jointNames;
    this.jointParents = data.jointParentIndices;
    this.jointIndex = new Map(data.jointNames.map((name, i) => [name, i]));

    this.templateVertices = decode(data.templateVertices, Float32Array);
    this.templateJoints = decode(data.templateJointPositions, Float32Array);
    this.boneFrames = decode(data.boneAlignedOrientations, Float32Array);
    this.identityBasis = decodeBasis(data.identityBasis);
    this.expressionBasis = decodeBasis(data.expressionBasis);
    this.jointIdentityBasis = decode(data.jointIdentityBasis, Float32Array);
    expectLength(this.templateVertices, this.vertexCount * 3, 'vertices');
    expectLength(this.templateJoints, this.jointCount * 3, 'joints');
    expectLength(this.boneFrames, this.jointCount * 9, 'bone frames');

    this.rigJoints = data.rigControlJointIndices;
    this.rigTwistDrivers = data.rigTwistDriverIndices;
    this.rigTwistFractions = data.rigTwistFractions;

    // Render topology. Skin and inner anatomy are separate vertex sets that
    // both refer back to the model's vertices.
    this.skinTriangles = decode(data.skinUvTriangles, Uint16Array);
    this.skinVertices = decode(data.skinUvRemap, Uint16Array);
    this.skinUVs = decode(data.skinUvCoords, Float32Array);
    this.innerTriangles = decode(data.innerTriangles, Uint16Array);
    this.innerVertices = decode(data.innerRemap, Uint16Array);
    this.innerRegions = decode(data.innerRegion, Uint8Array);
    this.visibleTriangles = decode(data.visibleTriangles, Uint16Array);

    this._decodeSkinning(data);
    this._indexFace();

    this.identity = new Float32Array(this.identityBasis.count);
    this.expression = new Float32Array(this.expressionBasis.count);
    /** Axis-angle rotation per control joint, in that joint's bone frame. */
    this.rotations = new Float32Array(this.jointCount * 3);
    this.translation = new Float32Array(3);

    // The identity surface is kept apart from the final bind surface, so a
    // blink does not have to add up the whole body again.
    this.identityVertices = new Float32Array(this.vertexCount * 3);
    this.bindVertices = new Float32Array(this.vertexCount * 3);
    this.bindNormals = new Float32Array(this.vertexCount * 3);
    this.bindJoints = new Float32Array(this.jointCount * 3);

    // Row-major world rotations and world positions of the control joints.
    this.jointRotations = new Float64Array(this.jointCount * 9);
    this.jointPositions = new Float64Array(this.jointCount * 3);
    /** One column-major 4x4 matrix per deformation joint, ready for the GPU. */
    this.skinMatrices = new Float32Array(this.deformationJointCount * 16);

    this._worldAxisAngles = new Float64Array(this.jointCount * 3);
    this._localRotation = new Float64Array(9);
    this._twistRotation = new Float64Array(9);
    this._rigRotation = new Float64Array(9);

    this.updateIdentity();
    this.updateBind();
    this.updatePose();
  }

  /** Re-evaluates identity vertices and joints from every coefficient. */
  updateIdentity() {
    this.identityVertices.set(this.templateVertices);
    accumulate(this.identityVertices, this.identityBasis, this.identity);
    this._updateBindJoints();
  }

  /**
   * Changes one identity coefficient by adding only its difference. This is
   * what keeps dragging a slider smooth on a headset.
   */
  setIdentityCoefficient(index, value) {
    const change = value - this.identity[index];
    if (change === 0) return;
    this.identity[index] = value;
    addComponent(this.identityVertices, this.identityBasis, index, change);
    this._updateBindJoints();
  }

  /**
   * Prepares a transition to another identity. Vertices and joints are linear
   * in the coefficients, so the ends are evaluated once and `step(t)` only has
   * to interpolate between them.
   */
  createIdentityBlend(target) {
    const fromIdentity = this.identity.slice();
    const fromVertices = this.identityVertices.slice();
    const toIdentity = Float32Array.from(target);
    this.identity.set(toIdentity);
    this.updateIdentity();
    const toVertices = this.identityVertices.slice();
    const step = (t) => {
      if (t >= 1) {
        this.identity.set(toIdentity);
        this.identityVertices.set(toVertices);
      } else {
        lerpArrays(this.identity, fromIdentity, toIdentity, t);
        lerpArrays(this.identityVertices, fromVertices, toVertices, t);
      }
      this._updateBindJoints();
    };
    step(0);
    return step;
  }

  /** Adds the expression to the identity and refreshes the normals. */
  updateBind() {
    this.bindVertices.set(this.identityVertices);
    accumulate(this.bindVertices, this.expressionBasis, this.expression);
    computeNormals(this.bindNormals, this.bindVertices, this.visibleTriangles);
  }

  /** Same result as `updateBind` when only the expression has changed. */
  updateExpression() {
    const {bindVertices, bindNormals, identityVertices, faceVertices} = this;
    for (let i = 0; i < faceVertices.length; ++i) {
      const v = faceVertices[i] * 3;
      bindVertices[v] = identityVertices[v];
      bindVertices[v + 1] = identityVertices[v + 1];
      bindVertices[v + 2] = identityVertices[v + 2];
    }
    accumulate(bindVertices, this.expressionBasis, this.expression);
    computeNormals(
      bindNormals,
      bindVertices,
      this._faceTriangles,
      faceVertices,
      this._faceScratch
    );
  }

  /**
   * Runs forward kinematics for the control joints, then derives the twist
   * helpers that keep forearms, upper arms, thighs and shins from collapsing
   * like a candy wrapper.
   */
  updatePose() {
    const {jointCount, jointParents, bindJoints, rotations, boneFrames} = this;
    const {jointRotations: worldR, jointPositions: worldT} = this;
    const local = this._localRotation;
    const axisAngles = this._worldAxisAngles;

    for (let j = 0; j < jointCount; j++) {
      const j3 = j * 3;
      const j9 = j * 9;
      rotateByMatrix(axisAngles, j3, boneFrames, j9, rotations, j3);
      axisAngleToMatrix(
        local,
        0,
        axisAngles[j3],
        axisAngles[j3 + 1],
        axisAngles[j3 + 2]
      );
      const parent = jointParents[j];
      if (parent < 0) {
        for (let k = 0; k < 9; ++k) worldR[j9 + k] = local[k];
        for (let k = 0; k < 3; ++k) {
          worldT[j3 + k] = bindJoints[j3 + k] + this.translation[k];
        }
        continue;
      }
      const p3 = parent * 3;
      const p9 = parent * 9;
      multiplyMatrices(worldR, j9, worldR, p9, local, 0);
      const x = bindJoints[j3] - bindJoints[p3];
      const y = bindJoints[j3 + 1] - bindJoints[p3 + 1];
      const z = bindJoints[j3 + 2] - bindJoints[p3 + 2];
      for (let k = 0; k < 3; ++k) {
        const row = p9 + k * 3;
        worldT[j3 + k] =
          worldT[p3 + k] +
          worldR[row] * x +
          worldR[row + 1] * y +
          worldR[row + 2] * z;
      }
    }

    for (let d = 0; d < this.deformationJointCount; d++) {
      this._writeSkinMatrix(d);
    }
  }

  /** Skins one model vertex on the CPU, exactly as the GPU does. */
  skinVertex(vertex, target, offset = 0) {
    const {bindVertices, skinIndices, skinWeights, skinMatrices: m} = this;
    const x = bindVertices[vertex * 3];
    const y = bindVertices[vertex * 3 + 1];
    const z = bindVertices[vertex * 3 + 2];
    let outX = 0;
    let outY = 0;
    let outZ = 0;
    for (let k = vertex * GPU_INFLUENCES, end = k + GPU_INFLUENCES; k < end; ) {
      const weight = skinWeights[k] / 65535;
      const o = skinIndices[++k] * 16;
      if (weight === 0) break;
      outX += weight * (m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12]);
      outY += weight * (m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13]);
      outZ +=
        weight * (m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14]);
    }
    target[offset] = outX;
    target[offset + 1] = outY;
    target[offset + 2] = outZ;
    return target;
  }

  /**
   * Turns a world rotation for one joint into the bone-frame axis-angle that
   * `rotations` stores. The joint's parent must already be up to date.
   */
  setJointWorldRotation(joint, rotation) {
    const {jointRotations, jointParents, boneFrames, rotations} = this;
    const parent = jointParents[joint];
    const local = this._localRotation;
    if (parent < 0) {
      for (let k = 0; k < 9; ++k) local[k] = rotation[k];
    } else {
      multiplyTransposed(local, jointRotations, parent * 9, rotation);
    }
    const [x, y, z] = matrixToAxisAngle(local);
    const f = joint * 9;
    for (let k = 0; k < 3; ++k) {
      rotations[joint * 3 + k] =
        boneFrames[f + k] * x +
        boneFrames[f + 3 + k] * y +
        boneFrames[f + 6 + k] * z;
    }
    // Children solved next can rely on this joint without a full update.
    for (let k = 0; k < 9; ++k) jointRotations[f + k] = rotation[k];
  }

  _updateBindJoints() {
    const {bindJoints, identity, jointIdentityBasis} = this;
    const size = this.jointCount * 3;
    bindJoints.set(this.templateJoints);
    for (let k = 0; k < identity.length; ++k) {
      const coefficient = identity[k];
      if (coefficient === 0) continue;
      const offset = k * size;
      for (let i = 0; i < size; ++i) {
        bindJoints[i] += coefficient * jointIdentityBasis[offset + i];
      }
    }
  }

  _writeSkinMatrix(d) {
    const {boneFrames, bindJoints, jointRotations, jointPositions} = this;
    const joint = this.rigJoints[d];
    const driver = this.rigTwistDrivers[d];
    const j3 = joint * 3;
    const j9 = joint * 9;
    const r = this._rigRotation;
    if (driver < 0) {
      for (let k = 0; k < 9; ++k) r[k] = jointRotations[j9 + k];
    } else {
      // A helper keeps a fraction of its driver's twist about the bone. When it
      // hangs off the driver itself, that joint has already applied all of it.
      const ax = boneFrames[j9 + TWIST_AXIS];
      const ay = boneFrames[j9 + 3 + TWIST_AXIS];
      const az = boneFrames[j9 + 6 + TWIST_AXIS];
      const angle =
        (this.rigTwistFractions[d] - (driver === joint ? 1 : 0)) *
        twistAngle(this._worldAxisAngles, driver * 3, ax, ay, az);
      const twist = this._twistRotation;
      axisAngleToMatrix(twist, 0, ax * angle, ay * angle, az * angle);
      multiplyMatrices(r, 0, jointRotations, j9, twist, 0);
    }
    const x = bindJoints[j3];
    const y = bindJoints[j3 + 1];
    const z = bindJoints[j3 + 2];
    const m = this.skinMatrices;
    const o = d * 16;
    for (let k = 0; k < 3; ++k) {
      const row = k * 3;
      m[o + k] = r[row];
      m[o + 4 + k] = r[row + 1];
      m[o + 8 + k] = r[row + 2];
      m[o + 12 + k] =
        jointPositions[j3 + k] - (r[row] * x + r[row + 1] * y + r[row + 2] * z);
    }
    m[o + 15] = 1;
  }

  /**
   * Finds every vertex whose position or normal an expression can change, and
   * the triangles those normals depend on.
   */
  _indexFace() {
    const triangles = this.visibleTriangles;
    const grow = (inside) => {
      const touched = new Uint8Array(this.vertexCount);
      const kept = [];
      for (let i = 0; i < triangles.length; i += 3) {
        const [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]];
        if (!inside[a] && !inside[b] && !inside[c]) continue;
        touched[a] = touched[b] = touched[c] = 1;
        kept.push(a, b, c);
      }
      return {touched, kept};
    };
    const moved = new Uint8Array(this.vertexCount);
    for (const index of this.expressionBasis.indices) moved[index] = 1;
    const {touched} = grow(moved);
    const faceVertices = [];
    for (let v = 0; v < this.vertexCount; v++) {
      if (moved[v]) touched[v] = 1;
      if (touched[v]) faceVertices.push(v);
    }
    /** Model vertices that `updateExpression` rewrites. */
    this.faceVertices = Uint16Array.from(faceVertices);
    this._faceTriangles = Uint16Array.from(grow(touched).kept);
    this._faceScratch = new Float32Array(this.vertexCount * 3);
  }

  /**
   * Keeps the four largest influences per vertex. Only 544 of the 37,105
   * vertices have a fifth, and it never weighs more than 2%.
   */
  _decodeSkinning(data) {
    const joints = decode(data.sparseSkinJoints, Uint8Array);
    const weights = decode(data.sparseSkinWeights, Float32Array);
    expectLength(weights, this.vertexCount * DATA_INFLUENCES, 'skin weights');
    /** Joint index per influence, four per model vertex. */
    this.skinIndices = new Uint8Array(this.vertexCount * GPU_INFLUENCES);
    /** Weight per influence as a fraction of 65535, four per model vertex. */
    this.skinWeights = new Uint16Array(this.vertexCount * GPU_INFLUENCES);
    for (let v = 0; v < this.vertexCount; v++) {
      const from = v * DATA_INFLUENCES;
      const to = v * GPU_INFLUENCES;
      let sum = 0;
      for (let k = 0; k < GPU_INFLUENCES; ++k) sum += weights[from + k];
      let rest = 65535;
      for (let k = GPU_INFLUENCES - 1; k > 0; k--) {
        const weight = Math.round((weights[from + k] / sum) * 65535);
        this.skinIndices[to + k] = weight ? joints[from + k] : 0;
        this.skinWeights[to + k] = weight;
        rest -= weight;
      }
      this.skinIndices[to] = joints[from];
      this.skinWeights[to] = rest;
    }
  }
}

// ------------------------------------------------------------------ decoding

async function readText(response, onProgress) {
  // The length header counts compressed bytes while the stream yields
  // decompressed ones, so progress is measured against the known file size.
  const expected = 15_005_218;
  if (!response.body || !onProgress) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let received = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    received += value.byteLength;
    parts.push(decoder.decode(value, {stream: true}));
    onProgress(Math.min(received / expected, 1));
  }
  parts.push(decoder.decode());
  return parts.join('');
}

function decode(base64, TypedArray) {
  let bytes;
  if (Uint8Array.fromBase64) {
    bytes = Uint8Array.fromBase64(base64);
  } else {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i);
  }
  return new TypedArray(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength / TypedArray.BYTES_PER_ELEMENT
  );
}

function decodeBasis({counts, scales, indices, deltas}) {
  const offsets = [0];
  for (const count of counts) offsets.push(offsets.at(-1) + count);
  const basis = {
    count: counts.length,
    offsets,
    scales,
    indices: decode(indices, Uint16Array),
    deltas: decode(deltas, Int16Array),
  };
  expectLength(basis.indices, offsets.at(-1), 'basis indices');
  expectLength(basis.deltas, offsets.at(-1) * 3, 'basis offsets');
  return basis;
}

function expectLength(array, length, label) {
  if (array.length !== length) {
    throw new Error(
      `The body model has ${array.length} values for its ${label}, not ${length}.`
    );
  }
}

// ------------------------------------------------------------------- vertices

function accumulate(target, basis, coefficients) {
  for (let k = 0; k < basis.count; ++k) {
    if (coefficients[k] !== 0) addComponent(target, basis, k, coefficients[k]);
  }
}

function addComponent(target, basis, component, coefficient) {
  const {indices, deltas, offsets, scales} = basis;
  const scale = coefficient * scales[component];
  const end = offsets[component + 1];
  for (let i = offsets[component], d = i * 3; i < end; ++i, d += 3) {
    const v = indices[i] * 3;
    target[v] += scale * deltas[d];
    target[v + 1] += scale * deltas[d + 1];
    target[v + 2] += scale * deltas[d + 2];
  }
}

function lerpArrays(target, from, to, t) {
  for (let i = 0; i < target.length; ++i) {
    target[i] = from[i] + (to[i] - from[i]) * t;
  }
}

/**
 * Area-weighted vertex normals. With `vertices`, only those are rewritten;
 * `scratch` then collects the sums, so neighbours keep the normals they have.
 */
export function computeNormals(
  normals,
  positions,
  triangles,
  vertices,
  scratch = normals
) {
  if (vertices) {
    for (let i = 0; i < triangles.length; ++i) {
      const v = triangles[i] * 3;
      scratch[v] = scratch[v + 1] = scratch[v + 2] = 0;
    }
  } else {
    scratch.fill(0);
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 3;
    const b = triangles[i + 1] * 3;
    const c = triangles[i + 2] * 3;
    const ax = positions[a];
    const ay = positions[a + 1];
    const az = positions[a + 2];
    const ux = positions[b] - ax;
    const uy = positions[b + 1] - ay;
    const uz = positions[b + 2] - az;
    const vx = positions[c] - ax;
    const vy = positions[c + 1] - ay;
    const vz = positions[c + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    scratch[a] += nx;
    scratch[a + 1] += ny;
    scratch[a + 2] += nz;
    scratch[b] += nx;
    scratch[b + 1] += ny;
    scratch[b + 2] += nz;
    scratch[c] += nx;
    scratch[c + 1] += ny;
    scratch[c + 2] += nz;
  }
  const count = vertices ? vertices.length : normals.length / 3;
  for (let i = 0; i < count; ++i) {
    const v = (vertices ? vertices[i] : i) * 3;
    const x = scratch[v];
    const y = scratch[v + 1];
    const z = scratch[v + 2];
    const length = Math.sqrt(x * x + y * y + z * z) || 1;
    normals[v] = x / length;
    normals[v + 1] = y / length;
    normals[v + 2] = z / length;
  }
}

// ------------------------------------------------------------------ rotations
// Matrices are row-major 3x3 blocks inside larger arrays.

export function axisAngleToMatrix(out, o, x, y, z) {
  const angle = Math.hypot(x, y, z);
  if (angle < 1e-8) {
    for (let k = 0; k < 9; ++k) out[o + k] = k % 4 === 0 ? 1 : 0;
    return out;
  }
  const kx = x / angle;
  const ky = y / angle;
  const kz = z / angle;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const t = 1 - c;
  out[o] = c + t * kx * kx;
  out[o + 1] = t * kx * ky - s * kz;
  out[o + 2] = t * kx * kz + s * ky;
  out[o + 3] = t * kx * ky + s * kz;
  out[o + 4] = c + t * ky * ky;
  out[o + 5] = t * ky * kz - s * kx;
  out[o + 6] = t * kx * kz - s * ky;
  out[o + 7] = t * ky * kz + s * kx;
  out[o + 8] = c + t * kz * kz;
  return out;
}

/** Inverse of `axisAngleToMatrix`, stable up to a half turn. */
export function matrixToAxisAngle(m) {
  const x = m[7] - m[5];
  const y = m[2] - m[6];
  const z = m[3] - m[1];
  const sin = Math.hypot(x, y, z) / 2;
  const cos = (m[0] + m[4] + m[8] - 1) / 2;
  const angle = Math.atan2(sin, cos);
  if (sin > 1e-6) {
    const scale = angle / (2 * sin);
    return [x * scale, y * scale, z * scale];
  }
  if (cos > 0) return [x / 2, y / 2, z / 2];
  // At a half turn the axis survives only in the symmetric part.
  const axis = [m[0], m[4], m[8]].map((d) => Math.sqrt(Math.max(d + 1, 0) / 2));
  if (m[1] < 0) axis[1] = -axis[1];
  if (m[2] < 0) axis[2] = -axis[2];
  return axis.map((component) => component * angle);
}

function multiplyMatrices(out, o, a, ao, b, bo) {
  for (let r = 0; r < 3; r++) {
    const row = ao + r * 3;
    const x = a[row];
    const y = a[row + 1];
    const z = a[row + 2];
    for (let c = 0; c < 3; c++) {
      out[o + r * 3 + c] =
        x * b[bo + c] + y * b[bo + 3 + c] + z * b[bo + 6 + c];
    }
  }
}

/** out = transpose(a) * b, which undoes a parent rotation. */
function multiplyTransposed(out, a, ao, b) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[ao + r] * b[c] + a[ao + 3 + r] * b[3 + c] + a[ao + 6 + r] * b[6 + c];
    }
  }
}

function rotateByMatrix(out, o, m, mo, v, vo) {
  const x = v[vo];
  const y = v[vo + 1];
  const z = v[vo + 2];
  out[o] = m[mo] * x + m[mo + 1] * y + m[mo + 2] * z;
  out[o + 1] = m[mo + 3] * x + m[mo + 4] * y + m[mo + 5] * z;
  out[o + 2] = m[mo + 6] * x + m[mo + 7] * y + m[mo + 8] * z;
}

/** Rotation about one axis left over after removing the swing. */
function twistAngle(axisAngles, o, ax, ay, az) {
  const x = axisAngles[o];
  const y = axisAngles[o + 1];
  const z = axisAngles[o + 2];
  const half = Math.hypot(x, y, z) / 2;
  const real = Math.cos(half);
  const scale = half < 1e-6 ? 0.5 : Math.sin(half) / (2 * half);
  const along = scale * (x * ax + y * ay + z * az);
  return 2 * Math.atan2(real < 0 ? -along : along, Math.abs(real));
}
