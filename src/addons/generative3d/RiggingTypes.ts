import type * as THREE from 'three';
import type {AI, GeminiThinkingLevel, GeminiUsageMetadata} from 'xrblocks';

import type {
  Generated3DObjectResult,
  OrthographicViewBasis,
  RgbaBuffer,
} from './MultiViewTypes.js';

/** 3D vector tuple `[x, y, z]`. */
export type Vec3 = [number, number, number];

/** Row-major 3x3 matrix (e.g. pinhole intrinsics `K`). */
export type Mat3x3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

/** Row-major 3x4 camera projection matrix `P`. */
export type Mat3x4 = [
  [number, number, number, number],
  [number, number, number, number],
  [number, number, number, number],
];

/** Row-major 4x4 rigid transform matrix (`world_to_camera` / `camera_to_world`). */
export type Mat4x4 = [
  [number, number, number, number],
  [number, number, number, number],
  [number, number, number, number],
  [number, number, number, number],
];

export type ProjectionType = 'perspective' | 'orthographic';

export type JointSide = 'l' | 'r' | 'midline';

export type JointVisibility =
  | 'visible'
  | 'partially_occluded'
  | 'occluded'
  | 'inferred';

/** Semantic chain role assigned to skeletal joints and bones (supports arbitrary discovered branches). */
export type CreatureChainRole =
  | 'trunk'
  | 'neck'
  | 'head'
  | 'tail'
  | 'wing_l'
  | 'wing_r'
  | 'arm_l'
  | 'arm_r'
  | 'front_leg_l'
  | 'front_leg_r'
  | 'mid_leg_l'
  | 'mid_leg_r'
  | 'back_leg_l'
  | 'back_leg_r'
  | 'pectoral_fin_l'
  | 'pectoral_fin_r'
  | 'dorsal_fin'
  | (string & {});

/** Single joint definition inside a skeleton topology schema. */
export interface TopologyJointDef {
  name: string;
  parent: string | null;
  chain: string;
  side: JointSide;
  group: string;
  isSurfaceTip: boolean;
  isThinStructure: boolean;
  desc: string;
}

/** Loose input shape accepted by {@link normalizeTopology} (e.g. from Gemini JSON). */
export interface RawTopologyJointInput {
  name: string;
  parent?: string | null;
  chain?: string;
  side?: JointSide;
  group?: string;
  isSurfaceTip?: boolean;
  is_surface_tip?: boolean;
  isThinStructure?: boolean;
  is_thin_structure?: boolean;
  desc?: string;
}

/** Loose topology definition accepted by {@link normalizeTopology}. */
export interface RawSkeletonTopology {
  topology_type?: string;
  creature_class?: string;
  description?: string;
  posture?: string;
  dominant_colors?: string[];
  anatomical_features?: Record<string, boolean | number | string>;
  symmetry_pairs?: Array<[string, string]>;
  symmetryPairs?: Array<[string, string]>;
  joints: RawTopologyJointInput[];
}

/** Validated, topologically sorted (root-first) skeleton topology. */
export interface SkeletonTopology {
  topology_type: string;
  creature_class: string;
  description: string;
  posture?: string;
  dominant_colors?: string[];
  anatomical_features?: Record<string, boolean | number | string>;
  root: string;
  joints: TopologyJointDef[];
  jointNames: string[];
  jointMap: Record<string, TopologyJointDef>;
  parentMap: Record<string, string | null>;
  midlineJoints: string[];
  boneEdges: Array<[string, string]>;
  symmetryPairs: Array<[string, string]>;
  surfaceTipJoints: Set<string>;
  thinStructureJoints: Set<string>;
  chains: Record<string, string[]>;
  swapMap: Record<string, string>;
}

/** Perspective camera matrices in OpenCV pixel conventions (`u` right, `v` down). */
export interface PerspectiveCameraCalibration {
  projection_type: 'perspective';
  width: number;
  height: number;
  fov_deg: number;
  K: Mat3x3;
  world_to_camera: Mat4x4;
  camera_to_world: Mat4x4;
  P: Mat3x4;
}

/** Orthographic camera calibration matching a turnaround tile. */
export interface OrthographicCameraCalibration {
  projection_type: 'orthographic';
  name: string;
  width: number;
  height: number;
  ortho_half_span_m: number;
  viewDir: Vec3;
  rightDir: Vec3;
  upDir: Vec3;
  center: Vec3;
  scaleU: number;
  scaleV: number;
  centerU: number;
  centerV: number;
  P: Mat3x4;
  pixelToRay: (u: number, v: number) => Ray3D;
}

