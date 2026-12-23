/**
 * Pure-TypeScript generalized 2D-to-3D creature skeleton discovery, keypoint
 * regression, robust multi-view triangulation (perspective & orthographic),
 * bilateral symmetry regularization, and AABB BVH mesh-interior refinement.
 *
 * Runs 100% client-side in browsers, Web Workers, or Node/Vitest with zero
 * native/Blender dependencies.
 */

import type * as THREE from 'three';
import type {AI} from 'xrblocks';

import {threeCameraToProjectionMatrix} from './MultiViewCalibration.js';
import type {
  BVHClosestPoint,
  BVHJointReport,
  BVHNode,
  CameraViewInput,
  JointTriangulationResult,
  Mat3x3,
  Mat3x4,
  MeshBVH,
  MeshTriangles,
  PredictionsByView,
  PreparedCameraView,
  ProjectedPoint2D,
  RawSkeletonTopology,
  Ray3D,
  RigJointData,
  RigSkeletonData,
  SkeletonTopology,
  SkeletonTriangulationResult,
  Vec3,
  ViewKeypointsMap,
  ViewOrientationInfo,
  VisionJsonGenerator,
} from './RiggingTypes.js';
import {
  HUMANOID_TOPOLOGY,
  buildTopologyDiscoveryPrompt,
  buildVisionPromptForView,
  normalizeTopology,
  swapJointSide,
} from './SkeletonSchema.js';

export const DEFAULT_VISION_RIGGING_MODEL = 'gemini-4-neon';
const DEFAULT_GEMINI_API_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models';

const VISIBILITY_WEIGHTS: Record<string, number> = {
  visible: 1.0,
  partially_occluded: 0.55,
  inferred: 0.3,
  occluded: 0.15,
};

// 26 uniform directions on the unit cube for robust ray-parity interiority voting.
const RAY_DIRS_26: readonly Vec3[] = (() => {
  const dirs: Vec3[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        const n = Math.hypot(dx, dy, dz);
        dirs.push([dx / n, dy / n, dz / n]);
      }
    }
  }
  return dirs;
})();

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Auto-rigging was cancelled.', 'AbortError');
  }
}

// ============================================================================
// Lightweight 3D Vector & 3x3 Matrix Helpers
// ============================================================================

