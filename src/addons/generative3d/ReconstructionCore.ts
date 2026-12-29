/**
 * Pure CPU multi-view 3D reconstruction core with ZERO `three` imports so it
 * can execute directly inside a browser module Web Worker without needing an
 * importmap, as well as synchronously in Node/Vitest.
 */
import {bakeMultiViewAtlas} from './AtlasBaker.js';
import {
  sampleMaskedFloatBilinear,
  sliceMultiViewSheet,
  sliceMultiViewStrips,
} from './MultiViewSlicer.js';
import type {
  AlignedOrthographicView,
  MultiViewStripSet,
  ReconstructMeshOptions,
  ReconstructedMeshBuffers,
  RgbaBuffer,
  SlicedMultiViewSheet,
} from './MultiViewTypes.js';
import {
  calibrateDepthViews,
  refineDepthWithNormals,
} from './NormalDepthFusion.js';
import {
  extractSurfaceNets,
  pruneSmallMeshComponents,
  taubinSmooth,
} from './SurfaceNets.js';

const DEFAULT_VOXEL_RESOLUTION = 92;
const DEFAULT_TARGET_SIZE = 0.42;
const DEFAULT_SMOOTHING_ITERATIONS = 2;
const DEFAULT_NORMAL_REFINEMENT_WEIGHT = 0.45;
const INF_DIST = 1e12;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function srgbByteToLinear(byteVal: number): number {
  const c = byteVal / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Exact O(n) 1D squared Euclidean distance transform (Felzenszwalb-Huttenlocher). */
function edt1d(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float32Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF_DIST;
  z[1] = INF_DIST;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (k > 0 && s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF_DIST;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    out[q] = dx * dx + f[v[k]];
  }
}

/** Computes an exact 2D signed Euclidean distance field (negative inside, positive outside). */
export function computeSignedMaskDistanceField(
  mask: Uint8Array,
  size: number,
  orthoHalfSpan: number
): Float32Array {
  const total = size * size;
  const f = new Float32Array(size);
  const d = new Float32Array(size);
  const v = new Int32Array(size);
  const z = new Float32Array(size + 1);
  const tmp = new Float32Array(total);
  const distOutSq = new Float32Array(total);
  const distInSq = new Float32Array(total);

  const runPass = (targetValue: number, dstSq: Float32Array) => {
    for (let y = 0; y < size; y++) {
      const row = y * size;
      for (let x = 0; x < size; x++) {
        f[x] = mask[row + x] === targetValue ? 0 : INF_DIST;
      }
      edt1d(f, size, d, v, z);
      tmp.set(d, row);
    }
    for (let x = 0; x < size; x++) {
      for (let y = 0; y < size; y++) {
        f[y] = tmp[y * size + x];
      }
      edt1d(f, size, d, v, z);
      for (let y = 0; y < size; y++) {
        dstSq[y * size + x] = d[y];
      }
    }
  };

  runPass(1, distOutSq);
  runPass(0, distInSq);

  const pixelStep = (2 * orthoHalfSpan) / size;
  const sdf = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (mask[i]) {
      sdf[i] = -(Math.sqrt(distInSq[i]) - 0.5) * pixelStep;
    } else {
      sdf[i] = (Math.sqrt(distOutSq[i]) - 0.5) * pixelStep;
    }
  }
  return sdf;
}

function sampleFloatBilinear(
  grid: Float32Array,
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
  return (
    grid[r0 + x0] * (1 - tx) * (1 - ty) +
    grid[r0 + x1] * tx * (1 - ty) +
    grid[r1 + x0] * (1 - tx) * ty +
    grid[r1 + x1] * tx * ty
  );
}

