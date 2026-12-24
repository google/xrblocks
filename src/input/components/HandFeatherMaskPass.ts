import * as THREE from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';

import type {WebGLOrWebGPURenderer} from '../../core/RendererTypes';
import type {DeepReadonly} from '../../utils/Types';
import type {HandMeshVisualizationOptions} from '../HandsOptions';

/**
 * `object.userData` flag excluding an object (and its subtree) from the
 * low-resolution virtual-content mask rendered for feathered hands.
 */
export const HAND_FEATHER_MASK_EXCLUDE_KEY =
  'xrblocksExcludeFromHandFeatherMask';

/** Minimum raw/blur render target dimension in pixels. */
const MIN_MASK_DIM = 16;
/** Maximum raw mask dimension to cap off-screen cost on high-DPI headsets. */
const MAX_RAW_MASK_DIM = 256;
/** Minimum non-zero opacity for a material to count as visible virtual content. */
const MIN_VISIBLE_OPACITY = 0.001;
/** Fallback finite far plane distance when eye cameras use an infinite far plane. */
const FALLBACK_INFINITE_FAR = 1000;

/** Number of symmetric dilation steps per side (`2 * N + 1` taps total). */
export const FEATHER_DILATE_RADIUS_TAPS = 5;

/** Symmetric 13-tap Gaussian offsets (`-6..+6`, spanning `±3σ` with `σ = 2` taps). */
export const FEATHER_BLUR_OFFSETS: readonly number[] = [
  -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6,
];

/** Normalized 13-tap Gaussian weights (`σ = 2.0` taps, sum = `1.0`). */
export const FEATHER_BLUR_WEIGHTS: readonly number[] = (() => {
  const sigma = 2.0;
  const raw = FEATHER_BLUR_OFFSETS.map((k) =>
    Math.exp((-0.5 * (k * k)) / (sigma * sigma))
  );
  const sum = raw.reduce((acc, w) => acc + w, 0);
  return raw.map((w) => w / sum);
})();

/**
 * Live feathered hand mask state shared between the single off-screen mask
 * pass and stylized hand materials.
 *
 * In stereo WebXR, a single hypothetical center-eye camera renders the mask
 * once per frame, and both eyes sample the same texture by projecting each
 * hand vertex through `clipFromWorld` so the hand visual is identical in both
 * eyes without binocular rivalry.
 */
export interface HandFeatherMaskState {
  /** Whether the mask texture contains a fresh render for the current frame. */
  active: boolean;
  /** Blurred feathered occupancy mask texture rendered from the mono or center eye. */
  readonly texture: THREE.Texture;
  /** Clip-from-world matrix (`projectionMatrix * matrixWorldInverse`) of the mask camera. */
  readonly clipFromWorld: THREE.Matrix4;
}

/** Backend interface implemented by WebGL and WebGPU feather mask passes. */
export interface HandFeatherMaskPassBackend {
  readonly state: HandFeatherMaskState;
  render(
    renderer: WebGLOrWebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    hasVisibleHands: boolean
  ): void;
  dispose(): void;
}

export interface FeatherMaskDimensions {
  rawWidth: number;
  rawHeight: number;
  blurWidth: number;
  blurHeight: number;
}

export interface FeatherPassSteps {
  hasFeather: boolean;
  dilateStepX: number;
  dilateStepY: number;
  blurStepX: number;
  blurStepY: number;
}

/** Marks an object and its subtree to be skipped during feathered mask rendering. */
export function excludeFromHandFeatherMask(object: THREE.Object3D): void {
  object.userData[HAND_FEATHER_MASK_EXCLUDE_KEY] = true;
}

/**
 * Computes low-resolution raw mask and half-scale blur buffer dimensions for
 * one view while preserving aspect ratio and capping maximum size.
 */
