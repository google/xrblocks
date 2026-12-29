/**
 * Multi-view camera calibration helpers for online 2D-to-3D auto-rigging.
 *
 * Supports two complementary calibration workflows:
 * 1. **Zero-rerender orthographic calibration** (`buildOrthoCamerasFromGenerative3D`,
 *    `sliceTurnaroundStripToViews`): analytically aligns XR Blocks
 *    `NanoBanana3DGenerator`'s 4 turnaround tiles (Front, Right, Back, Left)
 *    directly to the reconstructed mesh's bounding box with zero GPU overhead.
 * 2. **Offscreen perspective WebGL capture** (`captureCalibratedViews`): renders
 *    calibrated multi-angle perspective views (including elevated 3/4 angles for
 *    wings/tails) on a live `THREE.WebGLRenderer` without mutating the main scene.
 */

import * as THREE from 'three';

import {computeMaskBounds} from './MultiViewSlicer.js';
import {
  FOUR_VIEW_BASES,
  type OrthographicViewBasis,
  type PixelBounds,
  type RgbaBuffer,
} from './MultiViewTypes.js';
import {rgbaBufferToDataUrl} from './NanoBanana3DGenerator.js';
import type {
  CalibratedCaptureOptions,
  CalibratedCaptureResult,
  CameraViewInput,
  CapturedCalibratedView,
  Mat3x3,
  Mat3x4,
  Mat4x4,
  OrthoCalibrationOptions,
  OrthographicCameraCalibration,
  PerspectiveCameraCalibration,
  Ray3D,
  Vec3,
} from './RiggingTypes.js';

function matrix4ToRowMajor(m: THREE.Matrix4): Mat4x4 {
  const e = m.elements;
  return [
    [e[0], e[4], e[8], e[12]],
    [e[1], e[5], e[9], e[13]],
    [e[2], e[6], e[10], e[14]],
    [e[3], e[7], e[11], e[15]],
  ];
}

/**
 * Computes OpenCV-convention pinhole intrinsics `K`, `world_to_camera`,
 * `camera_to_world`, and 3x4 projection matrix `P` for a Three.js
 * `PerspectiveCamera`.
 *
 * Pixel convention: `u` in `[0, width)` left-to-right, `v` in `[0, height)`
 * top-to-bottom.
 */
export function computePerspectiveCameraMatrices(
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number
): PerspectiveCameraCalibration {
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const fy = (0.5 * height) / Math.tan(0.5 * fovRad);
  const fx = (fy * width) / (height * camera.aspect);
  const cx = width * 0.5;
  const cy = height * 0.5;

  const K: Mat3x3 = [
    [fx, 0, cx],
    [0, fy, cy],
    [0, 0, 1],
  ];

  // Three.js camera looks down -Z with +Y up; convert to OpenCV (+Z forward, +Y down, +X right).
  const c2wThree = camera.matrixWorld.clone();
  const w2cThree = c2wThree.clone().invert();
  const flipYZ = new THREE.Matrix4().makeScale(1, -1, -1);
  const w2cCV = flipYZ.multiply(w2cThree);
  const c2wCV = w2cCV.clone().invert();

  const W2C = matrix4ToRowMajor(w2cCV);
  const C2W = matrix4ToRowMajor(c2wCV);

  const P: Mat3x4 = [
    [
      K[0][0] * W2C[0][0] + K[0][1] * W2C[1][0] + K[0][2] * W2C[2][0],
      K[0][0] * W2C[0][1] + K[0][1] * W2C[1][1] + K[0][2] * W2C[2][1],
      K[0][0] * W2C[0][2] + K[0][1] * W2C[1][2] + K[0][2] * W2C[2][2],
      K[0][0] * W2C[0][3] + K[0][1] * W2C[1][3] + K[0][2] * W2C[2][3],
    ],
    [
      K[1][0] * W2C[0][0] + K[1][1] * W2C[1][0] + K[1][2] * W2C[2][0],
      K[1][0] * W2C[0][1] + K[1][1] * W2C[1][1] + K[1][2] * W2C[2][1],
      K[1][0] * W2C[0][2] + K[1][1] * W2C[1][2] + K[1][2] * W2C[2][2],
      K[1][0] * W2C[0][3] + K[1][1] * W2C[1][3] + K[1][2] * W2C[2][3],
    ],
    [
      K[2][0] * W2C[0][0] + K[2][1] * W2C[1][0] + K[2][2] * W2C[2][0],
      K[2][0] * W2C[0][1] + K[2][1] * W2C[1][1] + K[2][2] * W2C[2][1],
      K[2][0] * W2C[0][2] + K[2][1] * W2C[1][2] + K[2][2] * W2C[2][2],
      K[2][0] * W2C[0][3] + K[2][1] * W2C[1][3] + K[2][2] * W2C[2][3],
    ],
  ];

  return {
    projection_type: 'perspective',
    width,
    height,
    fov_deg: camera.fov,
    K,
    world_to_camera: W2C,
    camera_to_world: C2W,
    P,
  };
}

