/**
 * Pure-TypeScript / Three.js online auto-rigging and geodesic-Laplacian
 * skinning engine supporting both canonical humanoids (including chibi
 * proportions with rigid head/glasses protection) and generalized creatures
 * (winged dragons, quadrupeds, arbitrary multi-chain hierarchies).
 *
 * Key properties:
 * 1. Spatial UV-seam vertex welding (`1e-4 * scale`) guarantees zero seam
 *    tearing across `AtlasBaker` UV charts while preserving 100% of UVs.
 * 2. Capsule-radius Voronoi seeding + CSR surface-graph Dijkstra geodesic
 *    distance + compact Gaussian-exponential kernel + unconstrained harmonic
 *    Laplacian smoothing prevents arm/wing-to-torso and cross-leg bleed.
 * 3. Strict WebGL / glTF 2.0 weight hygiene (max 4 influences per vertex,
 *    sum == 1.0, zero NaNs).
 * 4. Automatic `THREE.ObjectSpaceNormalMap` handling when converting static
 *    `NanoBanana3DGenerator` meshes into deforming `THREE.SkinnedMesh`es.
 */

import * as THREE from 'three';

import type {
  AutoSkinOptions,
  BoneSegment,
  CharacterFrame,
  CreatureChainRole,
  RigHeadRegion,
  RigJointData,
  RigSkeletonData,
  RiggedMeshResult,
  SkinWeightStats,
  Vec3,
  WeldedMeshTopology,
} from './RiggingTypes.js';

/** Canonical 19-bone humanoid rig: `[boneName, headJoint, tailJoint | null, parentBone | null]`. */
export const CANONICAL_HUMANOID_BONES: ReadonlyArray<
  readonly [string, string, string | null, string | null]
