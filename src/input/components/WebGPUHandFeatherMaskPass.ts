/**
 * WebGPU (`NodeMaterial` + `QuadMesh` + TSL) implementation of the low-res
 * feathered hand mask pass. Dynamically imported from `Core.init()` only when
 * `WebGPURenderer` and `compositeMode: 'feathered'` are active so the core SDK
 * bundle never statically imports `three/webgpu` or `three/tsl`.
 */
import * as THREE from 'three';
import {
  clamp,
  float,
  Fn,
  max,
  texture as tslTexture,
  uniform,
  uv,
  vec2,
  vec4,
} from 'three/tsl';
import {NodeMaterial, QuadMesh, type WebGPURenderer} from 'three/webgpu';

import type {WebGLOrWebGPURenderer} from '../../core/RendererTypes';
import type {DeepReadonly} from '../../utils/Types';
import type {HandMeshVisualizationOptions} from '../HandsOptions';
import {
  computeFeatherMaskDimensions,
  computeFeatherPassSteps,
  FEATHER_BLUR_OFFSETS,
  FEATHER_BLUR_WEIGHTS,
  FEATHER_DILATE_RADIUS_TAPS,
  getActiveFeatherMaskViewInfo,
  prepareSceneForFeatherMask,
  restoreSceneAfterFeatherMask,
  type FeatherMaskDimensions,
  type HandFeatherMaskPassBackend,
  type HandFeatherMaskState,
  type HiddenSceneState,
} from './HandFeatherMaskPass';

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
 * WebGPU low-resolution off-screen mask pass for feathered hands. Renders the
 * virtual scene once per frame from a single camera (hypothetical center eye
 * in stereo WebXR) using `scene.overrideMaterial`, then applies separable
 * dilation and Gaussian blur.
 */
export class WebGPUHandFeatherMaskPass implements HandFeatherMaskPassBackend {
  readonly state: HandFeatherMaskState;

  private readonly overrideMaterial: NodeMaterial;
  private readonly centerEyeCamera = new THREE.PerspectiveCamera();
  private readonly rawTarget: THREE.RenderTarget;
  private readonly pingTarget: THREE.RenderTarget;
  private readonly pongTarget: THREE.RenderTarget;
  private readonly outputTarget: THREE.RenderTarget;

  private readonly dilateHQuad: QuadMesh;
  private readonly dilateVQuad: QuadMesh;
  private readonly blurHQuad: QuadMesh;
  private readonly blurVQuad: QuadMesh;
  private readonly copyQuad: QuadMesh;

  private readonly dilateHStep = uniform(new THREE.Vector2());
  private readonly dilateVStep = uniform(new THREE.Vector2());
  private readonly blurHStep = uniform(new THREE.Vector2());
  private readonly blurVStep = uniform(new THREE.Vector2());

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

    this.overrideMaterial = new NodeMaterial();
    this.overrideMaterial.fragmentNode = Fn(() => vec4(1.0, 1.0, 1.0, 1.0))();
    this.overrideMaterial.side = THREE.DoubleSide;
    this.overrideMaterial.depthTest = false;
    this.overrideMaterial.depthWrite = false;
    this.overrideMaterial.lights = false;
    this.overrideMaterial.fog = false;
    this.overrideMaterial.toneMapped = false;
    this.overrideMaterial.forceSinglePass = true;
    this.overrideMaterial.blending = THREE.NoBlending;

    const targetOpts = createMaskTargetOptions();
    this.rawTarget = new THREE.RenderTarget(1, 1, targetOpts);
    this.pingTarget = new THREE.RenderTarget(1, 1, targetOpts);
    this.pongTarget = new THREE.RenderTarget(1, 1, targetOpts);
    this.outputTarget = new THREE.RenderTarget(1, 1, targetOpts);

