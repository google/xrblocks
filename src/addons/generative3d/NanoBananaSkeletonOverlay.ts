/**
 * Optional Method B 2D skeleton estimation via Gemini Nano Banana 3 visual
 * X-ray rig overlays + pure-TypeScript RGBA HSV color-blob extraction.
 *
 * Operates directly on browser `ImageData` / `RgbaBuffer` pixel arrays with
 * zero Python or OpenCV dependencies.
 */

import {GEMINI_DEFAULT_IMAGE_MODEL, type AI} from 'xrblocks';

import type {RgbaBuffer} from './MultiViewTypes.js';
import {decodeImageDataUrl} from './NanoBanana3DGenerator.js';
import type {
  PreparedCameraView,
  RawSkeletonTopology,
  SkeletonTopology,
  TopologyJointDef,
  Vec3,
  ViewKeypointsMap,
  ViewOrientationInfo,
} from './RiggingTypes.js';
import {HUMANOID_TOPOLOGY, normalizeTopology} from './SkeletonSchema.js';
import {describeViewOrientation} from './SkeletonTriangulation.js';

export type MarkerColorBucket =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'cyan'
  | 'blue'
  | 'magenta';

export interface ColorBlob2D {
  u: number;
  v: number;
  area: number;
  radius: number;
  group: string;
}

export const NB_HUMANOID_CHAINS: Readonly<Record<string, readonly string[]>> = {
  midline: ['head_top', 'head', 'neck', 'chest', 'spine', 'hips'],
  arm_l: ['shoulder_l', 'upper_arm_l', 'lower_arm_l', 'hand_l'],
  arm_r: ['shoulder_r', 'upper_arm_r', 'lower_arm_r', 'hand_r'],
  leg_l: ['upper_leg_l', 'lower_leg_l', 'foot_l', 'toe_l'],
  leg_r: ['upper_leg_r', 'lower_leg_r', 'foot_r', 'toe_r'],
};

export const NB_COLOR_BUCKETS: Readonly<
  Record<
    MarkerColorBucket,
    {label: string; rgb: readonly [number, number, number]}
  >
> = {
  red: {label: 'BRIGHT RED (#FF1E1E)', rgb: [255, 30, 30]},
  orange: {label: 'BRIGHT ORANGE (#FF8C00)', rgb: [255, 140, 0]},
  yellow: {label: 'BRIGHT YELLOW (#FFE600)', rgb: [255, 230, 0]},
  cyan: {label: 'BRIGHT CYAN (#00E1FF)', rgb: [0, 225, 255]},
  blue: {label: 'BRIGHT ROYAL BLUE (#0064FF)', rgb: [0, 100, 255]},
  magenta: {label: 'BRIGHT MAGENTA (#FF00DC)', rgb: [255, 0, 220]},
};

/** Maps any joint definition to one of the 6 vivid marker color buckets. */
export function jointColorBucket(
  jointDef: TopologyJointDef
): MarkerColorBucket {
  const c = jointDef.chain || '';
  if (c === 'tail') return 'yellow';
  if (
    jointDef.side === 'midline' ||
    c === 'spine' ||
    c === 'neck' ||
    c === 'head'
  ) {
    return 'red';
  }
  if (c.includes('wing') || c.includes('arm')) {
    return jointDef.side === 'l' ? 'blue' : 'orange';
  }
  if (c.includes('leg')) {
    return jointDef.side === 'l' ? 'cyan' : 'magenta';
  }
  return jointDef.side === 'l' ? 'blue' : 'orange';
}