> = [
  ['hips', 'hips', 'spine', null],
  ['spine', 'spine', 'chest', 'hips'],
  ['chest', 'chest', 'neck', 'spine'],
  ['neck', 'neck', 'head', 'chest'],
  ['head', 'head', 'head_top', 'neck'],
  ['shoulder_l', 'shoulder_l', 'upper_arm_l', 'chest'],
  ['upper_arm_l', 'upper_arm_l', 'lower_arm_l', 'shoulder_l'],
  ['lower_arm_l', 'lower_arm_l', 'hand_l', 'upper_arm_l'],
  ['hand_l', 'hand_l', null, 'lower_arm_l'],
  ['shoulder_r', 'shoulder_r', 'upper_arm_r', 'chest'],
  ['upper_arm_r', 'upper_arm_r', 'lower_arm_r', 'shoulder_r'],
  ['lower_arm_r', 'lower_arm_r', 'hand_r', 'upper_arm_r'],
  ['hand_r', 'hand_r', null, 'lower_arm_r'],
  ['upper_leg_l', 'upper_leg_l', 'lower_leg_l', 'hips'],
  ['lower_leg_l', 'lower_leg_l', 'foot_l', 'upper_leg_l'],
  ['foot_l', 'foot_l', 'toe_l', 'lower_leg_l'],
  ['upper_leg_r', 'upper_leg_r', 'lower_leg_r', 'hips'],
  ['lower_leg_r', 'lower_leg_r', 'foot_r', 'upper_leg_r'],
  ['foot_r', 'foot_r', 'toe_r', 'lower_leg_r'],
];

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

  const addJoint = (
    rawName: string,
    v:
      | RigJointData
      | Vec3
      | {
          pos?: Vec3;
          position?: Vec3;
          xyz?: Vec3;
          parent?: string | null;
          chain?: string;
          group?: string;
          role?: string;
          region?: string;
        }
  ): void => {
    const cname = normalizeJointName(rawName);
    const pos = Array.isArray(v)
      ? v
      : (v?.pos ?? v?.position ?? (v as {xyz?: Vec3})?.xyz);
    if (Array.isArray(pos) && pos.length === 3) {
      rawJoints[cname] = new THREE.Vector3(+pos[0], +pos[1], +pos[2]);
      const obj = Array.isArray(v) ? null : v;
      jointMeta[cname] = {
        rawName: String(rawName),
        parent: obj?.parent ? normalizeJointName(obj.parent) : null,
        chain: obj
          ? String(
              obj.chain ??
                (obj as {group?: string; role?: string; region?: string})
                  .group ??
                (obj as {role?: string}).role ??
                (obj as {region?: string}).region ??
                ''
            ).toLowerCase()
          : '',
      };
    }
  };

  if (Array.isArray(jf)) {
    for (const item of jf) addJoint(item.name, item);
  } else if (jf && typeof jf === 'object') {
    for (const [k, v] of Object.entries(jf)) addJoint(k, v);
  }

  if (Array.isArray(skeletonData.bones)) {
    for (const b of skeletonData.bones) {
      const hj = b.head_joint ? normalizeJointName(b.head_joint) : null;
      const tj = b.tail_joint ? normalizeJointName(b.tail_joint) : null;
      if (hj && tj && jointMeta[tj] && !jointMeta[tj].parent) {
        jointMeta[tj].parent = hj;
      }
    }
  }

  const cs = skeletonData.coordinate_system;
  let csName = '';
  let upAxis = String(skeletonData.up_axis ?? '').toUpperCase();
  if (typeof cs === 'string') {
    csName = cs.toLowerCase();
  } else if (cs && typeof cs === 'object') {
    csName = String(
      cs.coord_space ?? cs.name ?? cs.convention ?? cs.type ?? ''
    ).toLowerCase();
    const rawUp = cs.up_axis ?? cs.up;
    if (Array.isArray(rawUp) && rawUp.length === 3) {
      if (Math.abs(rawUp[1]) > 0.8) upAxis = '+Y';
      else if (Math.abs(rawUp[2]) > 0.8) upAxis = '+Z';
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

/** Classifies a creature/humanoid joint into a canonical semantic chain role. */
export function classifyCreatureBone(
  name: string,
  chainHint = ''
): CreatureChainRole {
  const n = String(name).toLowerCase();
  const h = String(chainHint).toLowerCase();
  const side =
    n.endsWith('_l') || h.endsWith('_l')
      ? 'l'
      : n.endsWith('_r') || h.endsWith('_r')
        ? 'r'
        : '';

  if (h.includes('wing') || n.includes('wing')) {
    return side === 'r' ? 'wing_r' : 'wing_l';
  }
  if (h.includes('tail') || n.includes('tail')) return 'tail';
  if (h.includes('neck') || n.includes('neck')) return 'neck';
  if (
    h.includes('head') ||
    n.includes('head') ||
    n.includes('skull') ||
    n.includes('snout') ||
    n.includes('jaw') ||
    n.includes('horn')
  ) {
    return 'head';
  }
  if (
    h.includes('front_leg') ||
    h.includes('foreleg') ||
    h.includes('fore_leg') ||
    n.includes('front_') ||
    n.includes('foreleg') ||
    n.includes('fore_')
  ) {
    return side === 'r' ? 'front_leg_r' : 'front_leg_l';
  }
  if (
    h.includes('back_leg') ||
    h.includes('hind_leg') ||
    h.includes('hindleg') ||
    h.includes('rear_leg') ||
    n.includes('back_') ||
    n.includes('hind_') ||
    n.includes('rear_')
  ) {
    return side === 'r' ? 'back_leg_r' : 'back_leg_l';
  }
  if (
    h.includes('arm') ||
    n.includes('arm') ||
    n.includes('hand') ||
    n.includes('shoulder') ||
    n.includes('clavicle')
  ) {
    return side === 'r' ? 'arm_r' : 'arm_l';
  }
  if (
    h.includes('leg') ||
    n.includes('leg') ||
    n.includes('foot') ||
    n.includes('toe') ||
    n.includes('paw') ||
    n.includes('claw') ||
    n.includes('thigh') ||
    n.includes('shin') ||
    n.includes('ankle') ||
    n.includes('knee')
  ) {
    return side === 'r' ? 'back_leg_r' : 'back_leg_l';
  }
  return 'trunk';
}

/** Detects canonical `'humanoid'` vs generalized `'creature'` topology mode. */
export function detectTopologyMode(
  rawJoints: Record<string, THREE.Vector3>,
  jointMeta: Record<string, ParsedJointMeta>,
  topologyHint = ''
): 'humanoid' | 'creature' {
  if (
    topologyHint.includes('dragon') ||
    topologyHint.includes('quadruped') ||
    topologyHint.includes('creature') ||
    topologyHint.includes('winged')
  ) {
    return 'creature';
  }
  for (const name of Object.keys(rawJoints)) {
    const role = classifyCreatureBone(name, jointMeta[name]?.chain ?? '');
    if (
      role.startsWith('wing_') ||
      role === 'tail' ||
      role.startsWith('front_leg_')
    ) {
      return 'creature';
    }
  }
  if (topologyHint.includes('humanoid') || topologyHint.includes('chibi')) {
    return 'humanoid';
  }
  if (rawJoints.upper_arm_l && rawJoints.upper_leg_l) return 'humanoid';
  return 'creature';
}

/**
 * Aligns parsed skeleton joints into Three.js Y-up mesh space, detecting
 * Blender Z-up vs glTF Y-up coordinate conventions automatically.
 */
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
  const tfIdentity = (p: THREE.Vector3): THREE.Vector3 => p.clone();
  const tfBlenderZUpToYUp = (p: THREE.Vector3): THREE.Vector3 =>
    new THREE.Vector3(p.x, p.z, -p.y);

  const meshSize = new THREE.Vector3();
  const meshCenter = new THREE.Vector3();
  meshBox.getSize(meshSize);
  meshBox.getCenter(meshCenter);
  const pad = 0.08 * Math.max(meshSize.x, meshSize.y, meshSize.z);

  const scoreTransform = (tf: (p: THREE.Vector3) => THREE.Vector3): number => {
    const pts = Object.values(rawJoints).map(tf);
    if (pts.length === 0) return -999;
    let insideCount = 0;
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
      ) {
        insideCount++;
      }
    }
    const insideFrac = insideCount / pts.length;
    const sCenter = new THREE.Vector3();
    sBox.getCenter(sCenter);
    const centerErr = Math.hypot(
      (sCenter.x - meshCenter.x) / Math.max(meshSize.x, 1e-4),
      (sCenter.y - meshCenter.y) / Math.max(meshSize.y, 1e-4),
      (sCenter.z - meshCenter.z) / Math.max(meshSize.z, 1e-4)
    );
    let yBonus = 0;
    const topKey = rawJoints.head_top
      ? 'head_top'
      : rawJoints.head
        ? 'head'
        : null;
    const botKey = rawJoints.foot_l ? 'foot_l' : rawJoints.hips ? 'hips' : null;
    if (topKey && botKey) {
      const dy = tf(rawJoints[topKey]).y - tf(rawJoints[botKey]).y;
      yBonus = dy > 0.2 * meshSize.y ? 2.0 : -5.0;
    }
    return insideFrac * 3.0 + yBonus - centerErr;
  };

  const explicitZUp =
    meta.csName.includes('z_up') ||
    meta.csName.includes('blender') ||
    meta.upAxis === '+Z' ||
    meta.upAxis === 'Z';
  const explicitYUp =
    meta.csName.includes('y_up') ||
    meta.csName.includes('gltf') ||
    meta.csName.includes('three') ||
    meta.upAxis === '+Y' ||
    meta.upAxis === 'Y';

  const sIdent = scoreTransform(tfIdentity);
  const sZ2Y = scoreTransform(tfBlenderZUpToYUp);

  let chosenTransform = 'identity_three_y_up';
  let tfFn = tfIdentity;
  if (explicitZUp && sZ2Y >= sIdent - 0.5) {
    chosenTransform = 'blender_z_up_to_three_y_up';
    tfFn = tfBlenderZUpToYUp;
  } else if (explicitYUp && sIdent >= sZ2Y - 0.5) {
    chosenTransform = 'identity_three_y_up';
    tfFn = tfIdentity;
  } else if (sZ2Y > sIdent) {
    chosenTransform = 'auto_blender_z_up_to_three_y_up';
    tfFn = tfBlenderZUpToYUp;
  } else {
    chosenTransform = 'auto_identity_three_y_up';
    tfFn = tfIdentity;
  }

  const joints: Record<string, THREE.Vector3> = {};
  for (const [k, v] of Object.entries(rawJoints)) {
    joints[k] = tfFn(v);
  }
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
  const seenPair = new Set<string>();
  for (const name of Object.keys(joints)) {
    if (name.endsWith('_l')) {
      const rName = `${name.slice(0, -2)}_r`;
      if (joints[rName]) pairs.push([name, rName]);
    }
  }
  for (const [lk, rk] of pairs) {
    const key = `${lk}|${rk}`;
    if (seenPair.has(key)) continue;
    seenPair.add(key);
    if (joints[lk] && joints[rk]) {
      const d = new THREE.Vector3().subVectors(joints[lk], joints[rk]);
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

  let toeForwardDot: number | null = null;
  const dots: number[] = [];
  for (const side of ['l', 'r'] as const) {
    if (joints[`toe_${side}`] && joints[`foot_${side}`]) {
      const tv = new THREE.Vector3().subVectors(
        joints[`toe_${side}`],
        joints[`foot_${side}`]
      );
      tv.y = 0;
      if (tv.lengthSq() > 1e-10) dots.push(tv.normalize().dot(forward));
    }
  }
  if (dots.length === 0 && joints.head && joints.hips) {
    const hv = new THREE.Vector3().subVectors(joints.head, joints.hips);
    hv.y = 0;
    if (hv.lengthSq() > 1e-6) dots.push(hv.normalize().dot(forward));
  }
  if (dots.length > 0) {
    toeForwardDot = dots.reduce((a, b) => a + b, 0) / dots.length;
  }
  return {up, left, right, forward, toeForwardDot};
}

interface BuiltSkeletonHierarchy {
  skeleton: THREE.Skeleton;
  bones: THREE.Bone[];
  boneMap: Map<string, THREE.Bone>;
  rootBone: THREE.Bone;
  boneSegments: BoneSegment[];
  chains: Record<string, string[]>;
}

/** Dynamically builds a Three.js `Bone` hierarchy from any creature skeleton. */
export function buildDynamicCreatureSkeleton(
  joints: Record<string, THREE.Vector3>,
  jointMeta: Record<string, ParsedJointMeta>,
  frame: CharacterFrame,
  charExtent: number
): BuiltSkeletonHierarchy {
  const names = Object.keys(joints);
  const childrenOf = new Map<string, string[]>(names.map((n) => [n, []]));
  const roots: string[] = [];

  for (const n of names) {
    const p = jointMeta[n]?.parent;
    if (p && joints[p] && p !== n) {
      childrenOf.get(p)!.push(n);
    } else {
      roots.push(n);
    }
  }

  const rootName =
    roots.find((n) => n === 'hips' || n === 'pelvis' || n === 'root') ??
    roots[0] ??
    names[0];

  for (const r of roots) {
    if (r !== rootName) {
      childrenOf.get(rootName)!.push(r);
      if (jointMeta[r]) jointMeta[r].parent = rootName;
    }
  }

  const isTipEndpoint = (n: string): boolean => {
    if ((childrenOf.get(n)?.length ?? 0) > 0) return false;
    const ln = n.toLowerCase();
    return (
      ln.endsWith('_tip') ||
      ln.includes('tip_') ||
      ln === 'head_top' ||
      ln === 'snout' ||
      ln === 'nose' ||
      ln.includes('toe') ||
      ln.includes('claw')
    );
  };

  const order: string[] = [];
  const visited = new Set<string>();
  const queue = [rootName];
  visited.add(rootName);
  while (queue.length > 0) {
    const u = queue.shift()!;
    order.push(u);
    for (const c of childrenOf.get(u) ?? []) {
      if (!visited.has(c)) {
        visited.add(c);
        queue.push(c);
      }
    }
  }
  for (const n of names) {
    if (!visited.has(n)) order.push(n);
  }

  const bones: THREE.Bone[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  const boneSegments: BoneSegment[] = [];
  const chains: Record<string, string[]> = {
    trunk: [],
    neck: [],
    head: [],
    tail: [],
    wing_l: [],
    wing_r: [],
    front_leg_l: [],
    front_leg_r: [],
    back_leg_l: [],
    back_leg_r: [],
  };
  const minLen = Math.max(0.008 * charExtent, 0.002);

  for (const jn of order) {
    if (jn !== rootName && isTipEndpoint(jn)) continue;

    const headPos = joints[jn].clone();
    const role = classifyCreatureBone(jn, jointMeta[jn]?.chain ?? '');
    const allKids = childrenOf.get(jn) ?? [];
    const tipKids = allKids.filter((c) => isTipEndpoint(c));
    const nonTipKids = allKids.filter((c) => !isTipEndpoint(c));

    const segs: Array<[THREE.Vector3, THREE.Vector3]> = [];
    if (tipKids.length > 0) {
      for (const tk of tipKids) {
        if (headPos.distanceTo(joints[tk]) >= minLen) {
          segs.push([headPos.clone(), joints[tk].clone()]);
        }
      }
    }
    if (segs.length === 0) {
      const sameChainKid = nonTipKids.find(
        (c) => classifyCreatureBone(c, jointMeta[c]?.chain ?? '') === role
      );
      const midlineKid = nonTipKids.find((c) => {
        const cr = classifyCreatureBone(c, jointMeta[c]?.chain ?? '');
        return cr === 'trunk' || cr === 'neck' || cr === 'head';
      });
      const chosenKid = sameChainKid ?? midlineKid ?? nonTipKids[0] ?? null;
      if (chosenKid && headPos.distanceTo(joints[chosenKid]) >= minLen) {
        segs.push([headPos.clone(), joints[chosenKid].clone()]);
      } else {
        const pName = jointMeta[jn]?.parent;
        const dir =
          pName && joints[pName]
            ? new THREE.Vector3().subVectors(headPos, joints[pName])
            : frame.forward.clone();
        if (dir.lengthSq() < 1e-8) dir.copy(frame.forward);
        const tailPos = headPos
          .clone()
          .addScaledVector(
            dir.normalize(),
            Math.max(0.06 * charExtent, minLen * 2)
          );
        segs.push([headPos.clone(), tailPos]);
      }
    }

    const bone = new THREE.Bone();
    bone.name = jn;
    const pName = jointMeta[jn]?.parent;
    if (pName && boneMap.has(pName)) {
      const parentBone = boneMap.get(pName)!;
      bone.position.copy(headPos).sub(joints[pName]);
      parentBone.add(bone);
    } else {
      bone.position.copy(headPos);
    }
    bone.quaternion.identity();
    bone.scale.set(1, 1, 1);

    bones.push(bone);
    boneMap.set(jn, bone);
    boneSegments.push({
      name: jn,
      chain: role,
      head: segs[0][0],
      tail: segs[0][1],
      segments: segs,
    });
    if (chains[role]) chains[role].push(jn);
  }

  const rootBone = boneMap.get(rootName) ?? bones[0];
  rootBone.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  return {skeleton, bones, boneMap, rootBone, boneSegments, chains};
}

function fillMissingHumanoidJoints(
  joints: Record<string, THREE.Vector3>,
  meshBox: THREE.Box3
): CharacterFrame {
  const charH = meshBox.max.y - meshBox.min.y;
  const up = new THREE.Vector3(0, 1, 0);

  if (!joints.head_top && joints.head) {
    const topY = Math.max(
      meshBox.max.y - 0.01 * charH,
      joints.head.y + 0.15 * charH
    );
    joints.head_top = new THREE.Vector3(joints.head.x, topY, joints.head.z);
  }
  if (!joints.neck && joints.chest && joints.head) {
    joints.neck = joints.chest.clone().lerp(joints.head, 0.5);
  }
  if (!joints.spine && joints.hips && joints.chest) {
    joints.spine = joints.hips.clone().lerp(joints.chest, 0.5);
  }
  for (const side of ['l', 'r'] as const) {
    if (
      !joints[`shoulder_${side}`] &&
      joints.chest &&
      joints[`upper_arm_${side}`]
    ) {
      joints[`shoulder_${side}`] = joints.chest
        .clone()
        .lerp(joints[`upper_arm_${side}`], 0.55);
    }
  }
  const frame = computeCharacterFrame(joints);
  for (const side of ['l', 'r'] as const) {
    if (joints[`foot_${side}`] && !joints[`toe_${side}`]) {
      joints[`toe_${side}`] = joints[`foot_${side}`]
        .clone()
        .addScaledVector(frame.forward, 0.09 * charH)
        .addScaledVector(up, -0.01 * charH);
    }
  }
  return frame;
}

/** Builds a canonical 19-bone humanoid Three.js `Skeleton` (identity rest quaternions). */
export function buildHumanoidSkeleton(
  joints: Record<string, THREE.Vector3>,
  frame: CharacterFrame,
  charHeight: number
): BuiltSkeletonHierarchy {
  const bones: THREE.Bone[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  const boneSegments: BoneSegment[] = [];
  const minLen = Math.max(0.008 * charHeight, 0.002);

  for (const [bname, hKey, tKey, pName] of CANONICAL_HUMANOID_BONES) {
    if (!joints[hKey]) continue;
    const headPos = joints[hKey].clone();
    let tailPos: THREE.Vector3;
    if (tKey && joints[tKey]) {
      tailPos = joints[tKey].clone();
    } else if (bname.startsWith('hand_')) {
      const side = bname.slice(-1);
      const prev = joints[`lower_arm_${side}`];
      const dir = prev
        ? new THREE.Vector3().subVectors(headPos, prev)
        : frame.up.clone().negate();
      if (dir.lengthSq() < 1e-10) dir.copy(frame.up).negate();
      tailPos = headPos
        .clone()
        .addScaledVector(
          dir.normalize(),
          Math.max(0.06 * charHeight, minLen * 2)
        );
    } else {
      tailPos = headPos.clone().addScaledVector(frame.up, 0.05 * charHeight);
    }
    if (headPos.distanceTo(tailPos) < minLen) {
      const fallbackDir = bname.startsWith('foot_') ? frame.forward : frame.up;
      tailPos = headPos.clone().addScaledVector(fallbackDir, minLen);
    }

    const bone = new THREE.Bone();
    bone.name = bname;
    if (pName && boneMap.has(pName)) {
      const parentBone = boneMap.get(pName)!;
      const parentDef = CANONICAL_HUMANOID_BONES.find((c) => c[0] === pName)!;
      const parentHead = joints[parentDef[1]];
      bone.position.copy(headPos).sub(parentHead);
      parentBone.add(bone);
    } else {
      bone.position.copy(headPos);
    }
    bone.quaternion.identity();
    bone.scale.set(1, 1, 1);

    bones.push(bone);
    boneMap.set(bname, bone);
    boneSegments.push({name: bname, head: headPos, tail: tailPos});
  }

  const rootBone = boneMap.get('hips') ?? bones[0];
  rootBone.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  return {skeleton, bones, boneMap, rootBone, boneSegments, chains: {}};
}

/**
 * Extracts world-space spatially welded topology (CSR surface adjacency graph +
 * connected components) without altering the original UV-split geometry.
 */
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
    origCoords[i * 3 + 0] = tmpV.x;
    origCoords[i * 3 + 1] = tmpV.y;
    origCoords[i * 3 + 2] = tmpV.z;
  }

  const eps = Math.max(charScale * 1e-4, 1e-5);
  const invEps = 1.0 / eps;
  const bucketMap = new Map<string, number>();
  const origToUnique = new Int32Array(nOrig);
  const uniqueAccum: number[] = [];
  const uniqueCounts: number[] = [];

  for (let i = 0; i < nOrig; i++) {
    const x = origCoords[i * 3 + 0];
    const y = origCoords[i * 3 + 1];
    const z = origCoords[i * 3 + 2];
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let uid = bucketMap.get(key);
    if (uid === undefined) {
      uid = uniqueCounts.length;
      bucketMap.set(key, uid);
      uniqueAccum.push(x, y, z);
      uniqueCounts.push(1);
    } else {
      uniqueAccum[uid * 3 + 0] += x;
      uniqueAccum[uid * 3 + 1] += y;
      uniqueAccum[uid * 3 + 2] += z;
      uniqueCounts[uid] += 1;
    }
    origToUnique[i] = uid;
  }

  const nUnique = uniqueCounts.length;
  const uniqueCoords = new Float32Array(nUnique * 3);
  for (let u = 0; u < nUnique; u++) {
    const invC = 1.0 / uniqueCounts[u];
    uniqueCoords[u * 3 + 0] = uniqueAccum[u * 3 + 0] * invC;
    uniqueCoords[u * 3 + 1] = uniqueAccum[u * 3 + 1] * invC;
    uniqueCoords[u * 3 + 2] = uniqueAccum[u * 3 + 2] * invC;
  }

  const adjSets: Array<Set<number>> = Array.from(
    {length: nUnique},
    () => new Set<number>()
  );
  const index = geometry.getIndex();
  const addTri = (a0: number, b0: number, c0: number): void => {
    const a = origToUnique[a0];
    const b = origToUnique[b0];
    const c = origToUnique[c0];
    if (a !== b) {
      adjSets[a].add(b);
      adjSets[b].add(a);
    }
    if (b !== c) {
      adjSets[b].add(c);
      adjSets[c].add(b);
    }
    if (c !== a) {
      adjSets[c].add(a);
      adjSets[a].add(c);
    }
  };
  if (index) {
    const arr = index.array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      addTri(arr[i], arr[i + 1], arr[i + 2]);
    }
  } else {
    for (let i = 0; i + 2 < nOrig; i += 3) {
      addTri(i, i + 1, i + 2);
    }
  }

  const adjOffsets = new Int32Array(nUnique + 1);
  let totalEdges = 0;
  for (let u = 0; u < nUnique; u++) {
    adjOffsets[u] = totalEdges;
    totalEdges += adjSets[u].size;
  }
  adjOffsets[nUnique] = totalEdges;

  const adjNeighbors = new Int32Array(totalEdges);
  const adjEdgeLen = new Float32Array(totalEdges);
  let cursor = 0;
  for (let u = 0; u < nUnique; u++) {
    const ux = uniqueCoords[u * 3 + 0];
    const uy = uniqueCoords[u * 3 + 1];
    const uz = uniqueCoords[u * 3 + 2];
    for (const v of adjSets[u]) {
      adjNeighbors[cursor] = v;
      adjEdgeLen[cursor] = Math.hypot(
        uniqueCoords[v * 3 + 0] - ux,
        uniqueCoords[v * 3 + 1] - uy,
        uniqueCoords[v * 3 + 2] - uz
      );
      cursor++;
    }
  }

  const compId = new Int32Array(nUnique).fill(-1);
  const compSizes: number[] = [];
  const compCentroids: THREE.Vector3[] = [];
  const queue = new Int32Array(nUnique);
  let cid = 0;
  for (let s = 0; s < nUnique; s++) {
    if (compId[s] !== -1) continue;
    let qh = 0;
    let qt = 0;
    queue[qt++] = s;
    compId[s] = cid;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    while (qh < qt) {
      const u = queue[qh++];
      cx += uniqueCoords[u * 3 + 0];
      cy += uniqueCoords[u * 3 + 1];
      cz += uniqueCoords[u * 3 + 2];
      for (let e = adjOffsets[u]; e < adjOffsets[u + 1]; e++) {
        const nb = adjNeighbors[e];
        if (compId[nb] === -1) {
          compId[nb] = cid;
          queue[qt++] = nb;
        }
      }
    }
    compSizes.push(qt);
    compCentroids.push(new THREE.Vector3(cx / qt, cy / qt, cz / qt));
    cid++;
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

  constructor(capacity = 4096) {
    this.nodes = new Int32Array(capacity);
    this.dists = new Float32Array(capacity);
  }

  push(node: number, dist: number): void {
    if (this.size >= this.nodes.length) {
      const nextCap = this.nodes.length * 2;
      const n2 = new Int32Array(nextCap);
      const d2 = new Float32Array(nextCap);
      n2.set(this.nodes);
      d2.set(this.dists);
      this.nodes = n2;
      this.dists = d2;
    }
    let i = this.size++;
    this.nodes[i] = node;
    this.dists[i] = dist;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.dists[p] <= this.dists[i]) break;
      const tn = this.nodes[p];
      this.nodes[p] = this.nodes[i];
      this.nodes[i] = tn;
      const td = this.dists[p];
      this.dists[p] = this.dists[i];
      this.dists[i] = td;
      i = p;
    }
  }

  popNode(): number {
    const top = this.nodes[0];
    this.size--;
    if (this.size > 0) {
      this.nodes[0] = this.nodes[this.size];
      this.dists[0] = this.dists[this.size];
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let s = i;
        if (l < this.size && this.dists[l] < this.dists[s]) s = l;
        if (r < this.size && this.dists[r] < this.dists[s]) s = r;
        if (s === i) break;
        const tn = this.nodes[s];
        this.nodes[s] = this.nodes[i];
        this.nodes[i] = tn;
        const td = this.dists[s];
        this.dists[s] = this.dists[i];
        this.dists[i] = td;
        i = s;
      }
    }
    return top;
  }
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (abLenSq > 1e-12) {
    t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const dx = px - (ax + t * abx);
  const dy = py - (ay + t * aby);
  const dz = pz - (az + t * abz);
  return dx * dx + dy * dy + dz * dz;
}

