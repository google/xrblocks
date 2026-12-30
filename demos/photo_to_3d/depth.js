/**
 * Depth Anything V2 Metric (Hypersim Small) on LiteRT.js: image → metric depth
 * map → colored point cloud. Pure functions; the model is run through an
 * injected `runModel` so this file has no LiteRT dependency.
 *
 * Model I/O (see the model card,
 * https://huggingface.co/litert-community/Depth-Anything-V2-Metric-Hypersim-Small):
 *   input  : [1, 3, 518, 518] float32, ImageNet-normalized RGB, NCHW
 *   output : [1, 518, 518] float32, metric depth in metres (max_depth = 20)
 */
import * as THREE from 'three';

const HF =
  'https://huggingface.co/litert-community/Depth-Anything-V2-Metric-Hypersim-Small/resolve/main/';

export const DEPTH_MODEL_URL =
  HF + 'Depth-Anything-V2-Metric-Hypersim-Small-fp32.tflite';
export const DEPTH_MODEL_SIZE_MB = 99;
export const DEPTH_SIZE = 518;
export const DEFAULT_HFOV_DEG = 60;

const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD = [0.229, 0.224, 0.225];

/**
 * Where a `sourceWidth`×`sourceHeight` photo lands inside the 518² model
 * input when contain-fitted.
 */
export function letterboxParams(sourceWidth, sourceHeight) {
  const scale = Math.min(DEPTH_SIZE / sourceWidth, DEPTH_SIZE / sourceHeight);
  const drawW = Math.round(sourceWidth * scale);
  const drawH = Math.round(sourceHeight * scale);
  return {
    scale,
    drawW,
    drawH,
    offX: Math.floor((DEPTH_SIZE - drawW) / 2),
    offY: Math.floor((DEPTH_SIZE - drawH) / 2),
  };
}

/**
 * Contain-fits (letterboxes) `source` into a 518×518 canvas and returns the
 * ImageNet-normalized NCHW float input, the RGBA pixels (for point colors),
 * a per-pixel flag marking photo pixels versus padding, and the letterbox
 * geometry. The whole photo survives so the subject is never cut off; the
 * padding is dropped from the cloud later.
 * @param source - Any `CanvasImageSource` (ImageBitmap, canvas, video).
 * @param ctx - A 2D context of a `DEPTH_SIZE`² canvas (`willReadFrequently`).
 */
