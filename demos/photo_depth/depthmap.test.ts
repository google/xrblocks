import * as THREE from 'three';
import {describe, expect, it} from 'vitest';

import {intrinsicsToProjectionMatrix} from '../../src/camera/CameraParameterUtils';
import {
  HYPERSIM_HFOV_DEG,
  buildDepthMap,
  canonicalDepthScale,
  depthMapToCloud,
  depthRange,
  disposeObject,
  horizontalFov,
  intrinsicsFromFov,
  intrinsicsFromProjection,
  intrinsicsToLetterbox,
  unprojectPixel,
} from './depthmap.js';
import {DEPTH_SIZE, letterboxParams} from './depthmodel.js';
import {PLANE, cameraPose, makeScene, planeDepth} from './testScenes';

// The Galaxy XR / Quest 3 camera model (1280×720, ~77° horizontal FOV)
// mapped onto the 518² model grid.
const DEVICE_K = {fx: 800, fy: 800, cx: 640, cy: 360};
const LETTERBOX = letterboxParams(1280, 720);
const K518 = intrinsicsToLetterbox(DEVICE_K, LETTERBOX);

/** A desk-like scene: a floor seen from 1.4 m, pitched 35° down. */
function floorScene() {
  const pose = cameraPose(new THREE.Vector3(0, 1.4, 0), -0.6);
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const depthAt = planeDepth(K518, pose, floor);
  const valid = new Uint8Array(PLANE);
  for (let y = LETTERBOX.offY; y < LETTERBOX.offY + LETTERBOX.drawH; y++) {
    for (let x = 0; x < DEPTH_SIZE; x++) valid[y * DEPTH_SIZE + x] = 1;
  }
  return makeScene({
    depthAt: (px, py) => (valid[py * DEPTH_SIZE + px] ? depthAt(px, py) : 0),
    valid,
  });
}

describe('intrinsics', () => {
  it('round-trips through the SDK projection matrix', () => {
    const K = [800, 0, 640, 0, 810, 350, 0, 0, 1];
    const projection = intrinsicsToProjectionMatrix(
      K,
      1280,
      720,
      0.1,
      1000,
      new THREE.Matrix4()
    );
    const back = intrinsicsFromProjection(projection, 1280, 720);
    expect(back.fx).toBeCloseTo(800, 6);
    expect(back.fy).toBeCloseTo(810, 6);
    expect(back.cx).toBeCloseTo(640, 6);
    expect(back.cy).toBeCloseTo(350, 6);
  });

  it('maps a 16:9 camera onto the letterboxed grid', () => {
    expect(LETTERBOX).toMatchObject({
      drawW: 518,
      drawH: 291,
      offX: 0,
      offY: 113,
    });
    expect(K518.fx).toBeCloseTo((800 * 518) / 1280, 6);
    expect(K518.fy).toBeCloseTo((800 * 291) / 720, 6);
    expect(K518.cx).toBeCloseTo(259, 6);
    expect(K518.cy).toBeCloseTo(113 + 291 / 2, 6);
  });

  it('letterboxes portrait and square photos', () => {
    expect(letterboxParams(720, 1280)).toMatchObject({
      drawW: 291,
      drawH: 518,
      offX: 113,
      offY: 0,
    });
    expect(letterboxParams(512, 512)).toMatchObject({
      drawW: 518,
      drawH: 518,
      offX: 0,
      offY: 0,
    });
  });

  it('converts between focal length and field of view', () => {
    expect(horizontalFov(800, 1280)).toBeCloseTo(77.32, 2);
    const K = intrinsicsFromFov(90, 518, 518);
    expect(K.fx).toBeCloseTo(259, 6);
    expect(K.cx).toBe(259);
  });

  it('scales Hypersim-canonical depth to the capturing camera focal length', () => {
    const k60 = intrinsicsFromFov(HYPERSIM_HFOV_DEG, DEPTH_SIZE, DEPTH_SIZE);
    const k75 = intrinsicsFromFov(75, DEPTH_SIZE, DEPTH_SIZE);
    const k90 = intrinsicsFromFov(90, DEPTH_SIZE, DEPTH_SIZE);
    expect(canonicalDepthScale(k60)).toBeCloseTo(1, 6);
    expect(canonicalDepthScale(k75)).toBeCloseTo(
      Math.tan(THREE.MathUtils.degToRad(30)) /
        Math.tan(THREE.MathUtils.degToRad(37.5)),
      5
    );
    expect(canonicalDepthScale(k90)).toBeCloseTo(
      Math.tan(THREE.MathUtils.degToRad(30)) /
        Math.tan(THREE.MathUtils.degToRad(45)),
      5
    );
    // 16:9 headset camera (~77.3 deg hFOV) scales down proportionally.
    expect(canonicalDepthScale(K518)).toBeCloseTo(0.721, 3);
  });
});

