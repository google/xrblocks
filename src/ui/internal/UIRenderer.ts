import * as THREE from 'three';

import {
  isWebGPURenderer,
  type SupportedRenderer,
} from '../../core/RendererTypes';
import type {Interaction} from '../../interaction/Interaction';
import {getSemanticControl} from '../../interaction/SemanticControl';
import {updatePanelBackfaceVisibility} from './PanelBackfaceVisibility';
import {ensureWebGPUUIMaterials} from './PanelMaterialFactory';
import {closeDropdownsOutside} from '../components/UIDropdown';
import {registerUIValidator, ui} from '../UI';
import {collectUIRoots, getUIElementKind, type UIElement} from '../UIElement';
import type {
  CursorFlags,
  UIBackend,
  UIBackendModule,
  UIHitMapping,
  UIMount,
} from './UIBackend';
import {
  createUIValidationReport,
  type UIValidationIssue,
  type UIValidationReport,
} from '../UIValidation';

type MountConnectionState =
  | {
      readonly kind: 'connected';
      unregisterHits: (() => void)[];
      visible: boolean;
      lastMappings?: readonly UIHitMapping[];
      needsHitReregistration: boolean;
    }
  | {
      readonly kind: 'disconnected';
      lastMappings?: readonly UIHitMapping[];
    };

interface MountRecord {
  readonly root: UIElement;
  readonly mount: UIMount;
  state: MountConnectionState;
  order: number;
}

type BackendState =
  | {readonly kind: 'idle'}
  | {
      readonly kind: 'loading';
      readonly generation: number;
      readonly attempt: number;
      readonly promise: Promise<UIBackend>;
    }
  | {readonly kind: 'ready'; readonly backend: UIBackend}
  | {
      readonly kind: 'failed';
      readonly error: unknown;
      readonly attempts: number;
      readonly nextRetryAt: number;
    }
  | {readonly kind: 'disposed'};

const BASE_BACKEND_RETRY_DELAY_MS = 500;
const MAX_BACKEND_RETRY_DELAY_MS = 16_000;

export type UIBackendLoader = () => Promise<UIBackendModule>;

const WARNED_OVERLAY_TRANSFORMS = new WeakSet<UIElement>();
const IDENTITY_MATRIX = new THREE.Matrix4();
const OVERLAY_FORWARD = new THREE.Vector3();
const STALE_UI_LOAD = new Error('Stale UI backend load.');

/** Owns all private UI rendering state for one Core lifecycle. */
export class UIRenderer {
  private readonly privateRoot = new THREE.Group();
  private readonly mounts = new Map<UIElement, MountRecord>();
  private readonly roots: UIElement[] = [];
  private readonly connectedRoots = new Set<UIElement>();
  private readonly viewport = {width: 0, height: 0};
  private backendState: BackendState = {kind: 'idle'};
  private loadGeneration = 0;
  private unregisterValidator?: () => void;
  private renderer?: SupportedRenderer;
  private publicScene?: THREE.Scene;

  constructor(
    private readonly interaction: Interaction,
    private readonly loader: UIBackendLoader = defaultLoader,
    private readonly reportError?: (error: unknown, root: UIElement) => void
  ) {
    this.privateRoot.name = 'XR Blocks private UI';
    this.privateRoot.userData.xrblocksPrivate = true;
    this.interaction.setSelectionFocusHandler((target) => {
      closeDropdownsOutside(target);
      if (this.backendState.kind === 'ready') {
        this.backendState.backend.handlePointerTarget?.(target);
      }
    });
  }

  /** Mounts UI roots already connected when Core initializes. */
  async initialize(
    scene: THREE.Scene,
    renderer: SupportedRenderer
  ): Promise<void> {
    if (this.isDisposed()) return;
    this.publicScene = scene;
    this.renderer = renderer;
    this.unregisterValidator?.();
    this.unregisterValidator = registerUIValidator(this.validate);
    scene.add(this.privateRoot);
    const roots = this.collectConnectedRoots();
    if (roots.length === 0) return;
    let backend: UIBackend;
    try {
      backend = await this.loadBackend(/* forceRetry= */ true);
    } catch (cause) {
      if (cause === STALE_UI_LOAD || this.isDisposed()) {
        return;
      }
      this.unregisterValidator?.();
      this.unregisterValidator = undefined;
      this.privateRoot.removeFromParent();
      this.publicScene = undefined;
      this.renderer = undefined;
      throw new Error(
        'XR Blocks could not load the UI renderer during initialization.',
        {cause}
      );
    }
    const currentRoots = this.collectConnectedRoots();
    for (let order = 0; order < currentRoots.length; order++) {
      this.mount(currentRoots[order], backend, order);
    }
  }

