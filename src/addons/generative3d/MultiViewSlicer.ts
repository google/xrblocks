import {
  FOUR_VIEW_BASES,
  type AlignedOrthographicView,
  type MultiViewStripSet,
  type PixelBounds,
  type RgbaBuffer,
  type SliceMultiViewOptions,
  type SlicedMultiViewSheet,
} from './MultiViewTypes.js';

const DEFAULT_CELL_INSET = 0.012;
const DEFAULT_WORKING_SIZE = 160;
const DEFAULT_TEXTURE_SIZE = 512;
const DEFAULT_DEPTH_THRESHOLD = 0.05;
const DEFAULT_COLOR_TOLERANCE = 32;
const DEFAULT_DILATION_RADIUS = 12;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Extracts a rectangular sub-region from an RGBA image without DOM APIs. */
function cropRgba(
  src: RgbaBuffer,
  x0: number,
  y0: number,
  w: number,
  h: number
): RgbaBuffer {
  const out = new Uint8ClampedArray(w * h * 4);
  const startX = clamp(x0, 0, src.width - 1);
  const copyWidth = Math.min(w, src.width - startX);
  for (let y = 0; y < h; y++) {
    const sy = clamp(y0 + y, 0, src.height - 1);
    const srcOffset = (sy * src.width + startX) * 4;
    const dstOffset = y * w * 4;
    out.set(src.data.subarray(srcOffset, srcOffset + copyWidth * 4), dstOffset);
  }
  return {data: out, width: w, height: h};
}

/** Detects whether a tile carries a native transparent alpha background (Nano Banana 3 RGBA). */
function hasTransparentBackground(tile: RgbaBuffer): boolean {
  const {data, width, height} = tile;
  let borderSamples = 0;
  let transparentBorder = 0;
  const stepX = Math.max(1, Math.floor(width / 24));
  const stepY = Math.max(1, Math.floor(height / 24));
  const check = (x: number, y: number) => {
    borderSamples++;
    if (data[(y * width + x) * 4 + 3] < 48) transparentBorder++;
  };
  for (let x = 0; x < width; x += stepX) {
    check(x, 0);
    check(x, height - 1);
  }
  for (let y = 0; y < height; y += stepY) {
    check(0, y);
    check(width - 1, y);
  }
  return borderSamples > 0 && transparentBorder / borderSamples >= 0.7;
}

/** Builds a clean binary mask directly from a native RGBA alpha channel. */
function alphaTileMask(tile: RgbaBuffer): Uint8Array {
  const {data, width, height} = tile;
  const total = width * height;
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (data[i * 4 + 3] >= 128) mask[i] = 1;
  }
  return mask;
}

/** Estimates a tile's background RGB using the median of border samples. */
function estimateTileBackground(tile: RgbaBuffer): [number, number, number] {
  const {data, width, height} = tile;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const stepX = Math.max(1, Math.floor(width / 16));
  const stepY = Math.max(1, Math.floor(height / 16));

  const pushPixel = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  };

  for (let x = 0; x < width; x += stepX) {
    pushPixel(x, 0);
    pushPixel(x, height - 1);
  }
  for (let y = 0; y < height; y += stepY) {
    pushPixel(0, y);
    pushPixel(width - 1, y);
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  return [rs[mid], gs[mid], bs[mid]];
}

/**
 * Computes a border-connected background mask via BFS flood-fill.
 * Interior pixels sharing the background color stay foreground because they
 * are not connected to the tile border.
 */
function borderFloodFillMask(tile: RgbaBuffer, tolerance: number): Uint8Array {
  const {data, width, height} = tile;
  const total = width * height;
  const [bgR, bgG, bgB] = estimateTileBackground(tile);
  const tolSq = tolerance * tolerance;
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (idx: number) => {
    if (isBg[idx]) return;
    const o = idx * 4;
    if (data[o + 3] < 48) {
      isBg[idx] = 1;
      queue[tail++] = idx;
      return;
    }
    const dr = data[o] - bgR;
    const dg = data[o + 1] - bgG;
    const db = data[o + 2] - bgB;
    if (dr * dr + dg * dg + db * db <= tolSq) {
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) trySeed(idx - 1);
    if (x + 1 < width) trySeed(idx + 1);
    if (y > 0) trySeed(idx - width);
    if (y + 1 < height) trySeed(idx + width);
  }

  const fg = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    fg[i] = isBg[i] ? 0 : 1;
  }
  return fg;
}

