import type {SplatMesh} from '@sparkjsdev/spark';
import * as THREE from 'three';
import type {GLTF} from 'three/addons/loaders/GLTFLoader.js';

import {OCCLUDABLE_ITEMS_LAYER} from '../../constants';
import {Registry} from '../../core/components/Registry';
import {RendererHolder} from '../../core/RendererTypes';
import {Script, type HoverEvent} from '../../core/Script';
import {Depth} from '../../depth/Depth';
import {OcclusionUtils} from '../../depth/occlusion/OcclusionUtils';
import {Interaction} from '../../interaction/Interaction';
import {normalizeManipulationConfig} from '../../interaction/manipulation/ManipulationConfig';
import {
  ManipulationAction,
  type ManipulationOptions,
} from '../../interaction/manipulation/ManipulationTypes';
import {RadixSplatManager} from '../../splats/RadixSplatManager';
import {RadixSplatObject} from '../../splats/RadixSplatObject';
import {ensureSceneSparkRenderer, ModelLoader} from '../../utils/ModelLoader';
import {
  getGroupBoundingBox,
  getModelFileExtension,
  GLTF_EXTENSIONS,
  SPLAT_EXTENSIONS,
} from '../../utils/ModelUtils';
import {disposeObjectTree} from '../../utils/ThreeDisposal';
import type {Shader} from '../../utils/Types';

import {ModelViewerPlatform} from './ModelViewerPlatform';

const PLATFORM_MARGIN = 0.2;
const PLATFORM_THICKNESS = 0.02;
const ROTATION_PROXY_MAX_ASPECT = 2;
const ROTATION_PROXY_PADDING_RATIO = 0.2;
const ROTATION_PROXY_MIN_PADDING = 0.01;
const ROTATION_PROXY_MAX_PADDING = 0.05;

type LoadedSplatContent = SplatMesh | RadixSplatObject;

type ModelContentState =
  | {readonly kind: 'empty'}
  | {readonly kind: 'loading'; readonly generation: number}
  | {
      readonly kind: 'loaded';
      readonly contentRoot: THREE.Object3D;
      readonly gltf?: GLTF;
      readonly splatObject?: LoadedSplatContent;
    }
  | {readonly kind: 'disposed'};

export type ModelViewerOrigin = 'bottom-center' | 'center' | 'source';

export interface ModelSource {
  url: string;
  /** Base path used by glTF files to resolve related resources. */
  path?: string;
  /** Asset normalization applied before origin alignment. */
  scale?: number | THREE.Vector3Like;
  /** Asset rotation in radians, matching THREE.Euler. */
  rotation?: THREE.Vector3Like;
}

export interface ModelViewerOptions {
  origin?: ModelViewerOrigin;
  manipulation?: boolean | ManipulationOptions;
  /** Extra platform width and depth around the model bounds, in meters. */
  platformMargin?: number | THREE.Vector2Like;
  autoplay?: boolean;
  occlusion?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface PlayModelAnimationOptions {
  once?: boolean;
}

class RotationHitSurface extends THREE.Mesh<
  THREE.CylinderGeometry,
  THREE.MeshBasicMaterial
> {
  constructor(bounds: THREE.Box3) {
    const size = bounds.getSize(new THREE.Vector3());
    const halfX = 0.5 * size.x;
    const halfZ = 0.5 * size.z;
    const shortRadius = Math.min(halfX, halfZ);
    const maxRadius = shortRadius * ROTATION_PROXY_MAX_ASPECT;
    const padding = THREE.MathUtils.clamp(
      shortRadius * ROTATION_PROXY_PADDING_RATIO,
      ROTATION_PROXY_MIN_PADDING,
      ROTATION_PROXY_MAX_PADDING
    );
    const geometry = new THREE.CylinderGeometry(1, 1, 1);
    geometry.scale(
      Math.min(halfX, maxRadius) + padding,
      Math.max(size.y, 0.001),
      Math.min(halfZ, maxRadius) + padding
    );
    super(
      geometry,
      new THREE.MeshBasicMaterial({colorWrite: false, depthWrite: false})
    );
    bounds.getCenter(this.position);
    this.xb = {
      manipulationHandle: {action: ManipulationAction.Rotate},
    };
    this.userData.xrblocksPrivate = true;
  }

  dispose(): void {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    super.dispose();
  }
}

/** Loads and presents one interactive glTF or Gaussian Splat model. */
export class ModelViewer extends Script {
  private static readonly dependencies = {
    depth: Depth,
    interaction: Interaction,
    scene: THREE.Scene,
    rendererHolder: RendererHolder,
    registry: Registry,
    timer: THREE.Timer,
  };

