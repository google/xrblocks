import type * as THREE from 'three';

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
  thinkingBudget: number;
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
  /** Optional explicit Gemini API key (resolved automatically from `ai` when omitted). */
  apiKey?: string;
  /** Optional REST endpoint override for Gemini `generateContent`. */
  apiEndpoint?: string;
  /** Bounded reasoning token budget for Gemini vision calls. Defaults to `1024`. */
  thinkingBudget?: number;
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
  /** Plays a named clip (defaults to `animations.defaultClipName`) with optional crossfade. */
  playClip(
    clipName?: string,
    fadeSeconds?: number
  ): THREE.AnimationAction | null;
  /** Stops active clips and resets bones to bind pose. */
  resetToBindPose(): void;
  /** Advances the `AnimationMixer` and synchronizes `xrayOverlay` if active. */
  update(deltaSeconds: number): void;
  /** Releases all rigged meshes, materials, mixer bindings, and X-ray overlay resources. */
  dispose(): void;
}
