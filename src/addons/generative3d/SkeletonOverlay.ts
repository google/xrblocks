/**
 * Live color-coded 3D X-Ray skeleton overlay synchronized to a Three.js
 * `Skeleton` in local bone space (safe under arbitrary parent XR transforms).
 */

import * as THREE from 'three';

import type {RiggedMeshResult, XRaySkeletonOverlay} from './RiggingTypes.js';

const RADIAL_PALETTE = [
  0x18c8ff, 0xff7718, 0xa855f7, 0x38bdf8, 0xf59e0b, 0xec4899, 0x14b8a6,
  0xf97316,
];

/**
 * Creates a live color-coded 3D X-Ray skeleton overlay synchronized to
 * `rigResult.skeleton`. Call `overlay.update()` each frame after
 * `mixer.update(dt)`.
 *
 * Colors: green = trunk/neck/head, magenta = tail, cyan = anatomical left,
 * orange = anatomical right, distinct radial hues = numbered tentacles/fins,
 * yellow = joints.
 */
export function createXRaySkeletonOverlay(
  rigResult: RiggedMeshResult
): XRaySkeletonOverlay {
  const {boneMap, boneSegments, proportions} = rigResult;
  const h = proportions.charExtent || proportions.charHeight || 0.42;
  const rJoint = h * 0.015;
  const rBone = h * 0.007;

  const makeMat = (color: number, opacity = 0.95) =>
    new THREE.MeshBasicMaterial({
      color,
      depthTest: false,
      transparent: true,
      opacity,
    });

  const matMid = makeMat(0x22ff66);
  const matTail = makeMat(0xe879f9);
  const matLeft = makeMat(0x18c8ff);
  const matRight = makeMat(0xff7718);
  const matJoint = makeMat(0xfff038, 1.0);
  const extraMats = new Map<number, THREE.MeshBasicMaterial>();

  const getRadialMat = (idx: number): THREE.MeshBasicMaterial => {
    const color = RADIAL_PALETTE[idx % RADIAL_PALETTE.length];
    let m = extraMats.get(color);
    if (!m) {
      m = makeMat(color);
      extraMats.set(color, m);
    }
    return m;
  };

  const sphereGeo = new THREE.SphereGeometry(rJoint, 12, 8);
  const cylGeo = new THREE.CylinderGeometry(rBone, rBone, 1.0, 8);

  const group = new THREE.Group();
  group.name = 'XRaySkeletonOverlay';
  group.renderOrder = 999;

  interface OverlayItem {
    bone: THREE.Bone;
    jointMesh: THREE.Mesh;
    tubes: Array<{localTail: THREE.Vector3; boneMesh: THREE.Mesh}>;
  }

  const items: OverlayItem[] = [];
  for (const seg of boneSegments) {
    const bone = boneMap.get(seg.name);
    if (!bone) continue;
    const ch = String(seg.chain ?? '');
    let mat: THREE.MeshBasicMaterial;
    if (seg.name.endsWith('_l') || ch.endsWith('_l')) {
      mat = matLeft;
    } else if (seg.name.endsWith('_r') || ch.endsWith('_r')) {
      mat = matRight;
    } else if (ch === 'tail') {
      mat = matTail;
    } else {
      const numMatch = ch.match(/(\d+)/);
      mat = numMatch ? getRadialMat(Number(numMatch[1])) : matMid;
    }

    const jointMesh = new THREE.Mesh(sphereGeo, matJoint);
    jointMesh.renderOrder = 1000;
    group.add(jointMesh);

    const segList =
      seg.segments && seg.segments.length > 0
        ? seg.segments
        : ([[seg.head, seg.tail]] as Array<[THREE.Vector3, THREE.Vector3]>);
    const tubes: Array<{localTail: THREE.Vector3; boneMesh: THREE.Mesh}> = [];
    for (const [sHead, sTail] of segList) {
      const localTail = sTail.clone().sub(sHead);
      const boneMesh = new THREE.Mesh(cylGeo, mat);
      boneMesh.renderOrder = 999;
      group.add(boneMesh);
      tubes.push({localTail, boneMesh});
    }
    items.push({bone, jointMesh, tubes});
  }

  const invGroupWorld = new THREE.Matrix4();
  const boneToGroup = new THREE.Matrix4();
  const pHead = new THREE.Vector3();
  const pTail = new THREE.Vector3();
  const vec = new THREE.Vector3();
  const upY = new THREE.Vector3(0, 1, 0);

  const update = (): void => {
    group.updateWorldMatrix(true, false);
    invGroupWorld.copy(group.matrixWorld).invert();
    for (const item of items) {
      item.bone.updateWorldMatrix(true, false);
      boneToGroup.multiplyMatrices(invGroupWorld, item.bone.matrixWorld);
      pHead.set(0, 0, 0).applyMatrix4(boneToGroup);
      item.jointMesh.position.copy(pHead);
      for (const t of item.tubes) {
        pTail.copy(t.localTail).applyMatrix4(boneToGroup);
        vec.subVectors(pTail, pHead);
        const len = Math.max(vec.length(), 1e-4);
        t.boneMesh.position.copy(pHead).addScaledVector(vec, 0.5);
        t.boneMesh.scale.set(1, len, 1);
        t.boneMesh.quaternion.setFromUnitVectors(upY, vec.divideScalar(len));
      }
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    sphereGeo.dispose();
    cylGeo.dispose();
    matMid.dispose();
    matTail.dispose();
    matLeft.dispose();
    matRight.dispose();
    matJoint.dispose();
    for (const m of extraMats.values()) m.dispose();
    extraMats.clear();
  };

  update();
  return {group, update, dispose};
}