export function v3Add(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function v3Sub(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function v3Scale(a: readonly number[], s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function v3Dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function v3Cross(a: readonly number[], b: readonly number[]): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function v3Len(a: readonly number[]): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function v3Norm(a: readonly number[]): Vec3 {
  const l = v3Len(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

export function v3Dist(a: readonly number[], b: readonly number[]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function solve3x3(M: Mat3x3, b: readonly number[]): Vec3 | null {
  const a = M[0][0];
  const b1 = M[0][1];
  const c = M[0][2];
  const d = M[1][0];
  const e = M[1][1];
  const f = M[1][2];
  const g = M[2][0];
  const h = M[2][1];
  const i = M[2][2];
  const det = a * (e * i - f * h) - b1 * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-14) return null;
  const invDet = 1.0 / det;
  const c00 = (e * i - f * h) * invDet;
  const c01 = -(b1 * i - c * h) * invDet;
  const c02 = (b1 * f - c * e) * invDet;
  const c10 = -(d * i - f * g) * invDet;
  const c11 = (a * i - c * g) * invDet;
  const c12 = -(a * f - c * d) * invDet;
  const c20 = (d * h - e * g) * invDet;
  const c21 = -(a * h - b1 * g) * invDet;
  const c22 = (a * e - b1 * d) * invDet;
  return [
    c00 * b[0] + c01 * b[1] + c02 * b[2],
    c10 * b[0] + c11 * b[1] + c12 * b[2],
    c20 * b[0] + c21 * b[1] + c22 * b[2],
  ];
}

function stripJsonFences(text: string): string {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('```')) return trimmed;
  const lines = trimmed.split(/\r?\n/);
  if (lines[0].startsWith('```')) lines.shift();
  if (lines.length && lines[lines.length - 1].trim() === '```') lines.pop();
  return lines.join('\n').trim();
}

// ============================================================================
// Camera Preparation, Projection, Rays, and Viewpoint Orientation
// ============================================================================

/**
 * Normalizes either a perspective or orthographic camera view input into a
 * {@link PreparedCameraView} ready for projection, ray casting, and triangulation.
 */
export function prepareCameraView(
  entry: CameraViewInput,
  sceneCenter: Vec3 = [0, 0, 0]
): PreparedCameraView {
  const width = Number(entry.width ?? entry.image_width ?? 1024);
  const height = Number(entry.height ?? entry.image_height ?? 1024);

  let P: Mat3x4 | undefined = entry.P ?? entry.projection_matrix;
  if (!P && entry.threeCamera) {
    P = threeCameraToProjectionMatrix(entry.threeCamera, width, height);
  }
  if (!P && entry.K && entry.world_to_camera) {
    const K = entry.K;
    const W = entry.world_to_camera;
    const xc2 =
      W[2][0] * sceneCenter[0] +
      W[2][1] * sceneCenter[1] +
      W[2][2] * sceneCenter[2] +
      W[2][3];
    const sgn: Vec3 = xc2 < 0 ? [1, -1, -1] : [1, 1, 1];
    P = [
      [
        K[0][0] * sgn[0] * W[0][0] +
          K[0][1] * sgn[1] * W[1][0] +
          K[0][2] * sgn[2] * W[2][0],
        K[0][0] * sgn[0] * W[0][1] +
          K[0][1] * sgn[1] * W[1][1] +
          K[0][2] * sgn[2] * W[2][1],
        K[0][0] * sgn[0] * W[0][2] +
          K[0][1] * sgn[1] * W[1][2] +
          K[0][2] * sgn[2] * W[2][2],
        K[0][0] * sgn[0] * W[0][3] +
          K[0][1] * sgn[1] * W[1][3] +
          K[0][2] * sgn[2] * W[2][3],
      ],
      [
        K[1][0] * sgn[0] * W[0][0] +
          K[1][1] * sgn[1] * W[1][0] +
          K[1][2] * sgn[2] * W[2][0],
        K[1][0] * sgn[0] * W[0][1] +
          K[1][1] * sgn[1] * W[1][1] +
          K[1][2] * sgn[2] * W[2][1],
        K[1][0] * sgn[0] * W[0][2] +
          K[1][1] * sgn[1] * W[1][2] +
          K[1][2] * sgn[2] * W[2][2],
        K[1][0] * sgn[0] * W[0][3] +
          K[1][1] * sgn[1] * W[1][3] +
          K[1][2] * sgn[2] * W[2][3],
      ],
      [
        K[2][0] * sgn[0] * W[0][0] +
          K[2][1] * sgn[1] * W[1][0] +
          K[2][2] * sgn[2] * W[2][0],
        K[2][0] * sgn[0] * W[0][1] +
          K[2][1] * sgn[1] * W[1][1] +
          K[2][2] * sgn[2] * W[2][1],
        K[2][0] * sgn[0] * W[0][2] +
          K[2][1] * sgn[1] * W[1][2] +
          K[2][2] * sgn[2] * W[2][2],
        K[2][0] * sgn[0] * W[0][3] +
          K[2][1] * sgn[1] * W[1][3] +
          K[2][2] * sgn[2] * W[2][3],
      ],
    ];
  }

  let imageBase64 = entry.imageBase64 ?? null;
  let imageMimeType = entry.imageMimeType ?? 'image/png';
  if (
    !imageBase64 &&
    typeof entry.imageDataUrl === 'string' &&
    entry.imageDataUrl.includes(',')
  ) {
    const commaIdx = entry.imageDataUrl.indexOf(',');
    const hdr = entry.imageDataUrl.slice(0, commaIdx);
    imageBase64 = entry.imageDataUrl.slice(commaIdx + 1);
    const m = hdr.match(/data:([^;]+);/);
    if (m) imageMimeType = m[1];
  }

  const name = String(entry.name ?? entry.id ?? 'view');

  // Detect orthographic views either explicitly or from zeroed P[2][0..2].
  const isOrtho =
    entry.projection_type === 'orthographic' ||
    (P !== undefined &&
      Math.hypot(P[2][0], P[2][1], P[2][2]) < 1e-10 &&
      Math.abs(P[2][3]) > 1e-10);

  if (isOrtho) {
    let orthoP: Mat3x4;
    let rightDir: Vec3;
    let upDir: Vec3;
    let viewDir: Vec3;
    let scaleU: number;
    let scaleV: number;
    const center: Vec3 = entry.center
      ? [entry.center[0], entry.center[1], entry.center[2]]
      : [...sceneCenter];
    let centerU: number;
    let centerV: number;

    if (P) {
      const invW = Math.abs(P[2][3]) > 1e-12 ? 1 / P[2][3] : 1;
      orthoP = [
        [P[0][0] * invW, P[0][1] * invW, P[0][2] * invW, P[0][3] * invW],
        [P[1][0] * invW, P[1][1] * invW, P[1][2] * invW, P[1][3] * invW],
        [0, 0, 0, 1],
      ];
      const row0: Vec3 = [orthoP[0][0], orthoP[0][1], orthoP[0][2]];
      const row1: Vec3 = [orthoP[1][0], orthoP[1][1], orthoP[1][2]];
      scaleU = entry.scaleU ?? v3Len(row0);
      scaleV = entry.scaleV ?? v3Len(row1);
      rightDir = entry.rightDir ? v3Norm(entry.rightDir) : v3Norm(row0);
      const downDerived = v3Norm(row1);
      upDir = entry.upDir ? v3Norm(entry.upDir) : v3Scale(downDerived, -1);
      viewDir = entry.viewDir
        ? v3Norm(entry.viewDir)
        : v3Norm(v3Cross(rightDir, upDir));
      centerU =
        entry.centerU ??
        orthoP[0][0] * center[0] +
          orthoP[0][1] * center[1] +
          orthoP[0][2] * center[2] +
          orthoP[0][3];
      centerV =
        entry.centerV ??
        orthoP[1][0] * center[0] +
          orthoP[1][1] * center[1] +
          orthoP[1][2] * center[2] +
          orthoP[1][3];
    } else if (entry.rightDir && entry.upDir && entry.viewDir) {
      rightDir = v3Norm(entry.rightDir);
      upDir = v3Norm(entry.upDir);
      viewDir = v3Norm(entry.viewDir);
      const halfSpan = entry.ortho_half_span_m ?? 0.25;
      scaleU = entry.scaleU ?? width / (2 * halfSpan);
      scaleV = entry.scaleV ?? height / (2 * halfSpan);
      centerU = entry.centerU ?? width * 0.5;
      centerV = entry.centerV ?? height * 0.5;
      const cDotR = v3Dot(center, rightDir);
      const cDotU = v3Dot(center, upDir);
      orthoP = [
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
    } else {
      throw new Error(
        `Orthographic camera view '${name}' requires P or basis vectors.`
      );
    }

    const forwardDir = v3Scale(viewDir, -1);
    const downDir = v3Scale(upDir, -1);
    const rayOffset = Math.max((entry.ortho_half_span_m ?? 0.35) * 3.0, 1.0);
    const cameraCenter = v3Add(center, v3Scale(viewDir, rayOffset));
    const M: Mat3x3 = [
      [orthoP[0][0], orthoP[0][1], orthoP[0][2]],
      [orthoP[1][0], orthoP[1][1], orthoP[1][2]],
      [0, 0, 0],
    ];

    return {
      name,
      projectionType: 'orthographic',
      width,
      height,
      P: orthoP,
      M,
      cameraCenter,
      forwardDir,
      rightDir,
      downDir,
      orthoParams: {
        center,
        viewDir,
        rightDir,
        upDir,
        scaleU,
        scaleV,
        centerU,
        centerV,
        rayOffset,
      },
      imageBase64,
      imageMimeType,
      rgba: entry.rgba,
    };
  }

  if (!P) throw new Error(`Camera view '${name}' missing P matrix`);
  const normP: Mat3x4 = [
    [Number(P[0][0]), Number(P[0][1]), Number(P[0][2]), Number(P[0][3])],
    [Number(P[1][0]), Number(P[1][1]), Number(P[1][2]), Number(P[1][3])],
    [Number(P[2][0]), Number(P[2][1]), Number(P[2][2]), Number(P[2][3])],
  ];
  const depthCenter =
    normP[2][0] * sceneCenter[0] +
    normP[2][1] * sceneCenter[1] +
    normP[2][2] * sceneCenter[2] +
    normP[2][3];
  if (depthCenter < 0) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) normP[r][c] = -normP[r][c];
    }
  }

  const M: Mat3x3 = [
    [normP[0][0], normP[0][1], normP[0][2]],
    [normP[1][0], normP[1][1], normP[1][2]],
    [normP[2][0], normP[2][1], normP[2][2]],
  ];
  const p4: Vec3 = [normP[0][3], normP[1][3], normP[2][3]];
  const negC = solve3x3(M, p4);
  if (!negC) throw new Error(`Singular projection matrix in view '${name}'`);
  const cameraCenter: Vec3 = [-negC[0], -negC[1], -negC[2]];

  const cx = width * 0.5;
  const cy = height * 0.5;
  const fwdRaw = solve3x3(M, [cx, cy, 1.0]);
  if (!fwdRaw) throw new Error(`Failed to invert center ray in view '${name}'`);
  let fwd = v3Norm(fwdRaw);
  if (v3Dot(fwd, v3Sub(sceneCenter, cameraCenter)) < 0) fwd = v3Scale(fwd, -1);

  const drRaw = solve3x3(M, [cx + 100, cy, 1.0]) ?? [1, 0, 0];
  let dr = v3Norm(drRaw);
  if (v3Dot(dr, fwd) < 0) dr = v3Scale(dr, -1);
  const rightDir = v3Norm(v3Sub(dr, v3Scale(fwd, v3Dot(dr, fwd))));

  const ddRaw = solve3x3(M, [cx, cy + 100, 1.0]) ?? [0, -1, 0];
  let dd = v3Norm(ddRaw);
  if (v3Dot(dd, fwd) < 0) dd = v3Scale(dd, -1);
  const downDir = v3Norm(v3Sub(dd, v3Scale(fwd, v3Dot(dd, fwd))));

  return {
    name,
    projectionType: 'perspective',
    width,
    height,
    P: normP,
    M,
    cameraCenter,
    forwardDir: fwd,
    rightDir,
    downDir,
    imageBase64,
    imageMimeType,
    rgba: entry.rgba,
  };
}

export function projectPoint(
  view: PreparedCameraView,
  pt: readonly number[]
): ProjectedPoint2D {
  const P = view.P;
  const w = P[2][0] * pt[0] + P[2][1] * pt[1] + P[2][2] * pt[2] + P[2][3];
  if (Math.abs(w) < 1e-12) return {u: NaN, v: NaN, depth: w};
  const u = (P[0][0] * pt[0] + P[0][1] * pt[1] + P[0][2] * pt[2] + P[0][3]) / w;
  const v = (P[1][0] * pt[0] + P[1][1] * pt[1] + P[1][2] * pt[2] + P[1][3]) / w;
  return {u, v, depth: w};
}

export function pixelToRay(
  view: PreparedCameraView,
  u: number,
  v: number
): Ray3D {
  if (view.projectionType === 'orthographic' && view.orthoParams) {
    const {
      center,
      viewDir,
      rightDir,
      upDir,
      scaleU,
      scaleV,
      centerU,
      centerV,
      rayOffset,
    } = view.orthoParams;
    const rx = (u - centerU) / scaleU;
    const ry = (centerV - v) / scaleV;
    return {
      origin: [
        center[0] + rx * rightDir[0] + ry * upDir[0] + rayOffset * viewDir[0],
        center[1] + rx * rightDir[1] + ry * upDir[1] + rayOffset * viewDir[1],
        center[2] + rx * rightDir[2] + ry * upDir[2] + rayOffset * viewDir[2],
      ],
      dir: [...view.forwardDir],
    };
  }
  const solved = solve3x3(view.M, [u, v, 1.0]);
  if (!solved) {
    return {origin: [...view.cameraCenter], dir: [...view.forwardDir]};
  }
  let d = v3Norm(solved);
  if (v3Dot(d, view.forwardDir) < 0) d = v3Scale(d, -1);
  return {origin: [...view.cameraCenter], dir: d};
}

export function describeViewOrientation(
  view: PreparedCameraView,
  upVec: Vec3,
  charForwardVec: Vec3
): ViewOrientationInfo {
  const up = v3Norm(upVec);
  const fwd = v3Norm(
    v3Sub(charForwardVec, v3Scale(up, v3Dot(charForwardVec, up)))
  );
  const charLeft = v3Norm(v3Cross(up, fwd));

  const toCam = v3Scale(view.forwardDir, -1);
  const elevSin = Math.max(-1, Math.min(1, v3Dot(toCam, up)));
  const elevDeg = (Math.asin(elevSin) * 180) / Math.PI;

  let toCamH = v3Sub(toCam, v3Scale(up, v3Dot(toCam, up)));
  toCamH = v3Len(toCamH) > 1e-6 ? v3Norm(toCamH) : fwd;

  const azDeg =
    (Math.atan2(v3Dot(toCamH, charLeft), v3Dot(toCamH, fwd)) * 180) / Math.PI;
  const leftOnImageX = v3Dot(charLeft, view.rightDir);
  const leftTowardCam = v3Dot(charLeft, toCam);
  const absAz = Math.abs(azDeg);

  let viewLabel: string;
  if (elevDeg > 55) {
    viewLabel =
      'TOP-DOWN elevated view (looking down from above the character)';
  } else if (absAz < 22.5) {
    viewLabel = 'FRONT view (character facing directly toward the camera)';
  } else if (absAz > 157.5) {
    viewLabel = 'BACK view (character facing directly away from the camera)';
  } else if (azDeg >= 67.5 && azDeg <= 112.5) {
    viewLabel = "LEFT PROFILE view (character's LEFT side closest to camera)";
  } else if (azDeg <= -67.5 && azDeg >= -112.5) {
    viewLabel = "RIGHT PROFILE view (character's RIGHT side closest to camera)";
  } else if (azDeg >= 22.5 && azDeg < 67.5) {
    viewLabel = 'FRONT-LEFT 3/4 view (facing camera and slightly left)';
  } else if (azDeg > -67.5 && azDeg <= -22.5) {
    viewLabel = 'FRONT-RIGHT 3/4 view (facing camera and slightly right)';
  } else if (azDeg > 112.5 && azDeg <= 157.5) {
    viewLabel = 'BACK-LEFT 3/4 view (facing mostly away, left side visible)';
  } else {
    viewLabel = 'BACK-RIGHT 3/4 view (facing mostly away, right side visible)';
  }

  if (elevDeg > 15 && elevDeg <= 55) {
    viewLabel = `ELEVATED (+${Math.round(elevDeg)}°) ${viewLabel}`;
  }

  let lrGuidance: string;
  if (leftOnImageX > 0.35) {
    lrGuidance =
      "Character's anatomical LEFT limbs/wings (*_l) appear on the RIGHT side of this image (larger x). " +
      "Character's anatomical RIGHT limbs/wings (*_r) appear on the LEFT side of this image (smaller x).";
  } else if (leftOnImageX < -0.35) {
    lrGuidance =
      "Character's anatomical LEFT limbs/wings (*_l) appear on the LEFT side of this image (smaller x). " +
      "Character's anatomical RIGHT limbs/wings (*_r) appear on the RIGHT side of this image (larger x).";
  } else if (leftTowardCam > 0) {
    lrGuidance =
      "Side profile showing character's LEFT side in foreground: *_l are NEAR/VISIBLE limbs/wing, *_r are FAR/OCCLUDED limbs/wing.";
  } else {
    lrGuidance =
      "Side profile showing character's RIGHT side in foreground: *_r are NEAR/VISIBLE limbs/wing, *_l are FAR/OCCLUDED limbs/wing.";
  }

  return {
    azimuthFromFrontDeg: Math.round(azDeg * 10) / 10,
    elevationDeg: Math.round(elevDeg * 10) / 10,
    viewLabel,
    lrGuidance,
    leftOnImageX: Math.round(leftOnImageX * 1000) / 1000,
    leftTowardCam: Math.round(leftTowardCam * 1000) / 1000,
    isSideProfile: Math.abs(leftOnImageX) <= 0.35 && elevDeg <= 55,
    nearSide: leftTowardCam > 0.25 ? 'l' : leftTowardCam < -0.25 ? 'r' : 'both',
  };
}

// ============================================================================
// Gemini Vision Client Adapter (supports XR Blocks `AI`, REST `apiKey`, or DI)
// ============================================================================

export interface VisionCallOptions {
  ai?: AI;
  apiKey?: string | null;
  model?: string;
  apiEndpoint?: string;
  thinkingBudget?: number;
  fetchImpl?: typeof fetch;
  generateJson?: VisionJsonGenerator;
  signal?: AbortSignal;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{text?: string; thought?: boolean}>;
    };
  }>;
}