export function computeFeatherMaskDimensions(
  viewWidth: number,
  viewHeight: number,
  maskScale: number
): FeatherMaskDimensions {
  const safeW = Math.max(1, Number.isFinite(viewWidth) ? viewWidth : 1);
  const safeH = Math.max(1, Number.isFinite(viewHeight) ? viewHeight : 1);
  const safeScale =
    Number.isFinite(maskScale) && maskScale > 0 ? Math.min(1, maskScale) : 0.25;

  let rawWidth = Math.round(safeW * safeScale);
  let rawHeight = Math.round(safeH * safeScale);
  const maxDim = Math.max(rawWidth, rawHeight);
  if (maxDim > MAX_RAW_MASK_DIM) {
    const clampScale = MAX_RAW_MASK_DIM / maxDim;
    rawWidth = Math.round(rawWidth * clampScale);
    rawHeight = Math.round(rawHeight * clampScale);
  }
  rawWidth = Math.max(MIN_MASK_DIM, rawWidth);
  rawHeight = Math.max(MIN_MASK_DIM, rawHeight);

  const blurWidth = Math.max(MIN_MASK_DIM, Math.round(rawWidth * 0.5));
  const blurHeight = Math.max(MIN_MASK_DIM, Math.round(rawHeight * 0.5));

  return {rawWidth, rawHeight, blurWidth, blurHeight};
}

/**
 * Computes aspect-ratio-corrected UV step sizes for separable dilation
 * (half of `featherRadius`) and separable 13-tap Gaussian blur (`±3σ` covering
 * the remaining half of `featherRadius`).
 */
export function computeFeatherPassSteps(
  viewWidth: number,
  viewHeight: number,
  featherRadius: number
): FeatherPassSteps {
  if (!Number.isFinite(featherRadius) || featherRadius <= 0) {
    return {
      hasFeather: false,
      dilateStepX: 0,
      dilateStepY: 0,
      blurStepX: 0,
      blurStepY: 0,
    };
  }
  const safeW = Math.max(1, Number.isFinite(viewWidth) ? viewWidth : 1);
  const safeH = Math.max(1, Number.isFinite(viewHeight) ? viewHeight : 1);
  const clampedRadius = Math.min(0.5, featherRadius);
  const aspectInv = safeH / safeW;

  // Dilate outward by 0.5 * featherRadius across FEATHER_DILATE_RADIUS_TAPS taps,
  // then blur with ±3σ = ±0.5 * featherRadius across ±6 Gaussian taps so pixels
  // inside virtual geometry (including corners and thin shapes) stay at 1.0
  // while exterior pixels ramp smoothly from 1.0 down to 0.0 over featherRadius.
  const halfRadiusY = clampedRadius * 0.5;
  const dilateStepY = halfRadiusY / FEATHER_DILATE_RADIUS_TAPS;
  const blurStepY = halfRadiusY / 6.0;

  return {
    hasFeather: true,
    dilateStepX: dilateStepY * aspectInv,
    dilateStepY,
    blurStepX: blurStepY * aspectInv,
    blurStepY,
  };
}

const scratchPosL = new THREE.Vector3();
const scratchPosR = new THREE.Vector3();
const scratchQuatL = new THREE.Quaternion();
const scratchQuatR = new THREE.Quaternion();
const scratchScaleL = new THREE.Vector3();
const scratchScaleR = new THREE.Vector3();
const scratchCenterPos = new THREE.Vector3();
const scratchCenterQuat = new THREE.Quaternion();
const scratchCenterQuatInv = new THREE.Quaternion();
const scratchCenterScale = new THREE.Vector3();
const scratchRelQuat = new THREE.Quaternion();
const scratchEyeOffset = new THREE.Vector3();
const scratchApexOffset = new THREE.Vector3();
const scratchInvProj = new THREE.Matrix4();
const scratchCorner = new THREE.Vector3();

const NDC_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

/**
 * Computes a hypothetical center-eye `PerspectiveCamera` whose pose is centered
 * between `leftCamera` and `rightCamera` (supporting parallel, asymmetric-FOV,
 * and canted stereo displays) and whose frustum encloses both eye frustums.
 *
 * Rendering one occupancy mask from this center eye and sampling it via the
 * center eye's `clipFromWorld` matrix ensures left and right eyes see the
 * exact same hand feathering without binocular rivalry.
 */
