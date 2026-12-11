import type * as THREE from 'three';

/** Raw RGBA pixel buffer (width * height * 4 bytes, row-major top-to-bottom). */
export interface RgbaBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Three separate 4x1 orthographic strips produced by the two-pass workflow. */
export interface MultiViewStripSet {
  albedo: RgbaBuffer;
  depth: RgbaBuffer;
  normal: RgbaBuffer;
}

/** Orthographic view angle identifier in a turntable sheet. */
export type ViewAngleName =
  | 'front'
  | 'right'
  | 'back'
  | 'left'
  | 'top'
  | 'bottom';

/** Generation pipeline strategy for Nano Banana 3. */
export type MultiViewGenerationMode = 'two-pass' | 'single-pass';

/** 3D unit basis describing an orthographic view in right-handed object space. */
export interface OrthographicViewBasis {
  name: ViewAngleName;
  /** Column index in the multi-view grid (0-based, left to right). */
  column: number;
  /** Unit vector pointing from object toward the camera. */
  viewDir: readonly [number, number, number];
  /** Unit vector along image +X (left to right in the tile). */
  rightDir: readonly [number, number, number];
  /** Unit vector along image -Y (bottom to top in the tile). */
  upDir: readonly [number, number, number];
}

/**
 * Default 4-angle orthographic turntable layout (4 columns):
 * Front (0°), Right (90°), Back (180°), Left (270°).
 */
export const FOUR_VIEW_BASES: readonly OrthographicViewBasis[] = [
  {
    name: 'front',
    column: 0,
    viewDir: [0, 0, 1],
    rightDir: [1, 0, 0],
    upDir: [0, 1, 0],
  },
  {
    name: 'right',
    column: 1,
    viewDir: [1, 0, 0],
    rightDir: [0, 0, -1],
    upDir: [0, 1, 0],
  },
  {
    name: 'back',
    column: 2,
    viewDir: [0, 0, -1],
    rightDir: [-1, 0, 0],
    upDir: [0, 1, 0],
  },
  {
    name: 'left',
    column: 3,
    viewDir: [-1, 0, 0],
    rightDir: [0, 0, 1],
    upDir: [0, 1, 0],
  },
] as const;

/** Axis-aligned 2D bounding box in pixel coordinates (inclusive min, exclusive max). */
export interface PixelBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

/**
 * Aligned, normalized maps for a single orthographic view.
 * Working maps share `gridSize x gridSize` for volumetric fusion, while
 * `textureAlbedo` and `textureNormal` preserve higher tile resolution for baking.
 */
export interface AlignedOrthographicView {
  basis: OrthographicViewBasis;
  /** Working resolution (pixels per side) for depth, mask, and normal fusion. */
  gridSize: number;
  /** Binary foreground silhouette mask (`1` = foreground, `0` = background). */
  mask: Uint8Array;
  /** Raw normalized depth in `[0, 1]` (1 = nearest to camera, 0 = background/farthest). */
  rawDepth: Float32Array;
  /** Calibrated object-space surface coordinate along `basis.viewDir`. */
  surfaceCoord: Float32Array;
  /** Camera-space unit normals `(nx, ny, nz)` packed as 3 floats per pixel. */
  cameraNormals: Float32Array;
  /** Working-resolution RGBA albedo (with edge dilation outside the mask). */
  albedoGrid: Uint8ClampedArray;
  /** High-resolution aligned, edge-dilated RGBA albedo tile for atlas baking. */
  textureAlbedo: RgbaBuffer;
  /** High-resolution aligned, edge-dilated RGBA camera-space normal tile. */
  textureNormal: RgbaBuffer;
  /** Foreground coverage fraction in `[0, 1]`. */
  coverage: number;
  /** Aspect-normalized horizontal half-extent in object coordinates (height = 1). */
  halfWidth: number;
  /** Aspect-normalized vertical half-extent in object coordinates (0.5). */
  halfHeight: number;
}

/** Extracted and cross-view registered multi-view data ready for reconstruction. */
export interface SlicedMultiViewSheet {
  views: AlignedOrthographicView[];
  /** Unified object bounding half-extents `[halfX, halfY, halfZ]` where `halfY = 0.5`. */
  halfExtents: [number, number, number];
  /** Uniform orthographic projection half-span in object units covering every view tile. */
  orthoHalfSpan: number;
}

/** Options controlling sheet slicing and registration. */
export interface SliceMultiViewOptions {
  /** View layout definition. Defaults to {@link FOUR_VIEW_BASES}. */
  views?: readonly OrthographicViewBasis[];
  /** Fractional inset cropped from each tile edge to discard faint grid lines. */
  cellInset?: number;
  /** Working grid size per view for depth/normal fusion. Defaults to `160`. */
  workingSize?: number;
  /**
   * Maximum per-tile texture resolution for baking. Defaults to `512` (matching
   * `atlasTileSize: 512` for a `1024x1024` 2x2 atlas; raise both to `1024` for
   * a `2048x2048` atlas).
   */
  textureSize?: number;
  /** Depth brightness threshold in `[0, 1]` above which a pixel is foreground. */
  depthThreshold?: number;
  /** RGB distance tolerance for border-connected background flood-fill. */
  colorTolerance?: number;
  /** Edge dilation radius (in pixels) for foreground albedo/normal bleeding. */
  dilationRadius?: number;
}