export function buildNanoBananaOverlayPrompt(
  orient: ViewOrientationInfo,
  topology: SkeletonTopology | RawSkeletonTopology = HUMANOID_TOPOLOGY
): string {
  const topo = normalizeTopology(topology);
  if (topo.topology_type === 'humanoid') {
    return `Edit this EXACT image by drawing a clean 2D X-ray humanoid rig skeleton directly on top of the character, keeping the character's exact position, size, silhouette, colors, pose, and background 100% UNCHANGED.

CRITICAL GEOMETRY PRESERVATION:
- Do NOT crop, zoom, pan, re-center, re-pose, or regenerate the character.
- Do NOT add any text labels, legend box, title, border, or watermark.

VIEWPOINT & ANATOMICAL LEFT/RIGHT:
- This is the ${orient.viewLabel}.
- ${orient.lrGuidance}

DRAWING STYLE (high-contrast X-ray rig diagram):
- Draw thin crisp WHITE straight bone lines (2-3 px wide) connecting adjacent joints inside the character.
- At each joint center draw a solid opaque circular dot (~14 px diameter, thin 1px black rim) in these 5 vivid non-green colors:
  1. BRIGHT RED (#FF1E1E): 6 midline dots top-to-bottom (head_top, head, neck, chest, spine, hips).
  2. BRIGHT ROYAL BLUE (#0064FF): 4 dots along character's LEFT arm (shoulder_l, upper_arm_l, lower_arm_l, hand_l).
  3. BRIGHT ORANGE (#FF8C00): 4 dots along character's RIGHT arm (shoulder_r, upper_arm_r, lower_arm_r, hand_r).
  4. BRIGHT CYAN (#00E1FF): 4 dots along character's LEFT leg (upper_leg_l, lower_leg_l, foot_l, toe_l).
  5. BRIGHT MAGENTA (#FF00DC): 4 dots along character's RIGHT leg (upper_leg_r, lower_leg_r, foot_r, toe_r).`;
  }

  const byBucket: Partial<Record<MarkerColorBucket, string[]>> = {};
  for (const j of topo.joints) {
    const b = jointColorBucket(j);
    if (!byBucket[b]) byBucket[b] = [];
    byBucket[b]!.push(j.name);
  }
  const colorLines = (
    Object.entries(byBucket) as Array<[MarkerColorBucket, string[]]>
  )
    .map(
      ([b, names], idx) =>
        `  ${idx + 1}. ${NB_COLOR_BUCKETS[b].label} (${names.length} dots): ${names.join(', ')}.`
    )
    .join('\n');

  return `Edit this EXACT image by drawing a clean 2D X-ray creature rig skeleton directly on top of the ${topo.description || topo.creature_class}, keeping the character's exact position, size, silhouette, colors, pose, and background 100% UNCHANGED.

CRITICAL GEOMETRY PRESERVATION:
- Do NOT crop, zoom, pan, re-center, re-pose, or regenerate the creature. Every unchanged pixel of the background and creature outline must stay in the exact same pixel location.
- Do NOT add any text labels, legend box, title, border, or watermark.

VIEWPOINT & ANATOMICAL LEFT/RIGHT:
- This is the ${orient.viewLabel}.
- ${orient.lrGuidance}

DRAWING STYLE (high-contrast X-ray rig diagram):
- Draw thin crisp WHITE straight bone lines (2-3 px wide) connecting parent-to-child skeletal joints strictly inside the body, neck, tail, wings, and legs.
- At each skeletal joint center draw a solid opaque circular dot (~13 px diameter, thin 1px black rim) using ONLY these vivid marker colors:
${colorLines}

Place every dot accurately inside the true anatomical joint center of the creature.`;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const cmax = Math.max(rf, gf, bf);
  const cmin = Math.min(rf, gf, bf);
  const d = cmax - cmin;
  let h = 0;
  if (d > 1e-6) {
    if (cmax === rf) h = (60 * ((gf - bf) / d) + 360) % 360;
    else if (cmax === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  const s = cmax > 1e-6 ? d / cmax : 0;
  return [h, s, cmax];
}

/**
 * Extracts color-coded joint marker blobs by diffing the edited X-ray overlay
 * RGBA buffer against the original view image (morphological opening +
 * 4-connected component clustering + centroid deduplication).
 */
export function extractColorBlobsFromRgba(
  origRgba: Uint8ClampedArray | Uint8Array,
  editedRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  bucketMode: 'humanoid' | 'general' = 'humanoid'
): Record<string, ColorBlob2D[]> {
  const n = width * height;
  const isGeneral = bucketMode === 'general';
  const groups = isGeneral
    ? ['red', 'orange', 'yellow', 'cyan', 'blue', 'magenta']
    : ['midline', 'arm_r', 'leg_l', 'arm_l', 'leg_r'];
  const masks: Record<string, Uint8Array> = Object.fromEntries(
    groups.map((g) => [g, new Uint8Array(n)])
  );

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const dr = editedRgba[p] - origRgba[p];
    const dg = editedRgba[p + 1] - origRgba[p + 1];
    const db = editedRgba[p + 2] - origRgba[p + 2];
    if (dr * dr + dg * dg + db * db <= 35 * 35) continue;
    const [h, s, v] = rgbToHsv(
      editedRgba[p],
      editedRgba[p + 1],
      editedRgba[p + 2]
    );
    if (s <= 0.42 || v <= 0.3) continue;
    if (isGeneral) {
      if (h < 15 || h >= 340) masks.red[i] = 1;
      else if (h >= 15 && h < 42) masks.orange[i] = 1;
      else if (h >= 42 && h < 72) masks.yellow[i] = 1;
      else if (h >= 165 && h < 205) masks.cyan[i] = 1;
      else if (h >= 205 && h < 265) masks.blue[i] = 1;
      else if (h >= 280 && h < 340) masks.magenta[i] = 1;
    } else {
      if (h < 16 || h >= 340) masks.midline[i] = 1;
      else if (h >= 16 && h < 52) masks.arm_r[i] = 1;
      else if (h >= 165 && h < 205) masks.leg_l[i] = 1;
      else if (h >= 205 && h < 260) masks.arm_l[i] = 1;
      else if (h >= 280 && h < 340) masks.leg_r[i] = 1;
    }
  }

  const blobsByGroup: Record<string, ColorBlob2D[]> = {};
  const eroded = new Uint8Array(n);
  const opened = new Uint8Array(n);
  const visited = new Uint8Array(n);
  const stack = new Int32Array(n);

  for (const grp of groups) {
    const m = masks[grp];
    eroded.fill(0);
    opened.fill(0);
    visited.fill(0);

    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (
          m[idx] &&
          m[idx - 1] &&
          m[idx + 1] &&
          m[idx - width] &&
          m[idx + width]
        ) {
          eroded[idx] = 1;
        }
      }
    }
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (
          eroded[idx] ||
          eroded[idx - 1] ||
          eroded[idx + 1] ||
          eroded[idx - width] ||
          eroded[idx + width]
        ) {
          opened[idx] = 1;
        }
      }
    }

    const blobs: ColorBlob2D[] = [];
    for (let i = 0; i < n; i++) {
      if (!opened[i] || visited[i]) continue;
      let sp = 0;
      stack[sp++] = i;
      visited[i] = 1;
      let sumX = 0;
      let sumY = 0;
      let area = 0;
      while (sp > 0) {
        const cur = stack[--sp];
        const cx = cur % width;
        const cy = (cur - cx) / width;
        sumX += cx;
        sumY += cy;
        area++;
        if (cx > 0 && opened[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          stack[sp++] = cur - 1;
        }
        if (cx + 1 < width && opened[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          stack[sp++] = cur + 1;
        }
        if (cy > 0 && opened[cur - width] && !visited[cur - width]) {
          visited[cur - width] = 1;
          stack[sp++] = cur - width;
        }
        if (cy + 1 < height && opened[cur + width] && !visited[cur + width]) {
          visited[cur + width] = 1;
          stack[sp++] = cur + width;
        }
      }
      if (area >= 16 && area <= 8000) {
        blobs.push({
          u: sumX / area,
          v: sumY / area,
          area,
          radius: Math.sqrt(area / Math.PI),
          group: grp,
        });
      }
    }

    blobs.sort((a, b) => b.area - a.area);
    const dedup: ColorBlob2D[] = [];
    for (const b of blobs) {
      if (dedup.every((k) => Math.hypot(b.u - k.u, b.v - k.v) >= 8.5)) {
        dedup.push(b);
      }
    }
    blobsByGroup[grp] = dedup;
  }

  return blobsByGroup;
}

