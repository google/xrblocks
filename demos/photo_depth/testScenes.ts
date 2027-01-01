/**
 * Synthetic depth outputs for the photo_depth tests: a known camera looks at
 * a known plane so depth map construction, mesh generation, and floor/sensor
 * comparisons can be checked against ground truth.
 */
import * as THREE from 'three';

import {DEPTH_SIZE} from './depthmodel.js';

export const PLANE = DEPTH_SIZE * DEPTH_SIZE;

export interface Intrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
}

/** Deterministic noise in [-1, 1] (tests must not flake). */
export function makeNoise(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 0xffffffff) * 2 - 1;
  };
}

/**
 * Renders `depthAt(px, py)` (metric planar depth in metres, or 0 for none)
 * onto the 518² model grid.
 */
export function makeScene({
  depthAt,
  valid,
}: {
  depthAt: (px: number, py: number) => number;
  valid?: Uint8Array;
}) {
  const depth = new Float32Array(PLANE);
  const trueDepth = new Float32Array(PLANE);
  for (let py = 0; py < DEPTH_SIZE; py++) {
    for (let px = 0; px < DEPTH_SIZE; px++) {
      const i = py * DEPTH_SIZE + px;
      const d = depthAt(px, py);
      if (!(d > 0)) continue;
      trueDepth[i] = d;
      depth[i] = d;
    }
  }
  return {
    depth,
    valid: valid ?? new Uint8Array(PLANE).fill(1),
    trueDepth,
  };
}

/**
 * Planar depth of a camera at `worldFromView` (three.js camera frame) seeing
 * the plane `normal · p = constant`, per model pixel; 0 where the ray misses.
 */
export function planeDepth(
  K: Intrinsics,
  worldFromView: THREE.Matrix4,
  plane: THREE.Plane
) {
  const origin = new THREE.Vector3().setFromMatrixPosition(worldFromView);
  const rotation = new THREE.Matrix3().setFromMatrix4(worldFromView);
  const direction = new THREE.Vector3();
  return (px: number, py: number) => {
    // Unit planar depth along the three.js camera ray.
    direction
      .set((px + 0.5 - K.cx) / K.fx, -(py + 0.5 - K.cy) / K.fy, -1)
      .applyMatrix3(rotation);
    const denominator = plane.normal.dot(direction);
    if (Math.abs(denominator) < 1e-9) return 0;
    const t = -(plane.normal.dot(origin) + plane.constant) / denominator;
    return t > 0 ? t : 0;
  };
}

/** A camera at `position` pitched by `pitchRad` (negative looks down). */
export function cameraPose(position: THREE.Vector3, pitchRad = 0, yawRad = 0) {
  return new THREE.Matrix4().compose(
    position,
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(pitchRad, yawRad, 0, 'YXZ')
    ),
    new THREE.Vector3(1, 1, 1)
  );
}
