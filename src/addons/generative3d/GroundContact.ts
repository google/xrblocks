/**
 * Pure-TypeScript bind-space LBS ground-plane contact solver & auditor for
 * XR Blocks `generative3d`.
 *
 * Prevents both foot/paw floor clipping AND floating back legs on arbitrary
 * legged, winged, tailed, and limbless 3D rigs:
 * 1. Derives immutable bind-pose transforms strictly from `skeleton.boneInverses`
 *    (100% invariant to live animated poses and parent XR scale/rotation/translation).
 * 2. Separates leg/foot stance vertices from non-stance appendages (tail, wings,
 *    fins) using skinning weights so a dipping tail tip never lifts hind paws
 *    off the floor.
 * 3. For grounded multi-legged locomotion (quadrupeds, hexapods; `|rootPitch| < 22°`),
 *    levels front-vs-back stance heights via bounded root pitch correction before
 *    vertical planting so BOTH front and back paws make solid ground contact.
 * 4. Applies gentle upward counter-pitch on `tail_1` if any tail vertex still
 *    dips below `restGroundY` during deep rear-ups (e.g. dragon roar).
 * 5. Preserves exact `step 0 === step N` loop closure and quaternion hemisphere
 *    continuity without mutating live rig bones.
 */

import * as THREE from 'three';

import type {
  BindBoneTransform,
  GroundContactAudit,
  GroundContactMode,
  GroundContactOptions,
  GroundContactResult,
  RiggedMeshResult,
} from './RiggingTypes.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Derives immutable local & canonical-world bind transforms directly from
 * `skeleton.boneInverses` so descriptor extraction, LBS auditing, and
 * ground-contact solving never read live animated bone poses or parent XR
 * transforms.
 */
export function extractBindTransformsFromSkeleton(
  skeleton: THREE.Skeleton | null | undefined,
  bones: readonly THREE.Bone[]
): Map<string, BindBoneTransform> | null {
  if (
    !skeleton ||
    !Array.isArray(skeleton.bones) ||
    !Array.isArray(skeleton.boneInverses) ||
    skeleton.bones.length === 0 ||
    skeleton.boneInverses.length < skeleton.bones.length
  ) {
    return null;
  }

  const indexByBone = new Map<THREE.Bone, number>();
  for (let i = 0; i < skeleton.bones.length; i++) {
    indexByBone.set(skeleton.bones[i], i);
  }

  const bindWorlds = skeleton.boneInverses.map((inv) => inv.clone().invert());
  const localMat = new THREE.Matrix4();
  const result = new Map<string, BindBoneTransform>();

  for (const bone of bones) {
    const idx = indexByBone.get(bone);
    if (idx === undefined) continue;
    const bindWorld = bindWorlds[idx];
    const parentBone =
      bone.parent && (bone.parent as THREE.Bone).isBone
        ? (bone.parent as THREE.Bone)
        : null;
    const parentIdx = parentBone ? indexByBone.get(parentBone) : undefined;
    if (parentIdx !== undefined) {
      localMat.multiplyMatrices(skeleton.boneInverses[parentIdx], bindWorld);
    } else {
      localMat.copy(bindWorld);
    }

    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    localMat.decompose(position, quaternion, scale);
    quaternion.normalize();

    const worldPosition = new THREE.Vector3().setFromMatrixPosition(bindWorld);
    result.set(bone.name, {position, quaternion, scale, worldPosition});
  }

  return result;
}

interface SkinHeightMeshData {
  nV: number;
  pos: Float32Array;
  si: Uint16Array;
  sw: Float32Array;
  /** Bitmask per vertex: 1=stance, 2=frontStance, 4=backStance, 8=tail. */
  flags: Uint8Array;
}

const VERT_STANCE = 1;
const VERT_FRONT_STANCE = 2;
const VERT_BACK_STANCE = 4;
const VERT_TAIL = 8;

interface BoneSemanticSets {
  legBones: Set<number>;
  frontLegBones: Set<number>;
  backLegBones: Set<number>;
  tailBones: Set<number>;
  tailRootIndex: number;
  tailRootName: string | null;
  zFrontBackSpan: number;
}