export function preprocess(source, sourceWidth, sourceHeight, ctx) {
  const SIZE = DEPTH_SIZE;
  const letterbox = letterboxParams(sourceWidth, sourceHeight);
  const {drawW, drawH, offX, offY} = letterbox;
  // Neutral gray pad so the depth model sees a plausible background rather
  // than a hard black frame.
  ctx.fillStyle = '#7f7f7f';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(
    source,
    0,
    0,
    sourceWidth,
    sourceHeight,
    offX,
    offY,
    drawW,
    drawH
  );
  const {data} = ctx.getImageData(0, 0, SIZE, SIZE);
  const plane = SIZE * SIZE;
  const nchw = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    nchw[i] = (data[i * 4] / 255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
    nchw[plane + i] =
      (data[i * 4 + 1] / 255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
    nchw[2 * plane + i] =
      (data[i * 4 + 2] / 255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
  }
  const valid = new Uint8Array(plane);
  for (let y = offY; y < offY + drawH; y++) {
    for (let x = offX; x < offX + drawW; x++) valid[y * SIZE + x] = 1;
  }
  return {nchw, rgba: data, valid, letterbox};
}

/** Validates the single `[1, 518, 518]` metric depth output buffer. */
export function resolveOutputs(buffers) {
  const plane = DEPTH_SIZE * DEPTH_SIZE;
  const depth = buffers.find((b) => b.length === plane);
  if (buffers.length !== 1 || !depth) {
    throw new Error('unexpected model outputs');
  }
  return {depth};
}

/**
 * Runs one Depth Anything V2 inference.
 * @param model - The compiled model.
 * @param nchw - `[1,3,518,518]` float input from {@link preprocess}.
 * @param runModel - `runModel` from the litert addon (or a test double).
 */
export async function inferDepth(model, nchw, runModel) {
  const start = performance.now();
  const buffers = await runModel(model, [
    {data: nchw, shape: [1, 3, DEPTH_SIZE, DEPTH_SIZE]},
  ]);
  const elapsed = performance.now() - start;
  return {...resolveOutputs(buffers), elapsed};
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

/**
 * Builds a colored `THREE.Points` from the metric depth map, sized as a
 * miniature: the photo's robust (2–98%) width or height, whichever is larger,
 * becomes `targetSize` meters, keeping true proportions.
 *
 * Pixels are unprojected with a centered pinhole camera (`hfovDeg` across the
 * drawn photo width) into three.js camera orientation (x right, y up, -z
 * forward) so the photographed side faces +z. `points.raycast` is disabled:
 * loose points otherwise win every ray test and steal hover and selection
 * from the viewer's own hit surfaces.
 */
export function buildCloud(
  depth,
  rgba,
  valid,
  {
    targetSize = 0.4,
    border = 2,
    hfovDeg = DEFAULT_HFOV_DEG,
    drawWidth = DEPTH_SIZE,
  } = {}
) {
  const SIZE = DEPTH_SIZE;
  const plane = SIZE * SIZE;
  const focal = drawWidth / 2 / Math.tan(THREE.MathUtils.degToRad(hfovDeg) / 2);
  const cx = SIZE / 2;
  const cy = SIZE / 2;
  const positions = [];
  const colors = [];
  let candidates = 0;
  let positive = 0;
  let nonFinite = 0;
  for (let i = 0; i < plane; i++) {
    if (!valid[i]) continue; // letterbox padding — not part of the photo
    const px = i % SIZE;
    const py = (i / SIZE) | 0;
    // Skip pixels next to padding and the outer rim (ambiguous depth smears).
    if (
      !valid[i - 1] ||
      !valid[i + 1] ||
      !valid[i - SIZE] ||
      !valid[i + SIZE] ||
      px < border ||
      px >= SIZE - border ||
      py < border ||
      py >= SIZE - border
    ) {
      continue;
    }
    candidates++;
    const z = depth[i];
    if (!Number.isFinite(z)) {
      nonFinite++;
      continue;
    }
    if (z <= 0) continue;
    positive++;
    const x = ((px + 0.5 - cx) / focal) * z;
    const y = (-(py + 0.5 - cy) / focal) * z;
    positions.push(x, y, -z);
    colors.push(
      rgba[i * 4] / 255,
      rgba[i * 4 + 1] / 255,
      rgba[i * 4 + 2] / 255
    );
  }
  if (positions.length === 0) {
    throw new Error(
      `no valid depth points in this photo (${positive} of ${candidates} ` +
        `pixels positive, ${nonFinite} non-finite)`
    );
  }

  // Trim the far tail (deep background shells dwarf the subject) and the
  // near lip (front-edge streaks) relative to the median depth.
  const count = positions.length / 3;
  const depthSample = [];
  const step = Math.max(1, Math.floor(count / 20000));
  for (let i = 0; i < count; i += step) depthSample.push(-positions[i * 3 + 2]);
  const medianDepth = Math.max(median(depthSample), 1e-6);
  const maxDepth = medianDepth * 3.5;
  const minDepth = medianDepth * 0.45;

  const kept = [];
  const keptColors = [];
  const xs = [];
  const ys = [];
  for (let i = 0; i < count; i++) {
    const d = -positions[i * 3 + 2];
    if (d > maxDepth || d < minDepth) continue;
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    kept.push(x, y, positions[i * 3 + 2]);
    keptColors.push(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]);
    xs.push(x);
    ys.push(y);
  }
  if (kept.length === 0) {
    throw new Error(
      `no valid depth points in this photo (all ${count} fell outside the ` +
        `depth trim around median ${medianDepth.toPrecision(3)})`
    );
  }

  // Robust extent from percentiles so stray points do not shrink the subject.
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const width = percentile(xs, 0.98) - percentile(xs, 0.02);
  const height = percentile(ys, 0.98) - percentile(ys, 0.02);
  const extent = Math.max(width, height, 1e-6);
  const fit = targetSize / extent;
  for (let i = 0; i < kept.length; i++) kept[i] *= fit;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  geometry.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(keptColors, 3)
  );
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  // A few times the sample spacing so the surface reads as solid.
  const pointSize = 2.5 * (targetSize / SIZE);
  const material = new THREE.PointsMaterial({
    size: pointSize,
    vertexColors: true,
    sizeAttenuation: true,
  });
  const cloud = new THREE.Points(geometry, material);
  cloud.name = 'DepthPointCloud';
  cloud.raycast = () => {};
  cloud.userData.basePointSize = pointSize;
  cloud.userData.count = kept.length / 3;
  cloud.userData.medianDepth = medianDepth;
  return cloud;
}

/** Releases the GPU resources of a cloud made by {@link buildCloud}. */
export function disposeCloud(cloud) {
  cloud?.geometry.dispose();
  cloud?.material.dispose();
}
