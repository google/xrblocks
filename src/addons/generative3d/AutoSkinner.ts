/**
 * Pure-TypeScript / Three.js online auto-rigging and unified Cleft-Dirichlet
 * geodesic-Laplacian skinning engine supporting ANY arbitrary 3D skeleton
 * topology (humanoids/chibis, winged quadrupeds, limbless aquatic swimmers,
 * multi-legged radial arthropods, radial soft-tentacle cephalopods, and
 * arbitrary vision-discovered hierarchies).
 *
 * Pipeline:
 * 1. Spatial UV-seam vertex welding (`1e-4 * scale`) — zero seam tearing.
 * 2. Unified dynamic skeleton hierarchy builder (`buildSkeletonHierarchy`).
 * 3. Unified Branch-Safe Cleft-Dirichlet Harmonic Laplacian skinning solver
 *    (`computeUnifiedSkinWeights`) — detached-shell attribution, pairwise
 *    Voronoi barriers, CSR Dijkstra geodesic kernel, and 1-ring Cleft-Dirichlet
 *    diffusion (zero cross-branch bleed, zero webbed-valley L1 cliffs).
 * 4. Optional humanoid rigid head/glasses cap (`applyRigidHeadCap`), strict
 *    WebGL/glTF top-4 weight normalization (`sum === 1.0`), and automatic
 *    `THREE.ObjectSpaceNormalMap` material adaptation.
 */

import * as THREE from 'three';

import type {
  AutoSkinOptions,
  BoneSegment,
  CharacterFrame,
  CreatureChainRole,
  JointSide,
  RigHeadRegion,
  RigJointData,
  RigSkeletonData,
  RiggedMeshResult,
  SkinWeightStats,
  Vec3,
  WeldedMeshTopology,
} from './RiggingTypes.js';

const JOINT_ALIASES: Record<string, string> = {
  pelvis: 'hips',
  root: 'hips',
  torso: 'spine',
  upper_chest: 'chest',
  head_tip: 'head_top',
  clavicle_l: 'shoulder_l',
  clavicle_r: 'shoulder_r',
  arm_l: 'upper_arm_l',
  arm_r: 'upper_arm_r',
  elbow_l: 'lower_arm_l',
  elbow_r: 'lower_arm_r',
  forearm_l: 'lower_arm_l',
  forearm_r: 'lower_arm_r',
  wrist_l: 'hand_l',
  wrist_r: 'hand_r',
  thigh_l: 'upper_leg_l',
  thigh_r: 'upper_leg_r',
  hip_l: 'upper_leg_l',
  hip_r: 'upper_leg_r',
  knee_l: 'lower_leg_l',
  knee_r: 'lower_leg_r',
  shin_l: 'lower_leg_l',
  shin_r: 'lower_leg_r',
  calf_l: 'lower_leg_l',
  calf_r: 'lower_leg_r',
  ankle_l: 'foot_l',
  ankle_r: 'foot_r',
};

const HUMANOID_PARENTS: Record<string, string | null> = {
  hips: null,
  spine: 'hips',
  chest: 'spine',
  neck: 'chest',
  head: 'neck',
  head_top: 'head',
  shoulder_l: 'chest',
  upper_arm_l: 'shoulder_l',
  lower_arm_l: 'upper_arm_l',
  hand_l: 'lower_arm_l',
  shoulder_r: 'chest',
  upper_arm_r: 'shoulder_r',
  lower_arm_r: 'upper_arm_r',
  hand_r: 'lower_arm_r',
  upper_leg_l: 'hips',
  lower_leg_l: 'upper_leg_l',
  foot_l: 'lower_leg_l',
  toe_l: 'foot_l',
  upper_leg_r: 'hips',
  lower_leg_r: 'upper_leg_r',
  foot_r: 'lower_leg_r',
  toe_r: 'foot_r',
};

const CORE_ROLES = new Set([
  'trunk',
  'spine',
  'body',
  'thorax',
  'abdomen',
  'mantle',
  'core',
  'neck',
  'head',
]);
const PREFERRED_ROOTS = new Set([
  'hips',
  'pelvis',
  'root',
  'thorax',
  'body_mid',
  'body_core',
  'mantle_base',
  'core',
  'torso',
  'spine',
]);

export function normalizeJointName(name: string): string {
  let n = String(name)
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  if (n.startsWith('left_')) n = `${n.slice(5)}_l`;
  else if (n.startsWith('right_')) n = `${n.slice(6)}_r`;
  else if (n.endsWith('.l')) n = `${n.slice(0, -2)}_l`;
  else if (n.endsWith('.r')) n = `${n.slice(0, -2)}_r`;
  return JOINT_ALIASES[n] ?? n;
}

export interface ParsedJointMeta {
  rawName: string;
  parent: string | null;
  chain: string;
  side: JointSide;
  isSurfaceTip: boolean;
  isThinStructure: boolean;
}

export interface ParsedSkeletonData {
  rawJoints: Record<string, THREE.Vector3>;
  jointMeta: Record<string, ParsedJointMeta>;
  symmetryPairs: Array<[string, string]>;
  topologyHint: string;
  meta: {csName: string; upAxis: string};
  headRegion: RigHeadRegion | null;
}

/** Parses v1/v2 `RigSkeletonData` (record or array joints, dynamic metadata). */
export function parseSkeletonData(
  skeletonData: RigSkeletonData
): ParsedSkeletonData {
  const rawJoints: Record<string, THREE.Vector3> = {};
  const jointMeta: Record<string, ParsedJointMeta> = {};
  const jf = skeletonData.joints ?? skeletonData.keypoints ?? {};

  const addJoint = (rawName: string, v: unknown): void => {
    const cname = normalizeJointName(rawName);
    const obj =
      v && typeof v === 'object' && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
    const pos = Array.isArray(v) ? v : (obj?.pos ?? obj?.position ?? obj?.xyz);
    if (!Array.isArray(pos) || pos.length !== 3) return;
    rawJoints[cname] = new THREE.Vector3(+pos[0], +pos[1], +pos[2]);
    const s = obj?.side;
    jointMeta[cname] = {
      rawName: String(rawName),
      parent:
        typeof obj?.parent === 'string' ? normalizeJointName(obj.parent) : null,
      chain: String(
        obj?.chain ?? obj?.group ?? obj?.role ?? obj?.region ?? ''
      ).toLowerCase(),
      side:
        s === 'l' || s === 'r' || s === 'midline'
          ? s
          : cname.endsWith('_l')
            ? 'l'
            : cname.endsWith('_r')
              ? 'r'
              : 'midline',
      isSurfaceTip: Boolean((obj as RigJointData | null)?.is_surface_tip),
      isThinStructure: Boolean((obj as RigJointData | null)?.is_thin_structure),
    };
  };

  if (Array.isArray(jf)) {
    for (const item of jf) addJoint(item.name, item);
  } else if (jf && typeof jf === 'object') {
    for (const [k, v] of Object.entries(jf)) addJoint(k, v);
  }
  for (const b of skeletonData.bones ?? []) {
    const hj = b.head_joint ? normalizeJointName(b.head_joint) : null;
    const tj = b.tail_joint ? normalizeJointName(b.tail_joint) : null;
    if (hj && tj && jointMeta[tj] && !jointMeta[tj].parent)
      jointMeta[tj].parent = hj;
  }

  const cs = skeletonData.coordinate_system;
  let csName = typeof cs === 'string' ? cs.toLowerCase() : '';
  let upAxis = String(skeletonData.up_axis ?? '').toUpperCase();
  if (cs && typeof cs === 'object') {
    csName = String(
      cs.coord_space ?? cs.name ?? cs.convention ?? cs.type ?? ''
    ).toLowerCase();
    const rawUp = cs.up_axis ?? cs.up;
    if (Array.isArray(rawUp) && rawUp.length === 3) {
      upAxis =
        Math.abs(rawUp[1]) > 0.8
          ? '+Y'
          : Math.abs(rawUp[2]) > 0.8
            ? '+Z'
            : upAxis;
    } else if (rawUp) {
      upAxis = String(rawUp).toUpperCase();
    }
  }

  const symmetryPairs: Array<[string, string]> = Array.isArray(
    skeletonData.symmetry_pairs
  )
    ? skeletonData.symmetry_pairs
        .filter((p) => Array.isArray(p) && p.length === 2)
        .map(([l, r]): [string, string] => [
          normalizeJointName(l),
          normalizeJointName(r),
        ])
    : [];
  const topologyHint = String(
    skeletonData.topology_type ??
      skeletonData.skeleton_type ??
      skeletonData.creature_type ??
      skeletonData.topology ??
      ''
  ).toLowerCase();

  return {
    rawJoints,
    jointMeta,
    symmetryPairs,
    topologyHint,
    meta: {csName, upAxis},
    headRegion: skeletonData.head_region ?? null,
  };
}

/** Returns whether a chain role belongs to the central body core rather than a radiating appendage. */
export function isCoreChain(role: string): boolean {
  return CORE_ROLES.has(String(role || '').toLowerCase());
}

