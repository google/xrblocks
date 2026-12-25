/**
 * Generalized creature skeleton schemas, canonical presets (humanoid, winged
 * dragon, quadruped), topology normalization, and camera-aware Gemini prompt
 * builders for online Three.js / XR Blocks 2D-to-3D auto-rigging.
 */

import type {
  JointSide,
  RawSkeletonTopology,
  SkeletonTopology,
  TopologyJointDef,
  ViewOrientationInfo,
} from './RiggingTypes.js';

export const HUMANOID_JOINTS: readonly TopologyJointDef[] = [
  {
    name: 'hips',
    parent: null,
    chain: 'spine',
    side: 'midline',
    group: 'midline',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Pelvis center between the two hip sockets (root of body)',
  },
  {
    name: 'spine',
    parent: 'hips',
    chain: 'spine',
    side: 'midline',
    group: 'midline',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Mid-belly / waist center between hips and chest',
  },
  {
    name: 'chest',
    parent: 'spine',
    chain: 'spine',
    side: 'midline',
    group: 'midline',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Upper torso center at the shoulder line',
  },
  {
    name: 'neck',
    parent: 'chest',
    chain: 'neck',
    side: 'midline',
    group: 'midline',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Junction where bottom of head meets top of torso',
  },
  {
    name: 'head',
    parent: 'neck',
    chain: 'head',
    side: 'midline',
    group: 'midline',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Geometric center of head mass (centered behind eyes/glasses)',
  },
  {
    name: 'head_top',
    parent: 'head',
    chain: 'head',
    side: 'midline',
    group: 'midline',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: 'Top crown center of head dome (excluding thin antennas)',
  },
  {
    name: 'shoulder_l',
    parent: 'chest',
    chain: 'arm_l',
    side: 'l',
    group: 'arm_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT inner clavicle/shoulder root inside upper torso",
  },
  {
    name: 'upper_arm_l',
    parent: 'shoulder_l',
    chain: 'arm_l',
    side: 'l',
    group: 'arm_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT shoulder ball joint where left arm meets torso",
  },
  {
    name: 'lower_arm_l',
    parent: 'upper_arm_l',
    chain: 'arm_l',
    side: 'l',
    group: 'arm_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT elbow joint (midpoint of left arm)",
  },
  {
    name: 'hand_l',
    parent: 'lower_arm_l',
    chain: 'arm_l',
    side: 'l',
    group: 'arm_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT wrist/hand center near tip of left arm",
  },
  {
    name: 'shoulder_r',
    parent: 'chest',
    chain: 'arm_r',
    side: 'r',
    group: 'arm_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT inner clavicle/shoulder root inside upper torso",
  },
  {
    name: 'upper_arm_r',
    parent: 'shoulder_r',
    chain: 'arm_r',
    side: 'r',
    group: 'arm_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT shoulder ball joint where right arm meets torso",
  },
  {
    name: 'lower_arm_r',
    parent: 'upper_arm_r',
    chain: 'arm_r',
    side: 'r',
    group: 'arm_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT elbow joint (midpoint of right arm)",
  },
  {
    name: 'hand_r',
    parent: 'lower_arm_r',
    chain: 'arm_r',
    side: 'r',
    group: 'arm_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT wrist/hand center near tip of right arm",
  },
  {
    name: 'upper_leg_l',
    parent: 'hips',
    chain: 'leg_l',
    side: 'l',
    group: 'leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT hip socket where top of left leg meets pelvis",
  },
  {
    name: 'lower_leg_l',
    parent: 'upper_leg_l',
    chain: 'leg_l',
    side: 'l',
    group: 'leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT knee joint (midpoint of left leg)",
  },
  {
    name: 'foot_l',
    parent: 'lower_leg_l',
    chain: 'leg_l',
    side: 'l',
    group: 'leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT ankle/foot center near bottom of left leg",
  },
  {
    name: 'toe_l',
    parent: 'foot_l',
    chain: 'leg_l',
    side: 'l',
    group: 'leg_l',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: "Character's LEFT front toe tip at bottom front of left foot",
  },
  {
    name: 'upper_leg_r',
    parent: 'hips',
    chain: 'leg_r',
    side: 'r',
    group: 'leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT hip socket where top of right leg meets pelvis",
  },
  {
    name: 'lower_leg_r',
    parent: 'upper_leg_r',
    chain: 'leg_r',
    side: 'r',
    group: 'leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT knee joint (midpoint of right leg)",
  },
  {
    name: 'foot_r',
    parent: 'lower_leg_r',
    chain: 'leg_r',
    side: 'r',
    group: 'leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT ankle/foot center near bottom of right leg",
  },
  {
    name: 'toe_r',
    parent: 'foot_r',
    chain: 'leg_r',
    side: 'r',
    group: 'leg_r',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: "Character's RIGHT front toe tip at bottom front of right foot",
  },
];