function smoothstep(e0: number, e1: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - e0) / Math.max(e1 - e0, 1e-6)));
  return t * t * (3 - 2 * t);
}

function runGeodesicAndHarmonicDiffuse(
  topo: WeldedMeshTopology,
  nB: number,
  capDist: Float32Array,
  bestBone: Int32Array,
  scale: number,
  maxGeoMul: number,
  geodesicBlend: number,
  sigma: number,
  kernelExp: number,
  diffusionIters: number,
  diffusionLambda: number
): Float32Array {
  const nU = topo.nUnique;
  const geoDist = new Float32Array(nB * nU);
  const {adjOffsets, adjNeighbors, adjEdgeLen} = topo;
  const heap = new FloatMinHeap(Math.max(nU, 64));
  const maxGeo = scale * maxGeoMul;

  for (let bi = 0; bi < nB; bi++) {
    const rowOff = bi * nU;
    geoDist.fill(maxGeo, rowOff, rowOff + nU);
    heap.size = 0;

    let seedCount = 0;
    for (let u = 0; u < nU; u++) {
      if (bestBone[u] === bi) {
        geoDist[rowOff + u] = 0.0;
        heap.push(u, 0.0);
        seedCount++;
      }
    }
    if (seedCount === 0) {
      let minU = 0;
      let minD = 1e9;
      for (let u = 0; u < nU; u++) {
        if (capDist[rowOff + u] < minD) {
          minD = capDist[rowOff + u];
          minU = u;
        }
      }
      // Only plant a fallback surface seed if this bone actually lies close to
      // this sub-mesh; distant bones on separate sub-meshes stay at `maxGeo`.
      if (minD <= 0.12 * scale) {
        geoDist[rowOff + minU] = 0.0;
        heap.push(minU, 0.0);
      }
    }

    while (heap.size > 0) {
      const topDist = heap.dists[0];
      const u = heap.popNode();
      if (topDist > geoDist[rowOff + u] + 1e-7) continue;
      for (let e = adjOffsets[u]; e < adjOffsets[u + 1]; e++) {
        const nb = adjNeighbors[e];
        const nd = topDist + adjEdgeLen[e];
        if (nd < geoDist[rowOff + nb]) {
          geoDist[rowOff + nb] = nd;
          heap.push(nb, nd);
        }
      }
    }
  }

  const W = new Float32Array(nU * nB);
  for (let u = 0; u < nU; u++) {
    let rowSum = 0;
    const uOff = u * nB;
    for (let bi = 0; bi < nB; bi++) {
      const dE = capDist[bi * nU + u];
      const dG = geoDist[bi * nU + u];
      const dEff =
        dG >= maxGeo * 0.99
          ? dE
          : geodesicBlend * dG + (1.0 - geodesicBlend) * dE;
      const w = Math.exp(-Math.pow(dEff / sigma, kernelExp));
      W[uOff + bi] = w;
      rowSum += w;
    }
    if (rowSum <= 1e-12) {
      W[uOff + bestBone[u]] = 1.0;
    } else {
      const invSum = 1.0 / rowSum;
      for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= invSum;
    }
  }

  const Wnext = new Float32Array(nU * nB);
  for (let iter = 0; iter < diffusionIters; iter++) {
    for (let u = 0; u < nU; u++) {
      const eStart = adjOffsets[u];
      const eEnd = adjOffsets[u + 1];
      const deg = eEnd - eStart;
      const uOff = u * nB;
      if (deg === 0) {
        for (let bi = 0; bi < nB; bi++) Wnext[uOff + bi] = W[uOff + bi];
        continue;
      }
      const invDeg = 1.0 / deg;
      for (let bi = 0; bi < nB; bi++) {
        let nbSum = 0;
        for (let e = eStart; e < eEnd; e++) {
          nbSum += W[adjNeighbors[e] * nB + bi];
        }
        Wnext[uOff + bi] =
          (1.0 - diffusionLambda) * W[uOff + bi] +
          diffusionLambda * (nbSum * invDeg);
      }
    }
    W.set(Wnext);
  }

  for (let u = 0; u < nU; u++) {
    const uOff = u * nB;
    let s = 0;
    for (let bi = 0; bi < nB; bi++) s += W[uOff + bi];
    if (s > 1e-12) {
      const invS = 1.0 / s;
      for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= invS;
    }
  }

  return W;
}