/** Classifies a creature/humanoid joint into a canonical or dynamic semantic chain role. */
export function classifyCreatureBone(
  name: string,
  chainHint = ''
): CreatureChainRole {
  const n = String(name).toLowerCase();
  const h = String(chainHint)
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  const side =
    n.endsWith('_l') || h.endsWith('_l')
      ? 'l'
      : n.endsWith('_r') || h.endsWith('_r')
        ? 'r'
        : '';
  const both = `${h} ${n}`;

  if (
    h &&
    !isCoreChain(h) &&
    h !== 'torso' &&
    /^(?:tentacle_|pectoral_fin_|pelvic_fin_|dorsal_fin$|anal_fin$|fin_|mid_leg_|leg_mid_|leg_front_|leg_back_|arm_|pincer|antenna|leg_\d+)/.test(
      h
    )
  ) {
    return h
      .replace(/^leg_mid_/, 'mid_leg_')
      .replace(/^leg_front_/, 'front_leg_')
      .replace(/^leg_back_/, 'back_leg_');
  }
  const tentMatch = n.match(/tentacle[_]?(\d+)/);
  if (tentMatch) return `tentacle_${tentMatch[1]}`;
  if (both.includes('dorsal')) return 'dorsal_fin';
  if (both.includes('anal_fin')) return 'anal_fin';
  if (both.includes('pectoral'))
    return side === 'r' ? 'pectoral_fin_r' : 'pectoral_fin_l';
  if (both.includes('pelvic'))
    return side === 'r' ? 'pelvic_fin_r' : 'pelvic_fin_l';
  if (/(?:caudal|fluke|tail)/.test(both)) return 'tail';
  if (both.includes('fin')) return side ? `fin_${side}` : 'dorsal_fin';
  if (both.includes('wing')) return side === 'r' ? 'wing_r' : 'wing_l';
  if (both.includes('neck')) return 'neck';
  if (/(?:head|skull|snout|beak|jaw|horn)/.test(both)) return 'head';
  if (/(?:mid_leg|middle_leg|leg_mid)/.test(both))
    return side === 'r' ? 'mid_leg_r' : 'mid_leg_l';
  if (/(?:front_leg|leg_front|foreleg|fore_leg|front_|fore_)/.test(both))
    return side === 'r' ? 'front_leg_r' : 'front_leg_l';
  if (
    /(?:back_leg|leg_back|hind_leg|hindleg|rear_leg|back_|hind_|rear_)/.test(
      both
    )
  )
    return side === 'r' ? 'back_leg_r' : 'back_leg_l';
  const numLegMatch = n.match(/leg[_]?(\d+)/);
  if (numLegMatch)
    return side ? `leg_${numLegMatch[1]}_${side}` : `leg_${numLegMatch[1]}`;
  if (/(?:pincer|chela)/.test(both)) return side ? `pincer_${side}` : 'pincer';
  if (both.includes('antenna')) return side ? `antenna_${side}` : 'antenna';
  if (/(?:arm|hand|shoulder|clavicle)/.test(both))
    return side === 'r' ? 'arm_r' : 'arm_l';
  if (/(?:leg|foot|toe|paw|claw|thigh|shin|ankle|knee)/.test(both))
    return side === 'r' ? 'back_leg_r' : 'back_leg_l';
  return !h || isCoreChain(h) || /^(?:midline|root|hips|chest|pelvis)$/.test(h)
    ? 'trunk'
    : h;
}

/** Detects canonical `'humanoid'` vs generalized `'creature'` topology mode. */
export function detectTopologyMode(
  rawJoints: Record<string, THREE.Vector3>,
  jointMeta: Record<string, ParsedJointMeta>,
  topologyHint = ''
): 'humanoid' | 'creature' {
  if (
    /(?:dragon|quadruped|creature|winged|swimmer|shark|spider|arthropod|hexapod|octopus|cephalopod|radial|avian)/.test(
      topologyHint
    )
  ) {
    return 'creature';
  }
  for (const name of Object.keys(rawJoints)) {
    const role = classifyCreatureBone(name, jointMeta[name]?.chain ?? '');
    if (
      /^(?:wing_|tail$|front_leg_|mid_leg_|tentacle_)/.test(role) ||
      role.includes('fin')
    )
      return 'creature';
  }
  if (topologyHint.includes('humanoid') || topologyHint.includes('chibi'))
    return 'humanoid';
  return rawJoints.upper_arm_l && rawJoints.upper_leg_l
    ? 'humanoid'
    : 'creature';
}

/** Aligns parsed skeleton joints into Three.js Y-up mesh space (auto-detecting Blender Z-up). */
export function alignSkeletonToMeshSpace(
  rawJoints: Record<string, THREE.Vector3>,
  meta: {csName: string; upAxis: string},
  meshBox: THREE.Box3
): {
  joints: Record<string, THREE.Vector3>;
  diagnostics: {
    chosenTransform: string;
    scoreIdentityYUp: number;
    scoreBlenderZUpToYUp: number;
  };
} {
  const tfIdentity = (p: THREE.Vector3) => p.clone();
  const tfZ2Y = (p: THREE.Vector3) => new THREE.Vector3(p.x, p.z, -p.y);
  const meshSize = meshBox.getSize(new THREE.Vector3());
  const meshCenter = meshBox.getCenter(new THREE.Vector3());
  const pad = 0.08 * Math.max(meshSize.x, meshSize.y, meshSize.z);

  const score = (tf: (p: THREE.Vector3) => THREE.Vector3): number => {
    const pts = Object.values(rawJoints).map(tf);
    if (pts.length === 0) return -999;
    let inside = 0;
    const sBox = new THREE.Box3();
    for (const p of pts) {
      sBox.expandByPoint(p);
      if (
        p.x >= meshBox.min.x - pad &&
        p.x <= meshBox.max.x + pad &&
        p.y >= meshBox.min.y - pad &&
        p.y <= meshBox.max.y + pad &&
        p.z >= meshBox.min.z - pad &&
        p.z <= meshBox.max.z + pad
      )
        inside++;
    }
    const sc = sBox.getCenter(new THREE.Vector3());
    const ss = sBox.getSize(new THREE.Vector3());
    const centerErr = Math.hypot(
      (sc.x - meshCenter.x) / Math.max(meshSize.x, 1e-4),
      (sc.y - meshCenter.y) / Math.max(meshSize.y, 1e-4),
      (sc.z - meshCenter.z) / Math.max(meshSize.z, 1e-4)
    );
    const extentErr =
      Math.max(0, ss.y / Math.max(meshSize.y, 1e-4) - 1.02) * 2.0 +
      Math.max(0, ss.z / Math.max(meshSize.z, 1e-4) - 1.02) * 2.0 +
      Math.abs(
        Math.log(Math.max(ss.y, 1e-4) / Math.max(ss.z, 1e-4)) -
          Math.log(Math.max(meshSize.y, 1e-4) / Math.max(meshSize.z, 1e-4))
      ) *
        1.5;
    // Only apply an upright head-above-foot bonus when the mesh itself is
    // clearly tall (e.g. bipedal humanoid) and has an explicit foot joint —
    // never assume head.y > hips.y on flat horizontal quadrupeds (alligators,
    // crocodiles, lizards, sharks) where head and hips share the same Y height.
    const topKey = rawJoints.head_top
      ? 'head_top'
      : rawJoints.head
        ? 'head'
        : null;
    const isTallMesh = meshSize.y > meshSize.z * 1.15;
    const yBonus =
      isTallMesh && topKey && rawJoints.foot_l
        ? tf(rawJoints[topKey]).y - tf(rawJoints.foot_l).y > 0.2 * meshSize.y
          ? 1.0
          : -1.0
        : 0;
    return (inside / pts.length) * 3 + yBonus - centerErr - extentErr;
  };

  const explicitZUp =
    /(?:z_up|blender)/.test(meta.csName) ||
    meta.upAxis === '+Z' ||
    meta.upAxis === 'Z';
  const explicitYUp =
    /(?:y_up|gltf|three)/.test(meta.csName) ||
    meta.upAxis === '+Y' ||
    meta.upAxis === 'Y';
  const sIdent = score(tfIdentity);
  const sZ2Y = score(tfZ2Y);
  let useZ2Y: boolean;
  if (explicitYUp && !explicitZUp) {
    useZ2Y = false;
  } else if (explicitZUp && !explicitYUp) {
    useZ2Y = true;
  } else {
    useZ2Y = sZ2Y > sIdent;
  }
  const chosenTransform = useZ2Y
    ? explicitZUp
      ? 'blender_z_up_to_three_y_up'
      : 'auto_blender_z_up_to_three_y_up'
    : explicitYUp
      ? 'identity_three_y_up'
      : 'auto_identity_three_y_up';
  const tfFn = useZ2Y ? tfZ2Y : tfIdentity;
  const joints: Record<string, THREE.Vector3> = {};
  for (const [k, v] of Object.entries(rawJoints)) joints[k] = tfFn(v);
  return {
    joints,
    diagnostics: {
      chosenTransform,
      scoreIdentityYUp: +sIdent.toFixed(4),
      scoreBlenderZUpToYUp: +sZ2Y.toFixed(4),
    },
  };
}

/** Computes orthonormal right-handed anatomical frame `(up, left, right, forward)` in Y-up space. */
export function computeCharacterFrame(
  joints: Record<string, THREE.Vector3>,
  symmetryPairs: ReadonlyArray<readonly [string, string]> = []
): CharacterFrame {
  const up = new THREE.Vector3(0, 1, 0);
  const leftAccum = new THREE.Vector3();
  const pairs: Array<readonly [string, string]> = [
    ...symmetryPairs,
    ['upper_leg_l', 'upper_leg_r'],
    ['upper_arm_l', 'upper_arm_r'],
    ['shoulder_l', 'shoulder_r'],
    ['foot_l', 'foot_r'],
  ];
  for (const name of Object.keys(joints)) {
    if (name.endsWith('_l') && joints[`${name.slice(0, -2)}_r`])
      pairs.push([name, `${name.slice(0, -2)}_r`]);
  }
  const seen = new Set<string>();
  for (const [lk, rk] of pairs) {
    if (seen.has(`${lk}|${rk}`) || !joints[lk] || !joints[rk]) continue;
    seen.add(`${lk}|${rk}`);
    const d = new THREE.Vector3().subVectors(joints[lk], joints[rk]).setY(0);
    if (d.lengthSq() > 1e-10) leftAccum.add(d.normalize());
  }

  let left: THREE.Vector3;
  let forward: THREE.Vector3;
  if (leftAccum.lengthSq() > 1e-10) {
    left = leftAccum.normalize();
    forward = new THREE.Vector3().crossVectors(left, up).normalize();
  } else {
    const headPt = joints.snout ?? joints.head ?? joints.beak ?? null;
    const rearPt =
      joints.tail_tip ??
      joints.tail_1 ??
      joints.abdomen ??
      joints.hips ??
      joints.body_mid ??
      null;
    const axis =
      headPt && rearPt
        ? new THREE.Vector3().subVectors(headPt, rearPt).setY(0)
        : null;
    forward =
      axis && axis.lengthSq() > 1e-8
        ? axis.normalize()
        : new THREE.Vector3(0, 0, 1);
    left = new THREE.Vector3().crossVectors(up, forward).normalize();
  }

  const dots: number[] = [];
  for (const side of ['l', 'r'] as const) {
    if (joints[`toe_${side}`] && joints[`foot_${side}`]) {
      const tv = new THREE.Vector3()
        .subVectors(joints[`toe_${side}`], joints[`foot_${side}`])
        .setY(0);
      if (tv.lengthSq() > 1e-10) dots.push(tv.normalize().dot(forward));
    }
  }
  const frontAnchor = joints.snout ?? joints.head ?? joints.beak ?? null;
  const backAnchor =
    joints.hips ?? joints.body_mid ?? joints.thorax ?? joints.tail_1 ?? null;
  if (dots.length === 0 && frontAnchor && backAnchor) {
    const hv = new THREE.Vector3().subVectors(frontAnchor, backAnchor).setY(0);
    if (hv.lengthSq() > 1e-6) dots.push(hv.normalize().dot(forward));
  }
  return {
    up,
    left,
    right: left.clone().negate(),
    forward,
    toeForwardDot:
      dots.length > 0 ? dots.reduce((a, b) => a + b, 0) / dots.length : null,
  };
}