/** Extracts a foreground mask from a depth tile (background = pure black). */
function depthTileMask(tile: RgbaBuffer, depthThreshold: number): Uint8Array {
  const {data, width, height} = tile;
  const total = width * height;
  const [bgR, bgG, bgB] = estimateTileBackground(tile);
  const bgLum = (0.299 * bgR + 0.587 * bgG + 0.114 * bgB) / 255;
  const thresh = Math.min(
    0.45,
    Math.max(depthThreshold, bgLum + depthThreshold)
  );
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (data[o + 3] < 24) continue;
    const lum =
      (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]) / 255;
    if (lum > thresh) {
      mask[i] = 1;
    }
  }
  return mask;
}

/** Removes isolated 1px speckles and closes 1px pinholes. */
function cleanBinaryMask(
  mask: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  const step1 = new Uint8Array(total);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * width + x;
        sum += mask[row - 1] + mask[row] + mask[row + 1];
      }
      step1[y * width + x] = sum >= 5 ? 1 : 0;
    }
  }
  return step1;
}

/** Keeps foreground components with at least 1% of the largest component area. */
function pruneTinyComponents(
  mask: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);
  const sizes: number[] = [0];
  let currentLabel = 0;
  let maxArea = 0;

  for (let i = 0; i < total; i++) {
    if (!mask[i] || labels[i] !== 0) continue;
    currentLabel++;
    let head = 0;
    let tail = 0;
    labels[i] = currentLabel;
    queue[tail++] = i;
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;
      if (x > 0 && mask[idx - 1] && labels[idx - 1] === 0) {
        labels[idx - 1] = currentLabel;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < width && mask[idx + 1] && labels[idx + 1] === 0) {
        labels[idx + 1] = currentLabel;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && mask[idx - width] && labels[idx - width] === 0) {
        labels[idx - width] = currentLabel;
        queue[tail++] = idx - width;
      }
      if (y + 1 < height && mask[idx + width] && labels[idx + width] === 0) {
        labels[idx + width] = currentLabel;
        queue[tail++] = idx + width;
      }
    }
    sizes.push(tail);
    if (tail > maxArea) maxArea = tail;
  }

  if (maxArea === 0) return mask;
  const minKeep = Math.max(8, Math.floor(maxArea * 0.01));
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const label = labels[i];
    if (label > 0 && sizes[label] >= minKeep) {
      out[i] = 1;
    }
  }
  return out;
}

/** Computes tight pixel bounding box of non-zero mask pixels, or null if empty. */
export function computeMaskBounds(
  mask: Uint8Array,
  width: number,
  height: number
): PixelBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  return {
    minX,
    minY,
    maxX: maxX + 1,
    maxY: maxY + 1,
    width: bw,
    height: bh,
    centerX: minX + bw * 0.5,
    centerY: minY + bh * 0.5,
  };
}

/** Bilinearly samples RGBA from `tile` at continuous coordinates `(sx, sy)`. */
function sampleRgbaBilinear(
  tile: RgbaBuffer,
  sx: number,
  sy: number,
  out: Uint8ClampedArray,
  dstOffset: number
): void {
  const {data, width, height} = tile;
  if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) {
    out[dstOffset] = 0;
    out[dstOffset + 1] = 0;
    out[dstOffset + 2] = 0;
    out[dstOffset + 3] = 0;
    return;
  }
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const fx = sx - x0;
  const fy = sy - y0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  out[dstOffset] = Math.round(
    data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11
  );
  out[dstOffset + 1] = Math.round(
    data[i00 + 1] * w00 +
      data[i10 + 1] * w10 +
      data[i01 + 1] * w01 +
      data[i11 + 1] * w11
  );
  out[dstOffset + 2] = Math.round(
    data[i00 + 2] * w00 +
      data[i10 + 2] * w10 +
      data[i01 + 2] * w01 +
      data[i11 + 2] * w11
  );
  out[dstOffset + 3] = Math.round(
    data[i00 + 3] * w00 +
      data[i10 + 3] * w10 +
      data[i01 + 3] * w01 +
      data[i11 + 3] * w11
  );
}

/**
 * Resamples a source tile into a uniform canonical square canvas where
 * `orthoHalfSpan` object units map to half the canvas width/height.
 */
