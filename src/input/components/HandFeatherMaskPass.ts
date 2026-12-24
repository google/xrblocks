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
/** Maximum raw mask dimension per eye to cap off-screen cost on high-DPI headsets. */
const MAX_RAW_MASK_DIM = 256;
/** Minimum non-zero opacity for a material to count as visible virtual content. */
const MIN_VISIBLE_OPACITY = 0.001;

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
 * Live feathered hand mask state shared between the off-screen mask pass and
 * stylized hand materials.
 */
export interface HandFeatherMaskState {
  /** Whether the mask textures contain a fresh render for the current frame. */
  active: boolean;
  /** Whether two stereo eye masks were rendered for the current frame. */
  isStereo: boolean;
  /** Mono or left-eye blurred feathered mask texture. */
  readonly leftTexture: THREE.Texture;
  /** Right-eye blurred feathered mask texture (stereo only; 1x1 dummy in mono). */
  readonly rightTexture: THREE.Texture;
  /** Eye 0 camera matched in WebGL `onBeforeRender` for stereo selection. */
  leftCamera: THREE.Camera | null;
  /** Eye 1 camera matched in WebGL `onBeforeRender` for stereo selection. */
  rightCamera: THREE.Camera | null;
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
 * one eye view while preserving aspect ratio and capping maximum size.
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
  cameras: THREE.Camera[];
  isStereo: boolean;
  viewWidth: number;
  viewHeight: number;
}

const scratchBufferSize = new THREE.Vector2();

/**
 * Resolves the active eye camera(s) and single-eye drawing buffer dimensions
 * for either mono desktop/XR rendering or stereo WebXR rendering.
 */
export function getActiveFeatherMaskViewInfo(
  renderer: WebGLOrWebGPURenderer,
  fallbackCamera: THREE.Camera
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
      return {
        cameras: [subCameras[0], subCameras[1]],
        isStereo: true,
        viewWidth,
        viewHeight,
      };
    }
    if (subCameras && subCameras.length === 1) {
      return {
        cameras: [subCameras[0]],
        isStereo: false,
        viewWidth,
        viewHeight,
      };
    }
  }

  return {
    cameras: [fallbackCamera],
    isStereo: false,
    viewWidth,
    viewHeight,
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
 * virtual scene with `scene.overrideMaterial`, then dilates and Gaussian-blurs
 * the mask so stylized hands fade smoothly around virtual objects and UI.
 */
export class HandFeatherMaskPass implements HandFeatherMaskPassBackend {
  readonly state: HandFeatherMaskState;

  private readonly overrideMaterial: THREE.MeshBasicMaterial;
  private readonly rawTarget: THREE.WebGLRenderTarget;
  private readonly pingTarget: THREE.WebGLRenderTarget;
  private readonly pongTarget: THREE.WebGLRenderTarget;
  private readonly leftTarget: THREE.WebGLRenderTarget;
  private readonly rightTarget: THREE.WebGLRenderTarget;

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
  private rightTargetSized = false;
  private disposed = false;

  constructor(
    private readonly options: DeepReadonly<HandMeshVisualizationOptions>
  ) {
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
    this.leftTarget = new THREE.WebGLRenderTarget(1, 1, targetOpts);
    this.rightTarget = new THREE.WebGLRenderTarget(1, 1, targetOpts);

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
      isStereo: false,
      leftTexture: this.leftTarget.texture,
      rightTexture: this.rightTarget.texture,
      leftCamera: null,
      rightCamera: null,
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

  private ensureTargetSizes(
    dims: FeatherMaskDimensions,
    isStereo: boolean
  ): void {
    if (
      this.lastRawWidth !== dims.rawWidth ||
      this.lastRawHeight !== dims.rawHeight
    ) {
      this.lastRawWidth = dims.rawWidth;
      this.lastRawHeight = dims.rawHeight;
      this.rawTarget.setSize(dims.rawWidth, dims.rawHeight);
    }

    const blurChanged =
      this.lastBlurWidth !== dims.blurWidth ||
      this.lastBlurHeight !== dims.blurHeight;
    if (blurChanged) {
      this.lastBlurWidth = dims.blurWidth;
      this.lastBlurHeight = dims.blurHeight;
      this.pingTarget.setSize(dims.blurWidth, dims.blurHeight);
      this.pongTarget.setSize(dims.blurWidth, dims.blurHeight);
      this.leftTarget.setSize(dims.blurWidth, dims.blurHeight);
      this.rightTargetSized = false;
    }

    if (isStereo && !this.rightTargetSized) {
      this.rightTarget.setSize(dims.blurWidth, dims.blurHeight);
      this.rightTargetSized = true;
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
    const viewInfo = getActiveFeatherMaskViewInfo(renderer, camera);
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
    this.ensureTargetSizes(dims, viewInfo.isStereo);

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

      for (let eye = 0; eye < viewInfo.cameras.length; eye++) {
        const eyeCamera = viewInfo.cameras[eye];
        const outputTarget = eye === 0 ? this.leftTarget : this.rightTarget;

        // Pass 1: Low-resolution virtual occupancy mask using overrideMaterial.
        // Preserve WebXRManager's precomputed eye matrixWorld (which includes
        // any camera parent rig transform) while xr.enabled is temporarily off.
        glRenderer.autoClear = true;
        glRenderer.autoClearColor = true;
        glRenderer.autoClearDepth = false;
        glRenderer.autoClearStencil = false;
        glRenderer.setRenderTarget(this.rawTarget);
        const prevCameraAutoUpdate = eyeCamera.matrixWorldAutoUpdate;
        if (renderer.xr?.isPresenting) {
          eyeCamera.matrixWorldAutoUpdate = false;
        }
        try {
          glRenderer.render(scene, eyeCamera);
        } finally {
          eyeCamera.matrixWorldAutoUpdate = prevCameraAutoUpdate;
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

          glRenderer.setRenderTarget(outputTarget);
          this.blurVQuad.render(glRenderer);
        } else {
          glRenderer.setRenderTarget(outputTarget);
          this.copyQuad.render(glRenderer);
        }
      }

      this.state.isStereo = viewInfo.isStereo;
      this.state.leftCamera = viewInfo.cameras[0] ?? null;
      this.state.rightCamera = viewInfo.isStereo
        ? (viewInfo.cameras[1] ?? null)
        : null;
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
    this.state.leftCamera = null;
    this.state.rightCamera = null;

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
      this.leftTarget,
      this.rightTarget,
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