  /** Reconciles public UI and updates current hit geometry. */
  reconcile(deltaSeconds: number, camera: THREE.Camera): void {
    if (!this.publicScene || !this.renderer) return;
    const roots = this.collectConnectedRoots();
    this.connectedRoots.clear();
    for (const root of roots) this.connectedRoots.add(root);
    for (const root of this.mounts.keys()) {
      if (!this.connectedRoots.has(root)) this.disconnect(root);
    }
    for (let order = 0; order < roots.length; order++) {
      const root = roots[order];
      const record = this.mounts.get(root);
      if (record && record.state.kind === 'disconnected') {
        this.reconnect(record);
      }
      if (record && record.order !== order) {
        record.order = order;
      }
    }
    if (roots.length === 0) return;

    const shouldLoadBackend =
      this.backendState.kind === 'idle' ||
      (this.backendState.kind === 'failed' &&
        Date.now() >= this.backendState.nextRetryAt);
    if (shouldLoadBackend) {
      const loadingRoots = [...roots];
      void this.loadBackend().catch((error) => {
        if (error === STALE_UI_LOAD || this.backendState.kind === 'disposed') {
          return;
        }
        if (this.reportError) {
          for (const root of loadingRoots) this.reportError(error, root);
        } else {
          console.error('XR Blocks UI backend failed to load.', error);
        }
      });
      return;
    }
    if (this.backendState.kind !== 'ready') return;
    const backend = this.backendState.backend;
    for (let order = 0; order < roots.length; order++) {
      const root = roots[order];
      if (!this.mounts.has(root)) this.mount(root, backend, order);
    }
    this.reconcileMounts(deltaSeconds, camera);
  }

  /** Presents Interaction state resolved from the current hit geometry. */
  present(): void {
    for (const record of this.mounts.values()) {
      if (record.state.kind !== 'connected') continue;
      record.mount.present(this.presentationStateFor);
    }
  }

  /** Cancels hit mappings and releases one disconnected public root. */
  release(root: UIElement): void {
    this.unmount(root);
  }

  dispose(): void {
    this.interaction.setSelectionFocusHandler();
    const backendState = this.backendState;
    this.loadGeneration++;
    this.backendState = {kind: 'disposed'};
    for (const root of [...this.mounts.keys()]) this.unmount(root);
    if (backendState.kind === 'ready') backendState.backend.dispose();
    this.roots.length = 0;
    this.connectedRoots.clear();
    this.viewport.width = 0;
    this.viewport.height = 0;
    this.unregisterValidator?.();
    this.unregisterValidator = undefined;
    this.privateRoot.removeFromParent();
    this.publicScene = undefined;
    this.renderer = undefined;
  }

  private isDisposed(): boolean {
    return this.backendState.kind === 'disposed';
  }

  private async loadBackend(forceRetry = false): Promise<UIBackend> {
    const state = this.backendState;
    if (state.kind === 'ready') return state.backend;
    if (state.kind === 'loading') return state.promise;
    if (state.kind === 'disposed') throw STALE_UI_LOAD;
    let attempt = 1;
    if (state.kind === 'failed') {
      if (!forceRetry && Date.now() < state.nextRetryAt) {
        throw state.error;
      }
      attempt = state.attempts + 1;
    }

    const generation = ++this.loadGeneration;
    const promise = Promise.resolve().then(() =>
      this.createBackend(generation, attempt)
    );
    this.backendState = {kind: 'loading', generation, attempt, promise};
    return promise;
  }

