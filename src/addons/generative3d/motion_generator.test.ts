import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';
import type {AI} from 'xrblocks';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect: () => {}}), destination: {}};
  });
});

import {
  AutoRigPipeline,
  DEFAULT_MOTION_IDEA_MODEL,
  DEFAULT_MOTION_MODEL,
  autoSkinMesh,
  buildOrthoCamerasFromGenerative3D,
  generateMotion,
  selectMotionRepresentation,
  suggestMotionIdea,
  type CameraViewInput,
  type PredictionsByView,
  type RigSkeletonData,
  type Vec3,
} from './index.js';
import {auditClipGroundContact} from './GroundContact.js';
import {
  auditClipDeformation,
  characterEulerToQuat,
  compileHarmonicClip,
  compileKeyframeClip,
  compileMotionPlan,
  dampAnimationClip,
  sanitizeHarmonicPlan,
  sanitizeKeyframePlan,
} from './MotionCompiler.js';
import {
  extractRigDescriptor,
  getPhysiologicalLimits,
  inferBoneChain,
  normalizeBoneName,
  selectMotionGroundContactMode,
} from './MotionDescriptor.js';
import {
  buildHarmonicPrompt,
  buildKeyframePrompt,
  buildMotionIdeaPrompt,
} from './MotionGenerator.js';
import {projectPointWithMatrix} from './MultiViewCalibration.js';
import {DRAGON_TOPOLOGY, HUMANOID_TOPOLOGY} from './SkeletonSchema.js';

function createSyntheticDragonRig(): {
  root: THREE.Group;
  joints: Record<string, Vec3>;
  skeletonData: RigSkeletonData;
} {
  const mat = new THREE.MeshStandardMaterial({color: 0xcc4433});
  const group = new THREE.Group();
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    name: string,
    segX = 4,
    segY = 4,
    segZ = 4
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d, segX, segY, segZ);
    geo.translate(x, y, z);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    group.add(mesh);
  };

  addBox(0.11, 0.09, 0.19, 0, 0, 0, 'torso', 6, 4, 8);
  addBox(0.06, 0.06, 0.11, 0, 0.045, 0.13, 'neck', 4, 4, 4);
  addBox(0.07, 0.06, 0.09, 0, 0.07, 0.2, 'head', 4, 4, 4);
  addBox(0.045, 0.04, 0.19, 0, 0, -0.17, 'tail', 4, 4, 6);
  // Outstretched slightly elevated wings (+Y rises toward wing tips)
  addBox(0.18, 0.02, 0.12, 0.14, 0.07, 0.01, 'wing_l', 10, 2, 6);
  addBox(0.18, 0.02, 0.12, -0.14, 0.07, 0.01, 'wing_r', 10, 2, 6);
  addBox(0.04, 0.12, 0.04, 0.045, -0.09, 0.065, 'front_leg_l');
  addBox(0.04, 0.12, 0.04, -0.045, -0.09, 0.065, 'front_leg_r');
  addBox(0.04, 0.12, 0.04, 0.045, -0.09, -0.065, 'back_leg_l');
  addBox(0.04, 0.12, 0.04, -0.045, -0.09, -0.065, 'back_leg_r');

  const joints: Record<string, Vec3> = {
    hips: [0, 0.0, -0.065],
    spine: [0, 0.0, 0.0],
    chest: [0, 0.01, 0.065],
    neck_base: [0, 0.035, 0.1],
    neck_mid: [0, 0.05, 0.145],
    head: [0, 0.07, 0.195],
    snout: [0, 0.07, 0.238],
    tail_1: [0, 0.0, -0.1],
    tail_2: [0, 0.0, -0.155],
    tail_3: [0, 0.0, -0.21],
    tail_tip: [0, 0.0, -0.255],
    wing_root_l: [0.06, 0.05, 0.04],
    wing_elbow_l: [0.11, 0.07, 0.03],
    wing_wrist_l: [0.165, 0.085, 0.04],
    wing_tip_l: [0.22, 0.095, 0.03],
    wing_mid_l: [0.16, 0.075, -0.035],
    wing_root_r: [-0.06, 0.05, 0.04],
    wing_elbow_r: [-0.11, 0.07, 0.03],
    wing_wrist_r: [-0.165, 0.085, 0.04],
    wing_tip_r: [-0.22, 0.095, 0.03],
    wing_mid_r: [-0.16, 0.075, -0.035],
    front_upper_leg_l: [0.045, -0.045, 0.065],
    front_lower_leg_l: [0.045, -0.09, 0.065],
    front_foot_l: [0.045, -0.135, 0.065],
    front_toe_l: [0.045, -0.142, 0.08],
    front_upper_leg_r: [-0.045, -0.045, 0.065],
    front_lower_leg_r: [-0.045, -0.09, 0.065],
    front_foot_r: [-0.045, -0.135, 0.065],
    front_toe_r: [-0.045, -0.142, 0.08],
    back_upper_leg_l: [0.045, -0.045, -0.065],
    back_lower_leg_l: [0.045, -0.09, -0.065],
    back_foot_l: [0.045, -0.135, -0.065],
    back_toe_l: [0.045, -0.142, -0.05],
    back_upper_leg_r: [-0.045, -0.045, -0.065],
    back_lower_leg_r: [-0.045, -0.09, -0.065],
    back_foot_r: [-0.045, -0.135, -0.065],
    back_toe_r: [-0.045, -0.142, -0.05],
  };

  const skeletonData: RigSkeletonData = {
    topology_type: 'winged_quadruped',
    coordinate_system: {
      coord_space: 'gltf_y_up',
      up_axis: [0, 1, 0],
      forward_axis: [0, 0, 1],
      left_axis: [1, 0, 0],
    },
    chains: DRAGON_TOPOLOGY.chains,
    symmetry_pairs: DRAGON_TOPOLOGY.symmetryPairs,
    joints: Object.fromEntries(
      DRAGON_TOPOLOGY.joints.map((j) => [
        j.name,
        {
          pos: joints[j.name],
          parent: j.parent,
          chain: j.chain,
          side: j.side,
        },
      ])
    ),
  };

  return {root: group, joints, skeletonData};
}

function createSyntheticHumanoidRig(): {
  root: THREE.Group;
  joints: Record<string, Vec3>;
  skeletonData: RigSkeletonData;
} {
  const mat = new THREE.MeshStandardMaterial({color: 0x44aa88});
  const group = new THREE.Group();
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    name: string
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d, 4, 4, 4);
    geo.translate(x, y, z);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    group.add(mesh);
  };

  addBox(0.11, 0.14, 0.08, 0, -0.02, 0, 'torso');
  addBox(0.14, 0.14, 0.13, 0, 0.13, 0, 'head');
  addBox(0.11, 0.04, 0.04, 0.1, 0.02, 0, 'arm_l');
  addBox(0.11, 0.04, 0.04, -0.1, 0.02, 0, 'arm_r');
  addBox(0.045, 0.13, 0.045, 0.036, -0.145, 0, 'leg_l');
  addBox(0.045, 0.13, 0.045, -0.036, -0.145, 0, 'leg_r');

  const joints: Record<string, Vec3> = {
    hips: [0, -0.075, 0],
    spine: [0, -0.02, 0],
    chest: [0, 0.03, 0],
    neck: [0, 0.055, 0],
    head: [0, 0.13, 0],
    head_top: [0, 0.195, 0],
    shoulder_l: [0.035, 0.03, 0],
    upper_arm_l: [0.06, 0.02, 0],
    lower_arm_l: [0.1, 0.02, 0],
    hand_l: [0.14, 0.02, 0],
    shoulder_r: [-0.035, 0.03, 0],
    upper_arm_r: [-0.06, 0.02, 0],
    lower_arm_r: [-0.1, 0.02, 0],
    hand_r: [-0.14, 0.02, 0],
    upper_leg_l: [0.036, -0.095, 0],
    lower_leg_l: [0.036, -0.145, 0],
    foot_l: [0.036, -0.195, 0],
    toe_l: [0.036, -0.2, 0.018],
    upper_leg_r: [-0.036, -0.095, 0],
    lower_leg_r: [-0.036, -0.145, 0],
    foot_r: [-0.036, -0.195, 0],
    toe_r: [-0.036, -0.2, 0.018],
  };

  const skeletonData: RigSkeletonData = {
    topology_type: 'humanoid',
    coordinate_system: {
      coord_space: 'gltf_y_up',
      up_axis: [0, 1, 0],
      forward_axis: [0, 0, 1],
      left_axis: [1, 0, 0],
    },
    chains: HUMANOID_TOPOLOGY.chains,
    symmetry_pairs: HUMANOID_TOPOLOGY.symmetryPairs,
    joints: Object.fromEntries(
      HUMANOID_TOPOLOGY.joints.map((j) => [
        j.name,
        {
          pos: joints[j.name],
          parent: j.parent,
          chain: j.chain,
          side: j.side,
        },
      ])
    ),
  };

  return {root: group, joints, skeletonData};
}