export interface BuiltSkeletonHierarchy {
  skeleton: THREE.Skeleton;
  bones: THREE.Bone[];
  boneMap: Map<string, THREE.Bone>;
  rootBone: THREE.Bone;
  boneSegments: BoneSegment[];
  chains: Record<string, string[]>;
  branches: Record<string, string[]>;
}

/**
 * Unified dynamic skeleton hierarchy builder supporting ANY topology
 * (humanoids, winged quadrupeds, aquatic swimmers, radial arthropods,
 * cephalopods, and arbitrary LLM-discovered skeletons).
 */
export function buildSkeletonHierarchy(
  joints: Record<string, THREE.Vector3>,
  jointMeta: Record<string, ParsedJointMeta>,
  frame: CharacterFrame,
  charExtent: number,
  meshBox?: THREE.Box3
): BuiltSkeletonHierarchy {
  // Backfill optional helper joints & canonical parents for legacy humanoid rigs.
  if (joints.upper_arm_l && joints.upper_leg_l && meshBox) {
    const charH = Math.max(meshBox.max.y - meshBox.min.y, 1e-3);
    if (!joints.head_top && joints.head) {
      joints.head_top = new THREE.Vector3(
        joints.head.x,
        Math.max(meshBox.max.y - 0.01 * charH, joints.head.y + 0.15 * charH),
        joints.head.z
      );
    }
    if (!joints.neck && joints.chest && joints.head)
      joints.neck = joints.chest.clone().lerp(joints.head, 0.5);
    if (!joints.spine && joints.hips && joints.chest)
      joints.spine = joints.hips.clone().lerp(joints.chest, 0.5);
    for (const s of ['l', 'r'] as const) {
      if (
        !joints[`shoulder_${s}`] &&
        joints.chest &&
        joints[`upper_arm_${s}`]
      ) {
        joints[`shoulder_${s}`] = joints.chest
          .clone()
          .lerp(joints[`upper_arm_${s}`], 0.55);
      }
      if (joints[`foot_${s}`] && !joints[`toe_${s}`]) {
        joints[`toe_${s}`] = joints[`foot_${s}`]
          .clone()
          .addScaledVector(frame.forward, 0.09 * charH)
          .addScaledVector(frame.up, -0.01 * charH);
      }
    }
    for (const [jn, parent] of Object.entries(HUMANOID_PARENTS)) {
      if (!joints[jn]) continue;
      if (!jointMeta[jn]) {
        jointMeta[jn] = {
          rawName: jn,
          parent,
          chain: '',
          side: jn.endsWith('_l') ? 'l' : jn.endsWith('_r') ? 'r' : 'midline',
          isSurfaceTip: jn === 'head_top' || jn.startsWith('toe_'),
          isThinStructure: false,
        };
      } else if (!jointMeta[jn].parent && parent && joints[parent]) {
        jointMeta[jn].parent = parent;
      }
    }
  }

  const names = Object.keys(joints);
  if (names.length === 0) {
    throw new Error(
      'Cannot build skeleton hierarchy: skeleton contains zero joints.'
    );
  }
  const parentOf = new Map<string, string | null>();
  const childrenOf = new Map<string, string[]>(names.map((n) => [n, []]));
  const roots: string[] = [];
  for (const n of names) {
    const p = jointMeta[n]?.parent;
    if (p && joints[p] && p !== n) {
      parentOf.set(n, p);
      childrenOf.get(p)!.push(n);
    } else {
      parentOf.set(n, null);
      roots.push(n);
    }
  }
  const rootName =
    roots.find((n) => PREFERRED_ROOTS.has(n)) ?? roots[0] ?? names[0];
  // If every joint participated in a cycle (roots was empty), break rootName's incoming edge.
  const prevRootParent = parentOf.get(rootName);
  if (prevRootParent) {
    const siblings = childrenOf.get(prevRootParent);
    if (siblings) {
      const idx = siblings.indexOf(rootName);
      if (idx >= 0) siblings.splice(idx, 1);
    }
    parentOf.set(rootName, null);
    if (jointMeta[rootName]) jointMeta[rootName].parent = null;
  }
  for (const r of roots) {
    if (r !== rootName) {
      parentOf.set(r, rootName);
      childrenOf.get(rootName)!.push(r);
      if (jointMeta[r]) jointMeta[r].parent = rootName;
    }
  }

  const order: string[] = [];
  const visited = new Set<string>();
  const bfsFrom = (start: string): void => {
    visited.add(start);
    for (const q = [start]; q.length > 0; ) {
      const u = q.shift()!;
      order.push(u);
      for (const c of childrenOf.get(u) ?? []) {
        if (!visited.has(c)) {
          visited.add(c);
          q.push(c);
        }
      }
    }
  };
  bfsFrom(rootName);
  // Break any disconnected parent cycles by re-parenting an entry node under rootName.
  for (const n of names) {
    if (visited.has(n)) continue;
    const oldParent = parentOf.get(n);
    if (oldParent) {
      const siblings = childrenOf.get(oldParent);
      if (siblings) {
        const idx = siblings.indexOf(n);
        if (idx >= 0) siblings.splice(idx, 1);
      }
    }
    parentOf.set(n, rootName);
    childrenOf.get(rootName)!.push(n);
    if (jointMeta[n]) jointMeta[n].parent = rootName;
    bfsFrom(n);
  }

  const isTip = (n: string): boolean =>
    (childrenOf.get(n)?.length ?? 0) === 0 &&
    (Boolean(jointMeta[n]?.isSurfaceTip) ||
      /(?:_tip$|tip_|^(?:head_top|mantle_top|snout|beak|nose)$|toe|claw)/.test(
        n.toLowerCase()
      ));

  const bones: THREE.Bone[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  const boneSegments: BoneSegment[] = [];
  const chains: Record<string, string[]> = {};
  const branchOf = new Map<string, string>();
  const branches: Record<string, string[]> = {};
  const minLen = Math.max(0.008 * charExtent, 0.002);

  for (const jn of order) {
    if (jn !== rootName && isTip(jn)) continue;
    const headPos = joints[jn].clone();
    const role = classifyCreatureBone(jn, jointMeta[jn]?.chain ?? '');
    const pName = parentOf.get(jn) ?? null;
    const branchId =
      jn === rootName || isCoreChain(role)
        ? 'core'
        : pName && branchOf.has(pName) && branchOf.get(pName) !== 'core'
          ? branchOf.get(pName)!
          : branches[role]
            ? `${role}__${jn}`
            : role;
    branchOf.set(jn, branchId);
    (branches[branchId] ??= []).push(jn);

    const kids = childrenOf.get(jn) ?? [];
    const segs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    for (const tk of kids.filter(isTip)) {
      if (headPos.distanceTo(joints[tk]) >= minLen)
        segs.push([headPos.clone(), joints[tk].clone()]);
    }
    if (segs.length === 0) {
      const nonTip = kids.filter((c) => !isTip(c));
      const chosen =
        nonTip.find(
          (c) => classifyCreatureBone(c, jointMeta[c]?.chain ?? '') === role
        ) ??
        (isCoreChain(role)
          ? nonTip.find((c) =>
              isCoreChain(classifyCreatureBone(c, jointMeta[c]?.chain ?? ''))
            )
          : undefined) ??
        nonTip[0];
      if (chosen && headPos.distanceTo(joints[chosen]) >= minLen) {
        segs.push([headPos.clone(), joints[chosen].clone()]);
      } else {
        const dir =
          pName && joints[pName]
            ? new THREE.Vector3().subVectors(headPos, joints[pName])
            : frame.forward.clone();
        if (dir.lengthSq() < 1e-8) dir.copy(frame.forward);
        segs.push([
          headPos.clone(),
          headPos
            .clone()
            .addScaledVector(
              dir.normalize(),
              Math.max(0.06 * charExtent, minLen * 2)
            ),
        ]);
      }
    }

    const bone = new THREE.Bone();
    bone.name = jn;
    if (pName && boneMap.has(pName)) {
      bone.position.copy(headPos).sub(joints[pName]);
      boneMap.get(pName)!.add(bone);
    } else {
      bone.position.copy(headPos);
    }
    bones.push(bone);
    boneMap.set(jn, bone);
    boneSegments.push({
      name: jn,
      chain: role,
      branchId,
      parentName: pName,
      side:
        jointMeta[jn]?.side ??
        (jn.endsWith('_l') ? 'l' : jn.endsWith('_r') ? 'r' : 'midline'),
      isThinStructure: Boolean(jointMeta[jn]?.isThinStructure),
      head: segs[0][0],
      tail: segs[0][1],
      segments: segs,
    });
    (chains[role] ??= []).push(jn);
  }

  const rootBone = boneMap.get(rootName) ?? bones[0];
  rootBone.updateMatrixWorld(true);
  return {
    skeleton: new THREE.Skeleton(bones),
    bones,
    boneMap,
    rootBone,
    boneSegments,
    chains,
    branches,
  };
}

/** Extracts world-space spatially welded topology (CSR surface graph + components) without modifying UVs. */
export function buildWeldedTopology(
  geometry: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4 | null,
  charScale: number
): WeldedMeshTopology {
  const posAttr = geometry.getAttribute('position');
  const nOrig = posAttr.count;
  const origCoords = new Float32Array(nOrig * 3);
  const tmpV = new THREE.Vector3();
  const hasMat =
    worldMatrix !== null && !worldMatrix.equals(new THREE.Matrix4());
  for (let i = 0; i < nOrig; i++) {
    tmpV.fromBufferAttribute(posAttr, i);
    if (hasMat && worldMatrix) tmpV.applyMatrix4(worldMatrix);
    origCoords[i * 3] = tmpV.x;
    origCoords[i * 3 + 1] = tmpV.y;
    origCoords[i * 3 + 2] = tmpV.z;
  }

  const invEps = 1.0 / Math.max(1e-4 * charScale, 1e-6);
  const keyToUnique = new Map<string, number>();
  const origToUnique = new Int32Array(nOrig);
  const uniqueList: number[] = [];
  for (let i = 0; i < nOrig; i++) {
    const x = origCoords[i * 3],
      y = origCoords[i * 3 + 1],
      z = origCoords[i * 3 + 2];
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let u = keyToUnique.get(key);
    if (u === undefined) {
      u = uniqueList.length / 3;
      keyToUnique.set(key, u);
      uniqueList.push(x, y, z);
    }
    origToUnique[i] = u;
  }

  const nUnique = uniqueList.length / 3;
  const uniqueCoords = Float32Array.from(uniqueList);
  const idx = geometry.getIndex();
  const nTris = idx ? idx.count / 3 : nOrig / 3;
  const edgeSets: Array<Set<number>> = Array.from(
    {length: nUnique},
    () => new Set<number>()
  );
  const link = (a: number, b: number) => {
    if (a !== b) {
      edgeSets[a].add(b);
      edgeSets[b].add(a);
    }
  };
  for (let t = 0; t < nTris; t++) {
    const u0 = origToUnique[idx ? idx.getX(t * 3) : t * 3];
    const u1 = origToUnique[idx ? idx.getX(t * 3 + 1) : t * 3 + 1];
    const u2 = origToUnique[idx ? idx.getX(t * 3 + 2) : t * 3 + 2];
    link(u0, u1);
    link(u1, u2);
    link(u2, u0);
  }

  let totalEdges = 0;
  for (let u = 0; u < nUnique; u++) totalEdges += edgeSets[u].size;
  const adjOffsets = new Int32Array(nUnique + 1);
  const adjNeighbors = new Int32Array(totalEdges);
  const adjEdgeLen = new Float32Array(totalEdges);
  let cursor = 0;
  for (let u = 0; u < nUnique; u++) {
    adjOffsets[u] = cursor;
    const ux = uniqueCoords[u * 3],
      uy = uniqueCoords[u * 3 + 1],
      uz = uniqueCoords[u * 3 + 2];
    for (const v of edgeSets[u]) {
      adjNeighbors[cursor] = v;
      adjEdgeLen[cursor++] = Math.hypot(
        ux - uniqueCoords[v * 3],
        uy - uniqueCoords[v * 3 + 1],
        uz - uniqueCoords[v * 3 + 2]
      );
    }
  }
  adjOffsets[nUnique] = cursor;

  const compId = new Int32Array(nUnique).fill(-1);
  const compSizes: number[] = [];
  const compCentroids: THREE.Vector3[] = [];
  const bfsQ = new Int32Array(nUnique);
  for (let start = 0; start < nUnique; start++) {
    if (compId[start] !== -1) continue;
    const cid = compSizes.length;
    let qh = 0,
      qt = 0,
      sx = 0,
      sy = 0,
      sz = 0;
    bfsQ[qt++] = start;
    compId[start] = cid;
    while (qh < qt) {
      const u = bfsQ[qh++];
      sx += uniqueCoords[u * 3];
      sy += uniqueCoords[u * 3 + 1];
      sz += uniqueCoords[u * 3 + 2];
      for (let e = adjOffsets[u]; e < adjOffsets[u + 1]; e++) {
        const nb = adjNeighbors[e];
        if (compId[nb] === -1) {
          compId[nb] = cid;
          bfsQ[qt++] = nb;
        }
      }
    }
    compSizes.push(qt);
    compCentroids.push(new THREE.Vector3(sx / qt, sy / qt, sz / qt));
  }

  return {
    nOrig,
    nUnique,
    origCoords,
    uniqueCoords,
    origToUnique,
    adjOffsets,
    adjNeighbors,
    adjEdgeLen,
    compId,
    compSizes,
    compCentroids,
  };
}

class FloatMinHeap {
  nodes: Int32Array;
  dists: Float32Array;
  size = 0;

  constructor(capacity: number) {
    this.nodes = new Int32Array(capacity);
    this.dists = new Float32Array(capacity);
  }

  push(node: number, dist: number): void {
    let i = this.size++;
    if (i >= this.nodes.length) {
      const n2 = new Int32Array(this.nodes.length * 2);
      const d2 = new Float32Array(this.dists.length * 2);
      n2.set(this.nodes);
      d2.set(this.dists);
      this.nodes = n2;
      this.dists = d2;
    }
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.dists[p] <= dist) break;
      this.nodes[i] = this.nodes[p];
      this.dists[i] = this.dists[p];
      i = p;
    }
    this.nodes[i] = node;
    this.dists[i] = dist;
  }

  popNode(): number {
    const top = this.nodes[0];
    const lastN = this.nodes[--this.size];
    const lastD = this.dists[this.size];
    let i = 0;
    for (const half = this.size >> 1; i < half; ) {
      let s = (i << 1) + 1;
      if (s + 1 < this.size && this.dists[s + 1] < this.dists[s]) s++;
      if (lastD <= this.dists[s]) break;
      this.nodes[i] = this.nodes[s];
      this.dists[i] = this.dists[s];
      i = s;
    }
    if (this.size > 0) {
      this.nodes[i] = lastN;
      this.dists[i] = lastD;
    }
    return top;
  }
}