/**
 * Extracts a 3x4 pixel projection matrix `P` directly from any Three.js
 * `PerspectiveCamera` or `OrthographicCamera`.
 */
export function threeCameraToProjectionMatrix(
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  width: number,
  height: number
): Mat3x4 {
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const pm = camera.projectionMatrix.elements;
  const vm = camera.matrixWorldInverse.elements;
  const C: Mat4x4 = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += pm[k * 4 + r] * vm[c * 4 + k];
      C[r][c] = sum;
    }
  }
  const P: Mat3x4 = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let c = 0; c < 4; c++) {
    P[0][c] = 0.5 * width * (C[0][c] + C[3][c]);
    P[1][c] = 0.5 * height * (C[3][c] - C[1][c]);
    P[2][c] = C[3][c];
  }
  return P;
}

/** Projects a 3D world point through a 3x4 projection matrix `P` to `[u, v, depth]`. */
export function projectPointWithMatrix(P: Mat3x4, point: Vec3): Vec3 {
  const [x, y, z] = point;
  const uH = P[0][0] * x + P[0][1] * y + P[0][2] * z + P[0][3];
  const vH = P[1][0] * x + P[1][1] * y + P[1][2] * z + P[1][3];
  const wH = P[2][0] * x + P[2][1] * y + P[2][2] * z + P[2][3];
  return [uH / wH, vH / wH, wH];
}

/**
 * Computes a perspective orbit distance that keeps a bounding sphere of
 * `radius` inside both vertical and horizontal frustum planes at `fillFraction`.
 */
export function computeFramingDistance(
  radius: number,
  fovDeg: number,
  aspect: number,
  fillFraction = 0.78
): number {
  const safeRadius = Math.max(radius, 0.05);
  const safeFill = THREE.MathUtils.clamp(fillFraction, 0.1, 0.99);
  const halfFovV = THREE.MathUtils.degToRad(fovDeg) * 0.5;
  const halfFovH = Math.atan(Math.tan(halfFovV) * Math.max(aspect, 1e-3));
  const limitingHalfFov = Math.min(halfFovV, halfFovH);
  return safeRadius / Math.sin(limitingHalfFov) / safeFill;
}

/**
 * Offscreen calibrated multi-view capture inside a live Three.js `WebGLRenderer`.
 * Preserves the caller's active render target, clear color, and main scene.
 */