function sampleAlbedoRgb(
  rgba: Uint8ClampedArray,
  size: number,
  fx: number,
  fy: number,
  out: [number, number, number]
): void {
  const cx = clamp(fx, 0, size - 1);
  const cy = clamp(fy, 0, size - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, size - 1);
  const y1 = Math.min(y0 + 1, size - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const i00 = (y0 * size + x0) * 4;
  const i10 = (y0 * size + x1) * 4;
  const i01 = (y1 * size + x0) * 4;
  const i11 = (y1 * size + x1) * 4;
  out[0] =
    rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
  out[1] =
    rgba[i00 + 1] * w00 +
    rgba[i10 + 1] * w10 +
    rgba[i01 + 1] * w01 +
    rgba[i11 + 1] * w11;
  out[2] =
    rgba[i00 + 2] * w00 +
    rgba[i10 + 2] * w10 +
    rgba[i01 + 2] * w01 +
    rgba[i11 + 2] * w11;
}

function projectToView(
  view: AlignedOrthographicView,
  x: number,
  y: number,
  z: number,
  orthoHalfSpan: number
): [number, number, number] {
  const {rightDir, upDir, viewDir} = view.basis;
  const px = x * rightDir[0] + y * rightDir[1] + z * rightDir[2];
  const py = x * upDir[0] + y * upDir[1] + z * upDir[2];
  const t = x * viewDir[0] + y * viewDir[1] + z * viewDir[2];
  const invTwoSpan = 1 / (2 * orthoHalfSpan);
  const size = view.gridSize;
  const fx = (px * invTwoSpan + 0.5) * size - 0.5;
  const fy = (0.5 - py * invTwoSpan) * size - 0.5;
  return [fx, fy, t];
}

/** Computes area-weighted smooth vertex normals without Three.js dependency. */
function computeSmoothVertexNormals(
  positions: Float32Array,
  indices: Uint32Array
): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;

    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[ia] += nx;
    normals[ia + 1] += ny;
    normals[ia + 2] += nz;
    normals[ib] += nx;
    normals[ib + 1] += ny;
    normals[ib + 2] += nz;
    normals[ic] += nx;
    normals[ic + 1] += ny;
    normals[ic + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > 1e-8) {
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    } else {
      normals[i + 2] = 1;
    }
  }
  return normals;
}