export const QUADRUPED_JOINTS: readonly TopologyJointDef[] = [
  {
    name: 'hips',
    parent: null,
    chain: 'spine',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Pelvis center between the two hind-leg hip sockets (root of body)',
  },
  {
    name: 'spine',
    parent: 'hips',
    chain: 'spine',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Mid-back / torso center midway between hips and chest',
  },
  {
    name: 'chest',
    parent: 'spine',
    chain: 'spine',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Front ribcage center between the front shoulders',
  },
  {
    name: 'neck_base',
    parent: 'chest',
    chain: 'neck',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Base of the neck where the neck emerges from the front of the chest',
  },
  {
    name: 'neck_mid',
    parent: 'neck_base',
    chain: 'neck',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Midpoint center along the neck between neck_base and head',
  },
  {
    name: 'head',
    parent: 'neck_mid',
    chain: 'head',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Cranium / skull center behind the eyes',
  },
  {
    name: 'snout',
    parent: 'head',
    chain: 'head',
    side: 'midline',
    group: 'spine',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: 'Front tip of the snout / upper muzzle',
  },
  {
    name: 'tail_1',
    parent: 'hips',
    chain: 'tail',
    side: 'midline',
    group: 'tail',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Tail base where the tail emerges behind the pelvis/hips',
  },
  {
    name: 'tail_2',
    parent: 'tail_1',
    chain: 'tail',
    side: 'midline',
    group: 'tail',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: 'Proximal-mid tail center (~33% along tail length from base to tip)',
  },
  {
    name: 'tail_3',
    parent: 'tail_2',
    chain: 'tail',
    side: 'midline',
    group: 'tail',
    isSurfaceTip: false,
    isThinStructure: true,
    desc: 'Mid-distal tail center (~67% along tail length from base to tip)',
  },
  {
    name: 'tail_tip',
    parent: 'tail_3',
    chain: 'tail',
    side: 'midline',
    group: 'tail',
    isSurfaceTip: true,
    isThinStructure: true,
    desc: 'Distal tip at the very end of the tail',
  },
  {
    name: 'front_upper_leg_l',
    parent: 'chest',
    chain: 'front_leg_l',
    side: 'l',
    group: 'front_leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's FRONT-LEFT leg shoulder socket on the lower-left chest",
  },
  {
    name: 'front_lower_leg_l',
    parent: 'front_upper_leg_l',
    chain: 'front_leg_l',
    side: 'l',
    group: 'front_leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's FRONT-LEFT elbow/knee midpoint",
  },
  {
    name: 'front_foot_l',
    parent: 'front_lower_leg_l',
    chain: 'front_leg_l',
    side: 'l',
    group: 'front_leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's FRONT-LEFT wrist/ankle center above the front-left paw",
  },
  {
    name: 'front_toe_l',
    parent: 'front_foot_l',
    chain: 'front_leg_l',
    side: 'l',
    group: 'front_leg_l',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: "Character's FRONT-LEFT paw front claw/toe tip",
  },
  {
    name: 'front_upper_leg_r',
    parent: 'chest',
    chain: 'front_leg_r',
    side: 'r',
    group: 'front_leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's FRONT-RIGHT leg shoulder socket on the lower-right chest",
  },
  {
    name: 'front_lower_leg_r',
    parent: 'front_upper_leg_r',
    chain: 'front_leg_r',
    side: 'r',
    group: 'front_leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's FRONT-RIGHT elbow/knee midpoint",
  },
  {
    name: 'front_foot_r',
    parent: 'front_lower_leg_r',
    chain: 'front_leg_r',
    side: 'r',
    group: 'front_leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's FRONT-RIGHT wrist/ankle center above the front-right paw",
  },
  {
    name: 'front_toe_r',
    parent: 'front_foot_r',
    chain: 'front_leg_r',
    side: 'r',
    group: 'front_leg_r',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: "Character's FRONT-RIGHT paw front claw/toe tip",
  },
  {
    name: 'back_upper_leg_l',
    parent: 'hips',
    chain: 'back_leg_l',
    side: 'l',
    group: 'back_leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's BACK-LEFT hip socket where left hind leg meets pelvis",
  },
  {
    name: 'back_lower_leg_l',
    parent: 'back_upper_leg_l',
    chain: 'back_leg_l',
    side: 'l',
    group: 'back_leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's BACK-LEFT hind knee/hock midpoint",
  },
  {
    name: 'back_foot_l',
    parent: 'back_lower_leg_l',
    chain: 'back_leg_l',
    side: 'l',
    group: 'back_leg_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's BACK-LEFT hind ankle/paw center",
  },
  {
    name: 'back_toe_l',
    parent: 'back_foot_l',
    chain: 'back_leg_l',
    side: 'l',
    group: 'back_leg_l',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: "Character's BACK-LEFT hind paw front claw/toe tip",
  },
  {
    name: 'back_upper_leg_r',
    parent: 'hips',
    chain: 'back_leg_r',
    side: 'r',
    group: 'back_leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's BACK-RIGHT hip socket where right hind leg meets pelvis",
  },
  {
    name: 'back_lower_leg_r',
    parent: 'back_upper_leg_r',
    chain: 'back_leg_r',
    side: 'r',
    group: 'back_leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's BACK-RIGHT hind knee/hock midpoint",
  },
  {
    name: 'back_foot_r',
    parent: 'back_lower_leg_r',
    chain: 'back_leg_r',
    side: 'r',
    group: 'back_leg_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's BACK-RIGHT hind ankle/paw center",
  },
  {
    name: 'back_toe_r',
    parent: 'back_foot_r',
    chain: 'back_leg_r',
    side: 'r',
    group: 'back_leg_r',
    isSurfaceTip: true,
    isThinStructure: false,
    desc: "Character's BACK-RIGHT hind paw front claw/toe tip",
  },
];