function resampleAlignedTile(
  src: RgbaBuffer,
  bounds: PixelBounds,
  halfWidth: number,
  halfHeight: number,
  orthoHalfSpan: number,
  outSize: number
): RgbaBuffer {
  const out = new Uint8ClampedArray(outSize * outSize * 4);
  const invSize = 1 / outSize;
  const scaleX = bounds.width / (2 * halfWidth);
  const scaleY = bounds.height / (2 * halfHeight);

  for (let y = 0; y < outSize; y++) {
    const objY = (0.5 - (y + 0.5) * invSize) * (2 * orthoHalfSpan);
    const sy = bounds.centerY - objY * scaleY - 0.5;
    for (let x = 0; x < outSize; x++) {
      const objX = ((x + 0.5) * invSize - 0.5) * (2 * orthoHalfSpan);
      const sx = bounds.centerX + objX * scaleX - 0.5;
      sampleRgbaBilinear(src, sx, sy, out, (y * outSize + x) * 4);
    }
  }
  return {data: out, width: outSize, height: outSize};
}

/** Resamples a binary foreground mask into the canonical square canvas. */
function resampleAlignedMask(
  mask: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  bounds: PixelBounds,
  halfWidth: number,
  halfHeight: number,
  orthoHalfSpan: number,
  outSize: number
): Uint8Array {
  const out = new Uint8Array(outSize * outSize);
  const invSize = 1 / outSize;
  const scaleX = bounds.width / (2 * halfWidth);
  const scaleY = bounds.height / (2 * halfHeight);

  for (let y = 0; y < outSize; y++) {
    const objY = (0.5 - (y + 0.5) * invSize) * (2 * orthoHalfSpan);
    const sy = bounds.centerY - objY * scaleY - 0.5;
    if (sy < 0 || sy > srcHeight - 1) continue;
    const y0 = Math.floor(sy);
    const y1 = Math.min(y0 + 1, srcHeight - 1);
    const fy = sy - y0;
    for (let x = 0; x < outSize; x++) {
      const objX = ((x + 0.5) * invSize - 0.5) * (2 * orthoHalfSpan);
      const sx = bounds.centerX + objX * scaleX - 0.5;
      if (sx < 0 || sx > srcWidth - 1) continue;
      const x0 = Math.floor(sx);
      const x1 = Math.min(x0 + 1, srcWidth - 1);
      const fx = sx - x0;
      const val =
        mask[y0 * srcWidth + x0] * (1 - fx) * (1 - fy) +
        mask[y0 * srcWidth + x1] * fx * (1 - fy) +
        mask[y1 * srcWidth + x0] * (1 - fx) * fy +
        mask[y1 * srcWidth + x1] * fx * fy;
      if (val >= 0.5) {
        out[y * outSize + x] = 1;
      }
    }
  }
  return out;
}

/**
 * Erodes a binary mask by 1 pixel so anti-aliased silhouette fringe pixels are
 * excluded as dilation sources and overwritten by clean interior foreground RGB.
 */
function erodeMaskOnce(
  mask: Uint8Array,
  width: number,
  height: number,
  rgba?: RgbaBuffer,
  minAlpha = 0
): Uint8Array {
  const out = new Uint8Array(width * height);
  let kept = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (
        mask[idx] &&
        mask[idx - 1] &&
        mask[idx + 1] &&
        mask[idx - width] &&
        mask[idx + width] &&
        (!rgba || rgba.data[idx * 4 + 3] >= minAlpha)
      ) {
        out[idx] = 1;
        kept++;
      }
    }
  }
  return kept > 16 ? out : mask;
}

/**
 * Dilates foreground RGB values outward by `radius` pixels into background
 * pixels so bilinear texture sampling near silhouettes never bleeds background
 * color onto the 3D mesh.
 */
export function dilateMaskedRgba(
  rgba: RgbaBuffer,
  mask: Uint8Array,
  radius: number
): RgbaBuffer {
  const {width, height} = rgba;
  const total = width * height;
  const out = new Uint8ClampedArray(rgba.data);
  let filled = new Uint8Array(mask);
  const nextFilled = new Uint8Array(total);
  const scratch = new Uint8ClampedArray(out);

  for (let step = 0; step < radius; step++) {
    nextFilled.set(filled);
    scratch.set(out);
    let changed = false;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (filled[idx]) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            if (!filled[nIdx]) continue;
            const no = nIdx * 4;
            r += out[no];
            g += out[no + 1];
            b += out[no + 2];
            count++;
          }
        }
        if (count > 0) {
          const o = idx * 4;
          scratch[o] = Math.round(r / count);
          scratch[o + 1] = Math.round(g / count);
          scratch[o + 2] = Math.round(b / count);
          scratch[o + 3] = 255;
          nextFilled[idx] = 1;
          changed = true;
        }
      }
    }
    out.set(scratch);
    filled = new Uint8Array(nextFilled);
    if (!changed) break;
  }

  for (let i = 0; i < total; i++) {
    out[i * 4 + 3] = 255;
  }
  return {data: out, width, height};
}

