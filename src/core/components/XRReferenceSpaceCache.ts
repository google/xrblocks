import * as THREE from 'three';

const REFERENCE_SPACE_TYPES: XRReferenceSpaceType[] = [
  'viewer',
  'local',
  'local-floor',
  'bounded-floor',
  'unbounded',
];

const tempMatRel = new THREE.Matrix4();
const tempMatPose = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempOrientation = new THREE.Quaternion();
const tempScale = new THREE.Vector3(1, 1, 1);

/**
 * Readiness state for a single WebXR reference space type.
 */
export type ReferenceSpaceState =
  | {kind: 'idle'}
  | {kind: 'loading'; promise: Promise<XRReferenceSpace | undefined>}
  | {kind: 'ready'; space: XRReferenceSpace}
  | {kind: 'unsupported'; error: unknown};

type CacheState =
  | {kind: 'idle'; generation: number}
  | {
      kind: 'active';
      generation: number;
      session: XRSession;
      onEnd: () => void;
      entries: Map<XRReferenceSpaceType, ReferenceSpaceState>;
      readyPromise: Promise<void>;
    };

/**
 * Manages and caches WebXR reference spaces for the active XR session.
 */
export class XRReferenceSpaceCache {
  private state: CacheState = {kind: 'idle', generation: 0};

  /**
   * Called when an XR session starts to reset the cache and request all reference spaces.
   * @param session - The newly started WebXR session.
   */
  onXRSessionStart(session: XRSession): void {
    if (this.state.kind === 'active') {
      this.state.session.removeEventListener('end', this.state.onEnd);
    }

    const generation = this.state.generation + 1;
    const entries = new Map<XRReferenceSpaceType, ReferenceSpaceState>();
    const onEnd = () => {
      if (
        this.state.kind === 'active' &&
        this.state.generation === generation
      ) {
        this.state = {kind: 'idle', generation};
      }
    };

    session.addEventListener('end', onEnd, {once: true});

    const requests: Promise<XRReferenceSpace | undefined>[] = [];
    for (const type of REFERENCE_SPACE_TYPES) {
      const promise = session
        .requestReferenceSpace(type)
        .then((space) => {
          // These settle after the session may already have ended, and a late
          // write would leave a dead session's space in the cache for the next
          // one to pick up.
          if (
            this.state.kind !== 'active' ||
            this.state.generation !== generation
          ) {
            return undefined;
          }
          entries.set(type, {kind: 'ready', space});
          console.debug(
            `[XRReferenceSpaceCache] Cached reference space "${type}"`
          );
          return space;
        })
        .catch((error: unknown) => {
          if (
            this.state.kind === 'active' &&
            this.state.generation === generation
          ) {
            entries.set(type, {kind: 'unsupported', error});
          }
          console.debug(
            `[XRReferenceSpaceCache] Reference space "${type}" not available`,
            error
          );
          return undefined;
        });

      entries.set(type, {kind: 'loading', promise});
      requests.push(promise);
    }

    const readyPromise = Promise.all(requests).then(() => undefined);
    this.state = {
      kind: 'active',
      generation,
      session,
      onEnd,
      entries,
      readyPromise,
    };
  }

  /**
   * Explicitly clears the cache when an XR session ends.
   * If `session` is provided and does not match the active session, the call is ignored.
   */
  onXRSessionEnd(session?: XRSession): void {
    if (this.state.kind !== 'active') return;
    if (session !== undefined && this.state.session !== session) return;
    this.state.session.removeEventListener('end', this.state.onEnd);
    this.state = {kind: 'idle', generation: this.state.generation + 1};
  }

  /**
   * Releases any retained XRSession listener and cached reference spaces.
   */
  dispose(): void {
    this.onXRSessionEnd();
  }

  /**
   * Returns the explicit readiness state of a reference space type.
   * Distinguishes between idle (no session), loading, ready, and unsupported.
   */
  getSpaceState(type: XRReferenceSpaceType): ReferenceSpaceState {
    if (this.state.kind !== 'active') {
      return {kind: 'idle'};
    }
    return this.state.entries.get(type) ?? {kind: 'idle'};
  }

  /**
   * Resolves with the cached reference space once its request settles, or
   * `undefined` if no session is active, the space is unsupported, or the
   * session ends before resolution.
   */
  async waitForSpace(
    type: XRReferenceSpaceType
  ): Promise<XRReferenceSpace | undefined> {
    const entry = this.getSpaceState(type);
    if (entry.kind === 'ready') return entry.space;
    if (entry.kind === 'loading') return entry.promise;
    return undefined;
  }

  /**
   * Resolves once all reference space requests for the current session have
   * settled (ready or unsupported), or immediately if no session is active.
   */
  whenReady(): Promise<void> {
    if (this.state.kind !== 'active') {
      return Promise.resolve();
    }
    return this.state.readyPromise;
  }

  /**
   * Synchronously returns a reference space if it has already been cached.
   * @param type - The reference space type to check.
   */
  getCached(type: XRReferenceSpaceType): XRReferenceSpace | undefined {
    const entry = this.getSpaceState(type);
    return entry.kind === 'ready' ? entry.space : undefined;
  }

  /**
   * Converts a pose from a source reference space to a target reference space using the active XRFrame.
   * @param pose - The pose in the source reference space.
   * @param from - The source reference space type or XRSpace instance.
   * @param to - The target reference space type or XRSpace instance.
   * @param frame - The active XR frame.
   * @returns The converted pose in the target reference space, or null if reference spaces or relative pose cannot be resolved.
   */
  convertPose(
    pose: XRRigidTransform,
    from: XRReferenceSpaceType | XRSpace,
    to: XRReferenceSpaceType | XRSpace,
    frame: XRFrame
  ): XRRigidTransform | null {
    const fromSpace = typeof from === 'string' ? this.getCached(from) : from;
    const toSpace = typeof to === 'string' ? this.getCached(to) : to;

    if (!fromSpace || !toSpace || !frame) {
      return null;
    }

    const relativePose = frame.getPose(fromSpace, toSpace);
    if (!relativePose) {
      return null;
    }

    tempMatRel.fromArray(relativePose.transform.matrix);
    tempMatPose.fromArray(pose.matrix);
    tempMatRel.multiply(tempMatPose);
    tempMatRel.decompose(tempPosition, tempOrientation, tempScale);

    return new XRRigidTransform(tempPosition, tempOrientation);
  }
}
