/**
 * End-to-end client-side online auto-rigging & prompt-driven animation
 * orchestrator for XR Blocks `generative3d`.
 *
 * Connects:
 * 1. Multi-view calibration (offscreen `THREE.WebGLRenderer` perspective capture
 *    OR zero-rerender orthographic calibration directly from
 *    `NanoBanana3DGenerator`'s 4 turnaround tiles),
 * 2. Online 2D skeleton topology discovery & direct 2D keypoint regression
 *    via `gemini-4-neon` through `xb.AI`,
 * 3. Pure-TS multi-view Huber-LM 3D triangulation + bilateral symmetry +
 *    AABB BVH mesh-interior snapping,
 * 4. Pure-TS UV-seam-welded unified Cleft-Dirichlet geodesic-Laplacian
 *    `THREE.SkinnedMesh` auto-skinning,
 * 5. Prompt-driven looping `THREE.AnimationClip` synthesis, multi-contact
 *    ground-plane solving, `THREE.AnimationMixer`, and live X-Ray skeleton
 *    overlay.
 */

import * as THREE from 'three';
import type {AI} from 'xrblocks';

import {autoSkinMesh} from './AutoSkinner.js';
import {
  generateMotion as synthesizeMotionClip,
  normalizeReferenceImage,
  suggestMotionIdea as requestMotionIdea,
} from './MotionGenerator.js';
import {
  captureCalibratedViews,
  sliceTurnaroundStripToViews,
} from './MultiViewCalibration.js';
import type {RgbaBuffer} from './MultiViewTypes.js';
import {decodeImageDataUrl} from './NanoBanana3DGenerator.js';
import {createXRaySkeletonOverlay} from './SkeletonOverlay.js';
import type {
  AnimationClipBundle,
  AutoRigDeps,
  AutoRigOptions,
  AutoRigProgress,
  AutoRigResult,
  CameraViewInput,
  GenerateMotionOptions,
  MotionGenerationOptions,
  MotionGenerationResult,
  MotionIdeaOptions,
  MotionIdeaResult,
  NormalizedReferenceImage,
  PredictionsByView,
  PreparedCameraView,
  RigSkeletonData,
  RiggedMeshResult,
  SkeletonTopology,
  TopologySelection,
} from './RiggingTypes.js';
import {
  DRAGON_TOPOLOGY,
  HUMANOID_TOPOLOGY,
  QUADRUPED_TOPOLOGY,
  normalizeTopology,
} from './SkeletonSchema.js';
import {
  DEFAULT_VISION_RIGGING_MODEL,
  buildMeshBVH,
  buildSkeletonOnline,
  describeViewOrientation,
  discoverSkeletonTopology,
  extractTrianglesFromThreeObject,
  prepareCameraView,
  regressKeypointsMultiView,
  v3Add,
  v3Scale,
} from './SkeletonTriangulation.js';

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Auto-rigging was cancelled.', 'AbortError');
  }
}

function isWebGLRendererLike(
  renderer: THREE.WebGLRenderer | null | undefined
): renderer is THREE.WebGLRenderer {
  return Boolean(
    renderer &&
      typeof (renderer as Partial<THREE.WebGLRenderer>)
        .readRenderTargetPixels === 'function' &&
      typeof (renderer as Partial<THREE.WebGLRenderer>).getRenderTarget ===
        'function'
  );
}

function inferTopologyFromPredictions(
  predictionsByView: PredictionsByView
): SkeletonTopology {
  const keys = new Set<string>();
  for (const vp of Object.values(predictionsByView)) {
    for (const k of Object.keys(vp)) keys.add(k);
  }
  for (const k of keys) {
    if (k.includes('wing')) return DRAGON_TOPOLOGY;
  }
  for (const k of keys) {
    if (k.includes('front_upper_leg') || k.includes('tail_')) {
      return QUADRUPED_TOPOLOGY;
    }
  }
  return HUMANOID_TOPOLOGY;
}

function resolveStaticTopology(
  selection: TopologySelection | undefined
): SkeletonTopology | null {
  if (!selection || selection === 'auto') return null;
  if (selection === 'humanoid') return HUMANOID_TOPOLOGY;
  if (selection === 'dragon') return DRAGON_TOPOLOGY;
  if (selection === 'quadruped') return QUADRUPED_TOPOLOGY;
  return normalizeTopology(selection);
}

