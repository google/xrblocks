import * as THREE from 'three';

const POSITION_QUANTIZE_SCALE = 1e5;
const NORMAL_EPSILON = 1e-6;
const PALM_ANCHOR_BONES = [
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'index-finger-metacarpal',
] as const;

export interface StylizedHandGeometries {
  /** Geometry view for depth pre-pass and infill passes (includes `aWristFade` when enabled). */
  infillGeometry: THREE.BufferGeometry;
  /** Geometry view for the inverted-hull outline pass (welded smooth `normal` plus optional `aWristFade`). */
  outlineGeometry: THREE.BufferGeometry;
}

const geometryCache = new WeakMap<
  THREE.BufferGeometry,
  Map<string, StylizedHandGeometries>
>();

const scratchMatrix = new THREE.Matrix4();
const scratchWristPos = new THREE.Vector3();
const scratchPalmPos = new THREE.Vector3();
const scratchAxis = new THREE.Vector3();
const scratchVertex = new THREE.Vector3();
const scratchEdgeA = new THREE.Vector3();
const scratchEdgeB = new THREE.Vector3();
const scratchFaceNormal = new THREE.Vector3();

function computeFallbackNormals(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  index: THREE.BufferAttribute | null
): Float32Array {
  const normals = new Float32Array(position.count * 3);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  const accumulateTriangle = (i0: number, i1: number, i2: number) => {
    vA.fromBufferAttribute(position, i0);
    vB.fromBufferAttribute(position, i1);
    vC.fromBufferAttribute(position, i2);
    scratchEdgeA.subVectors(vC, vB);
    scratchEdgeB.subVectors(vA, vB);
    scratchFaceNormal.crossVectors(scratchEdgeA, scratchEdgeB);
    for (const idx of [i0, i1, i2]) {
      normals[idx * 3] += scratchFaceNormal.x;
      normals[idx * 3 + 1] += scratchFaceNormal.y;
      normals[idx * 3 + 2] += scratchFaceNormal.z;
    }
  };

  if (index) {
    for (let i = 0; i + 2 < index.count; i += 3) {
      accumulateTriangle(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    }
  } else {
    for (let i = 0; i + 2 < position.count; i += 3) {
      accumulateTriangle(i, i + 1, i + 2);
    }
  }

  for (let i = 0; i < position.count; i++) {
    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > NORMAL_EPSILON) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    }
  }

  return normals;
}

/**
 * Welds normals across vertices sharing the same quantized bind-pose position
 * so inverted-hull extrusion does not split UV seams.
 */
export function computeSmoothNormals(
  source: THREE.BufferGeometry
): THREE.Float32BufferAttribute {
  const position = source.getAttribute('position');
  if (!position) {
    return new THREE.Float32BufferAttribute(new Float32Array(0), 3);
  }

  const count = position.count;
  const sourceNormal = source.getAttribute('normal');
  const fallbackNormals = sourceNormal
    ? undefined
    : computeFallbackNormals(position, source.getIndex());

  const buckets = new Map<string, [number, number, number]>();
  const keys = new Array<string>(count);

  for (let i = 0; i < count; i++) {
    const px = Math.round(position.getX(i) * POSITION_QUANTIZE_SCALE);
    const py = Math.round(position.getY(i) * POSITION_QUANTIZE_SCALE);
    const pz = Math.round(position.getZ(i) * POSITION_QUANTIZE_SCALE);
    const key = `${px},${py},${pz}`;
    keys[i] = key;

    const nx = sourceNormal ? sourceNormal.getX(i) : fallbackNormals![i * 3];
    const ny = sourceNormal
      ? sourceNormal.getY(i)
      : fallbackNormals![i * 3 + 1];
    const nz = sourceNormal
      ? sourceNormal.getZ(i)
      : fallbackNormals![i * 3 + 2];

    const sum = buckets.get(key);
    if (sum) {
      sum[0] += nx;
      sum[1] += ny;
      sum[2] += nz;
    } else {
      buckets.set(key, [nx, ny, nz]);
    }
  }

  const smooth = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const sum = buckets.get(keys[i])!;
    const len = Math.hypot(sum[0], sum[1], sum[2]);
    if (len > NORMAL_EPSILON) {
      smooth[i * 3] = sum[0] / len;
      smooth[i * 3 + 1] = sum[1] / len;
      smooth[i * 3 + 2] = sum[2] / len;
    } else {
      const nx = sourceNormal ? sourceNormal.getX(i) : fallbackNormals![i * 3];
      const ny = sourceNormal
        ? sourceNormal.getY(i)
        : fallbackNormals![i * 3 + 1];
      const nz = sourceNormal
        ? sourceNormal.getZ(i)
        : fallbackNormals![i * 3 + 2];
      const origLen = Math.hypot(nx, ny, nz);
      if (origLen > NORMAL_EPSILON) {
        smooth[i * 3] = nx / origLen;
        smooth[i * 3 + 1] = ny / origLen;
        smooth[i * 3 + 2] = nz / origLen;
      }
    }
  }

  return new THREE.Float32BufferAttribute(smooth, 3);
}