export const DRAGON_JOINTS: readonly TopologyJointDef[] = [
  ...QUADRUPED_JOINTS.slice(0, 11),
  {
    name: 'wing_root_l',
    parent: 'chest',
    chain: 'wing_l',
    side: 'l',
    group: 'wing_l',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's LEFT wing shoulder socket on the upper-left back of the chest",
  },
  {
    name: 'wing_elbow_l',
    parent: 'wing_root_l',
    chain: 'wing_l',
    side: 'l',
    group: 'wing_l',
    isSurfaceTip: false,
    isThinStructure: true,
    desc: "Character's LEFT wing inner elbow joint along the leading wing arm",
  },
  {
    name: 'wing_wrist_l',
    parent: 'wing_elbow_l',
    chain: 'wing_l',
    side: 'l',
    group: 'wing_l',
    isSurfaceTip: false,
    isThinStructure: true,
    desc: "Character's LEFT wing wrist/thumb apex (upper outer knuckle bend on leading edge)",
  },
  {
    name: 'wing_tip_l',
    parent: 'wing_wrist_l',
    chain: 'wing_l',
    side: 'l',
    group: 'wing_l',
    isSurfaceTip: true,
    isThinStructure: true,
    desc: "Character's LEFT outermost wingtip at the farthest end of the left wing",
  },
  {
    name: 'wing_mid_l',
    parent: 'wing_wrist_l',
    chain: 'wing_l',
    side: 'l',
    group: 'wing_l',
    isSurfaceTip: true,
    isThinStructure: true,
    desc: "Character's LEFT wing trailing-edge mid-membrane finger tip (lower/rear edge of left wing)",
  },
  {
    name: 'wing_root_r',
    parent: 'chest',
    chain: 'wing_r',
    side: 'r',
    group: 'wing_r',
    isSurfaceTip: false,
    isThinStructure: false,
    desc: "Character's RIGHT wing shoulder socket on the upper-right back of the chest",
  },
  {
    name: 'wing_elbow_r',
    parent: 'wing_root_r',
    chain: 'wing_r',
    side: 'r',
    group: 'wing_r',
    isSurfaceTip: false,
    isThinStructure: true,
    desc: "Character's RIGHT wing inner elbow joint along the leading wing arm",
  },
  {
    name: 'wing_wrist_r',
    parent: 'wing_elbow_r',
    chain: 'wing_r',
    side: 'r',
    group: 'wing_r',
    isSurfaceTip: false,
    isThinStructure: true,
    desc: "Character's RIGHT wing wrist/thumb apex (upper outer knuckle bend on leading edge)",
  },
  {
    name: 'wing_tip_r',
    parent: 'wing_wrist_r',
    chain: 'wing_r',
    side: 'r',
    group: 'wing_r',
    isSurfaceTip: true,
    isThinStructure: true,
    desc: "Character's RIGHT outermost wingtip at the farthest end of the right wing",
  },
  {
    name: 'wing_mid_r',
    parent: 'wing_wrist_r',
    chain: 'wing_r',
    side: 'r',
    group: 'wing_r',
    isSurfaceTip: true,
    isThinStructure: true,
    desc: "Character's RIGHT wing trailing-edge mid-membrane finger tip (lower/rear edge of right wing)",
  },
  ...QUADRUPED_JOINTS.slice(11),
];

