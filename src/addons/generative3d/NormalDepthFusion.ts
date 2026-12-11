import type {
  AlignedOrthographicView,
  SlicedMultiViewSheet,
} from './MultiViewTypes.js';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

interface RowEnvelope {
  min: Float32Array;
  max: Float32Array;
  valid: Uint8Array;
}

/**
 * Extracts per-row horizontal object-coordinate bounds `[min, max]` along
 * world X (from Front/Back silhouettes) and world Z (from Right/Left
 * silhouettes).
 */
function computeAxisEnvelopes(sliced: SlicedMultiViewSheet): {
  xEnv: RowEnvelope;
  zEnv: RowEnvelope;
} {
  const size = sliced.views[0].gridSize;
  const span = sliced.orthoHalfSpan;
  const [halfX, , halfZ] = sliced.halfExtents;

  const makeEnv = (defaultHalf: number): RowEnvelope => ({
    min: new Float32Array(size).fill(-defaultHalf),
    max: new Float32Array(size).fill(defaultHalf),
    valid: new Uint8Array(size),
  });

  const xEnv = makeEnv(halfX);
  const zEnv = makeEnv(halfZ);

  const accumulate = (
    env: RowEnvelope,
    view: AlignedOrthographicView,
    axisSign: number
  ) => {
    const {mask, gridSize} = view;
    const inv = 1 / gridSize;
    for (let y = 0; y < gridSize; y++) {
      let minCol = gridSize;
      let maxCol = -1;
      const rowOffset = y * gridSize;
      for (let x = 0; x < gridSize; x++) {
        if (mask[rowOffset + x]) {
          if (x < minCol) minCol = x;
          if (x > maxCol) maxCol = x;
        }
      }
      if (maxCol < minCol) continue;
      const a = ((minCol + 0.5) * inv - 0.5) * (2 * span) * axisSign;
      const b = ((maxCol + 0.5) * inv - 0.5) * (2 * span) * axisSign;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      if (!env.valid[y]) {
        env.min[y] = lo;
        env.max[y] = hi;
        env.valid[y] = 1;
      } else {
        env.min[y] = 0.5 * (env.min[y] + lo);
        env.max[y] = 0.5 * (env.max[y] + hi);
      }
    }
  };

  for (const view of sliced.views) {
    const [rx, , rz] = view.basis.rightDir;
    if (Math.abs(rx) > 0.5) {
      accumulate(xEnv, view, Math.sign(rx));
    } else if (Math.abs(rz) > 0.5) {
      accumulate(zEnv, view, Math.sign(rz));
    }
  }

  return {xEnv, zEnv};
}

/**
 * Estimates metric depth slope `scale` (object units per unit `rawDepth`) by
 * matching interior finite-difference depth gradients against the metric
 * camera-space normal map gradients `(-nx/nz, +ny/nz)`.
 *
 * Returns `null` when the view lacks a reliable normal signal or enough smooth
 * interior pixels.
 */
function estimateScaleFromNormals(
  view: AlignedOrthographicView,
  orthoHalfSpan: number
): number | null {
  if (!hasValidNormalSignal(view)) return null;
  const {gridSize, mask, rawDepth, cameraNormals} = view;
  const pixelStep = (2 * orthoHalfSpan) / gridSize;
  const invTwoStep = 1 / (2 * pixelStep);
  const maxSlope = 2.2;

  let num = 0;
  let den = 0;
  let count = 0;

  for (let y = 1; y < gridSize - 1; y++) {
    const row = y * gridSize;
    for (let x = 1; x < gridSize - 1; x++) {
      const idx = row + x;
      if (
        !mask[idx] ||
        !mask[idx - 1] ||
        !mask[idx + 1] ||
        !mask[idx - gridSize] ||
        !mask[idx + gridSize]
      ) {
        continue;
      }
      const nz = cameraNormals[idx * 3 + 2];
      if (nz < 0.35) continue;

      const ddxRaw = rawDepth[idx + 1] - rawDepth[idx - 1];
      const ddyRaw = rawDepth[idx + gridSize] - rawDepth[idx - gridSize];
      // Skip sharp occlusion/depth discontinuities where finite differences spike.
      if (Math.abs(ddxRaw) > 0.08 || Math.abs(ddyRaw) > 0.08) continue;

      const ddx = ddxRaw * invTwoStep;
      const ddy = ddyRaw * invTwoStep;
      const dGradSq = ddx * ddx + ddy * ddy;
      if (dGradSq < 1e-4) continue;

      const nx = cameraNormals[idx * 3];
      const ny = cameraNormals[idx * 3 + 1];
      const gx = clamp(-nx / nz, -maxSlope, maxSlope);
      const gy = clamp(ny / nz, -maxSlope, maxSlope);

      const w = nz * nz;
      num += w * (ddx * gx + ddy * gy);
      den += w * dGradSq;
      count++;
    }
  }

  if (count < 48 || den < 1e-3 || num <= 0) return null;
  return num / den;
}

