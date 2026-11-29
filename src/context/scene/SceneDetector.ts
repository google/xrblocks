import * as THREE from 'three';

import {XRDeviceCamera} from '../../camera/XRDeviceCamera';
import {ScreenshotSynthesizer} from '../../core/components/ScreenshotSynthesizer';
import {SimulationTimer} from '../../core/components/SimulationTimer';
import {Script} from '../../core/Script';
import {Interaction} from '../../interaction/Interaction';
import {ContextOptions} from '../ContextOptions';
import {
  buildSemanticTree,
  SemanticTreeInternal,
} from './semantic-tree/SemanticTreeBuilder';
import {SemanticIdRegistry} from '../shared/SemanticIdRegistry';
import {
  SemanticTree,
  SetOfMarkContext,
  VisibleObjectsContext,
} from '../shared/SemanticTypes';
import {createSetOfMarkContext} from './som/SetOfMarkBuilder';
import {createVisibleObjectsContext} from './visible-objects/VisibleObjectsBuilder';

type RequestSnapshot = {
  semanticInternal?: SemanticTreeInternal;
  visibleObjects?: VisibleObjectsContext;
  som?: SetOfMarkContext;
};

type CapturedCameraFrame = {
  projectionMatrix: THREE.Matrix4;
  matrixWorldInverse: THREE.Matrix4;
  semanticInternal: SemanticTreeInternal;
  visibleObjects: VisibleObjectsContext;
};

type SceneDetectorLifecycleState =
  | {kind: 'uninitialized'}
  | {
      kind: 'ready';
      generation: number;
      inFlight: Map<string, Promise<SceneContextDetectionResult>>;
      continuousPromise: Promise<SemanticTree> | null;
      latestSemanticInternal: SemanticTreeInternal | null;
    }
  | {kind: 'disposed'};

export type SceneContextDetectionOptions = {
  semanticTree?: boolean;
  visibleObjects?: boolean;
  setOfMark?: boolean;
};

export type SceneContextDetectionResult = {
  semanticTree?: SemanticTree;
  visibleObjects?: VisibleObjectsContext;
  setOfMark?: SetOfMarkContext;
};

export class SceneDetector extends Script {
  private static readonly dependencies = {
    options: ContextOptions,
    scene: THREE.Scene,
    camera: THREE.Camera,
    screenshotSynthesizer: ScreenshotSynthesizer,
    simulationTimer: SimulationTimer,
    interaction: Interaction,
  };

  private options!: ContextOptions;
  private scene!: THREE.Scene;
  private camera!: THREE.Camera;
  private screenshotSynthesizer!: ScreenshotSynthesizer;
  private simulationTimer?: SimulationTimer;
  private interaction?: Interaction;
  private deviceCamera?: XRDeviceCamera;
  private registry = new SemanticIdRegistry();
  private activeClients = new Set<object>();
  private lastContinuousDetectionStartedAtMs = -Infinity;
  private generation = 0;
  private state: SceneDetectorLifecycleState = {kind: 'uninitialized'};

  /**
   * The latest semantic tree produced by scene context detection.
   */
  public tree: SemanticTree | null = null;

  /**
   * The latest semantic tree annotated with user-view visibility.
   */
  public visibleObjects: VisibleObjectsContext | null = null;

  /**
   * The latest Set-of-Mark context image and label mapping.
   */
  public setOfMark: SetOfMarkContext | null = null;

  init({
    options,
    scene,
    camera,
    screenshotSynthesizer,
    simulationTimer,
    interaction,
    deviceCamera,
  }: {
    options: ContextOptions;
    scene: THREE.Scene;
    camera: THREE.Camera;
    screenshotSynthesizer: ScreenshotSynthesizer;
    simulationTimer?: SimulationTimer;
    interaction?: Interaction;
    deviceCamera?: XRDeviceCamera;
  }) {
    this.options = options;
    this.scene = scene;
    this.camera = camera;
    this.screenshotSynthesizer = screenshotSynthesizer;
    this.simulationTimer = simulationTimer;
    this.interaction = interaction;
    this.deviceCamera = deviceCamera ?? this.deviceCamera;
    this.state = {
      kind: 'ready',
      generation: ++this.generation,
      inFlight: new Map(),
      continuousPromise: null,
      latestSemanticInternal: null,
    };
  }

  setDeviceCamera(deviceCamera: XRDeviceCamera | undefined) {
    this.deviceCamera = deviceCamera;
  }

  resolveNodeObject(nodeId: string): THREE.Object3D | undefined {
    if (this.state.kind !== 'ready') {
      return undefined;
    }
    return this.state.latestSemanticInternal?.nodeObjects.get(nodeId);
  }

  start(client: object): void {
    if (this.state.kind !== 'ready') {
      return;
    }
    if (!this.options.enabled || !this.options.scene.enabled) {
      console.warn(
        'Cannot start scene context detection: scene context is not enabled.'
      );
      return;
    }
    if (this.activeClients.has(client)) {
      return;
    }
    this.activeClients.add(client);
    if (this.activeClients.size === 1) {
      this.triggerContinuousDetection();
    }
  }