export function swapLRName(name: string): string {
  if (name.endsWith('_l')) return `${name.slice(0, -2)}_r`;
  if (name.endsWith('_r')) return `${name.slice(0, -2)}_l`;
  return name;
}

export function isSkeletonTopology(value: unknown): value is SkeletonTopology {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as SkeletonTopology).jointNames) &&
    typeof (value as SkeletonTopology).jointMap === 'object' &&
    (value as SkeletonTopology).surfaceTipJoints instanceof Set
  );
}

/**
 * Normalizes and validates any dynamic or preset skeleton topology into a
 * canonical structure with root-first topological ordering, symmetry pairs,
 * bone edges, and chain groupings.
 */
export function normalizeTopology(
  raw: RawSkeletonTopology | SkeletonTopology
): SkeletonTopology {
  if (isSkeletonTopology(raw)) return raw;

  const jointsIn = Array.isArray(raw?.joints) ? raw.joints : HUMANOID_JOINTS;
  const byName = new Map<string, TopologyJointDef>();

  for (const j of jointsIn) {
    if (!j || !j.name) continue;
    const name = String(j.name).trim();
    const side: JointSide =
      j.side ??
      (name.endsWith('_l') ? 'l' : name.endsWith('_r') ? 'r' : 'midline');
    const chain = String(
      j.chain || j.group || (side === 'midline' ? 'spine' : `limb_${side}`)
    );
    const isSurfaceTip = Boolean(
      j.isSurfaceTip ??
        j.is_surface_tip ??
        /(?:^|_)(?:tip|toe|snout|head_top|wing_tip|wing_mid|claw)(?:_|$)/.test(
          name
        )
    );
    const isThinStructure = Boolean(
      j.isThinStructure ??
        j.is_thin_structure ??
        /(?:wing_elbow|wing_wrist|wing_tip|wing_mid|wing_finger|tail_3|tail_4|tail_tip)/.test(
          name
        )
    );
    byName.set(name, {
      name,
      parent: j.parent ? String(j.parent).trim() : null,
      chain,
      side,
      group: String(j.group || chain),
      isSurfaceTip,
      isThinStructure,
      desc: String(j.desc || `${name} joint in ${chain}`),
    });
  }

  let rootName: string | null = null;
  for (const j of byName.values()) {
    if (j.parent === j.name || (j.parent && !byName.has(j.parent))) {
      j.parent = null;
    }
    if (j.parent === null && rootName === null) rootName = j.name;
  }
  if (!rootName && byName.size > 0) {
    rootName = [...byName.keys()][0];
    byName.get(rootName)!.parent = null;
  }
  for (const j of byName.values()) {
    if (j.parent === null && j.name !== rootName) {
      j.parent = rootName;
    }
  }

  // Topological sort (root first) with cycle breaking.
  const ordered: TopologyJointDef[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const dfs = (name: string): void => {
    if (visited.has(name)) return;
    if (visiting.has(name)) {
      byName.get(name)!.parent = null;
      return;
    }
    visiting.add(name);
    const j = byName.get(name)!;
    if (j.parent && byName.has(j.parent)) dfs(j.parent);
    visiting.delete(name);
    visited.add(name);
    ordered.push(j);
  };
  for (const name of byName.keys()) dfs(name);

  const pairSet = new Set<string>();
  const symmetryPairs: Array<[string, string]> = [];
  const rawPairs = raw?.symmetry_pairs ?? raw?.symmetryPairs ?? [];
  for (const pair of rawPairs) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [a, b] = pair;
    if (byName.has(a) && byName.has(b) && a !== b) {
      const key = `${a}|${b}`;
      if (!pairSet.has(key)) {
        pairSet.add(key);
        symmetryPairs.push([a, b]);
      }
    }
  }
  for (const j of ordered) {
    if (j.name.endsWith('_l')) {
      const rName = swapLRName(j.name);
      const key = `${j.name}|${rName}`;
      if (byName.has(rName) && !pairSet.has(key)) {
        pairSet.add(key);
        symmetryPairs.push([j.name, rName]);
      }
    }
  }

  const jointNames = ordered.map((j) => j.name);
  const jointMap: Record<string, TopologyJointDef> = Object.fromEntries(
    ordered.map((j) => [j.name, j])
  );
  const parentMap: Record<string, string | null> = Object.fromEntries(
    ordered.map((j) => [j.name, j.parent])
  );
  const midlineJoints = ordered
    .filter((j) => j.side === 'midline')
    .map((j) => j.name);
  const boneEdges: Array<[string, string]> = ordered
    .filter((j): j is TopologyJointDef & {parent: string} => j.parent !== null)
    .map((j) => [j.parent, j.name]);
  const surfaceTipJoints = new Set(
    ordered.filter((j) => j.isSurfaceTip).map((j) => j.name)
  );
  const thinStructureJoints = new Set(
    ordered.filter((j) => j.isThinStructure).map((j) => j.name)
  );

  const chains: Record<string, string[]> = {};
  for (const j of ordered) {
    if (!chains[j.chain]) chains[j.chain] = [];
    chains[j.chain].push(j.name);
  }

  const swapMap: Record<string, string> = {};
  for (const [lName, rName] of symmetryPairs) {
    swapMap[lName] = rName;
    swapMap[rName] = lName;
  }

  return {
    topology_type: String(raw?.topology_type || 'custom'),
    creature_class: String(raw?.creature_class || 'humanoid'),
    description: String(raw?.description || ''),
    posture: raw?.posture,
    dominant_colors: raw?.dominant_colors,
    anatomical_features: raw?.anatomical_features,
    root: rootName ?? 'hips',
    joints: ordered,
    jointNames,
    jointMap,
    parentMap,
    midlineJoints,
    boneEdges,
    symmetryPairs,
    surfaceTipJoints,
    thinStructureJoints,
    chains,
    swapMap,
  };
}

