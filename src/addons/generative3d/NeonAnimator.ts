/**
 * Pure-TypeScript / Three.js Online Gemini 4 Neon Prompt-Driven Animation
 * Synthesizer for XR Blocks `generative3d`.
 *
 * 100% browser-ready ES module (zero Node.js, DOM, or Blender dependencies).
 * Takes any rigged character (`RiggedMeshResult` from `autoSkinMesh` or raw
 * `RigSkeletonData`), optional 1–2 reference views, and a natural-language
 * action prompt, and synthesizes a seamless looping `THREE.AnimationClip` via
 * `gemini-4-neon`.
 *
 * Supports two complementary LLM -> Animation representations with an `'auto'`
 * prompt-aware router:
 *   1. `'keyframes'` — Sparse Keyframe Pose Sequence JSON (6–12 keyframes with
 *      character-frame `[pitch, yaw, roll]` degrees + `root_offset`),
 *      interpolated via cyclic Shoemake SQUAD spherical cubic splines + cyclic
 *      Catmull-Rom root spline at 30 fps. Excels at asymmetric, staged, and
 *      theatrical actions (roar, playful bow, attack, wave, jump).
 *   2. `'harmonic'` — Compact Parametric Harmonic & Traveling-Wave JSON
 *      (`base`, `amp`, `freq`, `phase`, optional 2nd harmonic `amp2`/`phase2`,
 *      plus per-chain traveling-wave `lag_per_bone` and `amp_growth`),
 *      evaluated analytically at 30 fps with exact C-infinity periodicity and
 *      ~3× lower output token overhead. Excels at continuous cyclic locomotion
 *      and ambient loops (fly, walk, prowl, swim, idle breathing).
 *
 * Includes strict online safety & anatomical guardrails:
 *   - Schema & bone-name sanitization (drops unknown bones, normalizes aliases)
 *   - Per-chain physiological angle clamping, wing rest-elevation protection,
 *     and cumulative serial-chain bend budgets
 *   - Exact `phase=0 === phase=1` seamless loop closure & quaternion hemisphere
 *     continuity (`q.dot(prev) >= 0`)
 *   - Pure-TS online LBS deformed edge-stretch & loop continuity auditing
 *     (`auditClipDeformation`) + optional automatic stretch damping
 *
 * SECURITY: Never logs, stores, or echoes the caller's `apiKey` in output
 * objects, URLs, or errors.
 */

import * as THREE from 'three';

import {
  enforceClipGroundContact,
  extractBindTransformsFromSkeleton,
} from './GroundContact.js';
import type {
  CharacterFrame,
  ClipDeformationAudit,
  CompiledNeonAnimation,
  GroundContactMode,
  GroundContactResult,
  MotionIdeaOptions,
  MotionIdeaResult,
  NeonAnimationMetrics,
  NeonAnimationOptions,
  NeonAnimationRepresentation,
  NeonAnimationResult,
  NeonAxisChannels,
  NeonAxisLimits,
  NeonCompileOptions,
  NeonGroundContactChoice,
  NeonHarmonicChannel,
  NeonKeyframePose,
  NeonReferenceImageInput,
  NeonRepresentationChoice,
  NeonSanitizeStats,
  NeonUsageMetadata,
  NormalizedReferenceImage,
  RigBoneDescriptor,
  RigDescriptor,
  RigPostureSummary,
  RigSkeletonData,
  RiggedMeshResult,
  SanitizedHarmonicPlan,
  SanitizedKeyframePlan,
  SanitizedNeonPlan,
  Vec3,
} from './RiggingTypes.js';
import {DEFAULT_VISION_RIGGING_MODEL} from './SkeletonTriangulation.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const DEFAULT_GEMINI_API_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models';

/** Default low-latency Gemini model used by {@link suggestMotionIdea}. */
export const DEFAULT_NEON_IDEA_MODEL = 'gemini-4-helium';

const FALLBACK_MOTION_IDEAS: Record<string, readonly string[]> = {
  humanoid: [
    'cheerful bouncing walk cycle',
    'friendly waving greeting with a head tilt',
    'enthusiastic jumping celebration dance',
    'heroic martial arts ready stance',
  ],
  winged_quadruped: [
    'dramatic dragon roar rearing up with spread wings',
    'stealthy quadruped prowl stalking low',
    'playful bouncy bow with wagging tail',
    'powerful flying wingbeat soaring forward',
  ],
  quadruped: [
    'stealthy quadruped prowl stalking low with swaying tail',
    'playful bouncy bow with wagging tail',
    'alert sniffing stride lifting head and swaying tail',
    'rhythmic stomping walk swaying hips and shoulders',
  ],
  swimmer: [
    'smooth underwater S-wave swim with tail propulsion',
    'agile banking swim turn tilting pectoral fins',
    'coiled tail lunge strike lunging forward',
  ],
  arthropod: [
    'alternating tripod skittering walk across the ground',
    'defensive threat pose raising front legs',
    'curious crouching creep shifting body side to side',
  ],
  cephalopod: [
    'undulating radial tentacle swimming pulse',
    'playful waving of radiating tentacles',
    'rhythmic seafloor crawl curling tentacles forward',
  ],
};

const STAGED_ACTION_PATTERN =
  /\b(roar|roaring|breathe\s+fire|fire\s*breath|flame|attack|attacking|bite|biting|snap|swipe|claw|strike|pounce|rear|rearing|bow|bowing|play|playful|bounce|bouncy|jump|jumping|leap|leaping|hop|hopping|waving|greet|greeting|dance|dancing|celebrate|celebrating|cheer|taunt|emote|nod|nodding|shake|crouch|duck|dodge|spin|flip|sit|stand|stretch|yawn|sneeze|salute|pose|victory)\b|(?<![sS]-)\bwave\b/i;

const CYCLIC_LOCOMOTION_PATTERN =
  /\b(fly|flying|flight|soar|soaring|hover|hovering|glide|gliding|flap|flapping|wingbeat|walk|walking|run|running|sprint|trot|trotting|gallop|prowl|prowling|stalk|stalking|crawl|crawling|swim|swimming|slither|patrol|march|marching|idle|breathing|breathe|pant|panting|float|floating|bob|sway|swaying)\b/i;

const PRIMARY_AIRBORNE_PATTERN =
  /\b(fly|flying|flight|soar|soaring|jump|jumping|leap|leaping|hop|hopping|takeoff|take\s*off|pounce|pouncing|flip|vault|swim|swimming|underwater|dive|diving)\b/i;

const SECONDARY_AIRBORNE_PATTERN =
  /\b(hover|hovering|glide|gliding|flap|flapping|wingbeat|float|floating)\b/i;

const GROUNDED_GAIT_PATTERN =
  /\b(prowl|prowling|stalk|stalking|walk|walking|trot|trotting|crawl|crawling|skitter|skittering|roar|roaring|bow|bowing|crouch|crouching|sit|sitting|stand|standing|idle)\b/i;

const BONE_NAME_ALIASES: Record<string, string> = {
  pelvis: 'hips',
  root: 'hips',
  torso: 'spine',
  upper_chest: 'chest',
  clavicle_l: 'shoulder_l',
  clavicle_r: 'shoulder_r',
  thigh_l: 'upper_leg_l',
  thigh_r: 'upper_leg_r',
  shin_l: 'lower_leg_l',
  shin_r: 'lower_leg_r',
  ankle_l: 'foot_l',
  ankle_r: 'foot_r',
};

const VALID_CHAINS = new Set([
  'trunk',
  'spine',
  'neck',
  'head',
  'tail',
  'wing_l',
  'wing_r',
  'pectoral_fin_l',
  'pectoral_fin_r',
  'dorsal_fin',
  'front_leg_l',
  'front_leg_r',
  'mid_leg_l',
  'mid_leg_r',
  'back_leg_l',
  'back_leg_r',
  'arm_l',
  'arm_r',
  'leg_l',
  'leg_r',
]);