  private readonly loader = new ModelLoader();
  /** Local bounds of the presented model. */
  readonly boundingBox = new THREE.Box3();
  private readonly visualRoot = new THREE.Object3D();
  private readonly animationActions: THREE.AnimationAction[] = [];
  private readonly occludableMaterials = new WeakSet<THREE.Material>();
  private readonly occludableShaders = new Set<Shader>();
  private readonly hoveringControllers = new Set<
    HoverEvent['source']['controller']
  >();
  private readonly unregisterHitSurfaces: Array<() => void> = [];
  private readonly origin: ModelViewerOrigin;
  private readonly platformMargin: THREE.Vector2;
  private readonly autoplay: boolean;
  private readonly occlusionEnabled: boolean;

  private timer?: THREE.Timer;
  private animationMixer?: THREE.AnimationMixer;
  private contentState: ModelContentState = {kind: 'empty'};
  private depth?: Depth;
  private interaction?: Interaction;
  private scene?: THREE.Scene;
  private renderer?: RendererHolder['renderer'];
  private registry?: Registry;
  private platform?: ModelViewerPlatform;
  private rotationHitSurface?: RotationHitSurface;
  private loadGeneration = 0;

  constructor({
    origin = 'bottom-center',
    manipulation,
    platformMargin = PLATFORM_MARGIN,
    autoplay = true,
    occlusion = false,
    castShadow = true,
    receiveShadow = true,
  }: ModelViewerOptions = {}) {
    super();
    this.name = 'ModelViewer';
    this.visualRoot.name = 'ModelViewerVisual';
    this.visualRoot.xb = {pointerEvents: 'none'};
    this.add(this.visualRoot);
    this.origin = origin;
    this.platformMargin =
      typeof platformMargin === 'number'
        ? new THREE.Vector2(platformMargin, platformMargin)
        : new THREE.Vector2(platformMargin.x, platformMargin.y);
    this.autoplay = autoplay;
    this.occlusionEnabled = occlusion;
    this.castShadow = castShadow;
    this.receiveShadow = receiveShadow;
    this.manipulation = manipulation ?? true;
  }

  get manipulation(): boolean | ManipulationOptions | undefined {
    return this.xb?.manipulation;
  }

  set manipulation(value: boolean | ManipulationOptions | undefined) {
    this.xb ??= {};
    this.xb.manipulation = normalizeViewerManipulation(value);
    this.syncInteractionSurfaces();
  }

  async init({
    depth,
    interaction,
    scene,
    rendererHolder,
    registry,
    timer,
  }: {
    depth: Depth;
    interaction: Interaction;
    scene: THREE.Scene;
    rendererHolder: RendererHolder;
    registry: Registry;
    timer: THREE.Timer;
  }): Promise<void> {
    if (this.contentState.kind === 'disposed') return;
    this.clearHitRegistrations();
    if (this.depth && this.depth !== depth) {
      this.unregisterOcclusionShaders(this.depth);
    }

    const generation = this.loadGeneration;
    this.depth = depth;
    this.interaction = interaction;
    this.scene = scene;
    this.renderer = rendererHolder.renderer;
    this.registry = registry;
    this.timer = timer;

    for (const shader of this.occludableShaders) {
      depth.occludableShaders.add(shader);
    }
    if (this.contentState.kind === 'loaded' && this.contentState.splatObject) {
      await this.registerSplatRendererIfNeeded(
        this.contentState.splatObject,
        generation
      );
      if (!this.isModelLoadCurrent(generation)) return;
    }
    if (!this.isModelLoadCurrent(generation)) return;
    this.syncInteractionSurfaces();
  }

