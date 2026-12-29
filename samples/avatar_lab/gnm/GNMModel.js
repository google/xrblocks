/**
 * GNMModel.js — JavaScript port of the GNM (Generative aNthropometric Model)
 * head forward function, mirroring gnm/shape/gnm_common.py:
 *
 *   bind  = template + identity_basis^T id + expression_basis^T expr
 *   joints = template_joints + joint_identity_basis^T id
 *   world = LinearBlendSkinning(bind + pose_correctives, FK(joints, rotations))
 *
 * The model data is read from a 'GNMW' container produced by
 * tools/export_gnm_web.py. The large PCA bases are int8-quantized with one
 * float32 scale per component; coefficients fold the scale in at accumulation
 * time so dequantization is free.
 *
 * Every stage is cached and runs again only when its input changed: the sums
 * over the bases, the unposed face, and the vertices and normals of each
 * separate piece of the mesh.
 *
 * This file is dependency-free (typed arrays only) so it runs in Node for
 * verification as well as in the browser.
 */

const MAGIC = 0x474e4d57; // 'GNMW'
const EPSILON = 1e-8;
// Full re-accumulation after this many incremental slider updates bounds
// float32 drift.
const MAX_INCREMENTAL_UPDATES = 2000;
// Basis components are summed in blocks of this many floats (32 vertices).
const BLOCK_SIZE = 96;
// Two stretches of vertices this close go to the GPU in one upload.
const MAX_SPAN_GAP = 32;

const DTYPE_CTORS = {
  float32: Float32Array,
  int8: Int8Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
  int32: Int32Array,
};

/** Parses a GNMW container buffer into {meta, sections}. */
export function parseContainer(buffer) {
  const view = new DataView(buffer);
  const magic =
    (view.getUint8(0) << 24) |
    (view.getUint8(1) << 16) |
    (view.getUint8(2) << 8) |
    view.getUint8(3);
  if (magic !== MAGIC) {
    throw new Error('Not a GNMW container.');
  }
  const version = view.getUint32(4, true);
  if (version !== 1) {
    throw new Error(`Unsupported GNMW version ${version}.`);
  }
  const headerLength = view.getUint32(8, true);
  const headerText = new TextDecoder().decode(
    new Uint8Array(buffer, 12, headerLength)
  );
  const header = JSON.parse(headerText);
  const base = 12 + headerLength;
  const sections = {};
  for (const section of header.sections) {
    const Ctor = DTYPE_CTORS[section.dtype];
    sections[section.name] = new Ctor(
      buffer,
      base + section.offset,
      section.byteLength / Ctor.BYTES_PER_ELEMENT
    );
  }
  return {meta: header.meta, sections};
}

/** Fetches a URL into an ArrayBuffer, reporting streaming progress. */
export async function fetchWithProgress(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  const total = Number(response.headers.get('Content-Length')) || 0;
  if (!response.body || !total) {
    return await response.arrayBuffer();
  }
  const reader = response.body.getReader();
  const data = new Uint8Array(total);
  let received = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (received + value.length > total) {
      // Content-Length lied (e.g. proxy); fall back to chunk list.
      const chunks = [data.subarray(0, received), value];
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        chunks.push(next.value);
      }
      const length = chunks.reduce((n, c) => n + c.length, 0);
      const out = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out.buffer;
    }
    data.set(value, received);
    received += value.length;
    if (onProgress) onProgress(received / total);
  }
  return data.buffer.byteLength === received
    ? data.buffer
    : data.slice(0, received).buffer;
}