function pointToSegDistSq(
  px: number,
  py: number,
  pz: number,
  a: THREE.Vector3,
  b: THREE.Vector3
): number {
  const abx = b.x - a.x,
    aby = b.y - a.y,
    abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t =
    lenSq > 1e-12
      ? Math.max(
          0,
          Math.min(
            1,
            ((px - a.x) * abx + (py - a.y) * aby + (pz - a.z) * abz) / lenSq
          )
        )
      : 0;
  return (
    (px - (a.x + t * abx)) ** 2 +
    (py - (a.y + t * aby)) ** 2 +
    (pz - (a.z + t * abz)) ** 2
  );
}

function segListOf(
  seg: BoneSegment
): ReadonlyArray<readonly [THREE.Vector3, THREE.Vector3]> {
  return seg.segments && seg.segments.length > 0
    ? seg.segments
    : [[seg.head, seg.tail]];
}

function minDistToSegs(
  px: number,
  py: number,
  pz: number,
  segs: ReadonlyArray<readonly [THREE.Vector3, THREE.Vector3]>
): number {
  let dSq = 1e18;
  for (const [a, b] of segs) {
    const d2 = pointToSegDistSq(px, py, pz, a, b);
    if (d2 < dSq) dSq = d2;
  }
  return Math.sqrt(dSq);
}

function smoothstep(e0: number, e1: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - e0) / Math.max(e1 - e0, 1e-6)));
  return t * t * (3 - 2 * t);
}

/**
 * Optional post-diffusion rigid head / glasses cap for humanoids.
 * Locks disconnected head accessories (glasses, antennas, hats) and upper
 * cranium vertices rigidly onto `head` so facial proportions never warp.
 */