/** Calibrated view input accepted by {@link prepareCameraView}. */
export interface CameraViewInput {
  name?: string;
  id?: string;
  projection_type?: ProjectionType;
  width?: number;
  height?: number;
  image_width?: number;
  image_height?: number;
  P?: Mat3x4;
  projection_matrix?: Mat3x4;
  K?: Mat3x3;
  world_to_camera?: Mat4x4;
  threeCamera?: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  viewDir?: readonly [number, number, number];
  rightDir?: readonly [number, number, number];
  upDir?: readonly [number, number, number];
  center?: readonly [number, number, number];
  scaleU?: number;
  scaleV?: number;
  centerU?: number;
  centerV?: number;
  ortho_half_span_m?: number;
  pixelToRay?: (u: number, v: number) => Ray3D;
  imageBase64?: string | null;
  imageMimeType?: string;
  imageDataUrl?: string;
  rgba?: RgbaBuffer;
}

/** Normalized camera view ready for 2D projection, ray casting, and triangulation. */
export interface PreparedCameraView {
  name: string;
  projectionType: ProjectionType;
  width: number;
  height: number;
  P: Mat3x4;
  M: Mat3x3;
  cameraCenter: Vec3;
  forwardDir: Vec3;
  rightDir: Vec3;
  downDir: Vec3;
  orthoParams?: {
    center: Vec3;
    viewDir: Vec3;
    rightDir: Vec3;
    upDir: Vec3;
    scaleU: number;
    scaleV: number;
    centerU: number;
    centerV: number;
    rayOffset: number;
  };
  imageBase64: string | null;
  imageMimeType: string;
  rgba?: RgbaBuffer;
}

export interface Ray3D {
  origin: Vec3;
  dir: Vec3;
}

export interface ProjectedPoint2D {
  u: number;
  v: number;
  depth: number;
}

export interface ViewOrientationInfo {
  azimuthFromFrontDeg: number;
  elevationDeg: number;
  viewLabel: string;
  lrGuidance: string;
  leftOnImageX: number;
  leftTowardCam: number;
  isSideProfile: boolean;
  nearSide: 'l' | 'r' | 'both';
}

export interface CapturedCalibratedView {
  name: string;
  azimuthDeg: number;
  elevationDeg: number;
  dataUrl: string;
  imageBase64: string;
  imageMimeType: string;
  camera: PerspectiveCameraCalibration;
}

export interface CalibratedCaptureOptions {
  /** Image width in pixels. Defaults to `512`. */
  width?: number;
  /** Image height in pixels. Defaults to `512`. */
  height?: number;
  /** Vertical field of view in degrees. Defaults to `36`. */
  fovDeg?: number;
  /** Azimuth angles in degrees (`0` = front `+Z`, `90` = `+X`, `180` = `-Z`, `270` = `-X`). */
  azimuthsDeg?: number[];
  /** Base camera elevation angle in degrees. Defaults to `6`. */
  elevationDeg?: number;
  /** Optional additional elevated views `[azimuthDeg, elevationDeg]` (useful for wings/tails). */
  extraAngles?: Array<readonly [number, number]>;
  /** Background fill color as RGB hex. Defaults to `0xf0f3f7`. */
  backgroundColor?: number;
  /** Target fraction of the viewport height/width filled by the mesh. Defaults to `0.78`. */
  fillFraction?: number;
}

export interface CalibratedCaptureResult {
  views: CapturedCalibratedView[];
  bbox: {
    min: Vec3;
    max: Vec3;
    center: Vec3;
    size: Vec3;
  };
}

export interface OrthoCalibrationOptions {
  /** Uniform orthographic half-span from `MultiViewSlicer`. Defaults to `0.56`. */
  orthoHalfSpan?: number;
  /** Physical target size (meters) of the reconstructed mesh. Defaults to `0.42`. */
  targetSize?: number;
  /** Pixel width/height of each square turnaround tile. Defaults to `1024`. */
  tileSize?: number;
  /** Optional world-space bounding box to center and fit exact extents. */
  meshBox?: THREE.Box3;
  /** Orthographic view basis list. Defaults to `FOUR_VIEW_BASES`. */
  bases?: readonly OrthographicViewBasis[];
}

export interface Keypoint2D {
  u: number;
  v: number;
  visibility?: JointVisibility | string;
  confidence?: number;
}

export type ViewKeypointsMap = Record<string, Keypoint2D>;
export type PredictionsByView = Record<string, ViewKeypointsMap>;

export interface JointTriangulationResult {
  pos: Vec3;
  inliers: string[];
  perViewErrPx: Record<string, number>;
  meanInlierErrPx: number;
  numViewsInlier: number;
  numViewsTotal: number;
}