/**
 * Calibrates each view's relative depth map against the orthogonal silhouettes'
 * per-row metric envelopes using **per-row near-surface anchoring**:
 *
 *   `surfaceCoord(x, y) = tNear(y) - scale * (dNearSmooth(y) - rawDepth(x, y))`
 *
 * Anchoring each horizontal slice `y` to its orthogonal silhouette's frontmost
 * extent `tNear(y)` preserves protruding extremities (wings, snouts, handles,
 * claws), while estimating `scale` from metric camera-space normal gradients
 * and curved-rim silhouettes prevents flat faces with shallow surface relief
 * (such as boxes or chests) from being over-carved.
 */
export function calibrateDepthViews(sliced: SlicedMultiViewSheet): void {
  const {xEnv, zEnv} = computeAxisEnvelopes(sliced);
  const [halfX, halfY, halfZ] = sliced.halfExtents;

  for (const view of sliced.views) {
    const {gridSize, mask, rawDepth, surfaceCoord, cameraNormals, basis} = view;
    const [vx, , vz] = basis.viewDir;
    const defaultHalf =
      Math.abs(vz) > 0.5 ? halfZ : Math.abs(vx) > 0.5 ? halfX : halfY;

    const getRowNearFar = (y: number): [number, number] => {
      if (Math.abs(vz) > 0.5 && zEnv.valid[y]) {
        return vz > 0
          ? [zEnv.max[y], zEnv.min[y]]
          : [-zEnv.min[y], -zEnv.max[y]];
      }
      if (Math.abs(vx) > 0.5 && xEnv.valid[y]) {
        return vx > 0
          ? [xEnv.max[y], xEnv.min[y]]
          : [-xEnv.min[y], -xEnv.max[y]];
      }
      return [defaultHalf, -defaultHalf];
    };

    const rowDNear = new Float32Array(gridSize);
    const rowValid = new Uint8Array(gridSize);
    const slopeEstimates: number[] = [];
    const allDepths: number[] = [];

    // Check whether the normal grid carries real forward-facing OpenGL normals
    // (including flat faces where nz ≈ 1, xy ≈ 0), distinct from an unpopulated grid.
    let normalSamples = 0;
    let sumNz = 0;
    let sumXY2 = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const nx = cameraNormals[i * 3];
      const ny = cameraNormals[i * 3 + 1];
      const nz = cameraNormals[i * 3 + 2];
      sumNz += nz;
      sumXY2 += nx * nx + ny * ny;
      normalSamples++;
    }
    const meanNz = normalSamples > 0 ? sumNz / normalSamples : 0;
    const meanXY2 = normalSamples > 0 ? sumXY2 / normalSamples : 0;
    const hasNormalMap = normalSamples >= 16 && meanNz > 0.4;
    const isPredominantlyFlat = hasNormalMap && meanNz > 0.9 && meanXY2 < 0.1;
    // Use a resolution-independent ~2% rim inset so thin 1px decorative bevels
    // on boxy objects never trigger curved-silhouette sphere assumptions.
    const rimInset = Math.max(2, Math.round(gridSize * 0.02));

    for (let y = 0; y < gridSize; y++) {
      const rowOffset = y * gridSize;
      const rowDepths: number[] = [];
      let minCol = gridSize;
      let maxCol = -1;
      for (let x = 0; x < gridSize; x++) {
        const idx = rowOffset + x;
        if (!mask[idx]) continue;
        const d = rawDepth[idx];
        rowDepths.push(d);
        allDepths.push(d);
        if (x < minCol) minCol = x;
        if (x > maxCol) maxCol = x;
      }
      if (rowDepths.length < 2) continue;
      rowDepths.sort((a, b) => a - b);
      const dNear = rowDepths[Math.floor((rowDepths.length - 1) * 0.97)];
      rowDNear[y] = dNear;
      rowValid[y] = 1;

      if (!isPredominantlyFlat && rowDepths.length >= rimInset * 2 + 4) {
        const [tNear, tFar] = getRowNearFar(y);
        const tMid = 0.5 * (tNear + tFar);
        const leftCol = Math.min(maxCol, minCol + rimInset);
        const rightCol = Math.max(minCol, maxCol - rimInset);
        const leftNz = cameraNormals[(rowOffset + leftCol) * 3 + 2];
        const rightNz = cameraNormals[(rowOffset + rightCol) * 3 + 2];
        const rimCurvesAway =
          !hasNormalMap || (leftNz < 0.72 && rightNz < 0.72);
        const dRim =
          0.5 *
          (rawDepth[rowOffset + leftCol] + rawDepth[rowOffset + rightCol]);
        const deltaD = dNear - dRim;
        const deltaT = tNear - tMid;
        if (rimCurvesAway && deltaD > 0.06 && deltaT > 0.02) {
          slopeEstimates.push(deltaT / deltaD);
        }
      }
    }

    if (allDepths.length === 0) continue;
    allDepths.sort((a, b) => a - b);
    const dLow = allDepths[Math.floor((allDepths.length - 1) * 0.05)];
    const dHigh = allDepths[Math.floor((allDepths.length - 1) * 0.98)];
    const depthSpread = dHigh - dLow;

    // Smooth per-row dNear slightly across ±2 vertical neighbors to eliminate
    // single-row noise without rounding concave silhouette curves (like arches).
    const smoothDNear = new Float32Array(gridSize);
    for (let y = 0; y < gridSize; y++) {
      if (!rowValid[y]) continue;
      let sum = 0;
      let wSum = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= gridSize || !rowValid[ny]) continue;
        const w = 3 - Math.abs(dy);
        sum += rowDNear[ny] * w;
        wSum += w;
      }
      smoothDNear[y] = wSum > 0 ? sum / wSum : rowDNear[y];
    }

    // Determine calibrated slope `scale` (object units per unit rawDepth).
    // Floor the spread divisor at 0.42 so a flat face with shallow surface
    // relief (e.g. a box or treasure chest) never amplifies small depth steps
    // into deep cavities.
    let scale = 0;
    if (depthSpread > 0.015) {
      const effectiveSpread = Math.max(0.42, depthSpread);
      const maxScale = (2.35 * defaultHalf) / effectiveSpread;
      const minScale = (0.35 * defaultHalf) / effectiveSpread;
      const normalScale = estimateScaleFromNormals(view, sliced.orthoHalfSpan);
      const rimScale =
        slopeEstimates.length >= 4 ? median(slopeEstimates) : null;

      if (normalScale !== null && rimScale !== null) {
        scale = clamp(0.5 * normalScale + 0.5 * rimScale, minScale, maxScale);
      } else if (normalScale !== null) {
        scale = clamp(normalScale, minScale, maxScale);
      } else if (rimScale !== null) {
        scale = clamp(rimScale, minScale, maxScale);
      } else if (isPredominantlyFlat) {
        scale = minScale;
      } else {
        scale = clamp(
          (1.15 * defaultHalf) / effectiveSpread,
          minScale,
          maxScale
        );
      }
    }

    for (let y = 0; y < gridSize; y++) {
      const [tNear, tFar] = getRowNearFar(y);
      const rowOffset = y * gridSize;
      const anchorD = rowValid[y] ? smoothDNear[y] : dHigh;
      for (let x = 0; x < gridSize; x++) {
        const idx = rowOffset + x;
        if (!mask[idx]) {
          surfaceCoord[idx] = tFar;
          continue;
        }
        const t = tNear - scale * (anchorD - rawDepth[idx]);
        surfaceCoord[idx] = clamp(t, tFar, tNear);
      }
    }
  }
}

