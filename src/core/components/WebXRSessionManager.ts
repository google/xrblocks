import * as THREE from 'three';

import {
  isWebGPUBackendActive,
  type WebGLOrWebGPURenderer,
} from '../RendererTypes';

// Event type definitions for clarity
export enum WebXRSessionEventType {
  UNSUPPORTED = 'unsupported',
  READY = 'ready',
  BEFORE_SESSION_START = 'beforesessionstart',
  SESSION_START = 'sessionstart',
  SESSION_END = 'sessionend',
  SESSION_ERROR = 'sessionerror',
}

export type WebXRSessionManagerEventMap = THREE.Object3DEventMap & {
  [WebXRSessionEventType.UNSUPPORTED]: object;
  [WebXRSessionEventType.READY]: {sessionOptions: XRSessionInit};
  [WebXRSessionEventType.BEFORE_SESSION_START]: {session: XRSession};
  [WebXRSessionEventType.SESSION_START]: {session: XRSession};
  [WebXRSessionEventType.SESSION_END]: object;
  [WebXRSessionEventType.SESSION_ERROR]: {error: unknown};
};

export type WebXRSessionState =
  | 'uninitialized'
  | 'initializing'
  | 'unsupported'
  | 'ready'
  | 'requesting'
  | 'attaching'
  | 'active'
  | 'ending'
  | 'disposing'
  | 'disposed';

type ReadyConfig = {
  mode: XRSessionMode;
  sessionOptions: XRSessionInit;
};

type SessionState =
  | {kind: 'uninitialized'}
  | {kind: 'initializing'; promise: Promise<void>}
  | {kind: 'unsupported'}
  | ({kind: 'ready'} & ReadyConfig)
  | ({kind: 'requesting'; requestId: number} & ReadyConfig)
  | ({
      kind: 'attaching';
      session: XRSession;
      endedDuringAttach: boolean;
      attachPromise: Promise<void>;
      onEnd: () => void;
    } & ReadyConfig)
  | ({
      kind: 'active';
      session: XRSession;
      onEnd: () => void;
    } & ReadyConfig)
  | ({
      kind: 'ending';
      session: XRSession;
      endPromise: Promise<void>;
      onEnd: () => void;
    } & ReadyConfig)
  | {kind: 'disposing'; promise: Promise<void>}
  | {kind: 'disposed'};

/**
 * Manages the WebXR session lifecycle by extending THREE.EventDispatcher
 * to broadcast its state to any listener.
 */
export class WebXRSessionManager extends THREE.EventDispatcher<WebXRSessionManagerEventMap> {
  private sessionState: SessionState = {kind: 'uninitialized'};
  private nextRequestId = 0;
  private sessionAcceptanceGate?: () => boolean;

  constructor(
    private renderer: WebGLOrWebGPURenderer,
    private sessionInit: XRSessionInit,
    private readonly requestedMode: XRSessionMode,
    private fallbackToVR = true
  ) {
    super(); // Initialize the EventDispatcher
  }

  /**
   * Current explicit lifecycle state of the session manager.
   */
  public get state(): WebXRSessionState {
    return this.sessionState.kind;
  }

  /**
   * Active WebXR session, if one is currently presenting.
   */
  public get currentSession(): XRSession | undefined {
    return this.sessionState.kind === 'active'
      ? this.sessionState.session
      : undefined;
  }

  public set currentSession(session: XRSession | undefined) {
    if (this.isDisposingOrDisposed()) return;
    if (this.sessionState.kind === 'active') {
      this.sessionState.session.removeEventListener(
        'end',
        this.sessionState.onEnd
      );
    }
    const mode =
      this.sessionState.kind === 'ready' ||
      this.sessionState.kind === 'requesting' ||
      this.sessionState.kind === 'attaching' ||
      this.sessionState.kind === 'active' ||
      this.sessionState.kind === 'ending'
        ? this.sessionState.mode
        : this.requestedMode;
    const sessionOptions = this.getSessionOptions() ?? {
      ...this.sessionInit,
      optionalFeatures: this.sessionInit.optionalFeatures
        ? [...this.sessionInit.optionalFeatures]
        : [],
    };
    if (session) {
      const onEnd = () => {
        this.handleSessionEnded(session, onEnd);
      };
      session.addEventListener('end', onEnd, {once: true});
      this.sessionState = {
        kind: 'active',
        mode,
        sessionOptions,
        session,
        onEnd,
      };
    } else {
      this.sessionState = {kind: 'ready', mode, sessionOptions};
    }
  }

