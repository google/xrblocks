/**
 * Plan sanitizers, cyclic SQUAD & harmonic `THREE.AnimationClip` compilers,
 * LBS edge-stretch deformation auditor, and amplitude damper for
 * `generative3d` prompt-driven motion synthesis.
 */

import * as THREE from 'three';

import {
  enforceClipGroundContact,
  extractBindTransformsFromSkeleton,
} from './GroundContact.js';
import {
  DEG2RAD,
  RAD2DEG,
  ROOT_OFFSET_LIMITS,
  clampAxis,
  enforceCumulativeChainBudgets,
  extractRigDescriptor,
  getPhysiologicalLimits,
  isRecord,
  isRiggedMeshResult,
  normalizeBoneName,
  roundNum,
  safeNum,
  selectMotionGroundContactMode,
} from './MotionDescriptor.js';
import type {
  CharacterFrame,
  ClipDeformationAudit,
  CompiledMotionAnimation,
  GroundContactResult,
  MotionAxisChannels,
  MotionCompileOptions,
  MotionHarmonicChannel,
  MotionKeyframePose,
  MotionRepresentation,
  MotionSanitizeStats,
  RigDescriptor,
  RigSkeletonData,
  RiggedMeshResult,
  SanitizedHarmonicPlan,
  SanitizedKeyframePlan,
  SanitizedMotionPlan,
  Vec3,
} from './RiggingTypes.js';

// ============================================================================
// Quaternion Math, Character-Frame Deltas & Cyclic Spline Interpolation
// ============================================================================

/**
 * Composes character-frame Euler angles `(pitchDeg, yawDeg, rollDeg)` into a
 * unit quaternion (`q_roll(forward) * q_yaw(up) * q_pitch(right)`) matching
 * the right-handed orthonormal character frame (`left x up = forward`).
 */
export function characterEulerToQuat(
  pitchDeg: number,
  yawDeg: number,
  rollDeg: number,
  frame: Pick<CharacterFrame, 'up' | 'right' | 'forward'>
): THREE.Quaternion {
  const q = new THREE.Quaternion();
  const dq = new THREE.Quaternion();
  if (Math.abs(pitchDeg) > 1e-6) {
    dq.setFromAxisAngle(frame.right, pitchDeg * DEG2RAD);
    q.premultiply(dq);
  }
  if (Math.abs(yawDeg) > 1e-6) {
    dq.setFromAxisAngle(frame.up, yawDeg * DEG2RAD);
    q.premultiply(dq);
  }
  if (Math.abs(rollDeg) > 1e-6) {
    dq.setFromAxisAngle(frame.forward, rollDeg * DEG2RAD);
    q.premultiply(dq);
  }
  return q.normalize();
}

/**
 * Converts a character-frame world delta quaternion `qWorldDelta` into a bone's
 * local space given its local rest quaternion `restQuat` and bind-pose
 * character-space quaternion `restWorldQuat`:
 *
 *   `q_local = q_rest * (q_world_rest^-1 * q_world_delta * q_world_rest)`
 *
 * Preserves exact identity (`q_world_delta`) when all rest quaternions are
 * identity (AutoSkinner) while remaining exact on external glTF rigs with
 * arbitrary non-identity pre-rotations or bone rolls.
 */
export function applyCharacterDeltaToRestQuat(
  restQuat: THREE.Quaternion,
  restWorldQuat: THREE.Quaternion,
  qWorldDelta: THREE.Quaternion
): THREE.Quaternion {
  const invWorldRest = restWorldQuat.clone().invert();
  const qLocalDelta = invWorldRest
    .multiply(qWorldDelta)
    .multiply(restWorldQuat);
  return restQuat.clone().multiply(qLocalDelta).normalize();
}

function clampFps(rawFps: unknown): number {
  return THREE.MathUtils.clamp(Math.round(safeNum(rawFps, 30)), 1, 120);
}

function quatLog(q: THREE.Quaternion): THREE.Vector3 {
  const n = Math.hypot(q.x, q.y, q.z);
  const w = THREE.MathUtils.clamp(q.w, -1, 1);
  if (n < 1e-8) return new THREE.Vector3(0, 0, 0);
  const theta = Math.atan2(n, w);
  const s = theta / n;
  return new THREE.Vector3(q.x * s, q.y * s, q.z * s);
}

function quatExp(v: THREE.Vector3): THREE.Quaternion {
  const theta = v.length();
  if (theta < 1e-8) return new THREE.Quaternion(0, 0, 0, 1);
  const s = Math.sin(theta) / theta;
  return new THREE.Quaternion(
    v.x * s,
    v.y * s,
    v.z * s,
    Math.cos(theta)
  ).normalize();
}

function alignQuatTo(
  q: THREE.Quaternion,
  ref: THREE.Quaternion
): THREE.Quaternion {
  const out = q.clone();
  if (out.dot(ref) < 0) out.set(-out.x, -out.y, -out.z, -out.w);
  return out;
}

function computeCyclicSquadTangents(
  qs: readonly THREE.Quaternion[],
  phases: readonly number[]
): THREE.Quaternion[] {
  const n = qs.length;
  if (n <= 2) return qs.map((q) => q.clone());
  const tangents: THREE.Quaternion[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const iPrev = (i - 1 + n) % n;
    const iNext = (i + 1) % n;
    const qi = qs[i];
    const qPrev = alignQuatTo(qs[iPrev], qi);
    const qNext = alignQuatTo(qs[iNext], qi);

    let dtPrev = phases[i] - phases[iPrev];
    if (dtPrev <= 0) dtPrev += 1.0;
    let dtNext = phases[iNext] - phases[i];
    if (dtNext <= 0) dtNext += 1.0;
    const dtSum = Math.max(dtPrev + dtNext, 1e-6);
    const wNext = dtPrev / dtSum;
    const wPrev = dtNext / dtSum;

    const qiInv = qi.clone().invert();
    const logNext = quatLog(qiInv.clone().multiply(qNext));
    const logPrev = quatLog(qiInv.clone().multiply(qPrev));
    const avg = logNext
      .multiplyScalar(wNext)
      .add(logPrev.multiplyScalar(wPrev))
      .multiplyScalar(-0.5);
    tangents[i] = qi.clone().multiply(quatExp(avg)).normalize();
  }
  return tangents;
}

