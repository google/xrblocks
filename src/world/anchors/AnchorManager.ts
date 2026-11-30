import {XRReferenceSpaceCache} from '../../core/components/XRReferenceSpaceCache';
import {
  RendererHolder,
  type WebGLOrWebGPURenderer,
} from '../../core/RendererTypes';
import {Script} from '../../core/Script';
import {WorldOptions} from '../WorldOptions';

import {anchorCapability} from './AnchorCapability';
import {AnchorStore} from './AnchorStore';
import {LocalStorageAnchorStore} from './LocalStorageAnchorStore';
import {SimulatorAnchor} from './SimulatorAnchor';
import {
  AnchorCapability,
  AnchorRecord,
  AnchorRestoreResult,
} from './AnchorTypes';

/** An anchor currently held by the manager. */
export interface TrackedAnchor {
  /** Stable id for this anchor within the session. */
  id: string;
  /** Caller-supplied label, carried through persistence. */
  label: string;
  /** The underlying WebXR anchor. */
  anchor: XRAnchor;
  /** Persistent handle, once one has been requested successfully. */
  uuid?: string;
}

/** Listener notified when tracked anchors are deleted, pruned, or cleared. */
export type AnchorInvalidatedListener = (ids: readonly string[]) => void;

type AnchorSessionState =
  | {kind: 'no-session'; generation: number}
  | {kind: 'session-active'; generation: number; session?: XRSession}
  | {kind: 'disposed'; generation: number};

let nextAnchorId = 0;

/**
 * Mints a handle for a simulated anchor.
 *
 * Deliberately not the anchor's id: that counter restarts whenever the page
 * loads, so a fresh anchor would eventually be handed an id a stored record
 * already used, and saving it would overwrite that record.
 *
 * @returns A handle that will not collide with an existing one.
 */
