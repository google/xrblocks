export type TimedMotionTick = (
  elapsedMs: number,
  tickMs: number,
  durationMs: number
) => void;

export class EmbodiedControlAbortedError extends Error {
  constructor(message = 'EmbodiedControl step was cancelled.') {
    super(message);
    this.name = 'EmbodiedControlAbortedError';
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  const reason = signal.reason;
  if (reason instanceof Error) throw reason;
  throw new EmbodiedControlAbortedError(
    typeof reason === 'string' ? reason : undefined
  );
}

function nextAnimationFrame(signal?: AbortSignal) {
  throwIfAborted(signal);
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let rafId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (rafId !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      cleanup();
      try {
        throwIfAborted(signal);
      } catch (error) {
        reject(error);
      }
    };

    const onFrame = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    signal?.addEventListener('abort', onAbort, {once: true});
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(onFrame);
    } else {
      timeoutId = setTimeout(onFrame, 0);
    }
  });
}

export async function runTimedMotion(options: {
  requestedDurationMs: number;
  tickMs: number;
  realTime: boolean;
  applyTick: TimedMotionTick;
  signal?: AbortSignal;
}) {
  const {requestedDurationMs, tickMs, realTime, applyTick, signal} = options;
  const durationMs = requestedDurationMs;
  let elapsedMs = 0;

  throwIfAborted(signal);

  const advanceTo = (targetElapsedMs: number) => {
    while (elapsedMs < targetElapsedMs) {
      throwIfAborted(signal);
      const currentTickMs = Math.min(
        tickMs,
        targetElapsedMs - elapsedMs,
        durationMs - elapsedMs
      );
      elapsedMs += currentTickMs;
      applyTick(elapsedMs, currentTickMs, durationMs);
    }
  };

  if (!realTime) {
    advanceTo(durationMs);
    return;
  }

  const startedAt = performance.now();
  while (elapsedMs < durationMs) {
    await nextAnimationFrame(signal);
    throwIfAborted(signal);
    const targetElapsedMs = Math.min(
      durationMs,
      Math.max(0, performance.now() - startedAt)
    );
    const currentTickMs = targetElapsedMs - elapsedMs;
    if (currentTickMs <= 0) continue;

    elapsedMs = targetElapsedMs;
    applyTick(elapsedMs, currentTickMs, durationMs);
  }
}
