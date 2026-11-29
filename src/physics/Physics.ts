import type {RapierWorld, RapierEventQueue} from './RapierTypes';

import {PhysicsOptions, RAPIERCompat} from './PhysicsOptions';

/**
 * Discriminated union representing the lifecycle state of {@link Physics}.
 */
export type PhysicsState =
  | {readonly kind: 'uninitialized'}
  | {
      readonly kind: 'initializing';
      readonly generation: number;
      readonly promise: Promise<void>;
    }
  | {
      readonly kind: 'initialized';
      readonly generation: number;
      readonly options: PhysicsOptions;
      readonly RAPIER: RAPIERCompat;
      readonly blendedWorld: RapierWorld;
      readonly eventQueue?: RapierEventQueue;
      readonly promise: Promise<void>;
    }
  | {readonly kind: 'disposed'};

export type PhysicsStateName = PhysicsState['kind'];

/**
 * Integrates the RAPIER physics engine into the XRCore lifecycle.
 * It sets up the physics in a blended world that combines virtual and physical
 * objects, steps the simulation forward in sync with the application's
 * framerate, and manages the lifecycle of physics-related objects.
 */
export class Physics {
  private internalState: PhysicsState = {kind: 'uninitialized'};
  private generation = 0;

  get state(): PhysicsStateName {
    return this.internalState.kind;
  }

  get options(): PhysicsOptions | undefined {
    return this.internalState.kind === 'initialized'
      ? this.internalState.options
      : undefined;
  }

  get RAPIER(): RAPIERCompat {
    if (this.internalState.kind !== 'initialized') {
      throw new Error(
        `Physics.RAPIER is unavailable while Physics is ${this.internalState.kind}.`
      );
    }
    return this.internalState.RAPIER;
  }

  get fps(): number {
    return this.internalState.kind === 'initialized'
      ? this.internalState.options.fps
      : 0;
  }

  get blendedWorld(): RapierWorld {
    if (this.internalState.kind !== 'initialized') {
      throw new Error(
        `Physics.blendedWorld is unavailable while Physics is ${this.internalState.kind}.`
      );
    }
    return this.internalState.blendedWorld;
  }

  get eventQueue(): RapierEventQueue | undefined {
    return this.internalState.kind === 'initialized'
      ? this.internalState.eventQueue
      : undefined;
  }

  get timestep(): number {
    return this.fps > 0 ? 1 / this.fps : 0;
  }

  /**
   * Asynchronously initializes the RAPIER physics engine and creates the
   * blendedWorld. This is called in Core before the physics simulation starts.
   */
  init({physicsOptions}: {physicsOptions: PhysicsOptions}): Promise<void> {
    if (
      this.internalState.kind === 'initializing' ||
      this.internalState.kind === 'initialized'
    ) {
      return this.internalState.promise;
    }
    if (this.internalState.kind === 'disposed') {
      return Promise.reject(
        new Error('Physics cannot initialize after it has been disposed.')
      );
    }
    const rapier = physicsOptions.RAPIER;
    if (!rapier) {
      return Promise.reject(
        new Error('PhysicsOptions.RAPIER is required to initialize Physics.')
      );
    }

    const generation = ++this.generation;
    const promise = Promise.resolve().then(() =>
      this.runInit(physicsOptions, rapier, generation)
    );
    this.internalState = {kind: 'initializing', generation, promise};
    return promise;
  }

  private async runInit(
    physicsOptions: PhysicsOptions,
    rapier: RAPIERCompat,
    generation: number
  ): Promise<void> {
    try {
      if (rapier.init) {
        await rapier.init();
      }
      if (
        this.internalState.kind !== 'initializing' ||
        this.internalState.generation !== generation
      ) {
        throw new Error(
          `Physics initialization aborted because Physics is ${this.internalState.kind}.`
        );
      }

      const blendedWorld = new rapier.World(physicsOptions.gravity);
      let eventQueue: RapierEventQueue | undefined;
      try {
        blendedWorld.timestep =
          physicsOptions.fps > 0 ? 1 / physicsOptions.fps : 0;
        if (physicsOptions.useEventQueue) {
          eventQueue = new rapier.EventQueue(true);
        }
      } catch (error: unknown) {
        try {
          blendedWorld.free();
        } catch {
          // Preserve the original initialization error.
        }
        throw error;
      }

      this.internalState = {
        kind: 'initialized',
        generation,
        options: physicsOptions,
        RAPIER: rapier,
        blendedWorld,
        eventQueue,
        promise: this.internalState.promise,
      };
    } catch (error: unknown) {
      if (
        this.internalState.kind === 'initializing' &&
        this.internalState.generation === generation
      ) {
        this.internalState = {kind: 'uninitialized'};
      }
      throw error;
    }
  }

  /**
   * Advances the physics simulation by one step.
   */
  physicsStep() {
    if (this.internalState.kind !== 'initialized') return;
    if (this.internalState.options.worldStep) {
      this.internalState.blendedWorld.step(this.internalState.eventQueue);
    }
  }

  /**
   * Frees the memory allocated by the RAPIER physics blendedWorld and event
   * queue. This is crucial for preventing memory leaks when the XR session
   * ends.
   */
  dispose() {
    const previousState = this.internalState;
    this.generation++;
    this.internalState = {kind: 'disposed'};

    if (previousState.kind !== 'initialized') return;

    let firstError: unknown;
    for (const free of [
      () => previousState.eventQueue?.free(),
      () => previousState.blendedWorld.free(),
    ]) {
      try {
        free();
      } catch (error: unknown) {
        firstError ??= error;
      }
    }
    if (firstError !== undefined) throw firstError;
  }
}