function finalizeTop4Weights(
  W: Float32Array,
  nU: number,
  boneSegments: readonly BoneSegment[],
  bestBone: Int32Array,
  headBi: number | undefined,
  rigidStats: {disconnectedHeadComponents: number; rigidHeadVerts: number}
): {
  uniqueSkinIndices: Uint16Array;
  uniqueSkinWeights: Float32Array;
  denseWeights: Float32Array;
  stats: SkinWeightStats;
} {
  const nB = boneSegments.length;
  const uniqueSkinIndices = new Uint16Array(nU * 4);
  const uniqueSkinWeights = new Float32Array(nU * 4);
  const boneVertCounts = new Int32Array(nB);
  let minSum = 1e9;
  let maxSum = -1e9;

  for (let u = 0; u < nU; u++) {
    const uOff = u * nB;
    const idx4 = [0, 0, 0, 0];
    const w4 = [0, 0, 0, 0];
    for (let bi = 0; bi < nB; bi++) {
      let w = W[uOff + bi];
      if (w < 0.008) continue;
      if (w < 0.02) w = ((w - 0.008) / (0.02 - 0.008)) * 0.02;
      if (w > w4[3]) {
        w4[3] = w;
        idx4[3] = bi;
        for (let k = 3; k > 0 && w4[k] > w4[k - 1]; k--) {
          const tw = w4[k - 1];
          w4[k - 1] = w4[k];
          w4[k] = tw;
          const ti = idx4[k - 1];
          idx4[k - 1] = idx4[k];
          idx4[k] = ti;
        }
      }
    }
    let sum = w4[0] + w4[1] + w4[2] + w4[3];
    if (sum <= 1e-8) {
      idx4[0] = bestBone[u];
      w4[0] = 1.0;
      sum = 1.0;
    } else {
      const inv = 1.0 / sum;
      w4[0] *= inv;
      w4[1] *= inv;
      w4[2] *= inv;
      w4[3] *= inv;
      sum = w4[0] + w4[1] + w4[2] + w4[3];
    }
    if (sum < minSum) minSum = sum;
    if (sum > maxSum) maxSum = sum;

    for (let k = 0; k < 4; k++) {
      uniqueSkinIndices[u * 4 + k] = idx4[k];
      uniqueSkinWeights[u * 4 + k] = w4[k];
      if (w4[k] > 0.05) boneVertCounts[idx4[k]]++;
    }
    if (headBi !== undefined && idx4[0] === headBi && w4[0] > 0.99) {
      rigidStats.rigidHeadVerts++;
    }
  }

  const boneVertCountMap: Record<string, number> = {};
  for (let bi = 0; bi < nB; bi++) {
    boneVertCountMap[boneSegments[bi].name] = boneVertCounts[bi];
  }

  return {
    uniqueSkinIndices,
    uniqueSkinWeights,
    denseWeights: W,
    stats: {
      rigidStats,
      weightSumMin: +minSum.toFixed(6),
      weightSumMax: +maxSum.toFixed(6),
      boneVertCounts: boneVertCountMap,
    },
  };
}