function classifySkeletonBoneSets(
  rigResult: RiggedMeshResult
): BoneSemanticSets {
  const skeleton = rigResult.skeleton;
  const bones = skeleton.bones;
  const segByName = new Map(rigResult.boneSegments.map((s) => [s.name, s]));
  const rootPos =
    rigResult.boneSegments.find((s) => s.name === rigResult.rootBone?.name)
      ?.head ?? new THREE.Vector3();
  const fwd = rigResult.frame.forward;

  const legBones = new Set<number>();
  const frontLegBones = new Set<number>();
  const backLegBones = new Set<number>();
  const tailBones = new Set<number>();
  let tailRootIndex = -1;
  let tailRootName: string | null = null;

  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    const name = b.name.toLowerCase();
    const ch = String(segByName.get(b.name)?.chain ?? '').toLowerCase();

    if (ch === 'tail' || name.includes('tail')) {
      tailBones.add(i);
      if (tailRootIndex < 0) {
        tailRootIndex = i;
        tailRootName = b.name;
      }
      continue;
    }

    const isLeg =
      ch.includes('leg') ||
      name.includes('leg') ||
      name.includes('foot') ||
      name.includes('paw') ||
      name.includes('toe') ||
      name.includes('claw') ||
      name.includes('thigh') ||
      name.includes('shin') ||
      name.includes('knee') ||
      name.includes('ankle');

    if (!isLeg) continue;
    legBones.add(i);
    const isExplicitMid =
      /(?:^|_)(?:mid|middle)(?:_|$)/.test(ch) ||
      /(?:^|_)(?:mid|middle)_leg/.test(name);
    if (isExplicitMid) continue;

    if (
      ch.includes('front') ||
      ch.includes('fore') ||
      name.includes('front_') ||
      name.includes('fore_') ||
      name.includes('foreleg')
    ) {
      frontLegBones.add(i);
    } else if (
      ch.includes('back') ||
      ch.includes('hind') ||
      ch.includes('rear') ||
      name.includes('back_') ||
      name.includes('hind_') ||
      name.includes('rear_')
    ) {
      backLegBones.add(i);
    }
  }

  // Fallback for radial multi-legged rigs whose leg names don't say front/back
  // (e.g. leg_1_l .. leg_3_r): group by distinct leg chain (never counting
  // individual bones on a 2-legged biped as >= 4 legs) and split whole chains
  // by chain centroid forward coordinate relative to root.
  const legChains = new Map<string, number[]>();
  const boneIdxByObj = new Map<THREE.Object3D, number>(
    bones.map((b, i) => [b, i])
  );
  for (const idx of legBones) {
    const b = bones[idx];
    const segChain = String(segByName.get(b.name)?.chain ?? '')
      .trim()
      .toLowerCase();
    let chainKey = segChain;
    if (!chainKey || chainKey === 'leg' || chainKey === 'legs') {
      // Walk upward to the proximal leg-root bone so all segments of one leg
      // stay grouped together even when chain metadata is absent.
      let rootLegIdx = idx;
      let cur: THREE.Object3D | null = b.parent;
      while (cur) {
        const pIdx = boneIdxByObj.get(cur);
        if (pIdx !== undefined && legBones.has(pIdx)) {
          rootLegIdx = pIdx;
          cur = cur.parent;
        } else {
          break;
        }
      }
      chainKey = `leg_root:${bones[rootLegIdx].name.toLowerCase()}`;
    }
    const list = legChains.get(chainKey);
    if (list) list.push(idx);
    else legChains.set(chainKey, [idx]);
  }

  if (
    rigResult.topologyMode !== 'humanoid' &&
    legChains.size >= 4 &&
    (frontLegBones.size === 0 || backLegBones.size === 0)
  ) {
    frontLegBones.clear();
    backLegBones.clear();
    const chainFwdCoords: Array<{boneIndices: number[]; f: number}> = [];
    for (const boneIndices of legChains.values()) {
      let sumF = 0;
      for (const idx of boneIndices) {
        const seg = segByName.get(bones[idx].name);
        const pt = seg ? seg.tail : bones[idx].position;
        sumF += pt.clone().sub(rootPos).dot(fwd);
      }
      chainFwdCoords.push({boneIndices, f: sumF / boneIndices.length});
    }
    const minF = Math.min(...chainFwdCoords.map((x) => x.f));
    const maxF = Math.max(...chainFwdCoords.map((x) => x.f));
    const span = maxF - minF;
    if (span > 0.04 * (rigResult.proportions.charExtent || 0.4)) {
      const midF = 0.5 * (minF + maxF);
      for (const item of chainFwdCoords) {
        if (item.f >= midF + 0.1 * span) {
          for (const idx of item.boneIndices) frontLegBones.add(idx);
        } else if (item.f <= midF - 0.1 * span) {
          for (const idx of item.boneIndices) backLegBones.add(idx);
        }
      }
    }
  }

  let zFrontBackSpan = 0;
  if (frontLegBones.size > 0 && backLegBones.size > 0) {
    let fSum = 0;
    let fCnt = 0;
    for (const idx of frontLegBones) {
      const seg = segByName.get(bones[idx].name);
      if (seg) {
        fSum += seg.tail.dot(fwd);
        fCnt++;
      }
    }
    let bSum = 0;
    let bCnt = 0;
    for (const idx of backLegBones) {
      const seg = segByName.get(bones[idx].name);
      if (seg) {
        bSum += seg.tail.dot(fwd);
        bCnt++;
      }
    }
    if (fCnt > 0 && bCnt > 0) {
      zFrontBackSpan = Math.max(0, fSum / fCnt - bSum / bCnt);
    }
  }

  return {
    legBones,
    frontLegBones,
    backLegBones,
    tailBones,
    tailRootIndex,
    tailRootName,
    zFrontBackSpan,
  };
}

function extractSkinHeightMeshes(
  rigResult: RiggedMeshResult,
  boneSets: BoneSemanticSets
): {
  meshes: SkinHeightMeshData[];
  hasLegStance: boolean;
  hasFrontBackSplit: boolean;
  hasTailVerts: boolean;
} {
  const skinnedMeshes =
    rigResult.skinnedMeshes ??
    (rigResult.skinnedMesh ? [rigResult.skinnedMesh] : []);
  const meshes: SkinHeightMeshData[] = [];
  let stanceCount = 0;
  let frontCount = 0;
  let backCount = 0;
  let tailCount = 0;

  for (const sm of skinnedMeshes) {
    const geo = sm.geometry;
    const posAttr = geo.getAttribute('position');
    const siAttr = geo.getAttribute('skinIndex');
    const swAttr = geo.getAttribute('skinWeight');
    if (!posAttr || !siAttr || !swAttr || posAttr.count === 0) continue;
    const nV = posAttr.count;
    const pos = new Float32Array(nV * 3);
    const si = new Uint16Array(nV * 4);
    const sw = new Float32Array(nV * 4);
    const flags = new Uint8Array(nV);

    for (let i = 0; i < nV; i++) {
      pos[i * 3] = posAttr.getX(i);
      pos[i * 3 + 1] = posAttr.getY(i);
      pos[i * 3 + 2] = posAttr.getZ(i);
      const i0 = siAttr.getX(i);
      const i1 = siAttr.getY(i);
      const i2 = siAttr.getZ(i);
      const i3 = siAttr.getW(i);
      const w0 = swAttr.getX(i);
      const w1 = swAttr.getY(i);
      const w2 = swAttr.getZ(i);
      const w3 = swAttr.getW(i);
      si[i * 4] = i0;
      si[i * 4 + 1] = i1;
      si[i * 4 + 2] = i2;
      si[i * 4 + 3] = i3;
      sw[i * 4] = w0;
      sw[i * 4 + 1] = w1;
      sw[i * 4 + 2] = w2;
      sw[i * 4 + 3] = w3;

      let legW = 0;
      let frontW = 0;
      let backW = 0;
      let tailW = 0;
      const idxs = [i0, i1, i2, i3];
      const ws = [w0, w1, w2, w3];
      for (let k = 0; k < 4; k++) {
        const wk = ws[k];
        if (wk <= 0) continue;
        const bi = idxs[k];
        if (boneSets.legBones.has(bi)) legW += wk;
        if (boneSets.frontLegBones.has(bi)) frontW += wk;
        if (boneSets.backLegBones.has(bi)) backW += wk;
        if (boneSets.tailBones.has(bi)) tailW += wk;
      }

      let f = 0;
      if (legW >= 0.35) {
        f |= VERT_STANCE;
        stanceCount++;
      }
      if (frontW >= 0.35) {
        f |= VERT_FRONT_STANCE;
        frontCount++;
      }
      if (backW >= 0.35) {
        f |= VERT_BACK_STANCE;
        backCount++;
      }
      if (tailW >= 0.35 && legW < 0.25) {
        f |= VERT_TAIL;
        tailCount++;
      }
      flags[i] = f;
    }
    meshes.push({nV, pos, si, sw, flags});
  }

  return {
    meshes,
    hasLegStance: stanceCount > 0,
    hasFrontBackSplit:
      frontCount > 0 && backCount > 0 && boneSets.zFrontBackSpan > 1e-3,
    hasTailVerts: tailCount > 0,
  };
}