  /**
   * Optional gate checked before adopting an incoming XR session (e.g., to
   * reject `offerSession` while a mutually exclusive presentation mode such as
   * the simulator is active).
   */
  public setSessionAcceptanceGate(gate?: () => boolean): void {
    this.sessionAcceptanceGate = gate;
  }

  /**
   * Checks for WebXR support and availability of the requested session mode.
   * This should be called to initialize the manager and trigger the first
   * events.
   */
  public initialize(): Promise<void> {
    if (this.isDisposingOrDisposed()) {
      return Promise.resolve();
    }
    if (this.sessionState.kind === 'initializing') {
      return this.sessionState.promise;
    }
    if (this.sessionState.kind !== 'uninitialized') {
      return Promise.resolve();
    }

    const promise = this.runInitialize();
    if (this.sessionState.kind === 'uninitialized') {
      this.sessionState = {kind: 'initializing', promise};
    }
    return promise;
  }

  private async runInitialize(): Promise<void> {
    if (!('xr' in navigator) || !navigator.xr) {
      console.warn('WebXR not supported');
      if (this.isDisposingOrDisposed()) return;
      this.sessionState = {kind: 'unsupported'};
      this.dispatchEvent({type: WebXRSessionEventType.UNSUPPORTED});
      return;
    }

    let resolvedMode: XRSessionMode = this.requestedMode;
    let modeSupported = false;
    try {
      modeSupported =
        (await navigator.xr.isSessionSupported(resolvedMode)) || false;
      if (!modeSupported && this.canFallBackToVR()) {
        modeSupported =
          (await navigator.xr.isSessionSupported('immersive-vr')) || false;
        if (modeSupported) {
          console.info(
            'immersive-ar not supported; falling back to immersive-vr'
          );
          resolvedMode = 'immersive-vr';
        }
      }
    } catch (e) {
      if (this.isDisposingOrDisposed()) return;
      console.error('Error getting isSessionSupported', e);
      this.sessionState = {kind: 'unsupported'};
      this.dispatchEvent({type: WebXRSessionEventType.UNSUPPORTED});
      return;
    }

    if (this.isDisposingOrDisposed()) return;

    if (modeSupported) {
      const sessionOptions: XRSessionInit = {
        ...this.sessionInit,
        optionalFeatures: this.sessionInit.optionalFeatures
          ? [...this.sessionInit.optionalFeatures]
          : [],
      };
      this.sessionState = {
        kind: 'ready',
        mode: resolvedMode,
        sessionOptions,
      };

      // Fire the 'ready' event with the sessionOptions in the data payload
      this.dispatchEvent({
        type: WebXRSessionEventType.READY,
        sessionOptions,
      });

      // Automatically start session if 'offerSession' is available
      if (navigator.xr.offerSession !== undefined) {
        navigator.xr
          .offerSession(resolvedMode, sessionOptions)
          .then((session) => this.adoptSession(session, 'offer'))
          .catch((err) => {
            console.warn(err);
          });
      }
    } else {
      console.log(`${resolvedMode} not supported`);
      this.sessionState = {kind: 'unsupported'};
      this.dispatchEvent({type: WebXRSessionEventType.UNSUPPORTED});
    }
  }

  /**
   * Whether an unsupported immersive-ar request can use immersive-vr instead.
   * A VR session may not grant camera access or depth sensing, so apps that
   * require either keep the unsupported path.
   */
  private canFallBackToVR(): boolean {
    const required = this.sessionInit.requiredFeatures ?? [];
    return (
      this.fallbackToVR &&
      this.requestedMode === 'immersive-ar' &&
      !required.includes('camera-access') &&
      !required.includes('depth-sensing')
    );
  }

  /**
   * Requests and initializes a WebXR session.
   */
  public startSession(): void {
    switch (this.sessionState.kind) {
      case 'disposing':
      case 'disposed':
        throw new Error('WebXRSessionManager has been disposed');
      case 'uninitialized':
      case 'initializing':
        throw new Error('Initialize not yet complete');
      case 'unsupported':
        throw new Error('WebXR not supported');
      case 'active':
      case 'ending':
        throw new Error('Session already started');
      case 'requesting':
      case 'attaching':
        throw new Error('Waiting for session to start');
      case 'ready':
        break;
    }

    const {mode, sessionOptions} = this.sessionState;
    const requestId = ++this.nextRequestId;
    this.sessionState = {
      kind: 'requesting',
      mode,
      sessionOptions,
      requestId,
    };

    navigator
      .xr!.requestSession(mode, sessionOptions)
      .then((session) => this.adoptSession(session, 'request', requestId))
      .catch((err) => {
        const wasCurrentRequest =
          this.sessionState.kind === 'requesting' &&
          this.sessionState.requestId === requestId;
        if (wasCurrentRequest) {
          this.sessionState = {kind: 'ready', mode, sessionOptions};
        }
        console.error(
          'Error requesting session',
          err,
          'mode:',
          mode,
          'sessionOptions:',
          sessionOptions
        );
        if (
          !this.isDisposingOrDisposed() &&
          (wasCurrentRequest || this.sessionState.kind === 'ready')
        ) {
          this.dispatchEvent({
            type: WebXRSessionEventType.SESSION_ERROR,
            error: err,
          });
        }
      });
  }