/** Options controlling 3D mesh reconstruction and UV atlas baking. */
export interface ReconstructMeshOptions extends SliceMultiViewOptions {
  /** Voxel grid resolution along the longest axis. Defaults to `92` (clamped to `24`–`128`). */
  voxelResolution?: number;
  /** Target physical size (largest dimension) of the reconstructed mesh in meters. Defaults to `0.42`. */
  targetSize?: number;
  /** Number of volume-preserving Taubin smoothing passes. Defaults to `2`. */
  smoothingIterations?: number;
  /** Weight of normal-map integration when refining depth maps (`0` to `1`). Defaults to `0.45`. */
  normalRefinementWeight?: number;
  /** Strength of baked multi-view normal map (`0` to `1`). Defaults to `0.75`. */
  normalMapStrength?: number;
  /**
   * Bake seamless 2x2 UV-mapped albedo and object-space normal atlas textures
   * onto a standard `MeshStandardMaterial` (works on WebGL, WebGPU, and glTF
   * export). When `false`, uses vertex colors and smooth geometric normals only.
   * Defaults to `true`.
   */
  bakeTextures?: boolean;
  /** Resolution per quadrant in the 2x2 baked UV atlas (`atlasTileSize * 2` overall). Defaults to `512`. */
  atlasTileSize?: number;
  /** Run CPU reconstruction off the main thread in a Web Worker when available. Defaults to `true`. */
  useWorker?: boolean;
  /** Roughness of the reconstructed PBR material. Defaults to `0.58`. */
  roughness?: number;
  /** Metalness of the reconstructed PBR material. Defaults to `0.06`. */
  metalness?: number;
}

/** Pipeline stage reported during generation, editing, and reconstruction. */
export type GenerationStage =
  | 'generating'
  | 'generating-maps'
  | 'editing'
  | 'decoding'
  | 'slicing'
  | 'reconstructing'
  | 'baking'
  | 'complete';

/** Structured progress event emitted by {@link NanoBanana3DGenerator}. */
export interface GenerationProgress {
  stage: GenerationStage;
  /** Progress fraction in `[0, 1]`. */
  progress: number;
  /** Human-readable status message. */
  message: string;
}

/** Timing and mesh complexity summary for a generated 3D object. */
export interface ReconstructionStats {
  vertices: number;
  triangles: number;
  voxelGrid: [number, number, number];
  sheetWidth: number;
  sheetHeight: number;
  atlasSize: number;
  slicingMs: number;
  fusionMs: number;
  meshingMs: number;
  bakingMs: number;
  totalReconstructMs: number;
}

/** Pure TypedArray output transferred from the CPU / Web Worker pipeline. */
export interface ReconstructedMeshBuffers {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array | null;
  indices: Uint32Array;
  bakedAlbedo: RgbaBuffer | null;
  bakedNormal: RgbaBuffer | null;
  stats: ReconstructionStats;
}

/** Output of multi-view 3D mesh reconstruction. */
export interface ReconstructedMeshResult {
  /** Root mesh ready to add to a scene or pass to `ModelViewer.setContent()`. */
  mesh: THREE.Mesh;
  /** Underlying geometry (also referenced by `mesh.geometry`). */
  geometry: THREE.BufferGeometry;
  /** Standard PBR material using baked UV atlas textures (or vertex colors). */
  material: THREE.MeshStandardMaterial;
  /** GPU textures created for baked albedo and normal maps (freed by `dispose()`). */
  textures: THREE.Texture[];
  /** Mesh complexity and timing telemetry. */
  stats: ReconstructionStats;
  /** Releases geometry, material, and all owned textures. */
  dispose(): void;
}

/** Options for end-to-end prompt-to-3D generation or iterative editing with Nano Banana 3. */
export interface NanoBanana3DOptions extends ReconstructMeshOptions {
  /** Gemini image model ID. Defaults to `'gemini-nano-banana-3'`. */
  model?: string;
  /**
   * Generation strategy:
   * - `'two-pass'` (default): generates a 4:1 2K transparent PNG albedo strip
   *   first (1024x1024 per angle), then generates pixel-locked 4:1 2K depth and
   *   normal strips in parallel. Highest visual fidelity and cleanest iterative editing.
   * - `'single-pass'`: generates all 4 angles x 3 maps in a single 4:3 2K PNG call.
   */
  mode?: MultiViewGenerationMode;
  /** Output image size tier. Defaults to `'2K'`. */
  imageSize?: '1K' | '2K' | '4K' | (string & {});
  /** Output MIME type. Defaults to `'image/png'` (lossless for depth & normal maps). */
  mimeType?: string;
  /** Reasoning level for Nano Banana 3. Defaults to `'medium'`. */
  thinkingLevel?: 'minimal' | 'medium' | 'high';
  /** Optional AbortSignal to cancel generation or reconstruction. */
  signal?: AbortSignal;
  /** Optional progress callback invoked across pipeline stages. */
  onProgress?: (progress: GenerationProgress) => void;
}

/** Output of end-to-end prompt-to-3D generation or iterative editing. */
export interface Generated3DObjectResult extends ReconstructedMeshResult {
  /** Prompt or latest edit description that produced this object. */
  prompt: string;
  /** Generation mode used (`'two-pass'` or `'single-pass'`). */
  mode: MultiViewGenerationMode;
  /** Combined 4x3 preview sheet data URL (for UI inspection and single-pass edits). */
  sheetDataUrl: string;
  /** 4x1 transparent PNG albedo strip data URL (present in `'two-pass'` mode; fed into iterative edits). */
  albedoDataUrl?: string;
  /** 4x1 depth strip data URL (present in `'two-pass'` mode). */
  depthDataUrl?: string;
  /** 4x1 normal strip data URL (present in `'two-pass'` mode). */
  normalDataUrl?: string;
  /** Ordered prompt + iterative edit history for this object. */
  history: string[];
  /** Time spent waiting for Nano Banana 3 image generation, in milliseconds. */
  generationMs: number;
}