function evalSquad(
  q0: THREE.Quaternion,
  q1Raw: THREE.Quaternion,
  s0Raw: THREE.Quaternion,
  s1Raw: THREE.Quaternion,
  u: number
): THREE.Quaternion {
  const q1 = alignQuatTo(q1Raw, q0);
  const s0 = alignQuatTo(s0Raw, q0);
  const s1 = alignQuatTo(s1Raw, q1);
  const slerpQ = q0.clone().slerp(q1, u);
  const slerpS = s0.clone().slerp(s1, u);
  const h = 2 * u * (1 - u);
  return slerpQ.slerp(slerpS, h).normalize();
}

function evalCatmullRomVec3(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  u: number
): THREE.Vector3 {
  const u2 = u * u;
  const u3 = u2 * u;
  const evalAxis = (v0: number, v1: number, v2: number, v3: number): number =>
    0.5 *
    (2 * v1 +
      (-v0 + v2) * u +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * u2 +
      (-v0 + 3 * v1 - 3 * v2 + v3) * u3);
  return new THREE.Vector3(
    evalAxis(p0.x, p1.x, p2.x, p3.x),
    evalAxis(p0.y, p1.y, p2.y, p3.y),
    evalAxis(p0.z, p1.z, p2.z, p3.z)
  );
}

function quatAngleDeg(qA: THREE.Quaternion, qB: THREE.Quaternion): number {
  const d = Math.min(1.0, Math.abs(qA.dot(qB)));
  return 2 * Math.acos(d) * RAD2DEG;
}

function parseEulerTriplet(raw: unknown): Vec3 {
  if (Array.isArray(raw)) {
    return [safeNum(raw[0], 0), safeNum(raw[1], 0), safeNum(raw[2], 0)];
  }
  if (isRecord(raw)) {
    return [
      safeNum(raw.pitch ?? raw.rx ?? raw.x, 0),
      safeNum(raw.yaw ?? raw.ry ?? raw.y, 0),
      safeNum(raw.roll ?? raw.rz ?? raw.z, 0),
    ];
  }
  return [0, 0, 0];
}

// ============================================================================
// Representation 1: Sparse Keyframe Pose Sequence Sanitizer & Compiler
// ============================================================================

export function sanitizeKeyframePlan(
  rawPlan: unknown,
  descriptor: RigDescriptor,
  options: Pick<MotionCompileOptions, 'enableClamp' | 'clipName'> = {}
): {plan: SanitizedKeyframePlan; stats: MotionSanitizeStats} {
  const enableClamp = options.enableClamp !== false;
  const stats: MotionSanitizeStats = {
    unknownBonesDropped: [],
    clampCount: 0,
    cumulativeChainClamps: 0,
    maxPreClampAngleDeg: 0,
    clampedSamples: [],
    rawKeyframeCount: 0,
    sanitizedKeyframeCount: 0,
    rawLoopQuatErrorDeg: 0,
    rawLoopPosErrorFrac: 0,
  };

  if (!isRecord(rawPlan) || !Array.isArray(rawPlan.keyframes)) {
    throw new Error('Keyframe plan missing `keyframes` array.');
  }

  const clipName =
    String(
      rawPlan.clip_name ?? rawPlan.name ?? options.clipName ?? 'MotionAction'
    )
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || 'MotionAction';
  const durationSec = THREE.MathUtils.clamp(
    safeNum(rawPlan.duration_sec ?? rawPlan.duration, 1.5),
    0.5,
    4.0
  );
  const description = String(rawPlan.description ?? '').slice(0, 400);

  const droppedSet = new Set<string>();
  const rawKfs = rawPlan.keyframes.filter((k): k is Record<string, unknown> =>
    isRecord(k)
  );
  stats.rawKeyframeCount = rawKfs.length;
  if (rawKfs.length < 2) {
    throw new Error(
      `Keyframe plan requires at least 2 keyframes, got ${rawKfs.length}.`
    );
  }

  const parsed: MotionKeyframePose[] = rawKfs.map((kf, idx) => {
    const phase = THREE.MathUtils.clamp(
      safeNum(kf.phase, idx / rawKfs.length),
      0.0,
      1.0
    );
    const roField = kf.root_offset;
    const roRaw = Array.isArray(roField)
      ? roField
      : isRecord(roField)
        ? [roField.left, roField.up, roField.forward]
        : [0, 0, 0];
    const rootOffset: Vec3 = [
      enableClamp
        ? THREE.MathUtils.clamp(
            safeNum(roRaw[0], 0),
            ROOT_OFFSET_LIMITS.left[0],
            ROOT_OFFSET_LIMITS.left[1]
          )
        : safeNum(roRaw[0], 0),
      enableClamp
        ? THREE.MathUtils.clamp(
            safeNum(roRaw[1], 0),
            ROOT_OFFSET_LIMITS.up[0],
            ROOT_OFFSET_LIMITS.up[1]
          )
        : safeNum(roRaw[1], 0),
      enableClamp
        ? THREE.MathUtils.clamp(
            safeNum(roRaw[2], 0),
            ROOT_OFFSET_LIMITS.forward[0],
            ROOT_OFFSET_LIMITS.forward[1]
          )
        : safeNum(roRaw[2], 0),
    ];

    const bonesOut: Record<string, Vec3> = {};
    const rawBones = isRecord(kf.bones) ? kf.bones : {};
    for (const [rawBn, val] of Object.entries(rawBones)) {
      const resolved =
        descriptor.normalizedNameLookup.get(rawBn) ??
        descriptor.normalizedNameLookup.get(normalizeBoneName(rawBn));
      if (!resolved) {
        droppedSet.add(rawBn);
        continue;
      }
      const bInfo = descriptor.boneMap.get(resolved)!;
      let [p, y, r] = parseEulerTriplet(val);
      if (enableClamp) {
        const lim = getPhysiologicalLimits(bInfo, descriptor.postureSummary);
        p = clampAxis(p, lim.pitch, stats, `kf${idx}.${resolved}.pitch`);
        y = clampAxis(y, lim.yaw, stats, `kf${idx}.${resolved}.yaw`);
        r = clampAxis(r, lim.roll, stats, `kf${idx}.${resolved}.roll`);
      } else {
        stats.maxPreClampAngleDeg = Math.max(
          stats.maxPreClampAngleDeg,
          Math.abs(p),
          Math.abs(y),
          Math.abs(r)
        );
      }
      bonesOut[resolved] = [p, y, r];
    }

    if (enableClamp) {
      enforceCumulativeChainBudgets(bonesOut, descriptor, stats);
    }

    return {
      phase,
      label: String(kf.label ?? `kf_${idx}`),
      root_offset: rootOffset,
      bones: bonesOut,
    };
  });

  stats.unknownBonesDropped = [...droppedSet];
  parsed.sort((a, b) => a.phase - b.phase);

  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  if (last.phase >= 0.96 && first.phase <= 0.04) {
    let maxDeg = 0;
    for (const b of descriptor.bones) {
      const e0 = first.bones[b.name] ?? [0, 0, 0];
      const e1 = last.bones[b.name] ?? [0, 0, 0];
      const q0 = characterEulerToQuat(e0[0], e0[1], e0[2], descriptor.frame);
      const q1 = characterEulerToQuat(e1[0], e1[1], e1[2], descriptor.frame);
      maxDeg = Math.max(maxDeg, quatAngleDeg(q0, q1));
    }
    stats.rawLoopQuatErrorDeg = roundNum(maxDeg, 3);
    stats.rawLoopPosErrorFrac = roundNum(
      Math.hypot(
        last.root_offset[0] - first.root_offset[0],
        last.root_offset[1] - first.root_offset[1],
        last.root_offset[2] - first.root_offset[2]
      ),
      4
    );
    parsed.pop();
  }

  const deduped: MotionKeyframePose[] = [];
  for (const kf of parsed) {
    if (
      deduped.length === 0 ||
      kf.phase - deduped[deduped.length - 1].phase >= 0.02
    ) {
      deduped.push(kf);
    }
  }
  if (deduped.length < 2) {
    throw new Error(
      'Keyframe plan collapsed to fewer than 2 distinct phases after deduplication.'
    );
  }
  const phaseShift = deduped[0].phase;
  if (phaseShift > 1e-4) {
    for (const kf of deduped) kf.phase = roundNum(kf.phase - phaseShift, 5);
  }
  stats.sanitizedKeyframeCount = deduped.length;

  return {
    plan: {
      representation: 'keyframes',
      clip_name: clipName,
      duration_sec: durationSec,
      description,
      keyframes: deduped,
    },
    stats,
  };
}

