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

export interface AcquiredStylizedHandGeometries extends StylizedHandGeometries {
  /**
   * Releases one reference to the cached geometry views. When the last
   * reference is released, the derived views and their newly allocated
   * `smoothNormals`/`aWristFade` attributes are disposed without touching the
   * source geometry's shared vertex buffers.
   */
  release(): void;
}

interface CachedStylizedHandEntry {
  geometries: StylizedHandGeometries;
  ownedInfillAttributes: Set<
    THREE.BufferAttribute | THREE.InterleavedBufferAttribute
  >;
  ownedOutlineAttributes: Set<
    THREE.BufferAttribute | THREE.InterleavedBufferAttribute
  >;
  refCount: number;
  unmanaged: boolean;
  disposed: boolean;
}

const geometryCache = new WeakMap<
  THREE.BufferGeometry,
  Map<string, CachedStylizedHandEntry>
>();

const sourceDisposeListeners = new WeakMap<THREE.BufferGeometry, () => void>();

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

function disposeDerivedGeometryView(
  view: THREE.BufferGeometry,
  ownedAttributes: Set<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>
): void {
  // Detach all source-owned attributes and index before calling dispose() so
  // Three.js's WebGL/WebGPU geometry disposal releases this view's VAO and
  // only our newly allocated smooth-normal / wrist-fade GPU buffers.
  view.setIndex(null);
  for (const name of Object.keys(view.attributes)) {
    const attr = view.attributes[name];
    if (!ownedAttributes.has(attr)) {
      view.deleteAttribute(name);
    }
  }
  view.dispose();
}

function disposeCachedEntry(
  source: THREE.BufferGeometry,
  cacheKey: string,
  entry: CachedStylizedHandEntry
): void {
  if (entry.disposed) return;
  entry.disposed = true;
  const perSource = geometryCache.get(source);
  if (perSource?.get(cacheKey) === entry) {
    perSource.delete(cacheKey);
    if (perSource.size === 0) {
      geometryCache.delete(source);
      const listener = sourceDisposeListeners.get(source);
      if (listener) {
        source.removeEventListener('dispose', listener);
        sourceDisposeListeners.delete(source);
      }
    }
  }
  disposeDerivedGeometryView(
    entry.geometries.infillGeometry,
    entry.ownedInfillAttributes
  );
  disposeDerivedGeometryView(
    entry.geometries.outlineGeometry,
    entry.ownedOutlineAttributes
  );
}

function getOrCreateCachedEntry(
  source: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  bindMatrixInverse?: THREE.Matrix4,
  wristFadeLength = 0
): {cacheKey: string; entry: CachedStylizedHandEntry} {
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
    const onSourceDispose = () => {
      const entries = geometryCache.get(source);
      if (!entries) return;
      for (const [key, item] of [...entries.entries()]) {
        disposeCachedEntry(source, key, item);
      }
    };
    sourceDisposeListeners.set(source, onSourceDispose);
    source.addEventListener('dispose', onSourceDispose);
  }

  let entry = perSource.get(cacheKey);
  if (entry && !entry.disposed) {
    return {cacheKey, entry};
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

  const ownedInfillAttributes = new Set<
    THREE.BufferAttribute | THREE.InterleavedBufferAttribute
  >();
  const ownedOutlineAttributes = new Set<
    THREE.BufferAttribute | THREE.InterleavedBufferAttribute
  >([smoothNormals]);

  if (wristFade) {
    infillGeometry.setAttribute('aWristFade', wristFade);
    outlineGeometry.setAttribute('aWristFade', wristFade);
    // Keep wristFade owned by infillGeometry so disposal releases it once.
    ownedInfillAttributes.add(wristFade);
  }

  entry = {
    geometries: {infillGeometry, outlineGeometry},
    ownedInfillAttributes,
    ownedOutlineAttributes,
    refCount: 0,
    unmanaged: false,
    disposed: false,
  };
  perSource.set(cacheKey, entry);
  return {cacheKey, entry};
}

/**
 * Returns cached lightweight geometry views sharing `source`'s vertex buffers
 * without mutating `source`. Views are automatically disposed when `source`
 * emits its `dispose` event.
 */
export function getStylizedHandGeometries(
  source: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  bindMatrixInverse?: THREE.Matrix4,
  wristFadeLength = 0
): StylizedHandGeometries {
  const {entry} = getOrCreateCachedEntry(
    source,
    skeleton,
    bindMatrixInverse,
    wristFadeLength
  );
  entry.unmanaged = true;
  return entry.geometries;
}

/**
 * Acquires a reference-counted handle to cached stylized hand geometry views.
 * Calling `release()` disposes the derived views and their newly allocated
 * attributes once all active holders have released, preventing GPU VAO/buffer
 * retention across repeated init/dispose cycles on the same renderer context.
 */
export function acquireStylizedHandGeometries(
  source: THREE.BufferGeometry,
  skeleton?: THREE.Skeleton,
  bindMatrixInverse?: THREE.Matrix4,
  wristFadeLength = 0
): AcquiredStylizedHandGeometries {
  const {cacheKey, entry} = getOrCreateCachedEntry(
    source,
    skeleton,
    bindMatrixInverse,
    wristFadeLength
  );
  entry.refCount++;
  let released = false;
  return {
    infillGeometry: entry.geometries.infillGeometry,
    outlineGeometry: entry.geometries.outlineGeometry,
    release() {
      if (released) return;
      released = true;
      entry.refCount = Math.max(0, entry.refCount - 1);
      if (entry.refCount === 0 && !entry.unmanaged) {
        disposeCachedEntry(source, cacheKey, entry);
      }
    },
  };
}
