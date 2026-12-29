/**
 * Rig descriptor extraction, bone-chain classification, prompt routing
 * heuristics, and physiological angle guardrails for prompt-driven skeletal
 * animation in `generative3d`.
 */

import * as THREE from 'three';

import {extractBindTransformsFromSkeleton} from './GroundContact.js';
import type {
  CharacterFrame,
  GroundContactMode,
  MotionAxisLimits,
  MotionGroundContactChoice,
  MotionRepresentation,
  MotionRepresentationChoice,
  MotionSanitizeStats,
  RigBoneDescriptor,
  RigDescriptor,
  RigPostureSummary,
  RigSkeletonData,
  RiggedMeshResult,
  Vec3,
} from './RiggingTypes.js';

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export const ROOT_OFFSET_LIMITS: {
  left: [number, number];
  up: [number, number];
  forward: [number, number];
} = {
  left: [-0.18, 0.18],
  up: [-0.2, 0.3],
  forward: [-0.18, 0.18],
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isRiggedMeshResult(
  input: RiggedMeshResult | RigSkeletonData
): input is RiggedMeshResult {
  return (
    Array.isArray((input as Partial<RiggedMeshResult>).bones) &&
    Array.isArray((input as Partial<RiggedMeshResult>).boneSegments)
  );
}

export function roundNum(x: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

export function safeNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function toVec3(v: unknown, fallback: Vec3 = [0, 0, 0]): THREE.Vector3 {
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

export function stripJsonFences(text: string): string {
  const trimmed = String(text ?? '').trim();
  if (!trimmed.startsWith('```')) return trimmed;
  const lines = trimmed.split(/\r?\n/);
  if (lines[0].startsWith('```')) lines.shift();
  if (lines.length && lines[lines.length - 1].trim() === '```') lines.pop();
  return lines.join('\n').trim();
}

// ============================================================================
// Smart Representation & Ground-Contact Routers
// ============================================================================

/**
 * Selects the optimal animation representation for a prompt.
 *
 * When `requested` is `'auto'`:
 * - Routes asymmetric, staged, or theatrical actions (roar, bow, attack, jump,
 *   wave, dance) to `'keyframes'` (cyclic Shoemake SQUAD splines).
 * - Routes continuous cyclic locomotion, flight, and ambient breathing loops
 *   (fly, walk, prowl, swim, idle) to `'harmonic'` (parametric traveling waves).
 */
export function selectMotionRepresentation(
  actionPrompt: string,
  requested: MotionRepresentationChoice = 'auto'
): MotionRepresentation {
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
 * Selects the ground-plane contact mode for a motion prompt.
 *
 * When `requested` is `'auto'`:
 * - Airborne, swimming, or jumping prompts use `'clamp'` (preserves airtime
 *   while guaranteeing zero floor penetration).
 * - Grounded prompts use `'plant'` (keeps feet/paws seated on `restGroundY`).
 */
export function selectMotionGroundContactMode(
  actionPrompt: string,
  requested: MotionGroundContactChoice = 'auto'
): GroundContactMode {
  if (requested === 'plant' || requested === 'clamp' || requested === 'none') {
    return requested;
  }
  const normalized = String(actionPrompt ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (PRIMARY_AIRBORNE_PATTERN.test(normalized)) return 'clamp';
  if (GROUNDED_GAIT_PATTERN.test(normalized)) return 'plant';
  return SECONDARY_AIRBORNE_PATTERN.test(normalized) ? 'clamp' : 'plant';
}

// ============================================================================
// Bone Classification & Rig Descriptor Extraction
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

function computeBindWorldQuaternions(
  entries: readonly RawBoneEntry[]
): Map<string, THREE.Quaternion> {
  const byName = new Map(entries.map((e) => [e.name, e]));
  const worldMap = new Map<string, THREE.Quaternion>();
  const visiting = new Set<string>();

  const resolve = (name: string): THREE.Quaternion => {
    const cached = worldMap.get(name);
    if (cached) return cached;
    const entry = byName.get(name);
    if (!entry) return new THREE.Quaternion();
    if (visiting.has(name)) return entry.restQuat.clone().normalize();
    visiting.add(name);
    const q =
      entry.parent && byName.has(entry.parent)
        ? resolve(entry.parent).clone().multiply(entry.restQuat).normalize()
        : entry.restQuat.clone().normalize();
    visiting.delete(name);
    worldMap.set(name, q);
    return q;
  };

  for (const entry of entries) {
    resolve(entry.name);
  }
  return worldMap;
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

  const restWorldQuats = computeBindWorldQuaternions(boneEntries);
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
      restWorldQuat: restWorldQuats.get(b.name)?.clone() ?? b.restQuat.clone(),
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
// Physiological Angle Guardrails & Cumulative Chain Budgets
// ============================================================================

/**
 * Returns physiological per-axis `[minDeg, maxDeg]` bounds `{pitch, yaw, roll}`
 * for a bone, preventing joint inversions, thin-membrane twist shearing, and
 * excessive LBS mesh tearing.
 */
export function getPhysiologicalLimits(
  boneInfo: Pick<RigBoneDescriptor, 'chain' | 'chainIndex' | 'name' | 'parent'>,
  postureSummary?: Partial<RigPostureSummary>
): MotionAxisLimits {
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
      const maxUpDelta = THREE.MathUtils.clamp(60 - restElev, 16, 36);
      const maxDownDelta = THREE.MathUtils.clamp(46 + restElev, 22, 38);
      const rollRange: [number, number] = isLeft
        ? [-maxDownDelta, maxUpDelta]
        : [-maxUpDelta, maxDownDelta];
      return {pitch: [-12, 12], yaw: [-14, 14], roll: rollRange};
    }
    if (chainIndex === 1) {
      return {pitch: [-6, 6], yaw: [-8, 8], roll: [-22, 22]};
    }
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

export function clampAxis(
  val: unknown,
  [lo, hi]: readonly [number, number],
  stats: MotionSanitizeStats,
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
 * cannot over-bend necks or collapse LBS skinning.
 */
export function enforceCumulativeChainBudgets(
  poseByBone: Record<string, Vec3>,
  descriptor: RigDescriptor,
  stats?: MotionSanitizeStats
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