  /** Replaces the current model. The file format is inferred from the URL. */
  async load(source: string | ModelSource): Promise<void> {
    const request = normalizeSource(source);
    const extension = getModelFileExtension(request.url);
    if (GLTF_EXTENSIONS.has(extension)) {
      const generation = this.beginModelLoad();
      await this.loadGLTF(request, generation);
      return;
    }
    if (SPLAT_EXTENSIONS.has(extension)) {
      if (request.path) {
        throw new Error('ModelViewer source.path is only supported for glTF.');
      }
      const generation = this.beginModelLoad();
      await this.loadSplat(request, generation);
      return;
    }
    throw new Error(`ModelViewer does not support .${extension || '(none)'}.`);
  }

  /**
   * Presents an existing Three.js object. The caller retains ownership of its
   * geometry, materials, and textures.
   */
  setContent(content: THREE.Object3D): void {
    this.beginModelLoad();
    const bounds = getGroupBoundingBox([content]);
    alignOrigin(content, bounds, this.origin);
    this.contentState = {kind: 'loaded', contentRoot: content};
    this.boundingBox.copy(bounds);
    this.visualRoot.add(content);
    this.finishModelLoad();
  }

  /** Plays every animation in the loaded glTF. */
  playAnimation({once = false}: PlayModelAnimationOptions = {}): void {
    for (const action of this.animationActions) {
      action.reset();
      action.clampWhenFinished = once;
      action.setLoop(
        once ? THREE.LoopOnce : THREE.LoopRepeat,
        once ? 1 : Infinity
      );
      action.play();
    }
  }

  update(): void {
    const delta = this.timer?.getDelta() ?? 0;
    this.animationMixer?.update(delta);
    this.platform?.update(delta);
  }

  onHoverEnter(event: HoverEvent): void {
    this.hoveringControllers.add(event.source.controller);
    this.platform?.setHovered(true);
  }

  onHoverExit(event: HoverEvent): void {
    this.hoveringControllers.delete(event.source.controller);
    if (this.hoveringControllers.size === 0) this.platform?.setHovered(false);
  }

  override dispose(): void {
    this.loadGeneration++;
    this.releaseLoadedModel();
    this.contentState = {kind: 'disposed'};
    this.hoveringControllers.clear();
    this.depth = undefined;
    this.interaction = undefined;
    this.scene = undefined;
    this.renderer = undefined;
    this.registry = undefined;
    this.timer = undefined;
    super.dispose();
  }

  private async loadGLTF(
    source: ModelSource,
    generation: number
  ): Promise<void> {
    let gltf: GLTF;
    try {
      gltf = await this.loader.loadGLTF({
        path: source.path,
        url: source.url,
        renderer: this.renderer,
      });
    } catch (error) {
      if (this.isModelLoadCurrent(generation)) {
        this.contentState = {kind: 'empty'};
      }
      throw error;
    }
    if (!this.isModelLoadCurrent(generation)) {
      disposeObjectTree(gltf.scene);
      throw this.staleModelLoadError();
    }

    applyAssetTransform(gltf.scene, source);
    const bounds = getGroupBoundingBox([gltf.scene]);
    alignOrigin(gltf.scene, bounds, this.origin);

    this.contentState = {kind: 'loaded', contentRoot: gltf.scene, gltf};
    this.boundingBox.copy(bounds);
    this.visualRoot.add(gltf.scene);
    this.setupAnimations(gltf);
    this.finishModelLoad();
  }

  private async loadSplat(
    source: ModelSource,
    generation: number
  ): Promise<void> {
    let splatObject: Awaited<ReturnType<ModelLoader['loadSplat']>>;
    try {
      splatObject = await this.loader.loadSplat({
        url: source.url,
        renderer: this.renderer,
      });
    } catch (error) {
      if (this.isModelLoadCurrent(generation)) {
        this.contentState = {kind: 'empty'};
      }
      throw error;
    }
    if (!this.isModelLoadCurrent(generation)) {
      splatObject.dispose();
      throw this.staleModelLoadError();
    }

    const root = new THREE.Object3D();
    root.add(splatObject);
    applyAssetTransform(root, source);
    root.updateMatrix();

    const bounds = splatObject.boundingBox.clone().applyMatrix4(root.matrix);
    if (!this.isModelLoadCurrent(generation)) {
      splatObject.dispose();
      root.clear();
      throw this.staleModelLoadError();
    }
    alignOrigin(root, bounds, this.origin);

    try {
      await this.registerSplatRendererIfNeeded(splatObject, generation);
    } catch (error) {
      splatObject.dispose();
      root.clear();
      if (this.isModelLoadCurrent(generation)) {
        this.contentState = {kind: 'empty'};
      }
      throw error;
    }
    if (!this.isModelLoadCurrent(generation)) {
      splatObject.dispose();
      root.clear();
      throw this.staleModelLoadError();
    }

    this.contentState = {kind: 'loaded', contentRoot: root, splatObject};
    this.boundingBox.copy(bounds);
    this.visualRoot.add(root);
    if (splatObject instanceof RadixSplatObject) {
      this.registry?.get(RadixSplatManager)?.sync();
    }
    this.finishModelLoad();
  }