function getBindPoseBonePosition(
  skeleton: THREE.Skeleton,
  boneIndex: number,
  bindMatrixInverse: THREE.Matrix4 | undefined,
  out: THREE.Vector3
): boolean {
  const inverse = skeleton.boneInverses[boneIndex];
  if (inverse) {
    scratchMatrix.copy(inverse).invert();
    if (bindMatrixInverse) {
      scratchMatrix.premultiply(bindMatrixInverse);
    }
    out.setFromMatrixPosition(scratchMatrix);
    return true;
  }
  const bone = skeleton.bones[boneIndex];
  if (!bone) return false;
  bone.updateWorldMatrix(true, false);
  scratchMatrix.copy(bone.matrixWorld);
  if (bindMatrixInverse) {
    scratchMatrix.premultiply(bindMatrixInverse);
  }
  out.setFromMatrixPosition(scratchMatrix);
  return true;
}

/**
 * Computes a per-vertex fade weight in `[0, 1]` that smoothly dissolves the
 * open wrist cuff edge over `wristFadeLength` meters along the wrist-to-palm
 * axis in bind-pose space.
 */
export function computeWristFadeAttribute(
  source: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  bindMatrixInverse?: THREE.Matrix4,
  wristFadeLength = 0.03
): THREE.Float32BufferAttribute {
  const position = source.getAttribute('position');
  if (!position) {
    return new THREE.Float32BufferAttribute(new Float32Array(0), 1);
  }

  const count = position.count;
  const fade = new Float32Array(count);
  fade.fill(1);

  if (
    !skeleton ||
    !Number.isFinite(wristFadeLength) ||
    wristFadeLength <= 0 ||
    count === 0
  ) {
    return new THREE.Float32BufferAttribute(fade, 1);
  }

  const wristIndex = skeleton.bones.findIndex((bone) => bone.name === 'wrist');
  if (wristIndex < 0) {
    return new THREE.Float32BufferAttribute(fade, 1);
  }

  let palmIndex = -1;
  for (const name of PALM_ANCHOR_BONES) {
    palmIndex = skeleton.bones.findIndex((bone) => bone.name === name);
    if (palmIndex >= 0) break;
  }
  if (palmIndex < 0) {
    return new THREE.Float32BufferAttribute(fade, 1);
  }

  if (
    !getBindPoseBonePosition(
      skeleton,
      wristIndex,
      bindMatrixInverse,
      scratchWristPos
    ) ||
    !getBindPoseBonePosition(
      skeleton,
      palmIndex,
      bindMatrixInverse,
      scratchPalmPos
    )
  ) {
    return new THREE.Float32BufferAttribute(fade, 1);
  }

  scratchAxis.subVectors(scratchPalmPos, scratchWristPos);
  if (scratchAxis.lengthSq() <= NORMAL_EPSILON * NORMAL_EPSILON) {
    return new THREE.Float32BufferAttribute(fade, 1);
  }
  scratchAxis.normalize();

  let minProj = Infinity;
  const projections = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    scratchVertex.fromBufferAttribute(position, i).sub(scratchWristPos);
    const proj = scratchVertex.dot(scratchAxis);
    projections[i] = proj;
    if (proj < minProj) {
      minProj = proj;
    }
  }

  for (let i = 0; i < count; i++) {
    const t = Math.max(
      0,
      Math.min(1, (projections[i] - minProj) / wristFadeLength)
    );
    fade[i] = t * t * (3 - 2 * t);
  }

  return new THREE.Float32BufferAttribute(fade, 1);
}

function createSharedGeometryView(
  source: THREE.BufferGeometry
): THREE.BufferGeometry {
  const view = new THREE.BufferGeometry();
  const index = source.getIndex();
  if (index) {
    view.setIndex(index);
  }
  for (const [name, attribute] of Object.entries(source.attributes)) {
    view.setAttribute(name, attribute);
  }
  for (const group of source.groups) {
    view.addGroup(group.start, group.count, group.materialIndex);
  }
  view.setDrawRange(source.drawRange.start, source.drawRange.count);
  if (source.boundingBox) {
    view.boundingBox = source.boundingBox.clone();
  }
  if (source.boundingSphere) {
    view.boundingSphere = source.boundingSphere.clone();
  }
  return view;
}

/**
 * Returns cached lightweight geometry views sharing `source`'s vertex buffers
 * without mutating `source`.
 */
export function getStylizedHandGeometries(
  source: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  bindMatrixInverse?: THREE.Matrix4,
  wristFadeLength = 0
): StylizedHandGeometries {
  const normalizedFade =
    Number.isFinite(wristFadeLength) && wristFadeLength > 0
      ? Math.round(wristFadeLength * 1e5) / 1e5
      : 0;
  const hasWristBone =
    normalizedFade > 0 &&
    Boolean(skeleton?.bones.some((bone) => bone.name === 'wrist'));
  const cacheKey = hasWristBone ? `fade:${normalizedFade}` : 'nofade';

  let perSource = geometryCache.get(source);
  if (!perSource) {
    perSource = new Map();
    geometryCache.set(source, perSource);
  }
  const cached = perSource.get(cacheKey);
  if (cached) {
    return cached;
  }

  const smoothNormals = computeSmoothNormals(source);
  const wristFade = hasWristBone
    ? computeWristFadeAttribute(
        source,
        skeleton,
        bindMatrixInverse,
        normalizedFade
      )
    : undefined;

  const infillGeometry = createSharedGeometryView(source);
  const outlineGeometry = createSharedGeometryView(source);
  outlineGeometry.setAttribute('normal', smoothNormals);

  if (wristFade) {
    infillGeometry.setAttribute('aWristFade', wristFade);
    outlineGeometry.setAttribute('aWristFade', wristFade);
  }

  const result: StylizedHandGeometries = {infillGeometry, outlineGeometry};
  perSource.set(cacheKey, result);
  return result;
}