export const HUMANOID_TOPOLOGY: SkeletonTopology = normalizeTopology({
  topology_type: 'humanoid',
  creature_class: 'humanoid',
  description: 'Canonical 22-joint humanoid rig (chibi or standard biped)',
  joints: [...HUMANOID_JOINTS],
});

export const QUADRUPED_TOPOLOGY: SkeletonTopology = normalizeTopology({
  topology_type: 'quadruped',
  creature_class: 'quadruped',
  description:
    'Canonical 27-joint quadruped rig (spine, articulated neck/head/snout, 4-segment tail, 4 legs)',
  joints: [...QUADRUPED_JOINTS],
});

export const DRAGON_TOPOLOGY: SkeletonTopology = normalizeTopology({
  topology_type: 'dragon_quadruped',
  creature_class: 'quadruped_winged',
  description:
    'Canonical 37-joint quadruped winged dragon rig (spine, articulated neck/head/snout, 4-segment tail, 2 multi-segment wings, 4 legs)',
  joints: [...DRAGON_JOINTS],
});

export function swapJointSide(
  name: string,
  topology: SkeletonTopology = HUMANOID_TOPOLOGY
): string {
  return topology.swapMap[name] ?? swapLRName(name);
}

export function buildTopologyDiscoveryPrompt(): string {
  return `You are a senior 3D character rigging technical artist inspecting multi-view renders of a generated 3D character/creature mesh.

Analyze the character's true 3D anatomy across these views (e.g., humanoid biped, quadruped animal, winged dragon, limbless axial swimmer/shark, multi-legged radial spider/arthropod, radial soft-tentacle octopus/cephalopod, avian biped, etc.) and output a clean, production-ready animation skeleton topology as JSON.

RULES FOR THE DISCOVERED TOPOLOGY:
1. Choose a single central root joint with "parent": null appropriate for the creature's body plan (e.g. "hips" for humanoids/quadrupeds, "body_mid" for sharks/fish, "thorax" for spiders/insects, "mantle_base" for octopuses).
2. Name every bilateral left/right joint with "_l" (character's OWN anatomical left) and "_r" (character's OWN anatomical right), and list every bilateral pair in "symmetry_pairs": [["..._l", "..._r"], ...]. For radially symmetric creatures with numbered appendages (e.g. tentacles 1..6), list only true bilateral pairs or leave "symmetry_pairs": [].
3. Give EVERY distinct limb/appendage subtree its own clean semantic "chain" name:
   - Axial core: "spine" / "trunk" (root, spine, chest, thorax, abdomen, body_front, mantle_top), "neck", "head" (head, snout, beak)
   - Tail: "tail" (tail_1, tail_2, tail_3, tail_tip — ONLY if the creature has a tail!)
   - Wings: "wing_l" / "wing_r" (ONLY if the creature has wings!)
   - Fins: "pectoral_fin_l" / "pectoral_fin_r", "dorsal_fin" (for fish/sharks/marine creatures!)
   - Arms: "arm_l" / "arm_r" (for bipedal humanoids)
   - Legs: "leg_l"/"leg_r" (bipeds), "front_leg_l"/"front_leg_r" + "back_leg_l"/"back_leg_r" (quadrupeds), or "front_leg_l/r", "mid_leg_l/r", "back_leg_l/r" (6-legged spiders/hexapods!)
   - Radial tentacles: "tentacle_1", "tentacle_2", ..., "tentacle_6" (each multi-segment tentacle gets its own chain!)
4. Mark surface-tip joints ("head_top", "snout", "beak", "*_toe_*", "*_tip*", "wing_mid_*", "mantle_top") with "is_surface_tip": true.
5. Mark thin-membrane / slender distal joints (wing elbow/wrist/tip/mid, fins, distal tail segments, distal tentacle segments) with "is_thin_structure": true.
6. Aim for 16-38 clean, visually unambiguous joints suitable for 2D multi-view keypoint regression and smooth WebGL skinning.
7. Also report "dominant_colors" (e.g. ["red", "gold"] or ["blue", "white"]) so visual overlay markers can avoid the character's main color.

Return ONLY valid JSON with this exact top-level shape:
{
  "topology_type": "humanoid | dragon_quadruped | quadruped | swimmer | arthropod_hexapod | cephalopod_radial | avian_biped | custom",
  "creature_class": "humanoid | quadruped_winged | quadruped | swimmer | arthropod | cephalopod | avian | other",
  "posture": "short description of standing/swimming/flying pose",
  "dominant_colors": ["color1", "color2"],
  "anatomical_features": {
    "has_wings": false,
    "num_legs": 4,
    "has_tail": true,
    "has_fins": false,
    "num_tentacles": 0
  },
  "symmetry_pairs": [["front_upper_leg_l", "front_upper_leg_r"]],
  "joints": [
    {
      "name": "hips",
      "parent": null,
      "chain": "spine",
      "side": "midline",
      "is_surface_tip": false,
      "is_thin_structure": false,
      "desc": "Central root pivot inside main body core"
    }
  ]
}`;
}

