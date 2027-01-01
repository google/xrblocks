/**
 * Metric depth output → pinhole depth map in the capturing camera's frame.
 *
 * Depth Anything V2 Metric predicts planar depth directly in metres on the
 * 518² model grid. Pairing that grid with the real camera's pinhole intrinsics
 * (mapped through the letterbox) lets every depth pixel unproject along the
 * real camera ray and line up with the photo.
 *
 * All pixel coordinates here are continuous with pixel centers at `i + 0.5`.
 */
import * as THREE from 'three';

import {DEPTH_SIZE} from './depthmodel.js';

/**
 * Canonical horizontal field of view (degrees) of Hypersim (1024×768,
 * fx = 886.81 → 60°), which Depth Anything V2 Metric Hypersim was trained on.
 * Multiplying predicted depth by `f_cam / f_canon` corrects the systematic
 * focal-length scale bias on wider-FOV cameras (e.g. 75° simulator, ~77°
 * Galaxy XR / Quest 3).
 */
export const HYPERSIM_HFOV_DEG = 60;
const HYPERSIM_FOCAL_NORM =
  0.5 / Math.tan(THREE.MathUtils.degToRad(HYPERSIM_HFOV_DEG) / 2);

/**
 * Scale factor `f_cam / f_canon` converting Hypersim-canonical depth to the
 * capturing camera's intrinsics `K` on the `gridWidth` model grid.
 */
export function canonicalDepthScale(K, gridWidth = DEPTH_SIZE) {
  const fModel = (K.fx + K.fy) / 2;
  const fCanon = gridWidth * HYPERSIM_FOCAL_NORM;
  return fModel / fCanon;
}

/**
 * Pinhole intrinsics (pixels) of a `width`×`height` image from an OpenGL
 * projection matrix, the inverse of `xb.intrinsicsToProjectionMatrix`.
 */
export function intrinsicsFromProjection(projection, width, height) {
  const e = projection.elements;
  return {
    fx: (e[0] * width) / 2,
    fy: (e[5] * height) / 2,
    cx: ((1 - e[8]) * width) / 2,
    cy: ((1 + e[9]) * height) / 2,
  };
}

/** Centered pinhole intrinsics with the given horizontal field of view. */
export function intrinsicsFromFov(hfovDeg, width, height) {
  const f = width / 2 / Math.tan(THREE.MathUtils.degToRad(hfovDeg) / 2);
  return {fx: f, fy: f, cx: width / 2, cy: height / 2};
}

/** Horizontal field of view (degrees) of focal `fx` over `width` pixels. */
export function horizontalFov(fx, width) {
  return THREE.MathUtils.radToDeg(2 * Math.atan(width / 2 / fx));
}

/** Maps photo intrinsics onto the letterboxed model grid. */
export function intrinsicsToLetterbox(K, letterbox) {
  return {
    fx: K.fx * letterbox.scaleX,
    fy: K.fy * letterbox.scaleY,
    cx: letterbox.offX + K.cx * letterbox.scaleX,
    cy: letterbox.offY + K.cy * letterbox.scaleY,
  };
}

/**
 * Whether model pixel `i` belongs to the photo, away from the letterbox
 * padding and the outer rim (depth smears at both).
 */
function isInterior(valid, i, border) {
  const SIZE = DEPTH_SIZE;
  const px = i % SIZE;
  const py = (i / SIZE) | 0;
  return (
    valid[i] &&
    px >= border &&
    px < SIZE - border &&
    py >= border &&
    py < SIZE - border &&
    valid[i - 1] &&
    valid[i + 1] &&
    valid[i - SIZE] &&
    valid[i + SIZE]
  );
}

function sortedCopy(values) {
  return Float64Array.from(values).sort();
}

/**
 * Metric planar depth (meters along the optical axis) on the 518² model
 * grid; 0 marks no depth (padding, rim, non-positive or non-finite pixels).
 * @param metricScale - Optional user scale correction (default 1).
 */
export function buildDepthMap(
  {depth, valid},
  K,
  metricScale = 1,
  {border = 2} = {}
) {
  const SIZE = DEPTH_SIZE;
  const plane = SIZE * SIZE;
  const data = new Float32Array(plane);
  let count = 0;
  for (let i = 0; i < plane; i++) {
    if (!isInterior(valid, i, border)) continue;
    const d = depth[i] * metricScale;
    if (d > 0 && Number.isFinite(d)) {
      data[i] = d;
      count++;
    }
  }
  return {width: SIZE, height: SIZE, data, count, ...K};
}

/**
 * The point seen at model pixel (`px`, `py`) at planar depth `depth`, in the
 * three.js camera frame (x right, y up, looking down −z).
 */
export function unprojectPixel(depthMap, px, py, depth, target) {
  return target.set(
    ((px + 0.5 - depthMap.cx) / depthMap.fx) * depth,
    (-(py + 0.5 - depthMap.cy) / depthMap.fy) * depth,
    -depth
  );
}

/** Robust depth range of a depth map (percentiles of the non-zero pixels). */
export function depthRange(depthMap, low = 0.02, high = 0.98) {
  const {data} = depthMap;
  const step = Math.max(1, Math.floor(data.length / 20000));
  const values = [];
  for (let i = 0; i < data.length; i += step) {
    if (data[i] > 0) values.push(data[i]);
  }
  if (values.length === 0) return {near: 0, median: 0, far: 0};
  const sorted = sortedCopy(values);
  const at = (p) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return {near: at(low), median: at(0.5), far: at(high)};
}

// sRGB byte → linear float, so photo colors survive three.js color management.
export const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] =
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Colored point cloud of a depth map in the capturing camera's three.js
 * frame; place it in the world by setting its matrix to `worldFromView`.
 * `raycast` is disabled so loose points never steal pointer rays.
 */
export function depthMapToCloud(
  depthMap,
  rgba,
  {stride = 1, sizeScale = 1.5} = {}
) {
  const {width, height, data} = depthMap;
  const positions = [];
  const colors = [];
  const p = new THREE.Vector3();
  for (let py = 0; py < height; py += stride) {
    for (let px = 0; px < width; px += stride) {
      const i = py * width + px;
      const depth = data[i];
      if (!(depth > 0)) continue;
      unprojectPixel(depthMap, px, py, depth, p);
      positions.push(p.x, p.y, p.z);
      colors.push(
        SRGB_TO_LINEAR[rgba[i * 4]],
        SRGB_TO_LINEAR[rgba[i * 4 + 1]],
        SRGB_TO_LINEAR[rgba[i * 4 + 2]]
      );
    }
  }
  if (positions.length === 0) throw new Error('the depth map is empty');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  // A little over the sample spacing at the median depth reads as a surface.
  const {median} = depthRange(depthMap);
  const material = new THREE.PointsMaterial({
    size: (sizeScale * stride * median) / depthMap.fx,
    vertexColors: true,
    sizeAttenuation: true,
  });
  const cloud = new THREE.Points(geometry, material);
  cloud.name = 'PhotoDepthCloud';
  cloud.raycast = () => {};
  cloud.userData.count = positions.length / 3;
  return cloud;
}

/** Releases the GPU resources of an object made by this module. */
export function disposeObject(object) {
  object?.geometry?.dispose();
  object?.material?.dispose();
}