function computeRestGroundHeight(
  meshes: readonly SkinHeightMeshData[],
  up: THREE.Vector3,
  useStanceOnly: boolean
): number {
  let minH = Infinity;
  let minAll = Infinity;
  const ux = up.x;
  const uy = up.y;
  const uz = up.z;
  for (const md of meshes) {
    const {nV, pos, flags} = md;
    for (let i = 0; i < nV; i++) {
      const o = i * 3;
      const h = ux * pos[o] + uy * pos[o + 1] + uz * pos[o + 2];
      if (h < minAll) minAll = h;
      if (!useStanceOnly || (flags[i] & VERT_STANCE) !== 0) {
        if (h < minH) minH = h;
      }
    }
  }
  const chosen = Number.isFinite(minH) ? minH : minAll;
  return Number.isFinite(chosen) ? chosen : 0;
}

function evaluateKeyframeTrackAtTime(
  track: THREE.KeyframeTrack,
  t: number
): Float32Array {
  const times = track.times;
  const vals = track.values;
  const stride = track.getValueSize();
  const n = times.length;
  if (n === 0) return new Float32Array(stride);
  if (t <= times[0]) return new Float32Array(vals.subarray(0, stride));
  if (t >= times[n - 1]) {
    return new Float32Array(vals.subarray((n - 1) * stride, n * stride));
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const alpha = (t - times[lo]) / Math.max(times[hi] - times[lo], 1e-8);
  const out = new Float32Array(stride);
  if (stride === 4) {
    const qa = new THREE.Quaternion(
      vals[lo * 4],
      vals[lo * 4 + 1],
      vals[lo * 4 + 2],
      vals[lo * 4 + 3]
    );
    const qb = new THREE.Quaternion(
      vals[hi * 4],
      vals[hi * 4 + 1],
      vals[hi * 4 + 2],
      vals[hi * 4 + 3]
    );
    qa.slerp(qb, alpha);
    out[0] = qa.x;
    out[1] = qa.y;
    out[2] = qa.z;
    out[3] = qa.w;
  } else {
    for (let k = 0; k < stride; k++) {
      out[k] =
        vals[lo * stride + k] * (1 - alpha) + vals[hi * stride + k] * alpha;
    }
  }
  return out;
}

interface SkinnedHeightSnapshot {
  allMinY: number;
  stanceMinY: number;
  frontMinY: number;
  backMinY: number;
  tailMinY: number;
}

function evaluateSkinnedHeights(
  meshes: readonly SkinHeightMeshData[],
  skeleton: THREE.Skeleton,
  invRootWorld: THREE.Matrix4,
  up: THREE.Vector3,
  hasLegStance: boolean,
  localBoneMat: THREE.Matrix4,
  skinMat: THREE.Matrix4,
  upRows: Float32Array,
  maskFilter = 0
): SkinnedHeightSnapshot {
  const nB = skeleton.bones.length;
  const ux = up.x;
  const uy = up.y;
  const uz = up.z;
  for (let bi = 0; bi < nB; bi++) {
    localBoneMat.multiplyMatrices(invRootWorld, skeleton.bones[bi].matrixWorld);
    skinMat.multiplyMatrices(localBoneMat, skeleton.boneInverses[bi]);
    const e = skinMat.elements;
    const b4 = bi * 4;
    upRows[b4 + 0] = ux * e[0] + uy * e[1] + uz * e[2];
    upRows[b4 + 1] = ux * e[4] + uy * e[5] + uz * e[6];
    upRows[b4 + 2] = ux * e[8] + uy * e[9] + uz * e[10];
    upRows[b4 + 3] = ux * e[12] + uy * e[13] + uz * e[14];
  }

  let allMinY = Infinity;
  let stanceMinY = Infinity;
  let frontMinY = Infinity;
  let backMinY = Infinity;
  let tailMinY = Infinity;

  for (const md of meshes) {
    const {nV, pos, si, sw, flags} = md;
    for (let i = 0; i < nV; i++) {
      const f = flags[i];
      if (maskFilter !== 0 && (f & maskFilter) === 0) continue;
      const o3 = i * 3;
      const o4 = i * 4;
      const px = pos[o3];
      const py = pos[o3 + 1];
      const pz = pos[o3 + 2];
      let h = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw[o4 + k];
        if (w <= 0) continue;
        const b4 = si[o4 + k] * 4;
        h +=
          w *
          (upRows[b4] * px +
            upRows[b4 + 1] * py +
            upRows[b4 + 2] * pz +
            upRows[b4 + 3]);
      }
      if (h < allMinY) allMinY = h;
      if (!hasLegStance || (f & VERT_STANCE) !== 0) {
        if (h < stanceMinY) stanceMinY = h;
      }
      if ((f & VERT_FRONT_STANCE) !== 0 && h < frontMinY) frontMinY = h;
      if ((f & VERT_BACK_STANCE) !== 0 && h < backMinY) backMinY = h;
      if ((f & VERT_TAIL) !== 0 && h < tailMinY) tailMinY = h;
    }
  }

  if (!Number.isFinite(stanceMinY)) stanceMinY = allMinY;
  return {allMinY, stanceMinY, frontMinY, backMinY, tailMinY};
}