export function updateCenterEyeCamera(
  centerCamera: THREE.PerspectiveCamera,
  leftCamera: THREE.PerspectiveCamera,
  rightCamera: THREE.PerspectiveCamera
): void {
  leftCamera.matrixWorld.decompose(scratchPosL, scratchQuatL, scratchScaleL);
  rightCamera.matrixWorld.decompose(scratchPosR, scratchQuatR, scratchScaleR);

  scratchCenterPos.addVectors(scratchPosL, scratchPosR).multiplyScalar(0.5);
  scratchCenterQuat.copy(scratchQuatL).slerp(scratchQuatR, 0.5).normalize();
  scratchCenterScale
    .addVectors(scratchScaleL, scratchScaleR)
    .multiplyScalar(0.5);
  const scaleX = Math.max(1e-5, Math.abs(scratchCenterScale.x));
  const scaleZ = Math.max(1e-5, Math.abs(scratchCenterScale.z));

  scratchCenterQuatInv.copy(scratchCenterQuat).invert();

  let leftTan = Infinity;
  let rightTan = -Infinity;
  let bottomTan = Infinity;
  let topTan = -Infinity;

  const eyePairs: ReadonlyArray<
    readonly [THREE.PerspectiveCamera, THREE.Quaternion]
  > = [
    [leftCamera, scratchQuatL],
    [rightCamera, scratchQuatR],
  ];

  let validProjection = true;
  for (const [eyeCam, eyeQuat] of eyePairs) {
    if (Math.abs(eyeCam.projectionMatrix.determinant()) < 1e-12) {
      validProjection = false;
      break;
    }
    scratchInvProj.copy(eyeCam.projectionMatrix).invert();
    scratchRelQuat.multiplyQuaternions(scratchCenterQuatInv, eyeQuat);

    for (const [ndcX, ndcY] of NDC_CORNERS) {
      // NDC z = 0.5 maps to a finite point strictly in front of the camera for
      // WebGL [-1, 1], WebGPU [0, 1], reversed-Z, and infinite-far projections.
      scratchCorner.set(ndcX, ndcY, 0.5).applyMatrix4(scratchInvProj);
      scratchCorner.applyQuaternion(scratchRelQuat);
      if (scratchCorner.z >= -1e-6) {
        validProjection = false;
        break;
      }
      const invNegZ = -1 / scratchCorner.z;
      const tanX = scratchCorner.x * invNegZ;
      const tanY = scratchCorner.y * invNegZ;
      if (tanX < leftTan) leftTan = tanX;
      if (tanX > rightTan) rightTan = tanX;
      if (tanY < bottomTan) bottomTan = tanY;
      if (tanY > topTan) topTan = tanY;
    }
    if (!validProjection) break;
  }

  centerCamera.matrixAutoUpdate = false;
  centerCamera.matrixWorldAutoUpdate = false;
  centerCamera.layers.mask = leftCamera.layers.mask | rightCamera.layers.mask;
  centerCamera.coordinateSystem = leftCamera.coordinateSystem;

  if (
    !validProjection ||
    !Number.isFinite(leftTan) ||
    !Number.isFinite(rightTan) ||
    !Number.isFinite(bottomTan) ||
    !Number.isFinite(topTan) ||
    rightTan <= leftTan + 1e-5 ||
    topTan <= bottomTan + 1e-5
  ) {
    // Fallback to midpoint pose with left-eye projection if eye matrices are degenerate.
    centerCamera.position.copy(scratchCenterPos);
    centerCamera.quaternion.copy(scratchCenterQuat);
    centerCamera.scale.copy(scratchCenterScale);
    centerCamera.matrixWorld.compose(
      scratchCenterPos,
      scratchCenterQuat,
      scratchCenterScale
    );
    centerCamera.matrix.copy(centerCamera.matrixWorld);
    centerCamera.matrixWorldInverse.copy(centerCamera.matrixWorld).invert();
    centerCamera.projectionMatrix.copy(leftCamera.projectionMatrix);
    centerCamera.projectionMatrixInverse
      .copy(centerCamera.projectionMatrix)
      .invert();
    centerCamera.near = leftCamera.near;
    centerCamera.far = leftCamera.far;
    return;
  }

  // Compute the inter-eye horizontal separation in the center-eye local frame
  // and place the union frustum apex along +Z behind the eyes so 100% of both
  // eye frustums lie inside the single mask texture.
  scratchEyeOffset
    .subVectors(scratchPosR, scratchPosL)
    .applyQuaternion(scratchCenterQuatInv);
  const ipdLocal = Math.abs(scratchEyeOffset.x) / scaleX;
  const halfIpd = ipdLocal * 0.5;
  const tanSpanX = rightTan - leftTan;
  const zOffset = ipdLocal > 1e-6 ? ipdLocal / tanSpanX : 0;
  const xOffset = ipdLocal > 1e-6 ? -halfIpd - zOffset * leftTan : 0;

  scratchApexOffset
    .set(xOffset * scaleX, 0, zOffset * scaleZ)
    .applyQuaternion(scratchCenterQuat);
  scratchCenterPos.add(scratchApexOffset);

  centerCamera.position.copy(scratchCenterPos);
  centerCamera.quaternion.copy(scratchCenterQuat);
  centerCamera.scale.copy(scratchCenterScale);
  centerCamera.matrixWorld.compose(
    scratchCenterPos,
    scratchCenterQuat,
    scratchCenterScale
  );
  centerCamera.matrix.copy(centerCamera.matrixWorld);
  centerCamera.matrixWorldInverse.copy(centerCamera.matrixWorld).invert();

  const rawNear = Math.min(leftCamera.near, rightCamera.near);
  const near = Number.isFinite(rawNear) && rawNear > 1e-4 ? rawNear : 0.01;
  const rawFar = Math.max(leftCamera.far, rightCamera.far);
  const far =
    Number.isFinite(rawFar) && rawFar > near ? rawFar : FALLBACK_INFINITE_FAR;
  const centerNear = near + zOffset;
  const centerFar = far + zOffset;

  centerCamera.near = centerNear;
  centerCamera.far = centerFar;
  centerCamera.projectionMatrix.makePerspective(
    leftTan * centerNear,
    rightTan * centerNear,
    topTan * centerNear,
    bottomTan * centerNear,
    centerNear,
    centerFar,
    leftCamera.coordinateSystem,
    leftCamera.reversedDepth
  );
  centerCamera.projectionMatrixInverse
    .copy(centerCamera.projectionMatrix)
    .invert();
}