  private finishModelLoad(): void {
    this.syncInteractionSurfaces();
  }

  private setupAnimations(gltf: GLTF): void {
    if (gltf.animations.length === 0) return;
    this.animationMixer = new THREE.AnimationMixer(gltf.scene);
    for (const clip of gltf.animations) {
      const action = this.animationMixer.clipAction(clip);
      this.animationActions.push(action);
      if (this.autoplay) action.play();
    }
  }

  private syncInteractionSurfaces(): void {
    this.clearHitRegistrations();
    this.replaceRotationHitSurface();
    this.replacePlatform();
    if (this.contentState.kind !== 'loaded') return;

    const config = normalizeManipulationConfig(this.xb?.manipulation);

    if (this.boundingBox.isEmpty()) {
      this.applyShadows();
      if (this.occlusionEnabled) this.applyOcclusion();
      return;
    }

    if (config?.rotate) {
      const rotationHitSurface = new RotationHitSurface(this.boundingBox);
      this.rotationHitSurface = rotationHitSurface;
      this.add(rotationHitSurface);
      this.registerHitSurface(rotationHitSurface);
    }

    if (config?.translate) {
      const size = this.boundingBox.getSize(new THREE.Vector3());
      const center = this.boundingBox.getCenter(new THREE.Vector3());
      const platform = new ModelViewerPlatform(
        size.x + this.platformMargin.x,
        size.z + this.platformMargin.y,
        PLATFORM_THICKNESS
      );
      platform.position.set(
        center.x,
        this.boundingBox.min.y - PLATFORM_THICKNESS / 2,
        center.z
      );
      platform.setHovered(this.hoveringControllers.size > 0);
      this.platform = platform;
      this.add(platform);
      this.registerHitSurface(platform);
    }

    this.applyShadows();
    if (this.occlusionEnabled) this.applyOcclusion();
  }

  private registerHitSurface(physical: THREE.Object3D): void {
    if (!this.interaction) return;
    this.unregisterHitSurfaces.push(
      this.interaction.registerHitSurface(physical, this)
    );
  }

  private clearHitRegistrations(): void {
    for (const unregister of this.unregisterHitSurfaces) unregister();
    this.unregisterHitSurfaces.length = 0;
  }

  private replaceRotationHitSurface(next?: RotationHitSurface): void {
    this.rotationHitSurface?.dispose();
    this.rotationHitSurface = next;
    if (next) this.add(next);
  }

  private replacePlatform(next?: ModelViewerPlatform): void {
    this.platform?.dispose();
    this.platform = next;
    if (next) this.add(next);
  }

  private applyShadows(): void {
    if (this.contentState.kind === 'loaded') {
      this.contentState.contentRoot.traverse((object) => {
        object.castShadow = this.castShadow;
        object.receiveShadow = this.receiveShadow;
      });
    }
    if (this.platform) {
      this.platform.castShadow = false;
      this.platform.receiveShadow = false;
    }
  }

