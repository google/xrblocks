import {sampleMaskedFloatBilinear} from './MultiViewSlicer.js';
import type {
  AlignedOrthographicView,
  RgbaBuffer,
  SlicedMultiViewSheet,
} from './MultiViewTypes.js';

export interface BakedUvAtlasResult {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  bakedAlbedo: RgbaBuffer;
  bakedNormal: RgbaBuffer;
  atlasSize: number;
}

const CHART_INSET = 0.015;
const CHART_SCALE = 0.5 - CHART_INSET * 2;

/** Quadrant origins `(u0, v0)` in OpenGL UV space (`v = 0` bottom, `v = 1` top). */
const CHART_ORIGINS: readonly (readonly [number, number])[] = [
  [CHART_INSET, 0.5 + CHART_INSET], // 0: Front (TL)
  [0.5 + CHART_INSET, 0.5 + CHART_INSET], // 1: Right (TR)
  [CHART_INSET, CHART_INSET], // 2: Back  (BL)
  [0.5 + CHART_INSET, CHART_INSET], // 3: Left  (BR)
];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function srgbToLinear(byteVal: number): number {
  const c = byteVal / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(lin: number): number {
  const c = clamp(lin, 0, 1);
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp(s, 0, 1) * 255);
}

function sampleRgbaBilinear(
  buf: RgbaBuffer,
  fx: number,
  fy: number,
  out: [number, number, number]
): void {
  const {data, width, height} = buf;
  const cx = clamp(fx, 0, width - 1);
  const cy = clamp(fy, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, width - 1);
  const y1 = Math.min(y0 + 1, height - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  out[0] =
    data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
  out[1] =
    data[i00 + 1] * w00 +
    data[i10 + 1] * w10 +
    data[i01 + 1] * w01 +
    data[i11 + 1] * w11;
  out[2] =
    data[i00 + 2] * w00 +
    data[i10 + 2] * w10 +
    data[i01 + 2] * w01 +
    data[i11 + 2] * w11;
}

/** Projects canonical object coordinates `(x, y, z)` to tile UV `[0, 1] x [0, 1]`. */
function projectCanonicalUv(
  view: AlignedOrthographicView,
  x: number,
  y: number,
  z: number,
  orthoHalfSpan: number
): [number, number] {
  const [rx, ry, rz] = view.basis.rightDir;
  const [ux, uy, uz] = view.basis.upDir;
  const px = x * rx + y * ry + z * rz;
  const py = x * ux + y * uy + z * uz;
  const inv = 1 / (2 * orthoHalfSpan);
  return [clamp(0.5 + px * inv, 0, 1), clamp(0.5 + py * inv, 0, 1)];
}

/**
 * Evaluates seamlessly blended 4-view albedo (sRGB bytes) and object-space
 * surface normal (unit vector) at a 3D surface point `(x, y, z)` with geometric
 * normal `(gnx, gny, gnz)`.
 */
function sampleBlendedSurface(
  four: readonly AlignedOrthographicView[],
  x: number,
  y: number,
  z: number,
  gnx: number,
  gny: number,
  gnz: number,
  orthoHalfSpan: number,
  depthSigmaSq: number,
  normalMapStrength: number,
  outAlbedoSrgb: [number, number, number],
  outNormalObj: [number, number, number]
): void {
  const rgb: [number, number, number] = [0, 0, 0];
  const nRgb: [number, number, number] = [128, 128, 255];

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumNx = 0;
  let sumNy = 0;
  let sumNz = 0;
  let sumW = 0;

  for (let vi = 0; vi < 4; vi++) {
    const view = four[vi];
    const [rx, ry, rz] = view.basis.rightDir;
    const [ux, uy, uz] = view.basis.upDir;
    const [vx, vy, vz] = view.basis.viewDir;

    const px = x * rx + y * ry + z * rz;
    const py = x * ux + y * uy + z * uz;
    const t = x * vx + y * vy + z * vz;

    const inv = 1 / (2 * orthoHalfSpan);
    const uNorm = clamp(0.5 + px * inv, 0, 1);
    const vTopDown = clamp(0.5 - py * inv, 0, 1);

    const gSize = view.gridSize;
    const gx = uNorm * gSize - 0.5;
    const gy = vTopDown * gSize - 0.5;
    const tSurf = sampleMaskedFloatBilinear(
      view.surfaceCoord,
      view.mask,
      gSize,
      gx,
      gy
    );

    const mx = clamp(Math.round(gx), 0, gSize - 1);
    const my = clamp(Math.round(gy), 0, gSize - 1);
    const inMask = view.mask[my * gSize + mx] ? 1 : 0.08;

    const facing = Math.max(0, gnx * vx + gny * vy + gnz * vz);
    const depthErr = Math.max(0, tSurf - t);
    const vis = Math.exp(-(depthErr * depthErr) / depthSigmaSq);
    const w =
      (facing * facing * facing * facing + 0.004) *
      (0.12 + 0.88 * vis) *
      inMask;

    const texA = view.textureAlbedo;
    const tx = uNorm * texA.width - 0.5;
    const ty = vTopDown * texA.height - 0.5;
    sampleRgbaBilinear(texA, tx, ty, rgb);

    sumR += srgbToLinear(rgb[0]) * w;
    sumG += srgbToLinear(rgb[1]) * w;
    sumB += srgbToLinear(rgb[2]) * w;

    const texN = view.textureNormal;
    const ntx = uNorm * texN.width - 0.5;
    const nty = vTopDown * texN.height - 0.5;
    sampleRgbaBilinear(texN, ntx, nty, nRgb);
    const cnx = (nRgb[0] / 255) * 2 - 1;
    const cny = (nRgb[1] / 255) * 2 - 1;
    const cnz = Math.max(0.05, (nRgb[2] / 255) * 2 - 1);
    // Rotate camera-space OpenGL normal into shared object space.
    sumNx += (cnx * rx + cny * ux + cnz * vx) * w;
    sumNy += (cnx * ry + cny * uy + cnz * vy) * w;
    sumNz += (cnx * rz + cny * uz + cnz * vz) * w;
    sumW += w;
  }

  const invW = 1 / Math.max(1e-6, sumW);
  outAlbedoSrgb[0] = linearToSrgbByte(sumR * invW);
  outAlbedoSrgb[1] = linearToSrgbByte(sumG * invW);
  outAlbedoSrgb[2] = linearToSrgbByte(sumB * invW);

  const mLen = Math.hypot(sumNx, sumNy, sumNz);
  if (mLen > 0.15 && normalMapStrength > 0.001) {
    const mx = sumNx / mLen;
    const my = sumNy / mLen;
    const mz = sumNz / mLen;
    // Fade normal map smoothly on near-flat top/bottom caps or where mapped
    // normal strongly disagrees with geometry normal.
    const dotAgree = mx * gnx + my * gny + mz * gnz;
    const agree = clamp((dotAgree + 0.1) / 0.55, 0, 1);
    const capFade = 1 - clamp((Math.abs(gny) - 0.84) / 0.14, 0, 1);
    const blend = normalMapStrength * agree * capFade;
    const bx = gnx * (1 - blend) + mx * blend;
    const by = gny * (1 - blend) + my * blend;
    const bz = gnz * (1 - blend) + mz * blend;
    const bLen = Math.hypot(bx, by, bz) || 1;
    outNormalObj[0] = bx / bLen;
    outNormalObj[1] = by / bLen;
    outNormalObj[2] = bz / bLen;
  } else {
    outNormalObj[0] = gnx;
    outNormalObj[1] = gny;
    outNormalObj[2] = gnz;
  }
}

/**
 * Packs a reconstructed mesh into a 4-chart 2x2 UV atlas (Front, Right, Back,
 * Left) and rasterizes every triangle directly into seamless `bakedAlbedo`
 * (sRGB) and `bakedNormal` (object-space RGB) textures with gutter dilation.
 *
 * Pure CPU TypedArray implementation (zero `three` imports) so it runs inside
 * a module Web Worker with zero importmap dependencies.
 */
export function bakeMultiViewAtlas(
  positions: Float32Array,
  normals: Float32Array,
  colors: Float32Array,
  indices: Uint32Array,
  sliced: SlicedMultiViewSheet,
  options: {
    atlasTileSize?: number;
    voxelSize: number;
    normalMapStrength?: number;
  }
): BakedUvAtlasResult | null {
  const front = sliced.views.find((v) => v.basis.name === 'front');
  const right = sliced.views.find((v) => v.basis.name === 'right');
  const back = sliced.views.find((v) => v.basis.name === 'back');
  const left = sliced.views.find((v) => v.basis.name === 'left');
  if (!front || !right || !back || !left) return null;

  const four: readonly AlignedOrthographicView[] = [front, right, back, left];
  const tileSize = clamp(Math.round(options.atlasTileSize ?? 512), 128, 1024);
  const atlasSize = tileSize * 2;
  const normalMapStrength = clamp(options.normalMapStrength ?? 0.75, 0, 1);
  const orthoHalfSpan = sliced.orthoHalfSpan;
  const depthSigmaSq = Math.max(
    1e-5,
    options.voxelSize * options.voxelSize * 10
  );

  const triCount = indices.length / 3;
  const triChart = new Uint8Array(triCount);

  // 1. Assign every triangle to the orthographic view chart it best faces.
  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3] * 3;
    const ib = indices[t * 3 + 1] * 3;
    const ic = indices[t * 3 + 2] * 3;

    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];

    let fnx = aby * acz - abz * acy;
    let fny = abz * acx - abx * acz;
    let fnz = abx * acy - aby * acx;
    const len = Math.hypot(fnx, fny, fnz);
    if (len > 1e-10) {
      fnx /= len;
      fny /= len;
      fnz /= len;
    }

    // For near-horizontal top/bottom caps, fall back to centroid radial angle
    // so cap triangles project cleanly without collapsing onto a single chart.
    let dirX = fnx;
    let dirZ = fnz;
    if (Math.hypot(dirX, dirZ) < 0.08) {
      dirX = (positions[ia] + positions[ib] + positions[ic]) / 3;
      dirZ = (positions[ia + 2] + positions[ib + 2] + positions[ic + 2]) / 3;
    }

    // Chart order: 0 = Front (+Z), 1 = Right (+X), 2 = Back (-Z), 3 = Left (-X)
    if (Math.abs(dirZ) >= Math.abs(dirX)) {
      triChart[t] = dirZ >= 0 ? 0 : 2;
    } else {
      triChart[t] = dirX >= 0 ? 1 : 3;
    }
  }

  // 2. Duplicate only vertices shared across different charts and assign 2x2 UVs.
  const vertChartMap = new Map<number, number>();
  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outColors: number[] = [];
  const outUvs: number[] = [];
  const outIndices = new Uint32Array(indices.length);

  const getChartVertex = (origVert: number, chart: number): number => {
    const key = origVert * 4 + chart;
    const existing = vertChartMap.get(key);
    if (existing !== undefined) return existing;

    const dst = outPositions.length / 3;
    vertChartMap.set(key, dst);
    const o3 = origVert * 3;
    const x = positions[o3];
    const y = positions[o3 + 1];
    const z = positions[o3 + 2];

    outPositions.push(x, y, z);
    outNormals.push(normals[o3], normals[o3 + 1], normals[o3 + 2]);
    outColors.push(colors[o3], colors[o3 + 1], colors[o3 + 2]);

    const [tu, tv] = projectCanonicalUv(four[chart], x, y, z, orthoHalfSpan);
    const [u0, v0] = CHART_ORIGINS[chart];
    outUvs.push(u0 + tu * CHART_SCALE, v0 + tv * CHART_SCALE);
    return dst;
  };

  for (let t = 0; t < triCount; t++) {
    const chart = triChart[t];
    outIndices[t * 3] = getChartVertex(indices[t * 3], chart);
    outIndices[t * 3 + 1] = getChartVertex(indices[t * 3 + 1], chart);
    outIndices[t * 3 + 2] = getChartVertex(indices[t * 3 + 2], chart);
  }

  // 3. Rasterize every triangle directly in UV space into the 2x2 atlas so
  // texels carry exact 3D surface positions and normals — seamless across
  // 45-degree chart seams and exact even on occluded/grazing triangles!
  const totalTexels = atlasSize * atlasSize;
  const albedoData = new Uint8ClampedArray(totalTexels * 4);
  const normalData = new Uint8ClampedArray(totalTexels * 4);
  const written = new Uint8Array(totalTexels);
  // Track max view-facing score per texel so front-most triangles win over
  // back-side triangles overlapping the same orthographic UV pixel.
  const bestScore = new Float32Array(totalTexels).fill(-1e9);

  // Neutral background fill before rasterization & dilation.
  for (let i = 0; i < totalTexels; i++) {
    const o = i * 4;
    albedoData[o] = 128;
    albedoData[o + 1] = 128;
    albedoData[o + 2] = 128;
    albedoData[o + 3] = 255;
    normalData[o] = 128;
    normalData[o + 1] = 128;
    normalData[o + 2] = 255;
    normalData[o + 3] = 255;
  }

  const outAlbedo: [number, number, number] = [0, 0, 0];
  const outNormal: [number, number, number] = [0, 0, 1];

  for (let t = 0; t < triCount; t++) {
    const chart = triChart[t];
    const [vx, vy, vz] = four[chart].basis.viewDir;
    const ia = outIndices[t * 3];
    const ib = outIndices[t * 3 + 1];
    const ic = outIndices[t * 3 + 2];

    // UV v=0 is bottom (row 0 in flipY=false DataTexture), v=1 is top (row atlasSize-1).
    const ax = outUvs[ia * 2] * atlasSize;
    const ay = outUvs[ia * 2 + 1] * atlasSize;
    const bx = outUvs[ib * 2] * atlasSize;
    const by = outUvs[ib * 2 + 1] * atlasSize;
    const cx = outUvs[ic * 2] * atlasSize;
    const cy = outUvs[ic * 2 + 1] * atlasSize;

    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) continue;
    const invArea = 1 / area;

    const minX = clamp(Math.floor(Math.min(ax, bx, cx)), 0, atlasSize - 1);
    const maxX = clamp(Math.ceil(Math.max(ax, bx, cx)), 0, atlasSize - 1);
    const minY = clamp(Math.floor(Math.min(ay, by, cy)), 0, atlasSize - 1);
    const maxY = clamp(Math.ceil(Math.max(ay, by, cy)), 0, atlasSize - 1);

    const pa = ia * 3;
    const pb = ib * 3;
    const pc = ic * 3;

    for (let py = minY; py <= maxY; py++) {
      const sy = py + 0.5;
      const rowOffset = py * atlasSize;
      for (let px = minX; px <= maxX; px++) {
        const sx = px + 0.5;
        const w0 = ((bx - sx) * (cy - sy) - (by - sy) * (cx - sx)) * invArea;
        const w1 = ((cx - sx) * (ay - sy) - (cy - sy) * (ax - sx)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;

        const x =
          outPositions[pa] * w0 + outPositions[pb] * w1 + outPositions[pc] * w2;
        const y =
          outPositions[pa + 1] * w0 +
          outPositions[pb + 1] * w1 +
          outPositions[pc + 1] * w2;
        const z =
          outPositions[pa + 2] * w0 +
          outPositions[pb + 2] * w1 +
          outPositions[pc + 2] * w2;

        // Closer surface along chart's viewDir wins overlapping UV projections.
        const score = x * vx + y * vy + z * vz;
        const tidx = rowOffset + px;
        if (score <= bestScore[tidx]) continue;
        bestScore[tidx] = score;
        written[tidx] = 1;

        let gnx =
          outNormals[pa] * w0 + outNormals[pb] * w1 + outNormals[pc] * w2;
        let gny =
          outNormals[pa + 1] * w0 +
          outNormals[pb + 1] * w1 +
          outNormals[pc + 1] * w2;
        let gnz =
          outNormals[pa + 2] * w0 +
          outNormals[pb + 2] * w1 +
          outNormals[pc + 2] * w2;
        const gLen = Math.hypot(gnx, gny, gnz) || 1;
        gnx /= gLen;
        gny /= gLen;
        gnz /= gLen;

        sampleBlendedSurface(
          four,
          x,
          y,
          z,
          gnx,
          gny,
          gnz,
          orthoHalfSpan,
          depthSigmaSq,
          normalMapStrength,
          outAlbedo,
          outNormal
        );

        const o = tidx * 4;
        albedoData[o] = outAlbedo[0];
        albedoData[o + 1] = outAlbedo[1];
        albedoData[o + 2] = outAlbedo[2];
        albedoData[o + 3] = 255;

        normalData[o] = Math.round(clamp(outNormal[0] * 0.5 + 0.5, 0, 1) * 255);
        normalData[o + 1] = Math.round(
          clamp(outNormal[1] * 0.5 + 0.5, 0, 1) * 255
        );
        normalData[o + 2] = Math.round(
          clamp(outNormal[2] * 0.5 + 0.5, 0, 1) * 255
        );
        normalData[o + 3] = 255;
      }
    }
  }

  // 4. Dilate baked chart edges by 6 texels so bilinear filtering & mipmaps
  // never sample empty gutter pixels across UV chart boundaries.
  let filled = new Uint8Array(written);
  const nextFilled = new Uint8Array(totalTexels);
  const scratchA = new Uint8ClampedArray(albedoData);
  const scratchN = new Uint8ClampedArray(normalData);

  for (let pass = 0; pass < 6; pass++) {
    nextFilled.set(filled);
    scratchA.set(albedoData);
    scratchN.set(normalData);
    let changed = false;

    for (let y = 0; y < atlasSize; y++) {
      for (let x = 0; x < atlasSize; x++) {
        const idx = y * atlasSize + x;
        if (filled[idx]) continue;
        let ar = 0;
        let ag = 0;
        let ab = 0;
        let nr = 0;
        let ng = 0;
        let nb = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= atlasSize) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= atlasSize) continue;
            const nIdx = ny * atlasSize + nx;
            if (!filled[nIdx]) continue;
            const no = nIdx * 4;
            ar += albedoData[no];
            ag += albedoData[no + 1];
            ab += albedoData[no + 2];
            nr += normalData[no];
            ng += normalData[no + 1];
            nb += normalData[no + 2];
            count++;
          }
        }
        if (count > 0) {
          const o = idx * 4;
          scratchA[o] = Math.round(ar / count);
          scratchA[o + 1] = Math.round(ag / count);
          scratchA[o + 2] = Math.round(ab / count);
          scratchN[o] = Math.round(nr / count);
          scratchN[o + 1] = Math.round(ng / count);
          scratchN[o + 2] = Math.round(nb / count);
          nextFilled[idx] = 1;
          changed = true;
        }
      }
    }
    albedoData.set(scratchA);
    normalData.set(scratchN);
    filled = new Uint8Array(nextFilled);
    if (!changed) break;
  }

  return {
    positions: new Float32Array(outPositions),
    normals: new Float32Array(outNormals),
    colors: new Float32Array(outColors),
    uvs: new Float32Array(outUvs),
    indices: outIndices,
    bakedAlbedo: {data: albedoData, width: atlasSize, height: atlasSize},
    bakedNormal: {data: normalData, width: atlasSize, height: atlasSize},
    atlasSize,
  };
}