  stop(client: object): void {
    this.activeClients.delete(client);
  }

  override update() {
    if (!this.shouldRunContinuous()) {
      return;
    }
    this.triggerContinuousDetection();
  }

  shouldRunContinuous(now = performance.now()) {
    if (
      this.state.kind !== 'ready' ||
      this.activeClients.size === 0 ||
      this.state.continuousPromise !== null
    ) {
      return false;
    }

    const pollingIntervalMs = this.options.scene.pollingIntervalMs;
    if (
      pollingIntervalMs > 0 &&
      now - this.lastContinuousDetectionStartedAtMs < pollingIntervalMs
    ) {
      return false;
    }

    return true;
  }

  runDetection(): Promise<SemanticTree> {
    const readyState = this.assertReadyState();
    if (readyState instanceof Error) {
      return Promise.reject(readyState);
    }
    if (this.activeClients.size > 0) {
      return this.runContinuousDetection();
    }
    return this.runContextDetection({
      semanticTree: true,
    }).then((result) => result.semanticTree!);
  }

  runVisibleObjectsDetection(): Promise<VisibleObjectsContext> {
    const readyState = this.assertReadyState();
    if (readyState instanceof Error) {
      return Promise.reject(readyState);
    }
    return this.runContextDetection({
      semanticTree: false,
      visibleObjects: true,
    }).then((result) => result.visibleObjects!);
  }

  runSetOfMarkDetection(): Promise<SetOfMarkContext> {
    const readyState = this.assertReadyState();
    if (readyState instanceof Error) {
      return Promise.reject(readyState);
    }
    return this.runContextDetection({
      semanticTree: false,
      visibleObjects: true,
      setOfMark: true,
    }).then((result) => result.setOfMark!);
  }

  runContextDetection(
    options: SceneContextDetectionOptions = {
      semanticTree: true,
      visibleObjects: true,
      setOfMark: true,
    }
  ): Promise<SceneContextDetectionResult> {
    const readyState = this.assertReadyState();
    if (readyState instanceof Error) {
      return Promise.reject(readyState);
    }

    const request: Required<SceneContextDetectionOptions> = {
      semanticTree: options.semanticTree !== false,
      visibleObjects: options.visibleObjects === true,
      setOfMark: options.setOfMark === true,
    };
    const requestKey = `${Number(request.semanticTree)}:${Number(request.visibleObjects)}:${Number(request.setOfMark)}`;
    const existing = readyState.inFlight.get(requestKey);
    if (existing) {
      return existing;
    }

    const generation = readyState.generation;
    const snapshot: RequestSnapshot = {};
    const promise = this.detectSceneContext(
      request,
      snapshot,
      generation
    ).finally(() => {
      if (
        this.state.kind === 'ready' &&
        this.state.generation === generation &&
        this.state.inFlight.get(requestKey) === promise
      ) {
        this.state.inFlight.delete(requestKey);
      }
    });
    readyState.inFlight.set(requestKey, promise);
    return promise;
  }

  private triggerContinuousDetection() {
    this.runContinuousDetection().catch((error: unknown) => {
      if (this.state.kind === 'ready') {
        console.warn('Continuous scene context detection failed:', error);
      }
    });
  }

  private runContinuousDetection(): Promise<SemanticTree> {
    const readyState = this.assertReadyState();
    if (readyState instanceof Error) {
      return Promise.reject(readyState);
    }
    if (readyState.continuousPromise) {
      return readyState.continuousPromise;
    }

    const generation = readyState.generation;
    this.lastContinuousDetectionStartedAtMs = performance.now();
    const promise = this.runContextDetection({
      semanticTree: true,
      visibleObjects: this.options.scene.visibleObjects.enabled,
      setOfMark: this.options.scene.som.enabled,
    })
      .then((result) => {
        this.assertActiveGeneration(generation);
        const tree = result.semanticTree!;
        this.tree = tree;
        return tree;
      })
      .finally(() => {
        if (
          this.state.kind === 'ready' &&
          this.state.generation === generation &&
          this.state.continuousPromise === promise
        ) {
          this.state.continuousPromise = null;
        }
      });
    readyState.continuousPromise = promise;
    return promise;
  }

  private assertReadyState() {
    if (this.state.kind === 'disposed') {
      return new Error('SceneDetector has been disposed');
    }
    if (this.state.kind === 'uninitialized') {
      return new Error('SceneDetector has not been initialized');
    }
    return this.state;
  }

  private assertActiveGeneration(generation: number) {
    if (this.state.kind !== 'ready' || this.state.generation !== generation) {
      throw new Error('SceneDetector has been disposed');
    }
    return this.state;
  }

  private async detectSceneContext(
    options: Required<SceneContextDetectionOptions>,
    snapshot: RequestSnapshot,
    generation: number
  ): Promise<SceneContextDetectionResult> {
    this.assertActiveGeneration(generation);

    const result: SceneContextDetectionResult = {};
    if (options.semanticTree) {
      result.semanticTree = await this.getSemanticTree(snapshot, generation);
      this.assertActiveGeneration(generation);
      this.tree = result.semanticTree;
    }
    if (options.setOfMark) {
      result.setOfMark = await this.getSetOfMarkContext(snapshot, generation);
      this.assertActiveGeneration(generation);
      if (options.visibleObjects) {
        result.visibleObjects = snapshot.visibleObjects;
      }
    } else if (options.visibleObjects) {
      result.visibleObjects = await this.getVisibleObjectsContext(
        snapshot,
        generation
      );
      this.assertActiveGeneration(generation);
    }
    return result;
  }