function selectReferenceImagesFromViews(
  preparedViews: readonly PreparedCameraView[],
  upVec: [number, number, number] = [0, 1, 0],
  forwardVec: [number, number, number] = [0, 0, 1]
): NormalizedReferenceImage[] {
  const usable = preparedViews.filter((v) => Boolean(v.imageBase64));
  if (usable.length === 0) return [];

  let frontView: PreparedCameraView | null = null;
  let frontBestAz = Infinity;
  let profileView: PreparedCameraView | null = null;
  let profileBestDist = Infinity;

  for (const v of usable) {
    const info = describeViewOrientation(v, upVec, forwardVec);
    const absAz = Math.abs(info.azimuthFromFrontDeg);
    if (absAz <= 50 && absAz < frontBestAz) {
      frontBestAz = absAz;
      frontView = v;
    }
    const distToSide = Math.abs(absAz - 90);
    if (absAz >= 45 && absAz <= 145 && distToSide < profileBestDist) {
      profileBestDist = distToSide;
      profileView = v;
    }
  }

  const chosen: PreparedCameraView[] = [];
  if (frontView) chosen.push(frontView);
  if (profileView && profileView !== frontView) chosen.push(profileView);
  for (const v of usable) {
    if (chosen.length >= 2) break;
    if (!chosen.includes(v)) chosen.push(v);
  }

  return chosen
    .map((v) =>
      normalizeReferenceImage({
        label: v.name,
        base64: v.imageBase64,
        mimeType: v.imageMimeType,
      })
    )
    .filter((img): img is NormalizedReferenceImage => img !== null)
    .slice(0, 2);
}

function resolveUniqueClipName(
  desiredName: string,
  clipMap: Record<string, THREE.AnimationClip>
): string {
  const base = desiredName.trim() || 'MotionAction';
  if (!clipMap[base]) return base;
  let suffix = 2;
  while (clipMap[`${base}_${suffix}`]) suffix++;
  return `${base}_${suffix}`;
}

function linkAbortSignals(...signals: Array<AbortSignal | undefined>): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const active = signals.filter((s): s is AbortSignal => Boolean(s));
  const listeners: Array<() => void> = [];
  const onAbort = () => controller.abort();
  for (const sig of active) {
    if (sig.aborted) {
      controller.abort();
      break;
    }
    sig.addEventListener('abort', onAbort, {once: true});
    listeners.push(() => sig.removeEventListener('abort', onAbort));
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const off of listeners) off();
    },
  };
}

/**
 * Orchestrates 100% client-side online auto-rigging and prompt-driven motion
 * synthesis for any Three.js mesh generated by {@link NanoBanana3DGenerator}
 * (or loaded from glTF/GLB).
 */
export class AutoRigPipeline {
  private readonly decodeImage: (
    dataUrl: string,
    signal?: AbortSignal
  ) => Promise<RgbaBuffer>;
  private readonly generateJson?: AutoRigDeps['generateJson'];
  private readonly callMotionModel?: AutoRigDeps['callMotionModel'];
  private readonly callIdeaModel?: AutoRigDeps['callIdeaModel'];
  private readonly fetchImpl?: typeof fetch;

  constructor(deps: AutoRigDeps = {}) {
    this.decodeImage = deps.decodeImage ?? decodeImageDataUrl;
    this.generateJson = deps.generateJson;
    this.callMotionModel = deps.callMotionModel;
    this.callIdeaModel = deps.callIdeaModel;
    this.fetchImpl = deps.fetchImpl;
  }

  /**
   * Generates a prompt-driven looping `THREE.AnimationClip` for any rigged
   * character or skeleton.
   */
  generateMotion(
    ai: AI | null,
    rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
    actionPrompt: string,
    options: MotionGenerationOptions = {}
  ): Promise<MotionGenerationResult> {
    return synthesizeMotionClip(rigOrSkeleton, actionPrompt, {
      ...options,
      ai: options.ai !== undefined ? options.ai : ai,
      fetchImpl: options.fetchImpl ?? this.fetchImpl,
      callModel: options.callModel ?? this.callMotionModel,
    });
  }

  /**
   * Suggests a fresh creature-aware motion prompt via `gemini-helium`
   * (`'minimal'` thinking).
   */
  suggestMotionIdea(
    ai: AI | null,
    rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
    options: MotionIdeaOptions = {}
  ): Promise<MotionIdeaResult> {
    return requestMotionIdea(rigOrSkeleton, {
      ...options,
      ai: options.ai !== undefined ? options.ai : ai,
      fetchImpl: options.fetchImpl ?? this.fetchImpl,
      callModel: options.callModel ?? this.callIdeaModel,
    });
  }