/** Rodrigues' formula matching gnm_common.axis_angle_to_rotation_matrix. */
export function axisAngleToMatrix(x, y, z, out, offset = 0) {
  const normSquared = x * x + y * y + z * z;
  const angle = Math.sqrt(Math.max(normSquared, EPSILON));
  const ax = x / angle;
  const ay = y / angle;
  const az = z / angle;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const t = 1 - c;
  out[offset + 0] = c + t * ax * ax;
  out[offset + 1] = t * ax * ay - s * az;
  out[offset + 2] = t * ax * az + s * ay;
  out[offset + 3] = t * ax * ay + s * az;
  out[offset + 4] = c + t * ay * ay;
  out[offset + 5] = t * ay * az - s * ax;
  out[offset + 6] = t * ax * az - s * ay;
  out[offset + 7] = t * ay * az + s * ax;
  out[offset + 8] = c + t * az * az;
}

/**
 * One int8 PCA basis: `rowLength` values per component, one scale each.
 *
 * Most components shape only part of the head, and 81% of the expression basis
 * is zeros. The basis therefore notes which blocks of each component hold
 * anything, and sums skip the rest. What remains is added four components at a
 * time, so the running sum is read and written a quarter as often.
 */
class LinearBasis {
  constructor(values, scales, rowLength) {
    this.scales = scales;
    this.rowLength = rowLength;
    this.numBlocks = Math.ceil(rowLength / BLOCK_SIZE);
    this._rows = Array.from(scales, (_, k) =>
      values.subarray(k * rowLength, (k + 1) * rowLength)
    );
    this._blocksInUse = this._rows.map((row) => this._findBlocksInUse(row));
    this._factors = new Float64Array(scales.length);
    this._active = new Uint16Array(scales.length);
    this._selected = new Uint16Array(scales.length);
  }

  /** Returns a flag per block: 1 if the component has anything in it. */
  _findBlocksInUse(row) {
    const flags = new Uint8Array(this.numBlocks);
    for (let b = 0; b < this.numBlocks; ++b) {
      const end = Math.min((b + 1) * BLOCK_SIZE, this.rowLength);
      let j = b * BLOCK_SIZE;
      while (j < end && row[j] === 0) ++j;
      flags[b] = j < end ? 1 : 0;
    }
    return flags;
  }

  /** Adds `amount` of component `k` to `sum`. */
  add(sum, k, amount) {
    const row = this._rows[k];
    const inUse = this._blocksInUse[k];
    const factor = amount * this.scales[k];
    for (let b = 0; b < this.numBlocks; ++b) {
      if (inUse[b] === 0) continue;
      const end = Math.min((b + 1) * BLOCK_SIZE, this.rowLength);
      for (let j = b * BLOCK_SIZE; j < end; ++j) sum[j] += row[j] * factor;
    }
  }

  /** Sets `sum` to all components weighted by `coefficients`. */
  accumulate(sum, coefficients) {
    const rows = this._rows;
    const factors = this._factors;
    const active = this._active;
    const selected = this._selected;
    let numActive = 0;
    for (let k = 0; k < coefficients.length; ++k) {
      if (coefficients[k] === 0) continue;
      factors[k] = coefficients[k] * this.scales[k];
      active[numActive++] = k;
    }

    sum.fill(0);
    for (let b = 0; b < this.numBlocks; ++b) {
      const start = b * BLOCK_SIZE;
      const end = Math.min(start + BLOCK_SIZE, this.rowLength);
      let count = 0;
      for (let i = 0; i < numActive; ++i) {
        const k = active[i];
        if (this._blocksInUse[k][b] !== 0) selected[count++] = k;
      }
      let i = 0;
      for (; i + 3 < count; i += 4) {
        const row0 = rows[selected[i]];
        const row1 = rows[selected[i + 1]];
        const row2 = rows[selected[i + 2]];
        const row3 = rows[selected[i + 3]];
        const factor0 = factors[selected[i]];
        const factor1 = factors[selected[i + 1]];
        const factor2 = factors[selected[i + 2]];
        const factor3 = factors[selected[i + 3]];
        for (let j = start; j < end; ++j) {
          sum[j] +=
            row0[j] * factor0 +
            row1[j] * factor1 +
            row2[j] * factor2 +
            row3[j] * factor3;
        }
      }
      for (; i < count; ++i) {
        const row = rows[selected[i]];
        const factor = factors[selected[i]];
        for (let j = start; j < end; ++j) sum[j] += row[j] * factor;
      }
    }
  }
}