  private buildRequestSemanticInternal(): SemanticTreeInternal {
    return buildSemanticTree({
      scene: this.scene,
      registry: this.registry,
      capturedAt: this.getCaptureTimeMs(),
      interaction: this.interaction,
    });
  }

  private async getSemanticTree(
    snapshot: RequestSnapshot,
    generation: number
  ): Promise<SemanticTree> {
    const semanticInternal = await this.ensureSemanticInternal(
      snapshot,
      generation
    );
    return semanticInternal.tree;
  }

  private async ensureSemanticInternal(
    snapshot: RequestSnapshot,
    generation: number
  ): Promise<SemanticTreeInternal> {
    if (snapshot.semanticInternal) {
      return snapshot.semanticInternal;
    }
    await Promise.resolve();
    const readyState = this.assertActiveGeneration(generation);
    const semanticInternal = this.buildRequestSemanticInternal();
    snapshot.semanticInternal = semanticInternal;
    readyState.latestSemanticInternal = semanticInternal;
    return semanticInternal;
  }

  private async getVisibleObjectsContext(
    snapshot: RequestSnapshot,
    generation: number,
    camera = this.camera
  ): Promise<VisibleObjectsContext> {
    const semanticInternal = await this.ensureSemanticInternal(
      snapshot,
      generation
    );
    if (!snapshot.visibleObjects) {
      snapshot.visibleObjects = createVisibleObjectsContext({
        scene: this.scene,
        camera,
        semanticTree: semanticInternal,
        occlusionOpacityThreshold:
          this.options.scene.visibleObjects.occlusionOpacityThreshold,
      });
    }
    this.assertActiveGeneration(generation);
    this.visibleObjects = snapshot.visibleObjects;
    return snapshot.visibleObjects;
  }

  private captureCameraFrame(): CapturedCameraFrame {
    const camera = this.camera;
    camera.updateMatrixWorld(true);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const projectionMatrix = camera.projectionMatrix.clone();
    const matrixWorldInverse = camera.matrixWorldInverse.clone();
    const semanticInternal = this.buildRequestSemanticInternal();
    const visibleObjects = createVisibleObjectsContext({
      scene: this.scene,
      camera,
      semanticTree: semanticInternal,
      occlusionOpacityThreshold:
        this.options.scene.visibleObjects.occlusionOpacityThreshold,
    });
    return {
      projectionMatrix,
      matrixWorldInverse,
      semanticInternal,
      visibleObjects,
    };
  }

  private async getSetOfMarkContext(
    snapshot: RequestSnapshot,
    generation: number
  ): Promise<SetOfMarkContext> {
    if (snapshot.som) {
      return snapshot.som;
    }
    this.assertActiveGeneration(generation);

    // Capture the camera projection, view matrix, and visible objects at the
    // exact frame the screenshot renders so 2D marks align with the image even
    // if the camera moves between requesting and rendering the frame.
    let capturedFrame: CapturedCameraFrame | null = null;
    const overlayOnCamera = this.deviceCamera?.loaded === true;
    const screenshot = await this.screenshotSynthesizer.getScreenshot(
      overlayOnCamera,
      {
        onCapture: () => {
          if (
            this.state.kind === 'ready' &&
            this.state.generation === generation
          ) {
            capturedFrame = this.captureCameraFrame();
          }
        },
      }
    );
    const readyState = this.assertActiveGeneration(generation);

    // Fallback for mocked ScreenshotSynthesizer implementations that do not
    // invoke `options.onCapture`.
    const frame: CapturedCameraFrame =
      capturedFrame ?? this.captureCameraFrame();
    snapshot.semanticInternal = frame.semanticInternal;
    snapshot.visibleObjects = frame.visibleObjects;
    readyState.latestSemanticInternal = frame.semanticInternal;
    this.visibleObjects = frame.visibleObjects;

    const som = await createSetOfMarkContext({
      tree: frame.visibleObjects,
      image: screenshot,
      nodeObjects: frame.semanticInternal.nodeObjects,
      registry: this.registry,
      projectionMatrix: frame.projectionMatrix,
      matrixWorldInverse: frame.matrixWorldInverse,
    });
    this.assertActiveGeneration(generation);
    snapshot.som = som;
    this.setOfMark = som;
    return som;
  }

  override dispose() {
    if (this.state.kind === 'disposed') {
      return;
    }
    this.state = {kind: 'disposed'};
    this.generation++;
    this.activeClients.clear();
    this.tree = null;
    this.visibleObjects = null;
    this.setOfMark = null;
  }

  private getCaptureTimeMs() {
    return this.simulationTimer?.getElapsedMs() ?? performance.now();
  }
}