  /**
   * Auto-rigs `sourceObject` into an animatable `THREE.SkinnedMesh` with a
   * ready `THREE.AnimationMixer`, prompt-driven motion synthesis
   * (`generateMotion`), and an optional live X-Ray skeleton overlay.
   */
  async rig(
    ai: AI | null,
    sourceObject: THREE.Object3D,
    options: AutoRigOptions = {}
  ): Promise<AutoRigResult> {
    const {signal, onProgress} = options;
    const emit = (progress: AutoRigProgress) => {
      if (!signal?.aborted) onProgress?.(progress);
    };
    checkAborted(signal);

    // Normalize into sourceObject's local canonical frame via a detached
    // identity-root clone so parent XR/viewer transforms (e.g. ModelViewer
    // placement or turntable spin) never misalign capture cameras or get
    // double-baked into the resulting SkinnedMesh.
    const localRoot = sourceObject.clone(true);
    localRoot.position.set(0, 0, 0);
    localRoot.quaternion.identity();
    localRoot.scale.set(1, 1, 1);
    localRoot.updateMatrixWorld(true);

    // 1. Obtain calibrated multi-view images & matrices.
    let views: CameraViewInput[];
    if (options.views && options.views.length > 0) {
      views = [...options.views];
    } else if (isWebGLRendererLike(options.renderer)) {
      emit({
        stage: 'capturing',
        progress: 0.08,
        message: 'Capturing calibrated multi-view renders...',
      });
      const capture = captureCalibratedViews(
        options.renderer,
        localRoot,
        options.captureOptions
      );
      views = capture.views.map((v) => ({
        name: v.name,
        projection_type: 'perspective',
        width: v.camera.width,
        height: v.camera.height,
        K: v.camera.K,
        world_to_camera: v.camera.world_to_camera,
        P: v.camera.P,
        imageDataUrl: v.dataUrl,
        imageBase64: v.imageBase64,
        imageMimeType: v.imageMimeType,
      }));
    } else if (
      options.generatedResult?.albedoDataUrl ||
      options.generatedResult?.sheetDataUrl
    ) {
      emit({
        stage: 'capturing',
        progress: 0.08,
        message: 'Calibrating 4-angle orthographic turnaround views...',
      });
      const useStrip = Boolean(options.generatedResult.albedoDataUrl);
      const dataUrl =
        options.generatedResult.albedoDataUrl ??
        options.generatedResult.sheetDataUrl!;
      const rgba = await this.decodeImage(dataUrl, signal);
      checkAborted(signal);
      const meshBox = new THREE.Box3().setFromObject(localRoot);
      views = sliceTurnaroundStripToViews(rgba, meshBox, {
        isFullSheet: !useStrip,
      });
    } else {
      throw new Error(
        'AutoRigPipeline.rig() requires `views`, a WebGL `renderer`, or `generatedResult` with turnaround imagery.'
      );
    }
    checkAborted(signal);

    // 2. Prepare mesh BVH + normalized camera views.
    const tris = extractTrianglesFromThreeObject(localRoot);
    const bvh = buildMeshBVH(tris.positions, tris.indices);
    const sceneCenter = v3Scale(v3Add(bvh.bboxMin, bvh.bboxMax), 0.5);
    const preparedViews = views.map((v) => prepareCameraView(v, sceneCenter));

    const visionModel = options.visionModel ?? DEFAULT_VISION_RIGGING_MODEL;
    const visionCallOpts = {
      ai: ai ?? undefined,
      apiKey: options.apiKey,
      model: visionModel,
      apiEndpoint: options.apiEndpoint,
      thinkingLevel: options.thinkingLevel ?? 'low',
      timeoutMs: options.timeoutMs,
      fetchImpl: this.fetchImpl,
      generateJson: this.generateJson,
      signal,
    };

    // 3. Resolve or discover skeleton topology.
    let topology = resolveStaticTopology(options.topology);
    if (!topology) {
      if (options.predictionsByView) {
        topology = inferTopologyFromPredictions(options.predictionsByView);
      } else {
        emit({
          stage: 'discovering',
          progress: 0.2,
          message: `Inspecting 3D anatomy with ${visionModel}...`,
        });
        topology = await discoverSkeletonTopology(
          preparedViews,
          visionCallOpts
        );
      }
    }
    checkAborted(signal);

    // 4. Regress 2D keypoints (or use supplied replay predictions).
    let predictionsByView: PredictionsByView;
    if (options.predictionsByView) {
      predictionsByView = options.predictionsByView;
    } else {
      emit({
        stage: 'regressing',
        progress: 0.35,
        message: `Estimating ${topology.jointNames.length} skeletal joints across ${preparedViews.length} views...`,
      });
      predictionsByView = await regressKeypointsMultiView(preparedViews, {
        ...visionCallOpts,
        topology,
        concurrency: options.concurrency ?? 6,
      });
    }
    checkAborted(signal);

    // 5. Triangulate in 3D, enforce symmetry, and snap joints inside the mesh BVH.
    emit({
      stage: 'triangulating',
      progress: 0.72,
      message: 'Triangulating 3D skeleton & snapping joints inside mesh...',
    });
    const skeletonData = await buildSkeletonOnline({
      views,
      meshTriangles: tris,
      predictionsByView,
      topology,
      model: visionModel,
      signal,
    });
    checkAborted(signal);

    // 6. Geodesic-Laplacian UV-seam-welded auto-skinning -> THREE.SkinnedMesh.
    emit({
      stage: 'skinning',
      progress: 0.84,
      message: 'Computing geodesic-Laplacian skin weights...',
    });
    const rig = autoSkinMesh(localRoot, skeletonData, options.skinOptions);

    // 7. Prepare AnimationMixer, optional X-Ray overlay, and optional initial
    //    prompt-driven motion clip — disposing owned GPU resources on any error
    //    or abort before returning the session handle.
    const animations: AnimationClipBundle = {
      clips: [],
      clipMap: {},
      defaultClipName: '',
      info: {
        topology: rig.topologyMode,
        engine: visionModel,
      },
    };
    const mixer = new THREE.AnimationMixer(rig.rootGroup);
    let xrayOverlay: AutoRigResult['xrayOverlay'] = null;
    let disposed = false;
    let motionGenerationId = 0;
    let activeMotionController: AbortController | null = null;
    let ideaGenerationId = 0;
    let activeIdeaController: AbortController | null = null;
    let activeAction: THREE.AnimationAction | null = null;

    const dispose = (): void => {
      if (disposed) return;
      disposed = true;
      motionGenerationId++;
      activeMotionController?.abort();
      activeMotionController = null;
      ideaGenerationId++;
      activeIdeaController?.abort();
      activeIdeaController = null;
      mixer.stopAllAction();
      mixer.uncacheRoot(rig.rootGroup);
      if (xrayOverlay) {
        xrayOverlay.group.removeFromParent();
        xrayOverlay.dispose();
      }
      rig.dispose();
    };

    try {
      checkAborted(signal);

      xrayOverlay =
        options.createXRayOverlay === false
          ? null
          : createXRaySkeletonOverlay(rig);
      if (xrayOverlay) {
        xrayOverlay.group.visible = false;
        rig.rootGroup.add(xrayOverlay.group);
        xrayOverlay.update();
      }

      const referenceImages = selectReferenceImagesFromViews(
        preparedViews,
        [rig.frame.up.x, rig.frame.up.y, rig.frame.up.z],
        [rig.frame.forward.x, rig.frame.forward.y, rig.frame.forward.z]
      );

      const playClip = (
        clipName = animations.defaultClipName,
        fadeSeconds = 0.2
      ): THREE.AnimationAction | null => {
        if (disposed) return null;
        const clip =
          (clipName ? animations.clipMap[clipName] : undefined) ??
          animations.clips[0];
        if (!clip) return null;
        const next = mixer.clipAction(clip);
        if (fadeSeconds <= 0) {
          mixer.stopAllAction();
        }
        next.reset();
        next.setEffectiveTimeScale(1);
        next.setEffectiveWeight(1);
        next.setLoop(THREE.LoopRepeat, Infinity);
        next.play();
        if (activeAction && activeAction !== next && fadeSeconds > 0) {
          activeAction.crossFadeTo(next, fadeSeconds, false);
        }
        activeAction = next;
        return next;
      };

      const generateMotion = async (
        actionPrompt: string,
        motionOptions: GenerateMotionOptions = {}
      ): Promise<MotionGenerationResult> => {
        if (disposed) {
          throw new DOMException(
            'AutoRigResult has been disposed.',
            'AbortError'
          );
        }
        activeMotionController?.abort();
        const genId = ++motionGenerationId;
        const controller = new AbortController();
        activeMotionController = controller;

        const callerSignal = motionOptions.signal;
        const onCallerAbort = () => controller.abort();
        if (callerSignal?.aborted) {
          controller.abort();
        } else {
          callerSignal?.addEventListener('abort', onCallerAbort, {once: true});
        }

        const resolvedRefImages =
          motionOptions.referenceImages ??
          (motionOptions.includeReferenceImages === false
            ? []
            : referenceImages);

        try {
          const result = await this.generateMotion(ai, rig, actionPrompt, {
            ...motionOptions,
            apiKey: motionOptions.apiKey ?? options.apiKey,
            apiEndpoint: motionOptions.apiEndpoint ?? options.apiEndpoint,
            model: motionOptions.model ?? visionModel,
            referenceImages: resolvedRefImages,
            signal: controller.signal,
          });

          if (
            disposed ||
            controller.signal.aborted ||
            genId !== motionGenerationId
          ) {
            throw new DOMException(
              'Motion generation was cancelled or superseded.',
              'AbortError'
            );
          }

          if (result.ok) {
            const uniqueName = resolveUniqueClipName(
              result.clip.name,
              animations.clipMap
            );
            result.clip.name = uniqueName;
            animations.clips.push(result.clip);
            animations.clipMap[uniqueName] = result.clip;
            if (!animations.defaultClipName) {
              animations.defaultClipName = uniqueName;
            }
            if (motionOptions.autoPlay !== false) {
              playClip(uniqueName, motionOptions.fadeSeconds ?? 0.35);
            }
          }
          return result;
        } finally {
          callerSignal?.removeEventListener('abort', onCallerAbort);
          if (activeMotionController === controller) {
            activeMotionController = null;
          }
        }
      };

      const suggestIdea = async (
        ideaOptions: Omit<MotionIdeaOptions, 'ai'> = {}
      ): Promise<MotionIdeaResult> => {
        if (disposed) {
          throw new DOMException(
            'AutoRigResult has been disposed.',
            'AbortError'
          );
        }
        activeIdeaController?.abort();
        const genId = ++ideaGenerationId;
        const controller = new AbortController();
        activeIdeaController = controller;

        const callerSignal = ideaOptions.signal;
        const onCallerAbort = () => controller.abort();
        if (callerSignal?.aborted) {
          controller.abort();
        } else {
          callerSignal?.addEventListener('abort', onCallerAbort, {once: true});
        }

        try {
          const result = await this.suggestMotionIdea(ai, rig, {
            ...ideaOptions,
            apiKey: ideaOptions.apiKey ?? options.apiKey,
            apiEndpoint: ideaOptions.apiEndpoint ?? options.apiEndpoint,
            signal: controller.signal,
          });
          if (
            disposed ||
            controller.signal.aborted ||
            genId !== ideaGenerationId
          ) {
            throw new DOMException(
              'Motion idea request was cancelled or superseded.',
              'AbortError'
            );
          }
          return result;
        } finally {
          callerSignal?.removeEventListener('abort', onCallerAbort);
          if (activeIdeaController === controller) {
            activeIdeaController = null;
          }
        }
      };

      const resetToBindPose = (): void => {
        if (disposed) return;
        mixer.stopAllAction();
        activeAction = null;
        rig.skeleton.pose();
        rig.rootGroup.updateMatrixWorld(true);
        xrayOverlay?.update();
      };

      const update = (deltaSeconds: number): void => {
        if (disposed) return;
        mixer.update(deltaSeconds);
        if (xrayOverlay && xrayOverlay.group.visible) {
          xrayOverlay.update();
        }
      };

      if (options.initialMotionPrompt?.trim()) {
        emit({
          stage: 'animating',
          progress: 0.92,
          message: `Synthesizing "${options.initialMotionPrompt.trim()}" via ${visionModel}...`,
        });
        const linked = linkAbortSignals(
          signal,
          options.initialMotionOptions?.signal
        );
        try {
          await generateMotion(options.initialMotionPrompt.trim(), {
            ...options.initialMotionOptions,
            signal: linked.signal,
          });
        } finally {
          linked.cleanup();
        }
        checkAborted(signal);
      }

      emit({
        stage: 'complete',
        progress: 1.0,
        message: `Rigged (${rig.bones.length} bones, ${rig.diagnostics.skinningMs} ms)`,
      });

      return {
        skeletonData,
        rig,
        animations,
        mixer,
        xrayOverlay,
        referenceImages,
        playClip,
        generateMotion,
        suggestMotionIdea: suggestIdea,
        resetToBindPose,
        update,
        dispose,
      };
    } catch (err) {
      dispose();
      throw err;
    }
  }
}

/** Convenience wrapper around {@link AutoRigPipeline.rig}. */
export function autoRigGeneratedMesh(
  ai: AI | null,
  sourceObject: THREE.Object3D,
  options: AutoRigOptions = {},
  deps: AutoRigDeps = {}
): Promise<AutoRigResult> {
  return new AutoRigPipeline(deps).rig(ai, sourceObject, options);
}