export function applyRigidHeadCap(
  W: Float32Array,
  topo: WeldedMeshTopology,
  boneSegments: readonly BoneSegment[],
  rawDist: Float32Array,
  joints: Record<string, THREE.Vector3>,
  frame: CharacterFrame,
  charHeight: number,
  headBi: number,
  options: AutoSkinOptions = {}
): {disconnectedHeadComponents: number; rigidHeadVerts: number} {
  const rigidStats = {disconnectedHeadComponents: 0, rigidHeadVerts: 0};
  const nU = topo.nUnique,
    nB = boneSegments.length,
    coords = topo.uniqueCoords;
  const headSeg = boneSegments[headBi],
    {up} = frame;
  const hipsP = joints.hips ?? new THREE.Vector3();
  const neckY = (
    joints.neck ?? hipsP.clone().addScaledVector(up, 0.3 * charHeight)
  ).dot(up);
  const headP = joints.head ?? headSeg.head;
  const headNeckDy = Math.max(headP.dot(up) - neckY, 0.04 * charHeight);
  const armIdxs = boneSegments
    .map((s, bi) => (s.chain === 'arm_l' || s.chain === 'arm_r' ? bi : -1))
    .filter((bi) => bi >= 0);

  let mainCid = 0;
  for (let c = 1; c < topo.compSizes.length; c++)
    if (topo.compSizes[c] > topo.compSizes[mainCid]) mainCid = c;

  for (let cid = 0; cid < topo.compSizes.length; cid++) {
    if (cid === mainCid) continue;
    const cent = topo.compCentroids[cid];
    if (cent.dot(up) <= neckY - 0.02 * charHeight) continue;
    const dHead = Math.sqrt(
      pointToSegDistSq(cent.x, cent.y, cent.z, headSeg.head, headSeg.tail)
    );
    let dArm = 1e9;
    for (const abi of armIdxs) {
      dArm = Math.min(
        dArm,
        Math.sqrt(
          pointToSegDistSq(
            cent.x,
            cent.y,
            cent.z,
            boneSegments[abi].head,
            boneSegments[abi].tail
          )
        )
      );
    }
    if (dHead <= dArm * 1.15) {
      rigidStats.disconnectedHeadComponents++;
      for (let u = 0; u < nU; u++) {
        if (topo.compId[u] !== cid) continue;
        W.fill(0, u * nB, u * nB + nB);
        W[u * nB + headBi] = 1.0;
      }
    }
  }

  const yTransStart = neckY + 0.02 * headNeckDy;
  const yRigidFull =
    typeof options.headRegion?.rigid_min_y === 'number'
      ? options.headRegion.rigid_min_y
      : neckY + (options.headRigidFrac ?? 0.3) * headNeckDy;

  for (let u = 0; u < nU; u++) {
    const px = coords[u * 3],
      py = coords[u * 3 + 1],
      pz = coords[u * 3 + 2];
    const y = px * up.x + py * up.y + pz * up.z;
    if (y <= yTransStart) continue;
    let dArm = 1e9;
    for (const abi of armIdxs) dArm = Math.min(dArm, rawDist[abi * nU + u]);
    const radial = Math.hypot(
      (px - headP.x) * (1 - Math.abs(up.x)),
      (py - headP.y) * (1 - Math.abs(up.y)),
      (pz - headP.z) * (1 - Math.abs(up.z))
    );
    if (rawDist[headBi * nU + u] > dArm * 1.1 && radial > 0.28 * charHeight)
      continue;
    const a = smoothstep(yTransStart, yRigidFull, y);
    const uOff = u * nB;
    if (a >= 0.999) {
      W.fill(0, uOff, uOff + nB);
      W[uOff + headBi] = 1.0;
    } else if (a > 0) {
      for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= 1 - a;
      W[uOff + headBi] += a;
    }
  }
  return rigidStats;
}

/**
 * Unified Branch-Safe Cleft-Dirichlet Geodesic-Harmonic Skinning Solver.
 *
 * Handles humanoids, winged quadrupeds, limbless aquatic swimmers, hexapod
 * spiders, radial octopuses, and arbitrary vision-discovered hierarchies in
 * one pipeline with zero cross-branch bleed and zero webbed-valley L1 cliffs.
 */