function isMaterialInvisibleForMask(material: THREE.Material): boolean {
  if (!material.visible) return true;
  if (material.colorWrite === false) return true;
  if (material.transparent && material.opacity <= MIN_VISIBLE_OPACITY) {
    return true;
  }
  const uniforms = (
    material as THREE.Material & {
      uniforms?: Record<string, {value?: unknown}>;
    }
  ).uniforms;
  const uOpacity = uniforms?.u_opacity?.value;
  if (typeof uOpacity === 'number' && uOpacity <= MIN_VISIBLE_OPACITY) {
    return true;
  }
  return false;
}

function isExcludedMaskObject(object: THREE.Object3D): boolean {
  if (object.userData?.[HAND_FEATHER_MASK_EXCLUDE_KEY] === true) {
    return true;
  }
  if (object.userData?.xrblocksAdditiveDisplaySimulation === true) {
    return true;
  }
  const ctor = object.constructor as {isDepthMesh?: boolean} | undefined;
  if (ctor?.isDepthMesh === true) {
    return true;
  }
  return false;
}

export interface HiddenSceneState {
  objects: THREE.Object3D[];
  materials: THREE.Material[];
}

/**
 * Temporarily hides hand visuals, system overlays, and invisible/colorWrite-off
 * materials before rendering the `scene.overrideMaterial` virtual-content mask.
 */
