import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect: () => {}}), destination: {}};
  });
});

import {
  AutoRigPipeline,
  DRAGON_TOPOLOGY,
  HUMANOID_TOPOLOGY,
  assignHumanoidBlobsToJoints,
  auditClipGroundContact,
  autoSkinMesh,
  buildMeshBVH,
  buildOrthoCamerasFromGenerative3D,
  buildProceduralAnimationClips,
  buildSkeletonOnline,
  captureCalibratedViews,
  computePerspectiveCameraMatrices,
  createXRaySkeletonOverlay,
  enforceClipGroundContact,
  extractColorBlobsFromRgba,
  extractTrianglesFromThreeObject,
  isPointInsideBVH,
  pixelToRay,
  prepareCameraView,
  projectPoint,
  projectPointWithMatrix,
  sliceTurnaroundStripToViews,
  threeCameraToProjectionMatrix,
  type CameraViewInput,
  type PredictionsByView,
  type RgbaBuffer,
  type RigSkeletonData,
  type Vec3,
} from './index.js';

/** Builds a clean watertight multi-part humanoid mesh (with UV-split BoxGeometries). */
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

  // Torso, head + separate glasses shell, arms, legs in Y-up meters (~0.42m tall).
  addBox(0.11, 0.14, 0.08, 0, -0.02, 0, 'torso');
  addBox(0.14, 0.14, 0.13, 0, 0.13, 0, 'head');
  addBox(0.12, 0.035, 0.02, 0, 0.135, 0.075, 'glasses');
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

/** Builds a synthetic winged quadruped dragon mesh & 37 ground-truth joints. */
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

  // Horizontal torso (+Z forward), neck + head, tail (-Z), thin wide wings (+/-X), 4 legs.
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

function buildSyntheticPerspectiveRing(
  azimuthsDeg: number[],
  elevationDeg = 12,
  size = 512
): CameraViewInput[] {
  const dist = 1.1;
  const el = THREE.MathUtils.degToRad(elevationDeg);
  return azimuthsDeg.map((azDeg) => {
    const az = THREE.MathUtils.degToRad(azDeg);
    const cam = new THREE.PerspectiveCamera(36, 1, 0.05, 10);
    cam.position.set(
      dist * Math.cos(el) * Math.sin(az),
      dist * Math.sin(el),
      dist * Math.cos(el) * Math.cos(az)
    );
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    const calib = computePerspectiveCameraMatrices(cam, size, size);
    return {
      name: `view_${azDeg}`,
      projection_type: 'perspective',
      width: size,
      height: size,
      K: calib.K,
      world_to_camera: calib.world_to_camera,
      P: calib.P,
      imageBase64: 'AA==',
      imageMimeType: 'image/png',
    };
  });
}

function projectJointsToPredictions(
  views: CameraViewInput[],
  joints: Record<string, Vec3>
): PredictionsByView {
  const prepared = views.map((v) => prepareCameraView(v, [0, 0, 0]));
  const preds: PredictionsByView = {};
  for (const pv of prepared) {
    const map: PredictionsByView[string] = {};
    for (const [jn, pos] of Object.entries(joints)) {
      const p = projectPoint(pv, pos);
      map[jn] = {u: p.u, v: p.v, visibility: 'visible', confidence: 0.95};
    }
    preds[pv.name] = map;
  }
  return preds;
}