export class GNMHeadModel {
  constructor(meta, sections) {
    this.meta = meta;
    this.numVertices = meta.numVertices;
    this.numJoints = meta.numJoints;
    this.identityDim = meta.identityDim;
    this.expressionDim = meta.expressionDim;

    this.template = sections.template;
    this.triangles = sections.triangles;
    this.quads = sections.quads;
    this.templateJoints = sections.template_joints;
    this.jointParents = sections.joint_parents;
    this.skinningWeights = sections.skinning_weights;
    this.jointIdentityBasis = sections.joint_identity_basis;
    this.identityBasis = sections.identity_basis;
    this.identityScales = sections.identity_scales;
    this.expressionBasis = sections.expression_basis;
    this.expressionScales = sections.expression_scales;
    this.componentId = sections.component_id;
    this.materialId = sections.material_id;
    this.regionId = sections.region_id;

    // UV sections are optional: containers exported before texturing existed
    // (including the ones on the CDN) simply have no texture coordinates, and
    // the viewer falls back to per-vertex colors. Seam vertices are duplicated
    // at export, so the render mesh can be larger than the model; the first
    // numVertices render vertices are the model's, in order.
    this.vertexUvs = null;
    this.uvSource = null;
    this.uvTriangles = null;
    this.hasUvs = false;
    this.numRenderVertices = this.numVertices;
    // The separate pieces of the mesh (built on first use), and what the
    // arrays last passed to `updateMesh` hold.
    this._pieces = null;
    this._mesh = {
      positions: null,
      normals: null,
      shapeVersion: -1,
      rotations: new Float32Array(this.numJoints * 9),
      translations: new Float32Array(this.numJoints * 3),
    };
    this.attachUvs(sections);
    this.landmarkIndices = sections.landmark_indices;
    this.landmarkWeights = sections.landmark_weights;

    const v3 = this.numVertices * 3;
    // Parameters.
    this.identity = new Float32Array(this.identityDim);
    this.expression = new Float32Array(this.expressionDim);
    this.rotations = new Float32Array(this.numJoints * 3);
    this.translation = new Float32Array(3);

    // Cached linear-basis sums (bind-pose displacements).
    this._idBasis = new LinearBasis(
      this.identityBasis,
      this.identityScales,
      v3
    );
    this._exprBasis = new LinearBasis(
      this.expressionBasis,
      this.expressionScales,
      v3
    );
    this._idSum = new Float32Array(v3);
    this._exprSum = new Float32Array(v3);
    this._incrementalUpdates = 0;

    // Blend states, created on first use and then reused.
    this._idBlend = null;
    this._exprBlend = null;

    // Counts changes of identity or expression. The bind pose remembers the
    // count it was computed for.
    this._shapeVersion = 0;
    this._bindVersion = -1;

    // Scratch buffers for the pose pipeline.
    this._bind = new Float32Array(v3);
    this._jointsBind = new Float32Array(this.numJoints * 3);
    this._localRot = new Float32Array(9);
    this._rotWorld = new Float32Array(this.numJoints * 9);
    this._skinTrans = new Float32Array(this.numJoints * 3);
    this.jointsWorld = new Float32Array(this.numJoints * 3);

    this.dirty = true;
  }

  static async load(url, onProgress) {
    const buffer = await fetchWithProgress(url, onProgress);
    const {meta, sections} = parseContainer(buffer);
    return new GNMHeadModel(meta, sections);
  }