export function buildVisionPromptForView(
  _viewName: string,
  orient: ViewOrientationInfo,
  topology: SkeletonTopology | RawSkeletonTopology = HUMANOID_TOPOLOGY
): string {
  const topo = normalizeTopology(topology);
  const jointLines = topo.joints
    .map((j) => `  - ${j.name} (${j.chain}): ${j.desc}`)
    .join('\n');
  const isHumanoid = topo.topology_type === 'humanoid';

  const anatomyRules = isHumanoid
    ? `HUMANOID / CHIBI ANATOMY PLACEMENT RULES:
1. Place every joint INSIDE the 3D body volume at its true internal skeletal pivot center (like an X-ray rig), NOT on the outer silhouette outline.
2. head MUST sit at the geometric center of the cranium volume (centered behind eyes/glasses) so head + accessories rotate rigidly together.
3. head_top MUST sit on the top crown of the head dome itself — ignore thin antennas sticking up above the head.
4. neck sits at the junction where the bottom of the head meets the top of the torso.
5. chest, spine, and hips MUST be centered inside the main torso core — ignore any backpack on the back in side/3-4 views.
6. Even if chibi arms/legs are short, cleanly space upper_arm -> lower_arm -> hand along the arm centerline, and upper_leg -> lower_leg -> foot -> toe along the leg centerline.`
    : `CREATURE ANATOMY PLACEMENT RULES (${topo.creature_class}):
1. Place every joint INSIDE the 3D body/limb/wing/fin/tentacle/tail volume at its true internal skeletal pivot center (like an X-ray rig), NOT floating in empty space.
2. For WINGS or FINS (wing_*, pectoral_fin_*, dorsal_fin): trace strictly along the physical centerline of that wing/fin on the corresponding side (*_l = character's LEFT, *_r = character's RIGHT).
3. For TAIL (tail_*): space joints evenly along the true centerline of the tail mesh from body root to tail tip.
4. For NECK & HEAD (neck_*, head, snout, beak): follow the centerline into the skull center and out to the tip of the muzzle/beak. Ignore decorative horns/crests when placing head.
5. For LEGS or RADIAL TENTACLES (front_*, mid_*, back_*, leg_*, tentacle_*): keep each limb/tentacle strictly on its own physical appendage without jumping across daylight gaps to adjacent limbs, and strictly preserve character anatomical LEFT (*_l) vs RIGHT (*_r).
6. If a joint is hidden behind a limb, wing, or torso in a given view, still estimate its projected X-ray 2D coordinate, set visibility to "occluded" or "partially_occluded", and lower confidence (0.20-0.55).`;

  return `You are a precision 3D character rigging engineer estimating internal 2D skeleton joint positions on a calibrated multi-view render of a 3D ${isHumanoid ? 'humanoid character' : topo.description || topo.creature_class}.

CAMERA VIEWPOINT FOR THIS IMAGE:
- Orientation: ${orient.viewLabel} (camera azimuth ${orient.azimuthFromFrontDeg} deg around character from front)
- CRITICAL ANATOMICAL LEFT/RIGHT RULE:
  ${orient.lrGuidance}
  Always use the CHARACTER'S OWN anatomical left (*_l) and right (*_r), NEVER confuse image left/right with anatomical left/right!

COORDINATE SYSTEM:
- x: horizontal position normalized 0 (left edge) to 1000 (right edge).
- y: vertical position normalized 0 (top edge) to 1000 (bottom edge).

${anatomyRules}

JOINTS TO REGRESS (return all ${topo.jointNames.length}):
${jointLines}

Return ONLY valid JSON with all ${topo.jointNames.length} keys inside "joints":
{"joints": {"${topo.root}": {"x": 500, "y": 550, "visibility": "visible", "confidence": 0.95}}}`;
}
