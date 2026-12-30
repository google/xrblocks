/**
 * Depth Anything V2 Metric (Hypersim Small) on LiteRT.js: model constants,
 * input preprocessing and output decoding. Pure functions; the model is run
 * through an injected `runModel` so this file has no LiteRT dependency.
 *
 * Kept self-contained in this demo so it does not depend on another demo.
 *
 * Model I/O (see the model card,
 * https://huggingface.co/litert-community/Depth-Anything-V2-Metric-Hypersim-Small):
 *   input  : [1, 3, 518, 518] float32, ImageNet-normalized RGB, NCHW
 *   output : [1, 518, 518] float32, metric depth in metres (max_depth = 20)
 */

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
 * input when contain-fitted: model pixel = offset + photo pixel · scale.
 */
export function letterboxParams(sourceWidth, sourceHeight) {
  const scale = Math.min(DEPTH_SIZE / sourceWidth, DEPTH_SIZE / sourceHeight);
  const drawW = Math.round(sourceWidth * scale);
  const drawH = Math.round(sourceHeight * scale);
  return {
    scale,
    // Per-axis scales after rounding, exact for mapping pixel edges.
    scaleX: drawW / sourceWidth,
    scaleY: drawH / sourceHeight,
    drawW,
    drawH,
    offX: Math.floor((DEPTH_SIZE - drawW) / 2),
    offY: Math.floor((DEPTH_SIZE - drawH) / 2),
  };
}

/**
 * Contain-fits (letterboxes) `source` into a 518×518 canvas and returns the
 * ImageNet-normalized NCHW float input, the RGBA pixels (for colors), a
 * per-pixel flag marking photo pixels versus padding, and the letterbox
 * geometry.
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
 * Runs one Depth Anything V2 Metric inference.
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