  private async createBackend(
    generation: number,
    attempt: number
  ): Promise<UIBackend> {
    try {
      const module = await this.loader();
      const backend = module.createUIBackend();
      if (
        this.backendState.kind !== 'loading' ||
        this.backendState.generation !== generation ||
        !this.renderer
      ) {
        backend.dispose();
        throw STALE_UI_LOAD;
      }
      try {
        // Both backends: configureRenderer installs uikit's deterministic
        // transparent sort (reversePainterSortStable + orderInfo); without it
        // coplanar panel/text layers flicker in z-order as panels move.
        if (
          this.renderer instanceof THREE.WebGLRenderer ||
          isWebGPURenderer(this.renderer)
        ) {
          backend.configureRenderer?.(this.renderer);
        }
      } catch (error) {
        backend.dispose();
        throw error;
      }
      this.backendState = {kind: 'ready', backend};
      return backend;
    } catch (error) {
      if (
        error !== STALE_UI_LOAD &&
        this.backendState.kind === 'loading' &&
        this.backendState.generation === generation
      ) {
        const retryDelayMs = Math.min(
          BASE_BACKEND_RETRY_DELAY_MS * 2 ** (attempt - 1),
          MAX_BACKEND_RETRY_DELAY_MS
        );
        this.backendState = {
          kind: 'failed',
          error,
          attempts: attempt,
          nextRetryAt: Date.now() + retryDelayMs,
        };
      }
      throw error;
    }
  }

  private mount(root: UIElement, backend: UIBackend, order: number): void {
    const mount = backend.createMount(root);
    this.privateRoot.add(mount.object);
    this.mounts.set(root, {
      root,
      mount,
      state: {
        kind: 'connected',
        unregisterHits: [],
        visible: effectiveVisible(root),
        needsHitReregistration: false,
      },
      order,
    });
  }

  private disconnect(root: UIElement): void {
    const record = this.mounts.get(root);
    if (!record || record.state.kind !== 'connected') return;
    const {unregisterHits, lastMappings} = record.state;
    record.state = {kind: 'disconnected', lastMappings};
    record.mount.object.visible = false;
    record.mount.setActive?.(false);
    record.mount.invalidateHitMappings?.();
    this.interaction.cancelObject(root, 'removed');
    for (const unregister of unregisterHits) unregister();
  }

  private reconnect(record: MountRecord): void {
    if (record.state.kind !== 'disconnected') return;
    record.mount.invalidateHitMappings?.();
    record.state = {
      kind: 'connected',
      unregisterHits: [],
      visible: effectiveVisible(record.root),
      lastMappings: record.state.lastMappings,
      needsHitReregistration: true,
    };
  }

  private unmount(root: UIElement): void {
    const record = this.mounts.get(root);
    if (!record) return;
    if (record.state.kind === 'connected') {
      for (const unregister of record.state.unregisterHits) unregister();
    }
    record.mount.object.removeFromParent();
    record.mount.dispose();
    this.mounts.delete(root);
  }

  private reconcileMounts(deltaSeconds: number, camera: THREE.Camera): void {
    this.viewport.width = window.innerWidth;
    this.viewport.height = window.innerHeight;
    // A field may have moved out of any root, including a disconnected one.
    for (const record of this.mounts.values()) record.mount.prepareCommit?.();
    for (const record of this.mounts.values()) {
      if (record.state.kind !== 'connected') continue;
      const visible = effectiveVisible(record.root);
      if (record.state.visible && !visible) {
        this.interaction.cancelObject(record.root, 'hidden');
      }
      record.state.visible = visible;
      record.mount.object.visible = visible;
      record.mount.setActive?.(visible);
      syncRootTransform(record.root, record.mount.object, camera);
      const mappings = record.mount.commit(
        ui.theme,
        this.viewport,
        record.order
      );
      const effectiveMappings =
        mappings ??
        (record.state.needsHitReregistration
          ? record.state.lastMappings
          : undefined);
      if (effectiveMappings) {
        for (const unregister of record.state.unregisterHits) unregister();
        record.state.unregisterHits.length = 0;
        const overlay = getUIElementKind(record.root) === 'overlay';
        for (const mapping of effectiveMappings) {
          record.state.unregisterHits.push(this.registerHit(mapping, overlay));
        }
        record.state.lastMappings = effectiveMappings;
        record.state.needsHitReregistration = false;
      }
      record.mount.update(deltaSeconds);
      // Panel back faces are backface-culled (0 px) whenever the camera is in
      // front of the panel; skip those draw calls entirely.
      updatePanelBackfaceVisibility(record.mount.object, camera);
    }
  }