export interface SkeletonTriangulationResult {
  joints: Record<string, JointTriangulationResult>;
  swappedViewsCorrected: string[];
  globalLRSwappedCorrected: boolean;
  meanInlierReprojPx: number;
}

export interface MeshTriangles {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface BVHNode {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  start: number;
  count: number;
  left: BVHNode | null;
  right: BVHNode | null;
}

export interface MeshBVH {
  root: BVHNode | null;
  positions: Float32Array;
  indices: Uint32Array;
  triOrder: Uint32Array;
  bboxMin: Vec3;
  bboxMax: Vec3;
}

export interface BVHClosestPoint {
  point: Vec3;
  normal: Vec3;
  dist: number;
}

export interface BVHJointReport {
  insideBefore: boolean;
  insideAfter: boolean;
  clearanceAfter: number;
  snapDistance: number;
}

export interface RigJointData {
  pos: Vec3;
  parent: string | null;
  chain?: string;
  side?: JointSide;
  is_surface_tip?: boolean;
  is_thin_structure?: boolean;
  roll_hint?: Vec3;
  reproj_error_inlier_px?: number | null;
  inside_mesh?: boolean;
  inside_mesh_before?: boolean;
  snapped_distance?: number;
}

export interface RigBoneData {
  name: string;
  chain?: string;
  head_joint: string;
  tail_joint: string;
  head: Vec3;
  tail: Vec3;
  parent_bone: string | null;
}

export interface RigHeadRegion {
  rigid_min_y?: number;
}

export interface RigSkeletonData {
  schema_version?: string;
  topology_type?: string;
  skeleton_type?: string;
  creature_type?: string;
  creature_class?: string;
  topology?: string;
  method?: string;
  up_axis?: string;
  coordinate_system?:
    | string
    | {
        coord_space?: string;
        name?: string;
        convention?: string;
        type?: string;
        up_axis?: Vec3 | string;
        up?: Vec3 | string;
        forward_axis?: Vec3 | string;
        left_axis?: Vec3 | string;
        units?: string;
        handedness?: string;
      };
  symmetry_plane?: {axis: Vec3; offset: number};
  symmetry_pairs?: Array<[string, string]>;
  chains?: Record<string, string[]>;
  head_region?: RigHeadRegion | null;
  joints:
    | Record<string, RigJointData | Vec3>
    | Array<{
        name: string;
        pos?: Vec3;
        position?: Vec3;
        parent?: string | null;
        chain?: string;
      }>;
  keypoints?: Record<string, RigJointData | Vec3>;
  bones?: RigBoneData[];
  metrics?: {
    mean_inlier_reproj_px: number;
    inside_before_count: number;
    inside_after_count: number;
    num_joints: number;
    swapped_views_corrected: string[];
    global_lr_swapped_corrected: boolean;
  };
}

export interface BoneSegment {
  name: string;
  chain?: CreatureChainRole | string;
  branchId?: string;
  side?: JointSide;
  parentName?: string | null;
  isThinStructure?: boolean;
  head: THREE.Vector3;
  tail: THREE.Vector3;
  segments?: Array<[THREE.Vector3, THREE.Vector3]>;
}

export interface CharacterFrame {
  up: THREE.Vector3;
  left: THREE.Vector3;
  right: THREE.Vector3;
  forward: THREE.Vector3;
  toeForwardDot: number | null;
}

export interface WeldedMeshTopology {
  nOrig: number;
  nUnique: number;
  origCoords: Float32Array;
  uniqueCoords: Float32Array;
  origToUnique: Int32Array;
  adjOffsets: Int32Array;
  adjNeighbors: Int32Array;
  adjEdgeLen: Float32Array;
  compId: Int32Array;
  compSizes: number[];
  compCentroids: THREE.Vector3[];
}

export interface AutoSkinOptions {
  /** Override automatic `'humanoid'` vs `'creature'` topology detection. */
  topologyMode?: 'humanoid' | 'creature';
  /** Fraction of neck-to-head distance where rigid head/glasses lock reaches 100%. Defaults to `0.30`. */
  headRigidFrac?: number;
  /** Optional explicit head region override. */
  headRegion?: RigHeadRegion | null;
  /** Blend between surface geodesic distance and capsule distance (`0..1`). Defaults to `0.94`. */
  geodesicBlend?: number;
  /** Number of sparse surface Laplacian smoothing iterations. Defaults to `24` (humanoid) / `22` (creature). */
  diffusionIters?: number;
  /** Smoothing step weight (`0..1`). Defaults to `0.45`. */
  diffusionLambda?: number;
  /** Compact exponential geodesic kernel width as a fraction of character scale. */
  kernelSigmaFrac?: number;
  /** Compact exponential geodesic kernel exponent. Defaults to `1.8`. */
  kernelExp?: number;
  /** Apply optional humanoid rigid head/glasses protection post-step. Defaults to `true`. */
  protectHead?: boolean;
}

export interface SkinWeightStats {
  rigidStats: {
    disconnectedHeadComponents: number;
    rigidHeadVerts: number;
  };
  weightSumMin: number;
  weightSumMax: number;
  boneVertCounts: Record<string, number>;
  appendageBranches?: string[];
}

export interface SkinningDiagnostics {
  topologyMode: 'humanoid' | 'creature';
  skinningMs: number;
  algorithm: string;
  origVerts: number;
  weldedUniqueVerts: number;
  connectedComponents: number;
  fixedObjectSpaceNormalMaps: number;
  coordinateAlignment: {
    chosenTransform: string;
    scoreIdentityYUp: number;
    scoreBlenderZUpToYUp: number;
  };
  characterFrame: {
    up: Vec3;
    left: Vec3;
    forward: Vec3;
    toeForwardDot: number | null;
  };
  weights: SkinWeightStats;
}

export interface RiggedMeshResult {
  topologyMode: 'humanoid' | 'creature';
  chains: Record<string, string[]>;
  rootGroup: THREE.Group;
  skinnedMesh: THREE.SkinnedMesh;
  skinnedMeshes: THREE.SkinnedMesh[];
  skeleton: THREE.Skeleton;
  bones: THREE.Bone[];
  boneMap: Map<string, THREE.Bone>;
  rootBone: THREE.Bone;
  boneSegments: BoneSegment[];
  joints: Record<string, THREE.Vector3>;
  frame: CharacterFrame;
  meshBox: THREE.Box3;
  proportions: {
    charHeight: number;
    charExtent: number;
    legLen: number;
    hipSpacing: number;
    restArmAnglesRad: Record<string, number>;
  };
  diagnostics: SkinningDiagnostics;
  /** Disposes cloned geometries and materials owned by the rigged mesh. */
  dispose(): void;
}

/** Ground-plane contact constraint mode for {@link enforceClipGroundContact}. */
export type GroundContactMode = 'plant' | 'clamp' | 'none';

export interface GroundContactOptions {
  /**
   * Contact constraint mode:
   * - `'plant'`: shifts root along `frame.up` so stance feet/legs sit flush on
   *   `restGroundY` every frame (zero clipping and zero floating), with bounded
   *   front-vs-back pitch leveling on grounded multi-legged locomotion and
   *   upward tail counter-pitch if the tail dips below the floor.
   * - `'clamp'`: shifts root upward only when the lowest vertex dips below
   *   `restGroundY` (preserves airborne/swimming lift while preventing floor
   *   clipping).
   * - `'none'`: no-op.
   * Defaults to `'plant'`.
   */
  mode?: GroundContactMode;
  /** Optional explicit ground height along `frame.up` (defaults to immutable bind-pose minimum stance height). */
  groundY?: number;
  /** Apply bounded front-vs-back root pitch leveling on multi-legged grounded gaits. Defaults to `true`. */
  levelFrontBack?: boolean;
  /** Maximum root pitch leveling adjustment in degrees. Defaults to `28`. */
  maxLevelPitchDeg?: number;
  /** Root pitch magnitude (deg) above which deliberate rear-ups skip front-vs-back leveling. Defaults to `22`. */
  rearUpPitchThresholdDeg?: number;
  /** Counter-pitch `tail_1` gently upward if tail vertices dip below `restGroundY` after planting. Defaults to `true`. */
  avoidTailFloorClipping?: boolean;
  /** Optional prompt or action label used to preserve intentional rear-ups/waves. */
  actionPrompt?: string;
}

export interface GroundContactResult {
  clip: THREE.AnimationClip;
  mode: GroundContactMode;
  restGroundY: number;
  minHeightBefore: number;
  minHeightAfter: number;
  maxPenetrationBefore: number;
  maxPenetrationAfter: number;
  maxShiftApplied: number;
  framesAdjusted: number;
}

export interface GroundContactAudit {
  restGroundY: number;
  minHeight: number;
  maxHeight: number;
  maxPenetration: number;
  maxHoverClearance: number;
  stanceMaxClearance: number;
  frontFootMaxClearance: number | null;
  backFootMaxClearance: number | null;
  worstTime: number;
  samplesEvaluated: number;
}

/** Immutable local & canonical bind-space transform derived from `skeleton.boneInverses`. */
export interface BindBoneTransform {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  worldPosition: THREE.Vector3;
}

export interface AnimationClipBundle {
  clips: THREE.AnimationClip[];
  clipMap: Record<string, THREE.AnimationClip>;
  defaultClipName: string;
  info: Record<string, unknown>;
}

export interface XRaySkeletonOverlay {
  group: THREE.Group;
  /** Synchronizes X-ray joint spheres and bone cylinders to the current skeleton pose. */
  update(): void;
  /** Releases shared geometry and material resources. */
  dispose(): void;
}

export type AutoRigStage =
  | 'capturing'
  | 'discovering'
  | 'regressing'
  | 'triangulating'
  | 'skinning'
  | 'animating'
  | 'complete';

export interface AutoRigProgress {
  stage: AutoRigStage;
  progress: number;
  message: string;
}

/** Custom multimodal JSON generator function for dependency injection and testing. */
export type VisionJsonGenerator = (request: {
  prompt: string;
  images: Array<{mimeType: string; data: string; label?: string}>;
  model: string;
  thinkingLevel?: GeminiThinkingLevel;
  signal?: AbortSignal;
}) => Promise<string>;

export type TopologySelection =
  | 'auto'
  | 'humanoid'
  | 'dragon'
  | 'quadruped'
  | SkeletonTopology
  | RawSkeletonTopology;

export interface AutoRigOptions {
  /** Gemini vision model for topology discovery & 2D keypoint regression. Defaults to `'gemini-4-neon'`. */
  visionModel?: string;
  /** Skeleton topology preset, custom topology, or `'auto'` (discovers topology via Gemini). Defaults to `'auto'`. */
  topology?: TopologySelection;
  /** Optional explicit Gemini API key (when omitted, routes through `xb.AI`). */
  apiKey?: string;
  /** Optional REST endpoint override for Gemini `generateContent` (supports keyless proxies when `apiKey` is omitted). */
  apiEndpoint?: string;
  /** Discrete reasoning effort for Gemini vision calls. Defaults to `'low'`. */
  thinkingLevel?: GeminiThinkingLevel;
  /** Per-request timeout in milliseconds for Gemini vision calls. Defaults to `90000`. */
  timeoutMs?: number;
  /** Max parallel view regression requests. Defaults to `6`. */
  concurrency?: number;
  /** Optional WebGLRenderer for offscreen calibrated perspective multi-view capture. */
  renderer?: THREE.WebGLRenderer | null;
  /** Optional generated 3D result whose turnaround strip is reused when no WebGLRenderer is passed. */
  generatedResult?: Pick<
    Generated3DObjectResult,
    'albedoDataUrl' | 'sheetDataUrl'
  > | null;
  /** Optional pre-calibrated views (skips capture/slicing). */
  views?: CameraViewInput[];
  /** Optional pre-computed 2D keypoints per view (skips Gemini API calls for instant replay/testing). */
  predictionsByView?: PredictionsByView;
  /** Offscreen capture tuning when using `renderer`. */
  captureOptions?: CalibratedCaptureOptions;
  /** Skinning parameters passed to {@link autoSkinMesh}. */
  skinOptions?: AutoSkinOptions;
  /** Optional natural-language motion prompt synthesized immediately after rigging. */
  initialMotionPrompt?: string | null;
  /** Optional motion synthesis options applied when `initialMotionPrompt` is provided. */
  initialMotionOptions?: GenerateMotionOptions;
  /** Whether to create an attached {@link XRaySkeletonOverlay}. Defaults to `true`. */
  createXRayOverlay?: boolean;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
  /** Optional progress callback across pipeline stages. */
  onProgress?: (progress: AutoRigProgress) => void;
}

export interface AutoRigDeps {
  /** Custom multimodal JSON generator (bypasses network calls in unit tests). */
  generateJson?: VisionJsonGenerator;
  /** Custom motion synthesis model caller (bypasses network calls in unit tests). */
  callMotionModel?: MotionModelCaller;
  /** Custom motion idea caller (bypasses network calls in unit tests). */
  callIdeaModel?: MotionIdeaCaller;
  /** Custom data-URL image decoder (defaults to browser 2D canvas `decodeImageDataUrl`). */
  decodeImage?: (dataUrl: string, signal?: AbortSignal) => Promise<RgbaBuffer>;
  /** Custom `fetch` implementation. */
  fetchImpl?: typeof fetch;
}

export interface AutoRigResult {
  skeletonData: RigSkeletonData;
  rig: RiggedMeshResult;
  animations: AnimationClipBundle;
  mixer: THREE.AnimationMixer;
  xrayOverlay: XRaySkeletonOverlay | null;
  /** Up to 2 representative reference views cached from rigging for prompt-driven motion synthesis. */
  referenceImages: NormalizedReferenceImage[];
  /** Plays a named clip (defaults to `animations.defaultClipName`) with optional crossfade. */
  playClip(
    clipName?: string,
    fadeSeconds?: number
  ): THREE.AnimationAction | null;
  /**
   * Synthesizes a new looping `THREE.AnimationClip` from a natural-language
   * motion prompt, registers it on this session, and smoothly cross-fades into
   * it without interrupting playback while pending.
   */
  generateMotion(
    actionPrompt: string,
    options?: GenerateMotionOptions
  ): Promise<MotionGenerationResult>;
  /**
   * Suggests a fresh creature-specific motion prompt via `gemini-helium`
   * (`'minimal'` thinking), gracefully falling back to a topology preset if
   * offline or on transient API errors.
   */
  suggestMotionIdea(
    options?: Omit<MotionIdeaOptions, 'ai'>
  ): Promise<MotionIdeaResult>;
  /** Stops active clips and resets bones to bind pose. */
  resetToBindPose(): void;
  /** Advances the `AnimationMixer` and synchronizes `xrayOverlay` if active. */
  update(deltaSeconds: number): void;
  /** Releases all rigged meshes, materials, mixer bindings, and X-ray overlay resources. */
  dispose(): void;
}

// ============================================================================
// Prompt-Driven Skeletal Motion Synthesis Types
// ============================================================================

/** Concrete JSON animation representation compiled by {@link MotionCompiler}. */
export type MotionRepresentation = 'keyframes' | 'harmonic';

/** Representation selector accepting `'auto'` prompt-aware routing. */
export type MotionRepresentationChoice = 'auto' | MotionRepresentation;

/** Ground-contact constraint selector accepting `'auto'` prompt-aware routing. */
export type MotionGroundContactChoice = 'auto' | GroundContactMode;

/** Flexible reference view input accepted by {@link generateMotion}. */
export type MotionReferenceImageInput =
  | string
  | {
      label?: string;
      name?: string;
      base64?: string | null;
      imageBase64?: string | null;
      mimeType?: string;
      imageMimeType?: string;
      dataUrl?: string;
    };

/** Normalized inline reference image payload. */
export interface NormalizedReferenceImage {
  label: string;
  mimeType: string;
  base64: string;
}

/** Normalized per-bone geometry & semantic metadata extracted from a rig. */
export interface RigBoneDescriptor {
  name: string;
  parent: string | null;
  chain: string;
  chainIndex: number;
  chainLength: number;
  head: THREE.Vector3;
  tail: THREE.Vector3;
  restQuat: THREE.Quaternion;
  /** Bind-pose orientation in canonical character space (`root -> ... -> bone`). */
  restWorldQuat: THREE.Quaternion;
  restPosNorm: Vec3;
  restDir: Vec3;
  lengthNorm: number;
}

/** High-level morphological summary included in motion synthesis prompts. */
export interface RigPostureSummary {
  topologyMode: string;
  isQuadruped: boolean;
  hasWings: boolean;
  hasTail: boolean;
  numBones: number;
  wingRestElevDeg: {l: number | null; r: number | null} | null;
}

/** Unified, self-contained rig descriptor extracted from a live rig or skeleton data. */
export interface RigDescriptor {
  rootBoneName: string;
  rootRestPos: THREE.Vector3;
  frame: Pick<CharacterFrame, 'up' | 'left' | 'right' | 'forward'>;
  charExtent: number;
  charHeight: number;
  bones: RigBoneDescriptor[];
  boneMap: Map<string, RigBoneDescriptor>;
  normalizedNameLookup: Map<string, string>;
  chains: Record<string, string[]>;
  postureSummary: RigPostureSummary;
}

/** Per-axis physiological rotation bounds in degrees (`[minDeg, maxDeg]`). */
export interface MotionAxisLimits {
  pitch: [number, number];
  yaw: [number, number];
  roll: [number, number];
}

export interface MotionClampedSample {
  label: string;
  raw: number;
  clamped: number;
}

/** Sanitization & guardrail telemetry captured while compiling a motion plan. */
export interface MotionSanitizeStats {
  unknownBonesDropped: string[];
  unknownChainsDropped?: string[];
  clampCount: number;
  cumulativeChainClamps: number;
  maxPreClampAngleDeg: number;
  clampedSamples: MotionClampedSample[];
  rawKeyframeCount?: number;
  sanitizedKeyframeCount?: number;
  rawLoopQuatErrorDeg: number;
  rawLoopPosErrorFrac: number;
}

export interface MotionKeyframePose {
  phase: number;
  label: string;
  root_offset: Vec3;
  bones: Record<string, Vec3>;
}

export interface SanitizedKeyframePlan {
  representation: 'keyframes';
  clip_name: string;
  duration_sec: number;
  description: string;
  keyframes: MotionKeyframePose[];
}

export interface MotionHarmonicChannel {
  base: number;
  amp: number;
  freq: number;
  phase: number;
  amp2: number;
  phase2: number;
  lag_per_bone: number;
  amp_growth: number;
}

export interface MotionAxisChannels {
  pitch: MotionHarmonicChannel | null;
  yaw: MotionHarmonicChannel | null;
  roll: MotionHarmonicChannel | null;
}

export interface SanitizedHarmonicPlan {
  representation: 'harmonic';
  clip_name: string;
  duration_sec: number;
  description: string;
  root: {
    left: MotionHarmonicChannel | null;
    up: MotionHarmonicChannel | null;
    forward: MotionHarmonicChannel | null;
  };
  chains: Record<string, MotionAxisChannels>;
  bones: Record<string, MotionAxisChannels>;
}

export type SanitizedMotionPlan = SanitizedKeyframePlan | SanitizedHarmonicPlan;

/** Online track loop-continuity & LBS mesh edge-stretch deformation audit. */
export interface ClipDeformationAudit {
  clipName: string;
  durationSec: number;
  trackCount: number;
  finalLoopQuatErrorDeg: number;
  finalLoopPosError: number;
  quatHemisphereFlips: number;
  maxBoneAngleDeg: number;
  meshAudited: boolean;
  maxEdgeStretch: number | null;
  p99EdgeStretch: number | null;
  minEdgeRatio: number | null;
  maxEdgesGt2x: number | null;
  maxEdgesGt2_5x: number | null;
  worstFrame: number | null;
  worstEdgeBones: {
    u: Array<[string, number]>;
    v: Array<[string, number]>;
  } | null;
  auditMs: number;
}

/** Custom model caller callback for dependency injection and offline testing. */
export type MotionModelCaller = (request: {
  prompt: string;
  images: NormalizedReferenceImage[];
  model: string;
  thinkingLevel: GeminiThinkingLevel;
  temperature: number;
  signal?: AbortSignal;
}) => Promise<string | {text: string; usageMetadata?: GeminiUsageMetadata}>;

export interface MotionCompileOptions {
  /** Override representation inference (`'keyframes'` vs `'harmonic'`). */
  representation?: MotionRepresentation;
  /** Output clip sample rate in frames per second (clamped to `1..120`). Defaults to `30`. */
  fps?: number;
  /** Optional override for the compiled `THREE.AnimationClip.name`. */
  clipName?: string | null;
  /** Enforce per-bone physiological clamps and cumulative chain bend budgets. Defaults to `true`. */
  enableClamp?: boolean;
  /** Automatically scale back amplitudes if LBS edge stretch exceeds `maxAllowedStretch`. Defaults to `false`. */
  autoDampOnStretch?: boolean;
  /** Run synchronous LBS deformation audit even when `autoDampOnStretch` is `false`. Defaults to `false`. */
  auditDeformation?: boolean;
  /** Maximum permitted LBS edge stretch ratio when `autoDampOnStretch` is enabled. Defaults to `2.4`. */
  maxAllowedStretch?: number;
  /** Number of evenly spaced frames evaluated during {@link auditClipDeformation}. Defaults to `12`. */
  sampleCount?: number;
  /** Ground-plane contact mode (`'auto'`, `'plant'`, `'clamp'`, or `'none'`). Defaults to `'auto'`. */
  groundContact?: MotionGroundContactChoice;
  /** Optional action prompt context used when `groundContact` is `'auto'`. */
  actionPrompt?: string;
}

export interface CompiledMotionAnimation {
  clip: THREE.AnimationClip;
  representation: MotionRepresentation;
  descriptor: RigDescriptor;
  sanitizedPlan: SanitizedMotionPlan;
  sanitizeStats: MotionSanitizeStats;
  dampingApplied: number;
  groundContact: GroundContactResult | null;
  audit?: ClipDeformationAudit;
}

export interface MotionGenerationMetrics {
  model: string;
  thinkingLevel: GeminiThinkingLevel;
  numRefImages: number;
  latencyMs: number;
  retriesUsed: number;
  parseSuccess: boolean;
  promptTokens: number | null;
  outputTokens: number | null;
  thoughtTokens: number | null;
  totalTokens: number | null;
  rawTextChars: number;
  unknownBonesDropped?: string[];
  clampCount?: number;
  cumulativeChainClamps?: number;
  maxPreClampAngleDeg?: number;
  clampedSamples?: MotionClampedSample[];
  rawLoopQuatErrorDeg?: number;
  rawLoopPosErrorFrac?: number;
  dampingApplied?: number;
  groundContactMode?: GroundContactMode;
  groundPenetrationBeforeMm?: number;
  groundPenetrationAfterMm?: number;
  audit?: ClipDeformationAudit;
}

export interface MotionGenerationOptions
  extends Omit<MotionCompileOptions, 'representation' | 'actionPrompt'> {
  /** XR Blocks AI instance used to route requests via `@google/genai` (`store: false`). */
  ai?: AI | null;
  /** Explicit Gemini API key (passed strictly via `x-goog-api-key` to trusted Google origins; never logged). */
  apiKey?: string | null;
  /** Representation selector (`'auto'`, `'keyframes'`, or `'harmonic'`). Defaults to `'auto'`. */
  representation?: MotionRepresentationChoice;
  /** Gemini model name. Defaults to `'gemini-4-neon'`. */
  model?: string;
  /** Discrete reasoning effort level. Defaults to `'low'`. */
  thinkingLevel?: GeminiThinkingLevel;
  /** Sampling temperature. Defaults to `0.25`. */
  temperature?: number;
  /** Optional 1–2 character reference views for silhouette/wing awareness. */
  referenceImages?: readonly MotionReferenceImageInput[];
  /** Gemini REST endpoint base URL override (supports keyless proxies when `apiKey` is omitted). */
  apiEndpoint?: string;
  /** Custom `fetch` implementation for testing or proxying. */
  fetchImpl?: typeof fetch;
  /** Custom model caller callback for dependency injection / zero-network tests. */
  callModel?: MotionModelCaller;
  /** Per-attempt timeout in milliseconds. Defaults to `90000`. */
  timeoutMs?: number;
  /** Max retries on transient HTTP 429/5xx or network failures. Defaults to `3`. */
  maxRetries?: number;
  /** Base exponential backoff delay in milliseconds. Defaults to `4000`. */
  retryBaseDelayMs?: number;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

export type MotionGenerationResult =
  | {
      ok: true;
      clip: THREE.AnimationClip;
      representation: MotionRepresentation;
      actionPrompt: string;
      rawPlan: Record<string, unknown>;
      sanitizedPlan: SanitizedMotionPlan;
      dampingApplied: number;
      metrics: MotionGenerationMetrics;
    }
  | {
      ok: false;
      error: string;
      rawTextPreview?: string;
      rawPlan?: Record<string, unknown>;
      representation: MotionRepresentation;
      actionPrompt: string;
      metrics: MotionGenerationMetrics;
    };

export interface GenerateMotionOptions
  extends Omit<MotionGenerationOptions, 'ai'> {
  /** Automatically pass up to 2 cached rig reference views when `referenceImages` is omitted. Defaults to `true`. */
  includeReferenceImages?: boolean;
  /** Cross-fade duration (seconds) when smoothly transitioning into the generated clip. Defaults to `0.35`. */
  fadeSeconds?: number;
  /** Automatically register and play the generated clip on the rig session. Defaults to `true`. */
  autoPlay?: boolean;
}

/** Custom model caller callback for dependency injection / testing of {@link suggestMotionIdea}. */
export type MotionIdeaCaller = (request: {
  prompt: string;
  model: string;
  thinkingLevel: GeminiThinkingLevel;
  temperature: number;
  maxOutputTokens: number;
  signal?: AbortSignal;
}) => Promise<string | {text: string}>;

export interface MotionIdeaOptions {
  /** XR Blocks AI instance used to route requests via `@google/genai` (`store: false`). */
  ai?: AI | null;
  /** Explicit Gemini API key (sent strictly via `x-goog-api-key` to trusted Google origins; never logged). */
  apiKey?: string | null;
  /** Optional description of the generated 3D object (e.g. `"Create an alligator"`). */
  objectPrompt?: string | null;
  /** Previously suggested motion ideas to avoid repeating on consecutive clicks. */
  previousIdeas?: readonly string[];
  /** Gemini model name. Defaults to `'gemini-helium'`. */
  model?: string;
  /** Thinking level for Gemini Helium. Defaults to `'minimal'`. */
  thinkingLevel?: GeminiThinkingLevel;
  /** Sampling temperature. Defaults to `0.9`. */
  temperature?: number;
  /** Maximum output tokens. Defaults to `64`. */
  maxOutputTokens?: number;
  /** Gemini REST endpoint base URL override (supports keyless proxies when `apiKey` is omitted). */
  apiEndpoint?: string;
  /** Custom `fetch` implementation for testing or proxying. */
  fetchImpl?: typeof fetch;
  /** Custom model caller callback for dependency injection / zero-network tests. */
  callModel?: MotionIdeaCaller;
  /** Request timeout in milliseconds. Defaults to `15000`. */
  timeoutMs?: number;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

export interface MotionIdeaResult {
  ok: boolean;
  prompt: string;
  model: string;
  latencyMs: number;
  fallback: boolean;
  error?: string;
}