  /**
   * Installs UV sections, from the model container or from a sidecar fetched
   * later. Returns whether the model now has usable texture coordinates.
   */
  attachUvs(sections) {
    const uvs = sections.vertex_uvs;
    const source = sections.uv_source;
    const triangles = sections.uv_triangles;
    if (!uvs || !source || !triangles) return this.hasUvs;
    // A sidecar built from a different GNM version would silently mismap.
    if (triangles.length !== this.triangles.length) {
      throw new Error(
        `UV data has ${triangles.length / 3} triangles, model has ` +
          `${this.triangles.length / 3}.`
      );
    }
    this.vertexUvs = uvs;
    this.uvSource = source;
    this.uvTriangles = triangles;
    this.numRenderVertices = source.length;
    this.hasUvs = true;
    this._pieces = null;
    this._mesh.positions = null;
    return true;
  }

  /** Fetches a UV sidecar written by tools/export_gnm_web.py. */
  async loadUvs(url) {
    const buffer = await fetchWithProgress(url);
    const {sections} = parseContainer(buffer);
    return this.attachUvs(sections);
  }

  // ---------------------------------------------------------------- params --

  _maybeReaccumulate() {
    if (++this._incrementalUpdates < MAX_INCREMENTAL_UPDATES) return;
    this._incrementalUpdates = 0;
    this._idBasis.accumulate(this._idSum, this.identity);
    this._exprBasis.accumulate(this._exprSum, this.expression);
  }

  _markShapeChanged() {
    ++this._shapeVersion;
    this.dirty = true;
  }

  setIdentityParam(index, value) {
    const delta = value - this.identity[index];
    if (delta === 0) return;
    this.identity[index] = value;
    this._idBasis.add(this._idSum, index, delta);
    this._maybeReaccumulate();
    this._markShapeChanged();
  }

  setExpressionParam(index, value) {
    const delta = value - this.expression[index];
    if (delta === 0) return;
    this.expression[index] = value;
    this._exprBasis.add(this._exprSum, index, delta);
    this._maybeReaccumulate();
    this._markShapeChanged();
  }

  setIdentityVector(values) {
    this.identity.set(values.subarray ? values : Float32Array.from(values));
    this._idBasis.accumulate(this._idSum, this.identity);
    if (this._idBlend) this._idBlend.active = false;
    this._markShapeChanged();
  }

  setExpressionVector(values) {
    this.expression.set(values.subarray ? values : Float32Array.from(values));
    this._exprBasis.accumulate(this._exprSum, this.expression);
    if (this._exprBlend) this._exprBlend.active = false;
    this._markShapeChanged();
  }

  resetIdentity() {
    this.setIdentityVector(new Float32Array(this.identityDim));
  }

  resetExpression() {
    this.setExpressionVector(new Float32Array(this.expressionDim));
  }

  setJointRotation(jointIndex, x, y, z) {
    this._setPose(this.rotations, jointIndex * 3, x, y, z);
  }

  setTranslation(x, y, z) {
    this._setPose(this.translation, 0, x, y, z);
  }

  /** Stores three values; an unchanged pose does not make the mesh dirty. */
  _setPose(values, offset, x, y, z) {
    if (
      values[offset] === Math.fround(x) &&
      values[offset + 1] === Math.fround(y) &&
      values[offset + 2] === Math.fround(z)
    ) {
      return;
    }
    values[offset] = x;
    values[offset + 1] = y;
    values[offset + 2] = z;
    this.dirty = true;
  }

  resetPose() {
    this.rotations.fill(0);
    this.translation.fill(0);
    this.dirty = true;
  }

  // ---------------------------------------------------------------- blends --
  // Blending exploits linearity: sum(lerp(a, b, t)) == lerp(sumA, sumB, t),
  // so a full-vector crossfade costs one lerp over V*3 floats per frame
  // instead of a (dim × V × 3) re-accumulation.

  _beginBlend(blend, basis, target, coefficients, sum) {
    blend ??= {
      active: false,
      coeffA: new Float32Array(coefficients.length),
      coeffB: new Float32Array(coefficients.length),
      sumA: new Float32Array(sum.length),
      sumB: new Float32Array(sum.length),
    };
    blend.coeffA.set(coefficients);
    blend.coeffB.set(target);
    blend.sumA.set(sum);
    basis.accumulate(blend.sumB, blend.coeffB);
    blend.active = true;
    return blend;
  }