describe('buildDepthMap', () => {
  it('produces metric planar depth and drops padding, rim and non-positive pixels', () => {
    const scene = floorScene();
    const zeroed = (LETTERBOX.offY + 100) * DEPTH_SIZE + 200;
    scene.depth[zeroed] = 0;
    const map = buildDepthMap(scene, K518, 1);
    expect(map).toMatchObject({width: DEPTH_SIZE, height: DEPTH_SIZE, ...K518});
    const probe = (LETTERBOX.offY + 60) * DEPTH_SIZE + 120;
    expect(map.data[probe]).toBeCloseTo(scene.trueDepth[probe], 4);
    expect(map.data[zeroed]).toBe(0);
    expect(map.data[10 * DEPTH_SIZE + 10]).toBe(0); // letterbox padding
    // The row right next to the padding is dropped too.
    expect(map.data[LETTERBOX.offY * DEPTH_SIZE + 200]).toBe(0);
    expect(map.count).toBeGreaterThan(0.9 * 518 * 280);
  });

  it('applies the user scale linearly', () => {
    const scene = floorScene();
    const probe = (LETTERBOX.offY + 60) * DEPTH_SIZE + 120;
    const a = buildDepthMap(scene, K518, 1).data[probe];
    const b = buildDepthMap(scene, K518, 2).data[probe];
    expect(b / a).toBeCloseTo(2, 6);
  });
});

describe('unprojectPixel / depthMapToCloud', () => {
  const map = {
    width: DEPTH_SIZE,
    height: DEPTH_SIZE,
    data: new Float32Array(PLANE),
    ...K518,
  };

  it('puts the principal point on the optical axis (three.js camera frame)', () => {
    const p = unprojectPixel(
      map,
      K518.cx - 0.5,
      K518.cy - 0.5,
      2,
      new THREE.Vector3()
    );
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
    expect(p.z).toBe(-2);
    // Right of and below the center: +x, -y.
    const q = unprojectPixel(map, 350, 350, 2, new THREE.Vector3());
    expect(q.x).toBeGreaterThan(0);
    expect(q.y).toBeLessThan(0);
  });

  it('builds a colored, non-raycastable cloud of the valid pixels', () => {
    const data = new Float32Array(PLANE);
    for (let i = 0; i < 1000; i++) data[50000 + i] = 1.5;
    const rgba = new Uint8ClampedArray(PLANE * 4).fill(255);
    const cloud = depthMapToCloud({...map, data}, rgba);
    expect(cloud.userData.count).toBe(1000);
    const z = cloud.geometry.getAttribute('position').getZ(0);
    expect(z).toBeCloseTo(-1.5, 6);
    expect(cloud.geometry.getAttribute('color').getX(0)).toBeCloseTo(1, 6);
    const hits: THREE.Intersection[] = [];
    cloud.raycast(new THREE.Raycaster(), hits);
    expect(hits).toHaveLength(0);
    expect(depthRange({...map, data}).median).toBeCloseTo(1.5, 6);
    disposeObject(cloud);
  });

  it('refuses an empty depth map', () => {
    expect(() =>
      depthMapToCloud(map, new Uint8ClampedArray(PLANE * 4))
    ).toThrow(/empty/);
  });
});