/** Measures signed pitch angle (deg) around `frame.right` relative to bind quat. */
function measureRootPitchDeg(
  curQuat: THREE.Quaternion,
  bindQuat: THREE.Quaternion,
  frame: {up: THREE.Vector3; forward: THREE.Vector3}
): number {
  const deltaQ = bindQuat.clone().invert().multiply(curQuat).normalize();
  const fwdRot = frame.forward.clone().applyQuaternion(deltaQ);
  const sinP = THREE.MathUtils.clamp(fwdRot.dot(frame.up), -1, 1);
  return Math.asin(sinP) * RAD2DEG;
}

function ensureQuaternionHemisphereContinuity(
  track: THREE.KeyframeTrack
): void {
  if (track.getValueSize() !== 4 || track.times.length < 2) return;
  const v = track.values;
  const n = track.times.length;
  for (let i = 1; i < n; i++) {
    const p = (i - 1) * 4;
    const c = i * 4;
    const dot =
      v[p] * v[c] +
      v[p + 1] * v[c + 1] +
      v[p + 2] * v[c + 2] +
      v[p + 3] * v[c + 3];
    if (dot < 0) {
      v[c] = -v[c];
      v[c + 1] = -v[c + 1];
      v[c + 2] = -v[c + 2];
      v[c + 3] = -v[c + 3];
    }
  }
}

/**
 * Pure-TS post-sampling ground-plane contact solver for any
 * `THREE.AnimationClip` on a {@link RiggedMeshResult}.
 *
 * - Evaluates bind-space LBS vertex heights against immutable `restGroundY`
 *   (derived via `skeleton.boneInverses` and normalized against parent XR
 *   transforms via `invRootWorld`).
 * - On legged creatures, derives `'plant'` contact height strictly from
 *   leg/foot stance vertices so a dipping tail tip never lifts hind feet off
 *   the ground, and applies bounded root pitch leveling on multi-legged
 *   grounded gaits (`|rootPitch| < 22°`) so front AND back paws sit solidly on
 *   the floor.
 * - Gently counter-pitches `tail_1` upward if any tail vertex dips below
 *   `restGroundY` after stance planting.
 * - Preserves exact `step 0 === step N` loop closure and leaves live animated
 *   bone poses untouched.
 */