function buildOrthoViewsAndPredictions(
  meshRoot: THREE.Object3D,
  joints: Record<string, Vec3>
): {views: CameraViewInput[]; predictions: PredictionsByView} {
  const box = new THREE.Box3().setFromObject(meshRoot);
  const cams = buildOrthoCamerasFromGenerative3D({
    meshBox: box,
    tileSize: 512,
  });
  const views: CameraViewInput[] = cams.map((c) => ({
    name: c.name,
    projection_type: 'orthographic',
    width: c.width,
    height: c.height,
    P: c.P,
    viewDir: c.viewDir,
    rightDir: c.rightDir,
    upDir: c.upDir,
    center: c.center,
    scaleU: c.scaleU,
    scaleV: c.scaleV,
    centerU: c.centerU,
    centerV: c.centerV,
    ortho_half_span_m: c.ortho_half_span_m,
    pixelToRay: c.pixelToRay,
    // Minimal 1x1 dummy PNG base64 so reference-view caching works offline.
    imageBase64:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    imageMimeType: 'image/png',
  }));
  const predictions: PredictionsByView = {};
  for (const c of cams) {
    predictions[c.name] = {};
    for (const [jn, pos] of Object.entries(joints)) {
      const [u, v] = projectPointWithMatrix(c.P, pos);
      predictions[c.name][jn] = {
        u,
        v,
        visibility: 'visible',
        confidence: 0.95,
      };
    }
  }
  return {views, predictions};
}

const SAMPLE_ROAR_KEYFRAME_PLAN = {
  clip_name: 'DragonRoar',
  duration_sec: 1.6,
  description: 'Rearing dragon roar with wide wing flare and dramatic recovery',
  keyframes: [
    {
      phase: 0.0,
      label: 'coil',
      root_offset: [0, -0.02, 0],
      bones: {
        hips: [-8, 0, 0],
        neck_base: [-10, 0, 0],
        head: [-6, 0, 0],
        wing_root_l: [0, 0, -14],
        wing_root_r: [0, 0, 14],
        tail_1: [10, -8, 0],
      },
    },
    {
      phase: 0.25,
      label: 'rear_up',
      root_offset: [0, 0.07, -0.02],
      bones: {
        hips: [26, 0, 0],
        neck_base: [14, 4, 0],
        head: [12, 5, 0],
        wing_root_l: [5, -6, 22],
        wing_root_r: [5, 6, -22],
        tail_1: [-14, 12, 0],
      },
    },
    {
      phase: 0.5,
      label: 'roar_peak',
      root_offset: [0, 0.09, 0.01],
      bones: {
        hips: [30, -3, 0],
        neck_base: [16, -6, 0],
        head: [14, -8, 0],
        wing_root_l: [6, -8, 25],
        wing_root_r: [6, 8, -25],
        tail_1: [-16, -12, 0],
      },
    },
    {
      phase: 0.75,
      label: 'settle',
      root_offset: [0, 0.01, 0],
      bones: {
        hips: [6, 0, 0],
        neck_base: [4, 2, 0],
        head: [2, 2, 0],
        wing_root_l: [0, 0, 4],
        wing_root_r: [0, 0, -4],
        tail_1: [-4, 6, 0],
      },
    },
  ],
};

const SAMPLE_FLY_HARMONIC_PLAN = {
  clip_name: 'DragonFly',
  duration_sec: 1.2,
  description: 'Symmetric dragon wingbeat with trailing tail wave',
  root: {
    up: {base: 0.06, amp: 0.05, freq: 1, phase: -0.2},
    forward: {base: 0.0, amp: 0.02, freq: 1, phase: 0.0},
  },
  chains: {
    wing_l: {
      roll: {
        base: 4,
        amp: 24,
        freq: 1,
        phase: 0.25,
        lag_per_bone: 0.14,
        amp_growth: -0.15,
      },
      pitch: {base: 0, amp: 8, freq: 1, phase: 0.0, lag_per_bone: 0.1},
    },
    wing_r: {
      roll: {
        base: -4,
        amp: -24,
        freq: 1,
        phase: 0.25,
        lag_per_bone: 0.14,
        amp_growth: -0.15,
      },
      pitch: {base: 0, amp: 8, freq: 1, phase: 0.0, lag_per_bone: 0.1},
    },
    tail: {
      yaw: {base: 0, amp: 14, freq: 1, phase: 0.0, lag_per_bone: 0.15},
      pitch: {base: -6, amp: 8, freq: 1, phase: 0.2, lag_per_bone: 0.1},
    },
  },
  bones: {
    head: {
      pitch: {base: 8, amp: 5, freq: 1, phase: 0.1},
    },
  },
};

describe('NeonAnimator representation routing & descriptor extraction', () => {
  it('routes cyclic vs staged prompts accurately under auto mode', () => {
    expect(
      selectMotionRepresentation('powerful flying wingbeat soaring', 'auto')
    ).toBe('harmonic');
    expect(
      selectMotionRepresentation(
        'stealthy quadruped prowl stalking low',
        'auto'
      )
    ).toBe('harmonic');
    expect(selectMotionRepresentation('gentle idle breathing', 'auto')).toBe(
      'harmonic'
    );
    expect(selectMotionRepresentation('casual walking loop', 'auto')).toBe(
      'harmonic'
    );

    expect(
      selectMotionRepresentation(
        'dramatic dragon roar rearing up with spread wings',
        'auto'
      )
    ).toBe('keyframes');
    expect(
      selectMotionRepresentation('playful bouncy bow with wagging tail', 'auto')
    ).toBe('keyframes');
    expect(selectMotionRepresentation('breathe fire attack', 'auto')).toBe(
      'keyframes'
    );
    expect(selectMotionRepresentation('friendly waving greeting', 'auto')).toBe(
      'keyframes'
    );
    expect(
      selectMotionRepresentation(
        'enthusiastic jumping celebration dance',
        'auto'
      )
    ).toBe('keyframes');

    // Explicit overrides bypass keyword routing.
    expect(selectMotionRepresentation('flying wingbeat', 'keyframes')).toBe(
      'keyframes'
    );
    expect(selectMotionRepresentation('dramatic dragon roar', 'harmonic')).toBe(
      'harmonic'
    );
  });

  it('normalizes bone names, infers chains, and extracts descriptors for dragon & humanoid rigs', () => {
    expect(normalizeBoneName('Left-Wing Root')).toBe('wing_root_l');
    expect(normalizeBoneName('pelvis')).toBe('hips');
    expect(normalizeBoneName('Thigh.R')).toBe('upper_leg_r');
    expect(inferBoneChain('wing_elbow_l')).toBe('wing_l');
    expect(inferBoneChain('front_upper_leg_r')).toBe('front_leg_r');
    expect(inferBoneChain('tail_mid')).toBe('tail');
    expect(inferBoneChain('upper_arm_l')).toBe('arm_l');

    const dragon = createSyntheticDragonRig();
    const dragonRig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });
    const dragonDesc = extractRigDescriptor(dragonRig);
    expect(dragonDesc.rootBoneName).toBe('hips');
    expect(dragonDesc.postureSummary.hasWings).toBe(true);
    expect(dragonDesc.postureSummary.isQuadruped).toBe(true);
    expect(dragonDesc.postureSummary.hasTail).toBe(true);
    expect(dragonDesc.postureSummary.wingRestElevDeg?.l).toBeGreaterThan(5);
    expect(dragonDesc.postureSummary.wingRestElevDeg?.r).toBeGreaterThan(5);
    expect(dragonDesc.chains.wing_l?.length).toBeGreaterThanOrEqual(3);
    expect(dragonDesc.chains.wing_r?.length).toBeGreaterThanOrEqual(3);

    // Also works directly from standalone RigSkeletonData.
    const fromJson = extractRigDescriptor(dragon.skeletonData);
    expect(fromJson.bones.length).toBeGreaterThanOrEqual(20);
    expect(fromJson.postureSummary.hasWings).toBe(true);

    const humanoid = createSyntheticHumanoidRig();
    const humanoidRig = autoSkinMesh(humanoid.root, humanoid.skeletonData, {
      topologyMode: 'humanoid',
    });
    const humanoidDesc = extractRigDescriptor(humanoidRig);
    expect(humanoidDesc.rootBoneName).toBe('hips');
    expect(humanoidDesc.postureSummary.hasWings).toBe(false);
    expect(humanoidDesc.postureSummary.isQuadruped).toBe(false);
    expect(humanoidDesc.chains.arm_l?.length).toBeGreaterThanOrEqual(2);

    // Verify right-handed character-frame sign conventions.
    const {frame} = dragonDesc;
    const qLeftUp = characterEulerToQuat(0, 0, 30, frame);
    const leftWingVec = frame.left.clone().applyQuaternion(qLeftUp);
    expect(leftWingVec.dot(frame.up)).toBeGreaterThan(0.45);

    const qRightUp = characterEulerToQuat(0, 0, -30, frame);
    const rightWingVec = frame.right.clone().applyQuaternion(qRightUp);
    expect(rightWingVec.dot(frame.up)).toBeGreaterThan(0.45);

    const qPitchUp = characterEulerToQuat(30, 0, 0, frame);
    const fwdTilted = frame.forward.clone().applyQuaternion(qPitchUp);
    expect(fwdTilted.dot(frame.up)).toBeGreaterThan(0.45);
    const legSwung = frame.up.clone().negate().applyQuaternion(qPitchUp);
    expect(legSwung.dot(frame.forward)).toBeGreaterThan(0.45);

    const qTailUp = characterEulerToQuat(-30, 0, 0, frame);
    const tailLifted = frame.forward.clone().negate().applyQuaternion(qTailUp);
    expect(tailLifted.dot(frame.up)).toBeGreaterThan(0.45);

    // Prompt builders include exact rig bones & sign rules.
    const kfPrompt = buildKeyframePrompt(dragonDesc, 'dramatic roar', true);
    expect(kfPrompt).toContain('wing_root_l');
    expect(kfPrompt).toContain('Reference image(s)');
    const hPrompt = buildHarmonicPrompt(dragonDesc, 'powerful flight', false);
    expect(hPrompt).toContain('lag_per_bone');
    expect(hPrompt).not.toContain('Reference image(s)');

    dragonRig.dispose();
    humanoidRig.dispose();
  });
});