  private applyOcclusion(): void {
    if (this.contentState.kind !== 'loaded' || !this.contentState.gltf) return;

    this.contentState.gltf.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.layers.enable(OCCLUDABLE_ITEMS_LAYER);
      for (const material of asMaterials(mesh.material)) {
        this.makeMaterialOccludable(material);
      }
    });
    if (this.platform) {
      this.platform.layers.enable(OCCLUDABLE_ITEMS_LAYER);
      for (const material of this.platform.material) {
        this.makeMaterialOccludable(material);
      }
    }
  }

  private makeMaterialOccludable(material: THREE.Material): void {
    if (this.occludableMaterials.has(material)) return;
    this.occludableMaterials.add(material);
    OcclusionUtils.addOcclusionToMaterial(material, (shader) => {
      this.registerOccludableShader(shader);
    });
  }

  private registerOccludableShader(shader: Shader): void {
    this.occludableShaders.add(shader);
    this.depth?.occludableShaders.add(shader);
  }

  private unregisterOcclusionShaders(depth = this.depth): void {
    if (!depth) return;
    for (const shader of this.occludableShaders) {
      depth.occludableShaders.delete(shader);
    }
  }

  /**
   * Registers loaded splat content with `RadixSplatManager` (`@sparkjsdev/radix`
   * on `THREE.WebGPURenderer`, covering WebGPU and its WebGL2 TSL fallback) or a
   * shared `SparkRenderer` (`@sparkjsdev/spark` on classic `THREE.WebGLRenderer`).
   */
  private async registerSplatRendererIfNeeded(
    splatObject: LoadedSplatContent,
    generation: number
  ): Promise<void> {
    if (!this.scene || !this.registry) {
      return;
    }

    if (splatObject instanceof RadixSplatObject) {
      await this.registry.get(RadixSplatManager)?.register(splatObject);
      return;
    }

    const renderer = this.registry.get(THREE.WebGLRenderer);
    if (!renderer || !this.isModelLoadCurrent(generation)) {
      return;
    }
    await ensureSceneSparkRenderer({
      scene: this.scene,
      renderer,
      registry: this.registry,
    });
  }

  private beginModelLoad(): number {
    if (this.contentState.kind === 'disposed') {
      throw new Error('ModelViewer cannot load content after disposal.');
    }
    const generation = ++this.loadGeneration;
    this.releaseLoadedModel();
    this.contentState = {kind: 'loading', generation};
    return generation;
  }

  private isModelLoadCurrent(generation: number): boolean {
    return (
      this.contentState.kind !== 'disposed' &&
      generation === this.loadGeneration
    );
  }

  private staleModelLoadError(): Error {
    return new Error('ModelViewer load was superseded or disposed.');
  }

  private releaseLoadedModel(): void {
    this.clearHitRegistrations();
    this.replaceRotationHitSurface();
    this.replacePlatform();
    this.unregisterOcclusionShaders();
    this.occludableShaders.clear();

    const loaded =
      this.contentState.kind === 'loaded' ? this.contentState : undefined;
    this.animationMixer?.stopAllAction();
    if (this.animationMixer && loaded?.gltf) {
      this.animationMixer.uncacheRoot(loaded.gltf.scene);
    }
    this.animationMixer = undefined;
    this.animationActions.length = 0;

    if (loaded?.gltf) {
      loaded.gltf.scene.removeFromParent();
      disposeObjectTree(loaded.gltf.scene);
    }
    if (loaded?.splatObject) {
      loaded.splatObject.removeFromParent();
      loaded.splatObject.dispose();
    }
    loaded?.contentRoot.removeFromParent();
    if (this.contentState.kind !== 'disposed') {
      this.contentState = {kind: 'empty'};
    }
    this.boundingBox.makeEmpty();
  }
}

function normalizeViewerManipulation(
  value: boolean | ManipulationOptions | undefined
): boolean | ManipulationOptions | undefined {
  if (value === undefined || value === true) {
    return {
      actions: {translate: true, rotate: true, scale: true},
      handle: {action: ManipulationAction.Rotate},
    };
  }
  return value;
}

function normalizeSource(source: string | ModelSource): ModelSource {
  return typeof source === 'string' ? {url: source} : source;
}

function applyAssetTransform(root: THREE.Object3D, source: ModelSource): void {
  if (typeof source.scale === 'number') root.scale.setScalar(source.scale);
  else if (source.scale) root.scale.copy(source.scale);
  if (source.rotation) {
    root.rotation.set(source.rotation.x, source.rotation.y, source.rotation.z);
  }
}

function alignOrigin(
  root: THREE.Object3D,
  bounds: THREE.Box3,
  origin: ModelViewerOrigin
): void {
  if (origin === 'source' || bounds.isEmpty()) return;
  const translation = bounds.getCenter(new THREE.Vector3()).multiplyScalar(-1);
  if (origin === 'bottom-center') translation.y = -bounds.min.y;
  root.position.add(translation);
  bounds.translate(translation);
}

function asMaterials(
  material: THREE.Material | THREE.Material[]
): THREE.Material[] {
  return Array.isArray(material) ? material : [material];
}