  private readonly cursorPresent: CursorFlags = [false, false];
  private readonly cursorSelecting: CursorFlags = [false, false];
  private readonly presentationState = {
    hovered: false,
    active: false,
    disabled: false,
    cursorPresent: this.cursorPresent,
    cursorSelecting: this.cursorSelecting,
  };

  private presentationStateFor = (
    element: UIElement,
    cursorPoints?: readonly [THREE.Vector3, THREE.Vector3]
  ) => {
    const state = this.presentationState;
    state.hovered = this.interaction.isPointingAt(element);
    state.active = this.interaction.isSelectingAt(element);
    state.disabled = getSemanticControl(element)?.isDisabled() ?? false;
    state.cursorPresent.fill(false);
    state.cursorSelecting.fill(false);
    if (cursorPoints) {
      this.interaction.writeCursorPointsAt(
        element,
        cursorPoints[0],
        cursorPoints[1],
        state.cursorPresent,
        state.cursorSelecting
      );
    }
    return state;
  };

  private registerHit(mapping: UIHitMapping, overlay: boolean): () => void {
    mapping.physical.userData.xrblocksHitOrder = mapping.physical.renderOrder;
    mapping.physical.userData.xrblocksOverlay = overlay;
    return this.interaction.registerHitSurface(
      mapping.physical,
      mapping.logical,
      mapping.options
    );
  }

  /** Reports issues from the latest completed mounted layout. */
  validate = (root?: UIElement): UIValidationReport => {
    if (this.backendState.kind !== 'ready') {
      return createUIValidationReport(false, [
        {
          code: 'not-ready',
          severity: 'error',
          element: root,
          message: 'The UI renderer has not completed a layout.',
        },
      ]);
    }
    const records = root
      ? [this.mounts.get(root)].filter(
          (record): record is MountRecord => record?.state.kind === 'connected'
        )
      : [...this.mounts.values()].filter(
          (record) => record.state.kind === 'connected'
        );
    if (root && records.length === 0) {
      return createUIValidationReport(true, [
        {
          code: 'not-mounted',
          severity: 'error',
          element: root,
          message: `${root.name} is not a mounted UI root.`,
        },
      ]);
    }
    const issues: UIValidationIssue[] = [];
    for (const record of records) issues.push(...record.mount.validate());
    return createUIValidationReport(true, issues);
  };

  private collectConnectedRoots(): readonly UIElement[] {
    collectUIRoots(this.roots);
    const scene = this.publicScene;
    if (!scene) {
      this.roots.length = 0;
      return this.roots;
    }
    let connectedCount = 0;
    for (const root of this.roots) {
      if (isDescendantOf(root, scene)) {
        this.roots[connectedCount++] = root;
      }
    }
    this.roots.length = connectedCount;
    return this.roots;
  }
}

function effectiveVisible(object: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (!current.visible) return false;
    current = current.parent;
  }
  return true;
}

function isDescendantOf(object: THREE.Object3D, ancestor: THREE.Object3D) {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

function syncRootTransform(
  root: UIElement,
  renderRoot: THREE.Object3D,
  camera?: THREE.Camera
): void {
  if (getUIElementKind(root) === 'overlay') {
    root.updateWorldMatrix(true, false);
    if (!root.matrixWorld.equals(IDENTITY_MATRIX)) {
      if (!WARNED_OVERLAY_TRANSFORMS.has(root)) {
        WARNED_OVERLAY_TRANSFORMS.add(root);
        console.warn('UIOverlay ignores Object3D transforms.');
      }
    }
    if (camera) {
      camera.getWorldPosition(renderRoot.position);
      camera.getWorldQuaternion(renderRoot.quaternion);
      renderRoot.position.add(
        OVERLAY_FORWARD.set(0, 0, -1).applyQuaternion(renderRoot.quaternion)
      );
    }
    renderRoot.scale.setScalar(0.001);
    return;
  }
  root.updateWorldMatrix(true, false);
  renderRoot.matrix.copy(root.matrixWorld);
  renderRoot.matrixAutoUpdate = false;
  renderRoot.matrixWorldNeedsUpdate = true;
}

async function defaultLoader(): Promise<UIBackendModule> {
  await ensureWebGPUUIMaterials();
  return import('./UIKitBackend.js');
}
