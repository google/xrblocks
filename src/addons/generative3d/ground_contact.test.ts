import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect: () => {}}), destination: {}};
  });
});

import {autoSkinMesh, enforceClipGroundContact} from './index.js';
import {auditClipGroundContact} from './GroundContact.js';
import type {RigSkeletonData, Vec3} from './RiggingTypes.js';
import {DRAGON_TOPOLOGY, HUMANOID_TOPOLOGY} from './SkeletonSchema.js';

function createSyntheticHumanoidMesh(): {
  root: THREE.Group;
  joints: Record<string, Vec3>;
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

  return {root: group, joints};
}

function createSyntheticDragonMesh(): {
  root: THREE.Group;
  joints: Record<string, Vec3>;
} {
  const mat = new THREE.MeshStandardMaterial({color: 0xcc3322});
  const group = new THREE.Group();
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    name: string,
    segs: [number, number, number] = [3, 3, 3]
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d, segs[0], segs[1], segs[2]);
    geo.translate(x, y, z);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    group.add(mesh);
  };

  addBox(0.11, 0.09, 0.19, 0, 0.0, 0, 'torso');
  addBox(0.06, 0.06, 0.11, 0, 0.045, 0.13, 'neck');
  addBox(0.07, 0.06, 0.09, 0, 0.07, 0.2, 'head');
  addBox(0.045, 0.04, 0.19, 0, 0.0, -0.17, 'tail');
  addBox(0.18, 0.018, 0.12, 0.14, 0.055, 0.01, 'wing_l', [10, 2, 6]);
  addBox(0.18, 0.018, 0.12, -0.14, 0.055, 0.01, 'wing_r', [10, 2, 6]);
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
    wing_root_l: [0.06, 0.055, 0.04],
    wing_elbow_l: [0.11, 0.055, 0.03],
    wing_wrist_l: [0.165, 0.055, 0.04],
    wing_tip_l: [0.22, 0.055, 0.03],
    wing_mid_l: [0.16, 0.055, -0.035],
    wing_root_r: [-0.06, 0.055, 0.04],
    wing_elbow_r: [-0.11, 0.055, 0.03],
    wing_wrist_r: [-0.165, 0.055, 0.04],
    wing_tip_r: [-0.22, 0.055, 0.03],
    wing_mid_r: [-0.16, 0.055, -0.035],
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

  return {root: group, joints};
}