/** Checks whether a decoded camera-space normal grid contains usable slope variation. */
function hasValidNormalSignal(view: AlignedOrthographicView): boolean {
  const {mask, cameraNormals} = view;
  let count = 0;
  let sumNz = 0;
  let sumXY2 = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const nx = cameraNormals[i * 3];
    const ny = cameraNormals[i * 3 + 1];
    const nz = cameraNormals[i * 3 + 2];
    sumNz += nz;
    sumXY2 += nx * nx + ny * ny;
    count++;
  }
  if (count < 16) return false;
  return sumNz / count > 0.3 && sumXY2 / count > 0.015;
}

/**
 * Nehab-style normal-guided depth refinement using alternating-sweep
 * Gauss-Seidel on the screened Poisson objective `min λ ||z - anchor||² + ||∇z - g||²`.
 */
export function refineDepthWithNormals(
  view: AlignedOrthographicView,
  orthoHalfSpan: number,
  weight = 0.45,
  iterations = 16
): void {
  const w = clamp(weight, 0, 0.95);
  if (w <= 0 || iterations <= 0 || !hasValidNormalSignal(view)) {
    return;
  }

  const {gridSize, mask, surfaceCoord, cameraNormals} = view;
  const total = gridSize * gridSize;
  const pixelStep = (2 * orthoHalfSpan) / gridSize;
  const maxSlope = 2.5;

  const gx = new Float32Array(total);
  const gy = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (!mask[i]) continue;
    const nx = cameraNormals[i * 3];
    const ny = cameraNormals[i * 3 + 1];
    const nz = Math.max(0.28, cameraNormals[i * 3 + 2]);
    gx[i] = clamp(-nx / nz, -maxSlope, maxSlope) * pixelStep;
    gy[i] = clamp(ny / nz, -maxSlope, maxSlope) * pixelStep;
  }

  const anchor = new Float32Array(surfaceCoord);
  const lambda = 0.08 + 0.9 * (1 - w) * (1 - w);
  const jumpLimit = Math.max(pixelStep * 16, orthoHalfSpan * 0.35);

  for (let iter = 0; iter < iterations; iter++) {
    const rev = (iter & 1) === 1;
    const yStart = rev ? gridSize - 2 : 1;
    const yEnd = rev ? 0 : gridSize - 1;
    const yStep = rev ? -1 : 1;
    const xStart = rev ? gridSize - 2 : 1;
    const xEnd = rev ? 0 : gridSize - 1;
    const xStep = rev ? -1 : 1;

    for (let y = yStart; y !== yEnd; y += yStep) {
      const row = y * gridSize;
      for (let x = xStart; x !== xEnd; x += xStep) {
        const idx = row + x;
        if (!mask[idx]) continue;
        let predSum = 0;
        let predCount = 0;

        const left = idx - 1;
        if (mask[left] && Math.abs(anchor[left] - anchor[idx]) < jumpLimit) {
          predSum += surfaceCoord[left] + 0.5 * (gx[left] + gx[idx]);
          predCount++;
        }
        const right = idx + 1;
        if (mask[right] && Math.abs(anchor[right] - anchor[idx]) < jumpLimit) {
          predSum += surfaceCoord[right] - 0.5 * (gx[idx] + gx[right]);
          predCount++;
        }
        const up = idx - gridSize;
        if (mask[up] && Math.abs(anchor[up] - anchor[idx]) < jumpLimit) {
          predSum += surfaceCoord[up] + 0.5 * (gy[up] + gy[idx]);
          predCount++;
        }
        const down = idx + gridSize;
        if (mask[down] && Math.abs(anchor[down] - anchor[idx]) < jumpLimit) {
          predSum += surfaceCoord[down] - 0.5 * (gy[idx] + gy[down]);
          predCount++;
        }

        if (predCount > 0) {
          surfaceCoord[idx] =
            (lambda * anchor[idx] + predSum) / (lambda + predCount);
        }
      }
    }
  }
}