const ROOT_OFFSET_LIMITS: {
  left: [number, number];
  up: [number, number];
  forward: [number, number];
} = {
  left: [-0.18, 0.18],
  up: [-0.2, 0.3],
  forward: [-0.18, 0.18],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRiggedMeshResult(
  input: RiggedMeshResult | RigSkeletonData
): input is RiggedMeshResult {
  return (
    Array.isArray((input as Partial<RiggedMeshResult>).bones) &&
    Array.isArray((input as Partial<RiggedMeshResult>).boneSegments)
  );
}

function roundNum(x: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function safeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toVec3(v: unknown, fallback: Vec3 = [0, 0, 0]): THREE.Vector3 {
  if (v instanceof THREE.Vector3) return v.clone();
  if (Array.isArray(v) && v.length >= 3) {
    return new THREE.Vector3(
      safeNum(v[0], fallback[0]),
      safeNum(v[1], fallback[1]),
      safeNum(v[2], fallback[2])
    );
  }
  if (
    isRecord(v) &&
    typeof v.x === 'number' &&
    typeof v.y === 'number' &&
    typeof v.z === 'number'
  ) {
    return new THREE.Vector3(v.x, v.y, v.z);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function createAbortError(message: string): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message.includes('aborted'))
  );
}

function sanitizeErrorMessage(message: string, secret?: string | null): string {
  if (!secret) return message;
  return message.split(secret).join('[REDACTED]');
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError('Neon animation was cancelled.'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError('Neon animation was cancelled.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

// ============================================================================
// 0. Smart Representation Router
// ============================================================================

/**
 * Selects the optimal Gemini 4 Neon animation representation for a prompt.
 *
 * When `requested` is `'auto'`:
 * - Routes asymmetric, staged, or theatrical actions (e.g. roar, playful bow,
 *   attack, jump, wave, dance) to `'keyframes'` (Rep 1, cyclic Shoemake SQUAD).
 * - Routes continuous cyclic locomotion, flight, and ambient breathing loops
 *   (e.g. fly, walk, prowl, swim, idle) to `'harmonic'` (Rep 2, parametric
 *   traveling waves — ~3× more compact and ~25% faster with exact periodicity).
 */
export function selectNeonRepresentation(
  actionPrompt: string,
  requested: NeonRepresentationChoice = 'auto'
): NeonAnimationRepresentation {
  if (requested === 'keyframes' || requested === 'harmonic') {
    return requested;
  }
  const text = String(actionPrompt ?? '').trim();
  if (STAGED_ACTION_PATTERN.test(text)) {
    return 'keyframes';
  }
  if (CYCLIC_LOCOMOTION_PATTERN.test(text)) {
    return 'harmonic';
  }
  return 'keyframes';
}

/**
 * Selects the ground-plane contact mode for a Neon action prompt.
 *
 * When `requested` is `'auto'`:
 * - Airborne or jumping prompts (`fly`, `soar`, `hover`, `glide`, `jump`,
 *   `leap`, `hop`, `takeoff`) use `'clamp'` so genuine airtime is preserved
 *   while guaranteeing strict zero floor penetration.
 * - Grounded prompts (`prowl`, `walk`, `roar`, `playful`, `bow`, `idle`,
 *   `stalk`, `crouch`, `sit`) use `'plant'` so feet/paws stay firmly seated on
 *   `restGroundY` throughout crouches, prowls, play-bows, and rear-ups.
 */
export function selectNeonGroundContactMode(
  actionPrompt: string,
  requested: NeonGroundContactChoice = 'auto'
): GroundContactMode {
  if (requested === 'plant' || requested === 'clamp' || requested === 'none') {
    return requested;
  }
  // Split CamelCase clip names (e.g., "DragonFly" -> "Dragon Fly") so word
  // boundaries match whether given a natural prompt or a compiled clip name.
  const normalized = String(actionPrompt ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (PRIMARY_AIRBORNE_PATTERN.test(normalized)) return 'clamp';
  if (GROUNDED_GAIT_PATTERN.test(normalized)) return 'plant';
  return SECONDARY_AIRBORNE_PATTERN.test(normalized) ? 'clamp' : 'plant';
}

// ============================================================================
// 1. Bone Classification & Rig Descriptor Extraction
// ============================================================================

export function normalizeBoneName(name: string): string {
  let n = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (n.startsWith('left_')) n = `${n.slice(5)}_l`;
  else if (n.startsWith('right_')) n = `${n.slice(6)}_r`;
  else if (n.endsWith('.l')) n = `${n.slice(0, -2)}_l`;
  else if (n.endsWith('.r')) n = `${n.slice(0, -2)}_r`;
  return BONE_NAME_ALIASES[n] ?? n;
}

export function inferBoneChain(name: string, explicitChain = ''): string {
  const ch = String(explicitChain ?? '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (ch === 'spine' || ch === 'body' || ch === 'torso') return 'trunk';
  if (VALID_CHAINS.has(ch)) return ch;
  if (
    ch.startsWith('tentacle_') ||
    ch.startsWith('fin_') ||
    ch.startsWith('pectoral_fin_') ||
    /^leg_\d+/.test(ch)
  ) {
    return ch;
  }

  const n = normalizeBoneName(name);
  const side = n.endsWith('_l') ? 'l' : n.endsWith('_r') ? 'r' : '';
  const tentMatch = n.match(/tentacle[_]?(\d+)/);
  if (tentMatch) return `tentacle_${tentMatch[1]}`;
  if (n.includes('dorsal')) return 'dorsal_fin';
  if (n.includes('pectoral')) {
    return side ? `pectoral_fin_${side}` : 'pectoral_fin_l';
  }
  if (n.includes('fin')) return side ? `fin_${side}` : 'dorsal_fin';
  if (n.includes('wing')) return side ? `wing_${side}` : 'wing_l';
  if (n.includes('tail')) return 'tail';
  if (n.includes('neck')) return 'neck';
  if (
    n.includes('head') ||
    n.includes('jaw') ||
    n.includes('snout') ||
    n.includes('beak') ||
    n.includes('skull')
  ) {
    return 'head';
  }
  if (
    n.includes('mid_leg') ||
    n.includes('middle_leg') ||
    n.includes('leg_mid')
  ) {
    return side ? `mid_leg_${side}` : 'mid_leg_l';
  }
  if (
    n.includes('front_') ||
    n.includes('leg_front') ||
    n.includes('fore_') ||
    n.includes('foreleg')
  ) {
    return side ? `front_leg_${side}` : 'front_leg_l';
  }
  if (
    n.includes('back_') ||
    n.includes('leg_back') ||
    n.includes('hind_') ||
    n.includes('rear_')
  ) {
    return side ? `back_leg_${side}` : 'back_leg_l';
  }
  const numLegMatch = n.match(/leg[_]?(\d+)/);
  if (numLegMatch) {
    return side ? `leg_${numLegMatch[1]}_${side}` : `leg_${numLegMatch[1]}`;
  }
  if (
    n.includes('shoulder') ||
    n.includes('arm') ||
    n.includes('hand') ||
    n.includes('elbow') ||
    n.includes('wrist')
  ) {
    return side ? `arm_${side}` : 'arm_l';
  }
  if (
    n.includes('leg') ||
    n.includes('thigh') ||
    n.includes('knee') ||
    n.includes('foot') ||
    n.includes('paw') ||
    n.includes('toe')
  ) {
    return side ? `leg_${side}` : 'leg_l';
  }
  return 'trunk';
}

function computeFrameFromJoints(
  jointPositions: Record<string, THREE.Vector3>,
  symmetryPairs: ReadonlyArray<readonly [string, string]> = []
): Pick<CharacterFrame, 'up' | 'left' | 'right' | 'forward'> {
  const up = new THREE.Vector3(0, 1, 0);
  const leftAccum = new THREE.Vector3();
  const pairs: Array<[string, string]> = symmetryPairs.map(([l, r]) => [l, r]);
  for (const name of Object.keys(jointPositions)) {
    if (name.endsWith('_l')) {
      const rName = `${name.slice(0, -2)}_r`;
      if (jointPositions[rName]) pairs.push([name, rName]);
    }
  }
  for (const [lk, rk] of pairs) {
    if (jointPositions[lk] && jointPositions[rk]) {
      const d = new THREE.Vector3().subVectors(
        jointPositions[lk],
        jointPositions[rk]
      );
      d.y = 0;
      if (d.lengthSq() > 1e-10) leftAccum.add(d.normalize());
    }
  }
  const left =
    leftAccum.lengthSq() > 1e-10
      ? leftAccum.normalize()
      : new THREE.Vector3(1, 0, 0);
  const forward = new THREE.Vector3().crossVectors(left, up).normalize();
  const right = left.clone().negate();
  return {up, left, right, forward};
}

interface RawBoneEntry {
  name: string;
  parent: string | null;
  chain: string;
  head: THREE.Vector3;
  tail: THREE.Vector3;
  restQuat: THREE.Quaternion;
}

/**
 * Normalizes either a live {@link RiggedMeshResult} (from `autoSkinMesh`) or a
 * standalone {@link RigSkeletonData} object into a unified {@link RigDescriptor}
 * used for prompting, physiological clamping, and clip compilation.
 */
export function extractRigDescriptor(
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData
): RigDescriptor {
  if (!rigOrSkeleton || typeof rigOrSkeleton !== 'object') {
    throw new Error(
      'extractRigDescriptor requires a RiggedMeshResult or RigSkeletonData object.'
    );
  }

  let frame: Pick<CharacterFrame, 'up' | 'left' | 'right' | 'forward'>;
  let rootBoneName: string;
  let rootRestPos: THREE.Vector3;
  let charExtent: number;
  let charHeight: number;
  let topologyMode: string;
  const boneEntries: RawBoneEntry[] = [];

  if (isRiggedMeshResult(rigOrSkeleton)) {
    const rr = rigOrSkeleton;
    frame = {
      up: toVec3(rr.frame?.up, [0, 1, 0]).normalize(),
      left: toVec3(rr.frame?.left, [1, 0, 0]).normalize(),
      right: toVec3(rr.frame?.right, [-1, 0, 0]).normalize(),
      forward: toVec3(rr.frame?.forward, [0, 0, 1]).normalize(),
    };
    const segByName = new Map(rr.boneSegments.map((s) => [s.name, s]));
    const bindTransforms = extractBindTransformsFromSkeleton(
      rr.skeleton,
      rr.bones
    );
    rootBoneName = rr.rootBone?.name ?? rr.bones[0]?.name ?? 'hips';
    const rootBind = bindTransforms?.get(rootBoneName);
    rootRestPos =
      rootBind?.position.clone() ??
      segByName.get(rootBoneName)?.head?.clone() ??
      new THREE.Vector3();
    charHeight = rr.proportions?.charHeight ?? 0.42;
    charExtent = rr.proportions?.charExtent ?? charHeight;
    topologyMode = rr.topologyMode ?? 'creature';

    for (const b of rr.bones) {
      const seg = segByName.get(b.name);
      const bind = bindTransforms?.get(b.name);
      const parentObj = b.parent as THREE.Bone | null;
      const parentName = parentObj && parentObj.isBone ? parentObj.name : null;
      const head = seg?.head
        ? toVec3(seg.head)
        : (bind?.worldPosition.clone() ?? new THREE.Vector3());
      const tail = seg?.tail
        ? toVec3(seg.tail)
        : head.clone().addScaledVector(frame.forward, 0.05 * charExtent);
      boneEntries.push({
        name: b.name,
        parent: parentName,
        chain: inferBoneChain(b.name, seg?.chain ?? ''),
        head,
        tail,
        restQuat: bind?.quaternion.clone() ?? new THREE.Quaternion(),
      });
    }
  } else if (rigOrSkeleton.joints) {
    const sk = rigOrSkeleton;
    const rawJoints: Record<string, THREE.Vector3> = {};
    const jointMeta: Record<string, {parent: string | null; chain: string}> =
      {};
    const jf = sk.joints;
    const entries: Array<[string, unknown]> = Array.isArray(jf)
      ? jf.map((it) => [it.name, it])
      : Object.entries(jf);

    for (const [rawName, val] of entries) {
      const n = normalizeBoneName(rawName);
      let posArr: unknown = null;
      if (Array.isArray(val)) {
        posArr = val;
      } else if (isRecord(val)) {
        posArr = val.pos ?? val.position ?? val.xyz;
      }
      if (!Array.isArray(posArr) || posArr.length < 3) continue;
      rawJoints[n] = new THREE.Vector3(
        safeNum(posArr[0]),
        safeNum(posArr[1]),
        safeNum(posArr[2])
      );
      jointMeta[n] = {
        parent:
          isRecord(val) && typeof val.parent === 'string' && val.parent
            ? normalizeBoneName(val.parent)
            : null,
        chain: isRecord(val)
          ? String(val.chain ?? val.role ?? val.group ?? '')
          : '',
      };
    }

    const cs = sk.coordinate_system;
    if (
      isRecord(cs) &&
      Array.isArray(cs.up_axis) &&
      Array.isArray(cs.left_axis) &&
      Array.isArray(cs.forward_axis)
    ) {
      const up = toVec3(cs.up_axis, [0, 1, 0]).normalize();
      const left = toVec3(cs.left_axis, [1, 0, 0]).normalize();
      const forward = toVec3(cs.forward_axis, [0, 0, 1]).normalize();
      frame = {up, left, right: left.clone().negate(), forward};
    } else {
      frame = computeFrameFromJoints(rawJoints, sk.symmetry_pairs ?? []);
    }

    const box = new THREE.Box3();
    for (const p of Object.values(rawJoints)) box.expandByPoint(p);
    const sz = box.getSize(new THREE.Vector3());
    charHeight = Math.max(sz.y, 0.05);
    charExtent = Math.max(sz.x, sz.y, sz.z, 0.05);
    topologyMode = sk.topology_type ?? 'creature';

    const names = Object.keys(rawJoints);
    const kids = new Map<string, string[]>(names.map((n) => [n, []]));
    const roots: string[] = [];
    for (const n of names) {
      const p = jointMeta[n].parent;
      if (p && rawJoints[p] && p !== n) kids.get(p)!.push(n);
      else roots.push(n);
    }
    rootBoneName =
      roots.find((n) => n === 'hips' || n === 'pelvis' || n === 'root') ??
      roots[0] ??
      names[0] ??
      'hips';
    rootRestPos = rawJoints[rootBoneName]?.clone() ?? new THREE.Vector3();

    const isTip = (n: string): boolean => {
      if ((kids.get(n)?.length ?? 0) > 0) return false;
      return (
        n.endsWith('_tip') ||
        n.includes('tip_') ||
        n === 'head_top' ||
        n === 'snout' ||
        n.includes('toe') ||
        n.includes('claw')
      );
    };

    const order: string[] = [];
    const seen = new Set<string>();
    const queue: string[] = [];
    if (rawJoints[rootBoneName]) {
      queue.push(rootBoneName);
      seen.add(rootBoneName);
    }
    while (queue.length > 0) {
      const u = queue.shift()!;
      order.push(u);
      for (const c of kids.get(u) ?? []) {
        if (!seen.has(c)) {
          seen.add(c);
          queue.push(c);
        }
      }
    }
    for (const n of names) {
      if (!seen.has(n)) order.push(n);
    }

    for (const n of order) {
      if (n !== rootBoneName && isTip(n)) continue;
      const head = rawJoints[n].clone();
      const childList = kids.get(n) ?? [];
      const child = childList[0];
      let tail: THREE.Vector3;
      if (
        child &&
        rawJoints[child] &&
        head.distanceTo(rawJoints[child]) > 1e-4
      ) {
        tail = rawJoints[child].clone();
      } else {
        const p = jointMeta[n].parent;
        const dir =
          p && rawJoints[p]
            ? head.clone().sub(rawJoints[p])
            : frame.forward.clone();
        if (dir.lengthSq() < 1e-8) dir.copy(frame.forward);
        tail = head.clone().addScaledVector(dir.normalize(), 0.06 * charExtent);
      }
      boneEntries.push({
        name: n,
        parent: jointMeta[n].parent,
        chain: inferBoneChain(n, jointMeta[n].chain),
        head,
        tail,
        restQuat: new THREE.Quaternion(),
      });
    }
  } else {
    throw new Error(
      'Unsupported rig input: expected RiggedMeshResult (bones + boneSegments) or RigSkeletonData (joints).'
    );
  }

  const chains: Record<string, string[]> = {};
  for (const b of boneEntries) {
    if (!chains[b.chain]) chains[b.chain] = [];
    chains[b.chain].push(b.name);
  }

  const rootWorldPos =
    boneEntries.find((b) => b.name === rootBoneName)?.head ?? rootRestPos;
  const bones: RigBoneDescriptor[] = boneEntries.map((b) => {
    const rel = b.head.clone().sub(rootWorldPos);
    const dirVec = b.tail.clone().sub(b.head);
    const len = dirVec.length();
    const dir =
      len > 1e-6 ? dirVec.clone().divideScalar(len) : frame.forward.clone();
    const chainArr = chains[b.chain] ?? [b.name];
    const chainIndex = chainArr.indexOf(b.name);
    return {
      name: b.name,
      parent: b.parent,
      chain: b.chain,
      chainIndex: Math.max(0, chainIndex),
      chainLength: chainArr.length,
      head: b.head,
      tail: b.tail,
      restQuat: b.restQuat,
      restPosNorm: [
        roundNum(rel.dot(frame.left) / charExtent, 3),
        roundNum(rel.dot(frame.up) / charExtent, 3),
        roundNum(rel.dot(frame.forward) / charExtent, 3),
      ],
      restDir: [
        roundNum(dir.dot(frame.left), 2),
        roundNum(dir.dot(frame.up), 2),
        roundNum(dir.dot(frame.forward), 2),
      ],
      lengthNorm: roundNum(len / charExtent, 3),
    };
  });

  const boneMap = new Map<string, RigBoneDescriptor>(
    bones.map((b) => [b.name, b])
  );
  const normalizedNameLookup = new Map<string, string>();
  for (const b of bones) {
    normalizedNameLookup.set(b.name, b.name);
    normalizedNameLookup.set(normalizeBoneName(b.name), b.name);
  }

  const measureWingElevDeg = (
    chainName: string,
    sideSign: number
  ): number | null => {
    const names = chains[chainName];
    if (!names || names.length === 0) return null;
    const first = boneMap.get(names[0]);
    if (!first) return null;
    let tipPt = first.tail;
    let bestLat = -1e9;
    for (const nm of names) {
      const b = boneMap.get(nm);
      if (!b) continue;
      for (const pt of [b.head, b.tail]) {
        const lat = pt.clone().sub(first.head).dot(frame.left) * sideSign;
        if (lat > bestLat) {
          bestLat = lat;
          tipPt = pt;
        }
      }
    }
    const v = tipPt.clone().sub(first.head);
    const lat = v.dot(frame.left) * sideSign;
    const elev = v.dot(frame.up);
    return roundNum(Math.atan2(elev, Math.max(lat, 1e-4)) * RAD2DEG, 1);
  };

  const hasWings =
    (chains.wing_l?.length ?? 0) > 0 || (chains.wing_r?.length ?? 0) > 0;
  const isQuadruped =
    ((chains.front_leg_l?.length ?? 0) > 0 ||
      (chains.front_leg_r?.length ?? 0) > 0) &&
    ((chains.back_leg_l?.length ?? 0) > 0 ||
      (chains.back_leg_r?.length ?? 0) > 0);

  const postureSummary: RigPostureSummary = {
    topologyMode,
    isQuadruped,
    hasWings,
    hasTail: (chains.tail?.length ?? 0) > 0,
    numBones: bones.length,
    wingRestElevDeg: hasWings
      ? {
          l: measureWingElevDeg('wing_l', 1),
          r: measureWingElevDeg('wing_r', -1),
        }
      : null,
  };

  return {
    rootBoneName,
    rootRestPos,
    frame,
    charExtent,
    charHeight,
    bones,
    boneMap,
    normalizedNameLookup,
    chains,
    postureSummary,
  };
}

// ============================================================================
// 2. Quaternion Math, Character-Frame Rotation & Cyclic Spline Interpolation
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

// ============================================================================
// 3. Physiological Angle Guardrails & Cumulative Chain Budgets
// ============================================================================

/**
 * Returns physiological per-axis `[minDeg, maxDeg]` bounds `{pitch, yaw, roll}`
 * for a bone, preventing joint inversions, bat-membrane twist shearing, and
 * excessive LBS mesh tearing.
 */
export function getPhysiologicalLimits(
  boneInfo: Pick<RigBoneDescriptor, 'chain' | 'chainIndex' | 'name' | 'parent'>,
  postureSummary?: Partial<RigPostureSummary>
): NeonAxisLimits {
  const {chain, chainIndex, name} = boneInfo;
  const isRoot = boneInfo.parent === null || name === 'hips';

  if (chain === 'trunk') {
    if (isRoot) return {pitch: [-28, 42], yaw: [-26, 26], roll: [-20, 20]};
    return {pitch: [-15, 16], yaw: [-16, 16], roll: [-14, 14]};
  }
  if (chain === 'neck') {
    return {pitch: [-22, 24], yaw: [-28, 28], roll: [-18, 18]};
  }
  if (chain === 'head') {
    return {pitch: [-28, 30], yaw: [-36, 36], roll: [-22, 22]};
  }
  if (chain === 'tail') {
    return {pitch: [-26, 28], yaw: [-34, 34], roll: [-16, 16]};
  }
  if (chain === 'wing_l' || chain === 'wing_r') {
    const isLeft = chain === 'wing_l';
    const restElev = postureSummary?.wingRestElevDeg?.[isLeft ? 'l' : 'r'] ?? 0;
    if (chainIndex === 0) {
      // Prevent steep-V wings from crossing overhead (+60 deg) or plunging into ribcage (-46 deg).
      const maxUpDelta = THREE.MathUtils.clamp(60 - restElev, 16, 36);
      const maxDownDelta = THREE.MathUtils.clamp(46 + restElev, 22, 38);
      const rollRange: [number, number] = isLeft
        ? [-maxDownDelta, maxUpDelta]
        : [-maxUpDelta, maxDownDelta];
      return {pitch: [-12, 12], yaw: [-14, 14], roll: rollRange};
    }
    if (chainIndex === 1) {
      // Distal wing elbow inside thin bat membrane: hinge primarily in roll, limit twist/yaw shear.
      return {pitch: [-6, 6], yaw: [-8, 8], roll: [-22, 22]};
    }
    // Outer wing wrist/tip: follow-through flex in roll without candy-wrapper membrane twist.
    return {pitch: [-4, 4], yaw: [-6, 6], roll: [-18, 18]};
  }
  if (chain.startsWith('tentacle_')) {
    return {pitch: [-42, 42], yaw: [-42, 42], roll: [-24, 24]};
  }
  if (chain.includes('fin')) {
    return {pitch: [-24, 24], yaw: [-28, 28], roll: [-32, 32]};
  }
  if (
    chain.startsWith('front_leg_') ||
    chain.startsWith('mid_leg_') ||
    chain.startsWith('back_leg_') ||
    chain.startsWith('leg_')
  ) {
    if (chainIndex === 0) {
      return {pitch: [-42, 46], yaw: [-20, 20], roll: [-22, 22]};
    }
    if (chainIndex === 1) {
      return {pitch: [-55, 20], yaw: [-16, 16], roll: [-16, 16]};
    }
    return {pitch: [-35, 35], yaw: [-16, 16], roll: [-18, 18]};
  }
  if (chain.startsWith('arm_')) {
    if (chainIndex === 0) {
      return {pitch: [-45, 55], yaw: [-35, 35], roll: [-55, 55]};
    }
    return {pitch: [-55, 45], yaw: [-25, 25], roll: [-35, 35]};
  }
  return {pitch: [-35, 35], yaw: [-35, 35], roll: [-35, 35]};
}

function clampAxis(
  val: unknown,
  [lo, hi]: readonly [number, number],
  stats: NeonSanitizeStats,
  label: string
): number {
  const v = safeNum(val, 0);
  if (Math.abs(v) > stats.maxPreClampAngleDeg) {
    stats.maxPreClampAngleDeg = Math.abs(v);
  }
  if (v < lo || v > hi) {
    stats.clampCount++;
    const clamped = THREE.MathUtils.clamp(v, lo, hi);
    if (stats.clampedSamples.length < 16) {
      stats.clampedSamples.push({
        label,
        raw: roundNum(v, 1),
        clamped: roundNum(clamped, 1),
      });
    }
    return clamped;
  }
  return v;
}

/**
 * Enforces cumulative serial-chain angle budgets across multi-segment chains
 * (upper spine, neck+head, distal wings, tail) so stacked same-sign bends
 * cannot over-bend necks or collapse LBS skinning. `hips` (rigid root tilt)
 * is excluded so dramatic rear-ups and bows remain expressive.
 */
export function enforceCumulativeChainBudgets(
  poseByBone: Record<string, Vec3>,
  descriptor: RigDescriptor,
  stats?: NeonSanitizeStats
): void {
  const groups: Array<{name: string; bones: string[]; maxAbsSum: Vec3}> = [
    {
      name: 'upper_trunk',
      bones: (descriptor.chains.trunk ?? []).filter(
        (bn) => bn !== descriptor.rootBoneName
      ),
      maxAbsSum: [22, 22, 18],
    },
    {
      name: 'neck_head',
      bones: [
        ...(descriptor.chains.neck ?? []),
        ...(descriptor.chains.head ?? []),
      ],
      maxAbsSum: [38, 46, 24],
    },
    {
      name: 'wing_l_distal',
      bones: (descriptor.chains.wing_l ?? []).slice(1),
      maxAbsSum: [9, 12, 34],
    },
    {
      name: 'wing_r_distal',
      bones: (descriptor.chains.wing_r ?? []).slice(1),
      maxAbsSum: [9, 12, 34],
    },
    {
      name: 'tail',
      bones: descriptor.chains.tail ?? [],
      maxAbsSum: [64, 78, 32],
    },
  ];
  for (const [chName, chBones] of Object.entries(descriptor.chains)) {
    if (chName.startsWith('tentacle_') && chBones.length >= 2) {
      groups.push({name: chName, bones: chBones, maxAbsSum: [96, 96, 48]});
    } else if (chName.includes('fin') && chBones.length >= 2) {
      groups.push({name: chName, bones: chBones, maxAbsSum: [36, 42, 48]});
    }
  }

  for (const g of groups) {
    if (g.bones.length < 2) continue;
    for (let ax = 0; ax < 3; ax++) {
      let sum = 0;
      for (const bn of g.bones) sum += poseByBone[bn]?.[ax] ?? 0;
      const limit = g.maxAbsSum[ax];
      if (Math.abs(sum) > limit) {
        const s = limit / Math.abs(sum);
        for (const bn of g.bones) {
          if (poseByBone[bn]) poseByBone[bn][ax] *= s;
        }
        if (stats) stats.cumulativeChainClamps++;
      }
    }
  }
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
// 4. Representation 1: Sparse Keyframe Pose Sequence Sanitizer & Compiler
// ============================================================================

export function sanitizeKeyframePlan(
  rawPlan: unknown,
  descriptor: RigDescriptor,
  options: Pick<NeonCompileOptions, 'enableClamp' | 'clipName'> = {}
): {plan: SanitizedKeyframePlan; stats: NeonSanitizeStats} {
  const enableClamp = options.enableClamp !== false;
  const stats: NeonSanitizeStats = {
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
      rawPlan.clip_name ?? rawPlan.name ?? options.clipName ?? 'NeonAction'
    )
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || 'NeonAction';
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

  const parsed: NeonKeyframePose[] = rawKfs.map((kf, idx) => {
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

  // Measure raw loop closure discrepancy if LLM emitted both phase ~0 and phase ~1.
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
    // Drop redundant endpoint keyframe at phase=1.0 because cyclic spline wraps to keyframe 0.
    parsed.pop();
  }

  // Deduplicate overly close phases (< 0.02 apart).
  const deduped: NeonKeyframePose[] = [];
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
  // Ensure phase[0] starts cleanly at 0.0 by circularly shifting phases if needed.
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
  options: Pick<NeonCompileOptions, 'fps'> = {}
): THREE.AnimationClip {
  const fps = options.fps ?? 30;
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
      const q = b.restQuat.clone().multiply(qDelta).normalize();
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
// 5. Representation 2: Parametric Harmonic / Traveling-Wave Compiler
// ============================================================================

function sanitizeHarmonicChannel(
  raw: unknown,
  defaultFreq = 1
): NeonHarmonicChannel | null {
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
  ch: NeonHarmonicChannel | null | undefined,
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
  options: Pick<NeonCompileOptions, 'clipName'> = {}
): {plan: SanitizedHarmonicPlan; stats: NeonSanitizeStats} {
  const stats: NeonSanitizeStats = {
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
      rawPlan.clip_name ?? rawPlan.name ?? options.clipName ?? 'NeonHarmonic'
    )
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || 'NeonHarmonic';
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

  const chainsOut: Record<string, NeonAxisChannels> = {};
  const rawChains = isRecord(rawPlan.chains) ? rawPlan.chains : {};
  for (const [cKey, cSpec] of Object.entries(rawChains)) {
    const normChain =
      cKey.trim().toLowerCase() === 'spine'
        ? 'trunk'
        : cKey.trim().toLowerCase();
    if (!descriptor.chains[normChain]) {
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

  const bonesOut: Record<string, NeonAxisChannels> = {};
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
  stats?: NeonSanitizeStats | null,
  options: Pick<NeonCompileOptions, 'enableClamp' | 'fps'> = {}
): THREE.AnimationClip {
  const enableClamp = options.enableClamp !== false;
  const fps = options.fps ?? 30;
  const numSteps = Math.max(12, Math.round(sanitizedPlan.duration_sec * fps));
  const duration = numSteps / fps;
  const {frame, charExtent, bones, rootBoneName, rootRestPos} = descriptor;
  const clampStats: NeonSanitizeStats = stats ?? {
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
      const cSpec = sanitizedPlan.chains[b.chain];
      const bSpec = sanitizedPlan.bones[b.name];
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
      const q = b.restQuat.clone().multiply(qDelta).normalize();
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
// 6. Prompt Engineering for Gemini 4 Neon (Rep 1 Keyframes & Rep 2 Harmonic)
// ============================================================================

function buildSharedSkeletonContext(
  descriptor: RigDescriptor,
  actionPrompt: string,
  hasImages: boolean
): string {
  const compactBones = descriptor.bones.map((b) => ({
    name: b.name,
    parent: b.parent,
    chain: b.chain,
    rest_pos: b.restPosNorm,
    rest_dir: b.restDir,
    len: b.lengthNorm,
  }));

  const wingElev = descriptor.postureSummary.wingRestElevDeg;
  const wingNote =
    descriptor.postureSummary.hasWings && wingElev
      ? `Measured wing rest elevation above horizontal: Left=${wingElev.l}°, Right=${wingElev.r}°. Remember all angles are DELTAS from this rest pose!`
      : 'This character does not have wing chains.';

  return [
    'You are an expert 3D creature technical animator authoring a seamless looping 3D skeletal animation for Three.js.',
    `TARGET ACTION PROMPT: "${actionPrompt}"`,
    hasImages
      ? 'Reference image(s) of the character in its REST/BIND pose are attached. Respect its silhouette, limb proportions, and wing/tail layout.'
      : '',
    '',
    'CHARACTER SKELETON (character-local normalized coordinates [left, up, forward]):',
    JSON.stringify({
      root: descriptor.rootBoneName,
      posture: descriptor.postureSummary,
      chains: descriptor.chains,
      bones: compactBones,
    }),
    wingNote,
    '',
    'STRICT RIGHT-HANDED ROTATION SIGN CONVENTIONS (all values in DEGREES as DELTAS from rest pose):',
    '- pitch (around character RIGHT axis):',
    '  * Forward chains (hips/spine/chest/neck/head): +pitch tilts UP (rearing up / looking up), -pitch tilts DOWN (crouching / bowing).',
    '  * Downward legs (front_*/back_*/leg_*): +pitch swings leg FORWARD, -pitch swings leg BACKWARD (and bends knees/elbows backward!).',
    '  * Backward tail (tail_*): -pitch lifts tail UP, +pitch lowers tail DOWN.',
    '  * Lateral wings (wing_*): +pitch tilts leading edge UP (nose-up feathering), -pitch tilts leading edge DOWN.',
    '- yaw (around character UP axis):',
    "  * Forward chains (chest/neck/head): +yaw turns toward character's LEFT, -yaw turns toward character's RIGHT.",
    "  * Backward tail (tail_*): +yaw wags tail toward character's RIGHT, -yaw wags tail toward character's LEFT.",
    '  * Wings: wing_*_l +yaw sweeps BACKWARD (-yaw forward); wing_*_r +yaw sweeps FORWARD (-yaw backward).',
    '- roll (around character FORWARD axis):',
    '  * CRITICAL SYMMETRIC WING FLAP RULE: wing_*_l +roll lifts LEFT wing UP (-roll flaps DOWN). wing_*_r -roll lifts RIGHT wing UP (+roll flaps DOWN)!',
    '  * Therefore, for symmetric bilateral wingbeats, wing_*_l and wing_*_r MUST have OPPOSITE roll signs and OPPOSITE yaw signs (and SAME pitch sign)!',
    '  * Trunk/head: +roll tilts right (left side rises), -roll tilts left.',
    '- root_offset: [left, up, forward] as FRACTIONS of character extent (typical range -0.12 to +0.18).',
    '',
    'BIOMECHANICS & SKINNING SAFETY:',
    `- Use expressive, unmistakably readable poses that clearly portray "${actionPrompt}", with coordinated whole-body motion (spine, neck, head, wings, tail, legs, and root bounce/shift).`,
    '- Use progressive distal follow-through / phase lag along multi-segment chains (wing root->elbow->wrist, neck, tail).',
    `- Keep per-bone angles anatomically plausible (typically 8–35° per joint). Distribute bends across serial chains: e.g. use \`${descriptor.rootBoneName}\` pitch for whole-body rear-up/crouch tilt instead of stacking +30° on every spine+neck+head bone simultaneously (total neck+head bend should stay <=42°!).`,
    '- Use ONLY exact bone names (and chain names) present in the skeleton JSON above.',
    '- Output COMPACT minified single-line JSON (no indentation or extra whitespace). Omit stationary [0,0,0] bones and zero-amplitude channels!',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildKeyframePrompt(
  descriptor: RigDescriptor,
  actionPrompt: string,
  hasImages = false
): string {
  return [
    buildSharedSkeletonContext(descriptor, actionPrompt, hasImages),
    '',
    'OUTPUT FORMAT — SPARSE KEYFRAME POSE SEQUENCE JSON (strict JSON only, no markdown):',
    'Return 8 keyframes spanning one seamless loop (phases 0.0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875 — cyclic spline automatically wraps 0.875 smoothly back to 0.0!).',
    'Schema:',
    '{',
    '  "clip_name": "ShortCamelCaseName",',
    '  "duration_sec": 1.4,',
    '  "description": "1-sentence biomechanical summary",',
    '  "keyframes": [',
    '    {',
    '      "phase": 0.0,',
    '      "label": "short_beat_name",',
    '      "root_offset": [left_frac, up_frac, fwd_frac],',
    '      "bones": {',
    '        "<bone_name>": [pitch_deg, yaw_deg, roll_deg]',
    '      }',
    '    }',
    '  ]',
    '}',
    'Include every moving bone across all 8 keyframes (omit stationary bones or set [0,0,0]). Ensure smooth progression from phase 0.875 back into phase 0.0!',
  ].join('\n');
}

export function buildHarmonicPrompt(
  descriptor: RigDescriptor,
  actionPrompt: string,
  hasImages = false
): string {
  return [
    buildSharedSkeletonContext(descriptor, actionPrompt, hasImages),
    '',
    'OUTPUT FORMAT — COMPACT PARAMETRIC HARMONIC & TRAVELING-WAVE JSON (strict JSON only, no markdown):',
    'Each channel evaluates analytically over phase p in [0, 1) as:',
    '  val(p) = base + amp*scale*sin(2*pi*(freq*p + phase_i)) + amp2*scale*sin(2*pi*(2*freq*p + phase2_i))',
    'For chain-level traveling waves (bone index i = 0, 1, 2... from proximal to distal):',
    '  phase_i = phase - i * lag_per_bone,  phase2_i = phase2 - 2 * i * lag_per_bone,  scale = max(0.15, 1 + i * amp_growth).',
    'CRITICAL: "freq" MUST be a positive integer (1, 2, or 3) so the loop is mathematically exact!',
    'Use optional 2nd harmonic ("amp2", "phase2") for asymmetric timings (e.g., sharper knee lift during swing, fast wing downstroke, or holding a dramatic roar pose!).',
    'Bones listed in "bones" override that specific axis from "chains" (unspecified axes still inherit from "chains").',
    'Schema:',
    '{',
    '  "clip_name": "ShortCamelCaseName",',
    '  "duration_sec": 1.4,',
    '  "description": "1-sentence biomechanical summary",',
    '  "root": {',
    '    "left":    {"base": 0, "amp": 0, "freq": 1, "phase": 0},',
    '    "up":      {"base": 0.05, "amp": 0.04, "freq": 1, "phase": -0.15},',
    '    "forward": {"base": 0, "amp": 0.01, "freq": 1, "phase": 0}',
    '  },',
    '  "chains": {',
    '    "wing_l": {',
    '      "roll":  {"base": 4, "amp": 28, "freq": 1, "phase": 0.25, "lag_per_bone": 0.13, "amp_growth": -0.15},',
    '      "pitch": {"base": 0, "amp": 10, "freq": 1, "phase": 0.0,  "lag_per_bone": 0.10, "amp_growth": -0.2}',
    '    },',
    '    "wing_r": {',
    '      "roll":  {"base": -4, "amp": -28, "freq": 1, "phase": 0.25, "lag_per_bone": 0.13, "amp_growth": -0.15},',
    '      "pitch": {"base": 0, "amp": 10, "freq": 1, "phase": 0.0,  "lag_per_bone": 0.10, "amp_growth": -0.2}',
    '    }',
    '  },',
    '  "bones": {',
    '    "<bone_name>": {',
    '      "pitch": {"base": 0, "amp": 20, "freq": 1, "phase": 0.0, "amp2": 6, "phase2": 0.25}',
    '    }',
    '  }',
    '}',
    'NOTE: Notice in the wing example above how wing_r has OPPOSITE base & amp signs on roll so both wings flap UP and DOWN together symmetrically! Rely on "chains" for multi-bone traveling waves and only list individual entries in "bones" when a joint genuinely differs from its chain.',
  ].join('\n');
}

// ============================================================================
// 7. Pure-TS Online Deformation, Loop Continuity & Safety Auditor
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
  options: Pick<NeonCompileOptions, 'sampleCount'> = {}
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

  // Compute canonical unscaled root inverse so parent XR scale/rotation/translation
  // never skews rest-vs-deformed edge stretch ratios.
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

// ============================================================================
// 8. Gemini 4 Neon Invocation & End-to-End Entrypoint
// ============================================================================

function stripJsonFences(text: string): string {
  const trimmed = String(text ?? '').trim();
  if (!trimmed.startsWith('```')) return trimmed;
  const lines = trimmed.split(/\r?\n/);
  if (lines[0].startsWith('```')) lines.shift();
  if (lines.length && lines[lines.length - 1].trim() === '```') lines.pop();
  return lines.join('\n').trim();
}

export function normalizeReferenceImage(
  img: NeonReferenceImageInput | null | undefined
): NormalizedReferenceImage | null {
  if (!img) return null;
  if (typeof img === 'string') {
    if (img.startsWith('data:')) {
      const commaIdx = img.indexOf(',');
      if (commaIdx < 0) return null;
      const hdr = img.slice(0, commaIdx);
      const data = img.slice(commaIdx + 1);
      const m = hdr.match(/data:([^;]+);/);
      return {
        label: 'reference_view',
        mimeType: m ? m[1] : 'image/png',
        base64: data,
      };
    }
    return {label: 'reference_view', mimeType: 'image/png', base64: img};
  }
  let base64 = img.base64 ?? img.imageBase64 ?? null;
  let mimeType = img.mimeType ?? img.imageMimeType ?? 'image/png';
  if (!base64 && typeof img.dataUrl === 'string' && img.dataUrl.includes(',')) {
    const commaIdx = img.dataUrl.indexOf(',');
    const hdr = img.dataUrl.slice(0, commaIdx);
    base64 = img.dataUrl.slice(commaIdx + 1);
    const m = hdr.match(/data:([^;]+);/);
    if (m) mimeType = m[1];
  }
  if (!base64) return null;
  return {
    label: String(img.label ?? img.name ?? 'reference_view'),
    mimeType,
    base64,
  };
}

/**
 * Compiles an already-parsed Neon JSON plan (`keyframes` or `harmonic`)
 * directly into a verified, clamped, seamless looping `THREE.AnimationClip`.
 */
export function compileNeonAnimationPlan(
  rawPlan: unknown,
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
  options: NeonCompileOptions = {}
): CompiledNeonAnimation {
  const descriptor = extractRigDescriptor(rigOrSkeleton);
  const representation: NeonAnimationRepresentation =
    options.representation ??
    (isRecord(rawPlan) && Array.isArray(rawPlan.keyframes)
      ? 'keyframes'
      : 'harmonic');

  let sanitizedPlan: SanitizedNeonPlan;
  let sanitizeStats: NeonSanitizeStats;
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

  const groundContactMode = selectNeonGroundContactMode(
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

  let audit = auditClipDeformation(rigOrSkeleton, clip, options);
  let dampingApplied = 1.0;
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
      const candAudit = auditClipDeformation(rigOrSkeleton, candidate, options);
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

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{text?: string; thought?: boolean}>;
    };
  }>;
  usageMetadata?: NeonUsageMetadata;
}

/**
 * Generates a playable, seamless looping `THREE.AnimationClip` from a rigged
 * character + optional 1–2 reference views + natural-language action prompt
 * using **Gemini 4 Neon**.
 */
export async function generateNeonAnimation(
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
  actionPrompt: string,
  options: NeonAnimationOptions = {}
): Promise<NeonAnimationResult> {
  const {
    ai = null,
    apiKey = null,
    representation: requestedRep = 'auto',
    model = DEFAULT_VISION_RIGGING_MODEL,
    thinkingBudget = 512,
    temperature = 0.25,
    fps = 30,
    referenceImages = [],
    clipName = null,
    enableClamp = true,
    autoDampOnStretch = false,
    maxAllowedStretch = 2.4,
    sampleCount = 12,
    groundContact: requestedGroundContact = 'auto',
    apiEndpoint = DEFAULT_GEMINI_API_ENDPOINT,
    fetchImpl = globalThis.fetch,
    callModel,
    timeoutMs = 90000,
    maxRetries = 3,
    retryBaseDelayMs = 4000,
    signal,
  } = options;

  if (signal?.aborted) {
    throw createAbortError('Neon animation was cancelled.');
  }
  const trimmedPrompt =
    typeof actionPrompt === 'string' ? actionPrompt.trim() : '';
  if (!trimmedPrompt) {
    throw new Error('actionPrompt must be a non-empty string.');
  }
  if (
    requestedRep !== 'auto' &&
    requestedRep !== 'keyframes' &&
    requestedRep !== 'harmonic'
  ) {
    throw new Error(
      `Invalid representation "${String(requestedRep)}"; expected "auto", "keyframes", or "harmonic".`
    );
  }

  const representation = selectNeonRepresentation(trimmedPrompt, requestedRep);
  const descriptor = extractRigDescriptor(rigOrSkeleton);
  const normImages = (Array.isArray(referenceImages) ? referenceImages : [])
    .map((img) => normalizeReferenceImage(img))
    .filter((img): img is NormalizedReferenceImage => img !== null)
    .slice(0, 2);

  const promptText =
    representation === 'keyframes'
      ? buildKeyframePrompt(descriptor, trimmedPrompt, normImages.length > 0)
      : buildHarmonicPrompt(descriptor, trimmedPrompt, normImages.length > 0);

  let rawText = '';
  let usage: NeonUsageMetadata = {};
  let latencyMs = 0;
  let retriesUsed = 0;

  if (callModel) {
    const t0 = performance.now();
    const out = await callModel({
      prompt: promptText,
      images: normImages,
      model,
      thinkingBudget,
      temperature,
      signal,
    });
    if (signal?.aborted) {
      throw createAbortError('Neon animation was cancelled.');
    }
    latencyMs = roundNum(performance.now() - t0, 1);
    if (typeof out === 'string') {
      rawText = out;
    } else {
      rawText = out?.text ?? '';
      usage = out?.usageMetadata ?? {};
    }
  } else {
    const resolvedKey = apiKey || ai?.options?.gemini?.apiKey || null;
    if (resolvedKey) {
      const parts: Array<
        {text: string} | {inline_data: {mime_type: string; data: string}}
      > = [{text: promptText}];
      for (const img of normImages) {
        parts.push({text: `Reference view (${img.label}):`});
        parts.push({
          inline_data: {mime_type: img.mimeType, data: img.base64},
        });
      }

      const generationConfig: Record<string, unknown> = {
        responseMimeType: 'application/json',
        temperature,
      };
      if (typeof thinkingBudget === 'number' && thinkingBudget >= 0) {
        generationConfig.thinkingConfig = {thinkingBudget};
      }

      const url = `${apiEndpoint}/${encodeURIComponent(model)}:generateContent`;
      const payloadStr = JSON.stringify({
        contents: [{parts}],
        generationConfig,
      });

      let body: GeminiGenerateContentResponse | undefined;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (signal?.aborted) {
          throw createAbortError('Neon animation was cancelled.');
        }
        const attemptController =
          typeof AbortController !== 'undefined' ? new AbortController() : null;
        let timedOut = false;
        const onCallerAbort = () => attemptController?.abort();
        signal?.addEventListener('abort', onCallerAbort, {once: true});
        const timer = attemptController
          ? setTimeout(() => {
              timedOut = true;
              attemptController.abort();
            }, timeoutMs)
          : null;
        const t0 = performance.now();

        try {
          const resp = await fetchImpl(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': resolvedKey,
            },
            body: payloadStr,
            signal: attemptController?.signal,
          });
          if (!resp.ok) {
            const errText = sanitizeErrorMessage(
              (await resp.text()).slice(0, 300),
              resolvedKey
            );
            const retryable =
              resp.status === 429 ||
              resp.status === 500 ||
              resp.status === 502 ||
              resp.status === 503 ||
              resp.status === 504;
            if (retryable && attempt < maxRetries) {
              retriesUsed++;
              const waitMs = Math.min(35000, retryBaseDelayMs * 2 ** attempt);
              await sleepWithAbort(waitMs, signal);
              continue;
            }
            throw new Error(
              `Gemini ${model} request failed: HTTP ${resp.status} ${errText}`
            );
          }
          body = (await resp.json()) as GeminiGenerateContentResponse;
          latencyMs = roundNum(performance.now() - t0, 1);
          break;
        } catch (err) {
          if (signal?.aborted) {
            throw createAbortError('Neon animation was cancelled.');
          }
          const retryableNetwork =
            timedOut ||
            (err instanceof Error &&
              !isAbortError(err) &&
              /fetch|network|timeout/i.test(err.message));
          if (retryableNetwork && attempt < maxRetries) {
            retriesUsed++;
            const waitMs = Math.min(35000, retryBaseDelayMs * 2 ** attempt);
            await sleepWithAbort(waitMs, signal);
            continue;
          }
          if (err instanceof Error) {
            throw new Error(sanitizeErrorMessage(err.message, resolvedKey));
          }
          throw err;
        } finally {
          if (timer) clearTimeout(timer);
          signal?.removeEventListener('abort', onCallerAbort);
        }
      }

      usage = body?.usageMetadata ?? {};
      const respParts = body?.candidates?.[0]?.content?.parts ?? [];
      rawText = respParts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text!)
        .join('');
    } else if (ai?.isAvailable()) {
      const t0 = performance.now();
      const parts: Array<
        {text: string} | {inlineData: {mimeType: string; data: string}}
      > = [{text: promptText}];
      for (const img of normImages) {
        parts.push({text: `Reference view (${img.label}):`});
        parts.push({
          inlineData: {mimeType: img.mimeType, data: img.base64},
        });
      }
      const result = await ai.query({
        type: 'multiPart',
        parts,
      });
      if (signal?.aborted) {
        throw createAbortError('Neon animation was cancelled.');
      }
      latencyMs = roundNum(performance.now() - t0, 1);
      if (typeof result === 'string') {
        rawText = result;
      } else if (result && typeof result === 'object' && 'text' in result) {
        rawText = result.text ?? '';
      }
    } else {
      throw new Error(
        'Gemini AI, apiKey, or callModel is required for generateNeonAnimation.'
      );
    }
  }

  const cleanedText = stripJsonFences(rawText);
  const baseMetrics: NeonAnimationMetrics = {
    model,
    thinkingBudget,
    numRefImages: normImages.length,
    latencyMs,
    retriesUsed,
    parseSuccess: false,
    promptTokens: usage.promptTokenCount ?? null,
    outputTokens: usage.candidatesTokenCount ?? null,
    thoughtTokens: usage.thoughtsTokenCount ?? null,
    totalTokens: usage.totalTokenCount ?? null,
    rawTextChars: rawText.length,
  };

  let rawPlan: unknown;
  try {
    rawPlan = JSON.parse(cleanedText);
  } catch (err) {
    return {
      ok: false,
      error: `JSON parse error: ${err instanceof Error ? err.message : String(err)}`,
      rawTextPreview: cleanedText.slice(0, 400),
      representation,
      actionPrompt: trimmedPrompt,
      metrics: baseMetrics,
    };
  }

  if (!isRecord(rawPlan)) {
    return {
      ok: false,
      error: 'Plan parse error: expected a top-level JSON object.',
      rawTextPreview: cleanedText.slice(0, 400),
      representation,
      actionPrompt: trimmedPrompt,
      metrics: baseMetrics,
    };
  }

  if (clipName) rawPlan.clip_name = clipName;

  const groundContactMode = selectNeonGroundContactMode(
    trimmedPrompt,
    requestedGroundContact
  );

  let compiled: CompiledNeonAnimation;
  try {
    compiled = compileNeonAnimationPlan(rawPlan, rigOrSkeleton, {
      representation,
      fps,
      enableClamp,
      autoDampOnStretch,
      maxAllowedStretch,
      sampleCount,
      groundContact: groundContactMode,
      actionPrompt: trimmedPrompt,
      clipName,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Plan compile error: ${err instanceof Error ? err.message : String(err)}`,
      rawPlan,
      representation,
      actionPrompt: trimmedPrompt,
      metrics: baseMetrics,
    };
  }

  return {
    ok: true,
    clip: compiled.clip,
    representation,
    actionPrompt: trimmedPrompt,
    rawPlan,
    sanitizedPlan: compiled.sanitizedPlan,
    dampingApplied: compiled.dampingApplied,
    metrics: {
      ...baseMetrics,
      parseSuccess: true,
      unknownBonesDropped: compiled.sanitizeStats.unknownBonesDropped,
      clampCount: compiled.sanitizeStats.clampCount,
      cumulativeChainClamps: compiled.sanitizeStats.cumulativeChainClamps,
      maxPreClampAngleDeg: roundNum(
        compiled.sanitizeStats.maxPreClampAngleDeg,
        2
      ),
      clampedSamples: compiled.sanitizeStats.clampedSamples,
      rawLoopQuatErrorDeg: compiled.sanitizeStats.rawLoopQuatErrorDeg,
      rawLoopPosErrorFrac: compiled.sanitizeStats.rawLoopPosErrorFrac,
      dampingApplied: compiled.dampingApplied,
      groundContactMode,
      groundPenetrationBeforeMm: compiled.groundContact
        ? roundNum(compiled.groundContact.maxPenetrationBefore * 1000, 2)
        : undefined,
      groundPenetrationAfterMm: compiled.groundContact
        ? roundNum(compiled.groundContact.maxPenetrationAfter * 1000, 2)
        : undefined,
      audit: compiled.audit,
    },
  };
}

function pickFallbackMotionIdea(
  descriptor: RigDescriptor,
  previousIdeas: readonly string[] = []
): string {
  const chainKeys = Object.keys(descriptor.chains);
  let bucket: readonly string[];
  if (descriptor.postureSummary.topologyMode === 'humanoid') {
    bucket = FALLBACK_MOTION_IDEAS.humanoid;
  } else if (chainKeys.some((k) => k.startsWith('tentacle_'))) {
    bucket = FALLBACK_MOTION_IDEAS.cephalopod;
  } else if (chainKeys.some((k) => k.includes('mid_leg'))) {
    bucket = FALLBACK_MOTION_IDEAS.arthropod;
  } else if (
    chainKeys.some((k) => k.includes('fin')) &&
    !chainKeys.some((k) => k.includes('leg'))
  ) {
    bucket = FALLBACK_MOTION_IDEAS.swimmer;
  } else if (descriptor.postureSummary.hasWings) {
    bucket = FALLBACK_MOTION_IDEAS.winged_quadruped;
  } else {
    bucket = FALLBACK_MOTION_IDEAS.quadruped;
  }
  const seen = new Set(
    previousIdeas.map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  for (const candidate of bucket) {
    if (!seen.has(candidate.toLowerCase())) return candidate;
  }
  return bucket[previousIdeas.length % bucket.length];
}

function sanitizeMotionIdeaText(rawText: string): string {
  const cleaned = stripJsonFences(rawText);
  const firstLine =
    cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? '';
  return firstLine
    .replace(/^(?:[-*•]+|\d+[.)])\s*/, '')
    .replace(/^["'`*_\s]+|["'`*_\s]+$/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .trim()
    .slice(0, 140);
}

/**
 * Builds a concise prompt instructing Gemini 4 Helium (`MINIMAL` thinking) to
 * suggest one vivid, physically expressive looping 3D skeletal motion idea
 * matched to `descriptor`'s actual articulated bone chains.
 */
export function buildMotionIdeaPrompt(
  descriptor: RigDescriptor,
  options: {
    objectPrompt?: string | null;
    previousIdeas?: readonly string[];
  } = {}
): string {
  const chainsList = Object.entries(descriptor.chains)
    .map(([name, bones]) => `${name}(${bones.length})`)
    .join(', ');
  const subject = options.objectPrompt?.trim();
  const prev = (options.previousIdeas ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-8);

  const lines = [
    'Suggest ONE creative, physically expressive looping 3D skeletal animation prompt for this rigged 3D character.',
    subject ? `Character description: ${subject}` : null,
    `Rig topology: ${descriptor.postureSummary.topologyMode} (${descriptor.bones.length} bones, root: ${descriptor.rootBoneName}).`,
    chainsList ? `Articulated bone chains: ${chainsList}.` : null,
    prev.length > 0
      ? `Previously suggested ideas (generate something noticeably different and do NOT repeat or paraphrase these): ${prev.map((p) => `"${p}"`).join('; ')}.`
      : null,
    'Output ONLY the short motion prompt (6 to 12 words, plain text, no quotes, no bullet, no numbering, no explanation) highlighting its articulated parts.',
  ].filter((l): l is string => l !== null);

  return lines.join('\n');
}

/**
 * Generates a fresh, creature-aware looping animation prompt using **Gemini 4
 * Helium** (`gemini-4-helium`) with `thinkingLevel: 'MINIMAL'`.
 *
 * Gracefully falls back to a topology-matched preset if offline or on
 * transient API errors (never throwing unless aborted via `options.signal`).
 */
export async function suggestMotionIdea(
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
  options: MotionIdeaOptions = {}
): Promise<MotionIdeaResult> {
  const {
    ai = null,
    apiKey = null,
    objectPrompt = null,
    previousIdeas = [],
    model = DEFAULT_NEON_IDEA_MODEL,
    thinkingLevel = 'MINIMAL',
    temperature = 0.9,
    maxOutputTokens = 64,
    apiEndpoint = DEFAULT_GEMINI_API_ENDPOINT,
    fetchImpl = globalThis.fetch,
    callModel,
    timeoutMs = 15000,
    signal,
  } = options;

  if (signal?.aborted) {
    throw createAbortError('Motion idea request was cancelled.');
  }

  const descriptor = extractRigDescriptor(rigOrSkeleton);
  const promptText = buildMotionIdeaPrompt(descriptor, {
    objectPrompt,
    previousIdeas,
  });
  const t0 = performance.now();

  let rawText = '';
  try {
    if (callModel) {
      const out = await callModel({
        prompt: promptText,
        model,
        thinkingLevel,
        temperature,
        maxOutputTokens,
        signal,
      });
      if (signal?.aborted) {
        throw createAbortError('Motion idea request was cancelled.');
      }
      rawText = typeof out === 'string' ? out : (out?.text ?? '');
    } else {
      const resolvedKey = apiKey || ai?.options?.gemini?.apiKey || null;
      if (resolvedKey) {
        const url = `${apiEndpoint}/${encodeURIComponent(model)}:generateContent`;
        const payloadStr = JSON.stringify({
          contents: [{parts: [{text: promptText}]}],
          generationConfig: {
            temperature,
            maxOutputTokens,
            thinkingConfig: {thinkingLevel},
          },
        });
        const attemptController =
          typeof AbortController !== 'undefined' ? new AbortController() : null;
        const onCallerAbort = () => attemptController?.abort();
        signal?.addEventListener('abort', onCallerAbort, {once: true});
        const timer = attemptController
          ? setTimeout(() => attemptController.abort(), timeoutMs)
          : null;
        try {
          const resp = await fetchImpl(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': resolvedKey,
            },
            body: payloadStr,
            signal: attemptController?.signal,
          });
          if (!resp.ok) {
            const errText = sanitizeErrorMessage(
              (await resp.text()).slice(0, 300),
              resolvedKey
            );
            throw new Error(
              `Gemini ${model} idea request failed: HTTP ${resp.status} ${errText}`
            );
          }
          const body = (await resp.json()) as GeminiGenerateContentResponse;
          const respParts = body?.candidates?.[0]?.content?.parts ?? [];
          rawText = respParts
            .filter((p) => typeof p.text === 'string' && !p.thought)
            .map((p) => p.text!)
            .join('');
        } catch (err) {
          if (signal?.aborted) {
            throw createAbortError('Motion idea request was cancelled.');
          }
          if (err instanceof Error) {
            throw new Error(sanitizeErrorMessage(err.message, resolvedKey));
          }
          throw err;
        } finally {
          if (timer) clearTimeout(timer);
          signal?.removeEventListener('abort', onCallerAbort);
        }
      } else if (ai?.isAvailable()) {
        const result = await ai.query({
          type: 'multiPart',
          parts: [{text: promptText}],
        });
        if (signal?.aborted) {
          throw createAbortError('Motion idea request was cancelled.');
        }
        if (typeof result === 'string') {
          rawText = result;
        } else if (result && typeof result === 'object' && 'text' in result) {
          rawText = result.text ?? '';
        }
      } else {
        return {
          ok: true,
          prompt: pickFallbackMotionIdea(descriptor, previousIdeas),
          model,
          latencyMs: roundNum(performance.now() - t0, 1),
          fallback: true,
        };
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      throw createAbortError('Motion idea request was cancelled.');
    }
    const errMsg = sanitizeErrorMessage(
      err instanceof Error ? err.message : String(err),
      apiKey || ai?.options?.gemini?.apiKey || null
    );
    return {
      ok: false,
      prompt: pickFallbackMotionIdea(descriptor, previousIdeas),
      model,
      latencyMs: roundNum(performance.now() - t0, 1),
      fallback: true,
      error: errMsg,
    };
  }

  const sanitized = sanitizeMotionIdeaText(rawText);
  const latencyMs = roundNum(performance.now() - t0, 1);
  if (!sanitized) {
    return {
      ok: false,
      prompt: pickFallbackMotionIdea(descriptor, previousIdeas),
      model,
      latencyMs,
      fallback: true,
      error: `Empty idea response from ${model}.`,
    };
  }

  return {
    ok: true,
    prompt: sanitized,
    model,
    latencyMs,
    fallback: false,
  };
}