export function enforceClipGroundContact(
  clip: THREE.AnimationClip,
  rigResult: RiggedMeshResult,
  options: GroundContactOptions = {}
): GroundContactResult {
  const mode: GroundContactMode = options.mode ?? 'plant';
  const skeleton = rigResult?.skeleton;
  const up = rigResult?.frame?.up
    ? rigResult.frame.up.clone().normalize()
    : new THREE.Vector3(0, 1, 0);
  const right = rigResult?.frame?.right
    ? rigResult.frame.right.clone().normalize()
    : new THREE.Vector3(-1, 0, 0);
  const forward = rigResult?.frame?.forward
    ? rigResult.frame.forward.clone().normalize()
    : new THREE.Vector3(0, 0, 1);

  if (!skeleton || skeleton.bones.length === 0) {
    const restGroundY = options.groundY ?? 0;
    return {
      clip,
      mode,
      restGroundY,
      minHeightBefore: restGroundY,
      minHeightAfter: restGroundY,
      maxPenetrationBefore: 0,
      maxPenetrationAfter: 0,
      maxShiftApplied: 0,
      framesAdjusted: 0,
    };
  }

  const boneSets = classifySkeletonBoneSets(rigResult);
  const {meshes, hasLegStance, hasFrontBackSplit, hasTailVerts} =
    extractSkinHeightMeshes(rigResult, boneSets);
  const restGroundY =
    options.groundY !== undefined
      ? options.groundY
      : computeRestGroundHeight(meshes, up, hasLegStance);

  if (mode === 'none' || meshes.length === 0) {
    return {
      clip,
      mode,
      restGroundY,
      minHeightBefore: restGroundY,
      minHeightAfter: restGroundY,
      maxPenetrationBefore: 0,
      maxPenetrationAfter: 0,
      maxShiftApplied: 0,
      framesAdjusted: 0,
    };
  }

  const rootBone = rigResult.rootBone ?? skeleton.bones[0];
  const rootName = rootBone.name;
  const rootBoneIdx = skeleton.bones.indexOf(rootBone);
  const bindTransforms = extractBindTransformsFromSkeleton(
    skeleton,
    skeleton.bones
  );
  const bindRootPos =
    bindTransforms?.get(rootName)?.position.clone() ??
    rootBone.position.clone();
  const bindRootQuat =
    bindTransforms?.get(rootName)?.quaternion.clone() ?? new THREE.Quaternion();

  const trackByKey = new Map<string, THREE.KeyframeTrack>();
  for (const tr of clip.tracks) trackByKey.set(tr.name, tr);

  let rootPosTrack = trackByKey.get(`${rootName}.position`);
  if (!rootPosTrack) {
    const refTrack = clip.tracks.find((t) => t.times.length > 0);
    if (!refTrack) {
      return {
        clip,
        mode,
        restGroundY,
        minHeightBefore: restGroundY,
        minHeightAfter: restGroundY,
        maxPenetrationBefore: 0,
        maxPenetrationAfter: 0,
        maxShiftApplied: 0,
        framesAdjusted: 0,
      };
    }
    const nT = refTrack.times.length;
    const vals = new Float32Array(nT * 3);
    for (let i = 0; i < nT; i++) {
      vals[i * 3] = bindRootPos.x;
      vals[i * 3 + 1] = bindRootPos.y;
      vals[i * 3 + 2] = bindRootPos.z;
    }
    rootPosTrack = new THREE.VectorKeyframeTrack(
      `${rootName}.position`,
      new Float32Array(refTrack.times),
      vals
    );
    clip.tracks.unshift(rootPosTrack);
    trackByKey.set(rootPosTrack.name, rootPosTrack);
  }

  const times = rootPosTrack.times;
  const nTimes = times.length;
  const rootVals = rootPosTrack.values;
  if (nTimes === 0) {
    return {
      clip,
      mode,
      restGroundY,
      minHeightBefore: restGroundY,
      minHeightAfter: restGroundY,
      maxPenetrationBefore: 0,
      maxPenetrationAfter: 0,
      maxShiftApplied: 0,
      framesAdjusted: 0,
    };
  }

  let rootQuatTrack = trackByKey.get(`${rootName}.quaternion`);
  let tailQuatTrack = boneSets.tailRootName
    ? trackByKey.get(`${boneSets.tailRootName}.quaternion`)
    : undefined;

  // Detect whether the incoming clip is periodic so loop closure stays exact.
  let isPeriodicLoop = nTimes >= 2;
  if (isPeriodicLoop) {
    const lastPosOff = (nTimes - 1) * 3;
    const posDiff = Math.hypot(
      rootVals[lastPosOff] - rootVals[0],
      rootVals[lastPosOff + 1] - rootVals[1],
      rootVals[lastPosOff + 2] - rootVals[2]
    );
    if (posDiff > 1e-4) {
      isPeriodicLoop = false;
    } else {
      for (const tr of clip.tracks) {
        if (tr.getValueSize() !== 4 || tr.times.length < 2) continue;
        const v = tr.values;
        const last = (tr.times.length - 1) * 4;
        const dot =
          v[0] * v[last] +
          v[1] * v[last + 1] +
          v[2] * v[last + 2] +
          v[3] * v[last + 3];
        if (Math.abs(dot) < 1 - 1e-4) {
          isPeriodicLoop = false;
          break;
        }
      }
    }
  }

  const ensureAlignedQuatTrack = (
    boneName: string,
    bindQ: THREE.Quaternion
  ): THREE.KeyframeTrack => {
    const existing = trackByKey.get(`${boneName}.quaternion`);
    if (existing && existing.times.length === nTimes) return existing;
    const qVals = new Float32Array(nTimes * 4);
    for (let s = 0; s < nTimes; s++) {
      const qv = existing
        ? evaluateKeyframeTrackAtTime(existing, times[s])
        : new Float32Array([bindQ.x, bindQ.y, bindQ.z, bindQ.w]);
      qVals[s * 4] = qv[0];
      qVals[s * 4 + 1] = qv[1];
      qVals[s * 4 + 2] = qv[2];
      qVals[s * 4 + 3] = qv[3];
    }
    const tr = new THREE.QuaternionKeyframeTrack(
      `${boneName}.quaternion`,
      new Float32Array(times),
      qVals
    );
    if (existing) {
      const idx = clip.tracks.indexOf(existing);
      if (idx >= 0) clip.tracks[idx] = tr;
      else clip.tracks.push(tr);
    } else {
      clip.tracks.push(tr);
    }
    trackByKey.set(tr.name, tr);
    return tr;
  };

  const nB = skeleton.bones.length;
  const savedPos = skeleton.bones.map((b) => b.position.clone());
  const savedQuat = skeleton.bones.map((b) => b.quaternion.clone());
  const savedScale = skeleton.bones.map((b) => b.scale.clone());

  rigResult.rootGroup.updateWorldMatrix(true, true);
  const invRootWorld = new THREE.Matrix4();
  if (Math.abs(rigResult.rootGroup.matrixWorld.determinant()) > 1e-12) {
    invRootWorld.copy(rigResult.rootGroup.matrixWorld).invert();
  }

  const localBoneMat = new THREE.Matrix4();
  const skinMat = new THREE.Matrix4();
  const upRows = new Float32Array(nB * 4);
  const dq = new THREE.Quaternion();

  const maxLevelPitchDeg = options.maxLevelPitchDeg ?? 28;
  const rearUpPitchThresholdDeg = options.rearUpPitchThresholdDeg ?? 22;
  const enablePitchLeveling =
    mode === 'plant' &&
    hasFrontBackSplit &&
    options.levelFrontBack !== false &&
    rootBoneIdx >= 0;
  const enableTailAvoidance =
    mode === 'plant' &&
    hasLegStance &&
    hasTailVerts &&
    boneSets.tailRootIndex >= 0 &&
    boneSets.tailRootName !== null &&
    options.avoidTailFloorClipping !== false;

  let rootQuatModified = false;
  let tailQuatModified = false;
  let minHeightBefore = Infinity;
  let minHeightAfter = Infinity;
  let maxPenetrationBefore = 0;
  let maxPenetrationAfter = 0;
  let maxShiftApplied = 0;
  let framesAdjusted = 0;

  try {
    for (let step = 0; step < nTimes; step++) {
      const t = times[step];
      for (let bi = 0; bi < nB; bi++) {
        const bone = skeleton.bones[bi];
        const bind = bindTransforms?.get(bone.name);
        const pTrack = trackByKey.get(`${bone.name}.position`);
        if (pTrack) {
          if (
            pTrack.times.length === nTimes &&
            Math.abs(pTrack.times[step] - t) < 1e-6
          ) {
            const o3 = step * 3;
            bone.position.set(
              pTrack.values[o3],
              pTrack.values[o3 + 1],
              pTrack.values[o3 + 2]
            );
          } else {
            const pv = evaluateKeyframeTrackAtTime(pTrack, t);
            bone.position.set(pv[0], pv[1], pv[2]);
          }
        } else if (bind) {
          bone.position.copy(bind.position);
        } else {
          bone.position.copy(savedPos[bi]);
        }

        const qTrack = trackByKey.get(`${bone.name}.quaternion`);
        if (qTrack) {
          if (
            qTrack.times.length === nTimes &&
            Math.abs(qTrack.times[step] - t) < 1e-6
          ) {
            const o4 = step * 4;
            bone.quaternion
              .set(
                qTrack.values[o4],
                qTrack.values[o4 + 1],
                qTrack.values[o4 + 2],
                qTrack.values[o4 + 3]
              )
              .normalize();
          } else {
            const qv = evaluateKeyframeTrackAtTime(qTrack, t);
            bone.quaternion.set(qv[0], qv[1], qv[2], qv[3]).normalize();
          }
        } else if (bind) {
          bone.quaternion.copy(bind.quaternion);
        } else {
          bone.quaternion.copy(savedQuat[bi]);
        }

        if (bind) {
          bone.scale.copy(bind.scale);
        } else {
          bone.scale.set(1, 1, 1);
        }
      }

      rigResult.rootGroup.updateMatrixWorld(true);
      let snap = evaluateSkinnedHeights(
        meshes,
        skeleton,
        invRootWorld,
        up,
        hasLegStance,
        localBoneMat,
        skinMat,
        upRows
      );

      const penBefore = Math.max(0, restGroundY - snap.allMinY);
      if (snap.allMinY < minHeightBefore) minHeightBefore = snap.allMinY;
      if (penBefore > maxPenetrationBefore) maxPenetrationBefore = penBefore;

      // Step A: Front-vs-back pitch leveling on grounded multi-legged locomotion
      // so neither back paws nor front paws float in mid-air during prowls/walks.
      if (
        enablePitchLeveling &&
        Number.isFinite(snap.frontMinY) &&
        Number.isFinite(snap.backMinY)
      ) {
        const curPitchDeg = measureRootPitchDeg(
          rootBone.quaternion,
          bindRootQuat,
          {up, forward}
        );
        const actionHints =
          `${options.actionPrompt ?? ''} ${clip.name ?? ''}`.toLowerCase();
        const hasLiftHint =
          /\b(rear|roar|threat|wave|raise|attack|stand\s+up|reach)\b/.test(
            actionHints
          );
        const backFloating = snap.backMinY - snap.frontMinY > 0.0015;
        const mildFrontFloat =
          !hasLiftHint &&
          curPitchDeg < 2.0 &&
          snap.frontMinY - snap.backMinY > 0.003 &&
          snap.frontMinY - snap.backMinY < 0.025;
        const isDeliberateRearUp =
          snap.frontMinY > snap.backMinY &&
          (curPitchDeg >= rearUpPitchThresholdDeg ||
            curPitchDeg >= 10 ||
            (curPitchDeg >= 2 && hasLiftHint) ||
            snap.frontMinY - snap.backMinY >= 0.025);
        if ((backFloating || mildFrontFloat) && !isDeliberateRearUp) {
          const origRootQ = rootBone.quaternion.clone();
          const evalDiff = (deltaDeg: number): number => {
            dq.setFromAxisAngle(right, deltaDeg * DEG2RAD);
            rootBone.quaternion.copy(origRootQ).premultiply(dq).normalize();
            rigResult.rootGroup.updateMatrixWorld(true);
            const s = evaluateSkinnedHeights(
              meshes,
              skeleton,
              invRootWorld,
              up,
              hasLegStance,
              localBoneMat,
              skinMat,
              upRows,
              VERT_FRONT_STANCE | VERT_BACK_STANCE
            );
            return s.backMinY - s.frontMinY;
          };
          const lo = backFloating ? 0 : -Math.min(14, maxLevelPitchDeg);
          const hi = backFloating ? maxLevelPitchDeg : 0;
          let bestDeg = 0;
          let bestAbs = Math.abs(snap.backMinY - snap.frontMinY);
          const fLo = backFloating
            ? snap.backMinY - snap.frontMinY
            : evalDiff(lo);
          const fHi = backFloating
            ? evalDiff(hi)
            : snap.backMinY - snap.frontMinY;
          if (Math.abs(fLo) < bestAbs) {
            bestAbs = Math.abs(fLo);
            bestDeg = lo;
          }
          if (Math.abs(fHi) < bestAbs) {
            bestAbs = Math.abs(fHi);
            bestDeg = hi;
          }
          if (fLo * fHi <= 0) {
            let a = lo;
            let b = hi;
            let fa = fLo;
            for (let iter = 0; iter < 7; iter++) {
              const mid = 0.5 * (a + b);
              const fm = evalDiff(mid);
              if (Math.abs(fm) < bestAbs) {
                bestAbs = Math.abs(fm);
                bestDeg = mid;
              }
              if (fa * fm <= 0) b = mid;
              else {
                a = mid;
                fa = fm;
              }
            }
          }
          if (Math.abs(bestDeg) > 0.05) {
            dq.setFromAxisAngle(right, bestDeg * DEG2RAD);
            rootBone.quaternion.copy(origRootQ).premultiply(dq).normalize();
            rigResult.rootGroup.updateMatrixWorld(true);
            rootQuatTrack = ensureAlignedQuatTrack(rootName, bindRootQuat);
            const o4 = step * 4;
            rootQuatTrack.values[o4] = rootBone.quaternion.x;
            rootQuatTrack.values[o4 + 1] = rootBone.quaternion.y;
            rootQuatTrack.values[o4 + 2] = rootBone.quaternion.z;
            rootQuatTrack.values[o4 + 3] = rootBone.quaternion.w;
            rootQuatModified = true;
            // Recompute full height snapshot (including tail) after root pitch update.
            snap = evaluateSkinnedHeights(
              meshes,
              skeleton,
              invRootWorld,
              up,
              hasLegStance,
              localBoneMat,
              skinMat,
              upRows
            );
          } else {
            rootBone.quaternion.copy(origRootQ);
            rigResult.rootGroup.updateMatrixWorld(true);
          }
        }
      }

      // Step B: Vertical ground shift strictly driven by stance feet/legs (for
      // 'plant') or global lowest vertex (for airborne 'clamp').
      const refMinY =
        mode === 'plant'
          ? snap.stanceMinY
          : Math.min(snap.stanceMinY, snap.allMinY);
      const shift =
        mode === 'plant'
          ? restGroundY - refMinY
          : Math.max(0, restGroundY - refMinY);

      if (Math.abs(shift) > 1e-7) {
        const o3 = step * 3;
        rootVals[o3 + 0] += up.x * shift;
        rootVals[o3 + 1] += up.y * shift;
        rootVals[o3 + 2] += up.z * shift;
        rootBone.position.addScaledVector(up, shift);
        framesAdjusted++;
        if (Math.abs(shift) > maxShiftApplied) {
          maxShiftApplied = Math.abs(shift);
        }
      }

      // Step C: Tail floor-clearance counter-pitch so rear-up roars balance on
      // the hind paws without the tail slicing through the floor.
      let postMinY = Math.min(snap.stanceMinY + shift, snap.allMinY + shift);
      if (enableTailAvoidance && snap.tailMinY + shift < restGroundY - 1e-4) {
        const tailBone = skeleton.bones[boneSets.tailRootIndex];
        const origTailQ = tailBone.quaternion.clone();
        const bindTailQ =
          bindTransforms?.get(tailBone.name)?.quaternion.clone() ??
          new THREE.Quaternion();
        const maxLiftRad = 50 * DEG2RAD;

        const evalTailWithLift = (liftRad: number): number => {
          // Negative rotation around `right` lifts backward tail (`-forward`) UP.
          dq.setFromAxisAngle(right, -liftRad);
          tailBone.quaternion.copy(origTailQ).premultiply(dq).normalize();
          rigResult.rootGroup.updateMatrixWorld(true);
          const ts = evaluateSkinnedHeights(
            meshes,
            skeleton,
            invRootWorld,
            up,
            hasLegStance,
            localBoneMat,
            skinMat,
            upRows,
            VERT_TAIL
          );
          return ts.tailMinY;
        };

        let lo = 0;
        let hi = maxLiftRad;
        let bestLift = maxLiftRad;
        const hiMinY = evalTailWithLift(hi);
        if (hiMinY >= restGroundY) {
          for (let it = 0; it < 10; it++) {
            const mid = 0.5 * (lo + hi);
            if (evalTailWithLift(mid) >= restGroundY) {
              bestLift = mid;
              hi = mid;
            } else {
              lo = mid;
            }
          }
        }
        const finalTailY = evalTailWithLift(bestLift);
        tailQuatTrack = ensureAlignedQuatTrack(
          boneSets.tailRootName!,
          bindTailQ
        );
        const o4 = step * 4;
        tailQuatTrack.values[o4] = tailBone.quaternion.x;
        tailQuatTrack.values[o4 + 1] = tailBone.quaternion.y;
        tailQuatTrack.values[o4 + 2] = tailBone.quaternion.z;
        tailQuatTrack.values[o4 + 3] = tailBone.quaternion.w;
        tailQuatModified = true;
        postMinY = Math.min(snap.stanceMinY + shift, finalTailY);
      }

      const penAfter = Math.max(0, restGroundY - postMinY);
      if (postMinY < minHeightAfter) minHeightAfter = postMinY;
      if (penAfter > maxPenetrationAfter) maxPenetrationAfter = penAfter;
    }

    if (isPeriodicLoop && nTimes >= 2) {
      const lastPos = (nTimes - 1) * 3;
      rootVals[lastPos + 0] = rootVals[0];
      rootVals[lastPos + 1] = rootVals[1];
      rootVals[lastPos + 2] = rootVals[2];
      if (rootQuatModified && rootQuatTrack) {
        const lastQ = (nTimes - 1) * 4;
        rootQuatTrack.values[lastQ] = rootQuatTrack.values[0];
        rootQuatTrack.values[lastQ + 1] = rootQuatTrack.values[1];
        rootQuatTrack.values[lastQ + 2] = rootQuatTrack.values[2];
        rootQuatTrack.values[lastQ + 3] = rootQuatTrack.values[3];
      }
      if (tailQuatModified && tailQuatTrack) {
        const lastQ = (nTimes - 1) * 4;
        tailQuatTrack.values[lastQ] = tailQuatTrack.values[0];
        tailQuatTrack.values[lastQ + 1] = tailQuatTrack.values[1];
        tailQuatTrack.values[lastQ + 2] = tailQuatTrack.values[2];
        tailQuatTrack.values[lastQ + 3] = tailQuatTrack.values[3];
      }
    }

    if (rootQuatModified && rootQuatTrack) {
      ensureQuaternionHemisphereContinuity(rootQuatTrack);
    }
    if (tailQuatModified && tailQuatTrack) {
      ensureQuaternionHemisphereContinuity(tailQuatTrack);
    }
  } finally {
    for (let bi = 0; bi < nB; bi++) {
      skeleton.bones[bi].position.copy(savedPos[bi]);
      skeleton.bones[bi].quaternion.copy(savedQuat[bi]);
      skeleton.bones[bi].scale.copy(savedScale[bi]);
    }
    rigResult.rootGroup.updateMatrixWorld(true);
  }

  return {
    clip,
    mode,
    restGroundY,
    minHeightBefore: Number.isFinite(minHeightBefore)
      ? minHeightBefore
      : restGroundY,
    minHeightAfter: Number.isFinite(minHeightAfter)
      ? minHeightAfter
      : restGroundY,
    maxPenetrationBefore,
    maxPenetrationAfter,
    maxShiftApplied,
    framesAdjusted,
  };
}