/** Computes geodesic-Laplacian skin weights for canonical humanoid/chibi rigs. */
export function computeHumanoidSkinWeights(
  topo: WeldedMeshTopology,
  boneSegments: readonly BoneSegment[],
  joints: Record<string, THREE.Vector3>,
  frame: CharacterFrame,
  charHeight: number,
  options: AutoSkinOptions = {}
): {
  uniqueSkinIndices: Uint16Array;
  uniqueSkinWeights: Float32Array;
  denseWeights: Float32Array;
  stats: SkinWeightStats;
} {
  const headRigidFrac = options.headRigidFrac ?? 0.3;
  const headRegion = options.headRegion ?? null;
  const geodesicBlend = options.geodesicBlend ?? 0.94;
  const diffusionIters = options.diffusionIters ?? 24;
  const diffusionLambda = options.diffusionLambda ?? 0.45;
  const kernelSigmaFrac = options.kernelSigmaFrac ?? 0.034;
  const kernelExp = options.kernelExp ?? 1.8;

  const nU = topo.nUnique;
  const nB = boneSegments.length;
  const coords = topo.uniqueCoords;
  const {up, left, forward} = frame;

  const boneIdx = new Map(boneSegments.map((b, i) => [b.name, i]));
  const hipsP = joints.hips ?? new THREE.Vector3();
  const spineP =
    joints.spine ?? hipsP.clone().addScaledVector(up, 0.12 * charHeight);
  const chestP =
    joints.chest ?? hipsP.clone().addScaledVector(up, 0.22 * charHeight);
  const neckP =
    joints.neck ?? hipsP.clone().addScaledVector(up, 0.3 * charHeight);
  const headP =
    joints.head ?? hipsP.clone().addScaledVector(up, 0.5 * charHeight);

  const hipsY = hipsP.dot(up);
  const spineY = spineP.dot(up);
  const neckY = neckP.dot(up);
  const headY = headP.dot(up);
  const headNeckDy = Math.max(headY - neckY, 0.04 * charHeight);

  const armShoulderXL = joints.upper_arm_l
    ? Math.max(
        joints.upper_arm_l.clone().sub(hipsP).dot(left),
        0.06 * charHeight
      )
    : 0.12 * charHeight;
  const armShoulderXR = joints.upper_arm_r
    ? Math.max(
        hipsP.clone().sub(joints.upper_arm_r).dot(left),
        0.06 * charHeight
      )
    : 0.12 * charHeight;
  const minArmX = Math.min(armShoulderXL, armShoulderXR);
  const torsoRadius = 0.88 * minArmX;
  const legRadius = 0.42 * minArmX;
  const armRadius = 0.24 * minArmX;
  const headRadius = 0.18 * charHeight;

  const vertY = new Float32Array(nU);
  const vertLeft = new Float32Array(nU);
  const vertBackFromChest = new Float32Array(nU);
  for (let u = 0; u < nU; u++) {
    const x = coords[u * 3 + 0];
    const y = coords[u * 3 + 1];
    const z = coords[u * 3 + 2];
    vertY[u] = x * up.x + y * up.y + z * up.z;
    vertLeft[u] =
      (x - hipsP.x) * left.x + (y - hipsP.y) * left.y + (z - hipsP.z) * left.z;
    vertBackFromChest[u] = -(
      (x - chestP.x) * forward.x +
      (y - chestP.y) * forward.y +
      (z - chestP.z) * forward.z
    );
  }

  const rawEuclidDist = new Float32Array(nB * nU);
  const capDist = new Float32Array(nB * nU);
  const bestBone = new Int32Array(nU);
  const bestDist = new Float32Array(nU).fill(1e9);

  for (let bi = 0; bi < nB; bi++) {
    const seg = boneSegments[bi];
    const bname = seg.name;
    const ax = seg.head.x;
    const ay = seg.head.y;
    const az = seg.head.z;
    const bx = seg.tail.x;
    const by = seg.tail.y;
    const bz = seg.tail.z;
    const rowOff = bi * nU;

    const isTorso = bname === 'hips' || bname === 'spine' || bname === 'chest';
    const isHead = bname === 'head';
    const isNeck = bname === 'neck';
    const isShL = bname === 'shoulder_l';
    const isShR = bname === 'shoulder_r';
    const isArmL =
      bname.endsWith('_l') &&
      (bname.includes('upper_arm') ||
        bname.includes('lower_arm') ||
        bname.includes('hand'));
    const isArmR =
      bname.endsWith('_r') &&
      (bname.includes('upper_arm') ||
        bname.includes('lower_arm') ||
        bname.includes('hand'));
    const isLegL =
      bname.endsWith('_l') && (bname.includes('leg') || bname.includes('foot'));
    const isLegR =
      bname.endsWith('_r') && (bname.includes('leg') || bname.includes('foot'));

    const boneRad = isTorso
      ? torsoRadius
      : isHead
        ? headRadius
        : isNeck
          ? 0.45 * minArmX
          : isShL || isShR
            ? 0.36 * minArmX
            : isLegL || isLegR
              ? legRadius
              : armRadius;

    for (let u = 0; u < nU; u++) {
      const dRaw = Math.sqrt(
        pointToSegmentDistSq(
          coords[u * 3 + 0],
          coords[u * 3 + 1],
          coords[u * 3 + 2],
          ax,
          ay,
          az,
          bx,
          by,
          bz
        )
      );
      rawEuclidDist[rowOff + u] = dRaw;

      let d = Math.max(0, dRaw - boneRad) + 0.12 * dRaw;
      const y = vertY[u];
      const xl = vertLeft[u];
      const backD = vertBackFromChest[u];

      if (isLegL && y < hipsY + 0.02 * charHeight && xl < -0.008 * charHeight) {
        d += 0.6 * charHeight;
      }
      if (isLegR && y < hipsY + 0.02 * charHeight && xl > 0.008 * charHeight) {
        d += 0.6 * charHeight;
      }
      if (
        isArmL &&
        (xl < 0.72 * armShoulderXL ||
          (y < hipsY + 0.02 * charHeight && xl < 1.15 * armShoulderXL))
      ) {
        d += 0.6 * charHeight;
      }
      if (
        isArmR &&
        (-xl < 0.72 * armShoulderXR ||
          (y < hipsY + 0.02 * charHeight && -xl < 1.15 * armShoulderXR))
      ) {
        d += 0.6 * charHeight;
      }
      if (
        (isArmL || isArmR || isShL || isShR) &&
        Math.abs(xl) < 1.02 * minArmX &&
        backD > 0.03 * charHeight
      ) {
        d += 0.6 * charHeight;
      }
      if (
        (isArmL || isArmR || isShL || isShR) &&
        y > neckY + 0.25 * headNeckDy &&
        Math.abs(xl) < 0.28 * charHeight
      ) {
        d += 0.6 * charHeight;
      }
      if ((isShL || isShR) && y < spineY) d += 0.5 * charHeight;
      if ((isLegL || isLegR) && y > 0.55 * hipsY + 0.45 * spineY) {
        d += 0.6 * charHeight;
      }
      if (
        (isArmL || isArmR) &&
        y < spineY + 0.005 * charHeight &&
        Math.abs(xl) < 1.28 * minArmX
      ) {
        d += 0.6 * charHeight;
      }
      if (
        isTorso &&
        y > hipsY + 0.02 * charHeight &&
        Math.abs(xl) > 1.08 * minArmX
      ) {
        d += 0.15 * charHeight;
      }

      capDist[rowOff + u] = d;
      if (d < bestDist[u]) {
        bestDist[u] = d;
        bestBone[u] = bi;
      }
    }
  }

  const W = runGeodesicAndHarmonicDiffuse(
    topo,
    nB,
    capDist,
    bestBone,
    charHeight,
    3.0,
    geodesicBlend,
    kernelSigmaFrac * charHeight,
    kernelExp,
    diffusionIters,
    diffusionLambda
  );

  // Chibi Head / Glasses / Antenna rigid protection.
  const headBi = boneIdx.get('head');
  const rigidStats = {disconnectedHeadComponents: 0, rigidHeadVerts: 0};
  const armBoneIdxs: number[] = [];
  for (let bi = 0; bi < nB; bi++) {
    const nm = boneSegments[bi].name;
    if (
      nm.includes('upper_arm') ||
      nm.includes('lower_arm') ||
      nm.includes('hand')
    ) {
      armBoneIdxs.push(bi);
    }
  }

  if (headBi !== undefined) {
    let mainCid = 0;
    for (let c = 1; c < topo.compSizes.length; c++) {
      if (topo.compSizes[c] > topo.compSizes[mainCid]) mainCid = c;
    }
    const headSeg = boneSegments[headBi];
    for (let cid = 0; cid < topo.compSizes.length; cid++) {
      if (cid === mainCid) continue;
      const cent = topo.compCentroids[cid];
      if (cent.dot(up) > neckY - 0.02 * charHeight) {
        const dHead = Math.sqrt(
          pointToSegmentDistSq(
            cent.x,
            cent.y,
            cent.z,
            headSeg.head.x,
            headSeg.head.y,
            headSeg.head.z,
            headSeg.tail.x,
            headSeg.tail.y,
            headSeg.tail.z
          )
        );
        let dArm = 1e9;
        for (const abi of armBoneIdxs) {
          const as = boneSegments[abi];
          const da = Math.sqrt(
            pointToSegmentDistSq(
              cent.x,
              cent.y,
              cent.z,
              as.head.x,
              as.head.y,
              as.head.z,
              as.tail.x,
              as.tail.y,
              as.tail.z
            )
          );
          if (da < dArm) dArm = da;
        }
        if (dHead <= dArm * 1.15) {
          rigidStats.disconnectedHeadComponents++;
          for (let u = 0; u < nU; u++) {
            if (topo.compId[u] === cid) {
              const uOff = u * nB;
              for (let bi = 0; bi < nB; bi++) W[uOff + bi] = 0;
              W[uOff + headBi] = 1.0;
            }
          }
        }
      }
    }

    const yTransStart = neckY + 0.02 * headNeckDy;
    const yRigidFull =
      headRegion && typeof headRegion.rigid_min_y === 'number'
        ? headRegion.rigid_min_y
        : neckY + headRigidFrac * headNeckDy;
    const transSpan = Math.max(yRigidFull - yTransStart, 1e-4);

    for (let u = 0; u < nU; u++) {
      const y = vertY[u];
      if (y <= yTransStart) continue;
      const dHead = rawEuclidDist[headBi * nU + u];
      let dArm = 1e9;
      for (const abi of armBoneIdxs) {
        const da = rawEuclidDist[abi * nU + u];
        if (da < dArm) dArm = da;
      }
      const radialFromHead = Math.hypot(
        (coords[u * 3 + 0] - headP.x) * (1 - Math.abs(up.x)),
        (coords[u * 3 + 1] - headP.y) * (1 - Math.abs(up.y)),
        (coords[u * 3 + 2] - headP.z) * (1 - Math.abs(up.z))
      );
      if (dHead > dArm * 1.1 && radialFromHead > 0.28 * charHeight) continue;

      let a = (y - yTransStart) / transSpan;
      if (a > 1) a = 1;
      a = a * a * (3 - 2 * a);
      const uOff = u * nB;
      if (a >= 0.999) {
        for (let bi = 0; bi < nB; bi++) W[uOff + bi] = 0;
        W[uOff + headBi] = 1.0;
      } else {
        for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= 1.0 - a;
        W[uOff + headBi] += a;
      }
    }
  }

  // Smoothly suppress residual cross-leg bleed below hips.
  const legLIdxs = ['upper_leg_l', 'lower_leg_l', 'foot_l']
    .map((n) => boneIdx.get(n))
    .filter((x): x is number => x !== undefined);
  const legRIdxs = ['upper_leg_r', 'lower_leg_r', 'foot_r']
    .map((n) => boneIdx.get(n))
    .filter((x): x is number => x !== undefined);
  for (let u = 0; u < nU; u++) {
    if (vertY[u] >= hipsY - 0.015 * charHeight) continue;
    const uOff = u * nB;
    const xl = vertLeft[u];
    const fadeR = 1.0 - smoothstep(0.004 * charHeight, 0.022 * charHeight, xl);
    const fadeL = 1.0 - smoothstep(0.004 * charHeight, 0.022 * charHeight, -xl);
    for (const bi of legRIdxs) W[uOff + bi] *= fadeR;
    for (const bi of legLIdxs) W[uOff + bi] *= fadeL;
    let s = 0;
    for (let bi = 0; bi < nB; bi++) s += W[uOff + bi];
    if (s > 1e-12) {
      const inv = 1.0 / s;
      for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= inv;
    }
  }

  return finalizeTop4Weights(W, nU, boneSegments, bestBone, headBi, rigidStats);
}