export function compileKeyframeClip(
  sanitizedPlan: SanitizedKeyframePlan,
  descriptor: RigDescriptor,
  options: Pick<MotionCompileOptions, 'fps'> = {}
): THREE.AnimationClip {
  const fps = clampFps(options.fps);
  const numSteps = Math.max(12, Math.round(sanitizedPlan.duration_sec * fps));
  const duration = numSteps / fps;
  const kfs = sanitizedPlan.keyframes;
  const n = kfs.length;
  const phases = kfs.map((k) => k.phase);
  const {frame, charExtent, bones, rootBoneName, rootRestPos} = descriptor;

  const boneControlQuats = new Map<string, THREE.Quaternion[]>();
  const boneSquadTangents = new Map<string, THREE.Quaternion[]>();
  for (const b of bones) {
    const qs: THREE.Quaternion[] = [];
    for (let i = 0; i < n; i++) {
      const [p, y, r] = kfs[i].bones[b.name] ?? [0, 0, 0];
      const qDelta = characterEulerToQuat(p, y, r, frame);
      const q = applyCharacterDeltaToRestQuat(
        b.restQuat,
        b.restWorldQuat,
        qDelta
      );
      if (i > 0 && q.dot(qs[i - 1]) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      qs.push(q);
    }
    boneControlQuats.set(b.name, qs);
    boneSquadTangents.set(b.name, computeCyclicSquadTangents(qs, phases));
  }

  const rootControlPts = kfs.map((k) => {
    const [oL, oU, oF] = k.root_offset;
    return new THREE.Vector3()
      .addScaledVector(frame.left, oL * charExtent)
      .addScaledVector(frame.up, oU * charExtent)
      .addScaledVector(frame.forward, oF * charExtent);
  });

  const times = new Float32Array(numSteps + 1);
  const rootPosVals = new Float32Array((numSteps + 1) * 3);
  const quatValsMap = new Map<string, Float32Array>(
    bones.map((b) => [b.name, new Float32Array((numSteps + 1) * 4)])
  );
  const prevQuatMap = new Map<string, THREE.Quaternion>();

  for (let step = 0; step <= numSteps; step++) {
    times[step] = step / fps;
    const phase = step === numSteps ? 0.0 : step / numSteps;

    let i0 = n - 1;
    for (let i = 0; i < n; i++) {
      const nextPhase = i + 1 < n ? phases[i + 1] : 1.0;
      if (phase >= phases[i] - 1e-9 && phase < nextPhase) {
        i0 = i;
        break;
      }
    }
    const i1 = (i0 + 1) % n;
    const pStart = phases[i0];
    const pEnd = i0 + 1 < n ? phases[i0 + 1] : 1.0;
    const span = Math.max(pEnd - pStart, 1e-6);
    const u = THREE.MathUtils.clamp((phase - pStart) / span, 0, 1);

    const iPrev = (i0 - 1 + n) % n;
    const iNext2 = (i1 + 1) % n;
    const rDelta = evalCatmullRomVec3(
      rootControlPts[iPrev],
      rootControlPts[i0],
      rootControlPts[i1],
      rootControlPts[iNext2],
      u
    );
    rootPosVals[step * 3 + 0] = rootRestPos.x + rDelta.x;
    rootPosVals[step * 3 + 1] = rootRestPos.y + rDelta.y;
    rootPosVals[step * 3 + 2] = rootRestPos.z + rDelta.z;

    for (const b of bones) {
      const qs = boneControlQuats.get(b.name)!;
      const ss = boneSquadTangents.get(b.name)!;
      const q =
        step === numSteps
          ? qs[0].clone()
          : evalSquad(qs[i0], qs[i1], ss[i0], ss[i1], u);
      const prev = prevQuatMap.get(b.name);
      if (prev && q.dot(prev) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prevQuatMap.set(b.name, q.clone());
      const arr = quatValsMap.get(b.name)!;
      arr[step * 4 + 0] = q.x;
      arr[step * 4 + 1] = q.y;
      arr[step * 4 + 2] = q.z;
      arr[step * 4 + 3] = q.w;
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];
  if (rootBoneName && descriptor.boneMap.has(rootBoneName)) {
    tracks.push(
      new THREE.VectorKeyframeTrack(
        `${rootBoneName}.position`,
        times,
        rootPosVals
      )
    );
  }
  for (const b of bones) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${b.name}.quaternion`,
        times,
        quatValsMap.get(b.name)!
      )
    );
  }

  return new THREE.AnimationClip(sanitizedPlan.clip_name, duration, tracks);
}

// ============================================================================
// Representation 2: Parametric Harmonic / Traveling-Wave Compiler
// ============================================================================

function sanitizeHarmonicChannel(
  raw: unknown,
  defaultFreq = 1
): MotionHarmonicChannel | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return {
      base: safeNum(raw, 0),
      amp: 0,
      freq: 1,
      phase: 0,
      amp2: 0,
      phase2: 0,
      lag_per_bone: 0,
      amp_growth: 0,
    };
  }
  if (!isRecord(raw)) return null;
  const freq = THREE.MathUtils.clamp(
    Math.round(safeNum(raw.freq ?? raw.frequency, defaultFreq)),
    1,
    4
  );
  return {
    base: safeNum(raw.base ?? raw.offset ?? raw.mean, 0),
    amp: safeNum(raw.amp ?? raw.amplitude, 0),
    freq,
    phase: safeNum(raw.phase, 0),
    amp2: safeNum(raw.amp2, 0),
    phase2: safeNum(raw.phase2, 0),
    lag_per_bone: THREE.MathUtils.clamp(
      safeNum(raw.lag_per_bone ?? raw.phase_lag ?? raw.lag, 0),
      -0.5,
      0.5
    ),
    amp_growth: THREE.MathUtils.clamp(
      safeNum(raw.amp_growth ?? raw.growth, 0),
      -0.45,
      0.8
    ),
  };
}

function evalHarmonicChannel(
  ch: MotionHarmonicChannel | null | undefined,
  p: number,
  boneIdx = 0
): number {
  if (!ch) return 0;
  const scale = Math.max(0.15, 1.0 + boneIdx * ch.amp_growth);
  const ph1 = ch.phase - boneIdx * ch.lag_per_bone;
  const ph2 = ch.phase2 - boneIdx * ch.lag_per_bone * 2.0;
  return (
    ch.base +
    ch.amp * scale * Math.sin(2 * Math.PI * (ch.freq * p + ph1)) +
    ch.amp2 * scale * Math.sin(2 * Math.PI * (2 * ch.freq * p + ph2))
  );
}

export function sanitizeHarmonicPlan(
  rawPlan: unknown,
  descriptor: RigDescriptor,
  options: Pick<MotionCompileOptions, 'clipName'> = {}
): {plan: SanitizedHarmonicPlan; stats: MotionSanitizeStats} {
  const stats: MotionSanitizeStats = {
    unknownBonesDropped: [],
    unknownChainsDropped: [],
    clampCount: 0,
    cumulativeChainClamps: 0,
    maxPreClampAngleDeg: 0,
    clampedSamples: [],
    rawLoopQuatErrorDeg: 0.0,
    rawLoopPosErrorFrac: 0.0,
  };

  if (!isRecord(rawPlan)) {
    throw new Error('Harmonic plan must be a JSON object.');
  }

  const clipName =
    String(
      rawPlan.clip_name ?? rawPlan.name ?? options.clipName ?? 'MotionHarmonic'
    )
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || 'MotionHarmonic';
  const durationSec = THREE.MathUtils.clamp(
    safeNum(rawPlan.duration_sec ?? rawPlan.duration, 1.4),
    0.5,
    4.0
  );
  const description = String(rawPlan.description ?? '').slice(0, 400);

  const rawRootField = rawPlan.root ?? rawPlan.root_offset;
  const rawRoot = isRecord(rawRootField) ? rawRootField : {};
  const root = {
    left: sanitizeHarmonicChannel(rawRoot.left ?? rawRoot.x),
    up: sanitizeHarmonicChannel(rawRoot.up ?? rawRoot.y),
    forward: sanitizeHarmonicChannel(rawRoot.forward ?? rawRoot.z),
  };

  const chainsOut: Record<string, MotionAxisChannels> = {};
  const rawChains = isRecord(rawPlan.chains) ? rawPlan.chains : {};
  for (const [cKey, cSpec] of Object.entries(rawChains)) {
    const normChain =
      cKey.trim().toLowerCase() === 'spine'
        ? 'trunk'
        : cKey.trim().toLowerCase();
    if (!Object.hasOwn(descriptor.chains, normChain)) {
      stats.unknownChainsDropped!.push(cKey);
      continue;
    }
    if (!isRecord(cSpec)) continue;
    chainsOut[normChain] = {
      pitch: sanitizeHarmonicChannel(cSpec.pitch),
      yaw: sanitizeHarmonicChannel(cSpec.yaw),
      roll: sanitizeHarmonicChannel(cSpec.roll),
    };
  }

  const bonesOut: Record<string, MotionAxisChannels> = {};
  const rawBones = isRecord(rawPlan.bones) ? rawPlan.bones : {};
  const droppedBones = new Set<string>();
  for (const [rawBn, bSpec] of Object.entries(rawBones)) {
    const resolved =
      descriptor.normalizedNameLookup.get(rawBn) ??
      descriptor.normalizedNameLookup.get(normalizeBoneName(rawBn));
    if (!resolved) {
      droppedBones.add(rawBn);
      continue;
    }
    if (!isRecord(bSpec)) continue;
    bonesOut[resolved] = {
      pitch: sanitizeHarmonicChannel(bSpec.pitch),
      yaw: sanitizeHarmonicChannel(bSpec.yaw),
      roll: sanitizeHarmonicChannel(bSpec.roll),
    };
  }
  stats.unknownBonesDropped = [...droppedBones];

  if (
    Object.keys(chainsOut).length === 0 &&
    Object.keys(bonesOut).length === 0
  ) {
    throw new Error(
      'Harmonic plan has neither valid `chains` nor valid `bones` channels.'
    );
  }

  return {
    plan: {
      representation: 'harmonic',
      clip_name: clipName,
      duration_sec: durationSec,
      description,
      root,
      chains: chainsOut,
      bones: bonesOut,
    },
    stats,
  };
}

export function compileHarmonicClip(
  sanitizedPlan: SanitizedHarmonicPlan,
  descriptor: RigDescriptor,
  stats?: MotionSanitizeStats | null,
  options: Pick<MotionCompileOptions, 'enableClamp' | 'fps'> = {}
): THREE.AnimationClip {
  const enableClamp = options.enableClamp !== false;
  const fps = clampFps(options.fps);
  const numSteps = Math.max(12, Math.round(sanitizedPlan.duration_sec * fps));
  const duration = numSteps / fps;
  const {frame, charExtent, bones, rootBoneName, rootRestPos} = descriptor;
  const clampStats: MotionSanitizeStats = stats ?? {
    unknownBonesDropped: [],
    clampCount: 0,
    cumulativeChainClamps: 0,
    maxPreClampAngleDeg: 0,
    clampedSamples: [],
    rawLoopQuatErrorDeg: 0,
    rawLoopPosErrorFrac: 0,
  };

  const times = new Float32Array(numSteps + 1);
  const rootPosVals = new Float32Array((numSteps + 1) * 3);
  const quatValsMap = new Map<string, Float32Array>(
    bones.map((b) => [b.name, new Float32Array((numSteps + 1) * 4)])
  );
  const prevQuatMap = new Map<string, THREE.Quaternion>();

  for (let step = 0; step <= numSteps; step++) {
    times[step] = step / fps;
    const p = step === numSteps ? 0.0 : step / numSteps;

    let oL = evalHarmonicChannel(sanitizedPlan.root?.left, p, 0);
    let oU = evalHarmonicChannel(sanitizedPlan.root?.up, p, 0);
    let oF = evalHarmonicChannel(sanitizedPlan.root?.forward, p, 0);
    if (enableClamp) {
      oL = THREE.MathUtils.clamp(
        oL,
        ROOT_OFFSET_LIMITS.left[0],
        ROOT_OFFSET_LIMITS.left[1]
      );
      oU = THREE.MathUtils.clamp(
        oU,
        ROOT_OFFSET_LIMITS.up[0],
        ROOT_OFFSET_LIMITS.up[1]
      );
      oF = THREE.MathUtils.clamp(
        oF,
        ROOT_OFFSET_LIMITS.forward[0],
        ROOT_OFFSET_LIMITS.forward[1]
      );
    }
    const rDelta = new THREE.Vector3()
      .addScaledVector(frame.left, oL * charExtent)
      .addScaledVector(frame.up, oU * charExtent)
      .addScaledVector(frame.forward, oF * charExtent);
    rootPosVals[step * 3 + 0] = rootRestPos.x + rDelta.x;
    rootPosVals[step * 3 + 1] = rootRestPos.y + rDelta.y;
    rootPosVals[step * 3 + 2] = rootRestPos.z + rDelta.z;

    const stepPose: Record<string, Vec3> = {};
    for (const b of bones) {
      const cSpec = Object.hasOwn(sanitizedPlan.chains, b.chain)
        ? sanitizedPlan.chains[b.chain]
        : undefined;
      const bSpec = Object.hasOwn(sanitizedPlan.bones, b.name)
        ? sanitizedPlan.bones[b.name]
        : undefined;
      let pitch = bSpec?.pitch
        ? evalHarmonicChannel(bSpec.pitch, p, 0)
        : evalHarmonicChannel(cSpec?.pitch, p, b.chainIndex);
      let yaw = bSpec?.yaw
        ? evalHarmonicChannel(bSpec.yaw, p, 0)
        : evalHarmonicChannel(cSpec?.yaw, p, b.chainIndex);
      let roll = bSpec?.roll
        ? evalHarmonicChannel(bSpec.roll, p, 0)
        : evalHarmonicChannel(cSpec?.roll, p, b.chainIndex);

      if (enableClamp) {
        const lim = getPhysiologicalLimits(b, descriptor.postureSummary);
        pitch = clampAxis(
          pitch,
          lim.pitch,
          clampStats,
          `s${step}.${b.name}.pitch`
        );
        yaw = clampAxis(yaw, lim.yaw, clampStats, `s${step}.${b.name}.yaw`);
        roll = clampAxis(roll, lim.roll, clampStats, `s${step}.${b.name}.roll`);
      } else {
        clampStats.maxPreClampAngleDeg = Math.max(
          clampStats.maxPreClampAngleDeg,
          Math.abs(pitch),
          Math.abs(yaw),
          Math.abs(roll)
        );
      }
      stepPose[b.name] = [pitch, yaw, roll];
    }

    if (enableClamp) {
      enforceCumulativeChainBudgets(stepPose, descriptor, clampStats);
    }

    for (const b of bones) {
      const [pitch, yaw, roll] = stepPose[b.name];
      const qDelta = characterEulerToQuat(pitch, yaw, roll, frame);
      const q = applyCharacterDeltaToRestQuat(
        b.restQuat,
        b.restWorldQuat,
        qDelta
      );
      const prev = prevQuatMap.get(b.name);
      if (prev && q.dot(prev) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prevQuatMap.set(b.name, q.clone());

      const arr = quatValsMap.get(b.name)!;
      arr[step * 4 + 0] = q.x;
      arr[step * 4 + 1] = q.y;
      arr[step * 4 + 2] = q.z;
      arr[step * 4 + 3] = q.w;
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];
  if (rootBoneName && descriptor.boneMap.has(rootBoneName)) {
    tracks.push(
      new THREE.VectorKeyframeTrack(
        `${rootBoneName}.position`,
        times,
        rootPosVals
      )
    );
  }
  for (const b of bones) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${b.name}.quaternion`,
        times,
        quatValsMap.get(b.name)!
      )
    );
  }

  return new THREE.AnimationClip(sanitizedPlan.clip_name, duration, tracks);
}