/**
 * Evaluates bind-space LBS global, stance, front-paw, and back-paw heights
 * across a `THREE.AnimationClip` without mutating the clip or live rig bones.
 */
export function auditClipGroundContact(
  rigResult: RiggedMeshResult,
  clip: THREE.AnimationClip,
  options: {sampleCount?: number; groundY?: number} = {}
): GroundContactAudit {
  const skeleton = rigResult.skeleton;
  const up = rigResult.frame.up.clone().normalize();
  const boneSets = classifySkeletonBoneSets(rigResult);
  const {meshes, hasLegStance, hasFrontBackSplit} = extractSkinHeightMeshes(
    rigResult,
    boneSets
  );
  const restGroundY =
    options.groundY !== undefined
      ? options.groundY
      : computeRestGroundHeight(meshes, up, hasLegStance);

  if (!skeleton || skeleton.bones.length === 0 || meshes.length === 0) {
    return {
      restGroundY,
      minHeight: restGroundY,
      maxHeight: restGroundY,
      maxPenetration: 0,
      maxHoverClearance: 0,
      stanceMaxClearance: 0,
      frontFootMaxClearance: null,
      backFootMaxClearance: null,
      worstTime: 0,
      samplesEvaluated: 0,
    };
  }

  const bindTransforms = extractBindTransformsFromSkeleton(
    skeleton,
    skeleton.bones
  );
  const trackByKey = new Map<string, THREE.KeyframeTrack>();
  for (const tr of clip.tracks) trackByKey.set(tr.name, tr);

  const sampleTimes: number[] = [];
  const sampleCount = options.sampleCount;
  if (typeof sampleCount === 'number' && sampleCount > 0) {
    for (let i = 0; i <= sampleCount; i++) {
      sampleTimes.push((i / sampleCount) * clip.duration);
    }
  } else {
    const refTrack =
      trackByKey.get(`${rigResult.rootBone.name}.position`) ?? clip.tracks[0];
    if (refTrack && refTrack.times.length > 0) {
      for (let i = 0; i < refTrack.times.length; i++) {
        sampleTimes.push(refTrack.times[i]);
      }
    } else {
      sampleTimes.push(0);
    }
  }

  const nB = skeleton.bones.length;
  const savedPos = skeleton.bones.map((b) => b.position.clone());
  const savedQuat = skeleton.bones.map((b) => b.quaternion.clone());
  const savedScale = skeleton.bones.map((b) => b.scale.clone());

  rigResult.rootGroup.updateWorldMatrix(true, true);
  const invRootWorld = new THREE.Matrix4();
  if (Math.abs(rigResult.rootGroup.matrixWorld.determinant()) > 1e-12) {
    invRootWorld.copy(rigResult.rootGroup.matrixWorld).invert();
  }

  const localBoneMat = new THREE.Matrix4();
  const skinMat = new THREE.Matrix4();
  const upRows = new Float32Array(nB * 4);

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  let maxPenetration = 0;
  let maxHoverClearance = 0;
  let stanceMaxClearance = 0;
  let frontFootMaxClearance = 0;
  let backFootMaxClearance = 0;
  let worstTime = 0;

  try {
    for (const t of sampleTimes) {
      for (let bi = 0; bi < nB; bi++) {
        const bone = skeleton.bones[bi];
        const bind = bindTransforms?.get(bone.name);
        const pTrack = trackByKey.get(`${bone.name}.position`);
        if (pTrack) {
          const pv = evaluateKeyframeTrackAtTime(pTrack, t);
          bone.position.set(pv[0], pv[1], pv[2]);
        } else if (bind) {
          bone.position.copy(bind.position);
        } else {
          bone.position.copy(savedPos[bi]);
        }
        const qTrack = trackByKey.get(`${bone.name}.quaternion`);
        if (qTrack) {
          const qv = evaluateKeyframeTrackAtTime(qTrack, t);
          bone.quaternion.set(qv[0], qv[1], qv[2], qv[3]).normalize();
        } else if (bind) {
          bone.quaternion.copy(bind.quaternion);
        } else {
          bone.quaternion.copy(savedQuat[bi]);
        }
        if (bind) {
          bone.scale.copy(bind.scale);
        } else {
          bone.scale.set(1, 1, 1);
        }
      }
      rigResult.rootGroup.updateMatrixWorld(true);
      const snap = evaluateSkinnedHeights(
        meshes,
        skeleton,
        invRootWorld,
        up,
        hasLegStance,
        localBoneMat,
        skinMat,
        upRows
      );
      if (snap.allMinY < minHeight) {
        minHeight = snap.allMinY;
        worstTime = t;
      }
      if (snap.allMinY > maxHeight) maxHeight = snap.allMinY;
      const pen = Math.max(0, restGroundY - snap.allMinY);
      if (pen > maxPenetration) maxPenetration = pen;
      const clear = Math.max(0, snap.allMinY - restGroundY);
      if (clear > maxHoverClearance) maxHoverClearance = clear;
      const stClear = Math.max(0, snap.stanceMinY - restGroundY);
      if (stClear > stanceMaxClearance) stanceMaxClearance = stClear;
      if (hasFrontBackSplit && Number.isFinite(snap.frontMinY)) {
        const fc = Math.max(0, snap.frontMinY - restGroundY);
        if (fc > frontFootMaxClearance) frontFootMaxClearance = fc;
      }
      if (hasFrontBackSplit && Number.isFinite(snap.backMinY)) {
        const bc = Math.max(0, snap.backMinY - restGroundY);
        if (bc > backFootMaxClearance) backFootMaxClearance = bc;
      }
    }
  } finally {
    for (let bi = 0; bi < nB; bi++) {
      skeleton.bones[bi].position.copy(savedPos[bi]);
      skeleton.bones[bi].quaternion.copy(savedQuat[bi]);
      skeleton.bones[bi].scale.copy(savedScale[bi]);
    }
    rigResult.rootGroup.updateMatrixWorld(true);
  }

  return {
    restGroundY,
    minHeight: Number.isFinite(minHeight) ? minHeight : restGroundY,
    maxHeight: Number.isFinite(maxHeight) ? maxHeight : restGroundY,
    maxPenetration,
    maxHoverClearance,
    stanceMaxClearance,
    frontFootMaxClearance: hasFrontBackSplit ? frontFootMaxClearance : null,
    backFootMaxClearance: hasFrontBackSplit ? backFootMaxClearance : null,
    worstTime,
    samplesEvaluated: sampleTimes.length,
  };
}
