import {
  FOUR_VIEW_BASES,
  type OrthographicViewBasis,
  type RgbaBuffer,
} from './MultiViewTypes.js';

export type SyntheticShapePreset = 'sphere' | 'torus' | 'ceramic-vase';

export interface SyntheticSheetOptions {
  /** Preset 3D shape to raymarch into the 4x3 sheet. Defaults to `'ceramic-vase'`. */
  shape?: SyntheticShapePreset;
  /** Width and height of each square tile in pixels. Defaults to `192`. */
  tileSize?: number;
  /** Optional simulated AI tile jitter (px offset & scale drift) for testing. */
  rowJitterPx?: [number, number];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Analytic signed distance functions for synthetic multi-view test shapes. */
function evalShapeSdf(
  shape: SyntheticShapePreset,
  x: number,
  y: number,
  z: number
): number {
  if (shape === 'sphere') {
    return Math.hypot(x, y, z) - 0.42;
  }
  if (shape === 'torus') {
    // Vertical ring lying in the XY plane so Front/Back show the through-hole.
    const rMajor = 0.29;
    const rMinor = 0.13;
    const q = Math.hypot(x, y) - rMajor;
    return Math.hypot(q, z) - rMinor;
  }
  // Sculpted ceramic vase with flared lip, narrow neck, fluted belly, and side handles.
  const t = clamp((y + 0.44) / 0.88, 0, 1);
  const profileRadius =
    0.16 +
    0.17 * Math.sin(t * Math.PI * 0.92) -
    0.09 * Math.exp(-Math.pow((t - 0.78) / 0.12, 2)) +
    0.07 * Math.pow(Math.max(0, (t - 0.84) / 0.16), 1.6);
  const angle = Math.atan2(z, x);
  const flutes = 0.014 * Math.sin(angle * 12) * Math.sin(t * Math.PI);
  const rRadial = Math.hypot(x, z);
  const dBodyRadial = rRadial - (profileRadius + flutes);
  const dBodyCap = Math.abs(y) - 0.44;
  const dBody =
    Math.hypot(Math.max(dBodyRadial, 0), Math.max(dBodyCap, 0)) +
    Math.min(Math.max(dBodyRadial, dBodyCap), 0);

  // Two symmetric arched handles on +X and -X sides.
  const hx = Math.abs(x) - 0.27;
  const hy = y - 0.12;
  const handleRing = Math.hypot(Math.hypot(hx, hy) - 0.11, z) - 0.036;
  const dHandles = Math.max(handleRing, -(Math.abs(x) - 0.21));
  return Math.min(dBody, dHandles);
}

/** Procedural albedo color in sRGB bytes `(r, g, b)` for the synthetic shape. */
function evalShapeAlbedo(
  shape: SyntheticShapePreset,
  x: number,
  y: number,
  z: number
): [number, number, number] {
  if (shape === 'sphere') {
    // Distinct colored quadrants so multi-view texturing orientation is easy to verify.
    const r = x >= 0 ? 225 : 70;
    const g = y >= 0 ? 190 : 85;
    const b = z >= 0 ? 235 : 90;
    return [r, g, b];
  }
  if (shape === 'torus') {
    const stripe = Math.sin(Math.atan2(y, x) * 8) > 0 ? 1 : 0.68;
    return [
      Math.round(235 * stripe),
      Math.round(135 * stripe),
      Math.round(62 * stripe),
    ];
  }
  // Glazed terracotta + cobalt ceramic banding on the vase.
  const angle = Math.atan2(z, x);
  const band = Math.sin(y * 26 + Math.sin(angle * 6) * 0.4);
  if (y > 0.34) return [236, 206, 150]; // golden rim
  if (Math.abs(x) > 0.27 && y > -0.02 && y < 0.28) return [214, 166, 98]; // handles
  if (band > 0.45) return [42, 98, 174]; // cobalt stripe
  if (band < -0.55) return [232, 224, 206]; // cream glaze
  return [198, 96, 62]; // terracotta glaze
}

function evalNormal(
  shape: SyntheticShapePreset,
  x: number,
  y: number,
  z: number
): [number, number, number] {
  const e = 0.0015;
  const dx =
    evalShapeSdf(shape, x + e, y, z) - evalShapeSdf(shape, x - e, y, z);
  const dy =
    evalShapeSdf(shape, x, y + e, z) - evalShapeSdf(shape, x, y - e, z);
  const dz =
    evalShapeSdf(shape, x, y, z + e) - evalShapeSdf(shape, x, y, z - e);
  const len = Math.hypot(dx, dy, dz) || 1;
  return [dx / len, dy / len, dz / len];
}

function renderColumn(
  sheet: RgbaBuffer,
  basis: OrthographicViewBasis,
  shape: SyntheticShapePreset,
  tileSize: number,
  rowJitterPx: [number, number]
): void {
  const {data, width} = sheet;
  const colX = basis.column * tileSize;
  const [rx, ry, rz] = basis.rightDir;
  const [ux, uy, uz] = basis.upDir;
  const [vx, vy, vz] = basis.viewDir;
  const orthoSpan = 0.56;

  // Fill backgrounds: Row 0 neutral gray (#808080), Row 1 & Row 2 pure black.
  for (let py = 0; py < tileSize; py++) {
    for (let px = 0; px < tileSize; px++) {
      const o0 = (py * width + (colX + px)) * 4;
      data[o0] = 128;
      data[o0 + 1] = 128;
      data[o0 + 2] = 128;
      data[o0 + 3] = 255;

      const o1 = ((tileSize + py) * width + (colX + px)) * 4;
      data[o1] = 0;
      data[o1 + 1] = 0;
      data[o1 + 2] = 0;
      data[o1 + 3] = 255;

      const o2 = ((tileSize * 2 + py) * width + (colX + px)) * 4;
      data[o2] = 0;
      data[o2 + 1] = 0;
      data[o2 + 2] = 0;
      data[o2 + 3] = 255;
    }
  }

  for (let py = 0; py < tileSize; py++) {
    const sy = (0.5 - (py + 0.5) / tileSize) * (2 * orthoSpan);
    for (let px = 0; px < tileSize; px++) {
      const sx = ((px + 0.5) / tileSize - 0.5) * (2 * orthoSpan);
      // Orthographic ray starts at t = +0.75 along viewDir and marches toward -viewDir.
      let t = 0.75;
      let hit = false;
      for (let step = 0; step < 64; step++) {
        const ox = sx * rx + sy * ux + t * vx;
        const oy = sx * ry + sy * uy + t * vy;
        const oz = sx * rz + sy * uz + t * vz;
        const dist = evalShapeSdf(shape, ox, oy, oz);
        if (dist < 0.0015) {
          hit = true;
          break;
        }
        t -= dist;
        if (t < -0.75) break;
      }
      if (!hit) continue;

      const hx = sx * rx + sy * ux + t * vx;
      const hy = sx * ry + sy * uy + t * vy;
      const hz = sx * rz + sy * uz + t * vz;

      // Row 0: Albedo
      const [ar, ag, ab] = evalShapeAlbedo(shape, hx, hy, hz);
      const o0 = (py * width + (colX + px)) * 4;
      data[o0] = ar;
      data[o0 + 1] = ag;
      data[o0 + 2] = ab;
      data[o0 + 3] = 255;

      // Row 1: Linear orthographic depth in [0.15, 1.0] (supports jitter simulation)
      const dPx = clamp(px + rowJitterPx[0], 0, tileSize - 1);
      const dPy = clamp(py + rowJitterPx[1], 0, tileSize - 1);
      const depthNorm = clamp((t + 0.5) / 1.0, 0.12, 1.0);
      const depthByte = Math.round(depthNorm * 255);
      const o1 = ((tileSize + dPy) * width + (colX + dPx)) * 4;
      data[o1] = depthByte;
      data[o1 + 1] = depthByte;
      data[o1 + 2] = depthByte;
      data[o1 + 3] = 255;

      // Row 2: Camera-space OpenGL normal map (R = +right, G = +up, B = +view)
      const [nx, ny, nz] = evalNormal(shape, hx, hy, hz);
      const cnx = nx * rx + ny * ry + nz * rz;
      const cny = nx * ux + ny * uy + nz * uz;
      const cnz = nx * vx + ny * vy + nz * vz;
      const o2 = ((tileSize * 2 + dPy) * width + (colX + dPx)) * 4;
      data[o2] = Math.round(clamp(cnx * 0.5 + 0.5, 0, 1) * 255);
      data[o2 + 1] = Math.round(clamp(cny * 0.5 + 0.5, 0, 1) * 255);
      data[o2 + 2] = Math.round(clamp(cnz * 0.5 + 0.5, 0, 1) * 255);
      data[o2 + 3] = 255;
    }
  }
}

/**
 * Generates an exact synthetic 4-angle x 3-map (4:3) RGBA turnaround sheet
 * matching Nano Banana 3's output contract. Useful for deterministic unit
 * tests and zero-key offline demo previews.
 */
export function createSyntheticMultiViewSheet(
  options: SyntheticSheetOptions = {}
): RgbaBuffer {
  const shape = options.shape ?? 'ceramic-vase';
  const tileSize = options.tileSize ?? 192;
  const rowJitterPx = options.rowJitterPx ?? [0, 0];
  const width = tileSize * FOUR_VIEW_BASES.length;
  const height = tileSize * 3;
  const sheet: RgbaBuffer = {
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
  };

  for (const basis of FOUR_VIEW_BASES) {
    renderColumn(sheet, basis, shape, tileSize, rowJitterPx);
  }
  return sheet;
}