/**
 * Resolves a Gemini JSON-generation backend from an injected `generateJson`
 * callback, an explicit/AI-managed API key (calling Gemini REST with bounded
 * `thinkingConfig`), or `ai.query()` fallback (e.g. Gemini Canvas credentials).
 */
export function resolveVisionJsonGenerator(
  options: VisionCallOptions
): VisionJsonGenerator {
  if (options.generateJson) return options.generateJson;

  const resolvedKey =
    options.apiKey || options.ai?.options?.gemini?.apiKey || null;
  const apiEndpoint = options.apiEndpoint ?? DEFAULT_GEMINI_API_ENDPOINT;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  return async ({prompt, images, model, thinkingBudget, signal}) => {
    checkAborted(signal);

    if (resolvedKey) {
      const parts: Array<
        {text: string} | {inline_data: {mime_type: string; data: string}}
      > = [{text: prompt}];
      for (const img of images) {
        if (img.label) parts.push({text: img.label});
        parts.push({inline_data: {mime_type: img.mimeType, data: img.data}});
      }

      const resp = await fetchFn(
        `${apiEndpoint}/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': resolvedKey,
          },
          body: JSON.stringify({
            contents: [{parts}],
            generationConfig: {
              responseMimeType: 'application/json',
              thinkingConfig: {thinkingBudget},
              temperature: 0.0,
            },
          }),
          signal,
        }
      );
      if (!resp.ok) {
        const errText = (await resp.text()).slice(0, 300);
        throw new Error(
          `Gemini ${model} request failed: HTTP ${resp.status} ${errText}`
        );
      }
      const body = (await resp.json()) as GeminiGenerateContentResponse;
      const respParts = body.candidates?.[0]?.content?.parts ?? [];
      return respParts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text!)
        .join('');
    }

    if (options.ai?.isAvailable()) {
      const parts: Array<
        {text: string} | {inlineData: {mimeType: string; data: string}}
      > = [{text: prompt}];
      for (const img of images) {
        if (img.label) parts.push({text: img.label});
        parts.push({inlineData: {mimeType: img.mimeType, data: img.data}});
      }
      const result = await options.ai.query({
        type: 'multiPart',
        parts,
      });
      checkAborted(signal);
      if (typeof result === 'string') return result;
      if (result && typeof result === 'object' && 'text' in result) {
        return result.text ?? '';
      }
      return '';
    }

    throw new Error(
      'Gemini AI or apiKey is required for online skeleton discovery and 2D keypoint regression.'
    );
  };
}

// ============================================================================
// Online Topology Discovery & 2D Keypoint Regression
// ============================================================================

/**
 * Inspects up to 4 well-spaced views via Gemini (`gemini-4-neon` by default)
 * and returns a validated dynamic {@link SkeletonTopology}.
 */
export async function discoverSkeletonTopology(
  preparedViews: readonly PreparedCameraView[],
  options: VisionCallOptions = {}
): Promise<SkeletonTopology> {
  checkAborted(options.signal);
  const usable = preparedViews.filter((v) => Boolean(v.imageBase64));
  if (usable.length === 0) {
    throw new Error(
      'discoverSkeletonTopology requires at least 1 view with imageBase64.'
    );
  }

  const step = Math.max(1, Math.floor(usable.length / 4));
  const selected: PreparedCameraView[] = [];
  for (let i = 0; i < usable.length && selected.length < 4; i += step) {
    selected.push(usable[i]);
  }
  if (usable.length > 4 && !selected.includes(usable[usable.length - 1])) {
    selected[selected.length - 1] = usable[usable.length - 1];
  }

  const generateJson = resolveVisionJsonGenerator(options);
  const rawText = await generateJson({
    prompt: buildTopologyDiscoveryPrompt(),
    images: selected.map((v) => ({
      label: `View: ${v.name}`,
      mimeType: v.imageMimeType || 'image/png',
      data: v.imageBase64!,
    })),
    model: options.model ?? DEFAULT_VISION_RIGGING_MODEL,
    thinkingBudget: options.thinkingBudget ?? 1024,
    signal: options.signal,
  });

  const parsed = JSON.parse(stripJsonFences(rawText)) as RawSkeletonTopology;
  return normalizeTopology(parsed);
}

/**
 * Concurrently regresses 2D skeletal keypoints across calibrated multi-view
 * renders using Gemini Vision (`gemini-4-neon` by default).
 */
export async function regressKeypointsMultiView(
  preparedViews: readonly PreparedCameraView[],
  options: VisionCallOptions & {
    topology?: SkeletonTopology | RawSkeletonTopology;
    upVec?: Vec3;
    forwardVec?: Vec3;
    concurrency?: number;
  } = {}
): Promise<PredictionsByView> {
  checkAborted(options.signal);
  const topo = normalizeTopology(options.topology ?? HUMANOID_TOPOLOGY);
  const upVec: Vec3 = options.upVec ?? [0, 1, 0];
  const forwardVec: Vec3 = options.forwardVec ?? [0, 0, 1];
  const model = options.model ?? DEFAULT_VISION_RIGGING_MODEL;
  const thinkingBudget = options.thinkingBudget ?? 1024;
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const generateJson = resolveVisionJsonGenerator(options);

  const predictionsByView: PredictionsByView = {};
  const queue = [...preparedViews];

  const worker = async (): Promise<void> => {
    while (queue.length > 0) {
      checkAborted(options.signal);
      const view = queue.shift()!;
      if (!view.imageBase64) {
        throw new Error(`View '${view.name}' is missing imageBase64.`);
      }
      const orient = describeViewOrientation(view, upVec, forwardVec);
      const prompt = buildVisionPromptForView(view.name, orient, topo);

      const rawText = await generateJson({
        prompt,
        images: [
          {
            mimeType: view.imageMimeType || 'image/png',
            data: view.imageBase64,
          },
        ],
        model,
        thinkingBudget,
        signal: options.signal,
      });

      const parsed = JSON.parse(stripJsonFences(rawText)) as {
        joints?: Record<
          string,
          {x?: number; y?: number; visibility?: string; confidence?: number}
        >;
      };
      const rawJoints =
        parsed.joints ??
        (parsed as unknown as Record<
          string,
          {x?: number; y?: number; visibility?: string; confidence?: number}
        >);
      const viewJoints: ViewKeypointsMap = {};
      for (const jn of topo.jointNames) {
        const it = rawJoints[jn];
        if (!it || it.x == null || it.y == null) continue;
        viewJoints[jn] = {
          u: (Number(it.x) / 1000.0) * view.width,
          v: (Number(it.y) / 1000.0) * view.height,
          visibility: String(it.visibility ?? 'visible'),
          confidence: Number(it.confidence ?? 0.7),
        };
      }
      predictionsByView[view.name] = viewJoints;
    }
  };

  const workers = Array.from(
    {length: Math.min(concurrency, preparedViews.length)},
    () => worker()
  );
  await Promise.all(workers);
  return predictionsByView;
}

// ============================================================================
// Robust Multi-View 3D Triangulation (Pairwise Consensus + Huber LM)
// ============================================================================

function rayPairMidpoint(r1: Ray3D, r2: Ray3D): {mid: Vec3; angleDeg: number} {
  const dot12 = Math.max(-1, Math.min(1, v3Dot(r1.dir, r2.dir)));
  const angleDeg = (Math.acos(Math.abs(dot12)) * 180) / Math.PI;
  const denom = 1 - dot12 * dot12;
  if (denom < 1e-8) {
    return {mid: v3Scale(v3Add(r1.origin, r2.origin), 0.5), angleDeg};
  }
  const w0 = v3Sub(r1.origin, r2.origin);
  const d = v3Dot(r1.dir, w0);
  const e = v3Dot(r2.dir, w0);
  const s = (dot12 * e - d) / denom;
  const t = (e - dot12 * d) / denom;
  const p1 = v3Add(r1.origin, v3Scale(r1.dir, s));
  const p2 = v3Add(r2.origin, v3Scale(r2.dir, t));
  return {mid: v3Scale(v3Add(p1, p2), 0.5), angleDeg};
}

function robustReprojLoss(
  X: Vec3,
  cams: readonly PreparedCameraView[],
  uvs: ReadonlyArray<[number, number]>,
  weights: readonly number[],
  huberPx = 25.0,
  capPx = 140.0
): number {
  let total = 0;
  for (let i = 0; i < cams.length; i++) {
    const {u, v, depth} = projectPoint(cams[i], X);
    if (depth <= 1e-5 || !Number.isFinite(u) || !Number.isFinite(v)) {
      total += weights[i] * capPx;
      continue;
    }
    const err = Math.min(Math.hypot(u - uvs[i][0], v - uvs[i][1]), capPx);
    const loss =
      err <= huberPx ? (0.5 * err * err) / huberPx : err - 0.5 * huberPx;
    total += weights[i] * loss;
  }
  return total;
}

function refinePointHuberLM(
  Xinit: Vec3,
  cams: readonly PreparedCameraView[],
  uvs: ReadonlyArray<[number, number]>,
  weights: readonly number[],
  indices: readonly number[],
  huberDelta = 12.0,
  maxIters = 35
): Vec3 {
  let X: Vec3 = [...Xinit];
  let lambda = 1e-3;

  const evalCost = (pt: Vec3): number => {
    let cost = 0;
    for (const idx of indices) {
      const {u, v, depth} = projectPoint(cams[idx], pt);
      if (depth <= 1e-5 || !Number.isFinite(u)) {
        cost += weights[idx] * 1e5;
        continue;
      }
      const r = Math.hypot(u - uvs[idx][0], v - uvs[idx][1]);
      const h =
        r <= huberDelta ? 0.5 * r * r : huberDelta * (r - 0.5 * huberDelta);
      cost += weights[idx] * h;
    }
    return cost;
  };

  let curCost = evalCost(X);

  for (let iter = 0; iter < maxIters; iter++) {
    const H: Mat3x3 = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const g: Vec3 = [0, 0, 0];

    for (const idx of indices) {
      const P = cams[idx].P;
      const numU = P[0][0] * X[0] + P[0][1] * X[1] + P[0][2] * X[2] + P[0][3];
      const numV = P[1][0] * X[0] + P[1][1] * X[1] + P[1][2] * X[2] + P[1][3];
      const den = P[2][0] * X[0] + P[2][1] * X[1] + P[2][2] * X[2] + P[2][3];
      if (den <= 1e-5) continue;

      const invD = 1.0 / den;
      const u = numU * invD;
      const v = numV * invD;
      const ru = u - uvs[idx][0];
      const rv = v - uvs[idx][1];
      const rNorm = Math.hypot(ru, rv);
      const irlsW =
        weights[idx] * (rNorm > huberDelta ? huberDelta / rNorm : 1.0);

      const ju: Vec3 = [
        (P[0][0] - u * P[2][0]) * invD,
        (P[0][1] - u * P[2][1]) * invD,
        (P[0][2] - u * P[2][2]) * invD,
      ];
      const jv: Vec3 = [
        (P[1][0] - v * P[2][0]) * invD,
        (P[1][1] - v * P[2][1]) * invD,
        (P[1][2] - v * P[2][2]) * invD,
      ];

      for (let a = 0; a < 3; a++) {
        g[a] += irlsW * (ju[a] * ru + jv[a] * rv);
        for (let b = 0; b < 3; b++) {
          H[a][b] += irlsW * (ju[a] * ju[b] + jv[a] * jv[b]);
        }
      }
    }

    const Hd: Mat3x3 = [
      [H[0][0] + lambda * (H[0][0] + 1e-6), H[0][1], H[0][2]],
      [H[1][0], H[1][1] + lambda * (H[1][1] + 1e-6), H[1][2]],
      [H[2][0], H[2][1], H[2][2] + lambda * (H[2][2] + 1e-6)],
    ];
    const step = solve3x3(Hd, [-g[0], -g[1], -g[2]]);
    if (!step) {
      lambda *= 10;
      continue;
    }
    const cand = v3Add(X, step);
    const candCost = evalCost(cand);
    if (candCost < curCost) {
      X = cand;
      curCost = candCost;
      lambda = Math.max(lambda * 0.35, 1e-7);
      if (v3Len(step) < 1e-6) break;
    } else {
      lambda *= 5.0;
      if (lambda > 1e8) break;
    }
  }
  return X;
}

export function triangulateJointRobust(
  cams: readonly PreparedCameraView[],
  uvs: ReadonlyArray<[number, number]>,
  weights: readonly number[],
  sceneCenter: Vec3,
  sceneRadius: number,
  minParallaxDeg = 12.0,
  outlierPx = 38.0
): JointTriangulationResult {
  const n = cams.length;
  const rays = cams.map((cam, i) => pixelToRay(cam, uvs[i][0], uvs[i][1]));

  let bestX: Vec3 | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const {mid, angleDeg} = rayPairMidpoint(rays[i], rays[j]);
      if (angleDeg < minParallaxDeg) continue;
      if (v3Dist(mid, sceneCenter) > Math.max(3.5 * sceneRadius, 2.0)) continue;
      if (
        projectPoint(cams[i], mid).depth <= 0 ||
        projectPoint(cams[j], mid).depth <= 0
      ) {
        continue;
      }
      const sc = robustReprojLoss(mid, cams, uvs, weights);
      if (sc < bestScore) {
        bestScore = sc;
        bestX = mid;
      }
    }
  }
  if (!bestX) bestX = [...sceneCenter];

  const allIdx = cams.map((_, i) => i);
  const Xest = refinePointHuberLM(bestX, cams, uvs, weights, allIdx, 12.0);

  const errs = allIdx.map((i) => {
    const p = projectPoint(cams[i], Xest);
    return p.depth <= 1e-5 || !Number.isFinite(p.u)
      ? 999.0
      : Math.hypot(p.u - uvs[i][0], p.v - uvs[i][1]);
  });
  const sortedErrs = [...errs].sort((a, b) => a - b);
  const medErr = sortedErrs[Math.floor(sortedErrs.length / 2)];
  const thresh = Math.max(outlierPx, 2.5 * medErr);

  let inliers = allIdx.filter((i) => errs[i] <= thresh);
  if (inliers.length < Math.min(3, n)) {
    inliers = [...allIdx]
      .sort((a, b) => errs[a] - errs[b])
      .slice(0, Math.min(3, n));
  }

  const Xfinal = refinePointHuberLM(Xest, cams, uvs, weights, inliers, 10.0);

  const perViewErr: Record<string, number> = {};
  const inlierErrs: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = projectPoint(cams[i], Xfinal);
    const e =
      p.depth <= 1e-5 || !Number.isFinite(p.u)
        ? 999.0
        : Math.hypot(p.u - uvs[i][0], p.v - uvs[i][1]);
    perViewErr[cams[i].name] = Math.round(e * 100) / 100;
    if (inliers.includes(i)) inlierErrs.push(e);
  }
  const meanInlier =
    inlierErrs.reduce((s, x) => s + x, 0) / Math.max(inlierErrs.length, 1);

  return {
    pos: Xfinal,
    inliers: inliers.map((i) => cams[i].name),
    perViewErrPx: perViewErr,
    meanInlierErrPx: Math.round(meanInlier * 100) / 100,
    numViewsInlier: inliers.length,
    numViewsTotal: n,
  };
}

interface JointObservations {
  cams: PreparedCameraView[];
  uvs: Array<[number, number]>;
  ws: number[];
}

function collectObservations(
  views: readonly PreparedCameraView[],
  predictionsByView: PredictionsByView,
  upVec: Vec3,
  fwdVec: Vec3,
  topo: SkeletonTopology,
  swappedViews: Set<string> = new Set()
): Record<string, JointObservations> {
  const orients: Record<string, ViewOrientationInfo> = Object.fromEntries(
    views.map((v) => [v.name, describeViewOrientation(v, upVec, fwdVec)])
  );
  const obs: Record<string, JointObservations> = {};
  for (const jn of topo.jointNames) {
    const jDef = topo.jointMap[jn];
    const cams: PreparedCameraView[] = [];
    const uvs: Array<[number, number]> = [];
    const ws: number[] = [];
    for (const view of views) {
      const vp = predictionsByView[view.name];
      if (!vp) continue;
      const key = swappedViews.has(view.name) ? swapJointSide(jn, topo) : jn;
      const p = vp[key];
      if (
        !p ||
        p.u == null ||
        p.v == null ||
        !Number.isFinite(p.u) ||
        !Number.isFinite(p.v)
      ) {
        continue;
      }
      const conf = Math.max(0.05, Math.min(1.0, Number(p.confidence ?? 0.7)));
      let visW =
        VISIBILITY_WEIGHTS[String(p.visibility ?? 'visible').toLowerCase()] ??
        0.7;
      const orient = orients[view.name];
      if (orient.isSideProfile) {
        if (jDef.side === 'l' && orient.nearSide === 'r') visW *= 0.25;
        if (jDef.side === 'r' && orient.nearSide === 'l') visW *= 0.25;
      }
      const w = conf * visW;
      if (w <= 1e-4) continue;
      cams.push(view);
      uvs.push([Number(p.u), Number(p.v)]);
      ws.push(w);
    }
    if (cams.length >= 2) obs[jn] = {cams, uvs, ws};
  }
  return obs;
}

export function triangulateSkeletonMultiView(
  preparedViews: readonly PreparedCameraView[],
  predictionsByView: PredictionsByView,
  options: {
    bboxMin: Vec3;
    bboxMax: Vec3;
    upVec?: Vec3;
    forwardVec?: Vec3;
    topology?: SkeletonTopology | RawSkeletonTopology;
    autoFixViewLRSwaps?: boolean;
  }
): SkeletonTriangulationResult {
  const topo = normalizeTopology(options.topology ?? HUMANOID_TOPOLOGY);
  const upVec: Vec3 = options.upVec ?? [0, 1, 0];
  const forwardVec: Vec3 = options.forwardVec ?? [0, 0, 1];
  const autoFixViewLRSwaps = options.autoFixViewLRSwaps ?? true;

  const sceneCenter = v3Scale(v3Add(options.bboxMin, options.bboxMax), 0.5);
  const sceneRadius = 0.5 * v3Dist(options.bboxMin, options.bboxMax);
  const up = v3Norm(upVec);
  const fwd = v3Norm(v3Sub(forwardVec, v3Scale(up, v3Dot(forwardVec, up))));
  const charLeft = v3Norm(v3Cross(up, fwd));

  const swappedViews = new Set<string>();
  if (
    autoFixViewLRSwaps &&
    preparedViews.length >= 4 &&
    topo.symmetryPairs.length >= 2
  ) {
    const obs0 = collectObservations(
      preparedViews,
      predictionsByView,
      up,
      fwd,
      topo
    );
    const pos0: Record<string, Vec3> = {};
    for (const [jn, o] of Object.entries(obs0)) {
      pos0[jn] = triangulateJointRobust(
        o.cams,
        o.uvs,
        o.ws,
        sceneCenter,
        sceneRadius
      ).pos;
    }
    for (const view of preparedViews) {
      const vp = predictionsByView[view.name] ?? {};
      let sumOrig = 0;
      let sumSwap = 0;
      let cnt = 0;
      for (const [jl, jr] of topo.symmetryPairs) {
        if (!pos0[jl] || !pos0[jr] || !vp[jl] || !vp[jr]) continue;
        const pl = projectPoint(view, pos0[jl]);
        const pr = projectPoint(view, pos0[jr]);
        if (pl.depth <= 0 || pr.depth <= 0) continue;
        sumOrig +=
          0.5 *
          (Math.hypot(pl.u - vp[jl].u, pl.v - vp[jl].v) +
            Math.hypot(pr.u - vp[jr].u, pr.v - vp[jr].v));
        sumSwap +=
          0.5 *
          (Math.hypot(pl.u - vp[jr].u, pl.v - vp[jr].v) +
            Math.hypot(pr.u - vp[jl].u, pr.v - vp[jl].v));
        cnt++;
      }
      if (cnt >= Math.min(4, topo.symmetryPairs.length)) {
        const mo = sumOrig / cnt;
        const ms = sumSwap / cnt;
        if (ms < 0.6 * mo && mo - ms > 25.0) swappedViews.add(view.name);
      }
    }
  }

  const obs = collectObservations(
    preparedViews,
    predictionsByView,
    up,
    fwd,
    topo,
    swappedViews
  );
  const joints: Record<string, JointTriangulationResult> = {};
  for (const jn of topo.jointNames) {
    if (!obs[jn]) continue;
    const o = obs[jn];
    joints[jn] = triangulateJointRobust(
      o.cams,
      o.uvs,
      o.ws,
      sceneCenter,
      sceneRadius
    );
  }

  // Generalized global L/R handedness check across all symmetry pairs.
  let globalSwap = false;
  const lrDots: number[] = [];
  for (const [jl, jr] of topo.symmetryPairs) {
    if (joints[jl] && joints[jr]) {
      lrDots.push(v3Dot(v3Sub(joints[jl].pos, joints[jr].pos), charLeft));
    }
  }
  if (lrDots.length > 0 && lrDots.reduce((a, b) => a + b, 0) < 0) {
    globalSwap = true;
    for (const [jl, jr] of topo.symmetryPairs) {
      if (joints[jl] && joints[jr]) {
        const tmp = joints[jl];
        joints[jl] = joints[jr];
        joints[jr] = tmp;
      }
    }
  }

  const inlierErrs = Object.values(joints).map((j) => j.meanInlierErrPx);
  const meanInlierReprojPx =
    inlierErrs.reduce((a, b) => a + b, 0) / Math.max(inlierErrs.length, 1);

  return {
    joints,
    swappedViewsCorrected: [...swappedViews].sort(),
    globalLRSwappedCorrected: globalSwap,
    meanInlierReprojPx: Math.round(meanInlierReprojPx * 100) / 100,
  };
}

// ============================================================================
// Pure-TS AABB BVH + Moller-Trumbore Raycast + Closest-Point-on-Triangle
// ============================================================================

export function extractTrianglesFromThreeObject(
  object3D: THREE.Object3D
): MeshTriangles {
  object3D.updateMatrixWorld(true);
  const posList: number[] = [];
  const idxList: number[] = [];
  let vertOffset = 0;

  object3D.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geom = mesh.geometry;
    const posAttr = geom.getAttribute('position');
    if (!posAttr) return;
    const m = mesh.matrixWorld.elements;
    const n = posAttr.count;
    for (let i = 0; i < n; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      posList.push(
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14]
      );
    }
    const index = geom.getIndex();
    if (index) {
      for (let i = 0; i + 2 < index.count; i += 3) {
        idxList.push(
          index.getX(i) + vertOffset,
          index.getX(i + 1) + vertOffset,
          index.getX(i + 2) + vertOffset
        );
      }
    } else {
      for (let i = 0; i + 2 < n; i += 3) {
        idxList.push(i + vertOffset, i + 1 + vertOffset, i + 2 + vertOffset);
      }
    }
    vertOffset += n;
  });

  return {
    positions: new Float32Array(posList),
    indices: new Uint32Array(idxList),
  };
}

export function buildMeshBVH(
  positions: Float32Array,
  indices: Uint32Array,
  maxLeafTris = 8
): MeshBVH {
  const numTris = Math.floor(indices.length / 3);
  const triCentroids = new Float32Array(numTris * 3);
  const triBounds = new Float32Array(numTris * 6);
  const triOrder = new Uint32Array(numTris);

  let gMinX = Infinity;
  let gMinY = Infinity;
  let gMinZ = Infinity;
  let gMaxX = -Infinity;
  let gMaxY = -Infinity;
  let gMaxZ = -Infinity;

  for (let t = 0; t < numTris; t++) {
    triOrder[t] = t;
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;
    const x0 = positions[i0];
    const y0 = positions[i0 + 1];
    const z0 = positions[i0 + 2];
    const x1 = positions[i1];
    const y1 = positions[i1 + 1];
    const z1 = positions[i1 + 2];
    const x2 = positions[i2];
    const y2 = positions[i2 + 1];
    const z2 = positions[i2 + 2];

    const minX = Math.min(x0, x1, x2);
    const maxX = Math.max(x0, x1, x2);
    const minY = Math.min(y0, y1, y2);
    const maxY = Math.max(y0, y1, y2);
    const minZ = Math.min(z0, z1, z2);
    const maxZ = Math.max(z0, z1, z2);
    triBounds[t * 6] = minX;
    triBounds[t * 6 + 1] = minY;
    triBounds[t * 6 + 2] = minZ;
    triBounds[t * 6 + 3] = maxX;
    triBounds[t * 6 + 4] = maxY;
    triBounds[t * 6 + 5] = maxZ;
    triCentroids[t * 3] = (x0 + x1 + x2) / 3;
    triCentroids[t * 3 + 1] = (y0 + y1 + y2) / 3;
    triCentroids[t * 3 + 2] = (z0 + z1 + z2) / 3;

    if (minX < gMinX) gMinX = minX;
    if (maxX > gMaxX) gMaxX = maxX;
    if (minY < gMinY) gMinY = minY;
    if (maxY > gMaxY) gMaxY = maxY;
    if (minZ < gMinZ) gMinZ = minZ;
    if (maxZ > gMaxZ) gMaxZ = maxZ;
  }

  const buildNode = (start: number, end: number): BVHNode => {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const b = triOrder[i] * 6;
      if (triBounds[b] < minX) minX = triBounds[b];
      if (triBounds[b + 1] < minY) minY = triBounds[b + 1];
      if (triBounds[b + 2] < minZ) minZ = triBounds[b + 2];
      if (triBounds[b + 3] > maxX) maxX = triBounds[b + 3];
      if (triBounds[b + 4] > maxY) maxY = triBounds[b + 4];
      if (triBounds[b + 5] > maxZ) maxZ = triBounds[b + 5];
    }
    const count = end - start;
    const node: BVHNode = {
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      start,
      count,
      left: null,
      right: null,
    };
    if (count <= maxLeafTris) return node;

    const ex = maxX - minX;
    const ey = maxY - minY;
    const ez = maxZ - minZ;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    const midVal =
      0.5 * (axis === 0 ? minX + maxX : axis === 1 ? minY + maxY : minZ + maxZ);

    let lo = start;
    let hi = end - 1;
    while (lo <= hi) {
      if (triCentroids[triOrder[lo] * 3 + axis] < midVal) {
        lo++;
      } else {
        const tmp = triOrder[lo];
        triOrder[lo] = triOrder[hi];
        triOrder[hi] = tmp;
        hi--;
      }
    }
    let split = lo;
    if (split === start || split === end) split = (start + end) >> 1;

    node.count = 0;
    node.left = buildNode(start, split);
    node.right = buildNode(split, end);
    return node;
  };

  const root = numTris > 0 ? buildNode(0, numTris) : null;
  return {
    root,
    positions,
    indices,
    triOrder,
    bboxMin: [gMinX, gMinY, gMinZ],
    bboxMax: [gMaxX, gMaxY, gMaxZ],
  };
}

function rayAABBHit(
  node: BVHNode,
  ox: number,
  oy: number,
  oz: number,
  invDx: number,
  invDy: number,
  invDz: number,
  maxT: number
): boolean {
  let t1 = (node.minX - ox) * invDx;
  let t2 = (node.maxX - ox) * invDx;
  let tmin = Math.min(t1, t2);
  let tmax = Math.max(t1, t2);

  t1 = (node.minY - oy) * invDy;
  t2 = (node.maxY - oy) * invDy;
  tmin = Math.max(tmin, Math.min(t1, t2));
  tmax = Math.min(tmax, Math.max(t1, t2));

  t1 = (node.minZ - oz) * invDz;
  t2 = (node.maxZ - oz) * invDz;
  tmin = Math.max(tmin, Math.min(t1, t2));
  tmax = Math.min(tmax, Math.max(t1, t2));

  return tmax >= Math.max(tmin, 0.0) && tmin <= maxT;
}

function rayTriangleHit(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number
): number {
  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-10) return -1;
  const invDet = 1.0 / det;
  const tx = ox - ax;
  const ty = oy - ay;
  const tz = oz - az;
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-6 || u > 1.0 + 1e-6) return -1;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < -1e-6 || u + v > 1.0 + 1e-6) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t > 1e-6 ? t : -1;
}

export function bvhRaycastAllT(
  bvh: MeshBVH,
  origin: readonly number[],
  dir: readonly number[],
  maxT = Infinity
): number[] {
  if (!bvh.root) return [];
  const [ox, oy, oz] = origin;
  const [dx, dy, dz] = dir;
  const invDx = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12;
  const invDy = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12;
  const invDz = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;
  const hits: number[] = [];
  const stack: BVHNode[] = [bvh.root];
  const {positions: pos, indices: idx, triOrder} = bvh;

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!rayAABBHit(node, ox, oy, oz, invDx, invDy, invDz, maxT)) continue;
    if (node.count > 0) {
      for (let i = 0; i < node.count; i++) {
        const t = triOrder[node.start + i];
        const i0 = idx[t * 3] * 3;
        const i1 = idx[t * 3 + 1] * 3;
        const i2 = idx[t * 3 + 2] * 3;
        const thit = rayTriangleHit(
          ox,
          oy,
          oz,
          dx,
          dy,
          dz,
          pos[i0],
          pos[i0 + 1],
          pos[i0 + 2],
          pos[i1],
          pos[i1 + 1],
          pos[i1 + 2],
          pos[i2],
          pos[i2 + 1],
          pos[i2 + 2]
        );
        if (thit > 0 && thit <= maxT) hits.push(thit);
      }
    } else {
      if (node.left) stack.push(node.left);
      if (node.right) stack.push(node.right);
    }
  }
  if (hits.length <= 1) return hits;
  hits.sort((a, b) => a - b);
  const dedup = [hits[0]];
  for (let i = 1; i < hits.length; i++) {
    if (hits[i] - dedup[dedup.length - 1] > 1e-4) dedup.push(hits[i]);
  }
  return dedup;
}

export function bvhRaycastNearest(
  bvh: MeshBVH,
  origin: readonly number[],
  dir: readonly number[],
  maxT = Infinity
): number | null {
  const hits = bvhRaycastAllT(bvh, origin, dir, maxT);
  return hits.length > 0 ? hits[0] : null;
}

export function isPointInsideBVH(bvh: MeshBVH, pt: readonly number[]): boolean {
  let odd = 0;
  for (let i = 0; i < RAY_DIRS_26.length; i++) {
    if (bvhRaycastAllT(bvh, pt, RAY_DIRS_26[i]).length % 2 === 1) odd++;
  }
  return odd > RAY_DIRS_26.length / 2;
}

function closestPointOnTriangle(
  p: readonly number[],
  a: Vec3,
  b: Vec3,
  c: Vec3
): Vec3 {
  const ab = v3Sub(b, a);
  const ac = v3Sub(c, a);
  const ap = v3Sub(p, a);
  const d1 = v3Dot(ab, ap);
  const d2 = v3Dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = v3Sub(p, b);
  const d3 = v3Dot(ab, bp);
  const d4 = v3Dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return v3Add(a, v3Scale(ab, v));
  }
  const cp = v3Sub(p, c);
  const d5 = v3Dot(ab, cp);
  const d6 = v3Dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return v3Add(a, v3Scale(ac, w));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return v3Add(b, v3Scale(v3Sub(c, b), w));
  }
  const denom = 1.0 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return v3Add(a, v3Add(v3Scale(ab, v), v3Scale(ac, w)));
}

function pointAABBMinDistSq(pt: readonly number[], node: BVHNode): number {
  const dx =
    pt[0] < node.minX
      ? node.minX - pt[0]
      : pt[0] > node.maxX
        ? pt[0] - node.maxX
        : 0;
  const dy =
    pt[1] < node.minY
      ? node.minY - pt[1]
      : pt[1] > node.maxY
        ? pt[1] - node.maxY
        : 0;
  const dz =
    pt[2] < node.minZ
      ? node.minZ - pt[2]
      : pt[2] > node.maxZ
        ? pt[2] - node.maxZ
        : 0;
  return dx * dx + dy * dy + dz * dz;
}

export function bvhClosestPoint(
  bvh: MeshBVH,
  pt: readonly number[]
): BVHClosestPoint {
  if (!bvh.root) {
    return {point: [pt[0], pt[1], pt[2]], normal: [0, 1, 0], dist: Infinity};
  }
  let bestDistSq = Infinity;
  let bestPt: Vec3 = [pt[0], pt[1], pt[2]];
  let bestNormal: Vec3 = [0, 1, 0];
  const {positions: pos, indices: idx, triOrder} = bvh;

  const visit = (node: BVHNode): void => {
    if (pointAABBMinDistSq(pt, node) >= bestDistSq) return;
    if (node.count > 0) {
      for (let i = 0; i < node.count; i++) {
        const t = triOrder[node.start + i];
        const i0 = idx[t * 3] * 3;
        const i1 = idx[t * 3 + 1] * 3;
        const i2 = idx[t * 3 + 2] * 3;
        const a: Vec3 = [pos[i0], pos[i0 + 1], pos[i0 + 2]];
        const b: Vec3 = [pos[i1], pos[i1 + 1], pos[i1 + 2]];
        const c: Vec3 = [pos[i2], pos[i2 + 1], pos[i2 + 2]];
        const q = closestPointOnTriangle(pt, a, b, c);
        const dx = pt[0] - q[0];
        const dy = pt[1] - q[1];
        const dz = pt[2] - q[2];
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestPt = q;
          bestNormal = v3Norm(v3Cross(v3Sub(b, a), v3Sub(c, a)));
        }
      }
    } else if (node.left && node.right) {
      const dl = pointAABBMinDistSq(pt, node.left);
      const dr = pointAABBMinDistSq(pt, node.right);
      if (dl < dr) {
        if (dl < bestDistSq) visit(node.left);
        if (dr < bestDistSq) visit(node.right);
      } else {
        if (dr < bestDistSq) visit(node.right);
        if (dl < bestDistSq) visit(node.left);
      }
    }
  };

  visit(bvh.root);
  return {point: bestPt, normal: bestNormal, dist: Math.sqrt(bestDistSq)};
}

// ============================================================================
// Symmetry Regularization & Thin-Structure-Safe Mesh-Interior BVH Refinement
// ============================================================================

export function regularizeSkeletonSymmetry(
  positions: Record<string, Vec3>,
  options: {
    bboxMin: Vec3;
    bboxMax: Vec3;
    upVec?: Vec3;
    forwardVec?: Vec3;
    topology?: SkeletonTopology | RawSkeletonTopology;
    symmetryOffset?: number | null;
    midlineStrength?: number;
    bilateralStrength?: number;
    meshIsSymmetric?: boolean;
  }
): {positions: Record<string, Vec3>; symmetryOffset: number} {
  const topo = normalizeTopology(options.topology ?? HUMANOID_TOPOLOGY);
  const up = v3Norm(options.upVec ?? [0, 1, 0]);
  const fwdIn = options.forwardVec ?? [0, 0, 1];
  const fwd = v3Norm(v3Sub(fwdIn, v3Scale(up, v3Dot(fwdIn, up))));
  const left = v3Norm(v3Cross(up, fwd));
  const diag = v3Sub(options.bboxMax, options.bboxMin);
  const extent = Math.max(
    Math.abs(v3Dot(diag, up)),
    Math.abs(v3Dot(diag, fwd)),
    Math.abs(v3Dot(diag, left)),
    1e-5
  );
  const height = Math.abs(v3Dot(diag, up));
  const center = v3Scale(v3Add(options.bboxMin, options.bboxMax), 0.5);
  const symOff = options.symmetryOffset ?? v3Dot(center, left);
  const midlineStrength = options.midlineStrength ?? 0.85;
  const bilateralStrength = options.bilateralStrength ?? 0.65;
  const meshIsSymmetric = options.meshIsSymmetric ?? true;

  const reg: Record<string, Vec3> = {};
  for (const [k, v] of Object.entries(positions)) reg[k] = [v[0], v[1], v[2]];

  for (const jn of topo.midlineJoints) {
    if (!reg[jn]) continue;
    const jDef = topo.jointMap[jn];
    const lat = v3Dot(reg[jn], left);
    const offRatio = Math.abs(lat - symOff) / extent;
    const isFlexibleMid =
      jDef.chain === 'tail' || jDef.chain === 'neck' || jDef.chain === 'head';
    const str = isFlexibleMid && offRatio > 0.07 ? 0.0 : midlineStrength;
    if (str > 0) {
      const newLat = lat * (1 - str) + symOff * str;
      reg[jn] = v3Add(reg[jn], v3Scale(left, newLat - lat));
    }
  }

  for (const [jl, jr] of topo.symmetryPairs) {
    if (!reg[jl] || !reg[jr]) continue;
    const pl = reg[jl];
    const pr = reg[jr];
    const prMirror = v3Sub(pr, v3Scale(left, 2 * (v3Dot(pr, left) - symOff)));
    const asymRatio = v3Dist(pl, prMirror) / extent;
    const s = meshIsSymmetric && asymRatio < 0.14 ? bilateralStrength : 0;
    if (s > 0) {
      const targetL = v3Scale(v3Add(pl, prMirror), 0.5);
      let plNew = v3Add(v3Scale(pl, 1 - s), v3Scale(targetL, s));
      let prNew = v3Sub(
        plNew,
        v3Scale(left, 2 * (v3Dot(plNew, left) - symOff))
      );
      if (v3Dot(v3Sub(plNew, prNew), left) < 0) [plNew, prNew] = [prNew, plNew];
      reg[jl] = plNew;
      reg[jr] = prNew;
    }
  }

  if (topo.topology_type === 'humanoid') {
    const spineOrder = [
      'hips',
      'spine',
      'chest',
      'neck',
      'head',
      'head_top',
    ].filter((j) => Boolean(reg[j]));
    const minGap = 0.015 * height;
    for (let i = 1; i < spineOrder.length; i++) {
      const prev = spineOrder[i - 1];
      const cur = spineOrder[i];
      const hp = v3Dot(reg[prev], up);
      const hc = v3Dot(reg[cur], up);
      if (hc < hp + minGap) {
        reg[cur] = v3Add(reg[cur], v3Scale(up, hp + minGap - hc));
      }
    }
    for (const [side, sgn] of [
      ['l', 1],
      ['r', -1],
    ] as const) {
      const ch = reg.chest;
      const sh = reg[`shoulder_${side}`];
      const ua = reg[`upper_arm_${side}`];
      if (ch && sh && ua) {
        const lc = v3Dot(ch, left) * sgn;
        const ls = v3Dot(sh, left) * sgn;
        const lu = v3Dot(ua, left) * sgn;
        if (!(lc < ls && ls < lu)) {
          reg[`shoulder_${side}`] = v3Add(v3Scale(ch, 0.55), v3Scale(ua, 0.45));
        }
      }
      const ul = reg[`upper_leg_${side}`];
      const ll = reg[`lower_leg_${side}`];
      const ft = reg[`foot_${side}`];
      const to = reg[`toe_${side}`];
      if (ul && ll && ft) {
        if (!(v3Dot(ul, up) > v3Dot(ll, up) && v3Dot(ll, up) > v3Dot(ft, up))) {
          reg[`lower_leg_${side}`] = v3Scale(v3Add(ul, ft), 0.5);
        }
      }
      if (ft && to && v3Dot(to, fwd) < v3Dot(ft, fwd) + 0.01 * height) {
        reg[`toe_${side}`] = v3Add(ft, v3Scale(fwd, 0.04 * height));
      }
    }
  } else {
    for (const [chainName, jList] of Object.entries(topo.chains)) {
      if (!chainName.includes('leg')) continue;
      const upJ = jList.find((n) => n.includes('upper_leg'));
      const loJ = jList.find((n) => n.includes('lower_leg'));
      const ftJ = jList.find((n) => n.includes('foot'));
      const toJ = jList.find((n) => n.includes('toe'));
      if (upJ && loJ && ftJ && reg[upJ] && reg[loJ] && reg[ftJ]) {
        if (
          !(
            v3Dot(reg[upJ], up) > v3Dot(reg[loJ], up) &&
            v3Dot(reg[loJ], up) > v3Dot(reg[ftJ], up)
          )
        ) {
          reg[loJ] = v3Scale(v3Add(reg[upJ], reg[ftJ]), 0.5);
        }
      }
      if (
        ftJ &&
        toJ &&
        reg[ftJ] &&
        reg[toJ] &&
        v3Dot(reg[toJ], fwd) < v3Dot(reg[ftJ], fwd) + 0.005 * extent
      ) {
        reg[toJ] = v3Add(reg[ftJ], v3Scale(fwd, 0.03 * extent));
      }
    }
  }

  return {positions: reg, symmetryOffset: symOff};
}

export function refineSkeletonInsideMeshBVH(
  bvh: MeshBVH,
  positions: Record<string, Vec3>,
  options: {
    upVec?: Vec3;
    forwardVec?: Vec3;
    topology?: SkeletonTopology | RawSkeletonTopology;
  } = {}
): {positions: Record<string, Vec3>; report: Record<string, BVHJointReport>} {
  const topo = normalizeTopology(options.topology ?? HUMANOID_TOPOLOGY);
  const up = v3Norm(options.upVec ?? [0, 1, 0]);
  const fwdIn = options.forwardVec ?? [0, 0, 1];
  const fwd = v3Norm(v3Sub(fwdIn, v3Scale(up, v3Dot(fwdIn, up))));
  const left = v3Norm(v3Cross(up, fwd));
  const diag = v3Sub(bvh.bboxMax, bvh.bboxMin);
  const height = Math.abs(v3Dot(diag, up));
  const extent = Math.max(
    height,
    Math.abs(v3Dot(diag, fwd)),
    Math.abs(v3Dot(diag, left)),
    1e-5
  );

  const refined: Record<string, Vec3> = {};
  const report: Record<string, BVHJointReport> = {};

  for (const jn of topo.jointNames) {
    if (!positions[jn]) continue;
    const jDef = topo.jointMap[jn];
    const pt = positions[jn];
    const isTip = jDef.isSurfaceTip;
    const isThin = jDef.isThinStructure;
    const isMid = jDef.side === 'midline';
    const minClear =
      (isThin ? 0.003 : isTip ? 0.008 : 0.016) *
      (topo.topology_type === 'humanoid' ? height : extent);

    const inside0 = isPointInsideBVH(bvh, pt);
    const near0 = bvhClosestPoint(bvh, pt);
    let p: Vec3 = [pt[0], pt[1], pt[2]];

    if (!inside0) {
      let inward = v3Scale(near0.normal, -1);
      const epsProbe = (isThin ? 0.0012 : 0.005) * extent;
      if (
        !isPointInsideBVH(bvh, v3Add(near0.point, v3Scale(inward, epsProbe)))
      ) {
        inward = v3Scale(inward, -1);
      }
      const probe = v3Add(near0.point, v3Scale(inward, epsProbe));
      const maxRay = (isThin ? 0.12 : 0.35) * extent;
      const oppT = bvhRaycastNearest(bvh, probe, inward, maxRay);
      if (oppT !== null && oppT > 1e-4) {
        const totalThick = oppT + epsProbe;
        const depth = isThin
          ? Math.min(0.48 * totalThick, Math.max(minClear, 0.008 * extent))
          : isTip
            ? Math.min(0.35 * totalThick, Math.max(minClear, 0.015 * extent))
            : Math.min(
                0.5 * totalThick,
                Math.max(minClear * 1.5, 0.03 * extent)
              );
        p = v3Add(near0.point, v3Scale(inward, depth));
      } else {
        p = v3Add(
          near0.point,
          v3Scale(inward, Math.max(minClear, 0.012 * extent))
        );
      }
      if (!isPointInsideBVH(bvh, p)) {
        const fracs = isThin
          ? [0.0015, 0.003, 0.005, 0.008, 0.012, 0.02, 0.035]
          : [0.01, 0.02, 0.035, 0.05, 0.08];
        for (const frac of fracs) {
          const cand = v3Add(near0.point, v3Scale(inward, frac * extent));
          if (isPointInsideBVH(bvh, cand)) {
            p = cand;
            break;
          }
        }
      }
      if (!isPointInsideBVH(bvh, p) && jDef.parent && refined[jDef.parent]) {
        const par = refined[jDef.parent];
        for (let step = 1; step <= 12; step++) {
          const alpha = step / 12;
          const cand = v3Add(
            v3Scale(near0.point, 1 - alpha),
            v3Scale(par, alpha)
          );
          if (isPointInsideBVH(bvh, cand)) {
            p = cand;
            break;
          }
        }
      }
    }

    const inside1 = isPointInsideBVH(bvh, p);
    const near1 = bvhClosestPoint(bvh, p);
    if (inside1 && !isTip && near1.dist < minClear) {
      let away = v3Sub(p, near1.point);
      away = v3Len(away) > 1e-6 ? v3Norm(away) : v3Scale(near1.normal, -1);
      const oppT = bvhRaycastNearest(
        bvh,
        p,
        away,
        (isThin ? 0.12 : 0.25) * extent
      );
      if (oppT !== null) {
        const target = Math.min(minClear, 0.45 * (near1.dist + oppT));
        const step = Math.max(0, target - near1.dist);
        const cand = v3Add(p, v3Scale(away, step));
        if (isPointInsideBVH(bvh, cand)) p = cand;
      }
    }

    if (isMid && !isTip && !isThin && isPointInsideBVH(bvh, p)) {
      if (topo.topology_type === 'humanoid') {
        const df = bvhRaycastNearest(bvh, p, fwd, 0.45 * height);
        const db = bvhRaycastNearest(bvh, p, v3Scale(fwd, -1), 0.45 * height);
        if (df !== null && db !== null) {
          const ratio = Math.min(df, db) / Math.max(df + db, 1e-5);
          if (ratio < 0.22) {
            const cand = v3Add(p, v3Scale(fwd, 0.25 * (df - db)));
            if (isPointInsideBVH(bvh, cand)) p = cand;
          }
        }
      } else {
        const du = bvhRaycastNearest(bvh, p, up, 0.25 * extent);
        const dd = bvhRaycastNearest(bvh, p, v3Scale(up, -1), 0.25 * extent);
        if (du !== null && dd !== null) {
          const ratio = Math.min(du, dd) / Math.max(du + dd, 1e-5);
          if (ratio < 0.22) {
            const cand = v3Add(p, v3Scale(up, 0.25 * (du - dd)));
            if (isPointInsideBVH(bvh, cand)) p = cand;
          }
        }
      }
    }

    const insideFinal = isPointInsideBVH(bvh, p);
    const nearFinal = bvhClosestPoint(bvh, p);
    refined[jn] = p;
    report[jn] = {
      insideBefore: inside0,
      insideAfter: insideFinal,
      clearanceAfter:
        Math.round((insideFinal ? nearFinal.dist : -nearFinal.dist) * 100000) /
        100000,
      snapDistance: Math.round(v3Dist(p, pt) * 100000) / 100000,
    };
  }

  // Cranium volumetric centroid pull for humanoid `head`.
  if (
    topo.topology_type === 'humanoid' &&
    refined.neck &&
    refined.head_top &&
    refined.head
  ) {
    const hNeck = v3Dot(refined.neck, up);
    const hTop = v3Dot(refined.head_top, up);
    const span = hTop - hNeck;
    if (span > 1e-4) {
      const center = v3Scale(v3Add(bvh.bboxMin, bvh.bboxMax), 0.5);
      const radL = 0.5 * Math.abs(v3Dot(diag, left));
      const radF = 0.5 * Math.abs(v3Dot(diag, fwd));
      const cL = v3Dot(center, left);
      const cF = v3Dot(center, fwd);
      const sum: Vec3 = [0, 0, 0];
      let cnt = 0;
      const zLo = hNeck + 0.15 * span;
      const zHi = hTop - 0.12 * span;
      for (let iz = 0; iz < 7; iz++) {
        const uVal = zLo + (zHi - zLo) * (iz / 6);
        for (let il = 0; il < 9; il++) {
          const lVal = cL + radL * (-0.9 + 1.8 * (il / 8));
          for (let ifw = 0; ifw < 9; ifw++) {
            const fVal = cF + radF * (-0.9 + 1.8 * (ifw / 8));
            const pt = v3Add(
              v3Add(v3Scale(up, uVal), v3Scale(left, lVal)),
              v3Scale(fwd, fVal)
            );
            if (isPointInsideBVH(bvh, pt)) {
              sum[0] += pt[0];
              sum[1] += pt[1];
              sum[2] += pt[2];
              cnt++;
            }
          }
        }
      }
      if (cnt >= 10) {
        const centroid = v3Scale(sum, 1 / cnt);
        let delta = v3Sub(centroid, refined.head);
        const maxPull = 0.08 * height;
        if (v3Len(delta) > maxPull) delta = v3Scale(v3Norm(delta), maxPull);
        const cand = v3Add(refined.head, v3Scale(delta, 0.6));
        if (isPointInsideBVH(bvh, cand)) {
          refined.head = cand;
          report.head.insideAfter = true;
        }
      }
    }
  }

  return {positions: refined, report};
}

export interface BuildSkeletonOnlineOptions extends VisionCallOptions {
  views: readonly CameraViewInput[];
  meshTriangles: MeshTriangles | THREE.Object3D;
  predictionsByView?: PredictionsByView | null;
  topology?: SkeletonTopology | RawSkeletonTopology | null;
  autoDiscoverTopology?: boolean;
  upVec?: Vec3;
  forwardVec?: Vec3;
  coordSpace?: string;
  concurrency?: number;
}

/**
 * High-level online entrypoint: optionally discovers creature topology from
 * multi-view renders, regresses 2D keypoints (or uses provided predictions),
 * triangulates in 3D, applies symmetry regularization, and snaps joints inside
 * the pure-TS AABB BVH.
 */
export async function buildSkeletonOnline(
  options: BuildSkeletonOnlineOptions
): Promise<RigSkeletonData> {
  checkAborted(options.signal);
  const upVec: Vec3 = options.upVec ?? [0, 1, 0];
  const forwardVec: Vec3 = options.forwardVec ?? [0, 0, 1];
  const model = options.model ?? DEFAULT_VISION_RIGGING_MODEL;
  const coordSpace = options.coordSpace ?? 'gltf_y_up';

  const tris: MeshTriangles =
    'positions' in options.meshTriangles && 'indices' in options.meshTriangles
      ? options.meshTriangles
      : extractTrianglesFromThreeObject(options.meshTriangles);
  const bvh = buildMeshBVH(tris.positions, tris.indices);
  const sceneCenter = v3Scale(v3Add(bvh.bboxMin, bvh.bboxMax), 0.5);
  const preparedViews = options.views.map((v) =>
    prepareCameraView(v, sceneCenter)
  );

  let topo: SkeletonTopology;
  if (options.topology) {
    topo = normalizeTopology(options.topology);
  } else if (options.autoDiscoverTopology) {
    topo = await discoverSkeletonTopology(preparedViews, options);
  } else {
    topo = HUMANOID_TOPOLOGY;
  }
  checkAborted(options.signal);

  const preds =
    options.predictionsByView ??
    (await regressKeypointsMultiView(preparedViews, {
      ...options,
      topology: topo,
      upVec,
      forwardVec,
    }));
  checkAborted(options.signal);

  const tri = triangulateSkeletonMultiView(preparedViews, preds, {
    bboxMin: bvh.bboxMin,
    bboxMax: bvh.bboxMax,
    upVec,
    forwardVec,
    topology: topo,
  });

  const rawPos: Record<string, Vec3> = Object.fromEntries(
    Object.entries(tri.joints).map(([k, v]) => [k, v.pos])
  );
  const {positions: regPos, symmetryOffset} = regularizeSkeletonSymmetry(
    rawPos,
    {
      bboxMin: bvh.bboxMin,
      bboxMax: bvh.bboxMax,
      upVec,
      forwardVec,
      topology: topo,
    }
  );

  const {positions: finalPos, report} = refineSkeletonInsideMeshBVH(
    bvh,
    regPos,
    {
      upVec,
      forwardVec,
      topology: topo,
    }
  );

  const up = v3Norm(upVec);
  const fwd = v3Norm(v3Sub(forwardVec, v3Scale(up, v3Dot(forwardVec, up))));
  const left = v3Norm(v3Cross(up, fwd));

  const jointsOut: Record<string, RigJointData> = {};
  for (const jn of topo.jointNames) {
    if (!finalPos[jn]) continue;
    const jDef = topo.jointMap[jn];
    const rollHint =
      jDef.chain.includes('arm') || jDef.chain.includes('wing') ? up : fwd;
    jointsOut[jn] = {
      pos: [
        Math.round(finalPos[jn][0] * 1e5) / 1e5,
        Math.round(finalPos[jn][1] * 1e5) / 1e5,
        Math.round(finalPos[jn][2] * 1e5) / 1e5,
      ],
      parent: jDef.parent,
      chain: jDef.chain,
      side: jDef.side,
      is_surface_tip: jDef.isSurfaceTip,
      is_thin_structure: jDef.isThinStructure,
      roll_hint: [
        Math.round(rollHint[0] * 1e4) / 1e4,
        Math.round(rollHint[1] * 1e4) / 1e4,
        Math.round(rollHint[2] * 1e4) / 1e4,
      ],
      reproj_error_inlier_px: tri.joints[jn]?.meanInlierErrPx ?? null,
      inside_mesh: report[jn]?.insideAfter ?? false,
      inside_mesh_before: report[jn]?.insideBefore ?? false,
      snapped_distance: report[jn]?.snapDistance ?? 0,
    };
  }

  return {
    schema_version: '2.0',
    topology_type: topo.topology_type,
    creature_class: topo.creature_class,
    method: `online_ts_${model}`,
    coordinate_system: {
      coord_space: coordSpace,
      up_axis: up,
      forward_axis: fwd,
      left_axis: left,
      units: 'meters',
      handedness: 'right_handed',
    },
    symmetry_plane: {axis: left, offset: symmetryOffset},
    symmetry_pairs: topo.symmetryPairs,
    chains: topo.chains,
    joints: jointsOut,
    bones: topo.boneEdges
      .filter(([p, c]) => Boolean(jointsOut[p] && jointsOut[c]))
      .map(([p, c]) => ({
        name: c,
        chain: topo.jointMap[c].chain,
        head_joint: p,
        tail_joint: c,
        head: jointsOut[p].pos,
        tail: jointsOut[c].pos,
        parent_bone: topo.parentMap[p],
      })),
    metrics: {
      mean_inlier_reproj_px: tri.meanInlierReprojPx,
      inside_before_count: Object.values(report).filter((r) => r.insideBefore)
        .length,
      inside_after_count: Object.values(report).filter((r) => r.insideAfter)
        .length,
      num_joints: Object.keys(jointsOut).length,
      swapped_views_corrected: tri.swappedViewsCorrected,
      global_lr_swapped_corrected: tri.globalLRSwappedCorrected,
    },
  };
}