  beginIdentityBlend(target) {
    this._idBlend = this._beginBlend(
      this._idBlend,
      this._idBasis,
      target,
      this.identity,
      this._idSum
    );
  }

  beginExpressionBlend(target) {
    this._exprBlend = this._beginBlend(
      this._exprBlend,
      this._exprBasis,
      target,
      this.expression,
      this._exprSum
    );
  }

  _applyBlend(blend, coefficients, sum, t) {
    const s = 1 - t;
    const {coeffA, coeffB, sumA, sumB} = blend;
    for (let i = 0; i < coefficients.length; ++i) {
      coefficients[i] = coeffA[i] * s + coeffB[i] * t;
    }
    for (let j = 0, n = sum.length; j < n; ++j) {
      sum[j] = sumA[j] * s + sumB[j] * t;
    }
    this._markShapeChanged();
  }

  setIdentityBlend(t) {
    if (this._idBlend?.active) {
      this._applyBlend(this._idBlend, this.identity, this._idSum, t);
    }
  }

  setExpressionBlend(t) {
    if (this._exprBlend?.active) {
      this._applyBlend(this._exprBlend, this.expression, this._exprSum, t);
    }
  }

  // --------------------------------------------------------------- forward --

  /** Refreshes the unposed vertices and joints after a change of shape. */
  _updateBind() {
    if (this._bindVersion === this._shapeVersion) return;
    this._bindVersion = this._shapeVersion;
    const bind = this._bind;
    const template = this.template;
    const idSum = this._idSum;
    const exprSum = this._exprSum;
    for (let j = 0, n = bind.length; j < n; ++j) {
      bind[j] = template[j] + idSum[j] + exprSum[j];
    }
    this._computeJointsBind();
  }

  _computeJointsBind() {
    const out = this._jointsBind;
    out.set(this.templateJoints);
    const basis = this.jointIdentityBasis;
    const stride = this.numJoints * 3;
    for (let i = 0; i < this.identityDim; ++i) {
      const c = this.identity[i];
      if (c === 0) continue;
      const offset = i * stride;
      for (let k = 0; k < stride; ++k) {
        out[k] += basis[offset + k] * c;
      }
    }
  }