function simulatedHandle(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `sim-${uuid}`;
  // randomUUID needs a secure context, which a plain http dev server is not.
  return `sim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Creates and tracks spatial anchors, and restores previously saved ones.
 *
 * Anchors let content stay attached to a real place as the platform refines
 * its understanding of the room. With persistence enabled, handles are saved
 * so the same content can be recovered in a later session.
 *
 * Every anchor API this uses is optional in WebXR, so the manager degrades
 * quietly: on a platform without anchors, creation returns `null` and nothing
 * throws.
 */
export class AnchorManager extends Script {
  static dependencies = {
    options: WorldOptions,
    rendererHolder: RendererHolder,
    xrReferenceSpaceCache: XRReferenceSpaceCache,
  };

  /** What the current platform supports; refreshed each frame. */
  capability: AnchorCapability = 'unsupported';

  /**
   * The most recent failure, or null.
   *
   * Exposed rather than only logged so callers can surface anchor problems in
   * their own UI instead of leaving the user with silently missing content.
   */
  lastError: unknown = null;

  private readonly anchors = new Map<string, TrackedAnchor>();
  private readonly restoreInFlight = new Map<
    string,
    Promise<AnchorRestoreResult>
  >();
  private readonly invalidatedListeners = new Set<AnchorInvalidatedListener>();
  private sessionState: AnchorSessionState = {
    kind: 'no-session',
    generation: 0,
  };
  private store?: AnchorStore;
  private options!: WorldOptions;
  private renderer?: WebGLOrWebGPURenderer;
  private referenceSpaceCache?: XRReferenceSpaceCache;
  private warnedUnsupported = false;
  private warnedSpaceDowngrade = false;
  private readonly pendingCreates: Array<{
    pose: XRRigidTransform;
    label: string;
    poseSpace: XRSpace | XRReferenceSpaceType | null;
    anchorSpace: XRSpace | XRReferenceSpaceType;
    resolve: (value: TrackedAnchor | null) => void;
    retried: boolean;
  }> = [];

  /**
   * @param store - Storage for persistent handles. Defaults to local storage,
   *     configured from options during {@link AnchorManager.init}.
   */
  constructor(private readonly injectedStore?: AnchorStore) {
    super();
  }

  /**
   * Initializes the manager.
   * @param dependencies - Resolved dependencies: the world options carrying
   *     the anchor settings, and the renderer supplying the reference space
   *     that anchor poses are expressed against.
   */
  override init({
    options,
    rendererHolder,
    xrReferenceSpaceCache,
  }: {
    options: WorldOptions;
    rendererHolder?: RendererHolder;
    xrReferenceSpaceCache?: XRReferenceSpaceCache;
  }) {
    this.options = options;
    this.renderer = rendererHolder?.renderer;
    this.referenceSpaceCache = xrReferenceSpaceCache;
    this.sessionState = {
      kind: 'no-session',
      generation: this.sessionState.generation + 1,
    };
    this.store =
      this.injectedStore ??
      new LocalStorageAnchorStore(
        options.anchors.storageKey,
        options.anchors.maxStoredAnchors
      );
  }

  /**
   * Subscribes to anchor invalidation notifications (deletion, platform
   * pruning, session end, or manager disposal).
   *
   * @param listener - Invoked with the ids of anchors that are no longer tracked.
   * @returns Unsubscribe function.
   */
  onAnchorsInvalidated(listener: AnchorInvalidatedListener): () => void {
    this.invalidatedListeners.add(listener);
    return () => {
      this.invalidatedListeners.delete(listener);
    };
  }

  /**
   * Marks a new WebXR session as active.
   * @param session - The started XR session, if available.
   */
  override onXRSessionStarted(session?: XRSession): void {
    if (this.sessionState.kind === 'disposed') return;
    if (
      this.sessionState.kind === 'session-active' &&
      session &&
      this.sessionState.session === session
    ) {
      return;
    }
    this.clearLiveSessionState();
    this.sessionState = {
      kind: 'session-active',
      generation: this.sessionState.generation + 1,
      session,
    };
  }

  /**
   * Refreshes platform capability and drops anchors the platform has released.
   * @param _time - Frame timestamp, unused.
   * @param frame - The current XR frame.
   */
  override update(_time?: number, frame?: XRFrame) {
    if (this.sessionState.kind === 'disposed') return;
    if (!frame) {
      // Outside an immersive session there is no XRFrame at all, so waiting
      // for one would leave the fallback permanently inert on desktop.
      if (this.options?.anchors.simulatorFallback) {
        this.capability = 'simulated';
      }
      return;
    }
    if (this.sessionState.kind !== 'session-active') {
      this.sessionState = {
        kind: 'session-active',
        generation: this.sessionState.generation + 1,
        session: frame.session,
      };
    } else if (
      this.sessionState.session &&
      this.sessionState.session !== frame.session
    ) {
      this.clearLiveSessionState();
      this.sessionState = {
        kind: 'session-active',
        generation: this.sessionState.generation + 1,
        session: frame.session,
      };
    } else if (!this.sessionState.session) {
      this.sessionState = {
        kind: 'session-active',
        generation: this.sessionState.generation,
        session: frame.session,
      };
    }
    const probed = anchorCapability(frame.session, frame);
    this.capability =
      probed === 'unsupported' && this.options?.anchors.simulatorFallback
        ? 'simulated'
        : probed;
    if (this.capability === 'unsupported') {
      if (!this.warnedUnsupported) {
        this.warnedUnsupported = true;
        console.warn(
          '[anchors] this platform does not support anchors; content will ' +
            'not stay pinned across sessions'
        );
      }
      return;
    }
    this.pruneUntracked(frame);
    this.flushPendingCreates(frame);
  }

  /**
   * Releases everything belonging to a session that has ended.
   *
   * Anchors do not survive their session, so keeping them would leave dead
   * handles that later restores would treat as already restored. Saved records
   * are untouched, since restoring them is the entire point.
   */
  override onXRSessionEnded(): void {
    if (this.sessionState.kind === 'disposed') return;
    if (
      this.sessionState.kind === 'no-session' &&
      this.anchors.size === 0 &&
      this.pendingCreates.length === 0 &&
      this.restoreInFlight.size === 0
    ) {
      return;
    }
    this.sessionState = {
      kind: 'no-session',
      generation: this.sessionState.generation + 1,
    };
    this.capability = this.options?.anchors.simulatorFallback
      ? 'simulated'
      : 'unsupported';
    this.warnedSpaceDowngrade = false;
    this.clearLiveSessionState();
  }

  /**
   * Creates an anchor at a pose.
   *
   * @param pose - Pose for the new anchor.
   * @param label - Label carried through persistence.
   * @param poseSpace - Space the pose is expressed in. Defaults to the frame's reference space.
   * @param anchorSpace - Space to anchor against. Defaults to 'bounded-floor'.
   * @returns The tracked anchor, or null when it could not be created.
   */
  async create(
    pose: XRRigidTransform,
    label: string,
    poseSpace: XRSpace | XRReferenceSpaceType | null = null,
    anchorSpace: XRSpace | XRReferenceSpaceType = 'bounded-floor'
  ): Promise<TrackedAnchor | null> {
    if (this.sessionState.kind === 'disposed') return null;
    if (this.capability === 'simulated') {
      return this.createSimulated(pose, label);
    }
    // Queueing on a platform that cannot make anchors would leave the caller
    // awaiting a promise that never settles, since update() bails before the
    // flush when support is missing.
    if (this.capability === 'unsupported') return null;
    if (this.sessionState.kind !== 'session-active') return null;
    const frame = this.renderer?.xr.getFrame();
    // three.js clears its frame at the end of the animation callback, so there
    // is no live frame during a click handler, which is where apps actually
    // drop anchors from. Queue rather than refuse, and let the next frame do
    // the work.
    if (!frame) {
      return this.queueCreate(pose, label, poseSpace, anchorSpace, false);
    }
    if (typeof frame.createAnchor !== 'function') return null;
    return this.createResolved(
      frame,
      pose,
      label,
      poseSpace,
      anchorSpace,
      false
    );
  }

  /**
   * Holds a creation request until a frame is live.
   *
   * @param pose - Pose for the new anchor.
   * @param label - Label carried through persistence.
   * @param poseSpace - Space the pose is expressed in.
   * @param anchorSpace - Space to anchor against.
   * @param retried - Whether this request has already been requeued once.
   * @returns The tracked anchor once a frame arrives, or null.
   */
  private queueCreate(
    pose: XRRigidTransform,
    label: string,
    poseSpace: XRSpace | XRReferenceSpaceType | null,
    anchorSpace: XRSpace | XRReferenceSpaceType,
    retried: boolean
  ): Promise<TrackedAnchor | null> {
    if (this.sessionState.kind !== 'session-active') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this.pendingCreates.push({
        pose,
        label,
        poseSpace,
        anchorSpace,
        resolve,
        retried,
      });
    });
  }

  /**
   * Resolves spaces against a live frame and creates the anchor.
   *
   * @param frame - A frame known to be active.
   * @param pose - Pose for the new anchor.
   * @param label - Label carried through persistence.
   * @param poseSpace - Space the pose is expressed in.
   * @param anchorSpace - Space to anchor against.
   * @param retried - Whether this request has already been requeued once.
   * @returns The tracked anchor, or null when it could not be created.
   */
  private async createResolved(
    frame: XRFrame,
    pose: XRRigidTransform,
    label: string,
    poseSpace: XRSpace | XRReferenceSpaceType | null,
    anchorSpace: XRSpace | XRReferenceSpaceType,
    retried: boolean
  ): Promise<TrackedAnchor | null> {
    if (this.sessionState.kind !== 'session-active') return null;
    const generation = this.sessionState.generation;

    // Anchoring against a space the platform did not grant is not a reason to
    // refuse. bounded-floor needs a configured play space and is absent on
    // plenty of hardware, so fall back to the space the scene is drawn in and
    // say so once, rather than placing nothing at all.
    let targetSpace = this.resolveSpace(anchorSpace);
    if (!targetSpace) {
      targetSpace = this.referenceSpace();
      this.warnSpaceDowngrade(anchorSpace);
    }
    if (!targetSpace) {
      console.warn('[anchors] no reference space available; cannot anchor');
      return null;
    }

    // A named pose space is different: the caller is asserting what the pose
    // means, so guessing another one would put the anchor somewhere else
    // entirely. Only the unspecified default falls back.
    const sourceSpace = this.resolveSpace(poseSpace);
    if (!sourceSpace) {
      console.warn(
        '[anchors] source poseSpace could not be resolved:',
        poseSpace
      );
      return null;
    }

    let targetPose: XRRigidTransform | null = pose;
    if (sourceSpace !== targetSpace) {
      if (!this.referenceSpaceCache) {
        // Using the pose unconverted here would silently misplace the anchor.
        console.warn('[anchors] no reference space cache; cannot convert pose');
        return null;
      }
      targetPose = this.referenceSpaceCache.convertPose(
        pose,
        sourceSpace,
        targetSpace,
        frame
      );
    }
    if (!targetPose) {
      console.warn(
        '[anchors] could not convert pose to anchor space',
        pose,
        sourceSpace,
        targetSpace
      );
      return null;
    }

    const immediate = await this.createOnFrame(
      frame,
      targetPose,
      label,
      targetSpace,
      generation
    );
    if (immediate || retried) return immediate;
    if (
      this.sessionState.kind !== 'session-active' ||
      this.sessionState.generation !== generation
    ) {
      return null;
    }

    // Only a rejected createAnchor reaches here, and the usual cause is a
    // frame that went inactive mid-call. Retry exactly once on the next live
    // frame rather than looping.
    return this.queueCreate(targetPose, label, targetSpace, targetSpace, true);
  }

  /**
   * Resolves a space request to a live XRSpace.
   *
   * @param request - A space, a reference space name, or null for the space
   *     the scene is currently drawn in.
   * @returns The space, or undefined when the platform has no such space.
   */
  private resolveSpace(
    request: XRSpace | XRReferenceSpaceType | null
  ): XRSpace | undefined {
    if (request === null) return this.referenceSpace();
    if (typeof request !== 'string') return request;
    return this.referenceSpaceCache?.getCached(request);
  }

  /**
   * Says once per session that a requested anchor space was unavailable.
   *
   * @param requested - The space that could not be resolved.
   */
  private warnSpaceDowngrade(requested: XRSpace | XRReferenceSpaceType): void {
    if (this.warnedSpaceDowngrade) return;
    this.warnedSpaceDowngrade = true;
    console.warn(
      `[anchors] ${String(requested)} is unavailable; anchoring against the ` +
        'scene reference space instead'
    );
  }

  /**
   * Runs queued creations against a live frame.
   *
   * Every queued creation invokes `frame.createAnchor` synchronously during
   * this frame callback before any `await`, because WebXR `XRFrame` objects
   * become inactive as soon as the synchronous rAF callback yields.
   *
   * @param frame - The frame currently being rendered.
   */
  private flushPendingCreates(frame: XRFrame): void {
    if (this.pendingCreates.length === 0) return;
    if (typeof frame.createAnchor !== 'function') {
      // The platform cannot make anchors at all, so waiting for a better frame
      // would leave every caller hanging on a promise that never settles.
      for (const pending of this.pendingCreates.splice(0)) {
        pending.resolve(null);
      }
      return;
    }
    const queue = this.pendingCreates.splice(0);
    for (const pending of queue) {
      void this.createResolved(
        frame,
        pending.pose,
        pending.label,
        pending.poseSpace,
        pending.anchorSpace,
        pending.retried
      ).then(pending.resolve, () => pending.resolve(null));
    }
  }

  /**
   * Creates an anchor on a frame known to be active.
   * @param frame - The frame currently being rendered.
   * @param pose - Pose for the new anchor.
   * @param label - Label carried through persistence.
   * @param space - Space the pose is expressed in.
   * @param generation - Session generation captured before the async call.
   * @returns The tracked anchor, or null when it could not be created.
   */
  private async createOnFrame(
    frame: XRFrame,
    pose: XRRigidTransform,
    label: string,
    space: XRSpace,
    generation: number
  ): Promise<TrackedAnchor | null> {
    // The retry path may be handed a different frame from the one create()
    // checked, so verify support here rather than relying on the caller.
    if (typeof frame.createAnchor !== 'function') return null;
    try {
      const anchor = await frame.createAnchor(pose, space);
      if (!anchor) return null;
      if (
        this.sessionState.kind !== 'session-active' ||
        this.sessionState.generation !== generation
      ) {
        this.releaseNativeAnchor(anchor);
        return null;
      }
      const tracked: TrackedAnchor = {
        id: `anchor-${nextAnchorId++}`,
        label,
        anchor,
      };
      this.anchors.set(tracked.id, tracked);
      this.debug(`created ${tracked.id} (${label})`);
      return tracked;
    } catch (error) {
      this.lastError = error;
      console.warn('[anchors] could not create anchor', error);
      return null;
    }
  }

  /**
   * Saves an anchor's handle so it can be restored in a later session.
   *
   * @param id - Id of a tracked anchor.
   * @returns Whether a handle was saved.
   */
  async persist(id: string): Promise<boolean> {
    if (this.sessionState.kind === 'disposed' || !this.store) return false;
    const tracked = this.anchors.get(id);
    if (!tracked) return false;
    if (this.capability === 'simulated') {
      const anchor = tracked.anchor as unknown as SimulatorAnchor;
      // Minted once and kept, so saving the same anchor twice updates its
      // record instead of adding another.
      tracked.uuid ??= simulatedHandle();
      return this.store.save({
        uuid: tracked.uuid,
        label: tracked.label,
        createdAt: Date.now(),
        pose: anchor.toStorablePose(),
      });
    }
    if (this.capability !== 'persistent') {
      this.debug(`cannot persist ${id}: platform is ${this.capability}`);
      return false;
    }
    if (this.sessionState.kind !== 'session-active') return false;
    const request = tracked.anchor.requestPersistentHandle;
    if (typeof request !== 'function') {
      this.debug(`cannot persist ${id}: anchor has no persistent handle`);
      return false;
    }
    const generation = this.sessionState.generation;
    try {
      const uuid = await request.call(tracked.anchor);
      if (
        this.sessionState.kind !== 'session-active' ||
        this.sessionState.generation !== generation ||
        this.anchors.get(id) !== tracked
      ) {
        if (
          this.sessionState.kind === 'session-active' &&
          this.sessionState.generation === generation
        ) {
          this.releasePersistentHandle(uuid);
        }
        return false;
      }
      tracked.uuid = uuid;
      const before = this.store.load();
      const saved = this.store.save({
        uuid,
        label: tracked.label,
        createdAt: Date.now(),
      });
      if (saved) this.releaseEvicted(before, uuid);
      this.debug(`persisted ${id} as ${uuid} (stored: ${saved})`);
      return saved;
    } catch (error) {
      this.lastError = error;
      console.warn('[anchors] could not persist anchor', error);
      return false;
    }
  }

  /**
   * Restores every saved anchor.
   *
   * Re-localisation is probabilistic, so a handle that cannot be resolved here
   * is reported as `not-found` rather than treated as an error, and one
   * failure never stops the rest of the batch.
   *
   * @returns One result per saved record, in stored order.
   */
  async restoreAll(session?: XRSession | null): Promise<AnchorRestoreResult[]> {
    // World can expose this child during its own init, one scene scan before
    // ScriptsManager initializes newly added children. Treat that brief state
    // as not ready; callers can retry once the capability changes.
    if (this.sessionState.kind === 'disposed' || !this.store) return [];
    const records = this.store.load();
    if (records.length === 0) return [];
    if (this.capability === 'simulated') {
      return records.map((record) => this.restoreSimulated(record));
    }
    const activeSession = session ?? this.currentSession();
    const restore = activeSession?.restorePersistentAnchor;
    if (
      this.sessionState.kind !== 'session-active' ||
      this.capability !== 'persistent' ||
      typeof restore !== 'function'
    ) {
      return records.map((record) => ({record, status: 'unsupported'}));
    }
    const generation = this.sessionState.generation;
    return Promise.all(
      records.map((record) =>
        this.restoreOne(record, activeSession!, generation)
      )
    );
  }

  /**
   * Restores a single record, coalescing concurrent restores per UUID.
   * @param record - The saved record to restore.
   * @param session - Session able to restore handles.
   * @param generation - Session generation captured when restore started.
   * @returns The outcome for this record.
   */
  private restoreOne(
    record: AnchorRecord,
    session: XRSession,
    generation: number
  ): Promise<AnchorRestoreResult> {
    // restoreAll may be called more than once; without this a second call
    // mints a duplicate TrackedAnchor for every stored record.
    const existing = this.findByUuid(record.uuid);
    if (existing) {
      return Promise.resolve({record, status: 'restored', anchor: existing});
    }
    const inFlight = this.restoreInFlight.get(record.uuid);
    if (inFlight) return inFlight;

    const promise = (async (): Promise<AnchorRestoreResult> => {
      try {
        const anchor = await session.restorePersistentAnchor!(record.uuid);
        if (!anchor) return {record, status: 'not-found'};
        if (
          this.sessionState.kind !== 'session-active' ||
          this.sessionState.generation !== generation
        ) {
          this.releaseNativeAnchor(anchor);
          return {record, status: 'not-found'};
        }
        const alreadyTracked = this.findByUuid(record.uuid);
        if (alreadyTracked) {
          this.releaseNativeAnchor(anchor);
          return {record, status: 'restored', anchor: alreadyTracked};
        }
        const tracked: TrackedAnchor = {
          id: `anchor-${nextAnchorId++}`,
          label: record.label,
          anchor,
          uuid: record.uuid,
        };
        this.anchors.set(tracked.id, tracked);
        return {record, status: 'restored', anchor: tracked};
      } catch (error) {
        // Expected whenever the user is somewhere else; not an error state.
        this.debug(`could not restore ${record.uuid}: ${error}`);
        return {record, status: 'not-found'};
      }
    })().finally(() => {
      if (this.restoreInFlight.get(record.uuid) === promise) {
        this.restoreInFlight.delete(record.uuid);
      }
    });

    this.restoreInFlight.set(record.uuid, promise);
    return promise;
  }

  /**
   * Reads an anchor's current pose.
   *
   * @param id - Id of a tracked anchor.
   * @param referenceSpace - Space to express the pose in. Not needed for
   *     simulated anchors, which hold their own pose.
   * @returns The pose, or null when the anchor is not currently tracked.
   */
  getPose(id: string, referenceSpace?: XRReferenceSpace): XRPose | null {
    const tracked = this.anchors.get(id);
    if (!tracked) {
      console.debug(`Anchor ${id} not tracked`);
      return null;
    }
    // Simulated anchors have no tracked space to resolve against, and there is
    // no frame at all on desktop, so read the pose they are holding.
    if (SimulatorAnchor.isSimulatorAnchor(tracked.anchor)) {
      const {position, orientation} = (
        tracked.anchor as unknown as SimulatorAnchor
      ).pose;
      return {transform: {position, orientation}} as unknown as XRPose;
    }
    // The manager already holds the renderer, so callers should not have to
    // thread a reference space through every read.
    const space = referenceSpace ?? this.referenceSpace();
    const frame = this.renderer?.xr.getFrame();
    if (!frame || !space) return null;
    try {
      return frame.getPose(tracked.anchor.anchorSpace, space) ?? null;
    } catch (error) {
      // Throws InvalidStateError when the anchor and the reference space
      // belong to different sessions, which a caller holding a space across a
      // session boundary can still reach. Recorded rather than swallowed, so
      // it does not look like an untracked anchor.
      this.lastError = error;
      console.debug('[anchors] could not read pose for', id, error);
      return null;
    }
  }

  /**
   * Stops tracking an anchor and forgets any saved handle for it.
   * @param id - Id of a tracked anchor.
   */
  delete(id: string): void {
    const tracked = this.anchors.get(id);
    if (!tracked) return;
    this.anchors.delete(id);
    if (tracked.uuid && this.store) {
      this.store.remove(tracked.uuid);
      this.releasePersistentHandle(tracked.uuid);
    }
    try {
      tracked.anchor.delete?.();
    } catch (error) {
      this.debug(`anchor ${id} could not be released: ${error}`);
    }
    this.notifyAnchorsInvalidated([id]);
  }

  /**
   * Whether an anchor with the given id is currently tracked.
   * @param id - Id of the anchor.
   */
  has(id: string): boolean {
    return this.anchors.has(id);
  }

  /**
   * Every anchor currently tracked.
   * @returns The tracked anchors.
   */
  getAll(): TrackedAnchor[] {
    return [...this.anchors.values()];
  }

  /**
   * Every persistent handle the platform is currently holding for this origin.
   *
   * Only the headset runtimes implement this; Chrome ships the anchors module
   * without persistence, where the attribute is absent rather than empty. An
   * empty result therefore means "nothing to report", not "the platform holds
   * none".
   *
   * Scoped to the origin, not to this store. Two pages on one origin see each
   * other's handles here, so a handle missing from your own records is not
   * evidence of a leak and must not be deleted on that basis.
   *
   * @returns The handles, or an empty array when unavailable.
   */
  platformHandles(): string[] {
    const handles = (
      this.currentSession() as unknown as {
        persistentAnchors?: readonly string[];
      }
    )?.persistentAnchors;
    // Blank entries have been seen in the wild, and the platform refuses to
    // delete them, so they are not handles as far as anything here cares.
    return handles ? [...handles].filter((uuid) => !!uuid) : [];
  }

  /**
   * Releases every persistent handle the platform is holding for this origin.
   *
   * A recovery path, not routine cleanup. Platforms cap how many persistent
   * anchors may exist, and once local records are gone nothing names the
   * handles any more, so {@link AnchorManager.forgetAll} cannot reach them and
   * the cap stays full forever. This reads the platform's own list instead.
   *
   * Origin wide and destructive: another page on the same origin loses its
   * anchors too. Offer it as an explicit choice, never as automatic cleanup.
   *
   * The platform's list is not guaranteed to shrink as handles are released,
   * so do not read it back afterwards to judge whether this worked. The
   * returned count is what the platform actually accepted.
   *
   * @returns How many handles the platform accepted a release for.
   */
  async releaseAllPlatformHandles(): Promise<number> {
    const session = this.currentSession();
    const remove = session?.deletePersistentAnchor;
    if (!session || typeof remove !== 'function') {
      this.debug('cannot release: platform has no deletePersistentAnchor');
      return 0;
    }
    const handles = this.platformHandles();
    let released = 0;
    for (const uuid of handles) {
      try {
        await remove.call(session, uuid);
        released++;
        this.debug(`released handle ${uuid}`);
      } catch (error) {
        this.lastError = error;
        this.debug(`could not release handle ${uuid}: ${error}`);
      }
    }
    // Local records would otherwise point at handles that no longer exist.
    this.store?.clear();
    this.debug(`released ${released} of ${handles.length} platform handles`);
    return released;
  }

  /** Forgets every saved handle, leaving live anchors alone. */
  forgetAll(): void {
    if (!this.store) return;
    // Read before clearing: records the app never restored this session are
    // the only place their platform handles are named.
    for (const record of this.store.load()) {
      this.releasePersistentHandle(record.uuid);
    }
    this.store.clear();
  }

  /**
   * The session to ask about anchors.
   *
   * Prefers the frame's own session, falling back to the renderer so calls
   * made outside the frame loop still reach the platform.
   *
   * @returns The session, or undefined.
   */
  private currentSession(): XRSession | undefined {
    return this.renderer?.xr.getSession?.() ?? undefined;
  }

  /**
   * Releases handles the store dropped to stay under its cap.
   *
   * The store evicts silently, so without this the oldest handles stay
   * allocated on the platform with no record left able to name them.
   *
   * @param before - Records present immediately before the save.
   * @param saved - Handle just written, which is never evicted.
   */
  private releaseEvicted(before: AnchorRecord[], saved: string): void {
    if (!this.store) return;
    const kept = new Set(this.store.load().map((r) => r.uuid));
    for (const record of before) {
      if (record.uuid !== saved && !kept.has(record.uuid)) {
        this.debug(`store evicted ${record.uuid}`);
        this.releasePersistentHandle(record.uuid);
      }
    }
  }

  /**
   * Asks the platform to drop a persistent handle.
   *
   * Platforms cap how many handles an origin may hold, so forgetting a record
   * on our side without this slowly fills that quota with anchors no app can
   * name any more.
   *
   * @param uuid - The persistent handle to release.
   */
  private releasePersistentHandle(uuid: string): void {
    // Simulator handles name local pose records only. They were never issued
    // by an XRSession and must not be sent to the platform for deletion.
    if (uuid.startsWith('sim-')) return;
    const session = this.currentSession();
    const remove = session?.deletePersistentAnchor;
    // Optional in WebXR, and absent entirely for simulated anchors. Said out
    // loud, because a silent no-op here looks identical to a release that
    // worked, and the handle stays against the platform's cap either way.
    if (!session) {
      this.debug(`cannot release ${uuid}: no session`);
      return;
    }
    if (typeof remove !== 'function') {
      this.debug(
        `cannot release ${uuid}: platform has no deletePersistentAnchor`
      );
      return;
    }
    try {
      void Promise.resolve(remove.call(session, uuid)).then(
        () => this.debug(`released handle ${uuid}`),
        (error) => this.debug(`could not release handle ${uuid}: ${error}`)
      );
    } catch (error) {
      this.debug(`could not release handle ${uuid}: ${error}`);
    }
  }

  /** Releases every tracked anchor. Saved handles are left in storage. */
  override dispose() {
    if (this.sessionState.kind === 'disposed') return;
    this.sessionState = {
      kind: 'disposed',
      generation: this.sessionState.generation + 1,
    };
    this.clearLiveSessionState();
    this.invalidatedListeners.clear();
  }

  private clearLiveSessionState(): void {
    const invalidatedIds = [...this.anchors.keys()];
    for (const tracked of this.anchors.values()) {
      this.releaseNativeAnchor(tracked.anchor);
    }
    this.anchors.clear();
    this.restoreInFlight.clear();
    for (const pending of this.pendingCreates.splice(0)) {
      pending.resolve(null);
    }
    this.notifyAnchorsInvalidated(invalidatedIds);
  }

  private releaseNativeAnchor(anchor: XRAnchor): void {
    try {
      anchor.delete?.();
    } catch {
      // Nothing useful to do if the session is gone or tearing down.
    }
  }

  private notifyAnchorsInvalidated(ids: readonly string[]): void {
    if (ids.length === 0) return;
    for (const listener of [...this.invalidatedListeners]) {
      listener(ids);
    }
  }

  /**
   * Drops anchors the platform no longer reports as tracked.
   * @param frame - The current XR frame.
   */
  private pruneUntracked(frame: XRFrame): void {
    // Simulated anchors are not known to the platform, so its tracked set says
    // nothing about them and would remove every one of them.
    if (this.capability === 'simulated') return;
    const tracked = frame.trackedAnchors;
    // Absent means the platform does not report the set, which is different
    // from reporting an empty set; only the latter means everything is gone.
    if (!tracked) return;
    const prunedIds: string[] = [];
    for (const [id, entry] of [...this.anchors]) {
      if (!tracked.has(entry.anchor)) {
        this.anchors.delete(id);
        prunedIds.push(id);
        this.debug(`platform released ${id}`);
      }
    }
    this.notifyAnchorsInvalidated(prunedIds);
  }

  /**
   * Creates a locally held anchor for environments without platform support.
   * @param pose - Pose to hold.
   * @param label - Label carried through persistence.
   * @returns The tracked anchor.
   */
  private createSimulated(
    pose: XRRigidTransform,
    label: string
  ): TrackedAnchor {
    const id = `anchor-${nextAnchorId++}`;
    const tracked: TrackedAnchor = {
      id,
      label,
      anchor: new SimulatorAnchor(id, pose) as unknown as XRAnchor,
    };
    this.anchors.set(id, tracked);
    this.debug(`created simulated ${id} (${label})`);
    return tracked;
  }

  /**
   * Rebuilds a simulated anchor from its stored pose.
   * @param record - The saved record.
   * @returns The outcome for this record.
   */
  private restoreSimulated(record: AnchorRecord): AnchorRestoreResult {
    const existing = this.findByUuid(record.uuid);
    if (existing) return {record, status: 'restored', anchor: existing};
    if (!record.pose) {
      // Saved by a real platform, so there is no pose to rebuild from here.
      return {record, status: 'not-found'};
    }
    const tracked: TrackedAnchor = {
      id: `anchor-${nextAnchorId++}`,
      label: record.label,
      uuid: record.uuid,
      anchor: SimulatorAnchor.fromStorablePose(
        record.uuid,
        record.pose
      ) as unknown as XRAnchor,
    };
    this.anchors.set(tracked.id, tracked);
    return {record, status: 'restored', anchor: tracked};
  }

  /**
   * The reference space anchor poses are expressed against.
   * @returns The reference space, or undefined when none is available yet.
   */
  private referenceSpace(): XRSpace | undefined {
    return this.renderer?.xr?.getReferenceSpace() ?? undefined;
  }

  /**
   * Finds a tracked anchor by its persistent handle.
   * @param uuid - Persistent handle to look for.
   * @returns The tracked anchor, or undefined.
   */
  private findByUuid(uuid: string): TrackedAnchor | undefined {
    for (const tracked of this.anchors.values()) {
      if (tracked.uuid === uuid) return tracked;
    }
    return undefined;
  }

  /**
   * Logs when anchor debugging is enabled.
   * @param message - Message to log.
   */
  private debug(message: string): void {
    if (this.options?.anchors.debugging) {
      console.log(`[anchors] ${message}`);
    }
  }
}