describe('generative3d auto-rigging', () => {
  it('matches Three.js NDC projection to sub-pixel accuracy for perspective and orthographic cameras', () => {
    const width = 512;
    const height = 512;
    const cam = new THREE.PerspectiveCamera(40, width / height, 0.1, 10);
    cam.position.set(0.6, 0.35, 0.85);
    cam.lookAt(0, 0, 0);

    const calib = computePerspectiveCameraMatrices(cam, width, height);
    const directP = threeCameraToProjectionMatrix(cam, width, height);

    const testCorners: Vec3[] = [
      [-0.15, -0.2, -0.1],
      [0.15, -0.2, -0.1],
      [-0.15, 0.2, 0.1],
      [0.15, 0.2, 0.1],
    ];
    for (const pt of testCorners) {
      const ndc = new THREE.Vector3(...pt).project(cam);
      const expectedU = (ndc.x * 0.5 + 0.5) * width;
      const expectedV = (0.5 - ndc.y * 0.5) * height;
      const [u1, v1] = projectPointWithMatrix(calib.P, pt);
      const [u2, v2] = projectPointWithMatrix(directP, pt);
      expect(Math.hypot(u1 - expectedU, v1 - expectedV)).toBeLessThan(1e-4);
      expect(Math.hypot(u2 - expectedU, v2 - expectedV)).toBeLessThan(1e-4);
    }

    // Orthographic turnaround cameras round-trip ray -> projection cleanly.
    const orthoCams = buildOrthoCamerasFromGenerative3D({
      orthoHalfSpan: 0.56,
      targetSize: 0.42,
      tileSize: 512,
    });
    expect(orthoCams).toHaveLength(4);
    for (const oc of orthoCams) {
      const pv = prepareCameraView(oc, [0, 0, 0]);
      expect(pv.projectionType).toBe('orthographic');
      const sample: Vec3 = [0.05, -0.08, 0.04];
      const proj = projectPoint(pv, sample);
      const ray = pixelToRay(pv, proj.u, proj.v);
      // Any point along the orthographic ray reprojects to the exact same pixel.
      const along: Vec3 = [
        ray.origin[0] + 0.5 * ray.dir[0],
        ray.origin[1] + 0.5 * ray.dir[1],
        ray.origin[2] + 0.5 * ray.dir[2],
      ];
      const reproj = projectPoint(pv, along);
      expect(Math.hypot(reproj.u - proj.u, reproj.v - proj.v)).toBeLessThan(
        1e-6
      );
    }
  });

  it('triangulates perspective and orthographic views, fixes L/R view swaps, and snaps joints inside BVH', async () => {
    const {root, joints} = createSyntheticHumanoidMesh();
    const views = buildSyntheticPerspectiveRing([0, 45, 90, 180, 270, 315]);
    const preds = projectJointsToPredictions(views, joints);

    // Deliberately swap L/R labels in one view and shift one joint outside the mesh.
    const swappedView = preds.view_45;
    for (const [jl, jr] of HUMANOID_TOPOLOGY.symmetryPairs) {
      const tmp = swappedView[jl];
      swappedView[jl] = swappedView[jr];
      swappedView[jr] = tmp;
    }
    // Push hand_l slightly outside in all views to verify BVH interior snapping.
    const outsideHand: Vec3 = [0.185, 0.02, 0];
    const preparedViews = views.map((v) => prepareCameraView(v, [0, 0, 0]));
    for (const pv of preparedViews) {
      const p = projectPoint(pv, outsideHand);
      preds[pv.name].hand_l = {
        u: p.u,
        v: p.v,
        visibility: 'visible',
        confidence: 0.95,
      };
    }

    const skel = await buildSkeletonOnline({
      views,
      meshTriangles: root,
      predictionsByView: preds,
      topology: HUMANOID_TOPOLOGY,
    });

    expect(skel.metrics?.num_joints).toBe(22);
    expect(skel.metrics?.swapped_views_corrected).toContain('view_45');
    expect(skel.metrics?.inside_after_count).toBe(22);
    expect(skel.metrics?.mean_inlier_reproj_px).toBeLessThan(1.0);

    // Verify independent BVH check agrees all 22 joints sit inside the mesh.
    const tris = extractTrianglesFromThreeObject(root);
    const bvh = buildMeshBVH(tris.positions, tris.indices);
    const jointsRec = skel.joints as Record<string, {pos: Vec3}>;
    for (const jn of HUMANOID_TOPOLOGY.jointNames) {
      expect(isPointInsideBVH(bvh, jointsRec[jn].pos)).toBe(true);
    }

    // Also verify zero-rerender 4-view orthographic triangulation works cleanly.
    const meshBox = new THREE.Box3().setFromObject(root);
    const orthoViews = buildOrthoCamerasFromGenerative3D({
      meshBox,
      tileSize: 512,
    });
    const orthoPreds = projectJointsToPredictions(orthoViews, joints);
    const orthoSkel = await buildSkeletonOnline({
      views: orthoViews,
      meshTriangles: tris,
      predictionsByView: orthoPreds,
      topology: HUMANOID_TOPOLOGY,
    });
    expect(orthoSkel.metrics?.num_joints).toBe(22);
    expect(orthoSkel.metrics?.inside_after_count).toBe(22);
    expect(orthoSkel.metrics?.mean_inlier_reproj_px).toBeLessThan(1.0);
  });

  it('welds UV seams, removes ObjectSpaceNormalMap, locks chibi head/glasses, and produces seamless humanoid animations', () => {
    const {root, joints} = createSyntheticHumanoidMesh();
    const dummyNormalTex = new THREE.DataTexture(
      new Uint8Array([128, 128, 255, 255]),
      1,
      1,
      THREE.RGBAFormat
    );
    const objNormalMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      normalMap: dummyNormalTex,
      normalMapType: THREE.ObjectSpaceNormalMap,
    });
    root.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) {
        (c as THREE.Mesh).material = objNormalMat;
      }
    });

    const skelData: RigSkeletonData = {
      topology_type: 'humanoid',
      coordinate_system: 'gltf_y_up',
      joints: Object.fromEntries(
        Object.entries(joints).map(([k, pos]) => [
          k,
          {pos, parent: HUMANOID_TOPOLOGY.parentMap[k]},
        ])
      ),
    };

    const rig = autoSkinMesh(root, skelData);
    expect(rig.topologyMode).toBe('humanoid');
    expect(rig.bones.length).toBe(19);
    expect(rig.diagnostics.fixedObjectSpaceNormalMaps).toBeGreaterThan(0);
    // Source material must remain unmodified; skinned clone must drop ObjectSpaceNormalMap.
    expect(objNormalMat.normalMapType).toBe(THREE.ObjectSpaceNormalMap);
    const clonedMat = rig.skinnedMesh.material as THREE.MeshStandardMaterial;
    expect(clonedMat.normalMap).toBeNull();

    // Check strict top-4 normalization and 0 UV-seam mismatches on BoxGeometry seam vertices.
    for (const sm of rig.skinnedMeshes) {
      const pos = sm.geometry.getAttribute('position');
      const sIdx = sm.geometry.getAttribute('skinIndex');
      const sW = sm.geometry.getAttribute('skinWeight');
      const seamMap = new Map<string, string>();
      for (let i = 0; i < pos.count; i++) {
        const sum = sW.getX(i) + sW.getY(i) + sW.getZ(i) + sW.getW(i);
        expect(sum).toBeCloseTo(1.0, 5);
        const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
        const sig = `${sIdx.getX(i)}:${sW.getX(i).toFixed(5)}|${sIdx.getY(i)}:${sW.getY(i).toFixed(5)}|${sIdx.getZ(i)}:${sW.getZ(i).toFixed(5)}|${sIdx.getW(i)}:${sW.getW(i).toFixed(5)}`;
        if (seamMap.has(key)) {
          expect(seamMap.get(key)).toBe(sig);
        } else {
          seamMap.set(key, sig);
        }
      }
    }

    // Disconnected glasses shell must bind 100% rigidly to `head`.
    const glassesMesh = rig.skinnedMeshes.find((m) =>
      m.name.startsWith('glasses')
    )!;
    const headIndex = rig.bones.findIndex((b) => b.name === 'head');
    const gIdx = glassesMesh.geometry.getAttribute('skinIndex');
    const gW = glassesMesh.geometry.getAttribute('skinWeight');
    for (let i = 0; i < gIdx.count; i++) {
      expect(gIdx.getX(i)).toBe(headIndex);
      expect(gW.getX(i)).toBeCloseTo(1.0, 5);
    }

    // Procedural animations must close seamlessly (t=0 === t=duration) with unit quaternions.
    const anims = buildProceduralAnimationClips(rig);
    expect(anims.clips.map((c) => c.name)).toEqual(['Walk', 'Idle', 'Wave']);
    for (const clip of anims.clips) {
      for (const track of clip.tracks) {
        const stride = track.getValueSize();
        const n = track.times.length;
        const first = track.values.slice(0, stride);
        const last = track.values.slice((n - 1) * stride, n * stride);
        if (stride === 4) {
          // Account for antipodal q === -q sign equivalence.
          const dot =
            first[0] * last[0] +
            first[1] * last[1] +
            first[2] * last[2] +
            first[3] * last[3];
          expect(Math.abs(dot)).toBeCloseTo(1.0, 5);
        } else {
          for (let k = 0; k < stride; k++) {
            expect(Math.abs(first[k] - last[k])).toBeLessThan(1e-6);
          }
        }
      }
    }

    const overlay = createXRaySkeletonOverlay(rig);
    expect(overlay.group.children.length).toBeGreaterThan(0);
    overlay.update();
    overlay.dispose();
    rig.dispose();
    dummyNormalTex.dispose();
    objNormalMat.dispose();
  });

  it('generalizes end-to-end to a 37-joint winged dragon with isolated wings/legs and Fly/Walk/Idle clips', async () => {
    const {root, joints} = createSyntheticDragonMesh();
    const views = [
      ...buildSyntheticPerspectiveRing([0, 45, 90, 180, 270, 315], 10),
      ...buildSyntheticPerspectiveRing([35, 325], 30).map((v) => ({
        ...v,
        name: `${v.name}_elev`,
      })),
    ];
    const preds = projectJointsToPredictions(views, joints);

    const skel = await buildSkeletonOnline({
      views,
      meshTriangles: root,
      predictionsByView: preds,
      topology: DRAGON_TOPOLOGY,
    });
    expect(skel.topology_type).toBe('dragon_quadruped');
    expect(skel.metrics?.num_joints).toBe(37);
    expect(skel.metrics?.inside_after_count).toBe(37);

    const rig = autoSkinMesh(root, skel);
    expect(rig.topologyMode).toBe('creature');
    expect(rig.chains.wing_l.length).toBeGreaterThanOrEqual(3);
    expect(rig.chains.wing_r.length).toBeGreaterThanOrEqual(3);
    expect(rig.chains.tail.length).toBeGreaterThanOrEqual(3);

    // Wing vertices must bind cleanly to left-wing bones (outer span > 0.85 wing
    // weight; inner shoulder root blends smoothly with chest) with zero bleed to
    // the right wing or hind legs.
    const wingLMesh = rig.skinnedMeshes.find((m) =>
      m.name.startsWith('wing_l')
    )!;
    const wingLIndices = new Set(
      rig.chains.wing_l.map((bn) => rig.bones.findIndex((b) => b.name === bn))
    );
    const forbiddenIndices = new Set(
      [
        ...rig.chains.wing_r,
        ...rig.chains.back_leg_l,
        ...rig.chains.back_leg_r,
      ].map((bn) => rig.bones.findIndex((b) => b.name === bn))
    );
    const wPos = wingLMesh.geometry.getAttribute('position');
    const wIdx = wingLMesh.geometry.getAttribute('skinIndex');
    const wW = wingLMesh.geometry.getAttribute('skinWeight');
    let outerCount = 0;
    let outerWingOwned = 0;
    let maxForbiddenBleed = 0;
    for (let i = 0; i < wIdx.count; i++) {
      const idxs = [wIdx.getX(i), wIdx.getY(i), wIdx.getZ(i), wIdx.getW(i)];
      const ws = [wW.getX(i), wW.getY(i), wW.getZ(i), wW.getW(i)];
      let wingSum = 0;
      let badSum = 0;
      for (let k = 0; k < 4; k++) {
        if (wingLIndices.has(idxs[k])) wingSum += ws[k];
        if (forbiddenIndices.has(idxs[k])) badSum += ws[k];
      }
      if (wPos.getX(i) > 0.08) {
        outerCount++;
        if (wingSum > 0.85) outerWingOwned++;
      }
      if (badSum > maxForbiddenBleed) maxForbiddenBleed = badSum;
    }
    expect(outerCount).toBeGreaterThan(20);
    expect(outerWingOwned / outerCount).toBeGreaterThan(0.95);
    expect(maxForbiddenBleed).toBeLessThan(0.05);

    const anims = buildProceduralAnimationClips(rig);
    expect(anims.clips.map((c) => c.name)).toEqual(['Fly', 'Walk', 'Idle']);
    expect(anims.defaultClipName).toBe('Fly');
    rig.dispose();
  });

  it('extracts Nano Banana color-coded skeleton blobs and runs AutoRigPipeline end-to-end with orthographic strips', async () => {
    // 1. Test Nano Banana RGBA color-blob extraction on synthetic drawn marker circles.
    const w = 128;
    const h = 128;
    const orig = new Uint8ClampedArray(w * h * 4).fill(240);
    const edited = new Uint8ClampedArray(orig);
    const drawDot = (
      cx: number,
      cy: number,
      r: number,
      rgb: [number, number, number]
    ) => {
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) {
            const o = (y * w + x) * 4;
            edited[o] = rgb[0];
            edited[o + 1] = rgb[1];
            edited[o + 2] = rgb[2];
            edited[o + 3] = 255;
          }
        }
      }
    };
    // Draw 6 red midline dots top-to-bottom.
    [16, 30, 44, 58, 74, 90].forEach((cy) => drawDot(64, cy, 4, [255, 25, 25]));
    const blobs = extractColorBlobsFromRgba(orig, edited, w, h, 'humanoid');
    expect(blobs.midline).toHaveLength(6);
    const assigned = assignHumanoidBlobsToJoints(blobs, w, h);
    expect(assigned.head_top.v).toBeCloseTo(16, 0);
    expect(assigned.hips.v).toBeCloseTo(90, 0);

    // 2. Test AutoRigPipeline end-to-end with orthographic turnaround strip + injected Gemini mock.
    const {root, joints} = createSyntheticHumanoidMesh();
    const meshBox = new THREE.Box3().setFromObject(root);
    const stripW = 256;
    const stripH = 64;
    const stripData = new Uint8ClampedArray(stripW * stripH * 4);
    for (let col = 0; col < 4; col++) {
      for (let y = 8; y < 56; y++) {
        for (let x = col * 64 + 12; x < col * 64 + 52; x++) {
          const o = (y * stripW + x) * 4;
          stripData[o] = 100;
          stripData[o + 1] = 180;
          stripData[o + 2] = 140;
          stripData[o + 3] = 255;
        }
      }
    }
    const stripRgba: RgbaBuffer = {
      data: stripData,
      width: stripW,
      height: stripH,
    };
    const views = sliceTurnaroundStripToViews(stripRgba, meshBox, {
      encodeTile: () => 'data:image/png;base64,AA==',
    });
    const prepared = views.map((v) => prepareCameraView(v, [0, 0, 0]));

    let callCount = 0;
    const pipeline = new AutoRigPipeline({
      decodeImage: async () => stripRgba,
      generateJson: async ({prompt}) => {
        callCount++;
        if (prompt.includes('RULES FOR THE DISCOVERED TOPOLOGY')) {
          return JSON.stringify({
            topology_type: 'humanoid',
            creature_class: 'humanoid',
            joints: HUMANOID_TOPOLOGY.joints,
          });
        }
        // Match the current view index (4 orthographic views in sequence).
        const viewIdx = (callCount - 2) % prepared.length;
        const pv = prepared[viewIdx];
        const out: Record<
          string,
          {x: number; y: number; visibility: string; confidence: number}
        > = {};
        for (const [jn, pos] of Object.entries(joints)) {
          const p = projectPoint(pv, pos);
          out[jn] = {
            x: (p.u / pv.width) * 1000,
            y: (p.v / pv.height) * 1000,
            visibility: 'visible',
            confidence: 0.95,
          };
        }
        return JSON.stringify({joints: out});
      },
    });

    const result = await pipeline.rig(null, root, {
      views,
      topology: 'auto',
      concurrency: 1,
    });
    expect(result.rig.bones.length).toBe(19);
    expect(result.animations.defaultClipName).toBe('Walk');
    const action = result.playClip('Walk', 0);
    expect(action).not.toBeNull();
    result.update(0.1);
    result.resetToBindPose();
    result.dispose();
    result.dispose(); // idempotent disposal

    // Verify AbortSignal cancellation exits immediately.
    const ac = new AbortController();
    ac.abort();
    await expect(
      pipeline.rig(null, root, {views, signal: ac.signal})
    ).rejects.toMatchObject({name: 'AbortError'});
  });

  it('normalizes parented XR transforms, locks X-Ray overlay to world bones, and disables XR during offscreen capture', async () => {
    const {root, joints} = createSyntheticHumanoidMesh();
    const localBoxBefore = new THREE.Box3().setFromObject(root);
    const localCenterBefore = localBoxBefore.getCenter(new THREE.Vector3());

    // Mount source mesh inside a positioned & rotated XR viewer parent.
    const xrViewerParent = new THREE.Group();
    xrViewerParent.position.set(0.32, 1.35, -1.2);
    xrViewerParent.rotation.set(0.15, 0.7, -0.1);
    root.rotation.y = 0.85;
    xrViewerParent.add(root);
    xrViewerParent.updateMatrixWorld(true);

    const views = buildSyntheticPerspectiveRing([0, 45, 90, 180, 270, 315]);
    const preds = projectJointsToPredictions(views, joints);

    const pipeline = new AutoRigPipeline();
    const result = await pipeline.rig(null, root, {
      views,
      predictionsByView: preds,
      topology: HUMANOID_TOPOLOGY,
    });

    // Rigged mesh must remain in local origin (not double-translated by xrViewerParent).
    const rigLocalBox = new THREE.Box3().setFromObject(result.rig.rootGroup);
    const rigLocalCenter = rigLocalBox.getCenter(new THREE.Vector3());
    expect(rigLocalCenter.distanceTo(localCenterBefore)).toBeLessThan(0.03);

    // Mount rigged root back inside the translated & rotated XR parent with active turntable spin.
    const rigHolder = new THREE.Group();
    rigHolder.position.set(0.32, 1.35, -1.2);
    rigHolder.rotation.set(0.15, 0.7, -0.1);
    result.rig.rootGroup.rotation.y = 1.1;
    rigHolder.add(result.rig.rootGroup);
    rigHolder.updateMatrixWorld(true);

    result.playClip('Walk', 0);
    result.xrayOverlay!.group.visible = true;
    result.update(0.25);
    rigHolder.updateMatrixWorld(true);

    // Every X-Ray joint sphere world position must match its animated bone world position (0 double-transform).
    const sphereMeshes = result.xrayOverlay!.group.children.filter(
      (c): c is THREE.Mesh =>
        (c as THREE.Mesh).isMesh &&
        (c as THREE.Mesh).geometry.type === 'SphereGeometry'
    );
    expect(sphereMeshes.length).toBe(result.rig.bones.length);
    const sphereWorld = new THREE.Vector3();
    const boneWorld = new THREE.Vector3();
    for (let i = 0; i < result.rig.bones.length; i++) {
      sphereMeshes[i].getWorldPosition(sphereWorld);
      result.rig.bones[i].getWorldPosition(boneWorld);
      expect(sphereWorld.distanceTo(boneWorld)).toBeLessThan(1e-4);
    }

    // Verify captureCalibratedViews preserves parented world transform & toggles renderer.xr.enabled safely.
    const xrEnabledDuringRender: boolean[] = [];
    const renderedCloneCenters: THREE.Vector3[] = [];
    const fakeRenderer = {
      xr: {enabled: true},
      getRenderTarget: () => null,
      setRenderTarget: vi.fn(),
      getClearColor: (c: THREE.Color) => c.setHex(0x000000),
      getClearAlpha: () => 1,
      setClearColor: vi.fn(),
      clear: vi.fn(),
      render: (scene: THREE.Scene) => {
        xrEnabledDuringRender.push(fakeRenderer.xr.enabled);
        const clonedTarget = scene.children.find(
          (ch) => !(ch as THREE.Light).isLight
        )!;
        const b = new THREE.Box3().setFromObject(clonedTarget);
        renderedCloneCenters.push(b.getCenter(new THREE.Vector3()));
      },
      readRenderTargetPixels: vi.fn(),
    };
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation((tag: string) => {
        if (tag === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => ({
              createImageData: (w: number, h: number) => ({
                data: new Uint8ClampedArray(w * h * 4),
              }),
              putImageData: vi.fn(),
            }),
            toDataURL: () => 'data:image/png;base64,AA==',
          } as unknown as HTMLCanvasElement;
        }
        return origCreateElement(tag);
      });

    try {
      const cap = captureCalibratedViews(
        fakeRenderer as unknown as THREE.WebGLRenderer,
        root,
        {width: 32, height: 32, azimuthsDeg: [0, 90], extraAngles: []}
      );
      expect(xrEnabledDuringRender).toEqual([false, false]);
      expect(fakeRenderer.xr.enabled).toBe(true);
      const expectedWorldCenter = new THREE.Vector3(...cap.bbox.center);
      expect(
        expectedWorldCenter.distanceTo(new THREE.Vector3(0.32, 1.35, -1.2))
      ).toBeLessThan(0.1);
      for (const c of renderedCloneCenters) {
        expect(c.distanceTo(expectedWorldCenter)).toBeLessThan(1e-5);
      }
    } finally {
      createSpy.mockRestore();
      result.dispose();
    }
  });

  it('enforces zero ground-plane foot clipping on Humanoid and Dragon clips, preserves Fly hover & exact loop closure, and is invariant to 2.2x XR parent scale', () => {
    // 1. Humanoid Walk / Idle / Wave — strict planted ground contact.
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
    const humanoidAnims = buildProceduralAnimationClips(humanoidRig);

    for (const clip of humanoidAnims.clips) {
      const audit = auditClipGroundContact(humanoidRig, clip);
      expect(audit.minHeight).toBeGreaterThanOrEqual(audit.restGroundY - 1e-4);
      expect(audit.maxPenetration).toBeLessThanOrEqual(1e-4);
      // Planted clips sit flush on restGroundY (neither clipping nor floating).
      expect(audit.maxHoverClearance).toBeLessThanOrEqual(1e-4);

      // Exact frame 0 === frame N loop closure preserved on root position track.
      const rootPos = clip.tracks.find((t) => t.name === 'hips.position')!;
      const last = (rootPos.times.length - 1) * 3;
      expect(Math.abs(rootPos.values[last] - rootPos.values[0])).toBeLessThan(
        1e-6
      );
      expect(
        Math.abs(rootPos.values[last + 1] - rootPos.values[1])
      ).toBeLessThan(1e-6);
      expect(
        Math.abs(rootPos.values[last + 2] - rootPos.values[2])
      ).toBeLessThan(1e-6);
    }

    // 2. Winged Dragon Walk / Idle (planted) & Fly (airborne clamp).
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
    const dragonAnims = buildProceduralAnimationClips(dragonRig);

    for (const name of ['Walk', 'Idle'] as const) {
      const clip = dragonAnims.clipMap[name];
      const audit = auditClipGroundContact(dragonRig, clip);
      expect(audit.minHeight).toBeGreaterThanOrEqual(audit.restGroundY - 1e-4);
      expect(audit.maxPenetration).toBeLessThanOrEqual(1e-4);
      expect(audit.maxHoverClearance).toBeLessThanOrEqual(1e-4);
    }

    const flyClip = dragonAnims.clipMap.Fly;
    const flyAudit = auditClipGroundContact(dragonRig, flyClip);
    expect(flyAudit.minHeight).toBeGreaterThanOrEqual(
      flyAudit.restGroundY - 1e-4
    );
    expect(flyAudit.maxPenetration).toBeLessThanOrEqual(1e-4);
    // Fly uses 'clamp' mode so airborne hover clearance is preserved!
    expect(flyAudit.maxHoverClearance).toBeGreaterThan(0.01);

    // 3. Verify invariance under a 2.2x-scaled, rotated, translated XR parent
    //    AND while live bones are posed mid-stride!
    const rawWalkUnscaled = buildProceduralAnimationClips(dragonRig, {
      enableGroundContact: false,
    }).clipMap.Walk;
    const rawWalkScaled = rawWalkUnscaled.clone();

    const unscaledRes = enforceClipGroundContact(rawWalkUnscaled, dragonRig, {
      mode: 'plant',
    });

    const xrParent = new THREE.Group();
    xrParent.position.set(1.1, -0.35, -1.7);
    xrParent.rotation.set(0.2, 0.85, -0.15);
    xrParent.scale.setScalar(2.2);
    xrParent.add(dragonRig.rootGroup);
    // Intentionally pose bones away from bind pose and skip parent.updateMatrixWorld().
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

    // Live bones restored byte-for-byte after ground-contact pass.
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

    humanoidRig.dispose();
    dragonRig.dispose();
  });
});