/** Returns a mask of foreground pixels with non-black RGB (sum >= 36), or null if too few. */
function nonBlackMask(rgba: RgbaBuffer, mask: Uint8Array): Uint8Array | null {
  const out = new Uint8Array(mask.length);
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const o = i * 4;
    if (rgba.data[o] + rgba.data[o + 1] + rgba.data[o + 2] >= 36) {
      out[i] = 1;
      count++;
    }
  }
  return count > 16 ? out : null;
}

/** Inpaints missing foreground depth pixels (e.g. black-background rim drift) from valid neighbors. */
function inpaintMaskedFloat(
  values: Float32Array,
  mask: Uint8Array,
  seedMask: Uint8Array,
  size: number,
  passes: number
): void {
  let filled = seedMask;
  const nextFilled = new Uint8Array(mask.length);
  const nextVals = new Float32Array(values);
  for (let pass = 0; pass < passes; pass++) {
    nextFilled.set(filled);
    nextVals.set(values);
    let changed = false;
    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        const idx = row + x;
        if (!mask[idx] || filled[idx]) continue;
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= size) continue;
          const nRow = ny * size;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= size) continue;
            const nIdx = nRow + nx;
            if (!filled[nIdx]) continue;
            sum += values[nIdx];
            cnt++;
          }
        }
        if (cnt > 0) {
          nextVals[idx] = sum / cnt;
          nextFilled[idx] = 1;
          changed = true;
        }
      }
    }
    values.set(nextVals);
    filled = new Uint8Array(nextFilled);
    if (!changed) break;
  }
}

/**
 * Mask-aware bilinear sampler for `surfaceCoord` so foreground depth near
 * silhouette rims never interpolates with background sentinel values.
 */
export function sampleMaskedFloatBilinear(
  grid: Float32Array,
  mask: Uint8Array,
  size: number,
  fx: number,
  fy: number
): number {
  const cx = clamp(fx, 0, size - 1);
  const cy = clamp(fy, 0, size - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, size - 1);
  const y1 = Math.min(y0 + 1, size - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const r0 = y0 * size;
  const r1 = y1 * size;
  const i00 = r0 + x0;
  const i10 = r0 + x1;
  const i01 = r1 + x0;
  const i11 = r1 + x1;
  const w00 = mask[i00] ? (1 - tx) * (1 - ty) : 0;
  const w10 = mask[i10] ? tx * (1 - ty) : 0;
  const w01 = mask[i01] ? (1 - tx) * ty : 0;
  const w11 = mask[i11] ? tx * ty : 0;
  const wSum = w00 + w10 + w01 + w11;
  if (wSum > 1e-6) {
    return (
      (grid[i00] * w00 + grid[i10] * w10 + grid[i01] * w01 + grid[i11] * w11) /
      wSum
    );
  }
  return grid[Math.round(cy) * size + Math.round(cx)];
}

/** Decodes an RGB camera-space OpenGL normal map tile into normalized unit vectors. */
function decodeCameraNormalGrid(
  normalRgba: RgbaBuffer,
  mask: Uint8Array
): Float32Array {
  const {data, width, height} = normalRgba;
  const total = width * height;
  const normals = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) {
    if (!mask[i]) {
      normals[i * 3 + 2] = 1;
      continue;
    }
    const o = i * 4;
    let nx = (data[o] / 255) * 2 - 1;
    let ny = (data[o + 1] / 255) * 2 - 1;
    let nz = (data[o + 2] / 255) * 2 - 1;
    if (nz < 0.05) nz = Math.max(0.05, Math.abs(nz));
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-4) {
      nx = 0;
      ny = 0;
      nz = 1;
    } else {
      nx /= len;
      ny /= len;
      nz /= len;
    }
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;
  }
  return normals;
}