/**
 * Computes geodesic-Laplacian skin weights for generalized creatures (winged
 * dragons, quadrupeds, arbitrary multi-chain hierarchies) with wing/torso,
 * front/back leg, and left/right leg anatomical seeding separation.
 */
export function computeCreatureSkinWeights(
  topo: WeldedMeshTopology,
  boneSegments: readonly BoneSegment[],
  chains: Record<string, string[]>,
  joints: Record<string, THREE.Vector3>,
  frame: CharacterFrame,
  meshBox: THREE.Box3,
  options: AutoSkinOptions = {}
): {
  uniqueSkinIndices: Uint16Array;
  uniqueSkinWeights: Float32Array;
  denseWeights: Float32Array;
  stats: SkinWeightStats;
} {
  const geodesicBlend = options.geodesicBlend ?? 0.94;
  const diffusionIters = options.diffusionIters ?? 22;
  const diffusionLambda = options.diffusionLambda ?? 0.45;
  const kernelSigmaFrac = options.kernelSigmaFrac ?? 0.036;
  const kernelExp = options.kernelExp ?? 1.8;
  const protectCreatureSkull = options.protectCreatureSkull ?? true;

  const nU = topo.nUnique;
  const nB = boneSegments.length;
  const coords = topo.uniqueCoords;
  const {up, left, forward} = frame;

  const meshSize = new THREE.Vector3();
  meshBox.getSize(meshSize);
  const charExtent = Math.max(meshSize.x, meshSize.y, meshSize.z, 1e-3);

  const boneIdx = new Map(boneSegments.map((b, i) => [b.name, i]));
  const firstSegOf = (chainNames?: string[]): BoneSegment | null => {
    if (!chainNames || chainNames.length === 0) return null;
    const idx = boneIdx.get(chainNames[0]);
    return idx !== undefined ? boneSegments[idx] : null;
  };

  const trunkSegs = (chains.trunk ?? [])
    .map((n) => boneIdx.get(n))
    .filter((i): i is number => i !== undefined)
    .map((i) => boneSegments[i]);
  const rootP = trunkSegs[0]?.head ?? joints.hips ?? new THREE.Vector3();
  const spineMinY =
    trunkSegs.length > 0
      ? Math.min(...trunkSegs.map((s) => s.head.dot(up)))
      : rootP.dot(up);
  const hipsFwd = rootP.dot(forward);
  const chestSeg = trunkSegs[trunkSegs.length - 1] ?? trunkSegs[0];
  const chestFwd = chestSeg ? chestSeg.head.dot(forward) : hipsFwd;

  const flFirst = firstSegOf(chains.front_leg_l);
  const frFirst = firstSegOf(chains.front_leg_r);
  const blFirst = firstSegOf(chains.back_leg_l);
  const brFirst = firstSegOf(chains.back_leg_r);

  const frontLegFwd =
    flFirst && frFirst
      ? 0.5 * (flFirst.head.dot(forward) + frFirst.head.dot(forward))
      : flFirst
        ? flFirst.head.dot(forward)
        : chestFwd;
  const backLegFwd =
    blFirst && brFirst
      ? 0.5 * (blFirst.head.dot(forward) + brFirst.head.dot(forward))
      : blFirst
        ? blFirst.head.dot(forward)
        : hipsFwd;
  const hasQuadLegs = Boolean((flFirst || frFirst) && (blFirst || brFirst));
  const midLegFwd = 0.5 * (frontLegFwd + backLegFwd);

  const legLatVals = [flFirst, frFirst, blFirst, brFirst]
    .filter((s): s is BoneSegment => s !== null)
    .map((s) => Math.abs(s.head.clone().sub(rootP).dot(left)));
  const trunkHalfWidth =
    legLatVals.length > 0
      ? Math.max(
          0.95 * (legLatVals.reduce((a, b) => a + b, 0) / legLatVals.length),
          0.05 * charExtent
        )
      : 0.09 * charExtent;

  const wingLFirst = firstSegOf(chains.wing_l);
  const wingRFirst = firstSegOf(chains.wing_r);
  const wingRootY =
    wingLFirst && wingRFirst
      ? 0.5 * (wingLFirst.head.dot(up) + wingRFirst.head.dot(up))
      : spineMinY + 0.05 * charExtent;

  const vertY = new Float32Array(nU);
  const vertLeft = new Float32Array(nU);
  const vertFwd = new Float32Array(nU);
  for (let u = 0; u < nU; u++) {
    const x = coords[u * 3 + 0];
    const y = coords[u * 3 + 1];
    const z = coords[u * 3 + 2];
    vertY[u] = x * up.x + y * up.y + z * up.z;
    vertLeft[u] =
      (x - rootP.x) * left.x + (y - rootP.y) * left.y + (z - rootP.z) * left.z;
    vertFwd[u] = x * forward.x + y * forward.y + z * forward.z;
  }

  const capDist = new Float32Array(nB * nU);
  const bestBone = new Int32Array(nU);
  const bestDist = new Float32Array(nU).fill(1e9);

  for (let bi = 0; bi < nB; bi++) {
    const seg = boneSegments[bi];
    const ch = seg.chain ?? 'trunk';
    const segList =
      seg.segments && seg.segments.length > 0
        ? seg.segments
        : ([[seg.head, seg.tail]] as Array<[THREE.Vector3, THREE.Vector3]>);
    const rowOff = bi * nU;

    let boneRad = 0.03 * charExtent;
    if (ch === 'trunk')
      boneRad = Math.min(trunkHalfWidth * 1.15, 0.11 * charExtent);
    else if (ch === 'head') boneRad = 0.06 * charExtent;
    else if (ch === 'neck') boneRad = 0.042 * charExtent;
    else if (ch === 'tail') {
      const tailList = chains.tail ?? [];
      const idxInTail = tailList.indexOf(seg.name);
      const frac = tailList.length > 1 ? idxInTail / (tailList.length - 1) : 0;
      boneRad = (0.045 * (1 - frac) + 0.014 * frac) * charExtent;
    } else if (ch === 'wing_l' || ch === 'wing_r') {
      boneRad = 0.014 * charExtent;
    } else {
      boneRad = 0.032 * charExtent;
    }

    for (let u = 0; u < nU; u++) {
      const px = coords[u * 3 + 0];
      const py = coords[u * 3 + 1];
      const pz = coords[u * 3 + 2];
      let dSqMin = 1e18;
      for (let s = 0; s < segList.length; s++) {
        const a = segList[s][0];
        const b = segList[s][1];
        const d2 = pointToSegmentDistSq(
          px,
          py,
          pz,
          a.x,
          a.y,
          a.z,
          b.x,
          b.y,
          b.z
        );
        if (d2 < dSqMin) dSqMin = d2;
      }
      const dRaw = Math.sqrt(dSqMin);
      let d = Math.max(0, dRaw - boneRad) + 0.14 * dRaw;
      const y = vertY[u];
      const xl = vertLeft[u];
      const fwd = vertFwd[u];

      if (ch === 'wing_l') {
        if (xl < 0.015 * charExtent) d += 0.8 * charExtent;
        if (y < spineMinY - 0.015 * charExtent) d += 0.7 * charExtent;
        if (xl < trunkHalfWidth * 0.85 && y < wingRootY - 0.01 * charExtent) {
          d += 0.6 * charExtent;
        }
      } else if (ch === 'wing_r') {
        if (xl > -0.015 * charExtent) d += 0.8 * charExtent;
        if (y < spineMinY - 0.015 * charExtent) d += 0.7 * charExtent;
        if (-xl < trunkHalfWidth * 0.85 && y < wingRootY - 0.01 * charExtent) {
          d += 0.6 * charExtent;
        }
      } else if (ch === 'front_leg_l') {
        if (xl < -0.008 * charExtent) d += 0.7 * charExtent;
        if (hasQuadLegs && fwd < midLegFwd - 0.015 * charExtent) {
          d += 0.7 * charExtent;
        }
        if (y > spineMinY + 0.025 * charExtent) d += 0.7 * charExtent;
      } else if (ch === 'front_leg_r') {
        if (xl > 0.008 * charExtent) d += 0.7 * charExtent;
        if (hasQuadLegs && fwd < midLegFwd - 0.015 * charExtent) {
          d += 0.7 * charExtent;
        }
        if (y > spineMinY + 0.025 * charExtent) d += 0.7 * charExtent;
      } else if (ch === 'back_leg_l') {
        if (xl < -0.008 * charExtent) d += 0.7 * charExtent;
        if (hasQuadLegs && fwd > midLegFwd + 0.015 * charExtent) {
          d += 0.7 * charExtent;
        }
        if (y > spineMinY + 0.025 * charExtent) d += 0.7 * charExtent;
      } else if (ch === 'back_leg_r') {
        if (xl > 0.008 * charExtent) d += 0.7 * charExtent;
        if (hasQuadLegs && fwd > midLegFwd + 0.015 * charExtent) {
          d += 0.7 * charExtent;
        }
        if (y > spineMinY + 0.025 * charExtent) d += 0.7 * charExtent;
      } else if (ch === 'tail') {
        if (fwd > hipsFwd + 0.015 * charExtent) d += 0.6 * charExtent;
        if (
          y < spineMinY - 0.08 * charExtent &&
          Math.abs(xl) > 0.03 * charExtent
        ) {
          d += 0.5 * charExtent;
        }
      } else if (ch === 'neck' || ch === 'head') {
        if (fwd < chestFwd - 0.02 * charExtent) d += 0.6 * charExtent;
        if (Math.abs(xl) > trunkHalfWidth * 1.6) d += 0.6 * charExtent;
      } else if (ch === 'trunk') {
        if (
          Math.abs(xl) > trunkHalfWidth * 1.45 &&
          y >= spineMinY - 0.01 * charExtent
        ) {
          d += 0.25 * charExtent;
        }
      }

      capDist[rowOff + u] = d;
      if (d < bestDist[u]) {
        bestDist[u] = d;
        bestBone[u] = bi;
      }
    }
  }

  const W = runGeodesicAndHarmonicDiffuse(
    topo,
    nB,
    capDist,
    bestBone,
    charExtent,
    3.5,
    geodesicBlend,
    kernelSigmaFrac * charExtent,
    kernelExp,
    diffusionIters,
    diffusionLambda
  );

  const headName = (chains.head ?? [])[0];
  const headBi = headName !== undefined ? boneIdx.get(headName) : undefined;
  const rigidStats = {disconnectedHeadComponents: 0, rigidHeadVerts: 0};

  if (protectCreatureSkull && headBi !== undefined) {
    const headSeg = boneSegments[headBi];
    const headBaseFwd = headSeg.head.dot(forward);
    const headDir = headSeg.tail.clone().sub(headSeg.head);
    const headLen = Math.max(headDir.length(), 0.04 * charExtent);
    if (headDir.lengthSq() > 1e-10) headDir.normalize();
    else headDir.copy(forward);

    let mainCid = 0;
    for (let c = 1; c < topo.compSizes.length; c++) {
      if (topo.compSizes[c] > topo.compSizes[mainCid]) mainCid = c;
    }
    for (let cid = 0; cid < topo.compSizes.length; cid++) {
      if (cid === mainCid) continue;
      const cent = topo.compCentroids[cid];
      if (
        cent.distanceTo(headSeg.head) < headLen * 2.2 &&
        cent.dot(forward) > headBaseFwd - headLen * 0.6
      ) {
        rigidStats.disconnectedHeadComponents++;
        for (let u = 0; u < nU; u++) {
          if (topo.compId[u] === cid) {
            const uOff = u * nB;
            for (let bi = 0; bi < nB; bi++) W[uOff + bi] = 0;
            W[uOff + headBi] = 1.0;
          }
        }
      }
    }

    for (let u = 0; u < nU; u++) {
      const uOff = u * nB;
      if (W[uOff + headBi] < 0.35) continue;
      const dx = coords[u * 3 + 0] - headSeg.head.x;
      const dy = coords[u * 3 + 1] - headSeg.head.y;
      const dz = coords[u * 3 + 2] - headSeg.head.z;
      const along = dx * headDir.x + dy * headDir.y + dz * headDir.z;
      const a = smoothstep(0.15 * headLen, 0.55 * headLen, along);
      if (a > 0) {
        for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= 1 - a;
        W[uOff + headBi] += a;
      }
    }
  }

  const legLAll = [...(chains.front_leg_l ?? []), ...(chains.back_leg_l ?? [])]
    .map((n) => boneIdx.get(n))
    .filter((x): x is number => x !== undefined);
  const legRAll = [...(chains.front_leg_r ?? []), ...(chains.back_leg_r ?? [])]
    .map((n) => boneIdx.get(n))
    .filter((x): x is number => x !== undefined);
  for (let u = 0; u < nU; u++) {
    if (vertY[u] >= spineMinY - 0.01 * charExtent) continue;
    const uOff = u * nB;
    const xl = vertLeft[u];
    const fadeR = 1.0 - smoothstep(0.004 * charExtent, 0.022 * charExtent, xl);
    const fadeL = 1.0 - smoothstep(0.004 * charExtent, 0.022 * charExtent, -xl);
    for (const bi of legRAll) W[uOff + bi] *= fadeR;
    for (const bi of legLAll) W[uOff + bi] *= fadeL;
    let s = 0;
    for (let bi = 0; bi < nB; bi++) s += W[uOff + bi];
    if (s > 1e-12) {
      const inv = 1.0 / s;
      for (let bi = 0; bi < nB; bi++) W[uOff + bi] *= inv;
    }
  }

  return finalizeTop4Weights(W, nU, boneSegments, bestBone, headBi, rigidStats);
}