describe('NeonAnimator sanitization, clamping & spline/harmonic compilation', () => {
  it('sanitizes Rep 1 keyframe plans, enforces physiological & cumulative budgets, and guarantees exact loop closure', () => {
    const dragon = createSyntheticDragonRig();
    const rig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });
    const desc = extractRigDescriptor(rig);

    const dirtyPlan = {
      clip_name: 'Wild Roar!!',
      duration_sec: 1.5,
      keyframes: [
        {
          phase: 0.0,
          root_offset: [0, 0.0, 0],
          bones: {
            pelvis: [35, 0, 0], // alias -> hips (rigid root tilt preserved!)
            neck_base: [45, 0, 0], // clamped individually + cumulatively with neck_mid & head
            neck_mid: [45, 0, 0],
            head: [45, 0, 0],
            wing_elbow_l: [40, 40, 15], // distal bat-wing pitch/yaw strictly clamped
            fake_laser_horn: [90, 90, 90], // dropped
          },
        },
        {
          phase: 0.5,
          root_offset: [0, 0.9, 0], // root up clamped to <= 0.30
          bones: {
            hips: [10, 0, 0],
            wing_root_l: [0, 0, 120],
            wing_root_r: [0, 0, -120],
          },
        },
        {
          // Mismatched redundant endpoint at phase 1.0 should be measured & removed.
          phase: 1.0,
          root_offset: [0.05, 0.05, 0],
          bones: {
            hips: [5, 0, 0],
            neck_base: [0, 0, 0],
          },
        },
      ],
    };

    const {plan, stats} = sanitizeKeyframePlan(dirtyPlan, desc);
    expect(stats.unknownBonesDropped).toEqual(['fake_laser_horn']);
    expect(stats.clampCount).toBeGreaterThan(0);
    expect(stats.cumulativeChainClamps).toBeGreaterThan(0);
    expect(stats.rawLoopQuatErrorDeg).toBeGreaterThan(10);
    expect(plan.keyframes.length).toBe(2); // redundant phase=1.0 endpoint dropped

    // Verify cumulative neck+head pitch stays <= 38 deg while hips preserves 35 deg rear-up.
    const kf0 = plan.keyframes[0];
    expect(kf0.bones.hips[0]).toBeCloseTo(35, 3);
    const neckHeadSum =
      (kf0.bones.neck_base?.[0] ?? 0) +
      (kf0.bones.neck_mid?.[0] ?? 0) +
      (kf0.bones.head?.[0] ?? 0);
    expect(Math.abs(neckHeadSum)).toBeLessThanOrEqual(38.01);

    // Distal wing elbow membrane limits enforced.
    const elbowLim = getPhysiologicalLimits(
      desc.boneMap.get('wing_elbow_l')!,
      desc.postureSummary
    );
    expect(elbowLim.pitch).toEqual([-6, 6]);
    expect(elbowLim.yaw).toEqual([-8, 8]);
    expect(kf0.bones.wing_elbow_l[0]).toBeLessThanOrEqual(6);
    expect(kf0.bones.wing_elbow_l[1]).toBeLessThanOrEqual(8);

    // Root up clamped to <= 0.30.
    expect(plan.keyframes[1].root_offset[1]).toBeLessThanOrEqual(0.3);

    const compiled = compileMotionPlan(dirtyPlan, rig, {
      representation: 'keyframes',
      fps: 30,
      auditDeformation: true,
    });
    expect(compiled.audit!.finalLoopQuatErrorDeg).toBe(0);
    expect(compiled.audit!.finalLoopPosError).toBe(0);
    expect(compiled.audit!.quatHemisphereFlips).toBe(0);
    expect(compiled.audit!.meshAudited).toBe(true);
    expect(compiled.audit!.maxEdgeStretch).toBeGreaterThan(0.95);

    rig.dispose();
  });

  it('sanitizes and compiles Rep 2 harmonic traveling waves with exact periodicity & per-bone overrides', () => {
    const dragon = createSyntheticDragonRig();
    const rig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });
    const desc = extractRigDescriptor(rig);

    const rawHarmonic = {
      ...SAMPLE_FLY_HARMONIC_PLAN,
      chains: {
        ...SAMPLE_FLY_HARMONIC_PLAN.chains,
        nonexistent_chain: {pitch: {amp: 10, freq: 1}},
        tail: {
          yaw: {
            base: 0,
            amp: 16,
            freq: 1.7, // rounded to integer 2
            phase: 0,
            lag_per_bone: 0.18,
            amp_growth: 0.2,
          },
        },
      },
      bones: {
        head: {pitch: {base: 8, amp: 5, freq: 99, phase: 0}}, // clamped to freq=4
        mystery_bone: {yaw: {amp: 10, freq: 1}},
      },
    };

    const {plan, stats} = sanitizeHarmonicPlan(rawHarmonic, desc);
    expect(stats.unknownChainsDropped).toEqual(['nonexistent_chain']);
    expect(stats.unknownBonesDropped).toEqual(['mystery_bone']);
    expect(plan.chains.tail.yaw?.freq).toBe(2);
    expect(plan.bones.head.pitch?.freq).toBe(4);
    expect(stats.rawLoopQuatErrorDeg).toBe(0);

    const compiled = compileMotionPlan(rawHarmonic, rig, {
      representation: 'harmonic',
      fps: 30,
      auditDeformation: true,
    });
    expect(compiled.audit!.finalLoopQuatErrorDeg).toBe(0);
    expect(compiled.audit!.finalLoopPosError).toBe(0);
    expect(compiled.audit!.quatHemisphereFlips).toBe(0);
    expect(compiled.audit!.meshAudited).toBe(true);

    // Verify traveling-wave lag produces distinct poses between proximal and distal wing bones.
    const rootTrack = compiled.clip.tracks.find(
      (t) => t.name === 'wing_root_l.quaternion'
    );
    const wristTrack = compiled.clip.tracks.find(
      (t) => t.name === 'wing_wrist_l.quaternion'
    );
    expect(rootTrack).toBeDefined();
    expect(wristTrack).toBeDefined();
    let maxDiff = 0;
    for (let i = 0; i < rootTrack!.values.length; i++) {
      maxDiff = Math.max(
        maxDiff,
        Math.abs(rootTrack!.values[i] - wristTrack!.values[i])
      );
    }
    expect(maxDiff).toBeGreaterThan(0.05);

    rig.dispose();
  });

  it('audits LBS deformation without mutating live bone poses and applies autoDampOnStretch when exceeded', () => {
    const dragon = createSyntheticDragonRig();
    const rig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });

    // Put bones into a non-bind pose before auditing to confirm complete restoration.
    rig.bones[0].position.set(0.11, 0.22, 0.33);
    rig.bones[1].quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.42);
    const savedPos = rig.bones.map((b) => b.position.clone());
    const savedQuat = rig.bones.map((b) => b.quaternion.clone());

    const extremePlan = {
      clip_name: 'ExtremeStretch',
      duration_sec: 1.0,
      keyframes: [
        {
          phase: 0.0,
          root_offset: [0, 0, 0],
          bones: {
            wing_root_l: [80, 75, 110],
            wing_elbow_l: [-85, -70, -110],
            neck_base: [85, 70, 50],
            tail_1: [-80, 75, -60],
          },
        },
        {
          phase: 0.5,
          root_offset: [0, 0, 0],
          bones: {
            wing_root_l: [-80, -75, -110],
            wing_elbow_l: [85, 70, 110],
            neck_base: [-85, -70, -50],
            tail_1: [80, -75, 60],
          },
        },
      ],
    };

    const undamped = compileMotionPlan(extremePlan, rig, {
      representation: 'keyframes',
      enableClamp: false,
      autoDampOnStretch: false,
      auditDeformation: true,
    });
    expect(undamped.audit!.meshAudited).toBe(true);
    expect(undamped.dampingApplied).toBe(1.0);

    // Live bones must remain byte-for-byte identical after audit.
    for (let i = 0; i < rig.bones.length; i++) {
      expect(rig.bones[i].position.distanceTo(savedPos[i])).toBeLessThan(1e-7);
      expect(rig.bones[i].quaternion.angleTo(savedQuat[i])).toBeLessThan(1e-7);
    }

    // Trigger auto-damping with a strict threshold below the undamped stretch.
    const strictThreshold = Math.max(
      1.01,
      (undamped.audit.maxEdgeStretch ?? 1.5) - 0.05
    );
    const damped = compileMotionPlan(extremePlan, rig, {
      representation: 'keyframes',
      enableClamp: false,
      autoDampOnStretch: true,
      maxAllowedStretch: strictThreshold,
    });
    expect(damped.dampingApplied).toBeLessThan(1.0);
    expect(damped.audit.maxEdgeStretch!).toBeLessThanOrEqual(
      undamped.audit.maxEdgeStretch!
    );
    expect(damped.audit.finalLoopQuatErrorDeg).toBe(0);
    expect(damped.audit.quatHemisphereFlips).toBe(0);

    // Direct dampAnimationClip preserves track count and exact loop closure.
    const manualDamp = dampAnimationClip(
      undamped.clip,
      undamped.descriptor,
      0.5
    );
    const manualAudit = auditClipDeformation(rig, manualDamp);
    expect(manualAudit.finalLoopQuatErrorDeg).toBe(0);
    expect(manualAudit.quatHemisphereFlips).toBe(0);

    rig.dispose();
  });
});

