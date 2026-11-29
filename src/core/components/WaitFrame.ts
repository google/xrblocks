interface FrameWaiter {
  readonly resolve: () => void;
  readonly reject: (reason: unknown) => void;
  cleanup?: () => void;
}

type WaitFrameState =
  | {readonly kind: 'active'; waiters: Set<FrameWaiter>}
  | {readonly kind: 'disposed'};

export interface WaitFrameOptions {
  readonly signal?: AbortSignal;
}

function getAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const error = new Error(
    signal.reason !== undefined
      ? String(signal.reason)
      : 'WaitFrame wait was aborted.'
  );
  error.name = 'AbortError';
  return error;
}

export class WaitFrame {
  private state: WaitFrameState = {kind: 'active', waiters: new Set()};

  /**
   * Executes all waiters queued prior to this frame tick. Any re-entrant
   * `waitFrame()` calls invoked while resolving are queued for the next frame.
   */
  onFrame(): void {
    if (this.state.kind !== 'active' || this.state.waiters.size === 0) {
      return;
    }
    const pending = this.state.waiters;
    this.state.waiters = new Set();
    for (const waiter of pending) {
      waiter.cleanup?.();
      try {
        waiter.resolve();
      } catch (e) {
        console.error(e);
      }
    }
  }

  /**
   * Wait for the next frame. Rejects if disposed or if `options.signal` aborts.
   */
  waitFrame(options?: WaitFrameOptions): Promise<void> {
    if (this.state.kind === 'disposed') {
      return Promise.reject(new Error('WaitFrame has been disposed.'));
    }
    const signal = options?.signal;
    if (signal?.aborted) {
      return Promise.reject(getAbortError(signal));
    }

    const activeState = this.state;
    return new Promise<void>((resolve, reject) => {
      const waiter: FrameWaiter = {resolve, reject};
      if (signal) {
        const onAbort = () => {
          if (activeState.waiters.delete(waiter)) {
            waiter.cleanup = undefined;
            reject(getAbortError(signal));
          }
        };
        signal.addEventListener('abort', onAbort, {once: true});
        waiter.cleanup = () => {
          signal.removeEventListener('abort', onAbort);
          waiter.cleanup = undefined;
        };
      }
      activeState.waiters.add(waiter);
    });
  }

  /**
   * Transitions to the disposed state and rejects all pending frame waiters.
   */
  dispose(): void {
    if (this.state.kind === 'disposed') {
      return;
    }
    const pending = this.state.waiters;
    this.state = {kind: 'disposed'};
    const error = new Error('WaitFrame has been disposed.');
    for (const waiter of pending) {
      waiter.cleanup?.();
      waiter.reject(error);
    }
  }
}