// ============================================================================
// Pure-TS Online Deformation, Loop Continuity & Safety Auditor
// ============================================================================

function evaluateTrackAtTime(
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

/**
 * Pure-TS online deformation & loop continuity audit of any
 * `THREE.AnimationClip` against a {@link RiggedMeshResult} (or track-only audit
 * when given {@link RigSkeletonData}). Non-mutating: restores live bone poses.
 */
export function auditClipDeformation(
  rigResult: RiggedMeshResult | RigSkeletonData | null | undefined,
  clip: THREE.AnimationClip,
  options: Pick<MotionCompileOptions, 'sampleCount'> = {}
): ClipDeformationAudit {
  const t0 = performance.now();
  const sampleCount = options.sampleCount ?? 12;

  let maxLoopQuatDeg = 0;
  let maxLoopPosErr = 0;
  let hemisphereFlips = 0;
  let maxBoneAngleDeg = 0;

  const trackByKey = new Map<string, THREE.KeyframeTrack>();
  for (const tr of clip.tracks) {
    trackByKey.set(tr.name, tr);
    const n = tr.times.length;
    if (n < 2) continue;
    const stride = tr.getValueSize();
    const v = tr.values;
    if (stride === 4) {
      const qFirst = new THREE.Quaternion(v[0], v[1], v[2], v[3]).normalize();
      const qLast = new THREE.Quaternion(
        v[(n - 1) * 4],
        v[(n - 1) * 4 + 1],
        v[(n - 1) * 4 + 2],
        v[(n - 1) * 4 + 3]
      ).normalize();
      maxLoopQuatDeg = Math.max(maxLoopQuatDeg, quatAngleDeg(qFirst, qLast));

      const qPrev = qFirst.clone();
      const qCur = new THREE.Quaternion();
      const qId = new THREE.Quaternion();
      for (let i = 0; i < n; i++) {
        qCur
          .set(v[i * 4], v[i * 4 + 1], v[i * 4 + 2], v[i * 4 + 3])
          .normalize();
        maxBoneAngleDeg = Math.max(maxBoneAngleDeg, quatAngleDeg(qId, qCur));
        if (i > 0 && qCur.dot(qPrev) < -1e-6) hemisphereFlips++;
        qPrev.copy(qCur);
      }
    } else if (stride === 3) {
      const err = Math.hypot(
        v[(n - 1) * 3] - v[0],
        v[(n - 1) * 3 + 1] - v[1],
        v[(n - 1) * 3 + 2] - v[2]
      );
      maxLoopPosErr = Math.max(maxLoopPosErr, err);
    }
  }

  const baseAudit: ClipDeformationAudit = {
    clipName: clip.name,
    durationSec: roundNum(clip.duration, 4),
    trackCount: clip.tracks.length,
    finalLoopQuatErrorDeg: roundNum(maxLoopQuatDeg, 5),
    finalLoopPosError: roundNum(maxLoopPosErr, 6),
    quatHemisphereFlips: hemisphereFlips,
    maxBoneAngleDeg: roundNum(maxBoneAngleDeg, 2),
    meshAudited: false,
    maxEdgeStretch: null,
    p99EdgeStretch: null,
    minEdgeRatio: null,
    maxEdgesGt2x: null,
    maxEdgesGt2_5x: null,
    worstFrame: null,
    worstEdgeBones: null,
    auditMs: 0,
  };

  if (!rigResult || !isRiggedMeshResult(rigResult)) {
    baseAudit.auditMs = roundNum(performance.now() - t0, 1);
    return baseAudit;
  }

  const skinnedMeshes =
    rigResult.skinnedMeshes ??
    (rigResult.skinnedMesh ? [rigResult.skinnedMesh] : []);
  const skeleton = rigResult.skeleton;
  if (!skeleton || skinnedMeshes.length === 0) {
    baseAudit.auditMs = roundNum(performance.now() - t0, 1);
    return baseAudit;
  }

  const savedPos = skeleton.bones.map((b) => b.position.clone());
  const savedQuat = skeleton.bones.map((b) => b.quaternion.clone());
  const savedScale = skeleton.bones.map((b) => b.scale.clone());
  const bindTransforms = extractBindTransformsFromSkeleton(
    skeleton,
    skeleton.bones
  );

  rigResult.rootGroup.updateWorldMatrix(true, true);
  const invRootWorld = new THREE.Matrix4();
  if (Math.abs(rigResult.rootGroup.matrixWorld.determinant()) > 1e-12) {
    invRootWorld.copy(rigResult.rootGroup.matrixWorld).invert();
  }

  try {
    interface AuditMeshData {
      nV: number;
      pos: Float32Array;
      si: Uint16Array;
      sw: Float32Array;
      edgeU: Int32Array;
      edgeV: Int32Array;
      restLen: Float32Array;
      deformed: Float32Array;
    }

    const meshData: AuditMeshData[] = [];
    for (const sm of skinnedMeshes) {
      const geo = sm.geometry;
      const posAttr = geo.getAttribute('position');
      const siAttr = geo.getAttribute('skinIndex');
      const swAttr = geo.getAttribute('skinWeight');
      if (!posAttr || !siAttr || !swAttr) continue;
      const nV = posAttr.count;
      const pos = new Float32Array(nV * 3);
      for (let i = 0; i < nV; i++) {
        pos[i * 3] = posAttr.getX(i);
        pos[i * 3 + 1] = posAttr.getY(i);
        pos[i * 3 + 2] = posAttr.getZ(i);
      }
      const si = new Uint16Array(nV * 4);
      const sw = new Float32Array(nV * 4);
      for (let i = 0; i < nV; i++) {
        si[i * 4] = siAttr.getX(i);
        si[i * 4 + 1] = siAttr.getY(i);
        si[i * 4 + 2] = siAttr.getZ(i);
        si[i * 4 + 3] = siAttr.getW(i);
        sw[i * 4] = swAttr.getX(i);
        sw[i * 4 + 1] = swAttr.getY(i);
        sw[i * 4 + 2] = swAttr.getZ(i);
        sw[i * 4 + 3] = swAttr.getW(i);
      }

      const idxAttr = geo.getIndex();
      const edgeSet = new Set<number>();
      const edgeU: number[] = [];
      const edgeV: number[] = [];
      const restLen: number[] = [];
      const addEdge = (a: number, b: number) => {
        const u = a < b ? a : b;
        const v = a < b ? b : a;
        const key = u * nV + v;
        if (edgeSet.has(key)) return;
        const dx = pos[u * 3] - pos[v * 3];
        const dy = pos[u * 3 + 1] - pos[v * 3 + 1];
        const dz = pos[u * 3 + 2] - pos[v * 3 + 2];
        const d = Math.hypot(dx, dy, dz);
        if (d <= 1e-5) return;
        edgeSet.add(key);
        edgeU.push(u);
        edgeV.push(v);
        restLen.push(d);
      };
      if (idxAttr) {
        const arr = idxAttr.array;
        for (let i = 0; i + 2 < arr.length; i += 3) {
          addEdge(arr[i], arr[i + 1]);
          addEdge(arr[i + 1], arr[i + 2]);
          addEdge(arr[i + 2], arr[i]);
        }
      } else {
        for (let i = 0; i + 2 < nV; i += 3) {
          addEdge(i, i + 1);
          addEdge(i + 1, i + 2);
          addEdge(i + 2, i);
        }
      }
      meshData.push({
        nV,
        pos,
        si,
        sw,
        edgeU: Int32Array.from(edgeU),
        edgeV: Int32Array.from(edgeV),
        restLen: Float32Array.from(restLen),
        deformed: new Float32Array(nV * 3),
      });
    }

    const nB = skeleton.bones.length;
    const skinMats = Array.from({length: nB}, () => new THREE.Matrix4());
    const localBoneMat = new THREE.Matrix4();
    let worstStretch = 0;
    let worstMinRatio = 999;
    let worstGt2 = 0;
    let worstGt25 = 0;
    let worstP99 = 0;
    let worstFrame = 0;
    let worstEdgeBones: ClipDeformationAudit['worstEdgeBones'] = null;

    for (let s = 0; s < sampleCount; s++) {
      const t = (s / sampleCount) * clip.duration;
      for (let bi = 0; bi < nB; bi++) {
        const bone = skeleton.bones[bi];
        const bind = bindTransforms?.get(bone.name);
        const pTrack = trackByKey.get(`${bone.name}.position`);
        if (pTrack) {
          const pv = evaluateTrackAtTime(pTrack, t);
          bone.position.set(pv[0], pv[1], pv[2]);
        } else if (bind) {
          bone.position.copy(bind.position);
        } else {
          bone.position.copy(savedPos[bi]);
        }
        const qTrack = trackByKey.get(`${bone.name}.quaternion`);
        if (qTrack) {
          const qv = evaluateTrackAtTime(qTrack, t);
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
      for (let bi = 0; bi < nB; bi++) {
        localBoneMat.multiplyMatrices(
          invRootWorld,
          skeleton.bones[bi].matrixWorld
        );
        skinMats[bi].multiplyMatrices(localBoneMat, skeleton.boneInverses[bi]);
      }

      let frameGt2 = 0;
      let frameGt25 = 0;
      const frameRatios: number[] = [];

      for (const md of meshData) {
        const {nV, pos, si, sw, deformed, edgeU, edgeV, restLen} = md;
        for (let i = 0; i < nV; i++) {
          const px = pos[i * 3];
          const py = pos[i * 3 + 1];
          const pz = pos[i * 3 + 2];
          let dx = 0;
          let dy = 0;
          let dz = 0;
          for (let k = 0; k < 4; k++) {
            const w = sw[i * 4 + k];
            if (w <= 0) continue;
            const e = skinMats[si[i * 4 + k]].elements;
            dx += w * (e[0] * px + e[4] * py + e[8] * pz + e[12]);
            dy += w * (e[1] * px + e[5] * py + e[9] * pz + e[13]);
            dz += w * (e[2] * px + e[6] * py + e[10] * pz + e[14]);
          }
          deformed[i * 3] = dx;
          deformed[i * 3 + 1] = dy;
          deformed[i * 3 + 2] = dz;
        }

        const nE = edgeU.length;
        for (let eIdx = 0; eIdx < nE; eIdx++) {
          const u = edgeU[eIdx];
          const v = edgeV[eIdx];
          const cur = Math.hypot(
            deformed[u * 3] - deformed[v * 3],
            deformed[u * 3 + 1] - deformed[v * 3 + 1],
            deformed[u * 3 + 2] - deformed[v * 3 + 2]
          );
          const r = cur / restLen[eIdx];
          frameRatios.push(r);
          if (r > 2.0) frameGt2++;
          if (r > 2.5) frameGt25++;
          if (r < worstMinRatio) worstMinRatio = r;
          if (r > worstStretch) {
            worstStretch = r;
            worstFrame = s;
            const fmtW = (vi: number): Array<[string, number]> => {
              const out: Array<[string, number]> = [];
              for (let k = 0; k < 4; k++) {
                const wk = sw[vi * 4 + k];
                if (wk > 1e-3) {
                  out.push([
                    skeleton.bones[si[vi * 4 + k]]?.name ?? '?',
                    roundNum(wk, 3),
                  ]);
                }
              }
              return out;
            };
            worstEdgeBones = {u: fmtW(u), v: fmtW(v)};
          }
        }
      }

      if (frameRatios.length > 0) {
        frameRatios.sort((a, b) => a - b);
        const p99 =
          frameRatios[
            Math.min(
              frameRatios.length - 1,
              Math.floor(frameRatios.length * 0.99)
            )
          ];
        if (p99 > worstP99) worstP99 = p99;
      }
      if (frameGt2 > worstGt2) worstGt2 = frameGt2;
      if (frameGt25 > worstGt25) worstGt25 = frameGt25;
    }

    return {
      ...baseAudit,
      meshAudited: true,
      maxEdgeStretch: roundNum(worstStretch, 3),
      p99EdgeStretch: roundNum(worstP99, 3),
      minEdgeRatio: roundNum(worstMinRatio, 3),
      maxEdgesGt2x: worstGt2,
      maxEdgesGt2_5x: worstGt25,
      worstFrame,
      worstEdgeBones,
      auditMs: roundNum(performance.now() - t0, 1),
    };
  } finally {
    for (let bi = 0; bi < skeleton.bones.length; bi++) {
      skeleton.bones[bi].position.copy(savedPos[bi]);
      skeleton.bones[bi].quaternion.copy(savedQuat[bi]);
      skeleton.bones[bi].scale.copy(savedScale[bi]);
    }
    rigResult.rootGroup.updateMatrixWorld(true);
  }
}

/**
 * Uniformly scales back rotation magnitudes & root offset deltas toward bind
 * pose (online safety valve when LBS edge stretch exceeds `maxAllowedStretch`).
 */
export function dampAnimationClip(
  clip: THREE.AnimationClip,
  descriptor: RigDescriptor,
  scaleFactor: number
): THREE.AnimationClip {
  const s = THREE.MathUtils.clamp(scaleFactor, 0.1, 1.0);
  const newTracks = clip.tracks.map((tr) => {
    const vals = new Float32Array(tr.values);
    const stride = tr.getValueSize();
    const n = tr.times.length;
    if (stride === 4) {
      const bName = tr.name.replace(/\.quaternion$/, '');
      const restQ =
        descriptor.boneMap.get(bName)?.restQuat ?? new THREE.Quaternion();
      const q = new THREE.Quaternion();
      let prev: THREE.Quaternion | null = null;
      for (let i = 0; i < n; i++) {
        q.set(
          vals[i * 4],
          vals[i * 4 + 1],
          vals[i * 4 + 2],
          vals[i * 4 + 3]
        ).normalize();
        const damped = restQ
          .clone()
          .slerp(alignQuatTo(q, restQ), s)
          .normalize();
        if (prev && damped.dot(prev) < 0) {
          damped.set(-damped.x, -damped.y, -damped.z, -damped.w);
        }
        prev = damped.clone();
        vals[i * 4] = damped.x;
        vals[i * 4 + 1] = damped.y;
        vals[i * 4 + 2] = damped.z;
        vals[i * 4 + 3] = damped.w;
      }
      return new THREE.QuaternionKeyframeTrack(
        tr.name,
        new Float32Array(tr.times),
        vals
      );
    }
    if (stride === 3) {
      const r0 = descriptor.rootRestPos;
      for (let i = 0; i < n; i++) {
        vals[i * 3] = r0.x + (vals[i * 3] - r0.x) * s;
        vals[i * 3 + 1] = r0.y + (vals[i * 3 + 1] - r0.y) * s;
        vals[i * 3 + 2] = r0.z + (vals[i * 3 + 2] - r0.z) * s;
      }
      return new THREE.VectorKeyframeTrack(
        tr.name,
        new Float32Array(tr.times),
        vals
      );
    }
    return tr.clone();
  });
  return new THREE.AnimationClip(clip.name, clip.duration, newTracks);
}

/**
 * Compiles an already-parsed motion JSON plan (`keyframes` or `harmonic`)
 * directly into a verified, clamped, seamless looping `THREE.AnimationClip`.
 *
 * Synchronous LBS mesh auditing runs only when `options.autoDampOnStretch` or
 * `options.auditDeformation` is enabled so lightweight interactive compilation
 * stays fast on dense meshes.
 */
export function compileMotionPlan(
  rawPlan: unknown,
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
  options: MotionCompileOptions = {}
): CompiledMotionAnimation {
  const descriptor = extractRigDescriptor(rigOrSkeleton);
  const representation: MotionRepresentation =
    options.representation ??
    (isRecord(rawPlan) && Array.isArray(rawPlan.keyframes)
      ? 'keyframes'
      : 'harmonic');

  let sanitizedPlan: SanitizedMotionPlan;
  let sanitizeStats: MotionSanitizeStats;
  let clip: THREE.AnimationClip;

  if (representation === 'keyframes') {
    const res = sanitizeKeyframePlan(rawPlan, descriptor, options);
    sanitizedPlan = res.plan;
    sanitizeStats = res.stats;
    clip = compileKeyframeClip(res.plan, descriptor, options);
  } else if (representation === 'harmonic') {
    const res = sanitizeHarmonicPlan(rawPlan, descriptor, options);
    sanitizedPlan = res.plan;
    sanitizeStats = res.stats;
    clip = compileHarmonicClip(res.plan, descriptor, sanitizeStats, options);
  } else {
    throw new Error(
      `Unknown representation "${String(representation)}"; expected "keyframes" or "harmonic".`
    );
  }

  const groundContactMode = selectMotionGroundContactMode(
    options.actionPrompt ?? clip.name,
    options.groundContact ?? 'auto'
  );
  let groundContact: GroundContactResult | null = null;
  if (isRiggedMeshResult(rigOrSkeleton) && groundContactMode !== 'none') {
    groundContact = enforceClipGroundContact(clip, rigOrSkeleton, {
      mode: groundContactMode,
      actionPrompt: options.actionPrompt ?? clip.name,
    });
  }

  let audit: ClipDeformationAudit | undefined;
  let dampingApplied = 1.0;
  const shouldAudit = Boolean(
    options.autoDampOnStretch || options.auditDeformation
  );
  if (shouldAudit) {
    audit = auditClipDeformation(rigOrSkeleton, clip, options);
    const maxAllowedStretch = options.maxAllowedStretch ?? 2.4;
    if (
      options.autoDampOnStretch &&
      audit.meshAudited &&
      audit.maxEdgeStretch !== null &&
      audit.maxEdgeStretch > maxAllowedStretch
    ) {
      let scale = 0.85;
      for (let attempt = 0; attempt < 4; attempt++) {
        const candidate = dampAnimationClip(clip, descriptor, scale);
        if (isRiggedMeshResult(rigOrSkeleton) && groundContactMode !== 'none') {
          groundContact = enforceClipGroundContact(candidate, rigOrSkeleton, {
            mode: groundContactMode,
            actionPrompt: options.actionPrompt ?? candidate.name,
          });
        }
        const candAudit = auditClipDeformation(
          rigOrSkeleton,
          candidate,
          options
        );
        clip = candidate;
        audit = candAudit;
        dampingApplied = roundNum(dampingApplied * scale, 3);
        if (
          candAudit.maxEdgeStretch !== null &&
          candAudit.maxEdgeStretch <= maxAllowedStretch
        ) {
          break;
        }
        scale = 0.8;
      }
    }
  }

  return {
    clip,
    representation,
    descriptor,
    sanitizedPlan,
    sanitizeStats,
    dampingApplied,
    groundContact,
    audit,
  };
}