interface RawTileTriple {
  basis: (typeof FOUR_VIEW_BASES)[number];
  albedoTile: RgbaBuffer;
  depthTile: RgbaBuffer;
  normalTile: RgbaBuffer;
}

/** Shared segmentation, cross-row registration, and canonical alignment across view triples. */
function alignViewTriples(
  triples: RawTileTriple[],
  options: SliceMultiViewOptions
): SlicedMultiViewSheet {
  const baseWorkingSize = options.workingSize ?? DEFAULT_WORKING_SIZE;
  const depthThreshold = options.depthThreshold ?? DEFAULT_DEPTH_THRESHOLD;
  const colorTolerance = options.colorTolerance ?? DEFAULT_COLOR_TOLERANCE;
  const dilationRadius = options.dilationRadius ?? DEFAULT_DILATION_RADIUS;

  const minTileDim = Math.min(
    ...triples.map((t) => Math.min(t.albedoTile.width, t.albedoTile.height))
  );
  const textureSize = Math.min(
    options.textureSize ?? DEFAULT_TEXTURE_SIZE,
    Math.max(64, minTileDim)
  );

  interface RawColumnData {
    basis: (typeof FOUR_VIEW_BASES)[number];
    albedoTile: RgbaBuffer;
    depthTile: RgbaBuffer;
    normalTile: RgbaBuffer;
    mask: Uint8Array;
    maskWidth: number;
    maskHeight: number;
    maskBounds: PixelBounds;
    albedoBounds: PixelBounds;
    depthBounds: PixelBounds;
    normalBounds: PixelBounds;
    aspectWidth: number;
  }

  const selectReliableBounds = (
    candidate: PixelBounds | null,
    fallback: PixelBounds
  ): PixelBounds => {
    if (!candidate) return fallback;
    const wRatio = candidate.width / Math.max(1, fallback.width);
    const hRatio = candidate.height / Math.max(1, fallback.height);
    if (wRatio < 0.85 || wRatio > 1.15 || hRatio < 0.85 || hRatio > 1.15) {
      return fallback;
    }
    return candidate;
  };

  const rawColumns: RawColumnData[] = triples.map((triple) => {
    const {basis, albedoTile, depthTile, normalTile} = triple;
    const hasAlpha = hasTransparentBackground(albedoTile);
    const albedoMaskRaw = hasAlpha
      ? alphaTileMask(albedoTile)
      : borderFloodFillMask(albedoTile, colorTolerance);
    const depthMaskRaw = depthTileMask(depthTile, depthThreshold);
    const normalMaskRaw = borderFloodFillMask(normalTile, 24);

    // Preserve razor-sharp thin features (crown spikes, horn tips, antennas)
    // on native transparent RGBA tiles without morphological rounding.
    const cleanedAlbedoMask = pruneTinyComponents(
      hasAlpha
        ? albedoMaskRaw
        : cleanBinaryMask(albedoMaskRaw, albedoTile.width, albedoTile.height),
      albedoTile.width,
      albedoTile.height
    );
    const cleanedDepthMask = pruneTinyComponents(
      cleanBinaryMask(depthMaskRaw, depthTile.width, depthTile.height),
      depthTile.width,
      depthTile.height
    );
    const cleanedNormalMask = pruneTinyComponents(
      cleanBinaryMask(normalMaskRaw, normalTile.width, normalTile.height),
      normalTile.width,
      normalTile.height
    );

    const albedoBoundsRaw = computeMaskBounds(
      cleanedAlbedoMask,
      albedoTile.width,
      albedoTile.height
    );
    const depthBoundsRaw = computeMaskBounds(
      cleanedDepthMask,
      depthTile.width,
      depthTile.height
    );
    const normalBoundsRaw = computeMaskBounds(
      cleanedNormalMask,
      normalTile.width,
      normalTile.height
    );

    // When albedo carries native RGBA alpha (two-pass transparent PNG), use it
    // as the primary silhouette; otherwise prefer depth + color consensus.
    let primaryMask: Uint8Array;
    let maskWidth: number;
    let maskHeight: number;

    if (hasAlpha && albedoBoundsRaw) {
      primaryMask = cleanedAlbedoMask;
      maskWidth = albedoTile.width;
      maskHeight = albedoTile.height;
    } else if (
      depthTile.width === albedoTile.width &&
      depthTile.height === albedoTile.height
    ) {
      const totalPixels = depthTile.width * depthTile.height;
      let depthCount = 0;
      let colorCount = 0;
      for (let i = 0; i < totalPixels; i++) {
        depthCount += cleanedDepthMask[i];
        colorCount += cleanedAlbedoMask[i];
      }
      const depthFrac = depthCount / totalPixels;
      const colorFrac = colorCount / totalPixels;
      const useDepth = depthFrac > 0.005 && depthFrac < 0.92;
      const useColor = colorFrac > 0.005 && colorFrac < 0.92;

      const combined = new Uint8Array(totalPixels);
      if (useDepth && useColor) {
        let inter = 0;
        let union = 0;
        for (let i = 0; i < totalPixels; i++) {
          if (cleanedDepthMask[i] && cleanedAlbedoMask[i]) inter++;
          if (cleanedDepthMask[i] || cleanedAlbedoMask[i]) union++;
        }
        const iou = union > 0 ? inter / union : 0;
        for (let i = 0; i < totalPixels; i++) {
          combined[i] =
            iou >= 0.65
              ? cleanedDepthMask[i] & cleanedAlbedoMask[i]
              : cleanedDepthMask[i];
        }
      } else if (useDepth) {
        combined.set(cleanedDepthMask);
      } else if (useColor) {
        combined.set(cleanedAlbedoMask);
      } else {
        combined.set(cleanedNormalMask);
      }
      primaryMask = pruneTinyComponents(
        cleanBinaryMask(combined, depthTile.width, depthTile.height),
        depthTile.width,
        depthTile.height
      );
      maskWidth = depthTile.width;
      maskHeight = depthTile.height;
    } else {
      primaryMask = depthBoundsRaw ? cleanedDepthMask : cleanedAlbedoMask;
      maskWidth = depthBoundsRaw ? depthTile.width : albedoTile.width;
      maskHeight = depthBoundsRaw ? depthTile.height : albedoTile.height;
    }

    const primaryBounds =
      computeMaskBounds(primaryMask, maskWidth, maskHeight) ??
      depthBoundsRaw ??
      albedoBoundsRaw ??
      normalBoundsRaw;

    if (!primaryBounds) {
      throw new Error(
        `Could not detect an object silhouette in the "${basis.name}" view.`
      );
    }

    // Scale reference bounds into each tile's pixel dimensions before checking
    // reliability (handles mismatched strip resolutions cleanly).
    const scaleBounds = (
      b: PixelBounds,
      srcW: number,
      srcH: number,
      dstW: number,
      dstH: number
    ): PixelBounds => {
      if (srcW === dstW && srcH === dstH) return b;
      const sx = dstW / srcW;
      const sy = dstH / srcH;
      return {
        minX: b.minX * sx,
        minY: b.minY * sy,
        maxX: b.maxX * sx,
        maxY: b.maxY * sy,
        width: b.width * sx,
        height: b.height * sy,
        centerX: b.centerX * sx,
        centerY: b.centerY * sy,
      };
    };

    const albedoBounds = selectReliableBounds(
      albedoBoundsRaw,
      scaleBounds(
        primaryBounds,
        maskWidth,
        maskHeight,
        albedoTile.width,
        albedoTile.height
      )
    );
    const depthBounds = selectReliableBounds(
      depthBoundsRaw,
      scaleBounds(
        primaryBounds,
        maskWidth,
        maskHeight,
        depthTile.width,
        depthTile.height
      )
    );
    const normalBounds = selectReliableBounds(
      normalBoundsRaw,
      scaleBounds(
        primaryBounds,
        maskWidth,
        maskHeight,
        normalTile.width,
        normalTile.height
      )
    );

    return {
      basis,
      albedoTile,
      depthTile,
      normalTile,
      mask: primaryMask,
      maskWidth,
      maskHeight,
      maskBounds: primaryBounds,
      albedoBounds,
      depthBounds,
      normalBounds,
      aspectWidth: primaryBounds.width / Math.max(1, primaryBounds.height),
    };
  });

  // Average opposing views so Front/Back share one X extent and Right/Left
  // share one Z extent, normalizing height to 1.0 (halfY = 0.5).
  const widthOf = (name: string) =>
    rawColumns.find((c) => c.basis.name === name)?.aspectWidth;
  const frontW = widthOf('front');
  const backW = widthOf('back');
  const rightW = widthOf('right');
  const leftW = widthOf('left');

  const avgX =
    frontW !== undefined && backW !== undefined
      ? (frontW + backW) * 0.5
      : (frontW ?? backW ?? 1);
  const avgZ =
    rightW !== undefined && leftW !== undefined
      ? (rightW + leftW) * 0.5
      : (rightW ?? leftW ?? 1);

  const halfX = clamp(avgX * 0.5, 0.12, 4.0);
  const halfY = 0.5;
  const halfZ = clamp(avgZ * 0.5, 0.12, 4.0);
  const orthoHalfSpan = Math.max(halfX, halfY, halfZ) * 1.1;
  const maxAspect =
    Math.max(halfX, halfY, halfZ) /
    Math.max(1e-6, Math.min(halfX, halfY, halfZ));

  // Scale up the canonical square working grid once maxAspect > 3.0 (both
  // horizontally wide shapes like alligators and tall narrow shapes like
  // upright swords) so thin axes stay near ~48 silhouette/depth pixels while
  // everyday <= 3:1 shapes stay unchanged at baseWorkingSize.
  const workingSize =
    options.workingSize === undefined && maxAspect > 3.0
      ? clamp(
          Math.round(baseWorkingSize * (maxAspect / 3.0)),
          baseWorkingSize,
          Math.min(320, Math.max(baseWorkingSize, minTileDim))
        )
      : baseWorkingSize;

  const views: AlignedOrthographicView[] = rawColumns.map((col) => {
    const viewHalfWidth = Math.abs(col.basis.rightDir[0]) > 0.5 ? halfX : halfZ;
    const viewHalfHeight = halfY;

    const alignedMask = resampleAlignedMask(
      col.mask,
      col.maskWidth,
      col.maskHeight,
      col.maskBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      workingSize
    );

    const alignedDepthRgba = resampleAlignedTile(
      col.depthTile,
      col.depthBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      workingSize
    );
    const alignedAlbedoGridRaw = resampleAlignedTile(
      col.albedoTile,
      col.albedoBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      workingSize
    );
    const alignedNormalGridRaw = resampleAlignedTile(
      col.normalTile,
      col.normalBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      workingSize
    );

    const alignedSeedMask = erodeMaskOnce(
      alignedMask,
      workingSize,
      workingSize,
      alignedAlbedoGridRaw,
      235
    );
    const alignedAlbedoGrid = dilateMaskedRgba(
      alignedAlbedoGridRaw,
      alignedSeedMask,
      6
    );
    const alignedNormalGrid = dilateMaskedRgba(
      alignedNormalGridRaw,
      alignedMask,
      4
    );

    const texMask = resampleAlignedMask(
      col.mask,
      col.maskWidth,
      col.maskHeight,
      col.maskBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      textureSize
    );
    const texAlbedoRaw = resampleAlignedTile(
      col.albedoTile,
      col.albedoBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      textureSize
    );
    const texNormalRaw = resampleAlignedTile(
      col.normalTile,
      col.normalBounds,
      viewHalfWidth,
      viewHalfHeight,
      orthoHalfSpan,
      textureSize
    );
    // Erode 1px + drop semi-transparent PNG fringe pixels before dilation so
    // anti-aliased edge pixels never bleed bright/dark halos onto thin parts.
    const texSeedMask = erodeMaskOnce(
      texMask,
      textureSize,
      textureSize,
      texAlbedoRaw,
      235
    );
    const textureAlbedo = dilateMaskedRgba(
      texAlbedoRaw,
      texSeedMask,
      dilationRadius + 2
    );
    const texNormalSeed = nonBlackMask(texNormalRaw, texMask);
    const textureNormal = dilateMaskedRgba(
      texNormalRaw,
      texNormalSeed ?? texMask,
      dilationRadius + 2
    );

    const total = workingSize * workingSize;
    const rawDepth = new Float32Array(total);
    const validDepthMask = new Uint8Array(total);
    let fgPixels = 0;
    let validDepthCount = 0;
    for (let i = 0; i < total; i++) {
      if (!alignedMask[i]) continue;
      fgPixels++;
      const o = i * 4;
      const d =
        (0.299 * alignedDepthRgba.data[o] +
          0.587 * alignedDepthRgba.data[o + 1] +
          0.114 * alignedDepthRgba.data[o + 2]) /
        255;
      rawDepth[i] = d;
      if (d >= 0.06) {
        validDepthMask[i] = 1;
        validDepthCount++;
      }
    }
    if (validDepthCount > 0 && validDepthCount < fgPixels) {
      inpaintMaskedFloat(rawDepth, alignedMask, validDepthMask, workingSize, 8);
    }

    const alignedNormalSeed = nonBlackMask(alignedNormalGridRaw, alignedMask);
    const cleanNormalGrid = alignedNormalSeed
      ? dilateMaskedRgba(alignedNormalGridRaw, alignedNormalSeed, 8)
      : alignedNormalGrid;
    const cameraNormals = decodeCameraNormalGrid(cleanNormalGrid, alignedMask);

    return {
      basis: col.basis,
      gridSize: workingSize,
      mask: alignedMask,
      rawDepth,
      surfaceCoord: new Float32Array(total),
      cameraNormals,
      albedoGrid: alignedAlbedoGrid.data,
      textureAlbedo,
      textureNormal,
      coverage: fgPixels / total,
      halfWidth: viewHalfWidth,
      halfHeight: viewHalfHeight,
    };
  });

  return {
    views,
    halfExtents: [halfX, halfY, halfZ],
    orthoHalfSpan,
  };
}