  /**
   * Ends the WebXR session.
   */
  public async endSession(): Promise<void> {
    if (this.sessionState.kind === 'ending') {
      return this.sessionState.endPromise;
    }
    if (this.sessionState.kind !== 'active') {
      throw new Error('No session to end');
    }

    const {mode, sessionOptions, session, onEnd} = this.sessionState;
    const endPromise = (async () => {
      try {
        await session.end();
      } catch (error) {
        if (
          this.sessionState.kind === 'ending' &&
          this.sessionState.session === session
        ) {
          this.sessionState = {
            kind: 'active',
            mode,
            sessionOptions,
            session,
            onEnd,
          };
        }
        throw error;
      }

      if (
        this.sessionState.kind === 'ending' &&
        this.sessionState.session === session
      ) {
        session.removeEventListener('end', onEnd);
        this.sessionState = {kind: 'ready', mode, sessionOptions};
        this.dispatchEvent({type: WebXRSessionEventType.SESSION_END});
      }
    })();

    this.sessionState = {
      kind: 'ending',
      mode,
      sessionOptions,
      session,
      endPromise,
      onEnd,
    };

    return endPromise;
  }

  /**
   * Returns whether XR is supported. Will be undefined until initialize is
   * complete.
   */
  public isXRSupported(): boolean | undefined {
    switch (this.sessionState.kind) {
      case 'uninitialized':
      case 'initializing':
        return undefined;
      case 'unsupported':
        return false;
      case 'ready':
      case 'requesting':
      case 'attaching':
      case 'active':
      case 'ending':
        return true;
      case 'disposing':
      case 'disposed':
        return undefined;
    }
  }

  public getSessionOptions(): XRSessionInit | undefined {
    if (
      this.sessionState.kind === 'ready' ||
      this.sessionState.kind === 'requesting' ||
      this.sessionState.kind === 'attaching' ||
      this.sessionState.kind === 'active' ||
      this.sessionState.kind === 'ending'
    ) {
      return this.sessionState.sessionOptions;
    }
    return undefined;
  }

  private isDisposingOrDisposed(): boolean {
    return (
      this.sessionState.kind === 'disposing' ||
      this.sessionState.kind === 'disposed'
    );
  }

  private async safeEndSession(session: XRSession): Promise<void> {
    try {
      await session.end();
    } catch {
      // Session may already be ended.
    }
  }