export function computeUnifiedSkinWeights(
  topo: WeldedMeshTopology,
  boneSegments: readonly BoneSegment[],
  chains: Record<string, string[]>,
  joints: Record<string, THREE.Vector3>,
  frame: CharacterFrame,
  meshBox: THREE.Box3,
  topologyMode: 'humanoid' | 'creature',
  options: AutoSkinOptions = {}
): {
  uniqueSkinIndices: Uint16Array;
  uniqueSkinWeights: Float32Array;
  denseWeights: Float32Array;
  stats: SkinWeightStats;
} {
  const geodesicBlend = options.geodesicBlend ?? 0.95;
  const diffusionLambda = options.diffusionLambda ?? 0.45;
  const kernelSigmaFrac = options.kernelSigmaFrac ?? 0.033;
  const kernelExp = options.kernelExp ?? 1.8;

  const nU = topo.nUnique,
    nB = boneSegments.length,
    coords = topo.uniqueCoords;
  const {up, left, forward} = frame;
  const meshSize = meshBox.getSize(new THREE.Vector3());
  const charExtent = Math.max(meshSize.x, meshSize.y, meshSize.z, 1e-3);
  const charHeight = Math.max(meshSize.y, 1e-3);
  const isHumanoid = topologyMode === 'humanoid';

  const boneIdx = new Map(boneSegments.map((b, i) => [b.name, i]));
  const rootP = boneSegments[0]?.head ?? joints.hips ?? new THREE.Vector3();
  const resolveBranch = (seg: BoneSegment) =>
    seg.branchId ??
    (isCoreChain(seg.chain ?? '') ? 'core' : (seg.chain ?? 'core'));

  const coreBoneIdxs: number[] = [];
  const appendageBranchNames: string[] = [];
  const branchBoneIdxs = new Map<string, number[]>();
  for (let bi = 0; bi < nB; bi++) {
    const br = resolveBranch(boneSegments[bi]);
    if (br === 'core') coreBoneIdxs.push(bi);
    else {
      if (!branchBoneIdxs.has(br)) {
        branchBoneIdxs.set(br, []);
        appendageBranchNames.push(br);
      }
      branchBoneIdxs.get(br)!.push(bi);
    }
  }
  const nApp = appendageBranchNames.length;
  const branchToAppIdx = new Map(appendageBranchNames.map((nm, i) => [nm, i]));
  const diffusionIters = options.diffusionIters ?? (nApp >= 4 ? 18 : 20);

  const trunkSegs = (chains.trunk ?? [])
    .map((n) => boneIdx.get(n))
    .filter((i): i is number => i !== undefined)
    .map((i) => boneSegments[i]);
  const spineMinY =
    trunkSegs.length > 0
      ? Math.min(...trunkSegs.map((s) => s.head.dot(up)))
      : rootP.dot(up);
  const chestP =
    (trunkSegs[trunkSegs.length - 1] ?? trunkSegs[0])?.head ?? rootP;
  const hipsP = joints.hips ?? rootP;
  const spineY = (joints.spine ?? hipsP).dot(up);
  const hipsY = hipsP.dot(up);
  const neckY = (
    joints.neck ??
    joints.neck_base ??
    chestP.clone().addScaledVector(up, 0.08 * charHeight)
  ).dot(up);
  const headNeckDy = Math.max(
    (joints.head ?? chestP.clone().addScaledVector(up, 0.2 * charHeight)).dot(
      up
    ) - neckY,
    0.04 * charHeight
  );

  const coreCenter = new THREE.Vector3();
  for (const ci of coreBoneIdxs) coreCenter.add(boneSegments[ci].head);
  if (coreBoneIdxs.length > 0) coreCenter.divideScalar(coreBoneIdxs.length);
  else coreCenter.copy(rootP);

  const appMeta = appendageBranchNames.map((br) => {
    const bIdxs = branchBoneIdxs.get(br)!;
    const firstSeg = boneSegments[bIdxs[0]];
    const attachPos = firstSeg.head.clone();
    const pBi = firstSeg.parentName
      ? boneIdx.get(firstSeg.parentName)
      : undefined;
    const parentPos =
      pBi !== undefined ? boneSegments[pBi].head.clone() : coreCenter.clone();
    const outDir = new THREE.Vector3();
    for (const bi of bIdxs) outDir.add(boneSegments[bi].tail);
    outDir.divideScalar(bIdxs.length).sub(attachPos);
    if (outDir.lengthSq() < 1e-8) outDir.copy(attachPos).sub(parentPos);
    if (outDir.lengthSq() < 1e-8) outDir.copy(forward);
    outDir.normalize();
    const chStr = firstSeg.chain ?? '';
    const allSegs = bIdxs.flatMap((bi) => [...segListOf(boneSegments[bi])]);
    return {
      name: br,
      bIdxs,
      attachPos,
      outDir,
      allSegs,
      isTail: chStr === 'tail',
      isWing: chStr.startsWith('wing_'),
      isFinOrWing: chStr.includes('fin') || chStr.startsWith('wing_'),
      isArm: chStr === 'arm_l' || chStr === 'arm_r',
      isLeg: chStr.includes('leg'),
      attachDistToParent: attachPos.distanceTo(parentPos),
    };
  });

  const attachDists = appMeta
    .map((a) => a.attachDistToParent)
    .filter((d) => d > 0.015 * charExtent)
    .sort((a, b) => a - b);
  const coreCapsuleRad = THREE.MathUtils.clamp(
    (attachDists.length > 0
      ? attachDists[Math.floor(attachDists.length / 2)]
      : 0.08 * charExtent) * 1.08,
    0.045 * charExtent,
    0.16 * charExtent
  );
  const minArmX = Math.min(
    joints.upper_arm_l
      ? Math.max(
          joints.upper_arm_l.clone().sub(hipsP).dot(left),
          0.06 * charHeight
        )
      : 0.12 * charHeight,
    joints.upper_arm_r
      ? Math.max(
          hipsP.clone().sub(joints.upper_arm_r).dot(left),
          0.06 * charHeight
        )
      : 0.12 * charHeight
  );
  const firstFwd = (list?: string[]) => {
    const idx = list?.[0] ? boneIdx.get(list[0]) : undefined;
    return idx !== undefined ? boneSegments[idx].head.dot(forward) : null;
  };
  const flF = firstFwd(chains.front_leg_l),
    frF = firstFwd(chains.front_leg_r);
  const blF = firstFwd(chains.back_leg_l),
    brF = firstFwd(chains.back_leg_r);
  const hasQuadLegs = Boolean(
    (flF !== null || frF !== null) && (blF !== null || brF !== null)
  );
  const midLegFwd =
    0.5 *
    ((flF !== null && frF !== null
      ? 0.5 * (flF + frF)
      : (flF ?? frF ?? chestP.dot(forward))) +
      (blF !== null && brF !== null
        ? 0.5 * (blF + brF)
        : (blF ?? brF ?? hipsP.dot(forward))));

  // 1. Precompute per-vertex distances to every bone & branch.
  const rawDist = new Float32Array(nB * nU);
  const branchDist = new Float32Array(Math.max(nApp, 1) * nU).fill(1e9);
  const coreMinDist = new Float32Array(nU).fill(1e9);

  for (let bi = 0; bi < nB; bi++) {
    const segList = segListOf(boneSegments[bi]);
    const rowOff = bi * nU;
    const br = resolveBranch(boneSegments[bi]);
    const appIdx = br === 'core' ? -1 : (branchToAppIdx.get(br) ?? -1);
    for (let u = 0; u < nU; u++) {
      const dRaw = minDistToSegs(
        coords[u * 3],
        coords[u * 3 + 1],
        coords[u * 3 + 2],
        segList
      );
      rawDist[rowOff + u] = dRaw;
      if (appIdx >= 0) {
        if (dRaw < branchDist[appIdx * nU + u])
          branchDist[appIdx * nU + u] = dRaw;
      } else if (dRaw < coreMinDist[u]) {
        coreMinDist[u] = dRaw;
      }
    }
  }

  const nearestApp = new Int32Array(nU).fill(-1);
  const nearestAppDist = new Float32Array(nU).fill(1e9);
  const secondAppDist = new Float32Array(nU).fill(1e9);
  for (let u = 0; u < nU; u++) {
    let b1 = -1,
      d1 = 1e9,
      d2 = 1e9;
    for (let a = 0; a < nApp; a++) {
      const d = branchDist[a * nU + u];
      if (d < d1) {
        d2 = d1;
        d1 = d;
        b1 = a;
      } else if (d < d2) d2 = d;
    }
    nearestApp[u] = b1;
    nearestAppDist[u] = d1;
    secondAppDist[u] = d2;
  }

  // 2. Detached appendage shell ownership (spider legs, separate limb meshes).
  const nComps = topo.compSizes.length;
  let mainCid = 0;
  for (let c = 1; c < nComps; c++)
    if (topo.compSizes[c] > topo.compSizes[mainCid]) mainCid = c;
  const compOwnerApp = new Int32Array(nComps).fill(-1);
  if (nApp > 0) {
    const compMinCore = new Float32Array(nComps).fill(1e9);
    for (let u = 0; u < nU; u++) {
      if (coreMinDist[u] < compMinCore[topo.compId[u]])
        compMinCore[topo.compId[u]] = coreMinDist[u];
    }
    for (let c = 0; c < nComps; c++) {
      if (
        (nComps > 1 && c === mainCid) ||
        (nComps === 1 && compMinCore[c] <= 0.015 * charExtent)
      )
        continue;
      const cent = topo.compCentroids[c];
      let dCore = 1e9,
        bestA = -1,
        bestDA = 1e9;
      for (const ci of coreBoneIdxs)
        dCore = Math.min(
          dCore,
          minDistToSegs(cent.x, cent.y, cent.z, segListOf(boneSegments[ci]))
        );
      for (let a = 0; a < nApp; a++) {
        const d = minDistToSegs(cent.x, cent.y, cent.z, appMeta[a].allSegs);
        if (d < bestDA) {
          bestDA = d;
          bestA = a;
        }
      }
      if (bestA >= 0 && bestDA < dCore * (nComps > 1 ? 0.85 : 0.75))
        compOwnerApp[c] = bestA;
    }
  }

  // 3. Capsule-adjusted anatomically guarded Voronoi seeding distances.
  const capDist = new Float32Array(nB * nU);
  const bestBone = new Int32Array(nU);
  const bestDist = new Float32Array(nU).fill(1e9);

  for (let bi = 0; bi < nB; bi++) {
    const seg = boneSegments[bi],
      rowOff = bi * nU,
      ch = seg.chain ?? 'trunk';
    const br = resolveBranch(seg);
    const appIdx = br === 'core' ? -1 : (branchToAppIdx.get(br) ?? -1);
    const metaA = appIdx >= 0 ? appMeta[appIdx] : null;
    const side =
      seg.side ??
      (seg.name.endsWith('_l')
        ? 'l'
        : seg.name.endsWith('_r')
          ? 'r'
          : 'midline');
    const isShoulder = seg.name === 'shoulder_l' || seg.name === 'shoulder_r';

    const boneRad = !metaA
      ? ch === 'head'
        ? isHumanoid
          ? 0.18 * charHeight
          : 0.06 * charExtent
        : ch === 'neck'
          ? isHumanoid
            ? 0.45 * minArmX
            : Math.min(0.042 * charExtent, coreCapsuleRad * 0.65)
          : isHumanoid
            ? 0.88 * minArmX
            : coreCapsuleRad
      : metaA.isFinOrWing
        ? 0.012 * charExtent
        : metaA.isTail
          ? (0.048 *
              (1 -
                (metaA.bIdxs.length > 1
                  ? metaA.bIdxs.indexOf(bi) / (metaA.bIdxs.length - 1)
                  : 0)) +
              0.014 *
                (metaA.bIdxs.length > 1
                  ? metaA.bIdxs.indexOf(bi) / (metaA.bIdxs.length - 1)
                  : 0)) *
            charExtent
          : isHumanoid && metaA.isArm
            ? (isShoulder ? 0.36 : 0.24) * minArmX
            : isHumanoid && metaA.isLeg
              ? 0.42 * minArmX
              : (seg.isThinStructure ? 0.016 : 0.022) * charExtent;

    for (let u = 0; u < nU; u++) {
      const px = coords[u * 3],
        py = coords[u * 3 + 1],
        pz = coords[u * 3 + 2];
      const dRaw = rawDist[rowOff + u];
      const ownerApp = compOwnerApp[topo.compId[u]];
      let d = Math.max(0, dRaw - boneRad) + 0.14 * dRaw;

      if (ownerApp >= 0) {
        d = appIdx === ownerApp ? dRaw : d + 2.5 * charExtent;
      } else if (metaA) {
        const y = px * up.x + py * up.y + pz * up.z;
        const xl =
          (px - rootP.x) * left.x +
          (py - rootP.y) * left.y +
          (pz - rootP.z) * left.z;
        const fwd = px * forward.x + py * forward.y + pz * forward.z;
        const backD = -(
          (px - chestP.x) * forward.x +
          (py - chestP.y) * forward.y +
          (pz - chestP.z) * forward.z
        );
        if (nearestApp[u] !== -1 && nearestApp[u] !== appIdx)
          d += 0.9 * charExtent;
        const projOut =
          (px - metaA.attachPos.x) * metaA.outDir.x +
          (py - metaA.attachPos.y) * metaA.outDir.y +
          (pz - metaA.attachPos.z) * metaA.outDir.z;
        if (
          projOut <
          (metaA.isTail ? -0.012 : isShoulder ? -0.01 : 0.006) * charExtent
        )
          d += 0.9 * charExtent;
        if (
          nApp >= 2 &&
          !metaA.isTail &&
          projOut < 0.036 * charExtent &&
          secondAppDist[u] - nearestAppDist[u] < 0.024 * charExtent &&
          coreMinDist[u] < dRaw * 1.65
        ) {
          d += 0.65 * charExtent;
        }
        if (
          (side === 'l' && xl < 0.008 * charExtent) ||
          (side === 'r' && -xl < 0.008 * charExtent)
        )
          d += 0.85 * charExtent;
        if (metaA.isWing && y < spineMinY - 0.015 * charExtent)
          d += 0.7 * charExtent;
        if (metaA.isLeg) {
          if (isHumanoid) {
            if (y > 0.55 * hipsY + 0.45 * spineY) d += 0.6 * charExtent;
          } else {
            if (y > spineMinY + 0.025 * charExtent) d += 0.7 * charExtent;
            if (
              hasQuadLegs &&
              ((ch.startsWith('front_leg_') &&
                fwd < midLegFwd - 0.015 * charExtent) ||
                (ch.startsWith('back_leg_') &&
                  fwd > midLegFwd + 0.015 * charExtent))
            ) {
              d += 0.7 * charExtent;
            }
          }
        }
        if (isHumanoid && metaA.isArm) {
          if (
            (Math.abs(xl) < 1.18 * minArmX && backD > 0.03 * charHeight) ||
            (y > neckY + 0.25 * headNeckDy &&
              Math.abs(xl) < 0.28 * charHeight) ||
            (!isShoulder &&
              y < spineY + 0.005 * charHeight &&
              Math.abs(xl) < 1.28 * minArmX)
          )
            d += 0.6 * charHeight;
          if (isShoulder && y < spineY) d += 0.5 * charHeight;
        }
      } else if (nApp > 0 && nearestApp[u] >= 0) {
        const nMeta = appMeta[nearestApp[u]];
        const projOut =
          (px - nMeta.attachPos.x) * nMeta.outDir.x +
          (py - nMeta.attachPos.y) * nMeta.outDir.y +
          (pz - nMeta.attachPos.z) * nMeta.outDir.z;
        if (
          projOut > 0.026 * charExtent &&
          nearestAppDist[u] < coreMinDist[u] * 0.92
        )
          d += 0.48 * charExtent;
      }
      capDist[rowOff + u] = d;
      if (d < bestDist[u]) {
        bestDist[u] = d;
        bestBone[u] = bi;
      }
    }
  }

  // 4. Per-bone CSR surface-graph Dijkstra + compact exponential geodesic kernel.
  const geoDist = new Float32Array(nB * nU);
  const {adjOffsets, adjNeighbors, adjEdgeLen} = topo;
  const heap = new FloatMinHeap(Math.max(nU, 64));
  const maxGeo = charExtent * 3.5;

  for (let bi = 0; bi < nB; bi++) {
    const rowOff = bi * nU;
    geoDist.fill(maxGeo, rowOff, rowOff + nU);
    heap.size = 0;
    let seeds = 0;
    for (let u = 0; u < nU; u++) {
      if (bestBone[u] === bi) {
        geoDist[rowOff + u] = 0;
        heap.push(u, 0);
        seeds++;
      }
    }
    if (seeds === 0) {
      let minU = 0,
        minD = 1e9;
      for (let u = 0; u < nU; u++)
        if (capDist[rowOff + u] < minD) {
          minD = capDist[rowOff + u];
          minU = u;
        }
      if (minD <= 0.16 * charExtent) {
        geoDist[rowOff + minU] = 0;
        heap.push(minU, 0);
      }
    }
    while (heap.size > 0) {
      const topDist = heap.dists[0],
        u = heap.popNode();
      if (topDist > geoDist[rowOff + u]) continue;
      for (let e = adjOffsets[u]; e < adjOffsets[u + 1]; e++) {
        const nb = adjNeighbors[e],
          nd = Math.fround(topDist + adjEdgeLen[e]);
        if (nd < geoDist[rowOff + nb]) {
          geoDist[rowOff + nb] = nd;
          heap.push(nb, nd);
        }
      }
    }
  }

  const W = new Float32Array(nU * nB);
  const sigma = kernelSigmaFrac * charExtent;
  for (let u = 0; u < nU; u++) {
    let rowSum = 0;
    const uOff = u * nB;
    for (let bi = 0; bi < nB; bi++) {
      const dE = capDist[bi * nU + u],
        dG = geoDist[bi * nU + u];
      const dEff =
        dG >= maxGeo * 0.99
          ? dE
          : geodesicBlend * dG + (1 - geodesicBlend) * dE;
      W[uOff + bi] = Math.exp(-Math.pow(dEff / sigma, kernelExp));
      rowSum += W[uOff + bi];
    }
    if (rowSum <= 1e-12) W[uOff + bestBone[u]] = 1.0;
    else for (let bi = 0; bi < nB; bi++) W[uOff + bi] /= rowSum;
  }

  // 5. Branch-Safe Cleft-Dirichlet Harmonic Laplacian Diffusion.
  const allowedApp = new Int32Array(nU).fill(-1);
  const coreSet = new Set(coreBoneIdxs);
  const appParentCoreBi = appMeta.map((m) => {
    const pIdx = boneSegments[m.bIdxs[0]]?.parentName
      ? boneIdx.get(boneSegments[m.bIdxs[0]].parentName!)
      : undefined;
    return pIdx !== undefined && coreSet.has(pIdx)
      ? pIdx
      : (coreBoneIdxs[0] ?? 0);
  });

  if (nApp >= 2) {
    const cleftMargin = 0.002 * charExtent;
    for (let u = 0; u < nU; u++) {
      const oa = compOwnerApp[topo.compId[u]];
      if (oa >= 0) {
        allowedApp[u] = oa;
        continue;
      }
      if (isHumanoid) {
        const px = coords[u * 3],
          py = coords[u * 3 + 1],
          pz = coords[u * 3 + 2];
        const y = px * up.x + py * up.y + pz * up.z;
        const xl = Math.abs(
          (px - rootP.x) * left.x +
            (py - rootP.y) * left.y +
            (pz - rootP.z) * left.z
        );
        const backD = -(
          (px - chestP.x) * forward.x +
          (py - chestP.y) * forward.y +
          (pz - chestP.z) * forward.z
        );
        if (backD > 0.032 * charHeight && xl < 1.2 * minArmX && y > hipsY)
          continue;
      }
      if (
        nearestApp[u] >= 0 &&
        secondAppDist[u] - nearestAppDist[u] > cleftMargin
      )
        allowedApp[u] = nearestApp[u];
    }
    const isBridge = new Uint8Array(nU);
    for (let u = 0; u < nU; u++) {
      if (compOwnerApp[topo.compId[u]] >= 0 || allowedApp[u] < 0) continue;
      for (let e = adjOffsets[u]; e < adjOffsets[u + 1]; e++) {
        const av = allowedApp[adjNeighbors[e]];
        if (av >= 0 && av !== allowedApp[u]) {
          isBridge[u] = 1;
          break;
        }
      }
    }
    for (let u = 0; u < nU; u++) if (isBridge[u]) allowedApp[u] = -1;

    const initCollarW = 0.032 * charExtent;
    for (let u = 0; u < nU; u++) {
      if (compOwnerApp[topo.compId[u]] >= 0) continue;
      const uOff = u * nB,
        n1 = nearestApp[u],
        au = allowedApp[u];
      for (let a = 0; a < nApp; a++) {
        const keep =
          au !== a
            ? 0
            : smoothstep(
                0,
                initCollarW,
                (a === n1 ? secondAppDist[u] : nearestAppDist[u]) -
                  branchDist[a * nU + u]
              );
        if (keep >= 1) continue;
        const pc = appParentCoreBi[a];
        for (const bi of appMeta[a].bIdxs) {
          const rem = W[uOff + bi] * (1 - keep);
          W[uOff + bi] -= rem;
          W[uOff + pc] += rem;
        }
      }
    }
  } else {
    allowedApp.fill(nApp === 1 ? 0 : -1);
  }

  const boneAppIdx = new Int32Array(nB).fill(-1);
  for (let a = 0; a < nApp; a++)
    for (const bi of appMeta[a].bIdxs) boneAppIdx[bi] = a;
  const totalIters = nApp >= 4 ? Math.max(diffusionIters, 26) : diffusionIters;
  const Wnext = new Float32Array(nU * nB);

  for (let iter = 0; iter < totalIters; iter++) {
    for (let u = 0; u < nU; u++) {
      const eStart = adjOffsets[u],
        eEnd = adjOffsets[u + 1],
        deg = eEnd - eStart,
        uOff = u * nB;
      if (deg === 0) {
        Wnext.set(W.subarray(uOff, uOff + nB), uOff);
        continue;
      }
      const invDeg = 1 / deg,
        au = allowedApp[u],
        ownerApp = compOwnerApp[topo.compId[u]];
      let rowSum = 0,
        absorbed = 0;
      for (let bi = 0; bi < nB; bi++) {
        const bApp = boneAppIdx[bi];
        if (ownerApp >= 0 && bApp !== ownerApp) {
          Wnext[uOff + bi] = 0;
          continue;
        }
        let nbSum = 0;
        for (let e = eStart; e < eEnd; e++)
          nbSum += W[adjNeighbors[e] * nB + bi];
        const val =
          (1 - diffusionLambda) * W[uOff + bi] +
          diffusionLambda * (nbSum * invDeg);
        if (bApp >= 0 && nApp >= 2 && bApp !== au) {
          absorbed += val;
          Wnext[uOff + bi] = 0;
        } else {
          Wnext[uOff + bi] = val;
          rowSum += val;
        }
      }
      if (absorbed > 0 && ownerApp < 0) {
        Wnext[
          uOff + (au >= 0 ? appParentCoreBi[au] : (coreBoneIdxs[0] ?? 0))
        ] += absorbed;
        rowSum += absorbed;
      }
      if (rowSum > 1e-12)
        for (let bi = 0; bi < nB; bi++) Wnext[uOff + bi] /= rowSum;
    }
    W.set(Wnext);
  }

  // 6. Optional humanoid rigid head / glasses cap post-step.
  const headBi = boneIdx.get((chains.head ?? [])[0] ?? 'head');
  const rigidStats =
    isHumanoid && headBi !== undefined && options.protectHead !== false
      ? applyRigidHeadCap(
          W,
          topo,
          boneSegments,
          rawDist,
          joints,
          frame,
          charHeight,
          headBi,
          options
        )
      : {disconnectedHeadComponents: 0, rigidHeadVerts: 0};

  // 7. Soft-tail pruning + strict WebGL/glTF top-4 normalization (sum == 1.0).
  const uniqueSkinIndices = new Uint16Array(nU * 4);
  const uniqueSkinWeights = new Float32Array(nU * 4);
  const boneVertCounts = new Int32Array(nB);
  let minSum = 1e9,
    maxSum = -1e9;

  for (let u = 0; u < nU; u++) {
    const uOff = u * nB,
      idx4 = [0, 0, 0, 0],
      w4 = [0, 0, 0, 0];
    for (let bi = 0; bi < nB; bi++) {
      let w = W[uOff + bi];
      if (w < 0.008) continue;
      if (w < 0.02) w = ((w - 0.008) / 0.012) * 0.02;
      if (w > w4[3]) {
        w4[3] = w;
        idx4[3] = bi;
        for (let k = 3; k > 0 && w4[k] > w4[k - 1]; k--) {
          [w4[k - 1], w4[k]] = [w4[k], w4[k - 1]];
          [idx4[k - 1], idx4[k]] = [idx4[k], idx4[k - 1]];
        }
      }
    }
    let sum = w4[0] + w4[1] + w4[2] + w4[3];
    if (sum <= 1e-8) {
      idx4[0] = bestBone[u];
      w4[0] = 1;
      sum = 1;
    } else {
      for (let k = 0; k < 4; k++) w4[k] /= sum;
      sum = w4[0] + w4[1] + w4[2] + w4[3];
    }
    if (sum < minSum) minSum = sum;
    if (sum > maxSum) maxSum = sum;
    for (let k = 0; k < 4; k++) {
      uniqueSkinIndices[u * 4 + k] = idx4[k];
      uniqueSkinWeights[u * 4 + k] = w4[k];
      if (w4[k] > 0.05) boneVertCounts[idx4[k]]++;
    }
    if (headBi !== undefined && idx4[0] === headBi && w4[0] > 0.99)
      rigidStats.rigidHeadVerts++;
  }

  const boneVertCountMap: Record<string, number> = {};
  for (let bi = 0; bi < nB; bi++)
    boneVertCountMap[boneSegments[bi].name] = boneVertCounts[bi];
  return {
    uniqueSkinIndices,
    uniqueSkinWeights,
    denseWeights: W,
    stats: {
      rigidStats,
      weightSumMin: +minSum.toFixed(6),
      weightSumMax: +maxSum.toFixed(6),
      boneVertCounts: boneVertCountMap,
      appendageBranches: appendageBranchNames,
    },
  };
}