/**
 * Clones a material for skeletal skinning, disabling `THREE.ObjectSpaceNormalMap`
 * (which does not rotate with Three.js vertex skinning or export in glTF 2.0)
 * while retaining smooth geometric normals and the baked albedo texture atlas.
 */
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
  const outMat = Array.isArray(material)
    ? material.map(cloneOne)
    : cloneOne(material);
  return {material: outMat, fixedObjectSpaceNormalMap};
}

/**
 * Converts a static `THREE.Mesh` or multi-mesh `THREE.Object3D` and a
 * triangulated 3D skeleton into a UV-seam-preserving `THREE.SkinnedMesh` rig.
 */
export function autoSkinMesh(
  sourceObject: THREE.Object3D,
  skeletonData: RigSkeletonData,
  options: AutoSkinOptions = {}
): RiggedMeshResult {
  const t0 = performance.now();
  const d0 = Date.now();
  sourceObject.updateMatrixWorld(true);

  const sourceMeshes: THREE.Mesh[] = [];
  sourceObject.traverse((child) => {
    const m = child as THREE.Mesh;
    if (m.isMesh && m.geometry) sourceMeshes.push(m);
  });
  if (sourceMeshes.length === 0) {
    throw new Error('autoSkinMesh: no THREE.Mesh found inside sourceObject.');
  }

  const meshBox = new THREE.Box3();
  for (const m of sourceMeshes) meshBox.expandByObject(m);
  const meshSize = new THREE.Vector3();
  meshBox.getSize(meshSize);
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

  let frame: CharacterFrame;
  let built: BuiltSkeletonHierarchy;
  if (topologyMode === 'humanoid') {
    frame = fillMissingHumanoidJoints(joints, meshBox);
    built = buildHumanoidSkeleton(joints, frame, charHeight);
  } else {
    frame = computeCharacterFrame(joints, symmetryPairs);
    built = buildDynamicCreatureSkeleton(joints, jointMeta, frame, charExtent);
  }

  const {skeleton, bones, boneMap, rootBone, boneSegments, chains} = built;

  const rootGroup = new THREE.Group();
  rootGroup.name =
    topologyMode === 'humanoid' ? 'RiggedHumanoidRoot' : 'RiggedCreatureRoot';
  rootGroup.add(rootBone);

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  let totalOrigVerts = 0;
  let totalUniqueVerts = 0;
  let totalComponents = 0;
  let fixedObjNormalMaps = 0;
  const aggregateBoneVertCounts: Record<string, number> = Object.fromEntries(
    boneSegments.map((b) => [b.name, 0])
  );
  const aggregateRigidStats = {
    disconnectedHeadComponents: 0,
    rigidHeadVerts: 0,
  };
  let aggWeightSumMin = 1e9;
  let aggWeightSumMax = -1e9;

  for (let mi = 0; mi < sourceMeshes.length; mi++) {
    const src = sourceMeshes[mi];
    const geo = src.geometry.clone();
    ownedGeometries.push(geo);
    geo.applyMatrix4(src.matrixWorld);
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();

    const topo = buildWeldedTopology(
      geo,
      null,
      topologyMode === 'humanoid' ? charHeight : charExtent
    );
    totalOrigVerts += topo.nOrig;
    totalUniqueVerts += topo.nUnique;
    totalComponents += topo.compSizes.length;

    const skinRes =
      topologyMode === 'humanoid'
        ? computeHumanoidSkinWeights(
            topo,
            boneSegments,
            joints,
            frame,
            charHeight,
            {
              ...options,
              headRegion: options.headRegion ?? headRegion,
            }
          )
        : computeCreatureSkinWeights(
            topo,
            boneSegments,
            chains,
            joints,
            frame,
            meshBox,
            options
          );

    aggregateRigidStats.disconnectedHeadComponents +=
      skinRes.stats.rigidStats.disconnectedHeadComponents;
    aggregateRigidStats.rigidHeadVerts +=
      skinRes.stats.rigidStats.rigidHeadVerts;
    if (skinRes.stats.weightSumMin < aggWeightSumMin) {
      aggWeightSumMin = skinRes.stats.weightSumMin;
    }
    if (skinRes.stats.weightSumMax > aggWeightSumMax) {
      aggWeightSumMax = skinRes.stats.weightSumMax;
    }
    for (const [bname, cnt] of Object.entries(skinRes.stats.boneVertCounts)) {
      aggregateBoneVertCounts[bname] =
        (aggregateBoneVertCounts[bname] ?? 0) + cnt;
    }

    const skinIdxAttr = new Uint16Array(topo.nOrig * 4);
    const skinWAttr = new Float32Array(topo.nOrig * 4);
    for (let i = 0; i < topo.nOrig; i++) {
      const u = topo.origToUnique[i];
      skinIdxAttr[i * 4 + 0] = skinRes.uniqueSkinIndices[u * 4 + 0];
      skinIdxAttr[i * 4 + 1] = skinRes.uniqueSkinIndices[u * 4 + 1];
      skinIdxAttr[i * 4 + 2] = skinRes.uniqueSkinIndices[u * 4 + 2];
      skinIdxAttr[i * 4 + 3] = skinRes.uniqueSkinIndices[u * 4 + 3];
      skinWAttr[i * 4 + 0] = skinRes.uniqueSkinWeights[u * 4 + 0];
      skinWAttr[i * 4 + 1] = skinRes.uniqueSkinWeights[u * 4 + 1];
      skinWAttr[i * 4 + 2] = skinRes.uniqueSkinWeights[u * 4 + 2];
      skinWAttr[i * 4 + 3] = skinRes.uniqueSkinWeights[u * 4 + 3];
    }

    geo.setAttribute(
      'skinIndex',
      new THREE.Uint16BufferAttribute(skinIdxAttr, 4)
    );
    geo.setAttribute(
      'skinWeight',
      new THREE.Float32BufferAttribute(skinWAttr, 4)
    );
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
  for (const side of ['l', 'r'] as const) {
    const uJ = joints[`upper_arm_${side}`];
    const eJ = joints[`lower_arm_${side}`] ?? joints[`hand_${side}`];
    if (uJ && eJ) {
      const v = new THREE.Vector3().subVectors(eJ, uJ);
      const vLat = v.dot(frame.left) * (side === 'l' ? 1 : -1);
      const vDown = v.dot(frame.up.clone().negate());
      restArmAnglesRad[side] = Math.atan2(Math.max(vLat, 0), vDown);
    } else {
      restArmAnglesRad[side] = THREE.MathUtils.degToRad(35);
    }
  }

  let elapsedMs = performance.now() - t0;
  if (elapsedMs < 0.5) {
    const wallMs = Date.now() - d0;
    if (wallMs > elapsedMs) elapsedMs = wallMs;
  }

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const g of ownedGeometries) g.dispose();
    for (const m of ownedMaterials) m.dispose();
    skeleton.dispose();
  };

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
    proportions: {
      charHeight,
      charExtent,
      legLen,
      hipSpacing,
      restArmAnglesRad,
    },
    diagnostics: {
      topologyMode,
      skinningMs: +elapsedMs.toFixed(1),
      algorithm:
        topologyMode === 'humanoid'
          ? 'pure_ts_geodesic_dijkstra_laplacian_heat'
          : 'pure_ts_creature_capsule_geodesic_harmonic',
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
      },
    },
    dispose,
  };
}