/** Reconstructs pure TypedArray mesh buffers and baked UV atlas from a sliced sheet. */
export function reconstructBuffersFromSliced(
  sliced: SlicedMultiViewSheet,
  sourceDims: {width: number; height: number},
  slicingMs: number,
  options: ReconstructMeshOptions = {}
): ReconstructedMeshBuffers {
  const tFusionStart = performance.now();

  calibrateDepthViews(sliced);
  const normalWeight =
    options.normalRefinementWeight ?? DEFAULT_NORMAL_REFINEMENT_WEIGHT;
  for (const view of sliced.views) {
    refineDepthWithNormals(view, sliced.orthoHalfSpan, normalWeight);
  }

  const silSdfs = sliced.views.map((view) =>
    computeSignedMaskDistanceField(
      view.mask,
      view.gridSize,
      sliced.orthoHalfSpan
    )
  );

  const [halfX, halfY, halfZ] = sliced.halfExtents;
  const maxExtent = Math.max(halfX, halfY, halfZ) * 2;
  const minExtent = Math.min(halfX, halfY, halfZ) * 2;
  const maxAspect = maxExtent / Math.max(1e-6, minExtent);
  const targetRes = clamp(
    Math.round(options.voxelResolution ?? DEFAULT_VOXEL_RESOLUTION),
    24,
    128
  );
  // Scale isotropic voxel resolution proportionally once maxAspect > 3.0 so
  // thin axes stay crisp (~30+ voxels) with no discontinuity at 3:1, while
  // keeping everyday <= 3:1 shapes unchanged at targetRes and bounding total
  // voxels to ~1.15 * (targetRes + 4)^3.
  let effectiveRes = targetRes;
  if (maxAspect > 3.0) {
    const maxBoostRes = Math.min(200, Math.round(targetRes * 2.2));
    const rawBoost = Math.round(targetRes * (maxAspect / 3.0));
    effectiveRes = clamp(rawBoost, targetRes, maxBoostRes);
    const maxVoxelBudget = Math.round(
      1.15 * (targetRes + 4) * (targetRes + 4) * (targetRes + 4)
    );
    while (effectiveRes > targetRes) {
      const vs = maxExtent / (effectiveRes - 4);
      const p = 2.5 * vs;
      const tx = Math.max(12, Math.ceil((2 * (halfX + p)) / vs) + 1);
      const ty = Math.max(12, Math.ceil((2 * (halfY + p)) / vs) + 1);
      const tz = Math.max(12, Math.ceil((2 * (halfZ + p)) / vs) + 1);
      if (tx * ty * tz <= maxVoxelBudget) break;
      effectiveRes--;
    }
  }
  const voxelSize = maxExtent / (effectiveRes - 4);
  const pad = 2.5 * voxelSize;

  const nx = Math.max(12, Math.ceil((2 * (halfX + pad)) / voxelSize) + 1);
  const ny = Math.max(12, Math.ceil((2 * (halfY + pad)) / voxelSize) + 1);
  const nz = Math.max(12, Math.ceil((2 * (halfZ + pad)) / voxelSize) + 1);

  const originX = -0.5 * (nx - 1) * voxelSize;
  const originY = -0.5 * (ny - 1) * voxelSize;
  const originZ = -0.5 * (nz - 1) * voxelSize;

  const sdf = new Float32Array(nx * ny * nz);
  const span = sliced.orthoHalfSpan;
  const views = sliced.views;
  const viewCount = views.length;
  const narrowBand = voxelSize * 3.0;
  const minThick = voxelSize * 1.6;

  const frontIdx = views.findIndex((v) => v.basis.name === 'front');
  const backIdx = views.findIndex((v) => v.basis.name === 'back');
  const rightIdx = views.findIndex((v) => v.basis.name === 'right');
  const leftIdx = views.findIndex((v) => v.basis.name === 'left');

  const depthDists = new Float32Array(viewCount);
  const depthValid = new Uint8Array(viewCount);

  for (let iz = 0; iz < nz; iz++) {
    const z = originZ + iz * voxelSize;
    const zOffset = iz * nx * ny;
    for (let iy = 0; iy < ny; iy++) {
      const y = originY + iy * voxelSize;
      const yOffset = zOffset + iy * nx;
      for (let ix = 0; ix < nx; ix++) {
        const x = originX + ix * voxelSize;

        let hullSdf = -INF_DIST;
        for (let vi = 0; vi < viewCount; vi++) {
          const view = views[vi];
          const [fx, fy] = projectToView(view, x, y, z, span);
          const dSil = sampleFloatBilinear(silSdfs[vi], view.gridSize, fx, fy);
          if (dSil > hullSdf) hullSdf = dSil;
        }

        if (hullSdf > narrowBand) {
          sdf[yOffset + ix] = hullSdf;
          continue;
        }

        for (let vi = 0; vi < viewCount; vi++) {
          const view = views[vi];
          const [fx, fy, t] = projectToView(view, x, y, z, span);
          const gx = Math.round(fx);
          const gy = Math.round(fy);
          if (
            gx >= 0 &&
            gx < view.gridSize &&
            gy >= 0 &&
            gy < view.gridSize &&
            view.mask[gy * view.gridSize + gx]
          ) {
            const tSurf = sampleMaskedFloatBilinear(
              view.surfaceCoord,
              view.mask,
              view.gridSize,
              fx,
              fy
            );
            const nIdx = (gy * view.gridSize + gx) * 3;
            const cosForeshorten = Math.max(0.3, view.cameraNormals[nIdx + 2]);
            depthDists[vi] = (t - tSurf) * cosForeshorten;
            depthValid[vi] = 1;
          } else {
            depthDists[vi] = -INF_DIST;
            depthValid[vi] = 0;
          }
        }

        const guardOpposingPair = (a: number, b: number) => {
          if (a < 0 || b < 0 || !depthValid[a] || !depthValid[b]) return;
          const sum = depthDists[a] + depthDists[b];
          if (sum > -minThick) {
            const shift = 0.5 * (sum + minThick);
            depthDists[a] -= shift;
            depthDists[b] -= shift;
          }
        };
        guardOpposingPair(frontIdx, backIdx);
        guardOpposingPair(rightIdx, leftIdx);

        let depthCarve = -INF_DIST;
        for (let vi = 0; vi < viewCount; vi++) {
          if (depthValid[vi] && depthDists[vi] > depthCarve) {
            depthCarve = depthDists[vi];
          }
        }

        sdf[yOffset + ix] = Math.max(hullSdf, depthCarve);
      }
    }
  }
  const fusionMs = performance.now() - tFusionStart;

  const tMeshStart = performance.now();
  const extracted = extractSurfaceNets({
    sdf,
    nx,
    ny,
    nz,
    origin: [originX, originY, originZ],
    voxelSize,
  });
  const pruned = pruneSmallMeshComponents(extracted);
  if (pruned.indices.length === 0) {
    throw new Error(
      'Multi-view reconstruction produced an empty mesh. Check that all 4 views show the same centered object.'
    );
  }

  taubinSmooth(
    pruned.positions,
    pruned.indices,
    options.smoothingIterations ?? DEFAULT_SMOOTHING_ITERATIONS,
    0.42,
    -0.44
  );

  let positions = pruned.positions;
  let indices = pruned.indices;
  let normals = computeSmoothVertexNormals(positions, indices);

  const vertexCount = positions.length / 3;
  let colors = new Float32Array(vertexCount * 3);
  const rgbScratch: [number, number, number] = [0, 0, 0];
  const depthSigmaSq = voxelSize * voxelSize * 12;

  for (let i = 0; i < vertexCount; i++) {
    const vx = positions[i * 3];
    const vy = positions[i * 3 + 1];
    const vz = positions[i * 3 + 2];
    const nxv = normals[i * 3];
    const nyv = normals[i * 3 + 1];
    const nzv = normals[i * 3 + 2];

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumW = 0;

    for (let vi = 0; vi < viewCount; vi++) {
      const view = views[vi];
      const [fx, fy, t] = projectToView(view, vx, vy, vz, span);
      const [dx, dy, dz] = view.basis.viewDir;
      const facing = Math.max(0, nxv * dx + nyv * dy + nzv * dz);
      const tSurf = sampleMaskedFloatBilinear(
        view.surfaceCoord,
        view.mask,
        view.gridSize,
        fx,
        fy
      );
      const depthErr = Math.max(0, tSurf - t);
      const visWeight = Math.exp(-(depthErr * depthErr) / depthSigmaSq);
      const w =
        (facing * facing * facing * facing + 0.005) * (0.15 + 0.85 * visWeight);

      sampleAlbedoRgb(view.albedoGrid, view.gridSize, fx, fy, rgbScratch);
      sumR += srgbByteToLinear(rgbScratch[0]) * w;
      sumG += srgbByteToLinear(rgbScratch[1]) * w;
      sumB += srgbByteToLinear(rgbScratch[2]) * w;
      sumW += w;
    }

    const invW = 1 / Math.max(1e-6, sumW);
    colors[i * 3] = sumR * invW;
    colors[i * 3 + 1] = sumG * invW;
    colors[i * 3 + 2] = sumB * invW;
  }
  const meshingMs = performance.now() - tMeshStart;

  const tBakeStart = performance.now();
  let uvs: Float32Array | null = null;
  let bakedAlbedo: RgbaBuffer | null = null;
  let bakedNormal: RgbaBuffer | null = null;
  let atlasSize = 0;

  if (options.bakeTextures !== false) {
    const baked = bakeMultiViewAtlas(
      positions,
      normals,
      colors,
      indices,
      sliced,
      {
        atlasTileSize: options.atlasTileSize,
        voxelSize,
        normalMapStrength: options.normalMapStrength,
      }
    );
    if (baked) {
      positions = baked.positions;
      normals = baked.normals;
      colors = baked.colors;
      uvs = baked.uvs;
      indices = baked.indices;
      bakedAlbedo = baked.bakedAlbedo;
      bakedNormal = baked.bakedNormal;
      atlasSize = baked.atlasSize;
    }
  }
  const bakingMs = performance.now() - tBakeStart;

  // Uniform physical scaling so the largest axis equals `targetSize` meters.
  let minX = INF_DIST;
  let maxX = -INF_DIST;
  let minY = INF_DIST;
  let maxY = -INF_DIST;
  let minZ = INF_DIST;
  let maxZ = -INF_DIST;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const largest = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6);
  const physicalScale = (options.targetSize ?? DEFAULT_TARGET_SIZE) / largest;
  for (let i = 0; i < positions.length; i++) {
    positions[i] *= physicalScale;
  }

  const totalReconstructMs = slicingMs + fusionMs + meshingMs + bakingMs;

  return {
    positions,
    normals,
    colors,
    uvs,
    indices,
    bakedAlbedo,
    bakedNormal,
    stats: {
      vertices: positions.length / 3,
      triangles: indices.length / 3,
      voxelGrid: [nx, ny, nz],
      sheetWidth: sourceDims.width,
      sheetHeight: sourceDims.height,
      atlasSize,
      slicingMs,
      fusionMs,
      meshingMs,
      bakingMs,
      totalReconstructMs,
    },
  };
}

/** Pure CPU reconstruction from a single 4x3 multi-view RGBA sheet. */
export function reconstructMeshBuffersFromSheet(
  sheet: RgbaBuffer,
  options: ReconstructMeshOptions = {}
): ReconstructedMeshBuffers {
  const t0 = performance.now();
  const sliced = sliceMultiViewSheet(sheet, options);
  return reconstructBuffersFromSliced(
    sliced,
    {width: sheet.width, height: sheet.height},
    performance.now() - t0,
    options
  );
}

/** Pure CPU reconstruction from three 4x1 multi-view RGBA strips (two-pass). */
export function reconstructMeshBuffersFromStrips(
  strips: MultiViewStripSet,
  options: ReconstructMeshOptions = {}
): ReconstructedMeshBuffers {
  const t0 = performance.now();
  const sliced = sliceMultiViewStrips(strips, options);
  return reconstructBuffersFromSliced(
    sliced,
    {width: strips.albedo.width, height: strips.albedo.height * 3},
    performance.now() - t0,
    options
  );
}