export function captureCalibratedViews(
  renderer: THREE.WebGLRenderer,
  targetObject: THREE.Object3D,
  options: CalibratedCaptureOptions = {}
): CalibratedCaptureResult {
  const width = options.width ?? 512;
  const height = options.height ?? 512;
  const fovDeg = options.fovDeg ?? 36;
  const azimuthsDeg = options.azimuthsDeg ?? [
    0, 45, 90, 135, 180, 225, 270, 315,
  ];
  const elevationDeg = options.elevationDeg ?? 6;
  const extraAngles = options.extraAngles ?? [
    [45, 25],
    [315, 25],
  ];
  const backgroundColor = options.backgroundColor ?? 0xf0f3f7;
  const fillFraction = options.fillFraction ?? 0.78;

  if (typeof document === 'undefined') {
    throw new Error('captureCalibratedViews requires a browser DOM canvas.');
  }

  targetObject.updateMatrixWorld(true);

  const capScene = new THREE.Scene();
  capScene.background = new THREE.Color(backgroundColor);
  capScene.add(new THREE.AmbientLight(0xffffff, 1.25));
  const key = new THREE.DirectionalLight(0xffffff, 0.9);
  key.position.set(1.5, 2.2, 2.0);
  const fill = new THREE.DirectionalLight(0xeef4ff, 0.65);
  fill.position.set(-1.5, 1.0, -1.8);
  capScene.add(key, fill);

  // Preserve targetObject's full world transform inside the isolated capture
  // scene so bounding box, camera orbit center, and rendered geometry always agree.
  const cloneObj = targetObject.clone(true);
  targetObject.matrixWorld.decompose(
    cloneObj.position,
    cloneObj.quaternion,
    cloneObj.scale
  );
  capScene.add(cloneObj);
  capScene.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(cloneObj);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const radius = Math.max(size.length() * 0.5, 0.05);

  const dist = computeFramingDistance(
    radius,
    fovDeg,
    width / height,
    fillFraction
  );
  const camera = new THREE.PerspectiveCamera(
    fovDeg,
    width / height,
    dist * 0.05,
    dist * 10
  );

  const rt = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.SRGBColorSpace,
    samples: 4,
  });
  const pixelBuf = new Uint8Array(width * height * 4);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    rt.dispose();
    throw new Error('2D canvas context unavailable for multi-view capture.');
  }
  const imgData = ctx.createImageData(width, height);

  const prevTarget = renderer.getRenderTarget();
  const prevClearColor = new THREE.Color();
  const prevClearAlpha = renderer.getClearAlpha();
  renderer.getClearColor(prevClearColor);
  const prevXrEnabled = renderer.xr?.enabled ?? false;
  if (renderer.xr) {
    renderer.xr.enabled = false;
  }

  const angles: Array<[number, number, string]> = [
    ...azimuthsDeg.map((az): [number, number, string] => [
      az,
      elevationDeg,
      `view_${String(az).padStart(3, '0')}`,
    ]),
    ...extraAngles.map(([az, el]): [number, number, string] => [
      az,
      el,
      `view_${String(az).padStart(3, '0')}_elev_${Math.round(el)}`,
    ]),
  ];

  const views: CapturedCalibratedView[] = [];

  try {
    for (const [azDeg, elDeg, name] of angles) {
      const azRad = THREE.MathUtils.degToRad(azDeg);
      const elRad = THREE.MathUtils.degToRad(elDeg);
      const horiz = dist * Math.cos(elRad);
      camera.position.set(
        center.x + horiz * Math.sin(azRad),
        center.y + dist * Math.sin(elRad),
        center.z + horiz * Math.cos(azRad)
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(center);
      camera.updateMatrixWorld(true);

      renderer.setRenderTarget(rt);
      renderer.setClearColor(backgroundColor, 1);
      renderer.clear(true, true, true);
      renderer.render(capScene, camera);
      renderer.readRenderTargetPixels(rt, 0, 0, width, height, pixelBuf);

      // Flip WebGL bottom-up rows into top-down 2D canvas rows.
      const rowBytes = width * 4;
      for (let y = 0; y < height; y++) {
        const srcRow = (height - 1 - y) * rowBytes;
        const dstRow = y * rowBytes;
        imgData.data.set(pixelBuf.subarray(srcRow, srcRow + rowBytes), dstRow);
      }
      ctx.putImageData(imgData, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      const imageBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);

      views.push({
        name,
        azimuthDeg: azDeg,
        elevationDeg: elDeg,
        dataUrl,
        imageBase64,
        imageMimeType: 'image/png',
        camera: computePerspectiveCameraMatrices(camera, width, height),
      });
    }
  } finally {
    if (renderer.xr) {
      renderer.xr.enabled = prevXrEnabled;
    }
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    rt.dispose();
  }

  return {
    views,
    bbox: {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
      center: [center.x, center.y, center.z],
      size: [size.x, size.y, size.z],
    },
  };
}

