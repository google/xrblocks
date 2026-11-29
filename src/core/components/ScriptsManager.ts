import * as THREE from 'three';

import type {Controller, ControllerEvent} from '../../input/Controller';
import type {
  GlobalInteractionHook,
  GlobalInteractionEvent,
  InteractionCallbackDispatch,
  InteractionSourceType,
  TargetedInteractionHook,
} from '../../interaction/InteractionTypes';
import {getInteractionSource} from '../../interaction/InteractionTypes';
import type {ManipulationEvent} from '../../interaction/manipulation/ManipulationTypes';
import {getSemanticControl} from '../../interaction/SemanticControl';
import {
  KeyEvent,
  type HoverEvent,
  type LongSelectEvent,
  type ObjectGrabEvent,
  type ObjectTouchEvent,
  type ObjectTouchStartEvent,
  Script,
  SelectEvent,
  type SelectEndEvent,
} from '../Script';
import {isDefaultScriptMethod} from '../ScriptHooks';

type MaybeScript = THREE.Object3D & {isXRScript?: boolean};

export enum ScriptsManagerEventType {
  EXCEPTION = 'exception',
}

export type ScriptsManagerEventMap = THREE.Object3DEventMap & {
  [ScriptsManagerEventType.EXCEPTION]: {
    scriptName: string;
    context: string;
    error: Error;
    timestamp: number;
  };
};

type GlobalScriptHook =
  | 'update'
  | 'physicsStep'
  | 'onSelectStart'
  | 'onSelectEnd'
  | 'onSelect'
  | 'onSelecting'
  | 'onLongSelect'
  | 'onSqueezeStart'
  | 'onSqueezeEnd'
  | 'onSqueeze'
  | 'onSqueezing'
  | 'onKeyDown'
  | 'onKeyUp'
  | 'onXRSessionStarted'
  | 'onXRSessionEnded'
  | 'onSimulatorStarted';

type IndexedScriptHook =
  | TargetedInteractionHook
  | GlobalScriptHook
  | 'onObjectManipulate';

type ManagerLifecycleState =
  | {readonly kind: 'active'}
  | {readonly kind: 'disposing'; readonly promise: Promise<void>}
  | {readonly kind: 'disposed'; readonly promise: Promise<void>};

type PresentationState =
  | {readonly kind: 'idle'}
  | {readonly kind: 'xr'; readonly session: XRSession}
  | {readonly kind: 'simulator'};

type InitializingScriptState = {
  readonly kind: 'initializing';
  readonly generation: number;
  promise: Promise<void>;
  connection: 'connected' | 'disconnected' | 'reconnected';
};

type ActiveScriptState = {
  readonly kind: 'active';
  readonly generation: number;
  notifiedXRSession?: XRSession;
  notifiedSimulator: boolean;
};

type FailedScriptState = {
  readonly kind: 'failed';
  readonly generation: number;
  readonly error: Error;
};

type ScriptState =
  | InitializingScriptState
  | ActiveScriptState
  | FailedScriptState;

type TargetDispatch = {
  [Hook in TargetedInteractionHook]: (
    script: Script,
    argument: unknown
  ) => void;
};

const TARGET_DISPATCH: TargetDispatch = {
  onObjectSelectStart: (script, argument) =>
    script.onObjectSelectStart(argument as SelectEvent),
  onObjectSelectEnd: (script, argument) =>
    script.onObjectSelectEnd(argument as SelectEndEvent),
  onObjectLongSelect: (script, argument) =>
    script.onObjectLongSelect(argument as LongSelectEvent),
  onObjectTouchStart: (script, argument) =>
    script.onObjectTouchStart(argument as ObjectTouchStartEvent),
  onObjectTouching: (script, argument) =>
    script.onObjectTouching(argument as ObjectTouchEvent),
  onObjectTouchEnd: (script, argument) =>
    script.onObjectTouchEnd(argument as ObjectTouchEvent),
  onObjectGrabStart: (script, argument) =>
    script.onObjectGrabStart(argument as ObjectGrabEvent),
  onObjectGrabbing: (script, argument) =>
    script.onObjectGrabbing(argument as ObjectGrabEvent),
  onObjectGrabEnd: (script, argument) =>
    script.onObjectGrabEnd(argument as ObjectGrabEvent),
  onHoverEnter: (script, argument) =>
    script.onHoverEnter(argument as HoverEvent),
  onHovering: (script, argument) => script.onHovering(argument as HoverEvent),
  onHoverExit: (script, argument) => script.onHoverExit(argument as HoverEvent),
};