  /**
   * Forward kinematics matching gnm_common.joint_transforms_world, followed
   * by the skinning-transform construction from linear_blend_skinning:
   * per joint, rotation R_world and translation t_world − R_world·j_bind.
   */
  _computeJointTransforms() {
    const J = this.numJoints;
    const joints = this._jointsBind;
    const parents = this.jointParents;
    const rotWorld = this._rotWorld;
    const localRot = this._localRot;
    const worldTrans = this.jointsWorld;

    for (let j = 0; j < J; ++j) {
      axisAngleToMatrix(
        this.rotations[j * 3],
        this.rotations[j * 3 + 1],
        this.rotations[j * 3 + 2],
        localRot,
        0
      );
      let lx, ly, lz;
      if (j === 0) {
        lx = joints[0] + this.translation[0];
        ly = joints[1] + this.translation[1];
        lz = joints[2] + this.translation[2];
        rotWorld.set(localRot, 0);
        worldTrans[0] = lx;
        worldTrans[1] = ly;
        worldTrans[2] = lz;
      } else {
        const p = parents[j];
        lx = joints[j * 3] - joints[p * 3];
        ly = joints[j * 3 + 1] - joints[p * 3 + 1];
        lz = joints[j * 3 + 2] - joints[p * 3 + 2];
        const po = p * 9;
        const jo = j * 9;
        // rotWorld[j] = rotWorld[p] * localRot
        for (let r = 0; r < 3; ++r) {
          for (let c = 0; c < 3; ++c) {
            rotWorld[jo + r * 3 + c] =
              rotWorld[po + r * 3] * localRot[c] +
              rotWorld[po + r * 3 + 1] * localRot[3 + c] +
              rotWorld[po + r * 3 + 2] * localRot[6 + c];
          }
        }
        // worldTrans[j] = rotWorld[p] * local + worldTrans[p]
        worldTrans[j * 3] =
          rotWorld[po] * lx +
          rotWorld[po + 1] * ly +
          rotWorld[po + 2] * lz +
          worldTrans[p * 3];
        worldTrans[j * 3 + 1] =
          rotWorld[po + 3] * lx +
          rotWorld[po + 4] * ly +
          rotWorld[po + 5] * lz +
          worldTrans[p * 3 + 1];
        worldTrans[j * 3 + 2] =
          rotWorld[po + 6] * lx +
          rotWorld[po + 7] * ly +
          rotWorld[po + 8] * lz +
          worldTrans[p * 3 + 2];
      }
    }

    // Skinning translation: t_world − R_world · j_bind.
    const skinTrans = this._skinTrans;
    for (let j = 0; j < J; ++j) {
      const jo = j * 9;
      const bx = joints[j * 3];
      const by = joints[j * 3 + 1];
      const bz = joints[j * 3 + 2];
      skinTrans[j * 3] =
        worldTrans[j * 3] -
        (rotWorld[jo] * bx + rotWorld[jo + 1] * by + rotWorld[jo + 2] * bz);
      skinTrans[j * 3 + 1] =
        worldTrans[j * 3 + 1] -
        (rotWorld[jo + 3] * bx + rotWorld[jo + 4] * by + rotWorld[jo + 5] * bz);
      skinTrans[j * 3 + 2] =
        worldTrans[j * 3 + 2] -
        (rotWorld[jo + 6] * bx + rotWorld[jo + 7] * by + rotWorld[jo + 8] * bz);
    }
  }

  /**
   * Splits the mesh into its separate pieces: skin, eyes, teeth and tongue.
   *
   * Pieces share no faces, so each can be refreshed without the others. Within
   * a piece the vertices are grouped by the joints that move them: most follow
   * a single joint, and only the neck blends two.
   */
  _buildPieces() {
    const V = this.numVertices;
    const weights = this.skinningWeights;
    const pieces = this.meta.componentNames.map(() => ({
      joints: 0, // Bit j is set when joint j moves the piece.
      vertices: [],
      groups: new Map(),
      quads: [],
      copies: [],
    }));
    for (let v = 0; v < V; ++v) {
      const piece = pieces[this.componentId[v]];
      let joints = 0;
      for (let j = 0; j < this.numJoints; ++j) {
        if (weights[j * V + v] !== 0) joints |= 1 << j;
      }
      piece.joints |= joints;
      piece.vertices.push(v);
      if (!piece.groups.has(joints)) piece.groups.set(joints, []);
      piece.groups.get(joints).push(v);
    }
    for (let q = 0; q < this.quads.length; q += 4) {
      const piece = pieces[this.componentId[this.quads[q]]];
      for (let k = 0; k < 4; ++k) piece.quads.push(this.quads[q + k]);
    }
    for (let v = V; v < this.numRenderVertices; ++v) {
      pieces[this.componentId[this.uvSource[v]]].copies.push(v);
    }

    return pieces.map(({joints, vertices, groups, quads, copies}) => ({
      joints,
      vertices: Uint16Array.from(vertices),
      quads: Uint16Array.from(quads),
      copies: Uint16Array.from(copies),
      spans: [...toSpans(vertices), ...toSpans(copies)],
      groups: Array.from(groups, ([mask, list]) => {
        const influences = [];
        for (let j = 0; j < this.numJoints; ++j) {
          if (!(mask & (1 << j))) continue;
          const row = Float32Array.from(list, (v) => weights[j * V + v]);
          influences.push({joint: j, weights: row});
        }
        return {vertices: Uint16Array.from(list), influences};
      }),
    }));
  }