function buildOrthographicCalibration(
  basis: OrthographicViewBasis,
  width: number,
  height: number,
  center: Vec3,
  scaleU: number,
  scaleV: number,
  centerU: number,
  centerV: number,
  halfSpanMeters: number
): OrthographicCameraCalibration {
  const rightDir: Vec3 = [
    basis.rightDir[0],
    basis.rightDir[1],
    basis.rightDir[2],
  ];
  const upDir: Vec3 = [basis.upDir[0], basis.upDir[1], basis.upDir[2]];
  const viewDir: Vec3 = [basis.viewDir[0], basis.viewDir[1], basis.viewDir[2]];

  const cDotR =
    center[0] * rightDir[0] + center[1] * rightDir[1] + center[2] * rightDir[2];
  const cDotU =
    center[0] * upDir[0] + center[1] * upDir[1] + center[2] * upDir[2];

  const P: Mat3x4 = [
    [
      scaleU * rightDir[0],
      scaleU * rightDir[1],
      scaleU * rightDir[2],
      centerU - scaleU * cDotR,
    ],
    [
      -scaleV * upDir[0],
      -scaleV * upDir[1],
      -scaleV * upDir[2],
      centerV + scaleV * cDotU,
    ],
    [0, 0, 0, 1],
  ];

  const rayOffset = Math.max(halfSpanMeters * 2.5, 1.0);

  return {
    projection_type: 'orthographic',
    name: basis.name,
    width,
    height,
    ortho_half_span_m: halfSpanMeters,
    viewDir,
    rightDir,
    upDir,
    center,
    scaleU,
    scaleV,
    centerU,
    centerV,
    P,
    pixelToRay(u: number, v: number): Ray3D {
      const rx = (u - centerU) / scaleU;
      const ry = (centerV - v) / scaleV;
      return {
        origin: [
          center[0] + rx * rightDir[0] + ry * upDir[0] + rayOffset * viewDir[0],
          center[1] + rx * rightDir[1] + ry * upDir[1] + rayOffset * viewDir[1],
          center[2] + rx * rightDir[2] + ry * upDir[2] + rayOffset * viewDir[2],
        ],
        dir: [-viewDir[0] || 0, -viewDir[1] || 0, -viewDir[2] || 0],
      };
    },
  };
}

/**
 * Builds analytical orthographic cameras matching `NanoBanana3DGenerator`'s
 * `FOUR_VIEW_BASES` (Front `+Z`, Right `+X`, Back `-Z`, Left `-X`).
 * Enables zero-rerender 3D triangulation directly from the 4 generated
 * turnaround tiles.
 */
export function buildOrthoCamerasFromGenerative3D(
  options: OrthoCalibrationOptions = {}
): OrthographicCameraCalibration[] {
  const orthoHalfSpan = options.orthoHalfSpan ?? 0.56;
  const targetSize = options.targetSize ?? 0.42;
  const tileSize = options.tileSize ?? 1024;
  const bases = options.bases ?? FOUR_VIEW_BASES;

  const center: Vec3 = [0, 0, 0];
  let halfSpanMeters = orthoHalfSpan * targetSize;
  if (options.meshBox) {
    const c = options.meshBox.getCenter(new THREE.Vector3());
    const s = options.meshBox.getSize(new THREE.Vector3());
    center[0] = c.x;
    center[1] = c.y;
    center[2] = c.z;
    halfSpanMeters = Math.max(s.x, s.y, s.z, 1e-4) * 0.55;
  }

  const scale = tileSize / (2 * halfSpanMeters);
  const centerU = tileSize * 0.5;
  const centerV = tileSize * 0.5;

  return bases.map((basis) =>
    buildOrthographicCalibration(
      basis,
      tileSize,
      tileSize,
      center,
      scale,
      scale,
      centerU,
      centerV,
      halfSpanMeters
    )
  );
}

function cropRgbaRegion(
  src: RgbaBuffer,
  x0: number,
  y0: number,
  w: number,
  h: number
): RgbaBuffer {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(Math.max(y0 + y, 0), src.height - 1);
    const srcOff = (sy * src.width + x0) * 4;
    out.set(src.data.subarray(srcOff, srcOff + w * 4), y * w * 4);
  }
  return {data: out, width: w, height: h};
}