/**
 * Slices a single 4-column x 3-row multi-view sheet (Row 0 = albedo,
 * Row 1 = depth, Row 2 = normal; Columns = Front, Right, Back, Left).
 */
export function sliceMultiViewSheet(
  sheet: RgbaBuffer,
  options: SliceMultiViewOptions = {}
): SlicedMultiViewSheet {
  const viewBases = options.views ?? FOUR_VIEW_BASES;
  const cols = viewBases.length;
  const rows = 3;
  if (sheet.width < cols * 16 || sheet.height < rows * 16) {
    throw new Error(
      `Multi-view sheet (${sheet.width}x${sheet.height}) is too small for a ${cols}x${rows} grid.`
    );
  }
  const cellInset = options.cellInset ?? DEFAULT_CELL_INSET;
  const cellW = sheet.width / cols;
  const cellH = sheet.height / rows;
  const insetX = Math.floor(cellW * cellInset);
  const insetY = Math.floor(cellH * cellInset);
  const cropW = Math.max(8, Math.floor(cellW) - insetX * 2);
  const cropH = Math.max(8, Math.floor(cellH) - insetY * 2);

  const triples: RawTileTriple[] = viewBases.map((basis) => {
    const colX = Math.round(basis.column * cellW) + insetX;
    return {
      basis,
      albedoTile: cropRgba(sheet, colX, insetY, cropW, cropH),
      depthTile: cropRgba(
        sheet,
        colX,
        Math.round(cellH) + insetY,
        cropW,
        cropH
      ),
      normalTile: cropRgba(
        sheet,
        colX,
        Math.round(cellH * 2) + insetY,
        cropW,
        cropH
      ),
    };
  });

  return alignViewTriples(triples, options);
}