    this.dilateHQuad = this.createDilateQuad(
      this.rawTarget.texture,
      this.dilateHStep
    );
    this.dilateVQuad = this.createDilateQuad(
      this.pingTarget.texture,
      this.dilateVStep
    );
    this.blurHQuad = this.createBlurQuad(
      this.pongTarget.texture,
      this.blurHStep
    );
    this.blurVQuad = this.createBlurQuad(
      this.pingTarget.texture,
      this.blurVStep
    );
    this.copyQuad = this.createCopyQuad(this.rawTarget.texture);

    this.state = {
      active: false,
      texture: this.outputTarget.texture,
      clipFromWorld: new THREE.Matrix4(),
    };
  }

  private createCopyQuad(inputTexture: THREE.Texture): QuadMesh {
    const material = new NodeMaterial();
    material.fragmentNode = Fn(() => {
      const value = tslTexture(inputTexture, uv()).r;
      return vec4(value, float(0.0), float(0.0), float(1.0));
    })();
    material.depthTest = false;
    material.depthWrite = false;
    material.lights = false;
    material.toneMapped = false;
    material.blending = THREE.NoBlending;
    return new QuadMesh(material);
  }

  private createDilateQuad(
    inputTexture: THREE.Texture,
    stepUniform: ReturnType<typeof uniform<'vec2'>>
  ): QuadMesh {
    const material = new NodeMaterial();
    material.fragmentNode = Fn(() => {
      const baseUv = uv();
      let acc = tslTexture(inputTexture, baseUv).r;
      for (let i = 1; i <= FEATHER_DILATE_RADIUS_TAPS; i++) {
        const offset = stepUniform.mul(float(i));
        const uvPos = clamp(baseUv.add(offset), vec2(0.0), vec2(1.0));
        const uvNeg = clamp(baseUv.sub(offset), vec2(0.0), vec2(1.0));
        acc = max(acc, tslTexture(inputTexture, uvPos).r);
        acc = max(acc, tslTexture(inputTexture, uvNeg).r);
      }
      return vec4(acc, float(0.0), float(0.0), float(1.0));
    })();
    material.depthTest = false;
    material.depthWrite = false;
    material.lights = false;
    material.toneMapped = false;
    material.blending = THREE.NoBlending;
    return new QuadMesh(material);
  }

  private createBlurQuad(
    inputTexture: THREE.Texture,
    stepUniform: ReturnType<typeof uniform<'vec2'>>
  ): QuadMesh {
    const material = new NodeMaterial();
    material.fragmentNode = Fn(() => {
      const baseUv = uv();
      const sampleTap = (index: number) => {
        const tapUv = clamp(
          baseUv.add(stepUniform.mul(float(FEATHER_BLUR_OFFSETS[index]))),
          vec2(0.0),
          vec2(1.0)
        );
        return tslTexture(inputTexture, tapUv).r.mul(
          float(FEATHER_BLUR_WEIGHTS[index])
        );
      };
      let sum = sampleTap(0);
      for (let i = 1; i < FEATHER_BLUR_OFFSETS.length; i++) {
        sum = sum.add(sampleTap(i));
      }
      return vec4(sum, float(0.0), float(0.0), float(1.0));
    })();
    material.depthTest = false;
    material.depthWrite = false;
    material.lights = false;
    material.toneMapped = false;
    material.blending = THREE.NoBlending;
    return new QuadMesh(material);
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

    const webgpuRenderer = renderer as WebGPURenderer;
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

    this.dilateHStep.value.set(steps.dilateStepX, 0);
    this.dilateVStep.value.set(0, steps.dilateStepY);
    this.blurHStep.value.set(steps.blurStepX, 0);
    this.blurVStep.value.set(0, steps.blurStepY);

    const prevTarget = webgpuRenderer.getRenderTarget();
    const prevXREnabled = webgpuRenderer.xr.enabled;
    const prevAutoClear = webgpuRenderer.autoClear;
    const prevAutoClearColor = webgpuRenderer.autoClearColor;
    const prevAutoClearDepth = webgpuRenderer.autoClearDepth;
    const prevAutoClearStencil = webgpuRenderer.autoClearStencil;
    const prevClearAlpha = webgpuRenderer.getClearAlpha();
    webgpuRenderer.getClearColor(this.savedClearColor);
    const prevScissorTest = webgpuRenderer.getScissorTest?.() ?? false;
    const prevShadowEnabled = webgpuRenderer.shadowMap?.enabled ?? false;
    const prevToneMapping = webgpuRenderer.toneMapping;

    const sceneWithNode = scene as THREE.Scene & {backgroundNode?: unknown};
    const prevOverrideMaterial = scene.overrideMaterial;
    const prevBackground = scene.background;
    const prevBackgroundNode = sceneWithNode.backgroundNode;
    const prevFog = scene.fog;

    prepareSceneForFeatherMask(scene, this.hiddenState);

    try {
      webgpuRenderer.xr.enabled = false;
      webgpuRenderer.setScissorTest?.(false);
      if (webgpuRenderer.shadowMap) {
        webgpuRenderer.shadowMap.enabled = false;
      }
      webgpuRenderer.toneMapping = THREE.NoToneMapping;
      webgpuRenderer.setClearColor(0x000000, 0);

      scene.overrideMaterial = this.overrideMaterial;
      scene.background = null;
      if (prevBackgroundNode !== undefined) {
        sceneWithNode.backgroundNode = null;
      }
      scene.fog = null;

      // Pass 1: Low-resolution virtual occupancy mask using overrideMaterial.
      webgpuRenderer.autoClear = true;
      webgpuRenderer.autoClearColor = true;
      webgpuRenderer.autoClearDepth = false;
      webgpuRenderer.autoClearStencil = false;
      webgpuRenderer.setRenderTarget(this.rawTarget);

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
        webgpuRenderer.render(scene, maskCamera);
      } finally {
        maskCamera.matrixWorldAutoUpdate = prevCameraAutoUpdate;
      }

      // Fullscreen passes overwrite every pixel with NoBlending.
      webgpuRenderer.autoClear = false;
      if (steps.hasFeather) {
        webgpuRenderer.setRenderTarget(this.pingTarget);
        this.dilateHQuad.render(webgpuRenderer);

        webgpuRenderer.setRenderTarget(this.pongTarget);
        this.dilateVQuad.render(webgpuRenderer);

        webgpuRenderer.setRenderTarget(this.pingTarget);
        this.blurHQuad.render(webgpuRenderer);

        webgpuRenderer.setRenderTarget(this.outputTarget);
        this.blurVQuad.render(webgpuRenderer);
      } else {
        webgpuRenderer.setRenderTarget(this.outputTarget);
        this.copyQuad.render(webgpuRenderer);
      }

      this.state.clipFromWorld.multiplyMatrices(
        maskCamera.projectionMatrix,
        maskCamera.matrixWorldInverse
      );
      this.state.active = true;
    } finally {
      scene.overrideMaterial = prevOverrideMaterial;
      scene.background = prevBackground;
      if (prevBackgroundNode !== undefined) {
        sceneWithNode.backgroundNode = prevBackgroundNode;
      }
      scene.fog = prevFog;
      restoreSceneAfterFeatherMask(this.hiddenState);

      webgpuRenderer.toneMapping = prevToneMapping;
      if (webgpuRenderer.shadowMap) {
        webgpuRenderer.shadowMap.enabled = prevShadowEnabled;
      }
      webgpuRenderer.setScissorTest?.(prevScissorTest);
      webgpuRenderer.setClearColor(this.savedClearColor, prevClearAlpha);
      webgpuRenderer.autoClear = prevAutoClear;
      webgpuRenderer.autoClearColor = prevAutoClearColor;
      webgpuRenderer.autoClearDepth = prevAutoClearDepth;
      webgpuRenderer.autoClearStencil = prevAutoClearStencil;
      webgpuRenderer.xr.enabled = prevXREnabled;
      webgpuRenderer.setRenderTarget(prevTarget);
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
      ...quads.map((quad) => quad.material as THREE.Material),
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