  /** Linear blend skinning for one piece of the mesh. */
  _skinPiece(piece, out) {
    const bind = this._bind;
    for (const {vertices, influences} of piece.groups) {
      for (let k = 0; k < influences.length; ++k) {
        const {joint, weights} = influences[k];
        const [r0, r1, r2, r3, r4, r5, r6, r7, r8] = this._rotWorld.subarray(
          joint * 9,
          joint * 9 + 9
        );
        const tx = this._skinTrans[joint * 3];
        const ty = this._skinTrans[joint * 3 + 1];
        const tz = this._skinTrans[joint * 3 + 2];
        const adds = k > 0; // The first joint overwrites, later ones add.
        for (let i = 0; i < vertices.length; ++i) {
          const o = vertices[i] * 3;
          const w = weights[i];
          const x = bind[o];
          const y = bind[o + 1];
          const z = bind[o + 2];
          out[o] = (adds ? out[o] : 0) + w * (r0 * x + r1 * y + r2 * z + tx);
          out[o + 1] =
            (adds ? out[o + 1] : 0) + w * (r3 * x + r4 * y + r5 * z + ty);
          out[o + 2] =
            (adds ? out[o + 2] : 0) + w * (r6 * x + r7 * y + r8 * z + tz);
        }
      }
    }
    this._copySeams(piece, out);
  }

  /** Seam duplicates ride along with the vertex they were split from. */
  _copySeams(piece, out) {
    if (out.length < this.numRenderVertices * 3) return;
    for (const v of piece.copies) {
      const source = this.uvSource[v] * 3;
      out[v * 3] = out[source];
      out[v * 3 + 1] = out[source + 1];
      out[v * 3 + 2] = out[source + 2];
    }
  }

  /**
   * Smooth, area-weighted normals for one piece of the mesh.
   *
   * Matches three.js's computeVertexNormals on the model's own topology, where
   * each quad abcd is drawn as the triangles abc and acd. The texture seams do
   * not cut that topology, so both sides of a seam get the same normal and no
   * crease shows down the back of the head.
   */
  _computePieceNormals(piece, positions, normals) {
    const {vertices, quads} = piece;
    for (let i = 0; i < vertices.length; ++i) {
      const o = vertices[i] * 3;
      normals[o] = normals[o + 1] = normals[o + 2] = 0;
    }
    for (let q = 0; q < quads.length; q += 4) {
      const a = quads[q] * 3;
      const b = quads[q + 1] * 3;
      const c = quads[q + 2] * 3;
      const d = quads[q + 3] * 3;
      const ax = positions[a];
      const ay = positions[a + 1];
      const az = positions[a + 2];
      const bx = positions[b] - ax;
      const by = positions[b + 1] - ay;
      const bz = positions[b + 2] - az;
      const cx = positions[c] - ax;
      const cy = positions[c + 1] - ay;
      const cz = positions[c + 2] - az;
      const dx = positions[d] - ax;
      const dy = positions[d + 1] - ay;
      const dz = positions[d + 2] - az;
      // Twice the area vectors of abc and acd.
      const ux = by * cz - bz * cy;
      const uy = bz * cx - bx * cz;
      const uz = bx * cy - by * cx;
      const vx = cy * dz - cz * dy;
      const vy = cz * dx - cx * dz;
      const vz = cx * dy - cy * dx;
      normals[a] += ux + vx;
      normals[a + 1] += uy + vy;
      normals[a + 2] += uz + vz;
      normals[b] += ux;
      normals[b + 1] += uy;
      normals[b + 2] += uz;
      normals[c] += ux + vx;
      normals[c + 1] += uy + vy;
      normals[c + 2] += uz + vz;
      normals[d] += vx;
      normals[d + 1] += vy;
      normals[d + 2] += vz;
    }
    for (let i = 0; i < vertices.length; ++i) {
      const o = vertices[i] * 3;
      const x = normals[o];
      const y = normals[o + 1];
      const z = normals[o + 2];
      const scale = 1 / Math.sqrt(x * x + y * y + z * z || 1);
      normals[o] = x * scale;
      normals[o + 1] = y * scale;
      normals[o + 2] = z * scale;
    }
    this._copySeams(piece, normals);
  }