/** Clones a material for skinning, clearing `THREE.ObjectSpaceNormalMap` while preserving albedo maps. */
export function prepareSkinnableMaterial(
  material: THREE.Material | THREE.Material[]
): {
  material: THREE.Material | THREE.Material[];
  fixedObjectSpaceNormalMap: boolean;
} {
  let fixedObjectSpaceNormalMap = false;
  const cloneOne = (m: THREE.Material): THREE.Material => {
    const cm = m.clone();
    const std = cm as THREE.MeshStandardMaterial;
    if (std.normalMap && std.normalMapType === THREE.ObjectSpaceNormalMap) {
      std.normalMap = null;
      std.normalMapType = THREE.TangentSpaceNormalMap;
      std.needsUpdate = true;
      fixedObjectSpaceNormalMap = true;
    }
    return cm;
  };
  return {
    material: Array.isArray(material)
      ? material.map(cloneOne)
      : cloneOne(material),
    fixedObjectSpaceNormalMap,
  };
}

/**
 * Reverses triangle winding in-place so meshes baked with a negative-determinant
 * world transform (e.g. mirrored scale) retain outward-facing faces under an
 * identity `rootGroup`.
 */
function reverseGeometryTriangleWinding(geo: THREE.BufferGeometry): void {
  const index = geo.getIndex();
  if (index) {
    for (let i = 0; i + 2 < index.count; i += 3) {
      const b = index.getX(i + 1);
      const c = index.getX(i + 2);
      index.setX(i + 1, c);
      index.setX(i + 2, b);
    }
    index.needsUpdate = true;
    return;
  }

  const pos = geo.getAttribute('position');
  if (!pos) return;
  for (const attr of Object.values(geo.attributes)) {
    if (!(attr instanceof THREE.BufferAttribute) || attr.count < pos.count) {
      continue;
    }
    const itemSize = attr.itemSize;
    const arr = attr.array as
      | Float32Array
      | Uint16Array
      | Uint32Array
      | Int32Array;
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const offB = (i + 1) * itemSize;
      const offC = (i + 2) * itemSize;
      for (let k = 0; k < itemSize; k++) {
        const tmp = arr[offB + k];
        arr[offB + k] = arr[offC + k];
        arr[offC + k] = tmp;
      }
    }
    attr.needsUpdate = true;
  }
}