  /** Internal callback for when a session is received from requestSession or offerSession. */
  private async adoptSession(
    session: XRSession,
    source: 'request' | 'offer',
    requestId?: number
  ): Promise<void> {
    const currentState = this.sessionState;
    const isValidRequest =
      source === 'request' &&
      currentState.kind === 'requesting' &&
      currentState.requestId === requestId;
    const isValidOffer =
      source === 'offer' &&
      (currentState.kind === 'ready' || currentState.kind === 'requesting');

    if (!isValidRequest && !isValidOffer) {
      await this.safeEndSession(session);
      return;
    }

    const readyConfig: ReadyConfig = {
      mode: currentState.mode,
      sessionOptions: currentState.sessionOptions,
    };

    if (this.sessionAcceptanceGate && !this.sessionAcceptanceGate()) {
      this.sessionState = {kind: 'ready', ...readyConfig};
      await this.safeEndSession(session);
      return;
    }

    const onEnd = () => {
      this.handleSessionEnded(session, onEnd);
    };
    session.addEventListener('end', onEnd, {once: true});

    let resolveAttach!: () => void;
    const attachPromise = new Promise<void>((resolve) => {
      resolveAttach = resolve;
    });
    const attachingState: Extract<SessionState, {kind: 'attaching'}> = {
      kind: 'attaching',
      ...readyConfig,
      session,
      endedDuringAttach: false,
      attachPromise,
      onEnd,
    };
    this.sessionState = attachingState;

    try {
      try {
        this.dispatchEvent({
          type: WebXRSessionEventType.BEFORE_SESSION_START,
          session,
        });

        if (this.isDisposingOrDisposed() || attachingState.endedDuringAttach) {
          session.removeEventListener('end', onEnd);
          if (!attachingState.endedDuringAttach) {
            await this.safeEndSession(session);
          }
          if (this.sessionState === attachingState) {
            this.sessionState = {kind: 'ready', ...readyConfig};
          }
          return;
        }

        await this.renderer.xr.setSession(session);
      } catch (error) {
        const sessionWithFeatures = session as XRSession & {
          enabledFeatures?: string[];
        };
        if (
          isWebGPUBackendActive(this.renderer) &&
          !sessionWithFeatures.enabledFeatures?.includes('webgpu')
        ) {
          console.error(
            'WebXR session did not grant the "webgpu" feature even though XRGPUBinding was present. ' +
              'In Chrome on Android XR, enable both chrome://flags/#webxr-webgpu-binding and ' +
              'chrome://flags/#webxr-projection-layers, or launch with ?forceWebGL=true to use the WebGL2 fallback.'
          );
        }
        session.removeEventListener('end', onEnd);
        const wasDisposing = this.isDisposingOrDisposed();
        if (this.sessionState === attachingState) {
          this.sessionState = {kind: 'ready', ...readyConfig};
        }
        try {
          if (!attachingState.endedDuringAttach) {
            await session.end();
          }
        } catch (cleanupError) {
          if (!wasDisposing) {
            throw new AggregateError(
              [error, cleanupError],
              'XR renderer setup failed and the session could not be closed.'
            );
          }
          return;
        }
        if (!wasDisposing) {
          throw error;
        }
        return;
      }

      if (this.isDisposingOrDisposed()) {
        session.removeEventListener('end', onEnd);
        if (!attachingState.endedDuringAttach) {
          await this.safeEndSession(session);
        }
        return;
      }

      if (
        attachingState.endedDuringAttach ||
        this.sessionState !== attachingState
      ) {
        session.removeEventListener('end', onEnd);
        if (this.sessionState === attachingState) {
          this.sessionState = {kind: 'ready', ...readyConfig};
        }
        return;
      }

      this.sessionState = {
        kind: 'active',
        ...readyConfig,
        session,
        onEnd,
      };
    } finally {
      resolveAttach();
    }

    // Fire the 'sessionstart' event with the session in the data payload
    this.dispatchEvent({
      type: WebXRSessionEventType.SESSION_START,
      session,
    });
  }

  /** Internal per-session callback for when a browser session ends. */
  private handleSessionEnded(session: XRSession, onEnd: () => void): void {
    session.removeEventListener('end', onEnd);
    if (
      this.sessionState.kind === 'attaching' &&
      this.sessionState.session === session
    ) {
      this.sessionState.endedDuringAttach = true;
      return;
    }
    if (
      (this.sessionState.kind === 'active' ||
        this.sessionState.kind === 'ending') &&
      this.sessionState.session === session
    ) {
      const {mode, sessionOptions} = this.sessionState;
      this.sessionState = {kind: 'ready', mode, sessionOptions};
      this.dispatchEvent({type: WebXRSessionEventType.SESSION_END});
    }
  }

  dispose(): Promise<void> {
    if (this.sessionState.kind === 'disposed') {
      return Promise.resolve();
    }
    if (this.sessionState.kind === 'disposing') {
      return this.sessionState.promise;
    }

    const previousState = this.sessionState;
    if (previousState.kind === 'attaching') {
      const promise = (async () => {
        await previousState.attachPromise;
        this.sessionState = {kind: 'disposed'};
      })();
      this.sessionState = {kind: 'disposing', promise};
      return promise;
    }

    if (previousState.kind === 'active') {
      const promise = (async () => {
        previousState.session.removeEventListener('end', previousState.onEnd);
        try {
          await previousState.session.end();
        } finally {
          this.sessionState = {kind: 'disposed'};
        }
      })();
      this.sessionState = {kind: 'disposing', promise};
      return promise;
    }

    if (previousState.kind === 'ending') {
      const promise = (async () => {
        try {
          await previousState.endPromise;
        } finally {
          this.sessionState = {kind: 'disposed'};
        }
      })();
      this.sessionState = {kind: 'disposing', promise};
      return promise;
    }

    this.sessionState = {kind: 'disposed'};
    return Promise.resolve();
  }
}