  /**
   * Runs the full forward pass and writes world-space vertices into `out`
   * (Float32Array of length numVertices*3). Also refreshes `jointsWorld`.
   */
  computeVertices(out) {
    this._updateBind();
    this._computeJointTransforms();
    this._pieces ??= this._buildPieces();
    for (const piece of this._pieces) this._skinPiece(piece, out);
    this.dirty = false;
  }

  /**
   * Brings a render mesh up to date by refreshing only the pieces that changed
   * since the last call with the same arrays.
   *
   * A piece changes with the shape of the face or with the joints that move
   * it, so eyes that follow the viewer cost two eyeballs, not a whole head.
   *
   * @param {!Float32Array} positions Render vertices (numRenderVertices * 3).
   * @param {!Float32Array} normals Render normals, the same length.
   * @return {!Array<{start: number, count: number}>} The spans of both arrays
   *     that were rewritten, for BufferAttribute.addUpdateRange.
   */
  updateMesh(positions, normals) {
    this._updateBind();
    this._computeJointTransforms();
    this._pieces ??= this._buildPieces();

    const mesh = this._mesh;
    const isStale =
      mesh.positions !== positions ||
      mesh.normals !== normals ||
      mesh.shapeVersion !== this._shapeVersion;
    let movedJoints = 0;
    for (let j = 0; j < this.numJoints; ++j) {
      let moved = false;
      for (let k = j * 9; k < j * 9 + 9; ++k) {
        moved ||= this._rotWorld[k] !== mesh.rotations[k];
      }
      for (let k = j * 3; k < j * 3 + 3; ++k) {
        moved ||= this._skinTrans[k] !== mesh.translations[k];
      }
      if (moved) movedJoints |= 1 << j;
    }

    const spans = [];
    for (const piece of this._pieces) {
      if (!isStale && !(piece.joints & movedJoints)) continue;
      this._skinPiece(piece, positions);
      this._computePieceNormals(piece, positions, normals);
      spans.push(...piece.spans);
    }

    mesh.positions = positions;
    mesh.normals = normals;
    mesh.shapeVersion = this._shapeVersion;
    mesh.rotations.set(this._rotWorld);
    mesh.translations.set(this._skinTrans);
    this.dirty = false;
    return spans;
  }

  /** Barycentric landmark extraction (68 × 3 vertices/weights). */
  computeLandmarks(vertices, out) {
    const indices = this.landmarkIndices;
    const weights = this.landmarkWeights;
    const count = indices.length / 3;
    for (let l = 0; l < count; ++l) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (let k = 0; k < 3; ++k) {
        const vi = indices[l * 3 + k] * 3;
        const w = weights[l * 3 + k];
        x += vertices[vi] * w;
        y += vertices[vi + 1] * w;
        z += vertices[vi + 2] * w;
      }
      out[l * 3] = x;
      out[l * 3 + 1] = y;
      out[l * 3 + 2] = z;
    }
    return count;
  }

  /** World-space rotation frame (row-major 3x3) of a joint after FK. */
  getJointWorldRotation(jointIndex) {
    return this._rotWorld.subarray(jointIndex * 9, jointIndex * 9 + 9);
  }
}

/** The stretches of a vertex buffer that hold these vertices, in floats. */
function toSpans(sortedVertices) {
  const spans = [];
  for (const v of sortedVertices) {
    const last = spans.at(-1);
    if (last && v * 3 - (last.start + last.count) <= MAX_SPAN_GAP * 3) {
      last.count = (v + 1) * 3 - last.start;
    } else {
      spans.push({start: v * 3, count: 3});
    }
  }
  return spans;
}