/** Assigns extracted 5-color humanoid blobs to the 22 canonical humanoid joints. */
export function assignHumanoidBlobsToJoints(
  blobsByGroup: Record<string, ColorBlob2D[]>,
  width: number,
  height: number
): ViewKeypointsMap {
  const assigned: ViewKeypointsMap = {};
  const midBlobs = [...(blobsByGroup.midline ?? [])].sort((a, b) => a.v - b.v);
  const midNames = NB_HUMANOID_CHAINS.midline;
  const midXRef =
    midBlobs.length > 0
      ? midBlobs[Math.floor(midBlobs.length / 2)].u
      : width * 0.5;

  if (midBlobs.length === midNames.length) {
    midNames.forEach((jn, i) => {
      assigned[jn] = {
        u: midBlobs[i].u,
        v: midBlobs[i].v,
        visibility: 'visible',
        confidence: 0.9,
      };
    });
  } else if (midBlobs.length >= 3) {
    const expT = [0.0, 0.25, 0.5, 0.65, 0.82, 1.0];
    const vTop = midBlobs[0].v;
    const span = Math.max(midBlobs[midBlobs.length - 1].v - vTop, 1.0);
    const used = new Set<number>();
    midNames.forEach((jn, idx) => {
      const targetV = vTop + expT[idx] * span;
      let bestI = -1;
      let bestD = Infinity;
      midBlobs.forEach((b, i) => {
        if (used.has(i)) return;
        const d = Math.abs(b.v - targetV);
        if (d < bestD) {
          bestD = d;
          bestI = i;
        }
      });
      if (bestI >= 0 && bestD < 0.22 * span) {
        used.add(bestI);
        assigned[jn] = {
          u: midBlobs[bestI].u,
          v: midBlobs[bestI].v,
          visibility: 'visible',
          confidence: 0.72,
        };
      }
    });
  }

  for (const grp of ['leg_l', 'leg_r']) {
    const lBlobs = [...(blobsByGroup[grp] ?? [])].sort((a, b) => a.v - b.v);
    const names = NB_HUMANOID_CHAINS[grp];
    if (lBlobs.length === 4) {
      names.forEach((jn, i) => {
        assigned[jn] = {
          u: lBlobs[i].u,
          v: lBlobs[i].v,
          visibility: 'visible',
          confidence: 0.85,
        };
      });
    } else if (lBlobs.length === 3) {
      names.slice(0, 3).forEach((jn, i) => {
        assigned[jn] = {
          u: lBlobs[i].u,
          v: lBlobs[i].v,
          visibility: 'visible',
          confidence: 0.7,
        };
      });
    }
  }

  const chestU = assigned.chest ? assigned.chest.u : midXRef;
  const chestV = assigned.chest ? assigned.chest.v : height * 0.58;
  for (const grp of ['arm_l', 'arm_r']) {
    const aBlobs = [...(blobsByGroup[grp] ?? [])].sort(
      (a, b) =>
        Math.hypot(a.u - chestU, a.v - chestV) -
        Math.hypot(b.u - chestU, b.v - chestV)
    );
    const names = NB_HUMANOID_CHAINS[grp];
    if (aBlobs.length === 4) {
      names.forEach((jn, i) => {
        assigned[jn] = {
          u: aBlobs[i].u,
          v: aBlobs[i].v,
          visibility: 'visible',
          confidence: 0.85,
        };
      });
    } else if (aBlobs.length === 3) {
      names.slice(1).forEach((jn, i) => {
        assigned[jn] = {
          u: aBlobs[i].u,
          v: aBlobs[i].v,
          visibility: 'visible',
          confidence: 0.7,
        };
      });
    }
  }

  return assigned;
}