export function prepareSceneForFeatherMask(
  scene: THREE.Scene,
  out: HiddenSceneState
): void {
  out.objects.length = 0;
  out.materials.length = 0;
  const hiddenMaterialSet = new Set<THREE.Material>();

  const visit = (object: THREE.Object3D) => {
    if (!object.visible) return;
    if (isExcludedMaskObject(object)) {
      object.visible = false;
      out.objects.push(object);
      return;
    }

    const material = (
      object as THREE.Object3D & {
        material?: THREE.Material | THREE.Material[];
      }
    ).material;
    if (material) {
      if (Array.isArray(material)) {
        for (const item of material) {
          if (
            item &&
            item.visible &&
            !hiddenMaterialSet.has(item) &&
            isMaterialInvisibleForMask(item)
          ) {
            item.visible = false;
            hiddenMaterialSet.add(item);
            out.materials.push(item);
          }
        }
      } else if (
        material.visible &&
        !hiddenMaterialSet.has(material) &&
        isMaterialInvisibleForMask(material)
      ) {
        material.visible = false;
        hiddenMaterialSet.add(material);
        out.materials.push(material);
      }
    }

    const children = object.children;
    for (let i = 0; i < children.length; i++) {
      visit(children[i]);
    }
  };

  visit(scene);
}

/** Restores object and material visibility mutated by `prepareSceneForFeatherMask`. */
export function restoreSceneAfterFeatherMask(state: HiddenSceneState): void {
  for (let i = 0; i < state.objects.length; i++) {
    state.objects[i].visible = true;
  }
  for (let i = 0; i < state.materials.length; i++) {
    state.materials[i].visible = true;
  }
  state.objects.length = 0;
  state.materials.length = 0;
}

export interface ActiveMaskViewInfo {
  camera: THREE.Camera;
  viewWidth: number;
  viewHeight: number;
  preserveCameraMatrixWorld: boolean;
}

const scratchBufferSize = new THREE.Vector2();

/**
 * Resolves the single mask camera (hypothetical center eye in stereo WebXR,
 * single eye in mono WebXR, or the active camera on desktop) and view
 * dimensions for one occupancy pass per frame.
 */
export function getActiveFeatherMaskViewInfo(
  renderer: WebGLOrWebGPURenderer,
  fallbackCamera: THREE.Camera,
  centerEyeCamera: THREE.PerspectiveCamera
): ActiveMaskViewInfo {
  const currentTarget = renderer.getRenderTarget();
  if (currentTarget) {
    scratchBufferSize.set(currentTarget.width, currentTarget.height);
  } else {
    renderer.getDrawingBufferSize(scratchBufferSize);
  }

  let viewWidth = Math.max(1, scratchBufferSize.x);
  let viewHeight = Math.max(1, scratchBufferSize.y);

  if (renderer.xr?.isPresenting) {
    const xrCamera = renderer.xr.getCamera?.() as
      | (THREE.ArrayCamera & {cameras?: THREE.PerspectiveCamera[]})
      | undefined;
    const subCameras = xrCamera?.cameras;
    if (subCameras && subCameras.length >= 2) {
      const leftViewport = (
        subCameras[0] as THREE.PerspectiveCamera & {viewport?: THREE.Vector4}
      ).viewport;
      if (leftViewport && leftViewport.z > 0 && leftViewport.w > 0) {
        viewWidth = leftViewport.z;
        viewHeight = leftViewport.w;
      } else if (!currentTarget?.texture?.isArrayTexture) {
        viewWidth = Math.max(1, Math.floor(viewWidth / 2));
      }
      updateCenterEyeCamera(centerEyeCamera, subCameras[0], subCameras[1]);
      return {
        camera: centerEyeCamera,
        viewWidth,
        viewHeight,
        preserveCameraMatrixWorld: true,
      };
    }
    if (subCameras && subCameras.length === 1) {
      return {
        camera: subCameras[0],
        viewWidth,
        viewHeight,
        preserveCameraMatrixWorld: true,
      };
    }
  }

  return {
    camera: fallbackCamera,
    viewWidth,
    viewHeight,
    preserveCameraMatrixWorld: false,
  };
}

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

