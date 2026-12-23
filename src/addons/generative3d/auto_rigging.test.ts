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
  autoSkinMesh,
  buildOrthoCamerasFromGenerative3D,
  captureCalibratedViews,
  createXRaySkeletonOverlay,
  type CameraViewInput,
  type PredictionsByView,
  type RgbaBuffer,
  type RigSkeletonData,
  type Vec3,
} from './index.js';
import {
  alignSkeletonToMeshSpace,
  buildSkeletonHierarchy,
} from './AutoSkinner.js';
import {
  GeminiHttpError,
  GeminiTimeoutError,
  callGeminiRigClient,
  sanitizeErrorMessage,
  validateGeminiApiEndpoint,
} from './GeminiRigClient.js';
import {
  computeFramingDistance,
  computePerspectiveCameraMatrices,
  projectPointWithMatrix,
  sliceTurnaroundStripToViews,
  threeCameraToProjectionMatrix,
} from './MultiViewCalibration.js';
import {DRAGON_TOPOLOGY, HUMANOID_TOPOLOGY} from './SkeletonSchema.js';
import {
  buildMeshBVH,
  buildSkeletonOnline,
  extractTrianglesFromThreeObject,
  isPointInsideBVH,
  pixelToRay,
  prepareCameraView,
  projectPoint,
  regressKeypointsMultiView,
  regularizeSkeletonSymmetry,
} from './SkeletonTriangulation.js';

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

  it('welds UV seams, removes ObjectSpaceNormalMap, locks chibi head/glasses, and creates a live X-Ray overlay', () => {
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

    const overlay = createXRaySkeletonOverlay(rig);
    expect(overlay.group.children.length).toBeGreaterThan(0);
    overlay.update();
    overlay.dispose();
    rig.dispose();
    dummyNormalTex.dispose();
    objNormalMat.dispose();
  });

  it('generalizes end-to-end to a 37-joint winged dragon with isolated wings and legs', async () => {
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

    rig.dispose();

    // Also verify a single connected welded dragon mesh (connectedComponents === 1)
    // exercises connected-mesh Cleft-Dirichlet diffusion between wings and legs.
    const dPos: number[] = [];
    const dIdx: number[] = [];
    const dAddVert = (x: number, y: number, z: number): number => {
      const idx = dPos.length / 3;
      dPos.push(x, y, z);
      return idx;
    };
    const dAddQuad = (a: number, b: number, c: number, d: number) => {
      dIdx.push(a, b, c, a, c, d);
    };
    const zStops = [-0.1, -0.08, -0.05, -0.01, 0.03, 0.05, 0.08, 0.1];
    const rings: number[][] = [];
    for (const z of zStops) {
      rings.push([
        dAddVert(0.055, 0.045, z),
        dAddVert(0.0, 0.05, z),
        dAddVert(-0.055, 0.045, z),
        dAddVert(-0.055, 0.0, z),
        dAddVert(-0.055, -0.045, z),
        dAddVert(0.0, -0.045, z),
        dAddVert(0.055, -0.045, z),
        dAddVert(0.055, 0.0, z),
      ]);
    }
    const skipFace = new Set<string>();
    skipFace.add('4:7');
    skipFace.add('4:2');
    for (const side of [1, -1] as const) {
      const baseLoop: [number, number, number, number] =
        side > 0
          ? [rings[4][0], rings[5][0], rings[5][7], rings[4][7]]
          : [rings[5][2], rings[4][2], rings[4][3], rings[5][3]];
      let prev = baseLoop;
      for (const xDist of [
        0.072, 0.09, 0.108, 0.126, 0.144, 0.162, 0.18, 0.198, 0.215, 0.23,
      ]) {
        const cur: [number, number, number, number] =
          side > 0
            ? [
                dAddVert(xDist, 0.062, 0.01),
                dAddVert(xDist, 0.062, 0.055),
                dAddVert(xDist, 0.046, 0.055),
                dAddVert(xDist, 0.046, 0.01),
              ]
            : [
                dAddVert(-xDist, 0.062, 0.055),
                dAddVert(-xDist, 0.062, 0.01),
                dAddVert(-xDist, 0.046, 0.01),
                dAddVert(-xDist, 0.046, 0.055),
              ];
        for (let k = 0; k < 4; k++) {
          dAddQuad(prev[k], prev[(k + 1) % 4], cur[(k + 1) % 4], cur[k]);
        }
        prev = cur;
      }
      dAddQuad(prev[0], prev[1], prev[2], prev[3]);
    }
    for (const [rIdx, zMid] of [
      [5, 0.065],
      [1, -0.065],
    ] as const) {
      skipFace.add(`${rIdx}:5`);
      skipFace.add(`${rIdx}:4`);
      for (const side of [1, -1] as const) {
        const baseLoop: [number, number, number, number] =
          side > 0
            ? [
                rings[rIdx][5],
                rings[rIdx + 1][5],
                rings[rIdx + 1][6],
                rings[rIdx][6],
              ]
            : [
                rings[rIdx + 1][4],
                rings[rIdx][4],
                rings[rIdx][5],
                rings[rIdx + 1][5],
              ];
        let prev = baseLoop;
        for (const yVal of [-0.075, -0.105, -0.135, -0.148]) {
          const xIn = side * 0.025;
          const xOut = side * 0.062;
          const cur: [number, number, number, number] =
            side > 0
              ? [
                  dAddVert(xIn, yVal, zMid - 0.018),
                  dAddVert(xIn, yVal, zMid + 0.018),
                  dAddVert(xOut, yVal, zMid + 0.018),
                  dAddVert(xOut, yVal, zMid - 0.018),
                ]
              : [
                  dAddVert(xOut, yVal, zMid + 0.018),
                  dAddVert(xOut, yVal, zMid - 0.018),
                  dAddVert(xIn, yVal, zMid - 0.018),
                  dAddVert(xIn, yVal, zMid + 0.018),
                ];
          for (let k = 0; k < 4; k++) {
            dAddQuad(prev[k], prev[(k + 1) % 4], cur[(k + 1) % 4], cur[k]);
          }
          prev = cur;
        }
        dAddQuad(prev[0], prev[1], prev[2], prev[3]);
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      for (let k = 0; k < 8; k++) {
        if (skipFace.has(`${r}:${k}`)) continue;
        const kn = (k + 1) % 8;
        dAddQuad(rings[r][k], rings[r][kn], rings[r + 1][kn], rings[r + 1][k]);
      }
    }
    const backCenter = dAddVert(0, 0, -0.25);
    const frontCenter = dAddVert(0, 0.065, 0.23);
    for (let k = 0; k < 8; k++) {
      const kn = (k + 1) % 8;
      dIdx.push(backCenter, rings[0][kn], rings[0][k]);
      dIdx.push(
        frontCenter,
        rings[rings.length - 1][k],
        rings[rings.length - 1][kn]
      );
    }
    const connDragonGeo = new THREE.BufferGeometry();
    connDragonGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(dPos, 3)
    );
    connDragonGeo.setIndex(dIdx);
    const connDragonMat = new THREE.MeshStandardMaterial({color: 0xcc3322});
    const connDragonMesh = new THREE.Mesh(connDragonGeo, connDragonMat);
    connDragonMesh.name = 'connected_dragon';
    const connDragonRig = autoSkinMesh(connDragonMesh, skel);
    expect(connDragonRig.diagnostics.connectedComponents).toBe(1);
    const cwPos = connDragonRig.skinnedMesh.geometry.getAttribute('position');
    const cwIdx = connDragonRig.skinnedMesh.geometry.getAttribute('skinIndex');
    const cwW = connDragonRig.skinnedMesh.geometry.getAttribute('skinWeight');
    const cWingLSet = new Set(
      connDragonRig.chains.wing_l.map((bn) =>
        connDragonRig.bones.findIndex((b) => b.name === bn)
      )
    );
    const cForbiddenSet = new Set(
      [
        ...connDragonRig.chains.wing_r,
        ...connDragonRig.chains.back_leg_l,
        ...connDragonRig.chains.back_leg_r,
      ].map((bn) => connDragonRig.bones.findIndex((b) => b.name === bn))
    );
    let cOuter = 0;
    let cWingOwned = 0;
    let cMaxBad = 0;
    for (let i = 0; i < cwPos.count; i++) {
      if (cwPos.getX(i) <= 0.12 || cwPos.getY(i) <= 0.03) continue;
      cOuter++;
      const ids = [cwIdx.getX(i), cwIdx.getY(i), cwIdx.getZ(i), cwIdx.getW(i)];
      const ws = [cwW.getX(i), cwW.getY(i), cwW.getZ(i), cwW.getW(i)];
      let wSum = 0;
      let bSum = 0;
      for (let k = 0; k < 4; k++) {
        if (cWingLSet.has(ids[k])) wSum += ws[k];
        if (cForbiddenSet.has(ids[k])) bSum += ws[k];
      }
      if (wSum > 0.85) cWingOwned++;
      if (bSum > cMaxBad) cMaxBad = bSum;
    }
    expect(cOuter).toBeGreaterThan(10);
    expect(cWingOwned / cOuter).toBeGreaterThan(0.95);
    expect(cMaxBad).toBeLessThan(0.01);
    connDragonRig.dispose();
    connDragonMat.dispose();
  });

  it('runs AutoRigPipeline end-to-end with orthographic strips and AbortSignal cancellation', async () => {
    // Test AutoRigPipeline end-to-end with orthographic turnaround strip + injected Gemini mock.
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
    expect(result.animations.clips).toHaveLength(0);
    expect(result.playClip()).toBeNull();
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

    const qId = new THREE.Quaternion();
    const qArmSwing = new THREE.Quaternion().setFromAxisAngle(
      result.rig.frame.right,
      THREE.MathUtils.degToRad(24)
    );
    const syntheticClip = new THREE.AnimationClip('SyntheticArmSwing', 1.0, [
      new THREE.QuaternionKeyframeTrack(
        'upper_arm_l.quaternion',
        new Float32Array([0, 0.5, 1.0]),
        new Float32Array([
          qId.x,
          qId.y,
          qId.z,
          qId.w,
          qArmSwing.x,
          qArmSwing.y,
          qArmSwing.z,
          qArmSwing.w,
          qId.x,
          qId.y,
          qId.z,
          qId.w,
        ])
      ),
    ]);
    result.animations.clips.push(syntheticClip);
    result.animations.clipMap[syntheticClip.name] = syntheticClip;
    result.animations.defaultClipName = syntheticClip.name;
    expect(result.playClip(syntheticClip.name, 0)).not.toBeNull();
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

  it('generalizes arbitrary non-humanoid topologies (limbless shark, connected 6-legged spider, connected webbed octopus) with zero cross-branch bleed', async () => {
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

    // 1. Limbless Axial Swimmer (Shark — root = 'body_mid', ZERO hips, ZERO legs!)
    const sharkGroup = new THREE.Group();
    sharkGroup.add(makeBox(0.11, 0.1, 0.28, 0, 0, 0, 'body', [4, 4, 8]));
    sharkGroup.add(makeBox(0.03, 0.09, 0.08, 0, 0.085, 0.01, 'dorsal_fin'));
    sharkGroup.add(
      makeBox(0.13, 0.02, 0.07, 0.115, -0.02, 0.04, 'pectoral_l', [6, 2, 4])
    );
    sharkGroup.add(
      makeBox(0.13, 0.02, 0.07, -0.115, -0.02, 0.04, 'pectoral_r', [6, 2, 4])
    );
    sharkGroup.add(makeBox(0.04, 0.12, 0.1, 0, 0, -0.18, 'tail_fluke'));
    const sharkSkel: RigSkeletonData = {
      topology_type: 'swimmer',
      creature_class: 'swimmer',
      symmetry_pairs: [
        ['pectoral_fin_root_l', 'pectoral_fin_root_r'],
        ['pectoral_fin_tip_l', 'pectoral_fin_tip_r'],
      ],
      joints: {
        body_mid: {pos: [0, 0, 0], parent: null, chain: 'trunk'},
        head: {pos: [0, 0, 0.09], parent: 'body_mid', chain: 'head'},
        snout: {pos: [0, 0, 0.135], parent: 'head', chain: 'head'},
        tail_1: {pos: [0, 0, -0.09], parent: 'body_mid', chain: 'tail'},
        tail_2: {pos: [0, 0, -0.16], parent: 'tail_1', chain: 'tail'},
        tail_tip: {pos: [0, 0, -0.22], parent: 'tail_2', chain: 'tail'},
        dorsal_fin_base: {
          pos: [0, 0.05, 0.01],
          parent: 'body_mid',
          chain: 'dorsal_fin',
        },
        dorsal_fin_tip: {
          pos: [0, 0.12, 0.01],
          parent: 'dorsal_fin_base',
          chain: 'dorsal_fin',
        },
        pectoral_fin_root_l: {
          pos: [0.06, -0.02, 0.04],
          parent: 'body_mid',
          chain: 'pectoral_fin_l',
        },
        pectoral_fin_tip_l: {
          pos: [0.17, -0.02, 0.04],
          parent: 'pectoral_fin_root_l',
          chain: 'pectoral_fin_l',
        },
        pectoral_fin_root_r: {
          pos: [-0.06, -0.02, 0.04],
          parent: 'body_mid',
          chain: 'pectoral_fin_r',
        },
        pectoral_fin_tip_r: {
          pos: [-0.17, -0.02, 0.04],
          parent: 'pectoral_fin_root_r',
          chain: 'pectoral_fin_r',
        },
      },
    };
    const sharkRig = autoSkinMesh(sharkGroup, sharkSkel);
    expect(sharkRig.rootBone.name).toBe('body_mid');
    expect(sharkRig.chains.pectoral_fin_l?.length).toBeGreaterThanOrEqual(1);
    expect(sharkRig.chains.pectoral_fin_r?.length).toBeGreaterThanOrEqual(1);
    expect(sharkRig.chains.dorsal_fin?.length).toBeGreaterThanOrEqual(1);
    expect(sharkRig.diagnostics.weights.weightSumMin).toBeCloseTo(1, 4);
    sharkRig.dispose();

    // 2. Single-component connected 6-legged radial spider (thorax + 6 extruded
    //    legs sharing exact boundary vertices -> connectedComponents === 1!).
    const sPos: number[] = [];
    const sIdx: number[] = [];
    const sAddV = (x: number, y: number, z: number): number => {
      const idx = sPos.length / 3;
      sPos.push(x, y, z);
      return idx;
    };
    const sAddQuad = (a: number, b: number, c: number, d: number) => {
      sIdx.push(a, b, c, a, c, d);
    };
    const sZStops = [-0.08, -0.067, -0.043, -0.012, 0.012, 0.043, 0.067, 0.08];
    const sRings: number[][] = [];
    for (const z of sZStops) {
      sRings.push([
        sAddV(0.055, 0.045, z),
        sAddV(-0.055, 0.045, z),
        sAddV(-0.055, -0.015, z),
        sAddV(0.055, -0.015, z),
      ]);
    }
    const legBandSpecs: Array<[string, number, number, number]> = [
      ['front_leg', 5, 0.055, 1],
      ['mid_leg', 3, 0.0, 1],
      ['back_leg', 1, -0.055, 1],
      ['front_leg', 5, 0.055, -1],
      ['mid_leg', 3, 0.0, -1],
      ['back_leg', 1, -0.055, -1],
    ];
    const skipSpiderSide = new Set<string>();
    const spiderJoints: Record<
      string,
      {pos: Vec3; parent: string | null; chain: string}
    > = {
      thorax: {pos: [0, 0.02, 0.01], parent: null, chain: 'trunk'},
      abdomen: {pos: [0, 0.025, -0.06], parent: 'thorax', chain: 'trunk'},
      head: {pos: [0, 0.02, 0.07], parent: 'thorax', chain: 'head'},
    };
    for (const [prefix, rIdx, zOff, sideSign] of legBandSpecs) {
      const s = sideSign > 0 ? 'l' : 'r';
      const chain = `${prefix}_${s}`;
      skipSpiderSide.add(`${rIdx}:${sideSign > 0 ? 3 : 1}`);
      let prev: [number, number, number, number] =
        sideSign > 0
          ? [
              sRings[rIdx][0],
              sRings[rIdx + 1][0],
              sRings[rIdx + 1][3],
              sRings[rIdx][3],
            ]
          : [
              sRings[rIdx + 1][1],
              sRings[rIdx][1],
              sRings[rIdx][2],
              sRings[rIdx + 1][2],
            ];
      for (const [xDist, yMid] of [
        [0.085, 0.0],
        [0.12, -0.012],
        [0.155, -0.022],
        [0.19, -0.03],
      ]) {
        const cur: [number, number, number, number] =
          sideSign > 0
            ? [
                sAddV(xDist, yMid + 0.012, zOff - 0.012),
                sAddV(xDist, yMid + 0.012, zOff + 0.012),
                sAddV(xDist, yMid - 0.012, zOff + 0.012),
                sAddV(xDist, yMid - 0.012, zOff - 0.012),
              ]
            : [
                sAddV(-xDist, yMid + 0.012, zOff + 0.012),
                sAddV(-xDist, yMid + 0.012, zOff - 0.012),
                sAddV(-xDist, yMid - 0.012, zOff - 0.012),
                sAddV(-xDist, yMid - 0.012, zOff + 0.012),
              ];
        for (let k = 0; k < 4; k++) {
          sAddQuad(prev[k], prev[(k + 1) % 4], cur[(k + 1) % 4], cur[k]);
        }
        prev = cur;
      }
      sAddQuad(prev[0], prev[1], prev[2], prev[3]);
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
    for (let r = 0; r < sRings.length - 1; r++) {
      for (let k = 0; k < 4; k++) {
        if (skipSpiderSide.has(`${r}:${k}`)) continue;
        const kn = (k + 1) % 4;
        sAddQuad(
          sRings[r][k],
          sRings[r][kn],
          sRings[r + 1][kn],
          sRings[r + 1][k]
        );
      }
    }
    sAddQuad(sRings[0][0], sRings[0][3], sRings[0][2], sRings[0][1]);
    const lastSR = sRings[sRings.length - 1];
    sAddQuad(lastSR[0], lastSR[1], lastSR[2], lastSR[3]);
    const spiderGeo = new THREE.BufferGeometry();
    spiderGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(sPos, 3)
    );
    spiderGeo.setIndex(sIdx);
    const spiderMesh = new THREE.Mesh(spiderGeo, mat);
    spiderMesh.name = 'connected_spider';

    const spiderRig = autoSkinMesh(spiderMesh, {
      topology_type: 'arthropod_hexapod',
      creature_class: 'arthropod',
      joints: spiderJoints,
    });
    expect(spiderRig.diagnostics.connectedComponents).toBe(1);
    expect(spiderRig.rootBone.name).toBe('thorax');
    expect(spiderRig.chains.front_leg_l?.length).toBeGreaterThanOrEqual(2);
    expect(spiderRig.chains.mid_leg_l?.length).toBeGreaterThanOrEqual(2);
    expect(spiderRig.chains.back_leg_l?.length).toBeGreaterThanOrEqual(2);
    // Verify 0 cross-leg bleed from front_leg_l/back_leg_l/mid_leg_r into outer
    // mid_leg_l vertices on the single connected mesh (Cleft-Dirichlet barrier).
    const otherLegIdxs = new Set(
      [
        ...(spiderRig.chains.front_leg_l ?? []),
        ...(spiderRig.chains.back_leg_l ?? []),
        ...(spiderRig.chains.mid_leg_r ?? []),
      ].map((bn) => spiderRig.bones.findIndex((b) => b.name === bn))
    );
    const spPos = spiderRig.skinnedMesh.geometry.getAttribute('position');
    const si = spiderRig.skinnedMesh.geometry.getAttribute('skinIndex');
    const sw = spiderRig.skinnedMesh.geometry.getAttribute('skinWeight');
    let midLegChecked = 0;
    let maxSpiderBleed = 0;
    for (let i = 0; i < si.count; i++) {
      if (spPos.getX(i) <= 0.08 || Math.abs(spPos.getZ(i)) >= 0.02) continue;
      midLegChecked++;
      const idxs = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)];
      const ws = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)];
      let bleed = 0;
      for (let k = 0; k < 4; k++) if (otherLegIdxs.has(idxs[k])) bleed += ws[k];
      if (bleed > maxSpiderBleed) maxSpiderBleed = bleed;
    }
    expect(midLegChecked).toBeGreaterThan(8);
    expect(maxSpiderBleed).toBeLessThan(0.01);
    spiderRig.dispose();

    // 3. Single-component connected Radial Webbed Cephalopod (Octopus — root =
    //    'mantle_base', unified watertight mesh sharing exact vertices across
    //    mantle, webbed collar skirt, and all 6 radiating tentacles ->
    //    connectedComponents === 1!).
    const posList: number[] = [];
    const idxList: number[] = [];
    const addV = (x: number, y: number, z: number): number => {
      const idx = posList.length / 3;
      posList.push(x, y, z);
      return idx;
    };
    const addQuad = (a: number, b: number, c: number, d: number) => {
      idxList.push(a, b, c, a, c, d);
    };

    const nSectors = 24;
    const ringAt = (radius: number, y: number): number[] => {
      const ring: number[] = [];
      for (let s = 0; s < nSectors; s++) {
        const ang = (s / nSectors) * Math.PI * 2;
        ring.push(addV(Math.cos(ang) * radius, y, Math.sin(ang) * radius));
      }
      return ring;
    };
    const apexIdx = addV(0, 0.12, 0);
    const domeRing1 = ringAt(0.032, 0.105);
    const domeRing2 = ringAt(0.055, 0.06);
    const mantleBaseRing = ringAt(0.055, 0.01);
    const skirtTopRing = ringAt(0.068, 0.002);
    const skirtBotRing = ringAt(0.068, -0.022);
    const underHubIdx = addV(0, -0.022, 0);

    for (let s = 0; s < nSectors; s++) {
      const sn = (s + 1) % nSectors;
      idxList.push(apexIdx, domeRing1[sn], domeRing1[s]);
      addQuad(domeRing1[s], domeRing1[sn], domeRing2[sn], domeRing2[s]);
      addQuad(
        domeRing2[s],
        domeRing2[sn],
        mantleBaseRing[sn],
        mantleBaseRing[s]
      );
      addQuad(
        mantleBaseRing[s],
        mantleBaseRing[sn],
        skirtTopRing[sn],
        skirtTopRing[s]
      );
      idxList.push(underHubIdx, skirtBotRing[s], skirtBotRing[sn]);
    }

    const octoJoints: Record<
      string,
      {pos: Vec3; parent: string | null; chain: string}
    > = {
      mantle_base: {pos: [0, 0.01, 0], parent: null, chain: 'trunk'},
      mantle_top: {pos: [0, 0.115, 0], parent: 'mantle_base', chain: 'trunk'},
    };
    const tentacleSectors = new Set<number>();
    for (let t = 0; t < 6; t++) {
      const s0 = t * 4;
      const s1 = (s0 + 1) % nSectors;
      tentacleSectors.add(s0);
      const ang = ((s0 + 0.5) / nSectors) * Math.PI * 2;
      const cx = Math.cos(ang);
      const cz = Math.sin(ang);
      const tx = -cz;
      const tz = cx;
      const chain = `tentacle_${t + 1}`;

      let prev: [number, number, number, number] = [
        skirtTopRing[s0],
        skirtTopRing[s1],
        skirtBotRing[s1],
        skirtBotRing[s0],
      ];
      for (const [rDist, halfW, halfH] of [
        [0.09, 0.013, 0.012],
        [0.115, 0.012, 0.011],
        [0.14, 0.01, 0.01],
        [0.165, 0.008, 0.008],
        [0.188, 0.006, 0.006],
      ]) {
        const yMid = -0.01;
        const cur: [number, number, number, number] = [
          addV(cx * rDist - tx * halfW, yMid + halfH, cz * rDist - tz * halfW),
          addV(cx * rDist + tx * halfW, yMid + halfH, cz * rDist + tz * halfW),
          addV(cx * rDist + tx * halfW, yMid - halfH, cz * rDist + tz * halfW),
          addV(cx * rDist - tx * halfW, yMid - halfH, cz * rDist - tz * halfW),
        ];
        for (let k = 0; k < 4; k++) {
          addQuad(prev[k], prev[(k + 1) % 4], cur[(k + 1) % 4], cur[k]);
        }
        prev = cur;
      }
      addQuad(prev[0], prev[1], prev[2], prev[3]);

      octoJoints[`tentacle_${t + 1}_base`] = {
        pos: [cx * 0.072, -0.008, cz * 0.072],
        parent: 'mantle_base',
        chain,
      };
      octoJoints[`tentacle_${t + 1}_mid`] = {
        pos: [cx * 0.13, -0.01, cz * 0.13],
        parent: `tentacle_${t + 1}_base`,
        chain,
      };
      octoJoints[`tentacle_${t + 1}_tip`] = {
        pos: [cx * 0.185, -0.01, cz * 0.185],
        parent: `tentacle_${t + 1}_mid`,
        chain,
      };
    }
    for (let s = 0; s < nSectors; s++) {
      if (tentacleSectors.has(s)) continue;
      const sn = (s + 1) % nSectors;
      addQuad(
        skirtTopRing[s],
        skirtTopRing[sn],
        skirtBotRing[sn],
        skirtBotRing[s]
      );
    }

    const webbedOctoGeo = new THREE.BufferGeometry();
    webbedOctoGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(posList, 3)
    );
    webbedOctoGeo.setIndex(idxList);
    const octoMesh = new THREE.Mesh(webbedOctoGeo, mat);
    octoMesh.name = 'webbed_octopus';
    const octoGroup = new THREE.Group();
    octoGroup.add(octoMesh);

    const octoRig = autoSkinMesh(octoGroup, {
      topology_type: 'cephalopod_radial',
      creature_class: 'cephalopod',
      symmetry_pairs: [],
      joints: octoJoints,
    });
    expect(octoRig.diagnostics.connectedComponents).toBe(1);
    expect(octoRig.rootBone.name).toBe('mantle_base');
    for (let t = 1; t <= 6; t++) {
      expect(octoRig.chains[`tentacle_${t}`]?.length).toBeGreaterThanOrEqual(2);
    }
    // Verify BOTH:
    //  (a) 0 direct cross-tentacle bleed on tentacle vertices, AND
    //  (b) max single-edge L1 weight jump <= 1.2 (Cleft-Dirichlet eliminates L1=2.0 slits!).
    const octoSkinned = octoRig.skinnedMesh;
    const tsi = octoSkinned.geometry.getAttribute('skinIndex');
    const tsw = octoSkinned.geometry.getAttribute('skinWeight');
    const octoPos = octoSkinned.geometry.getAttribute('position');
    const tentSets = [1, 2, 3, 4, 5, 6].map(
      (t) =>
        new Set(
          (octoRig.chains[`tentacle_${t}`] ?? []).map((bn) =>
            octoRig.bones.findIndex((b) => b.name === bn)
          )
        )
    );
    let maxDirectCrossTent = 0;
    for (let i = 0; i < tsi.count; i++) {
      const ids = [tsi.getX(i), tsi.getY(i), tsi.getZ(i), tsi.getW(i)];
      const ws = [tsw.getX(i), tsw.getY(i), tsw.getZ(i), tsw.getW(i)];
      const activeTents: number[] = [];
      for (let ti = 0; ti < tentSets.length; ti++) {
        let sumT = 0;
        for (let k = 0; k < 4; k++) if (tentSets[ti].has(ids[k])) sumT += ws[k];
        if (sumT > 0.01) activeTents.push(ti);
      }
      if (activeTents.length > 1) maxDirectCrossTent++;
    }
    expect(maxDirectCrossTent).toBe(0);

    const nBonesOcto = octoRig.bones.length;
    const getWeightVec = (vi: number) => {
      const out = new Float32Array(nBonesOcto);
      const ids = [tsi.getX(vi), tsi.getY(vi), tsi.getZ(vi), tsi.getW(vi)];
      const ws = [tsw.getX(vi), tsw.getY(vi), tsw.getZ(vi), tsw.getW(vi)];
      for (let k = 0; k < 4; k++) out[ids[k]] += ws[k];
      return out;
    };
    let maxEdgeL1 = 0;
    const octoIdx = octoSkinned.geometry.getIndex()!;
    for (let i = 0; i < octoIdx.count; i += 3) {
      const a = octoIdx.getX(i);
      const b = octoIdx.getX(i + 1);
      const c = octoIdx.getX(i + 2);
      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const wu = getWeightVec(u);
        const wv = getWeightVec(v);
        let l1 = 0;
        for (let bi = 0; bi < nBonesOcto; bi++) l1 += Math.abs(wu[bi] - wv[bi]);
        if (l1 > maxEdgeL1) maxEdgeL1 = l1;
      }
    }
    expect(maxEdgeL1).toBeLessThanOrEqual(1.2);
    expect(octoPos.count).toBeGreaterThan(100);
    octoRig.dispose();
    mat.dispose();
  });

  it('keeps flat horizontal quadruped skeletons (e.g. alligator with head.y === hips.y) horizontal along Z without 90° Z-to-Y rotation', () => {
    const mat = new THREE.MeshStandardMaterial({color: 0x3a6b35});
    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      name: string
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d, 3, 2, 4);
      geo.translate(x, y, z);
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      return m;
    };

    // Long, low-slung alligator mesh along Z (height 0.08m, length 0.44m).
    const gatorGroup = new THREE.Group();
    gatorGroup.add(addBox(0.11, 0.06, 0.2, 0, 0.0, 0.0, 'body'));
    gatorGroup.add(addBox(0.08, 0.045, 0.12, 0, 0.0, 0.16, 'head'));
    gatorGroup.add(addBox(0.055, 0.04, 0.16, 0, 0.0, -0.18, 'tail'));
    gatorGroup.add(addBox(0.035, 0.055, 0.035, 0.065, -0.02, 0.07, 'fl'));
    gatorGroup.add(addBox(0.035, 0.055, 0.035, -0.065, -0.02, 0.07, 'fr'));
    gatorGroup.add(addBox(0.035, 0.055, 0.035, 0.065, -0.02, -0.07, 'bl'));
    gatorGroup.add(addBox(0.035, 0.055, 0.035, -0.065, -0.02, -0.07, 'br'));

    // Every spine/head/tail joint sits at exact y = 0.0 (head.y === hips.y!).
    const gatorJoints: Record<
      string,
      {pos: Vec3; parent: string | null; chain: string}
    > = {
      hips: {pos: [0, 0.0, -0.06], parent: null, chain: 'trunk'},
      spine: {pos: [0, 0.0, 0.01], parent: 'hips', chain: 'trunk'},
      chest: {pos: [0, 0.0, 0.08], parent: 'spine', chain: 'trunk'},
      head: {pos: [0, 0.0, 0.14], parent: 'chest', chain: 'head'},
      snout: {pos: [0, 0.0, 0.21], parent: 'head', chain: 'head'},
      tail_1: {pos: [0, 0.0, -0.12], parent: 'hips', chain: 'tail'},
      tail_2: {pos: [0, 0.0, -0.19], parent: 'tail_1', chain: 'tail'},
      tail_tip: {pos: [0, 0.0, -0.25], parent: 'tail_2', chain: 'tail'},
      front_upper_leg_l: {
        pos: [0.055, -0.005, 0.07],
        parent: 'chest',
        chain: 'front_leg_l',
      },
      front_foot_l: {
        pos: [0.065, -0.042, 0.07],
        parent: 'front_upper_leg_l',
        chain: 'front_leg_l',
      },
      front_upper_leg_r: {
        pos: [-0.055, -0.005, 0.07],
        parent: 'chest',
        chain: 'front_leg_r',
      },
      front_foot_r: {
        pos: [-0.065, -0.042, 0.07],
        parent: 'front_upper_leg_r',
        chain: 'front_leg_r',
      },
      back_upper_leg_l: {
        pos: [0.055, -0.005, -0.07],
        parent: 'hips',
        chain: 'back_leg_l',
      },
      back_foot_l: {
        pos: [0.065, -0.042, -0.07],
        parent: 'back_upper_leg_l',
        chain: 'back_leg_l',
      },
      back_upper_leg_r: {
        pos: [-0.055, -0.005, -0.07],
        parent: 'hips',
        chain: 'back_leg_r',
      },
      back_foot_r: {
        pos: [-0.065, -0.042, -0.07],
        parent: 'back_upper_leg_r',
        chain: 'back_leg_r',
      },
    };

    const gatorBox = new THREE.Box3().setFromObject(gatorGroup);
    const rawVecJoints = Object.fromEntries(
      Object.entries(gatorJoints).map(([k, v]) => [
        k,
        new THREE.Vector3(...v.pos),
      ])
    );

    // 1. Direct alignSkeletonToMeshSpace check with explicit gltf_y_up AND
    //    with empty/unknown coordinate-system metadata.
    const explicitAligned = alignSkeletonToMeshSpace(
      rawVecJoints,
      {csName: 'gltf_y_up', upAxis: '+Y'},
      gatorBox
    );
    expect(explicitAligned.diagnostics.chosenTransform).toBe(
      'identity_three_y_up'
    );
    expect(explicitAligned.joints.snout.z).toBeCloseTo(0.21, 5);
    expect(explicitAligned.joints.snout.y).toBeCloseTo(0.0, 5);

    const unknownAligned = alignSkeletonToMeshSpace(
      rawVecJoints,
      {csName: '', upAxis: ''},
      gatorBox
    );
    expect(unknownAligned.diagnostics.chosenTransform).toBe(
      'auto_identity_three_y_up'
    );
    expect(unknownAligned.joints.snout.z).toBeCloseTo(0.21, 5);
    expect(unknownAligned.joints.snout.y).toBeCloseTo(0.0, 5);

    // 2. Full autoSkinMesh check for BOTH explicit gltf_y_up AND omitted CS.
    for (const cs of ['gltf_y_up', undefined] as const) {
      const skel: RigSkeletonData = {
        topology_type: 'quadruped',
        ...(cs ? {coordinate_system: cs} : {}),
        joints: gatorJoints,
      };
      const rig = autoSkinMesh(gatorGroup, skel);
      expect(rig.diagnostics.coordinateAlignment.chosenTransform).toBe(
        cs ? 'identity_three_y_up' : 'auto_identity_three_y_up'
      );
      rig.rootGroup.updateMatrixWorld(true);
      const headPos = new THREE.Vector3();
      const tailPos = new THREE.Vector3();
      rig.boneMap.get('head')!.getWorldPosition(headPos);
      rig.boneMap.get('tail_2')!.getWorldPosition(tailPos);
      // Spine/head/tail must remain horizontal along Z (never rotated 90° vertical!).
      expect(Math.abs(headPos.y)).toBeLessThan(0.01);
      expect(Math.abs(tailPos.y)).toBeLessThan(0.01);
      expect(headPos.z).toBeGreaterThan(0.1);
      expect(tailPos.z).toBeLessThan(-0.15);
      // Every bone world position must stay inside the flat alligator Y band.
      const wp = new THREE.Vector3();
      for (const b of rig.bones) {
        b.getWorldPosition(wp);
        expect(wp.y).toBeGreaterThanOrEqual(gatorBox.min.y - 0.01);
        expect(wp.y).toBeLessThanOrEqual(gatorBox.max.y + 0.01);
      }
      rig.dispose();
    }

    mat.dispose();
  });

  it('blends left and right joints symmetrically in regularizeSkeletonSymmetry without biasing toward left', () => {
    const basePositions: Record<string, Vec3> = {
      hips: [0, 0, 0],
      upper_arm_l: [0.1, 0.2, 0.0],
      upper_arm_r: [-0.08, 0.22, 0.02],
    };
    const {positions: res} = regularizeSkeletonSymmetry(basePositions, {
      topology: HUMANOID_TOPOLOGY,
      bboxMin: [-0.2, -0.2, -0.2],
      bboxMax: [0.2, 0.3, 0.2],
      bilateralStrength: 0.5,
      midlineStrength: 1.0,
    });
    expect(res.upper_arm_l[0]).toBeCloseTo(0.095, 6);
    expect(res.upper_arm_l[1]).toBeCloseTo(0.205, 6);
    expect(res.upper_arm_l[2]).toBeCloseTo(0.005, 6);
    expect(res.upper_arm_r[0]).toBeCloseTo(-0.085, 6);
    expect(res.upper_arm_r[1]).toBeCloseTo(0.215, 6);
    expect(res.upper_arm_r[2]).toBeCloseTo(0.015, 6);

    const {positions: tiny} = regularizeSkeletonSymmetry(basePositions, {
      topology: HUMANOID_TOPOLOGY,
      bboxMin: [-0.2, -0.2, -0.2],
      bboxMax: [0.2, 0.3, 0.2],
      bilateralStrength: 0.01,
    });
    expect(tiny.upper_arm_r[0]).toBeCloseTo(-0.0801, 5);
    expect(tiny.upper_arm_r[1]).toBeCloseTo(0.2199, 5);
  });

  it('reverses triangle winding on negative-determinant mirrored meshes and guards empty/cyclic skeletons', () => {
    const mat = new THREE.MeshStandardMaterial({color: 0x88aacc});
    const mirroredBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.24, 0.12, 2, 2, 2),
      mat
    );
    mirroredBox.scale.set(-1, 1, 1);
    mirroredBox.updateMatrixWorld(true);
    expect(mirroredBox.matrixWorld.determinant()).toBeLessThan(0);

    const rig = autoSkinMesh(mirroredBox, {
      topology_type: 'creature',
      joints: {
        hips: {pos: [0, -0.06, 0], parent: null, chain: 'trunk'},
        chest: {pos: [0, 0.06, 0], parent: 'hips', chain: 'trunk'},
      },
    });
    const pos = rig.skinnedMesh.geometry.getAttribute('position');
    const idx = rig.skinnedMesh.geometry.getIndex()!;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const cross = new THREE.Vector3();
    let signedVol6 = 0;
    for (let i = 0; i < idx.count; i += 3) {
      a.fromBufferAttribute(pos, idx.getX(i));
      b.fromBufferAttribute(pos, idx.getX(i + 1));
      c.fromBufferAttribute(pos, idx.getX(i + 2));
      cross.crossVectors(b, c);
      signedVol6 += a.dot(cross);
    }
    expect(signedVol6 / 6).toBeGreaterThan(0.003);
    rig.dispose();
    mat.dispose();

    const dummyFrame = {
      up: new THREE.Vector3(0, 1, 0),
      left: new THREE.Vector3(1, 0, 0),
      right: new THREE.Vector3(-1, 0, 0),
      forward: new THREE.Vector3(0, 0, 1),
      toeForwardDot: null,
    };
    expect(() => buildSkeletonHierarchy({}, {}, dummyFrame, 0.4)).toThrow(
      /zero joints/i
    );

    const cyclic = buildSkeletonHierarchy(
      {
        hips: new THREE.Vector3(0, 0, 0),
        cyc_a: new THREE.Vector3(0.05, 0.05, 0),
        cyc_b: new THREE.Vector3(0.1, 0.05, 0),
      },
      {
        hips: {
          rawName: 'hips',
          parent: null,
          chain: 'trunk',
          side: 'midline',
          isSurfaceTip: false,
          isThinStructure: false,
        },
        cyc_a: {
          rawName: 'cyc_a',
          parent: 'cyc_b',
          chain: 'arm_l',
          side: 'l',
          isSurfaceTip: false,
          isThinStructure: false,
        },
        cyc_b: {
          rawName: 'cyc_b',
          parent: 'cyc_a',
          chain: 'arm_l',
          side: 'l',
          isSurfaceTip: false,
          isThinStructure: false,
        },
      },
      dummyFrame,
      0.4
    );
    expect(cyclic.rootBone.name).toBe('hips');
    expect(cyclic.bones).toHaveLength(3);
    const reachable = new Set<string>();
    cyclic.rootBone.traverse((obj) => reachable.add(obj.name));
    expect(reachable.has('hips')).toBe(true);
    expect(reachable.has('cyc_a')).toBe(true);
    expect(reachable.has('cyc_b')).toBe(true);
  });

  it('keeps rotated unit-cube corners inside NDC [-1, 1] on square and portrait aspect ratios via computeFramingDistance', () => {
    const half = 0.5;
    const radius = Math.hypot(half, half, half);
    const corners: THREE.Vector3[] = [];
    for (const sx of [-half, half]) {
      for (const sy of [-half, half]) {
        for (const sz of [-half, half]) {
          corners.push(new THREE.Vector3(sx, sy, sz));
        }
      }
    }

    for (const [width, height] of [
      [512, 512],
      [360, 640],
      [640, 360],
    ] as const) {
      const fovDeg = 36;
      const fillFraction = 0.78;
      const dist = computeFramingDistance(
        radius,
        fovDeg,
        width / height,
        fillFraction
      );
      const cam = new THREE.PerspectiveCamera(
        fovDeg,
        width / height,
        dist * 0.05,
        dist * 10
      );
      const az = THREE.MathUtils.degToRad(45);
      const el = THREE.MathUtils.degToRad(25);
      cam.position.set(
        dist * Math.cos(el) * Math.sin(az),
        dist * Math.sin(el),
        dist * Math.cos(el) * Math.cos(az)
      );
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();

      let maxNdc = 0;
      for (const corner of corners) {
        const ndc = corner.clone().project(cam);
        maxNdc = Math.max(maxNdc, Math.abs(ndc.x), Math.abs(ndc.y));
      }
      expect(maxNdc).toBeLessThanOrEqual(1.0);
    }
  });

  it('resets action weight and timeScale in playClip() and stops all prior actions when fadeSeconds <= 0', async () => {
    const {root, joints} = createSyntheticHumanoidMesh();
    const views = buildSyntheticPerspectiveRing([0, 90, 180, 270]);
    const preds = projectJointsToPredictions(views, joints);
    const result = await new AutoRigPipeline().rig(null, root, {
      views,
      predictionsByView: preds,
      topology: HUMANOID_TOPOLOGY,
    });

    const times = new Float32Array([0, 1]);
    const q0 = new THREE.Quaternion();
    const q1 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      0.4
    );
    const clipA = new THREE.AnimationClip('ClipA', 1, [
      new THREE.QuaternionKeyframeTrack(
        'upper_arm_l.quaternion',
        times,
        new Float32Array([q0.x, q0.y, q0.z, q0.w, q1.x, q1.y, q1.z, q1.w])
      ),
    ]);
    const clipB = new THREE.AnimationClip('ClipB', 1, [
      new THREE.QuaternionKeyframeTrack(
        'upper_arm_r.quaternion',
        times,
        new Float32Array([q0.x, q0.y, q0.z, q0.w, q1.x, q1.y, q1.z, q1.w])
      ),
    ]);
    result.animations.clips.push(clipA, clipB);
    result.animations.clipMap.ClipA = clipA;
    result.animations.clipMap.ClipB = clipB;

    const actA = result.playClip('ClipA', 0)!;
    const actB = result.playClip('ClipB', 0.2)!;
    result.update(0.3);
    expect(actA.getEffectiveWeight()).toBeCloseTo(0, 4);
    expect(actB.getEffectiveWeight()).toBeCloseTo(1, 4);

    const replayedA = result.playClip('ClipA', 0)!;
    expect(replayedA.getEffectiveWeight()).toBe(1);
    expect(replayedA.getEffectiveTimeScale()).toBe(1);
    expect(actB.isRunning()).toBe(false);
    result.dispose();
  });

  it('routes GeminiRigClient through xb.AI with thinkingLevel, validates apiEndpoint/keyless proxy, redacts before slicing, skips 4xx retries, and aborts sibling view requests on failure', async () => {
    const mockQuery = vi.fn().mockResolvedValue({
      text: '{"ok":true}',
      usage: {promptTokenCount: 10, candidatesTokenCount: 5},
    });
    const fakeAi = {
      isAvailable: () => true,
      options: {
        enabled: true,
        model: 'gemini',
        gemini: {enabled: true, apiKey: 'AIzaShouldNotBeReadDirectly12345'},
      },
      query: mockQuery,
    } as unknown as AI;
    const res = await callGeminiRigClient({
      ai: fakeAi,
      model: 'gemini-4-neon',
      prompt: 'test',
      responseMimeType: 'application/json',
      thinkingLevel: 'low',
      temperature: 0,
    });
    expect(res.backend).toBe('ai');
    expect(res.text).toBe('{"ok":true}');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'multiPart',
        model: 'gemini-4-neon',
        responseMimeType: 'application/json',
        thinkingLevel: 'low',
        temperature: 0,
        useExponentialBackoff: false,
      })
    );

    const disabledAi = {
      isAvailable: () => true,
      options: {enabled: false, model: 'gemini', gemini: {enabled: true}},
      query: vi.fn(),
    } as unknown as AI;
    await expect(
      callGeminiRigClient({ai: disabledAi, model: 'gemini-4-neon', prompt: 'x'})
    ).rejects.toThrow(/Gemini AI/);

    const openAi = {
      isAvailable: () => true,
      options: {enabled: true, model: 'openai', gemini: {enabled: true}},
      query: vi.fn(),
    } as unknown as AI;
    await expect(
      callGeminiRigClient({ai: openAi, model: 'gemini-4-neon', prompt: 'x'})
    ).rejects.toThrow(/Gemini AI/);

    expect(() =>
      validateGeminiApiEndpoint('https://evil.example.com/v1beta/models', true)
    ).toThrow(/untrusted apiEndpoint/i);
    const proxyFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{content: {parts: [{text: '{"proxied":true}'}]}}],
      }),
    });
    const proxyRes = await callGeminiRigClient({
      apiEndpoint: 'https://proxy.example.com/v1beta/models',
      fetchImpl: proxyFetch as unknown as typeof fetch,
      model: 'gemini-4-neon',
      prompt: 'hi',
      thinkingLevel: 'low',
    });
    expect(proxyRes.backend).toBe('rest');
    expect(proxyRes.text).toBe('{"proxied":true}');
    const [, proxyInit] = proxyFetch.mock.calls[0];
    expect(
      (proxyInit.headers as Record<string, string>)['x-goog-api-key']
    ).toBeUndefined();

    const secretKey = 'AIzaSyTestSecretKeyStraddling300BoundaryXYZ';
    const paddedBody = `${'x'.repeat(290)}${secretKey} timeout network fetch error`;
    const bad400Fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => paddedBody,
    });
    let caught400: unknown = null;
    try {
      await callGeminiRigClient({
        apiKey: secretKey,
        fetchImpl: bad400Fetch as unknown as typeof fetch,
        model: 'gemini-4-neon',
        prompt: 'hi',
        maxRetries: 2,
        retryBaseDelayMs: 1,
      });
    } catch (err) {
      caught400 = err;
    }
    expect(caught400).toBeInstanceOf(GeminiHttpError);
    expect((caught400 as Error).message).not.toContain('AIzaSy');
    expect((caught400 as Error).message).toContain('[REDACTED]');
    expect(bad400Fetch).toHaveBeenCalledTimes(1);

    expect(sanitizeErrorMessage(`leak ${secretKey}`, secretKey)).not.toContain(
      'AIzaSy'
    );

    const hangingFetch = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener('abort', () =>
            rej(new DOMException('Aborted', 'AbortError'))
          );
        })
    );
    await expect(
      callGeminiRigClient({
        apiKey: secretKey,
        fetchImpl: hangingFetch as unknown as typeof fetch,
        model: 'gemini-4-neon',
        prompt: 'hi',
        timeoutMs: 15,
        maxRetries: 0,
      })
    ).rejects.toBeInstanceOf(GeminiTimeoutError);

    const siblingSignals: AbortSignal[] = [];
    const views = buildSyntheticPerspectiveRing([0, 90, 180, 270]).map((v) =>
      prepareCameraView(v, [0, 0, 0])
    );
    let callIdx = 0;
    await expect(
      regressKeypointsMultiView(views, {
        topology: HUMANOID_TOPOLOGY,
        concurrency: 4,
        generateJson: async ({signal}) => {
          const idx = callIdx++;
          if (signal) siblingSignals.push(signal);
          if (idx === 0) {
            throw new Error('view 0 boom');
          }
          return await new Promise<string>((_res, rej) => {
            signal?.addEventListener('abort', () =>
              rej(new DOMException('Aborted sibling', 'AbortError'))
            );
          });
        },
      })
    ).rejects.toThrow('view 0 boom');
    expect(siblingSignals.length).toBeGreaterThanOrEqual(2);
    expect(siblingSignals.every((s) => s.aborted)).toBe(true);
  });
});