describe('generateMotion REST security, retries, parsing & cancellation', () => {
  it('sends API key strictly in x-goog-api-key header, filters thought parts, retries 503, and never leaks secrets', async () => {
    const dragon = createSyntheticDragonRig();
    const rig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });

    const SECRET_KEY = 'TEST-SECRET-GEMINI-KEY-9999';
    const seenRequests: Array<{url: string; headers: Record<string, string>}> =
      [];
    let callCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      callCount++;
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRequests.push({url, headers});

      if (callCount === 1) {
        return new Response('Transient overload', {status: 503});
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {thought: true, text: 'internal reasoning scratchpad'},
                  {
                    text: `\`\`\`json\n${JSON.stringify(SAMPLE_ROAR_KEYFRAME_PLAN)}\n\`\`\``,
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 450,
            thoughtsTokenCount: 200,
            totalTokenCount: 1850,
          },
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}}
      );
    };

    const result = await generateMotion(
      rig,
      'dramatic dragon roar rearing up',
      {
        apiKey: SECRET_KEY,
        representation: 'auto',
        auditDeformation: true,
        fetchImpl: mockFetch,
        retryBaseDelayMs: 1,
        referenceImages: [
          {
            label: 'front',
            mimeType: 'image/png',
            base64: 'AAAA',
          },
        ],
      }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected ok result');
    expect(result.representation).toBe('keyframes');
    expect(result.clip.name).toBe('DragonRoar');
    expect(result.metrics.retriesUsed).toBe(1);
    expect(result.metrics.numRefImages).toBe(1);
    expect(result.metrics.outputTokens).toBe(450);
    expect(result.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);

    expect(seenRequests.length).toBe(2);
    for (const req of seenRequests) {
      expect(req.url).not.toContain(SECRET_KEY);
      expect(req.headers['x-goog-api-key']).toBe(SECRET_KEY);
    }

    // Secret must never appear anywhere in serialized output.
    const serialized = JSON.stringify({
      clipName: result.clip.name,
      metrics: result.metrics,
      sanitizedPlan: result.sanitizedPlan,
    });
    expect(serialized).not.toContain(SECRET_KEY);

    // Secret must also be scrubbed from upstream HTTP errors.
    const errorFetch: typeof fetch = async () =>
      new Response(`Rejected key ${SECRET_KEY}`, {status: 400});
    await expect(
      generateMotion(rig, 'dramatic dragon roar', {
        apiKey: SECRET_KEY,
        fetchImpl: errorFetch,
        maxRetries: 0,
      })
    ).rejects.toThrow(/\[REDACTED\]/);

    rig.dispose();
  });

  it('returns structured ok:false on malformed JSON and aborts immediately during retry backoff', async () => {
    const dragon = createSyntheticDragonRig();
    const rig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });

    const badRes = await generateMotion(rig, 'flying wingbeat', {
      callModel: async () => 'not valid json {{{',
    });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error).toContain('JSON parse error');
      expect(badRes.metrics.parseSuccess).toBe(false);
    }

    // Abort during a long retry backoff must cancel immediately without hanging.
    const controller = new AbortController();
    const retryFetch: typeof fetch = async () => {
      setTimeout(() => controller.abort(), 15);
      return new Response('Rate limited', {status: 429});
    };
    const t0 = performance.now();
    await expect(
      generateMotion(rig, 'flying wingbeat', {
        apiKey: 'dummy-key',
        fetchImpl: retryFetch,
        retryBaseDelayMs: 30000,
        maxRetries: 3,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({name: 'AbortError'});
    expect(performance.now() - t0).toBeLessThan(1500);

    rig.dispose();
  });
});