function estimateForegroundBounds(tile: RgbaBuffer): PixelBounds | null {
  const {data, width, height} = tile;
  const total = width * height;
  // Detect native alpha transparency on the tile border first (two-pass strips).
  let borderSamples = 0;
  let transparentBorder = 0;
  for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 24))) {
    borderSamples += 2;
    if (data[x * 4 + 3] < 48) transparentBorder++;
    if (data[((height - 1) * width + x) * 4 + 3] < 48) transparentBorder++;
  }
  const mask = new Uint8Array(total);
  if (borderSamples > 0 && transparentBorder / borderSamples >= 0.7) {
    for (let i = 0; i < total; i++) {
      if (data[i * 4 + 3] >= 128) mask[i] = 1;
    }
    return computeMaskBounds(mask, width, height);
  }
  // Fallback: border RGB distance threshold for opaque 4x3 single-pass sheets.
  const bgR = data[0];
  const bgG = data[1];
  const bgB = data[2];
  const tolSq = 32 * 32;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const dr = data[o] - bgR;
    const dg = data[o + 1] - bgG;
    const db = data[o + 2] - bgB;
    if (dr * dr + dg * dg + db * db > tolSq) mask[i] = 1;
  }
  return computeMaskBounds(mask, width, height);
}

/**
 * Slices a 4:1 albedo turnaround strip (or 4x3 sheet top row) produced by
 * `NanoBanana3DGenerator` into 4 calibrated orthographic {@link CameraViewInput}
 * entries aligned directly to the reconstructed mesh's bounding box.
 */
export function sliceTurnaroundStripToViews(
  stripOrSheet: RgbaBuffer,
  meshBox: THREE.Box3,
  options: {
    bases?: readonly OrthographicViewBasis[];
    isFullSheet?: boolean;
    encodeTile?: (tile: RgbaBuffer) => string | null;
  } = {}
): CameraViewInput[] {
  const bases = options.bases ?? FOUR_VIEW_BASES;
  const cols = bases.length;
  const rowHeight = options.isFullSheet
    ? Math.floor(stripOrSheet.height / 3)
    : stripOrSheet.height;
  const cellW = Math.floor(stripOrSheet.width / cols);

  const centerVec = meshBox.getCenter(new THREE.Vector3());
  const sizeVec = meshBox.getSize(new THREE.Vector3());
  const center: Vec3 = [centerVec.x, centerVec.y, centerVec.z];
  const halfExtent = Math.max(sizeVec.x, sizeVec.y, sizeVec.z, 1e-4) * 0.55;
  const encode = options.encodeTile ?? rgbaBufferToDataUrl;

  return bases.map((basis) => {
    const tile = cropRgbaRegion(
      stripOrSheet,
      basis.column * cellW,
      0,
      cellW,
      rowHeight
    );
    const bounds = estimateForegroundBounds(tile);
    const spanR = Math.max(
      Math.abs(basis.rightDir[0]) * sizeVec.x +
        Math.abs(basis.rightDir[1]) * sizeVec.y +
        Math.abs(basis.rightDir[2]) * sizeVec.z,
      1e-4
    );
    const spanU = Math.max(
      Math.abs(basis.upDir[0]) * sizeVec.x +
        Math.abs(basis.upDir[1]) * sizeVec.y +
        Math.abs(basis.upDir[2]) * sizeVec.z,
      1e-4
    );

    const scaleU = bounds ? bounds.width / spanR : cellW / (2 * halfExtent);
    const scaleV = bounds
      ? bounds.height / spanU
      : rowHeight / (2 * halfExtent);
    const centerU = bounds ? bounds.centerX : cellW * 0.5;
    const centerV = bounds ? bounds.centerY : rowHeight * 0.5;

    const calib = buildOrthographicCalibration(
      basis,
      cellW,
      rowHeight,
      center,
      scaleU,
      scaleV,
      centerU,
      centerV,
      halfExtent
    );

    const dataUrl = encode(tile);
    const imageBase64 =
      dataUrl && dataUrl.includes(',')
        ? dataUrl.slice(dataUrl.indexOf(',') + 1)
        : null;

    return {
      name: basis.name,
      projection_type: 'orthographic',
      width: cellW,
      height: rowHeight,
      P: calib.P,
      viewDir: calib.viewDir,
      rightDir: calib.rightDir,
      upDir: calib.upDir,
      center: calib.center,
      scaleU: calib.scaleU,
      scaleV: calib.scaleV,
      centerU: calib.centerU,
      centerV: calib.centerV,
      ortho_half_span_m: calib.ortho_half_span_m,
      pixelToRay: calib.pixelToRay,
      imageDataUrl: dataUrl ?? undefined,
      imageBase64,
      imageMimeType: 'image/png',
      rgba: tile,
    };
  });
}