describe('generative3d ground contact solver', () => {
  it('enforces zero ground-plane foot clipping on Humanoid and Dragon clips, actively clamps dipping Fly trajectories while preserving hover, and is invariant to 2.2x XR parent scale', () => {
    // 1. Humanoid Walk — strict planted ground contact with no quadruped pitch leveling.
    const humanoid = createSyntheticHumanoidMesh();
    const humanoidSkel: RigSkeletonData = {
      topology_type: 'humanoid',
      joints: Object.fromEntries(
        HUMANOID_TOPOLOGY.joints.map((j) => [
          j.name,
          {pos: humanoid.joints[j.name], parent: j.parent, chain: j.chain},
        ])
      ),
    };
    const humanoidRig = autoSkinMesh(humanoid.root, humanoidSkel);
    const hBindHips = humanoidRig.boneSegments.find(
      (s) => s.name === 'hips'
    )!.head;
    const hTimes = new Float32Array([0, 0.6, 1.2]);
    const hId = new THREE.Quaternion();
    const hLegFwd = new THREE.Quaternion().setFromAxisAngle(
      humanoidRig.frame.right,
      THREE.MathUtils.degToRad(22)
    );
    const humanoidStepClip = new THREE.AnimationClip('HumanoidStep', 1.2, [
      new THREE.VectorKeyframeTrack(
        'hips.position',
        hTimes,
        new Float32Array([
          hBindHips.x,
          hBindHips.y - 0.04,
          hBindHips.z,
          hBindHips.x,
          hBindHips.y - 0.02,
          hBindHips.z,
          hBindHips.x,
          hBindHips.y - 0.04,
          hBindHips.z,
        ])
      ),
      new THREE.QuaternionKeyframeTrack(
        'hips.quaternion',
        hTimes,
        new Float32Array([
          hId.x,
          hId.y,
          hId.z,
          hId.w,
          hId.x,
          hId.y,
          hId.z,
          hId.w,
          hId.x,
          hId.y,
          hId.z,
          hId.w,
        ])
      ),
      new THREE.QuaternionKeyframeTrack(
        'upper_leg_l.quaternion',
        hTimes,
        new Float32Array([
          hLegFwd.x,
          hLegFwd.y,
          hLegFwd.z,
          hLegFwd.w,
          hId.x,
          hId.y,
          hId.z,
          hId.w,
          hLegFwd.x,
          hLegFwd.y,
          hLegFwd.z,
          hLegFwd.w,
        ])
      ),
    ]);
    enforceClipGroundContact(humanoidStepClip, humanoidRig, {mode: 'plant'});

    const hAudit = auditClipGroundContact(humanoidRig, humanoidStepClip);
    expect(hAudit.minHeight).toBeGreaterThanOrEqual(hAudit.restGroundY - 1e-4);
    expect(hAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(hAudit.maxHoverClearance).toBeLessThanOrEqual(1e-4);
    expect(hAudit.frontFootMaxClearance).toBeNull();
    expect(hAudit.backFootMaxClearance).toBeNull();
    const hRootQuat = humanoidStepClip.tracks.find(
      (t) => t.name === 'hips.quaternion'
    )!;
    const hq = new THREE.Quaternion();
    for (let s = 0; s < hRootQuat.times.length; s++) {
      hq.set(
        hRootQuat.values[s * 4],
        hRootQuat.values[s * 4 + 1],
        hRootQuat.values[s * 4 + 2],
        hRootQuat.values[s * 4 + 3]
      );
      expect(hq.angleTo(hId)).toBeLessThan(1e-6);
    }
    const hRootPos = humanoidStepClip.tracks.find(
      (t) => t.name === 'hips.position'
    )!;
    const hLast = (hRootPos.times.length - 1) * 3;
    expect(Math.abs(hRootPos.values[hLast] - hRootPos.values[0])).toBeLessThan(
      1e-6
    );
    expect(
      Math.abs(hRootPos.values[hLast + 1] - hRootPos.values[1])
    ).toBeLessThan(1e-6);
    expect(
      Math.abs(hRootPos.values[hLast + 2] - hRootPos.values[2])
    ).toBeLessThan(1e-6);

    // 2. Winged Dragon grounded Walk (plant) & dipping+soaring Fly (clamp).
    const dragon = createSyntheticDragonMesh();
    const dragonSkel: RigSkeletonData = {
      topology_type: 'dragon_quadruped',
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
            pos: dragon.joints[j.name],
            parent: j.parent,
            chain: j.chain,
            side: j.side,
          },
        ])
      ),
    };
    const dragonRig = autoSkinMesh(dragon.root, dragonSkel, {
      topologyMode: 'creature',
    });
    const dBindHips = dragonRig.boneSegments.find(
      (s) => s.name === 'hips'
    )!.head;
    const dTimes = new Float32Array([0, 0.3, 0.6, 0.9, 1.2]);
    const dWalkPos = new Float32Array(dTimes.length * 3);
    // DragonFly deliberately dips -0.06m BELOW restGroundY on frames 1 & 3
    // and soars +0.10m above ground on frame 2 so BOTH floor clamping and
    // airborne hover preservation are actively exercised.
    const flyOffsets = [0.02, -0.06, 0.1, -0.04, 0.02];
    const dFlyPos = new Float32Array(dTimes.length * 3);
    for (let i = 0; i < dTimes.length; i++) {
      const ph = (i / (dTimes.length - 1)) * Math.PI * 2;
      dWalkPos[i * 3] = dBindHips.x;
      dWalkPos[i * 3 + 1] = dBindHips.y - 0.05 + 0.03 * Math.sin(ph * 2);
      dWalkPos[i * 3 + 2] = dBindHips.z;
      dFlyPos[i * 3] = dBindHips.x;
      dFlyPos[i * 3 + 1] = dBindHips.y + flyOffsets[i];
      dFlyPos[i * 3 + 2] = dBindHips.z;
    }
    const qStep = new THREE.Quaternion().setFromAxisAngle(
      dragonRig.frame.right,
      THREE.MathUtils.degToRad(18)
    );
    const qStepNeg = new THREE.Quaternion().setFromAxisAngle(
      dragonRig.frame.right,
      THREE.MathUtils.degToRad(-18)
    );
    const dragonWalkRaw = new THREE.AnimationClip('DragonWalk', 1.2, [
      new THREE.VectorKeyframeTrack('hips.position', dTimes, dWalkPos),
      new THREE.QuaternionKeyframeTrack(
        'front_upper_leg_l.quaternion',
        dTimes,
        new Float32Array([
          hId.x,
          hId.y,
          hId.z,
          hId.w,
          qStep.x,
          qStep.y,
          qStep.z,
          qStep.w,
          hId.x,
          hId.y,
          hId.z,
          hId.w,
          qStepNeg.x,
          qStepNeg.y,
          qStepNeg.z,
          qStepNeg.w,
          hId.x,
          hId.y,
          hId.z,
          hId.w,
        ])
      ),
    ]);
    const dragonWalkPlanted = dragonWalkRaw.clone();
    enforceClipGroundContact(dragonWalkPlanted, dragonRig, {mode: 'plant'});
    const dWalkAudit = auditClipGroundContact(dragonRig, dragonWalkPlanted);
    expect(dWalkAudit.minHeight).toBeGreaterThanOrEqual(
      dWalkAudit.restGroundY - 1e-4
    );
    expect(dWalkAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(dWalkAudit.maxHoverClearance).toBeLessThanOrEqual(1e-4);

    const flyClip = new THREE.AnimationClip('DragonFly', 1.2, [
      new THREE.VectorKeyframeTrack('hips.position', dTimes, dFlyPos),
    ]);
    const flyAuditBefore = auditClipGroundContact(dragonRig, flyClip);
    expect(flyAuditBefore.maxPenetration).toBeGreaterThan(0.03);
    const flyRes = enforceClipGroundContact(flyClip, dragonRig, {
      mode: 'clamp',
    });
    expect(flyRes.framesAdjusted).toBeGreaterThan(0);
    expect(flyRes.maxShiftApplied).toBeGreaterThan(0.03);
    const flyAudit = auditClipGroundContact(dragonRig, flyClip);
    expect(flyAudit.minHeight).toBeGreaterThanOrEqual(
      flyAudit.restGroundY - 1e-4
    );
    expect(flyAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(flyAudit.maxHoverClearance).toBeGreaterThan(0.05);

    // 3. Verify invariance under a 2.2x-scaled, rotated, translated XR parent
    //    AND while live bones are posed mid-stride.
    const rawWalkUnscaled = dragonWalkRaw.clone();
    const rawWalkScaled = dragonWalkRaw.clone();
    const unscaledRes = enforceClipGroundContact(rawWalkUnscaled, dragonRig, {
      mode: 'plant',
    });

    const xrParent = new THREE.Group();
    xrParent.position.set(1.1, -0.35, -1.7);
    xrParent.rotation.set(0.2, 0.85, -0.15);
    xrParent.scale.setScalar(2.2);
    xrParent.add(dragonRig.rootGroup);
    dragonRig.rootBone.position.y += 0.09;
    dragonRig.bones[1].quaternion.setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      0.4
    );
    const savedRootPos = dragonRig.rootBone.position.clone();
    const savedBone1Quat = dragonRig.bones[1].quaternion.clone();

    const scaledRes = enforceClipGroundContact(rawWalkScaled, dragonRig, {
      mode: 'plant',
    });
    expect(scaledRes.restGroundY).toBeCloseTo(unscaledRes.restGroundY, 6);
    expect(scaledRes.maxShiftApplied).toBeCloseTo(
      unscaledRes.maxShiftApplied,
      5
    );
    expect(scaledRes.maxPenetrationAfter).toBeLessThanOrEqual(1e-5);
    expect(dragonRig.rootBone.position.distanceTo(savedRootPos)).toBeLessThan(
      1e-7
    );
    expect(dragonRig.bones[1].quaternion.angleTo(savedBone1Quat)).toBeLessThan(
      1e-7
    );

    const posA = rawWalkUnscaled.tracks.find(
      (t) => t.name === 'hips.position'
    )!.values;
    const posB = rawWalkScaled.tracks.find(
      (t) => t.name === 'hips.position'
    )!.values;
    for (let i = 0; i < posA.length; i++) {
      expect(Math.abs(posA[i] - posB[i])).toBeLessThan(1e-5);
    }

    // 4. Multi-contact ground solver:
    //    (a) Nose-down quadruped prowl with floating back legs -> front & back
    //        paws BOTH leveled onto restGroundY (<= 3 mm clearance).
    const times3 = new Float32Array([0, 0.5, 1.0]);
    const bindHips = dragonRig.boneSegments.find(
      (s) => s.name === 'hips'
    )!.head;
    const prowlRootPos = new Float32Array([
      bindHips.x,
      bindHips.y - 0.03,
      bindHips.z,
      bindHips.x,
      bindHips.y - 0.05,
      bindHips.z,
      bindHips.x,
      bindHips.y - 0.03,
      bindHips.z,
    ]);
    const qNoseDown = new THREE.Quaternion().setFromAxisAngle(
      dragonRig.frame.right,
      THREE.MathUtils.degToRad(-12)
    );
    const qId = new THREE.Quaternion();
    const prowlRootQuat = new Float32Array([
      qId.x,
      qId.y,
      qId.z,
      qId.w,
      qNoseDown.x,
      qNoseDown.y,
      qNoseDown.z,
      qNoseDown.w,
      qId.x,
      qId.y,
      qId.z,
      qId.w,
    ]);
    const prowlClip = new THREE.AnimationClip('ProwlFloatTest', 1.0, [
      new THREE.VectorKeyframeTrack('hips.position', times3, prowlRootPos),
      new THREE.QuaternionKeyframeTrack(
        'hips.quaternion',
        times3,
        prowlRootQuat
      ),
    ]);
    xrParent.remove(dragonRig.rootGroup);
    dragonRig.skeleton.pose();
    dragonRig.rootGroup.updateMatrixWorld(true);
    enforceClipGroundContact(prowlClip, dragonRig, {mode: 'plant'});
    const prowlAudit = auditClipGroundContact(dragonRig, prowlClip);
    expect(prowlAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(prowlAudit.frontFootMaxClearance).not.toBeNull();
    expect(prowlAudit.backFootMaxClearance).not.toBeNull();
    expect(prowlAudit.frontFootMaxClearance!).toBeLessThanOrEqual(0.003);
    expect(prowlAudit.backFootMaxClearance!).toBeLessThanOrEqual(0.003);

    //    (b) Rear-up roar where tail dips deeply below hind paws -> hind paws
    //        stay seated on restGroundY AND tail counter-pitches upward.
    const qRearUp = new THREE.Quaternion().setFromAxisAngle(
      dragonRig.frame.right,
      THREE.MathUtils.degToRad(32)
    );
    const qTailDip = new THREE.Quaternion().setFromAxisAngle(
      dragonRig.frame.right,
      THREE.MathUtils.degToRad(26)
    );
    const roarClip = new THREE.AnimationClip('RoarTailTest', 1.0, [
      new THREE.VectorKeyframeTrack(
        'hips.position',
        times3,
        new Float32Array([
          bindHips.x,
          bindHips.y,
          bindHips.z,
          bindHips.x,
          bindHips.y,
          bindHips.z,
          bindHips.x,
          bindHips.y,
          bindHips.z,
        ])
      ),
      new THREE.QuaternionKeyframeTrack(
        'hips.quaternion',
        times3,
        new Float32Array([
          qId.x,
          qId.y,
          qId.z,
          qId.w,
          qRearUp.x,
          qRearUp.y,
          qRearUp.z,
          qRearUp.w,
          qId.x,
          qId.y,
          qId.z,
          qId.w,
        ])
      ),
      new THREE.QuaternionKeyframeTrack(
        'tail_1.quaternion',
        times3,
        new Float32Array([
          qId.x,
          qId.y,
          qId.z,
          qId.w,
          qTailDip.x,
          qTailDip.y,
          qTailDip.z,
          qTailDip.w,
          qId.x,
          qId.y,
          qId.z,
          qId.w,
        ])
      ),
    ]);
    enforceClipGroundContact(roarClip, dragonRig, {mode: 'plant'});
    const roarAudit = auditClipGroundContact(dragonRig, roarClip);
    expect(roarAudit.stanceMaxClearance).toBeLessThanOrEqual(1e-4);
    expect(roarAudit.maxPenetration).toBeLessThanOrEqual(1e-4);

    humanoidRig.dispose();
    dragonRig.dispose();
  });

  it('preserves deliberate bilateral front-leg threat lift on a 6-legged spider while planting middle and rear legs flush on restGroundY', () => {
    const mat = new THREE.MeshStandardMaterial({color: 0x3b82f6});
    const makeBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      name: string,
      segs: [number, number, number] = [4, 3, 4]
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d, segs[0], segs[1], segs[2]);
      geo.translate(x, y, z);
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      return m;
    };

    const spiderGroup = new THREE.Group();
    spiderGroup.add(makeBox(0.11, 0.07, 0.16, 0, 0.02, 0, 'body'));
    const spiderJoints: Record<
      string,
      {pos: Vec3; parent: string | null; chain: string}
    > = {
      thorax: {pos: [0, 0.02, 0.01], parent: null, chain: 'trunk'},
      abdomen: {pos: [0, 0.025, -0.06], parent: 'thorax', chain: 'trunk'},
      head: {pos: [0, 0.02, 0.07], parent: 'thorax', chain: 'head'},
    };
    const legSpecs: Array<[string, number, number]> = [
      ['front_leg', 0.055, 1],
      ['mid_leg', 0.0, 1],
      ['back_leg', -0.055, 1],
      ['front_leg', 0.055, -1],
      ['mid_leg', 0.0, -1],
      ['back_leg', -0.055, -1],
    ];
    for (const [prefix, zOff, sideSign] of legSpecs) {
      const s = sideSign > 0 ? 'l' : 'r';
      const chain = `${prefix}_${s}`;
      spiderGroup.add(
        makeBox(
          0.12,
          0.024,
          0.024,
          sideSign * 0.12,
          -0.02,
          zOff,
          chain,
          [6, 2, 2]
        )
      );
      spiderJoints[`${prefix}_root_${s}`] = {
        pos: [sideSign * 0.06, 0.0, zOff],
        parent: 'thorax',
        chain,
      };
      spiderJoints[`${prefix}_knee_${s}`] = {
        pos: [sideSign * 0.12, -0.015, zOff],
        parent: `${prefix}_root_${s}`,
        chain,
      };
      spiderJoints[`${prefix}_tip_${s}`] = {
        pos: [sideSign * 0.18, -0.03, zOff],
        parent: `${prefix}_knee_${s}`,
        chain,
      };
    }
    const spiderRig = autoSkinMesh(spiderGroup, {
      topology_type: 'arthropod_hexapod',
      creature_class: 'arthropod',
      joints: spiderJoints,
    });

    // Lift BOTH front legs (+55 deg around +Z for left leg, -55 deg around +Z for right leg)
    // so both front feet genuinely rise above ground during the threat pose, while dipping
    // thorax slightly so the plant correction path is actively exercised on stance legs.
    const times3 = new Float32Array([0, 0.5, 1.0]);
    const bindThorax = spiderRig.boneSegments.find(
      (s) => s.name === 'thorax'
    )!.head;
    const qLiftFrontL = new THREE.Quaternion().setFromAxisAngle(
      spiderRig.frame.forward,
      THREE.MathUtils.degToRad(55)
    );
    const qLiftFrontR = new THREE.Quaternion().setFromAxisAngle(
      spiderRig.frame.forward,
      THREE.MathUtils.degToRad(-55)
    );
    const qId = new THREE.Quaternion();
    const threatClip = new THREE.AnimationClip('SpiderThreatWave', 1.0, [
      new THREE.VectorKeyframeTrack(
        'thorax.position',
        times3,
        new Float32Array([
          bindThorax.x,
          bindThorax.y,
          bindThorax.z,
          bindThorax.x,
          bindThorax.y - 0.008,
          bindThorax.z,
          bindThorax.x,
          bindThorax.y,
          bindThorax.z,
        ])
      ),
      new THREE.QuaternionKeyframeTrack(
        'front_leg_root_l.quaternion',
        times3,
        new Float32Array([
          qId.x,
          qId.y,
          qId.z,
          qId.w,
          qLiftFrontL.x,
          qLiftFrontL.y,
          qLiftFrontL.z,
          qLiftFrontL.w,
          qId.x,
          qId.y,
          qId.z,
          qId.w,
        ])
      ),
      new THREE.QuaternionKeyframeTrack(
        'front_leg_root_r.quaternion',
        times3,
        new Float32Array([
          qId.x,
          qId.y,
          qId.z,
          qId.w,
          qLiftFrontR.x,
          qLiftFrontR.y,
          qLiftFrontR.z,
          qLiftFrontR.w,
          qId.x,
          qId.y,
          qId.z,
          qId.w,
        ])
      ),
    ]);

    const beforeAudit = auditClipGroundContact(spiderRig, threatClip);
    expect(beforeAudit.maxPenetration).toBeGreaterThan(0.005);
    expect(beforeAudit.frontFootMaxClearance).not.toBeNull();
    expect(beforeAudit.frontFootMaxClearance!).toBeGreaterThan(0.005);

    const threatRes = enforceClipGroundContact(threatClip, spiderRig, {
      mode: 'plant',
      actionPrompt: 'Spider defensive threat wave',
    });
    expect(threatRes.framesAdjusted).toBeGreaterThan(0);
    const threatAudit = auditClipGroundContact(spiderRig, threatClip);
    expect(threatAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    expect(threatAudit.frontFootMaxClearance).not.toBeNull();
    // Both front legs remain genuinely lifted (not pitched back down into the floor).
    expect(threatAudit.frontFootMaxClearance!).toBeGreaterThan(0.01);
    expect(threatAudit.backFootMaxClearance).not.toBeNull();
    expect(threatAudit.backFootMaxClearance!).toBeLessThanOrEqual(0.002);

    spiderRig.dispose();
    mat.dispose();
  });
});