const TARGETED_HOOKS = Object.freeze(
  Object.keys(TARGET_DISPATCH) as TargetedInteractionHook[]
);

const GLOBAL_HOOKS = Object.freeze([
  'update',
  'physicsStep',
  'onSelectStart',
  'onSelectEnd',
  'onSelect',
  'onSelecting',
  'onLongSelect',
  'onSqueezeStart',
  'onSqueezeEnd',
  'onSqueeze',
  'onSqueezing',
  'onKeyDown',
  'onKeyUp',
  'onXRSessionStarted',
  'onXRSessionEnded',
  'onSimulatorStarted',
] as const satisfies readonly GlobalScriptHook[]);

const INDEXED_HOOKS = Object.freeze([
  ...TARGETED_HOOKS,
  ...GLOBAL_HOOKS,
  'onObjectManipulate',
] as const satisfies readonly IndexedScriptHook[]);

const RAY_TARGET_HOOKS = Object.freeze([
  'onObjectSelectStart',
  'onObjectSelectEnd',
  'onObjectLongSelect',
  'onHoverEnter',
  'onHovering',
  'onHoverExit',
] as const satisfies readonly TargetedInteractionHook[]);

const DIRECT_TOUCH_TARGET_HOOKS = Object.freeze([
  'onObjectSelectStart',
  'onObjectSelectEnd',
  'onObjectLongSelect',
  'onObjectTouchStart',
  'onObjectTouching',
  'onObjectTouchEnd',
  'onObjectGrabStart',
  'onObjectGrabbing',
  'onObjectGrabEnd',
] as const satisfies readonly TargetedInteractionHook[]);

const SCRIPT_READY = Promise.resolve();
const NO_SCRIPT_CHANGES = Promise.resolve<PromiseSettledResult<void>[]>([]);