const COPY_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tInput;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4( texture2D( tInput, vUv ).r, 0.0, 0.0, 1.0 );
}
`;

const DILATE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  float m = texture2D( tInput, vUv ).r;
  for ( int i = 1; i <= ${FEATHER_DILATE_RADIUS_TAPS}; i++ ) {
    vec2 offset = uStep * float( i );
    m = max( m, texture2D( tInput, clamp( vUv + offset, 0.0, 1.0 ) ).r );
    m = max( m, texture2D( tInput, clamp( vUv - offset, 0.0, 1.0 ) ).r );
  }
  gl_FragColor = vec4( m, 0.0, 0.0, 1.0 );
}
`;

const BLUR_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  float sum = 0.0;
${FEATHER_BLUR_OFFSETS.map(
  (offset, idx) =>
    `  sum += texture2D( tInput, clamp( vUv + uStep * ${offset.toFixed(1)}, 0.0, 1.0 ) ).r * ${FEATHER_BLUR_WEIGHTS[idx].toFixed(8)};`
).join('\n')}
  gl_FragColor = vec4( sum, 0.0, 0.0, 1.0 );
}
`;

function createMaskTargetOptions(): THREE.RenderTargetOptions {
  return {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    type: THREE.UnsignedByteType,
  };
}

/**
 * WebGL low-resolution off-screen mask pass for feathered hands. Renders the
 * virtual scene once per frame from a single camera (hypothetical center eye
 * in stereo WebXR) using `scene.overrideMaterial`, then dilates and
 * Gaussian-blurs the mask so both eyes see identical hand feathering around
 * virtual objects and UI.
 */
export class HandFeatherMaskPass implements HandFeatherMaskPassBackend {
  readonly state: HandFeatherMaskState;

  private readonly overrideMaterial: THREE.MeshBasicMaterial;
  private readonly centerEyeCamera = new THREE.PerspectiveCamera();
  private readonly rawTarget: THREE.WebGLRenderTarget;
  private readonly pingTarget: THREE.WebGLRenderTarget;
  private readonly pongTarget: THREE.WebGLRenderTarget;
  private readonly outputTarget: THREE.WebGLRenderTarget;

  private readonly dilateHQuad: FullScreenQuad;
  private readonly dilateVQuad: FullScreenQuad;
  private readonly blurHQuad: FullScreenQuad;
  private readonly blurVQuad: FullScreenQuad;
  private readonly copyQuad: FullScreenQuad;

  private readonly dilateHStep = new THREE.Vector2();
  private readonly dilateVStep = new THREE.Vector2();
  private readonly blurHStep = new THREE.Vector2();
  private readonly blurVStep = new THREE.Vector2();

  private readonly hiddenState: HiddenSceneState = {
    objects: [],
    materials: [],
  };
  private readonly savedClearColor = new THREE.Color();

  private lastRawWidth = 0;
  private lastRawHeight = 0;
  private lastBlurWidth = 0;
  private lastBlurHeight = 0;
  private disposed = false;

  constructor(
    private readonly options: DeepReadonly<HandMeshVisualizationOptions>
  ) {
    this.centerEyeCamera.matrixAutoUpdate = false;
    this.centerEyeCamera.matrixWorldAutoUpdate = false;

    this.overrideMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
      blending: THREE.NoBlending,
    });

    const targetOpts = createMaskTargetOptions();
    this.rawTarget = new THREE.WebGLRenderTarget(1, 1, targetOpts);
    this.pingTarget = new THREE.WebGLRenderTarget(1, 1, targetOpts);
    this.pongTarget = new THREE.WebGLRenderTarget(1, 1, targetOpts);
    this.outputTarget = new THREE.WebGLRenderTarget(1, 1, targetOpts);

    this.dilateHQuad = this.createFullscreenQuad(
      DILATE_FRAGMENT_SHADER,
      this.rawTarget.texture,
      this.dilateHStep
    );
    this.dilateVQuad = this.createFullscreenQuad(
      DILATE_FRAGMENT_SHADER,
      this.pingTarget.texture,
      this.dilateVStep
    );
    this.blurHQuad = this.createFullscreenQuad(
      BLUR_FRAGMENT_SHADER,
      this.pongTarget.texture,
      this.blurHStep
    );
    this.blurVQuad = this.createFullscreenQuad(
      BLUR_FRAGMENT_SHADER,
      this.pingTarget.texture,
      this.blurVStep
    );
    this.copyQuad = this.createFullscreenQuad(
      COPY_FRAGMENT_SHADER,
      this.rawTarget.texture
    );

    this.state = {
      active: false,
      texture: this.outputTarget.texture,
      clipFromWorld: new THREE.Matrix4(),
    };
  }

  private createFullscreenQuad(
    fragmentShader: string,
    inputTexture: THREE.Texture,
    stepVector?: THREE.Vector2
  ): FullScreenQuad {
    const uniforms: Record<string, THREE.IUniform> = {
      tInput: {value: inputTexture},
    };
    if (stepVector) {
      uniforms.uStep = {value: stepVector};
    }
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.NoBlending,
    });
    return new FullScreenQuad(material);
  }

  private ensureTargetSizes(dims: FeatherMaskDimensions): void {
    if (
      this.lastRawWidth !== dims.rawWidth ||
      this.lastRawHeight !== dims.rawHeight
    ) {
      this.lastRawWidth = dims.rawWidth;
      this.lastRawHeight = dims.rawHeight;
      this.rawTarget.setSize(dims.rawWidth, dims.rawHeight);
    }

    if (
      this.lastBlurWidth !== dims.blurWidth ||
      this.lastBlurHeight !== dims.blurHeight
    ) {
      this.lastBlurWidth = dims.blurWidth;
      this.lastBlurHeight = dims.blurHeight;
      this.pingTarget.setSize(dims.blurWidth, dims.blurHeight);
      this.pongTarget.setSize(dims.blurWidth, dims.blurHeight);
      this.outputTarget.setSize(dims.blurWidth, dims.blurHeight);
    }
  }

  render(
    renderer: WebGLOrWebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    hasVisibleHands: boolean
  ): void {
    if (this.disposed || !hasVisibleHands) {
      this.state.active = false;
      return;
    }

    const glRenderer = renderer as THREE.WebGLRenderer;
    const viewInfo = getActiveFeatherMaskViewInfo(
      renderer,
      camera,
      this.centerEyeCamera
    );
    const maskCamera = viewInfo.camera;
    const dims = computeFeatherMaskDimensions(
      viewInfo.viewWidth,
      viewInfo.viewHeight,
      this.options.featherMaskScale
    );
    const steps = computeFeatherPassSteps(
      viewInfo.viewWidth,
      viewInfo.viewHeight,
      this.options.featherRadius
    );
    this.ensureTargetSizes(dims);

    this.dilateHStep.set(steps.dilateStepX, 0);
    this.dilateVStep.set(0, steps.dilateStepY);
    this.blurHStep.set(steps.blurStepX, 0);
    this.blurVStep.set(0, steps.blurStepY);

    const prevTarget = glRenderer.getRenderTarget();
    const prevCubeFace = glRenderer.getActiveCubeFace?.() ?? 0;
    const prevMipLevel = glRenderer.getActiveMipmapLevel?.() ?? 0;
    const prevXREnabled = glRenderer.xr.enabled;
    const prevAutoClear = glRenderer.autoClear;
    const prevAutoClearColor = glRenderer.autoClearColor;
    const prevAutoClearDepth = glRenderer.autoClearDepth;
    const prevAutoClearStencil = glRenderer.autoClearStencil;
    const prevClearAlpha = glRenderer.getClearAlpha();
    glRenderer.getClearColor(this.savedClearColor);
    const prevScissorTest = glRenderer.getScissorTest?.() ?? false;
    const prevShadowEnabled = glRenderer.shadowMap?.enabled ?? false;
    const prevToneMapping = glRenderer.toneMapping;

    const prevOverrideMaterial = scene.overrideMaterial;
    const prevBackground = scene.background;
    const prevFog = scene.fog;

    prepareSceneForFeatherMask(scene, this.hiddenState);

    try {
      glRenderer.xr.enabled = false;
      glRenderer.setScissorTest?.(false);
      if (glRenderer.shadowMap) {
        glRenderer.shadowMap.enabled = false;
      }
      glRenderer.toneMapping = THREE.NoToneMapping;
      glRenderer.setClearColor(0x000000, 0);

      scene.overrideMaterial = this.overrideMaterial;
      scene.background = null;
      scene.fog = null;

      // Pass 1: Low-resolution virtual occupancy mask using overrideMaterial.
      glRenderer.autoClear = true;
      glRenderer.autoClearColor = true;
      glRenderer.autoClearDepth = false;
      glRenderer.autoClearStencil = false;
      glRenderer.setRenderTarget(this.rawTarget);

      if (
        !viewInfo.preserveCameraMatrixWorld &&
        maskCamera.parent === null &&
        maskCamera.matrixWorldAutoUpdate
      ) {
        maskCamera.updateMatrixWorld();
      }
      const prevCameraAutoUpdate = maskCamera.matrixWorldAutoUpdate;
      if (viewInfo.preserveCameraMatrixWorld) {
        maskCamera.matrixWorldAutoUpdate = false;
      }
      try {
        glRenderer.render(scene, maskCamera);
      } finally {
        maskCamera.matrixWorldAutoUpdate = prevCameraAutoUpdate;
      }

      // Fullscreen passes overwrite every pixel with NoBlending.
      glRenderer.autoClear = false;
      if (steps.hasFeather) {
        glRenderer.setRenderTarget(this.pingTarget);
        this.dilateHQuad.render(glRenderer);

        glRenderer.setRenderTarget(this.pongTarget);
        this.dilateVQuad.render(glRenderer);

        glRenderer.setRenderTarget(this.pingTarget);
        this.blurHQuad.render(glRenderer);

        glRenderer.setRenderTarget(this.outputTarget);
        this.blurVQuad.render(glRenderer);
      } else {
        glRenderer.setRenderTarget(this.outputTarget);
        this.copyQuad.render(glRenderer);
      }

      this.state.clipFromWorld.multiplyMatrices(
        maskCamera.projectionMatrix,
        maskCamera.matrixWorldInverse
      );
      this.state.active = true;
    } finally {
      scene.overrideMaterial = prevOverrideMaterial;
      scene.background = prevBackground;
      scene.fog = prevFog;
      restoreSceneAfterFeatherMask(this.hiddenState);

      glRenderer.toneMapping = prevToneMapping;
      if (glRenderer.shadowMap) {
        glRenderer.shadowMap.enabled = prevShadowEnabled;
      }
      glRenderer.setScissorTest?.(prevScissorTest);
      glRenderer.setClearColor(this.savedClearColor, prevClearAlpha);
      glRenderer.autoClear = prevAutoClear;
      glRenderer.autoClearColor = prevAutoClearColor;
      glRenderer.autoClearDepth = prevAutoClearDepth;
      glRenderer.autoClearStencil = prevAutoClearStencil;
      glRenderer.xr.enabled = prevXREnabled;
      glRenderer.setRenderTarget(prevTarget, prevCubeFace, prevMipLevel);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.state.active = false;

    const quads = [
      this.dilateHQuad,
      this.dilateVQuad,
      this.blurHQuad,
      this.blurVQuad,
      this.copyQuad,
    ];
    const resources: Array<{dispose(): void}> = [
      this.overrideMaterial,
      this.rawTarget,
      this.pingTarget,
      this.pongTarget,
      this.outputTarget,
      ...quads.flatMap((quad) => [quad.material as THREE.Material, quad]),
    ];
    let firstError: unknown;
    for (const resource of resources) {
      try {
        resource.dispose();
      } catch (error: unknown) {
        firstError ??= error;
      }
    }
    if (firstError !== undefined) throw firstError;
  }
}