/**
 * Slices three separate 4-column x 1-row turnaround strips (`albedo`, `depth`,
 * `normal`) produced by the two-pass Nano Banana 3 pipeline. Native alpha
 * transparency on `albedo` is used directly as the primary silhouette mask.
 */
export function sliceMultiViewStrips(
  strips: MultiViewStripSet,
  options: SliceMultiViewOptions = {}
): SlicedMultiViewSheet {
  const viewBases = options.views ?? FOUR_VIEW_BASES;
  const cols = viewBases.length;
  const cellInset = options.cellInset ?? DEFAULT_CELL_INSET;

  const cropStripCol = (strip: RgbaBuffer, col: number): RgbaBuffer => {
    if (strip.width < cols * 16 || strip.height < 16) {
      throw new Error(
        `Multi-view strip (${strip.width}x${strip.height}) is too small for ${cols} columns.`
      );
    }
    const cellW = strip.width / cols;
    const insetX = Math.floor(cellW * cellInset);
    const insetY = Math.floor(strip.height * cellInset);
    const cropW = Math.max(8, Math.floor(cellW) - insetX * 2);
    const cropH = Math.max(8, strip.height - insetY * 2);
    return cropRgba(
      strip,
      Math.round(col * cellW) + insetX,
      insetY,
      cropW,
      cropH
    );
  };

  const triples: RawTileTriple[] = viewBases.map((basis) => ({
    basis,
    albedoTile: cropStripCol(strips.albedo, basis.column),
    depthTile: cropStripCol(strips.depth, basis.column),
    normalTile: cropStripCol(strips.normal, basis.column),
  }));

  return alignViewTriples(triples, options);
}