export class ScriptsManager
  extends THREE.EventDispatcher<ScriptsManagerEventMap>
  implements InteractionCallbackDispatch
{
  private readonly scriptStates = new Map<Script, ScriptState>();
  private readonly hookScripts = new Map<IndexedScriptHook, Set<Script>>();
  private interactionCandidates = new Set<THREE.Object3D>();
  private lifecycle: ManagerLifecycleState = {kind: 'active'};
  private presentation: PresentationState = {kind: 'idle'};
  private nextGeneration = 1;

  /** Whether to catch all exceptions thrown by developer scripts. */
  catchExceptions = true;
  beforeDispose?: (script: Script) => void;
  afterDispose?: (script: Script) => void;

  constructor(
    private readonly initScriptFunction: (script: Script) => Promise<void>
  ) {
    super();
  }

  /** Objects found during the lifecycle traversal that direct touch can use. */
  get directTouchCandidates(): ReadonlySet<THREE.Object3D> {
    return this.interactionCandidates;
  }

  isScript = (object: THREE.Object3D): boolean =>
    (object as MaybeScript).isXRScript === true;

  hasTargetHandler = (
    object: THREE.Object3D,
    sourceType: InteractionSourceType
  ): boolean => {
    if (!this.isScript(object)) return false;

    const script = object as Script;
    const hooks =
      sourceType === 'direct-touch'
        ? DIRECT_TOUCH_TARGET_HOOKS
        : RAY_TARGET_HOOKS;
    // Manipulation targets are resolved separately for each hit.
    return hooks.some((hook) => this.hasIndexedHook(script, hook));
  };

  hasTargetHook = (
    object: THREE.Object3D,
    hook: TargetedInteractionHook
  ): boolean =>
    this.isScript(object) && this.hasIndexedHook(object as Script, hook);

  invokeTarget = (
    object: THREE.Object3D,
    hook: TargetedInteractionHook,
    argument: unknown
  ): void => {
    if (!this.isScript(object)) return;
    const script = object as Script;
    if (!this.hasOverriddenHook(script, hook)) return;
    this.callTargeted([script], hook, (target) =>
      TARGET_DISPATCH[hook](target, eventForTarget(argument, target))
    );
  };

  invokeGlobal = <Hook extends GlobalInteractionHook>(
    hook: Hook,
    event: GlobalInteractionEvent<Hook>
  ): void => {
    if (hook === 'onSelectStart') this.callSelectStart(event);
    else if (hook === 'onSelecting') this.callSelecting(event);
    else if (hook === 'onSelect') this.callSelect(event);
    else if (hook === 'onLongSelect')
      this.callLongSelect(event as LongSelectEvent);
    else this.callSelectEnd(event as SelectEndEvent);
  };

  invokeManipulation = (script: Script, event: ManipulationEvent): void => {
    if (!this.hasOverriddenHook(script, 'onObjectManipulate')) return;
    this.callTargeted([script], 'onObjectManipulate', (target) =>
      target.onObjectManipulate(event)
    );
  };

  invokeSemantic = (object: THREE.Object3D, callback: () => void): void => {
    this.callTargeted(
      [object as Script],
      'semantic control callback',
      callback
    );
  };

  private handleException(error: Error, script: Script, context: string) {
    console.error(
      `An error occurred in script ${
        script.name || script.constructor.name
      } [${context}]:`,
      error
    );

    this.dispatchEvent({
      type: ScriptsManagerEventType.EXCEPTION,
      scriptName: script.name || script.constructor.name,
      context,
      error,
      timestamp: performance.now(),
    });
  }

  private handleScriptError(
    error: unknown,
    script: Script,
    context: string
  ): void {
    const normalizedError =
      error instanceof Error ? error : new Error(String(error));
    if (!this.catchExceptions) throw normalizedError;
    this.handleException(normalizedError, script, context);
  }

  /** Reports an asynchronous subsystem error against its owning Script. */
  reportError(error: unknown, script: Script, context: string): void {
    this.handleScriptError(error, script, context);
  }

  /**
   * Calls one targeted hook along a captured Script path. Developer errors use
   * the same exception policy as global Script callbacks.
   */
  callTargeted(
    path: Iterable<Script>,
    context: string,
    callback: (script: Script) => void
  ): void {
    for (const script of path) {
      try {
        callback(script);
      } catch (error: unknown) {
        this.handleScriptError(error, script, context);
      }
    }
  }

  /**
   * Initializes a script and adds it to the set of scripts which will receive
   * callbacks. Concurrent calls share one initialization.
   * @param script - The script to initialize
   * @returns A promise which resolves when the script is initialized.
   */
  initScript(script: Script): Promise<void> {
    if (this.lifecycle.kind !== 'active') {
      return Promise.reject(new Error('ScriptsManager has been disposed.'));
    }

    const existing = this.scriptStates.get(script);
    if (existing) {
      if (existing.kind === 'active') return SCRIPT_READY;
      if (existing.kind === 'failed') return Promise.reject(existing.error);
      if (existing.connection === 'disconnected') {
        existing.connection = 'reconnected';
      }
      return existing.promise;
    }

    const entry: InitializingScriptState = {
      kind: 'initializing',
      generation: this.nextGeneration++,
      promise: SCRIPT_READY,
      connection: 'connected',
    };
    entry.promise = SCRIPT_READY.then(() =>
      this.finishInitialization(script, entry)
    );
    this.scriptStates.set(script, entry);
    return entry.promise;
  }

  private async finishInitialization(
    script: Script,
    entry: InitializingScriptState
  ): Promise<void> {
    let initializationError: Error | undefined;
    let activatedState: ActiveScriptState | undefined;
    try {
      try {
        await this.initScriptFunction(script);
      } catch (error: unknown) {
        initializationError =
          error instanceof Error ? error : new Error(String(error));
        this.handleException(initializationError, script, 'init');
      }

      if (
        this.lifecycle.kind !== 'active' ||
        entry.connection !== 'connected'
      ) {
        this.disposeScript(script);
      } else if (initializationError !== undefined) {
        this.scriptStates.set(script, {
          kind: 'failed',
          generation: entry.generation,
          error: initializationError,
        });
      } else {
        activatedState = {
          kind: 'active',
          generation: entry.generation,
          notifiedSimulator: false,
        };
        this.scriptStates.set(script, activatedState);
        this.indexScript(script);
      }
    } finally {
      if (this.scriptStates.get(script) === entry) {
        this.scriptStates.delete(script);
      }
    }

    if (activatedState) {
      this.replayPresentationState(script, activatedState);
      return;
    }

    if (
      this.lifecycle.kind === 'active' &&
      entry.connection === 'reconnected'
    ) {
      await this.initScript(script);
      return;
    }

    if (initializationError !== undefined) {
      throw initializationError;
    }
  }

  private replayPresentationState(
    script: Script,
    activeState: ActiveScriptState
  ): void {
    if (
      this.lifecycle.kind !== 'active' ||
      this.scriptStates.get(script) !== activeState
    ) {
      return;
    }
    if (this.presentation.kind === 'xr') {
      const {session} = this.presentation;
      if (activeState.notifiedXRSession === session) return;
      activeState.notifiedXRSession = session;
      if (this.hasIndexedHook(script, 'onXRSessionStarted')) {
        this.callTargeted([script], 'onXRSessionStarted', (target) =>
          target.onXRSessionStarted(session)
        );
      }
    } else if (this.presentation.kind === 'simulator') {
      if (activeState.notifiedSimulator) return;
      activeState.notifiedSimulator = true;
      if (this.hasIndexedHook(script, 'onSimulatorStarted')) {
        this.callTargeted([script], 'onSimulatorStarted', (target) =>
          target.onSimulatorStarted()
        );
      }
    }
  }

  /**
   * Uninitializes a script calling dispose and removes it from the set of
   * scripts which will receive callbacks. A pending initialization is disposed
   * after it finishes and is never activated.
   * @param script - The script to uninitialize.
   */
  uninitScript(script: Script): void {
    const state = this.scriptStates.get(script);
    if (!state) return;

    if (state.kind === 'initializing') {
      state.connection = 'disconnected';
      return;
    }

    this.scriptStates.delete(script);
    if (state.kind === 'active') {
      this.unindexScript(script);
    }
    this.disposeScript(script);
  }

  /** Disposes every Script generation and prevents further initialization. */
  dispose(): Promise<void> {
    if (this.lifecycle.kind !== 'active') {
      return this.lifecycle.promise;
    }

    const scriptsToDispose = new Set<Script>();
    const pending: Promise<void>[] = [];
    for (const [script, state] of this.scriptStates) {
      if (state.kind === 'initializing') {
        state.connection = 'disconnected';
        pending.push(state.promise);
      } else {
        scriptsToDispose.add(script);
        this.scriptStates.delete(script);
      }
    }

    this.hookScripts.clear();
    this.interactionCandidates = new Set();
    this.presentation = {kind: 'idle'};

    const disposalPromise: Promise<void> = Promise.resolve().then(() =>
      this.finishDisposal(scriptsToDispose, pending, disposalPromise)
    );
    this.lifecycle = {kind: 'disposing', promise: disposalPromise};
    return disposalPromise;
  }

  private async finishDisposal(
    scripts: ReadonlySet<Script>,
    pending: readonly Promise<void>[],
    disposalPromise: Promise<void>
  ): Promise<void> {
    let firstError: unknown;
    for (const script of scripts) {
      try {
        this.disposeScript(script);
      } catch (error: unknown) {
        firstError ??= error;
      }
    }

    const pendingResults = await Promise.allSettled(pending);
    if (!this.catchExceptions) {
      for (const result of pendingResults) {
        if (result.status === 'rejected') firstError ??= result.reason;
      }
    }
    this.scriptStates.clear();
    this.lifecycle = {kind: 'disposed', promise: disposalPromise};

    if (firstError !== undefined) throw firstError;
  }

  private disposeScript(script: Script): void {
    let firstError: Error | undefined;
    const run = (context: string, callback: () => void): void => {
      try {
        callback();
      } catch (error: unknown) {
        const normalizedError =
          error instanceof Error ? error : new Error(String(error));
        if (this.catchExceptions) {
          this.handleException(normalizedError, script, context);
        } else {
          firstError ??= normalizedError;
        }
      }
    };

    run('beforeDispose', () => this.beforeDispose?.(script));
    run('dispose', () => script.dispose());
    run('afterDispose', () => this.afterDispose?.(script));

    if (firstError) throw firstError;
  }

  private scanScene(
    scene: THREE.Scene,
    seenScripts: Set<Script>,
    nextInteractionCandidates: Set<THREE.Object3D>,
    syncPromises: Promise<void>[]
  ): void {
    const stack: THREE.Object3D[] = [scene];
    while (stack.length > 0) {
      const object = stack.pop()!;
      if (object.userData.xrblocksPrivate === true) continue;
      if (
        object.xb?.manipulation ||
        getSemanticControl(object) ||
        this.hasTargetHandler(object, 'direct-touch')
      ) {
        nextInteractionCandidates.add(object);
      }
      if ((object as MaybeScript).isXRScript) {
        const script = object as Script;
        seenScripts.add(script);
        const state = this.scriptStates.get(script);
        if (state?.kind !== 'active' && state?.kind !== 'failed') {
          syncPromises.push(this.initScript(script));
        }
      }
      for (let index = object.children.length - 1; index >= 0; index--) {
        stack.push(object.children[index]);
      }
    }
  }

  /**
   * Finds all scripts in the scene and initializes them or uninitializes them.
   * Returns a promise which resolves when all new scripts finish initializing.
   * @param scene - The main scene which is used to find scripts.
   */
  syncScriptsWithScene(
    scene: THREE.Scene
  ): Promise<PromiseSettledResult<void>[]> {
    if (this.lifecycle.kind !== 'active') {
      return Promise.reject(new Error('ScriptsManager has been disposed.'));
    }

    const seenScripts = new Set<Script>();
    const nextInteractionCandidates = new Set<THREE.Object3D>();
    const syncPromises: Promise<void>[] = [];
    this.scanScene(scene, seenScripts, nextInteractionCandidates, syncPromises);
    this.interactionCandidates = nextInteractionCandidates;

    const toUninit: Array<{script: Script; generation: number}> = [];
    for (const [script, state] of this.scriptStates) {
      if (seenScripts.has(script)) continue;
      if (state.kind === 'initializing') {
        syncPromises.push(state.promise);
      }
      toUninit.push({script, generation: state.generation});
    }

    for (const {script, generation} of toUninit) {
      if (this.lifecycle.kind !== 'active') break;
      if (this.scriptStates.get(script)?.generation !== generation) continue;
      this.uninitScript(script);
    }

    return syncPromises.length === 0
      ? NO_SCRIPT_CHANGES
      : Promise.allSettled(syncPromises);
  }

  callSelecting = (event: SelectEvent): void => {
    this.callHook('onSelecting', (script) => script.onSelecting(event));
  };

  callSqueezing = (controller: Controller): void => {
    const event = controllerSelectEvent(controller);
    this.callHook('onSqueezing', (script) => script.onSqueezing(event));
  };

  update = (time: number, frame: XRFrame): void => {
    this.callHook('update', (script) => script.update(time, frame));
  };

  physicsStep = (): void => {
    this.callHook('physicsStep', (script) => script.physicsStep());
  };

  callSelectStart = (event: SelectEvent): void => {
    this.callHook('onSelectStart', (script) => script.onSelectStart(event));
  };

  callSelectEnd = (event: SelectEndEvent): void => {
    this.callHook('onSelectEnd', (script) => script.onSelectEnd(event));
  };

  callSelect = (event: SelectEvent): void => {
    this.callHook('onSelect', (script) => script.onSelect(event));
  };

  callLongSelect = (event: LongSelectEvent): void => {
    this.callHook('onLongSelect', (script) => script.onLongSelect(event));
  };

  callSqueezeStart = (raw: ControllerEvent): void => {
    const event = controllerSelectEvent(raw.target);
    this.callHook('onSqueezeStart', (script) => script.onSqueezeStart(event));
  };

  callSqueezeEnd = (raw: ControllerEvent): void => {
    const event = controllerSelectEvent(raw.target);
    this.callHook('onSqueezeEnd', (script) => script.onSqueezeEnd(event));
  };

  callSqueeze = (raw: ControllerEvent): void => {
    const event = controllerSelectEvent(raw.target);
    this.callHook('onSqueeze', (script) => script.onSqueeze(event));
  };

  callKeyDown = (event: KeyEvent): void => {
    this.callHook('onKeyDown', (script) => script.onKeyDown(event));
  };

  callKeyUp = (event: KeyEvent): void => {
    this.callHook('onKeyUp', (script) => script.onKeyUp(event));
  };

  onXRSessionStarted = (session: XRSession): void => {
    if (this.lifecycle.kind !== 'active') return;
    this.presentation = {kind: 'xr', session};

    const snapshot = [...this.scriptStates.entries()];
    for (const [script, state] of snapshot) {
      if (this.lifecycle.kind !== 'active') return;
      if (
        this.scriptStates.get(script) !== state ||
        state.kind !== 'active' ||
        state.notifiedXRSession === session
      ) {
        continue;
      }
      state.notifiedXRSession = session;
      if (this.hasIndexedHook(script, 'onXRSessionStarted')) {
        this.callTargeted([script], 'onXRSessionStarted', (target) =>
          target.onXRSessionStarted(session)
        );
      }
    }
  };

  onXRSessionEnded = (): void => {
    if (this.lifecycle.kind !== 'active') return;
    if (this.presentation.kind !== 'xr') return;
    const endedSession = this.presentation.session;
    this.presentation = {kind: 'idle'};

    const snapshot = [...this.scriptStates.entries()];
    for (const [script, state] of snapshot) {
      if (this.lifecycle.kind !== 'active') return;
      if (
        this.scriptStates.get(script) !== state ||
        state.kind !== 'active' ||
        state.notifiedXRSession !== endedSession
      ) {
        continue;
      }
      state.notifiedXRSession = undefined;
      if (this.hasIndexedHook(script, 'onXRSessionEnded')) {
        this.callTargeted([script], 'onXRSessionEnded', (target) =>
          target.onXRSessionEnded()
        );
      }
    }
  };

  onSimulatorStarted = (): void => {
    if (this.lifecycle.kind !== 'active') return;
    if (this.presentation.kind === 'simulator') return;
    this.presentation = {kind: 'simulator'};

    const snapshot = [...this.scriptStates.entries()];
    for (const [script, state] of snapshot) {
      if (this.lifecycle.kind !== 'active') return;
      if (
        this.scriptStates.get(script) !== state ||
        state.kind !== 'active' ||
        state.notifiedSimulator
      ) {
        continue;
      }
      state.notifiedSimulator = true;
      if (this.hasIndexedHook(script, 'onSimulatorStarted')) {
        this.callTargeted([script], 'onSimulatorStarted', (target) =>
          target.onSimulatorStarted()
        );
      }
    }
  };

  private callHook(
    hook: GlobalScriptHook,
    callback: (script: Script) => void
  ): void {
    const scripts = this.hookScripts.get(hook);
    if (!scripts || scripts.size === 0) return;
    for (const script of [...scripts]) {
      if (this.scriptStates.get(script)?.kind !== 'active') continue;
      this.callTargeted([script], hook, callback);
    }
  }

  private hasOverriddenHook(script: Script, hook: IndexedScriptHook): boolean {
    return !isDefaultScriptMethod(Reflect.get(script, hook));
  }

  private hasIndexedHook(script: Script, hook: IndexedScriptHook): boolean {
    return this.hookScripts.get(hook)?.has(script) ?? false;
  }

  private getHookSet(hook: IndexedScriptHook): Set<Script> {
    let scripts = this.hookScripts.get(hook);
    if (!scripts) {
      scripts = new Set<Script>();
      this.hookScripts.set(hook, scripts);
    }
    return scripts;
  }

  private indexScript(script: Script): void {
    for (const hook of INDEXED_HOOKS) {
      if (this.hasOverriddenHook(script, hook)) {
        this.getHookSet(hook).add(script);
      }
    }
  }

  private unindexScript(script: Script): void {
    for (const scripts of this.hookScripts.values()) scripts.delete(script);
  }
}

function controllerSelectEvent(controller: Controller): SelectEvent {
  const type = controller.inputSource?.hand
    ? 'hand-ray'
    : controller.userData.isMouse
      ? 'mouse'
      : 'controller-ray';
  return {
    source: getInteractionSource(controller, type),
    stopPropagation() {},
    stopGlobalPropagation() {},
  };
}

function eventForTarget(argument: unknown, currentTarget: Script): unknown {
  if (!argument || typeof argument !== 'object') return argument;
  if (Reflect.get(argument, 'currentTarget') === currentTarget) return argument;
  const event = Object.create(Object.getPrototypeOf(argument)) as Record<
    PropertyKey,
    unknown
  >;
  Object.defineProperties(event, Object.getOwnPropertyDescriptors(argument));
  Object.defineProperty(event, 'currentTarget', {
    enumerable: true,
    configurable: true,
    value: currentTarget,
  });
  return event;
}