/** Converts a static `THREE.Mesh` or multi-mesh `THREE.Object3D` + skeleton into a UV-seam-preserving `THREE.SkinnedMesh` rig. */
export function autoSkinMesh(
  sourceObject: THREE.Object3D,
  skeletonData: RigSkeletonData,
  options: AutoSkinOptions = {}
): RiggedMeshResult {
  const t0 = performance.now(),
    d0 = Date.now();
  sourceObject.updateMatrixWorld(true);
  const sourceMeshes: THREE.Mesh[] = [];
  sourceObject.traverse((child) => {
    const m = child as THREE.Mesh;
    if (m.isMesh && m.geometry) sourceMeshes.push(m);
  });
  if (sourceMeshes.length === 0)
    throw new Error('autoSkinMesh: no THREE.Mesh found inside sourceObject.');

  const meshBox = new THREE.Box3();
  for (const m of sourceMeshes) meshBox.expandByObject(m);
  const meshSize = meshBox.getSize(new THREE.Vector3());
  const charHeight = Math.max(meshSize.y, 1e-3);
  const charExtent = Math.max(meshSize.x, meshSize.y, meshSize.z, 1e-3);

  const {rawJoints, jointMeta, symmetryPairs, topologyHint, meta, headRegion} =
    parseSkeletonData(skeletonData);
  const topologyMode =
    options.topologyMode ??
    detectTopologyMode(rawJoints, jointMeta, topologyHint);
  const {joints, diagnostics: coordDiag} = alignSkeletonToMeshSpace(
    rawJoints,
    meta,
    meshBox
  );
  const frame = computeCharacterFrame(joints, symmetryPairs);
  const scale = topologyMode === 'humanoid' ? charHeight : charExtent;
  const {skeleton, bones, boneMap, rootBone, boneSegments, chains} =
    buildSkeletonHierarchy(joints, jointMeta, frame, scale, meshBox);

  const rootGroup = new THREE.Group();
  rootGroup.name =
    topologyMode === 'humanoid' ? 'RiggedHumanoidRoot' : 'RiggedCreatureRoot';
  rootGroup.add(rootBone);

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  let totalOrigVerts = 0,
    totalUniqueVerts = 0,
    totalComponents = 0,
    fixedObjNormalMaps = 0;
  const aggregateBoneVertCounts: Record<string, number> = Object.fromEntries(
    boneSegments.map((b) => [b.name, 0])
  );
  const aggregateRigidStats = {
    disconnectedHeadComponents: 0,
    rigidHeadVerts: 0,
  };
  let aggWeightSumMin = 1e9,
    aggWeightSumMax = -1e9;
  let appendageBranches: string[] | undefined;

  for (let mi = 0; mi < sourceMeshes.length; mi++) {
    const src = sourceMeshes[mi];
    const geo = src.geometry.clone();
    ownedGeometries.push(geo);
    geo.applyMatrix4(src.matrixWorld);
    if (src.matrixWorld.determinant() < 0) {
      reverseGeometryTriangleWinding(geo);
      if (geo.getAttribute('normal')) {
        geo.computeVertexNormals();
      }
    }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();

    const topo = buildWeldedTopology(geo, null, scale);
    totalOrigVerts += topo.nOrig;
    totalUniqueVerts += topo.nUnique;
    totalComponents += topo.compSizes.length;

    const skinRes = computeUnifiedSkinWeights(
      topo,
      boneSegments,
      chains,
      joints,
      frame,
      meshBox,
      topologyMode,
      {
        ...options,
        headRegion: options.headRegion ?? headRegion,
      }
    );
    appendageBranches = skinRes.stats.appendageBranches;
    aggregateRigidStats.disconnectedHeadComponents +=
      skinRes.stats.rigidStats.disconnectedHeadComponents;
    aggregateRigidStats.rigidHeadVerts +=
      skinRes.stats.rigidStats.rigidHeadVerts;
    aggWeightSumMin = Math.min(aggWeightSumMin, skinRes.stats.weightSumMin);
    aggWeightSumMax = Math.max(aggWeightSumMax, skinRes.stats.weightSumMax);
    for (const [bn, cnt] of Object.entries(skinRes.stats.boneVertCounts)) {
      aggregateBoneVertCounts[bn] = (aggregateBoneVertCounts[bn] ?? 0) + cnt;
    }

    const skinIdx = new Uint16Array(topo.nOrig * 4);
    const skinW = new Float32Array(topo.nOrig * 4);
    for (let i = 0; i < topo.nOrig; i++) {
      const u = topo.origToUnique[i];
      for (let k = 0; k < 4; k++) {
        skinIdx[i * 4 + k] = skinRes.uniqueSkinIndices[u * 4 + k];
        skinW[i * 4 + k] = skinRes.uniqueSkinWeights[u * 4 + k];
      }
    }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinW, 4));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const {material, fixedObjectSpaceNormalMap} = prepareSkinnableMaterial(
      src.material
    );
    if (fixedObjectSpaceNormalMap) fixedObjNormalMaps++;
    if (Array.isArray(material)) ownedMaterials.push(...material);
    else ownedMaterials.push(material);

    const sm = new THREE.SkinnedMesh(geo, material);
    sm.name = src.name ? `${src.name}_Skinned` : `AutoRigSkinnedMesh_${mi}`;
    sm.castShadow = true;
    sm.receiveShadow = true;
    sm.frustumCulled = false;
    rootGroup.add(sm);
    rootGroup.updateMatrixWorld(true);
    sm.bind(skeleton, new THREE.Matrix4());
    skinnedMeshes.push(sm);
  }

  const legLen =
    joints.upper_leg_l && joints.foot_l
      ? Math.max(
          joints.upper_leg_l.distanceTo(joints.foot_l),
          0.08 * charHeight
        )
      : 0.25 * charHeight;
  const hipSpacing =
    joints.upper_leg_l && joints.upper_leg_r
      ? Math.max(
          joints.upper_leg_l.distanceTo(joints.upper_leg_r),
          0.05 * charHeight
        )
      : 0.14 * charHeight;
  const restArmAnglesRad: Record<string, number> = {};
  for (const s of ['l', 'r'] as const) {
    const uJ = joints[`upper_arm_${s}`],
      eJ = joints[`lower_arm_${s}`] ?? joints[`hand_${s}`];
    if (uJ && eJ) {
      const v = new THREE.Vector3().subVectors(eJ, uJ);
      restArmAnglesRad[s] = Math.atan2(
        Math.max(v.dot(frame.left) * (s === 'l' ? 1 : -1), 0),
        v.dot(frame.up.clone().negate())
      );
    } else {
      restArmAnglesRad[s] = THREE.MathUtils.degToRad(35);
    }
  }

  let elapsedMs = performance.now() - t0;
  if (elapsedMs < 0.5) elapsedMs = Math.max(elapsedMs, Date.now() - d0);
  let disposed = false;
  const toVec3 = (v: THREE.Vector3): Vec3 => [
    +v.x.toFixed(4),
    +v.y.toFixed(4),
    +v.z.toFixed(4),
  ];

  return {
    topologyMode,
    chains,
    rootGroup,
    skinnedMesh: skinnedMeshes[0],
    skinnedMeshes,
    skeleton,
    bones,
    boneMap,
    rootBone,
    boneSegments,
    joints,
    frame,
    meshBox,
    proportions: {charHeight, charExtent, legLen, hipSpacing, restArmAnglesRad},
    diagnostics: {
      topologyMode,
      skinningMs: +elapsedMs.toFixed(1),
      algorithm: 'pure_ts_unified_cleft_dirichlet_geodesic_harmonic',
      origVerts: totalOrigVerts,
      weldedUniqueVerts: totalUniqueVerts,
      connectedComponents: totalComponents,
      fixedObjectSpaceNormalMaps: fixedObjNormalMaps,
      coordinateAlignment: coordDiag,
      characterFrame: {
        up: toVec3(frame.up),
        left: toVec3(frame.left),
        forward: toVec3(frame.forward),
        toeForwardDot:
          frame.toeForwardDot !== null ? +frame.toeForwardDot.toFixed(4) : null,
      },
      weights: {
        rigidStats: aggregateRigidStats,
        weightSumMin: +aggWeightSumMin.toFixed(6),
        weightSumMax: +aggWeightSumMax.toFixed(6),
        boneVertCounts: aggregateBoneVertCounts,
        appendageBranches,
      },
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      skeleton.dispose();
    },
  };
}