describe('AutoRigPipeline & rigSession.generateMotion async lifecycle', () => {
  it('caches reference views, registers & cross-fades generated motions on dragon and humanoid rigs, and handles dispose/supersede safely', async () => {
    const dragon = createSyntheticDragonRig();
    const {views, predictions} = buildOrthoViewsAndPredictions(
      dragon.root,
      dragon.joints
    );

    const receivedImagesCounts: number[] = [];
    const pipeline = new AutoRigPipeline({
      callMotionModel: async ({images, prompt}) => {
        receivedImagesCounts.push(images.length);
        const plan = prompt.includes('fly')
          ? SAMPLE_FLY_HARMONIC_PLAN
          : SAMPLE_ROAR_KEYFRAME_PLAN;
        return {
          text: JSON.stringify(plan),
          usageMetadata: {candidatesTokenCount: 220},
        };
      },
    });

    const session = await pipeline.rig(null, dragon.root, {
      views,
      predictionsByView: predictions,
      topology: DRAGON_TOPOLOGY,
    });
    expect(session.referenceImages.length).toBe(2);

    const initialClipCount = session.animations.clips.length;
    session.playClip(session.animations.defaultClipName, 0);
    session.update(1 / 60);

    // First prompt: auto-routed to keyframes, receives 2 cached ref views.
    const r1 = await session.generateMotion('dramatic dragon roar rearing up', {
      fadeSeconds: 0.25,
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) throw new Error('Expected r1 ok');
    expect(r1.representation).toBe('keyframes');
    expect(r1.clip.name).toBe('DragonRoar');
    expect(receivedImagesCounts[0]).toBe(2);
    expect(session.animations.clips.length).toBe(initialClipCount + 1);
    expect(session.animations.clipMap.DragonRoar).toBe(r1.clip);

    // Duplicate clip name is uniquely suffixed and includeReferenceImages:false omits views.
    const r2 = await session.generateMotion('another dramatic dragon roar', {
      includeReferenceImages: false,
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) throw new Error('Expected r2 ok');
    expect(r2.clip.name).toBe('DragonRoar_2');
    expect(receivedImagesCounts[1]).toBe(0);
    expect(session.animations.clips.length).toBe(initialClipCount + 2);

    // Advance mixer across cross-fade to confirm valid playback.
    session.update(0.1);
    for (const b of session.rig.bones) {
      expect(Number.isFinite(b.matrixWorld.elements[12])).toBe(true);
    }

    // Superseding: launch slow request A, immediately launch fast request B -> A aborts, only B registers.
    let aSignalAborted = false;
    let resolveSlowA!: (v: string) => void;
    const pA = session.generateMotion('slow dragon roar', {
      callModel: ({signal}) =>
        new Promise<string>((resolve) => {
          signal?.addEventListener('abort', () => {
            aSignalAborted = true;
          });
          resolveSlowA = resolve;
        }),
    });
    const pB = session.generateMotion('powerful flying wingbeat', {
      callModel: async () => JSON.stringify(SAMPLE_FLY_HARMONIC_PLAN),
    });
    // Resolve A late even after abort to prove stale results are never registered.
    resolveSlowA(
      JSON.stringify({...SAMPLE_ROAR_KEYFRAME_PLAN, clip_name: 'StaleClip'})
    );

    await expect(pA).rejects.toMatchObject({name: 'AbortError'});
    const rB = await pB;
    expect(aSignalAborted).toBe(true);
    expect(rB.ok).toBe(true);
    expect(session.animations.clipMap.StaleClip).toBeUndefined();
    expect(session.animations.clipMap.DragonFly).toBeDefined();

    // Dispose during in-flight motion must abort signal & prevent late mutation.
    const clipCountBeforeDispose = session.animations.clips.length;
    let disposeAborted = false;
    let resolveAfterDispose!: (v: string) => void;
    const pDisposed = session.generateMotion('late dragon roar', {
      callModel: ({signal}) =>
        new Promise<string>((resolve) => {
          signal?.addEventListener('abort', () => {
            disposeAborted = true;
          });
          resolveAfterDispose = resolve;
        }),
    });
    session.dispose();
    resolveAfterDispose(
      JSON.stringify({
        ...SAMPLE_ROAR_KEYFRAME_PLAN,
        clip_name: 'AfterDisposeClip',
      })
    );
    await expect(pDisposed).rejects.toMatchObject({name: 'AbortError'});
    expect(disposeAborted).toBe(true);
    expect(session.animations.clips.length).toBe(clipCountBeforeDispose);
    expect(session.animations.clipMap.AfterDisposeClip).toBeUndefined();

    // Verify humanoid rig session also supports prompt-driven Neon motions.
    const humanoid = createSyntheticHumanoidRig();
    const hSetup = buildOrthoViewsAndPredictions(
      humanoid.root,
      humanoid.joints
    );
    const hSession = await pipeline.rig(null, humanoid.root, {
      views: hSetup.views,
      predictionsByView: hSetup.predictions,
      topology: HUMANOID_TOPOLOGY,
    });
    const hRes = await hSession.generateMotion('friendly waving greeting', {
      auditDeformation: true,
      callModel: async () =>
        JSON.stringify({
          clip_name: 'FriendlyWave',
          duration_sec: 1.2,
          keyframes: [
            {
              phase: 0.0,
              root_offset: [0, 0, 0],
              bones: {
                upper_arm_r: [0, 0, 35],
                lower_arm_r: [0, 0, 20],
                head: [0, 10, 8],
              },
            },
            {
              phase: 0.5,
              root_offset: [0, 0.02, 0],
              bones: {
                upper_arm_r: [0, 0, 35],
                lower_arm_r: [0, 0, -20],
                head: [0, -10, -8],
              },
            },
          ],
        }),
    });
    expect(hRes.ok).toBe(true);
    if (!hRes.ok) throw new Error('Expected humanoid wave ok');
    expect(hRes.clip.name).toBe('FriendlyWave');
    expect(hRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    hSession.update(0.1);
    hSession.dispose();
  });

  it('derives immutable bind rest poses and XR-scale-invariant LBS audits while Fly/Walk is actively playing under a transformed parent', async () => {
    const dragon = createSyntheticDragonRig();
    const {views, predictions} = buildOrthoViewsAndPredictions(
      dragon.root,
      dragon.joints
    );

    const pipeline = new AutoRigPipeline({
      callMotionModel: async () => JSON.stringify(SAMPLE_ROAR_KEYFRAME_PLAN),
    });

    const session = await pipeline.rig(null, dragon.root, {
      views,
      predictionsByView: predictions,
      topology: DRAGON_TOPOLOGY,
    });

    // 1. Capture unscaled bind-pose baseline descriptor, clip, and LBS audit.
    const bindDesc = extractRigDescriptor(session.rig);
    const bindMotion = await session.generateMotion(
      'dramatic dragon roar baseline',
      {autoPlay: false}
    );
    expect(bindMotion.ok).toBe(true);
    if (!bindMotion.ok) throw new Error('Expected bindMotion ok');
    const bindAudit = auditClipDeformation(session.rig, bindMotion.clip);
    expect(bindAudit.meshAudited).toBe(true);

    // 2. Mount rig under a scaled (2.2x), rotated, translated XR parent AND
    //    play a Neon-generated Fly clip mid-wingbeat so every bone is far from bind pose.
    const flySetup = await session.generateMotion('powerful flying wingbeat', {
      callModel: async () => JSON.stringify(SAMPLE_FLY_HARMONIC_PLAN),
      fadeSeconds: 0,
    });
    expect(flySetup.ok).toBe(true);

    const xrParent = new THREE.Group();
    xrParent.position.set(1.25, -0.45, -1.8);
    xrParent.rotation.set(0.15, 1.05, -0.2);
    xrParent.scale.setScalar(2.2);
    xrParent.add(session.rig.rootGroup);
    // Intentionally omit xrParent.updateMatrixWorld(true) to test ancestor update.

    session.playClip('DragonFly', 0);
    session.update(0.37); // mid-wingbeat pose

    // Sanity check that Fly actually moved the live bones away from bind pose.
    const rootMoved =
      session.rig.rootBone.position.distanceTo(bindDesc.rootRestPos) > 1e-4 ||
      session.rig.bones.some((b) => {
        const bd = bindDesc.boneMap.get(b.name)!;
        return b.quaternion.angleTo(bd.restQuat) > 0.05;
      });
    expect(rootMoved).toBe(true);

    // 3. Descriptor extracted mid-stride under transformed XR parent must match
    //    immutable bind pose identically.
    const liveDesc = extractRigDescriptor(session.rig);
    expect(liveDesc.rootRestPos.distanceTo(bindDesc.rootRestPos)).toBeLessThan(
      1e-6
    );
    for (const b of bindDesc.bones) {
      const lb = liveDesc.boneMap.get(b.name)!;
      expect(lb.restQuat.angleTo(b.restQuat)).toBeLessThan(1e-6);
      expect(lb.head.distanceTo(b.head)).toBeLessThan(1e-6);
    }

    // 4. Generating a Neon motion mid-stride under transformed XR parent must
    //    produce identical keyframe tracks & identical LBS maxEdgeStretch (no
    //    compounding of live Fly pose and no 2.2x parent-scale inflation!).
    const liveMotion = await session.generateMotion(
      'dramatic dragon roar live',
      {autoPlay: false, auditDeformation: true}
    );
    expect(liveMotion.ok).toBe(true);
    if (!liveMotion.ok) throw new Error('Expected liveMotion ok');
    expect(liveMotion.clip.tracks.length).toBe(bindMotion.clip.tracks.length);
    for (let ti = 0; ti < bindMotion.clip.tracks.length; ti++) {
      const a = bindMotion.clip.tracks[ti].values;
      const b = liveMotion.clip.tracks[ti].values;
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) {
        expect(Math.abs(b[i] - a[i])).toBeLessThan(1e-5);
      }
    }
    expect(liveMotion.metrics.audit?.maxEdgeStretch).toBeCloseTo(
      bindAudit.maxEdgeStretch!,
      3
    );
    expect(liveMotion.metrics.audit?.p99EdgeStretch).toBeCloseTo(
      bindAudit.p99EdgeStretch!,
      3
    );

    // 5. Auditing a partial clip (missing tracks for some bones) while Fly is
    //    posed mid-stride must evaluate missing bones at bind pose (not live Fly
    //    pose) and still restore the live Fly pose afterward.
    const partialClip = new THREE.AnimationClip('PartialHeadNod', 1.0, [
      bindMotion.clip.tracks.find((t) => t.name === 'head.quaternion')!,
    ]);
    const savedFlyQuats = session.rig.bones.map((b) => b.quaternion.clone());
    const partialLiveAudit = auditClipDeformation(session.rig, partialClip);
    for (let i = 0; i < session.rig.bones.length; i++) {
      const q = session.rig.bones[i].quaternion;
      const sq = savedFlyQuats[i];
      expect(q.x).toBe(sq.x);
      expect(q.y).toBe(sq.y);
      expect(q.z).toBe(sq.z);
      expect(q.w).toBe(sq.w);
    }

    // Compare against unparented bind-pose audit of the same partial clip.
    xrParent.remove(session.rig.rootGroup);
    session.resetToBindPose();
    const partialBindAudit = auditClipDeformation(session.rig, partialClip);
    expect(partialLiveAudit.maxEdgeStretch).toBeCloseTo(
      partialBindAudit.maxEdgeStretch!,
      3
    );

    session.dispose();
  });

  it('enforces zero floor penetration across deep crouch Prowl, rear-up Roar, and airborne Fly while preserving Fly lift', async () => {
    expect(
      selectMotionGroundContactMode('powerful flying wingbeat soaring', 'auto')
    ).toBe('clamp');
    expect(
      selectMotionGroundContactMode('playful jumping leap forward', 'auto')
    ).toBe('clamp');
    expect(
      selectMotionGroundContactMode(
        'stealthy quadruped prowl stalking low',
        'auto'
      )
    ).toBe('plant');
    expect(
      selectMotionGroundContactMode(
        'stealthy quadruped prowl with hovering folded wings',
        'auto'
      )
    ).toBe('plant');
    expect(
      selectMotionGroundContactMode('dramatic dragon roar rearing up', 'auto')
    ).toBe('plant');
    expect(selectMotionGroundContactMode('DragonFly', 'auto')).toBe('clamp');
    expect(selectMotionGroundContactMode('DragonRoar', 'auto')).toBe('plant');
    expect(selectMotionGroundContactMode('flying wingbeat', 'plant')).toBe(
      'plant'
    );
    expect(selectMotionGroundContactMode('stealthy prowl', 'none')).toBe(
      'none'
    );

    const dragon = createSyntheticDragonRig();
    const rig = autoSkinMesh(dragon.root, dragon.skeletonData, {
      topologyMode: 'creature',
    });

    // 1. Deep crouch Prowl (root_offset.up = -0.18 dips paws deeply below floor).
    const deepProwlPlan = {
      clip_name: 'DeepProwl',
      duration_sec: 1.4,
      keyframes: [
        {
          phase: 0.0,
          root_offset: [0, -0.18, 0],
          bones: {
            hips: [-14, 0, 0],
            front_upper_leg_l: [22, 0, 0],
            front_lower_leg_l: [-28, 0, 0],
            back_upper_leg_r: [-18, 0, 0],
          },
        },
        {
          phase: 0.5,
          root_offset: [0, -0.15, 0.02],
          bones: {
            hips: [-12, 4, 0],
            front_upper_leg_r: [22, 0, 0],
            front_lower_leg_r: [-28, 0, 0],
            back_upper_leg_l: [-18, 0, 0],
          },
        },
      ],
    };

    const prowlUnclamped = compileMotionPlan(deepProwlPlan, rig, {
      representation: 'keyframes',
      groundContact: 'none',
    });
    const prowlBefore = auditClipGroundContact(rig, prowlUnclamped.clip);
    expect(prowlBefore.maxPenetration).toBeGreaterThan(0.03);

    const prowlRes = await generateMotion(
      rig,
      'stealthy quadruped prowl stalking low',
      {
        representation: 'keyframes',
        auditDeformation: true,
        callModel: async () => JSON.stringify(deepProwlPlan),
      }
    );
    expect(prowlRes.ok).toBe(true);
    if (!prowlRes.ok) throw new Error('Expected prowlRes ok');
    expect(prowlRes.metrics.groundContactMode).toBe('plant');
    expect(prowlRes.metrics.groundPenetrationBeforeMm).toBeGreaterThan(30);
    expect(prowlRes.metrics.groundPenetrationAfterMm).toBeLessThanOrEqual(0.1);
    const prowlAfter = auditClipGroundContact(rig, prowlRes.clip);
    expect(prowlAfter.minHeight).toBeGreaterThanOrEqual(
      prowlAfter.restGroundY - 1e-4
    );
    expect(prowlAfter.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(prowlAfter.maxHoverClearance).toBeLessThanOrEqual(1e-4);
    expect(prowlRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    expect(prowlRes.metrics.audit?.finalLoopPosError).toBe(0);

    // 2. Backward rear-up Roar (hips +35° pushes tail/hind claws downward).
    const roarRes = await generateMotion(
      rig,
      'dramatic dragon roar rearing up with spread wings',
      {
        representation: 'keyframes',
        auditDeformation: true,
        callModel: async () => JSON.stringify(SAMPLE_ROAR_KEYFRAME_PLAN),
      }
    );
    expect(roarRes.ok).toBe(true);
    if (!roarRes.ok) throw new Error('Expected roarRes ok');
    expect(roarRes.metrics.groundContactMode).toBe('plant');
    const roarAfter = auditClipGroundContact(rig, roarRes.clip);
    expect(roarAfter.minHeight).toBeGreaterThanOrEqual(
      roarAfter.restGroundY - 1e-4
    );
    expect(roarAfter.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(roarAfter.maxHoverClearance).toBeLessThanOrEqual(1e-4);
    expect(roarRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    expect(roarRes.metrics.audit?.finalLoopPosError).toBe(0);

    // 3. Airborne Fly: 'clamp' prevents any floor dip while preserving positive hover!
    const flyRes = await generateMotion(
      rig,
      'powerful flying wingbeat soaring forward',
      {
        representation: 'harmonic',
        auditDeformation: true,
        callModel: async () => JSON.stringify(SAMPLE_FLY_HARMONIC_PLAN),
      }
    );
    expect(flyRes.ok).toBe(true);
    if (!flyRes.ok) throw new Error('Expected flyRes ok');
    expect(flyRes.metrics.groundContactMode).toBe('clamp');
    const flyAfter = auditClipGroundContact(rig, flyRes.clip);
    expect(flyAfter.minHeight).toBeGreaterThanOrEqual(
      flyAfter.restGroundY - 1e-4
    );
    expect(flyAfter.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(flyAfter.maxHoverClearance).toBeGreaterThan(0.015);
    expect(flyRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    expect(flyRes.metrics.audit?.finalLoopPosError).toBe(0);

    // 4. Verify front-and-back multi-contact leveling on nose-down Prowl
    //    (both front & back paws grounded <= 3 mm, zero floating back legs!)
    expect(prowlAfter.frontFootMaxClearance).not.toBeNull();
    expect(prowlAfter.backFootMaxClearance).not.toBeNull();
    expect(prowlAfter.frontFootMaxClearance!).toBeLessThanOrEqual(0.003);
    expect(prowlAfter.backFootMaxClearance!).toBeLessThanOrEqual(0.003);
    // And rear-up Roar keeps stance hind paws grounded while preserving rear-up!
    expect(roarAfter.stanceMaxClearance).toBeLessThanOrEqual(1e-4);

    rig.dispose();
  });

  it('compiles Neon animations cleanly on arbitrary non-humanoid topologies (shark swimmer, 6-legged spider, radial octopus)', async () => {
    const mat = new THREE.MeshStandardMaterial({color: 0x3b82f6});
    const addBox = (
      g: THREE.Group,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      name: string
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d, 4, 3, 4);
      geo.translate(x, y, z);
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      g.add(m);
    };

    // 1. Limbless Shark (root = 'body_mid', fins + tail, underwater swim -> 'clamp')
    const sharkGroup = new THREE.Group();
    addBox(sharkGroup, 0.1, 0.09, 0.28, 0, 0, 0, 'body');
    addBox(sharkGroup, 0.03, 0.08, 0.07, 0, 0.08, 0, 'dorsal');
    addBox(sharkGroup, 0.12, 0.02, 0.06, 0.11, -0.02, 0.04, 'pec_l');
    addBox(sharkGroup, 0.12, 0.02, 0.06, -0.11, -0.02, 0.04, 'pec_r');
    const sharkRig = autoSkinMesh(sharkGroup, {
      topology_type: 'swimmer',
      creature_class: 'swimmer',
      joints: {
        body_mid: {pos: [0, 0, 0], parent: null, chain: 'trunk'},
        head: {pos: [0, 0, 0.1], parent: 'body_mid', chain: 'head'},
        snout: {pos: [0, 0, 0.14], parent: 'head', chain: 'head'},
        tail_1: {pos: [0, 0, -0.09], parent: 'body_mid', chain: 'tail'},
        tail_2: {pos: [0, 0, -0.14], parent: 'tail_1', chain: 'tail'},
        dorsal_fin_base: {
          pos: [0, 0.05, 0],
          parent: 'body_mid',
          chain: 'dorsal_fin',
        },
        pectoral_fin_l: {
          pos: [0.08, -0.02, 0.04],
          parent: 'body_mid',
          chain: 'pectoral_fin_l',
        },
        pectoral_fin_r: {
          pos: [-0.08, -0.02, 0.04],
          parent: 'body_mid',
          chain: 'pectoral_fin_r',
        },
      },
    });
    const sharkRes = await generateMotion(
      sharkRig,
      'smooth underwater S-wave shark swim',
      {
        auditDeformation: true,
        callModel: async () =>
          JSON.stringify({
            clip_name: 'SharkSwim',
            duration_sec: 1.2,
            chains: {
              tail: {
                yaw: {base: 0, amp: 20, freq: 1, phase: 0, lag_per_bone: 0.15},
              },
              pectoral_fin_l: {roll: {base: 0, amp: 12, freq: 1, phase: 0.2}},
              pectoral_fin_r: {roll: {base: 0, amp: -12, freq: 1, phase: 0.2}},
            },
          }),
      }
    );
    expect(sharkRes.ok).toBe(true);
    if (!sharkRes.ok) throw new Error('Expected sharkRes ok');
    expect(sharkRes.representation).toBe('harmonic');
    expect(sharkRes.metrics.groundContactMode).toBe('clamp');
    expect(sharkRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    sharkRig.dispose();

    // 2. 6-Legged Radial Spider (root = 'thorax', skitter -> 'plant')
    const spiderGroup = new THREE.Group();
    addBox(spiderGroup, 0.1, 0.06, 0.14, 0, 0.02, 0, 'body');
    const spiderJoints: Record<
      string,
      {pos: Vec3; parent: string | null; chain: string}
    > = {
      thorax: {pos: [0, 0.02, 0], parent: null, chain: 'trunk'},
      head: {pos: [0, 0.02, 0.06], parent: 'thorax', chain: 'head'},
    };
    for (const [pref, zOff, sgn] of [
      ['front_leg', 0.05, 1],
      ['mid_leg', 0, 1],
      ['back_leg', -0.05, 1],
      ['front_leg', 0.05, -1],
      ['mid_leg', 0, -1],
      ['back_leg', -0.05, -1],
    ] as const) {
      const s = sgn > 0 ? 'l' : 'r';
      const ch = `${pref}_${s}`;
      addBox(spiderGroup, 0.12, 0.025, 0.025, sgn * 0.1, -0.02, zOff, ch);
      spiderJoints[`${pref}_root_${s}`] = {
        pos: [sgn * 0.05, 0, zOff],
        parent: 'thorax',
        chain: ch,
      };
      spiderJoints[`${pref}_knee_${s}`] = {
        pos: [sgn * 0.1, -0.02, zOff],
        parent: `${pref}_root_${s}`,
        chain: ch,
      };
    }
    const spiderRig = autoSkinMesh(spiderGroup, {
      topology_type: 'arthropod_hexapod',
      creature_class: 'arthropod',
      joints: spiderJoints,
    });
    const spiderRes = await generateMotion(
      spiderRig,
      'alternating tripod spider skittering walk',
      {
        auditDeformation: true,
        callModel: async () =>
          JSON.stringify({
            clip_name: 'SpiderSkitter',
            duration_sec: 1.0,
            chains: {
              front_leg_l: {pitch: {base: 0, amp: 14, freq: 1, phase: 0}},
              mid_leg_r: {pitch: {base: 0, amp: 14, freq: 1, phase: 0}},
              back_leg_l: {pitch: {base: 0, amp: 14, freq: 1, phase: 0}},
              front_leg_r: {pitch: {base: 0, amp: 14, freq: 1, phase: 0.5}},
              mid_leg_l: {pitch: {base: 0, amp: 14, freq: 1, phase: 0.5}},
              back_leg_r: {pitch: {base: 0, amp: 14, freq: 1, phase: 0.5}},
            },
          }),
      }
    );
    expect(spiderRes.ok).toBe(true);
    if (!spiderRes.ok) throw new Error('Expected spiderRes ok');
    expect(spiderRes.metrics.groundContactMode).toBe('plant');
    const spAudit = auditClipGroundContact(spiderRig, spiderRes.clip);
    expect(spAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(spiderRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    spiderRig.dispose();

    // 3. Radial Octopus (root = 'mantle_base', 6 radial tentacles, undulating swim)
    const octoGroup = new THREE.Group();
    addBox(octoGroup, 0.1, 0.11, 0.1, 0, 0.06, 0, 'mantle');
    const octoJoints: Record<
      string,
      {pos: Vec3; parent: string | null; chain: string}
    > = {
      mantle_base: {pos: [0, 0.01, 0], parent: null, chain: 'trunk'},
      mantle_top: {pos: [0, 0.11, 0], parent: 'mantle_base', chain: 'trunk'},
    };
    const octoChains: Record<
      string,
      {
        pitch: {
          base: number;
          amp: number;
          freq: number;
          phase: number;
          lag_per_bone: number;
        };
      }
    > = {};
    for (let t = 1; t <= 6; t++) {
      const ang = ((t - 1) / 6) * Math.PI * 2;
      const cx = Math.cos(ang);
      const cz = Math.sin(ang);
      const ch = `tentacle_${t}`;
      addBox(octoGroup, 0.03, 0.03, 0.03, cx * 0.1, -0.01, cz * 0.1, ch);
      octoJoints[`tentacle_${t}_base`] = {
        pos: [cx * 0.05, 0, cz * 0.05],
        parent: 'mantle_base',
        chain: ch,
      };
      octoJoints[`tentacle_${t}_mid`] = {
        pos: [cx * 0.1, -0.01, cz * 0.1],
        parent: `tentacle_${t}_base`,
        chain: ch,
      };
      octoChains[ch] = {
        pitch: {base: 0, amp: 20, freq: 1, phase: t / 6, lag_per_bone: 0.15},
      };
    }
    const octoRig = autoSkinMesh(octoGroup, {
      topology_type: 'cephalopod_radial',
      creature_class: 'cephalopod',
      symmetry_pairs: [],
      joints: octoJoints,
    });
    const octoRes = await generateMotion(
      octoRig,
      'undulating radial tentacle swimming pulse',
      {
        auditDeformation: true,
        callModel: async () =>
          JSON.stringify({
            clip_name: 'OctopusSwim',
            duration_sec: 1.4,
            chains: octoChains,
          }),
      }
    );
    expect(octoRes.ok).toBe(true);
    if (!octoRes.ok) throw new Error('Expected octoRes ok');
    expect(octoRes.representation).toBe('harmonic');
    expect(octoRes.metrics.groundContactMode).toBe('clamp');
    expect(octoRes.metrics.audit?.finalLoopQuatErrorDeg).toBe(0);
    octoRig.dispose();
    mat.dispose();
  });

  it('suggests creature-aware motion ideas via gemini-helium (minimal thinking), sanitizes output, redacts keys, supports AbortSignal, and falls back gracefully', async () => {
    const {root, skeletonData} = createSyntheticDragonRig();
    const rig = autoSkinMesh(root, skeletonData, {topologyMode: 'creature'});

    expect(DEFAULT_MOTION_IDEA_MODEL).toBe('gemini-helium');

    // 1. Verify REST request targets gemini-4-helium with thinkingLevel: 'MINIMAL',
    //    header-only x-goog-api-key auth (never in URL), previousIdeas inclusion,
    //    thought-part filtering, and quote/bullet/newline sanitization.
    const secretKey = 'TEST-HELIUM-SECRET-KEY-9999';
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    const mockFetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {text: 'internal reasoning...', thought: true},
                    {
                      text: '- "Alligator chomping snapping jaws rhythmically while wagging its scaly tail."\nExtra explanation ignored',
                    },
                  ],
                },
              },
            ],
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}}
        );
      }
    );

    const ideaRes = await suggestMotionIdea(rig, {
      apiKey: secretKey,
      objectPrompt: 'Create an alligator',
      previousIdeas: ['stealthy quadruped prowl'],
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(ideaRes.ok).toBe(true);
    expect(ideaRes.fallback).toBe(false);
    expect(ideaRes.model).toBe('gemini-helium');
    expect(ideaRes.prompt).toBe(
      'Alligator chomping snapping jaws rhythmically while wagging its scaly tail'
    );
    expect(capturedUrl).toContain('/gemini-helium:generateContent');
    expect(capturedUrl).not.toContain(secretKey);
    expect(capturedHeaders['x-goog-api-key']).toBe(secretKey);

    const genCfg = capturedBody.generationConfig as {
      temperature: number;
      maxOutputTokens: number;
      thinkingConfig: {thinkingLevel: string};
    };
    expect(genCfg.temperature).toBe(0.9);
    expect(genCfg.maxOutputTokens).toBe(64);
    expect(genCfg.thinkingConfig).toEqual({thinkingLevel: 'minimal'});

    const promptSent = (
      (capturedBody.contents as Array<{parts: Array<{text: string}>}>)[0]
        .parts[0].text ?? ''
    ).toString();
    expect(promptSent).toContain('Create an alligator');
    expect(promptSent).toContain('stealthy quadruped prowl');
    expect(
      buildMotionIdeaPrompt(extractRigDescriptor(rig), {
        objectPrompt: 'Create an alligator',
      })
    ).toContain('Articulated bone chains');

    // 2. HTTP error redacts secretKey and falls back gracefully without throwing.
    const errFetch = vi.fn(
      async () =>
        new Response(`Quota error for key=${secretKey}`, {status: 500})
    );
    const errRes = await suggestMotionIdea(rig, {
      apiKey: secretKey,
      previousIdeas: ['dramatic dragon roar rearing up with spread wings'],
      fetchImpl: errFetch as unknown as typeof fetch,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.fallback).toBe(true);
    expect(errRes.prompt.length).toBeGreaterThan(5);
    expect(errRes.prompt).not.toBe(
      'dramatic dragon roar rearing up with spread wings'
    );
    expect(errRes.error).toBeDefined();
    expect(errRes.error).not.toContain(secretKey);

    // 3. Offline (no key/ai/callModel) falls back gracefully to a topology preset.
    const offlineRes = await suggestMotionIdea(rig);
    expect(offlineRes.ok).toBe(true);
    expect(offlineRes.fallback).toBe(true);
    expect(offlineRes.prompt.length).toBeGreaterThan(5);

    // 4. AbortSignal cancels immediately with AbortError.
    const ac = new AbortController();
    ac.abort();
    await expect(
      suggestMotionIdea(rig, {apiKey: secretKey, signal: ac.signal})
    ).rejects.toMatchObject({name: 'AbortError'});

    // 5. AutoRigPipeline.suggestMotionIdea wires DI callIdeaModel cleanly.
    const pipeline = new AutoRigPipeline({
      callIdeaModel: async ({model, thinkingLevel}) =>
        `Playful ${model} ${thinkingLevel} tail whip`,
    });
    const diRes = await pipeline.suggestMotionIdea(null, rig, {
      objectPrompt: 'ceramic dragon',
    });
    expect(diRes.ok).toBe(true);
    expect(diRes.fallback).toBe(false);
    expect(diRes.prompt).toBe('Playful gemini-helium minimal tail whip');

    rig.dispose();
  });

  it('applies character-frame deltas accurately on external rigs with non-identity restQuat (keyframes & harmonic)', () => {
    const parentBone = new THREE.Bone();
    parentBone.name = 'hips';
    parentBone.position.set(0, 0, 0);
    // Parent rotated 90 deg around Y (character up).
    parentBone.quaternion.setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2
    );

    const childBone = new THREE.Bone();
    childBone.name = 'upper_arm_l';
    childBone.position.set(0.1, 0.05, 0);
    // Child additionally rolled 90 deg around Z.
    childBone.quaternion.setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      Math.PI / 2
    );
    parentBone.add(childBone);

    const rootGroup = new THREE.Group();
    rootGroup.add(parentBone);
    rootGroup.updateMatrixWorld(true);

    const skeleton = new THREE.Skeleton([parentBone, childBone]);
    skeleton.calculateInverses();

    const frame = {
      up: new THREE.Vector3(0, 1, 0),
      left: new THREE.Vector3(1, 0, 0),
      right: new THREE.Vector3(-1, 0, 0),
      forward: new THREE.Vector3(0, 0, 1),
      toeForwardDot: null,
    };
    const fakeRig = {
      topologyMode: 'humanoid' as const,
      chains: {trunk: ['hips'], arm_l: ['upper_arm_l']},
      rootGroup,
      skinnedMesh: null as unknown as THREE.SkinnedMesh,
      skinnedMeshes: [],
      skeleton,
      bones: [parentBone, childBone],
      boneMap: new Map([
        ['hips', parentBone],
        ['upper_arm_l', childBone],
      ]),
      rootBone: parentBone,
      boneSegments: [
        {
          name: 'hips',
          chain: 'trunk',
          head: new THREE.Vector3(0, 0, 0),
          tail: new THREE.Vector3(0, 0.1, 0),
        },
        {
          name: 'upper_arm_l',
          chain: 'arm_l',
          head: new THREE.Vector3(0, 0.05, -0.1),
          tail: new THREE.Vector3(0.1, 0.05, -0.1),
        },
      ],
      joints: {},
      frame,
      meshBox: new THREE.Box3(
        new THREE.Vector3(-0.2, -0.2, -0.2),
        new THREE.Vector3(0.2, 0.2, 0.2)
      ),
      proportions: {
        charHeight: 0.4,
        charExtent: 0.4,
        legLen: 0.2,
        hipSpacing: 0.1,
        restArmAnglesRad: {},
      },
      diagnostics: {} as never,
      dispose: () => {},
    };

    const descriptor = extractRigDescriptor(fakeRig);
    const childDesc = descriptor.boneMap.get('upper_arm_l')!;
    const expectedWorldRest = parentBone.quaternion
      .clone()
      .multiply(childBone.quaternion)
      .normalize();
    expect(childDesc.restWorldQuat.angleTo(expectedWorldRest)).toBeLessThan(
      1e-5
    );

    const expectedWorldDelta = characterEulerToQuat(30, 0, 0, frame);

    // 1. Keyframe compiler test with non-identity restQuat.
    const {plan: kfPlan} = sanitizeKeyframePlan(
      {
        clip_name: 'NonIdentityKf',
        duration_sec: 1.0,
        keyframes: [
          {
            phase: 0.0,
            root_offset: [0, 0, 0],
            bones: {upper_arm_l: [30, 0, 0]},
          },
          {
            phase: 0.5,
            root_offset: [0, 0, 0],
            bones: {upper_arm_l: [30, 0, 0]},
          },
        ],
      },
      descriptor
    );
    const kfClip = compileKeyframeClip(kfPlan, descriptor, {fps: 10});
    const kfTrack = kfClip.tracks.find(
      (t) => t.name === 'upper_arm_l.quaternion'
    )!;
    const qLocalKf = new THREE.Quaternion(
      kfTrack.values[0],
      kfTrack.values[1],
      kfTrack.values[2],
      kfTrack.values[3]
    ).normalize();
    const qWorldKf = parentBone.quaternion
      .clone()
      .multiply(qLocalKf)
      .normalize();
    const actualWorldDeltaKf = qWorldKf
      .clone()
      .multiply(expectedWorldRest.clone().invert())
      .normalize();
    expect(actualWorldDeltaKf.angleTo(expectedWorldDelta)).toBeLessThan(1e-4);

    // 2. Harmonic compiler test with non-identity restQuat.
    const {plan: harmPlan} = sanitizeHarmonicPlan(
      {
        clip_name: 'NonIdentityHarm',
        duration_sec: 1.0,
        bones: {
          upper_arm_l: {pitch: {base: 30, amp: 0, freq: 1, phase: 0}},
        },
      },
      descriptor
    );
    const harmClip = compileHarmonicClip(harmPlan, descriptor, null, {fps: 10});
    const harmTrack = harmClip.tracks.find(
      (t) => t.name === 'upper_arm_l.quaternion'
    )!;
    const qLocalHarm = new THREE.Quaternion(
      harmTrack.values[0],
      harmTrack.values[1],
      harmTrack.values[2],
      harmTrack.values[3]
    ).normalize();
    const qWorldHarm = parentBone.quaternion
      .clone()
      .multiply(qLocalHarm)
      .normalize();
    const actualWorldDeltaHarm = qWorldHarm
      .clone()
      .multiply(expectedWorldRest.clone().invert())
      .normalize();
    expect(actualWorldDeltaHarm.angleTo(expectedWorldDelta)).toBeLessThan(1e-4);
  });

  it('clamps fps safely, ignores prototype chain keys via Object.hasOwn, and skips synchronous LBS audit unless opted in', () => {
    const {root, skeletonData} = createSyntheticDragonRig();
    const rig = autoSkinMesh(root, skeletonData, {topologyMode: 'creature'});
    const descriptor = extractRigDescriptor(rig);

    // Prototype keys like toString/constructor must be rejected via Object.hasOwn.
    const {plan: harmPlan, stats} = sanitizeHarmonicPlan(
      {
        clip_name: 'ProtoGuard',
        duration_sec: 1.0,
        chains: {
          toString: {pitch: {base: 10, amp: 5, freq: 1, phase: 0}},
          constructor: {pitch: {base: 10, amp: 5, freq: 1, phase: 0}},
          tail: {yaw: {base: 0, amp: 15, freq: 1, phase: 0}},
        },
      },
      descriptor
    );
    expect(stats.unknownChainsDropped).toContain('toString');
    expect(stats.unknownChainsDropped).toContain('constructor');
    expect(Object.hasOwn(harmPlan.chains, 'toString')).toBe(false);
    expect(Object.hasOwn(harmPlan.chains, 'tail')).toBe(true);

    // fps: 0 must clamp to 1 (finite duration, never Infinity).
    const clampedClip = compileHarmonicClip(harmPlan, descriptor, null, {
      fps: 0,
    });
    expect(Number.isFinite(clampedClip.duration)).toBe(true);
    expect(clampedClip.duration).toBeGreaterThan(0);

    // Default compileMotionPlan skips synchronous auditClipDeformation when
    // autoDampOnStretch and auditDeformation are both false.
    const fastCompiled = compileMotionPlan(
      {
        clip_name: 'NoAuditDefault',
        duration_sec: 1.2,
        chains: {tail: {yaw: {base: 0, amp: 15, freq: 1, phase: 0}}},
      },
      rig,
      {representation: 'harmonic'}
    );
    expect(fastCompiled.audit).toBeUndefined();

    const auditedCompiled = compileMotionPlan(
      {
        clip_name: 'OptInAudit',
        duration_sec: 1.2,
        chains: {tail: {yaw: {base: 0, amp: 15, freq: 1, phase: 0}}},
      },
      rig,
      {representation: 'harmonic', auditDeformation: true}
    );
    expect(auditedCompiled.audit?.meshAudited).toBe(true);
    rig.dispose();
  });

  it('returns fallback on internal timeout in suggestMotionIdea while propagating caller AbortSignal, and routes generateMotion through xb.AI', async () => {
    const {root, skeletonData} = createSyntheticDragonRig();
    const rig = autoSkinMesh(root, skeletonData, {topologyMode: 'creature'});

    expect(DEFAULT_MOTION_MODEL).toBe('gemini-4-neon');
    expect(DEFAULT_MOTION_IDEA_MODEL).toBe('gemini-helium');

    // Internal timeout must return {ok: false, fallback: true} (NOT throw AbortError).
    const hangingFetch = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener('abort', () =>
            rej(new DOMException('Timed out', 'AbortError'))
          );
        })
    );
    const timedOutRes = await suggestMotionIdea(rig, {
      apiKey: 'AIzaTestTimeoutKey1234567890',
      fetchImpl: hangingFetch as unknown as typeof fetch,
      timeoutMs: 15,
    });
    expect(timedOutRes.ok).toBe(false);
    expect(timedOutRes.fallback).toBe(true);
    expect(timedOutRes.error).toMatch(/timed out/i);
    expect(timedOutRes.prompt.length).toBeGreaterThan(5);

    // generateMotion routes through xb.AI with lowercase thinkingLevel and responseMimeType.
    const mockQuery = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        clip_name: 'XbAiSwim',
        duration_sec: 1.2,
        chains: {tail: {yaw: {base: 0, amp: 18, freq: 1, phase: 0}}},
      }),
      usage: {
        promptTokenCount: 20,
        candidatesTokenCount: 15,
        totalTokenCount: 35,
      },
    });
    const fakeAi = {
      isAvailable: () => true,
      options: {enabled: true, model: 'gemini', gemini: {enabled: true}},
      query: mockQuery,
    } as unknown as AI;
    const motionRes = await generateMotion(rig, 'smooth dragon walk', {
      ai: fakeAi,
      thinkingLevel: 'low',
    });
    expect(motionRes.ok).toBe(true);
    expect(motionRes.metrics.thinkingLevel).toBe('low');
    expect(motionRes.metrics.totalTokens).toBe(35);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'multiPart',
        model: 'gemini-4-neon',
        responseMimeType: 'application/json',
        thinkingLevel: 'low',
        useExponentialBackoff: false,
      })
    );
    rig.dispose();
  });

  it('disposes rig and xrayOverlay when initialMotionPrompt fails or aborts and combines rig + initialMotionOptions signals', async () => {
    const {root, joints} = createSyntheticHumanoidRig();
    const meshBox = new THREE.Box3().setFromObject(root);
    const orthoViews = buildOrthoCamerasFromGenerative3D({
      meshBox,
      tileSize: 256,
    });
    const preds: PredictionsByView = {};
    for (const v of orthoViews) {
      const m: PredictionsByView[string] = {};
      for (const [jn, pos] of Object.entries(joints)) {
        const [u, pv] = projectPointWithMatrix(v.P, pos);
        m[jn] = {u, v: pv, visibility: 'visible', confidence: 0.95};
      }
      preds[v.name] = m;
    }

    // 1. Throwing initialMotionPrompt disposes GPU resources cleanly.
    const disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    disposeSpy.mockClear();
    const failPipeline = new AutoRigPipeline({
      callMotionModel: async () => {
        throw new Error('synthetic motion boom');
      },
    });
    await expect(
      failPipeline.rig(null, root, {
        views: orthoViews as unknown as CameraViewInput[],
        predictionsByView: preds,
        topology: HUMANOID_TOPOLOGY,
        initialMotionPrompt: 'cheerful walk',
      })
    ).rejects.toThrow('synthetic motion boom');
    expect(disposeSpy.mock.calls.length).toBeGreaterThan(0);
    disposeSpy.mockRestore();

    // 2. Aborting outer rig signal cancels initialMotionPrompt even when
    //    initialMotionOptions provides its own independent signal.
    const outerAc = new AbortController();
    const innerAc = new AbortController();
    let seenSignalAborted = false;
    const abortPipeline = new AutoRigPipeline({
      callMotionModel: async ({signal}) => {
        return await new Promise<string>((_res, rej) => {
          signal?.addEventListener('abort', () => {
            seenSignalAborted = true;
            rej(new DOMException('Cancelled', 'AbortError'));
          });
          setTimeout(() => outerAc.abort(), 5);
        });
      },
    });
    await expect(
      abortPipeline.rig(null, root, {
        views: orthoViews as unknown as CameraViewInput[],
        predictionsByView: preds,
        topology: HUMANOID_TOPOLOGY,
        signal: outerAc.signal,
        initialMotionPrompt: 'cheerful walk',
        initialMotionOptions: {signal: innerAc.signal},
      })
    ).rejects.toMatchObject({name: 'AbortError'});
    expect(seenSignalAborted).toBe(true);
  });
});