export interface NanoBananaOverlayResult {
  joints: ViewKeypointsMap | null;
  blobs: Record<string, ColorBlob2D[]>;
  editedDataUrl: string;
}

/**
 * Generates a Nano Banana 3 X-ray rig overlay on a single calibrated view and
 * extracts its 2D joint blobs via pure-TS RGBA color clustering.
 */
export async function regressViewWithNanoBanana(
  view: PreparedCameraView,
  origRgba: RgbaBuffer,
  options: {
    ai: AI;
    model?: string;
    topology?: SkeletonTopology | RawSkeletonTopology;
    upVec?: Vec3;
    forwardVec?: Vec3;
    decodeImage?: (
      dataUrl: string,
      signal?: AbortSignal
    ) => Promise<RgbaBuffer>;
    signal?: AbortSignal;
  }
): Promise<NanoBananaOverlayResult> {
  if (!view.imageBase64) {
    throw new Error(`View '${view.name}' is missing imageBase64.`);
  }
  const topo = normalizeTopology(options.topology ?? HUMANOID_TOPOLOGY);
  const orient = describeViewOrientation(
    view,
    options.upVec ?? [0, 1, 0],
    options.forwardVec ?? [0, 0, 1]
  );
  const prompt = buildNanoBananaOverlayPrompt(orient, topo);
  const sourceDataUrl = `data:${view.imageMimeType || 'image/png'};base64,${view.imageBase64}`;
  const editedDataUrl = await options.ai.generate(
    [sourceDataUrl, prompt],
    'image',
    'Draw precise anatomical X-ray skeleton markers onto the exact input image without altering character geometry or framing.',
    options.model ?? GEMINI_DEFAULT_IMAGE_MODEL,
    {
      aspectRatio: '1:1',
      mimeType: 'image/png',
      signal: options.signal,
    }
  );
  if (
    typeof editedDataUrl !== 'string' ||
    !editedDataUrl.startsWith('data:image/')
  ) {
    throw new Error(
      `Nano Banana 3 did not return an overlay image for view '${view.name}'.`
    );
  }

  const decode = options.decodeImage ?? decodeImageDataUrl;
  const editedRgba = await decode(editedDataUrl, options.signal);
  const bucketMode = topo.topology_type === 'humanoid' ? 'humanoid' : 'general';
  const blobs = extractColorBlobsFromRgba(
    origRgba.data,
    editedRgba.data,
    Math.min(origRgba.width, editedRgba.width),
    Math.min(origRgba.height, editedRgba.height),
    bucketMode
  );
  const joints =
    bucketMode === 'humanoid'
      ? assignHumanoidBlobsToJoints(blobs, view.width, view.height)
      : null;

  return {joints, blobs, editedDataUrl};
}
