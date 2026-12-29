import type {Intersection, Object3D, Vector3} from 'three';

type Hit = Pick<Intersection, 'object' | 'point'>;

/** A historical world-space hit, or the reason not to act on a reference. */
export type PointingResult =
  | {status: 'match'; object: Object3D; point: Vector3}
  | {status: 'ambiguous' | 'missing'};

const HISTORY_MS = 10_000;
const MAX_GAP_MS = 100;
const MIN_TARGET_COVERAGE = 2 / 3;

/**
 * A short, application-owned history for one pointing source. Use the same
 * monotonic millisecond clock for samples and spoken or visual cues.
 *
 * Only `record()` advances the 10-second window. If you stop recording to
 * wait for a reply, the history keeps references to hit objects. Call
 * `clear()` when you're done with them.
 */
export class PointingHistory {
  private readonly samples: Array<{time: number; hit: Hit | null}> = [];

  /** Record a resolved ray hit or null on a miss, including tracking loss. */
  record(timeMs: number, hit: Hit | null): void {
    const last = this.samples.at(-1);
    if (!Number.isFinite(timeMs) || (last && timeMs < last.time)) {
      throw new RangeError(
        'Pointing samples require nondecreasing finite times.'
      );
    }
    const cutoff = timeMs - HISTORY_MS;
    let sample = last?.time === timeMs ? this.samples.pop() : undefined;
    // Retain a hit spanning the cutoff, but never bridge a tracking gap.
    while (
      this.samples.length &&
      (this.samples[0].time < cutoff - MAX_GAP_MS ||
        this.samples[1]?.time <= cutoff)
    ) {
      sample = this.samples.shift();
    }
    sample ??= {time: timeMs, hit: null};
    sample.time = timeMs;
    if (hit && sample.hit) {
      sample.hit.object = hit.object;
      sample.hit.point.copy(hit.point);
    } else {
      sample.hit = hit && {object: hit.object, point: hit.point.clone()};
    }
    this.samples.push(sample);
  }

  /**
   * Resolve a past interval. One object must cover at least two thirds of
   * its duration. Return that object's sampled point nearest the midpoint.
   * Misses and gaps above 100 ms count as unobserved time.
   *
   * Coverage is per `hit.object`. If the ray hits different leaf meshes of
   * one model, the result can be `ambiguous`. Use a single hit mesh or a
   * shared hit proxy for the model.
   */
  resolve(startMs: number, endMs: number): PointingResult {
    const duration = endMs - startMs;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError('Expected a finite, positive pointing interval.');
    }
    const middle = startMs + duration / 2;
    const last = this.samples.at(-1);
    if (!last || endMs <= last.time - HISTORY_MS) return {status: 'missing'};
    const start = Math.max(startMs, last.time - HISTORY_MS);
    const targets = new Map<
      Object3D,
      {ms: number; distance: number; point: Vector3}
    >();
    let observed = 0;
    for (let i = 0; i + 1 < this.samples.length; i++) {
      const {time, hit} = this.samples[i];
      if (time >= endMs) break;
      const next = this.samples[i + 1].time;
      if (!hit || next <= start || next - time > MAX_GAP_MS) continue;
      const ms = Math.min(next, endMs) - Math.max(time, start);
      observed += ms;
      const target = targets.get(hit.object) ?? {
        ms: 0,
        distance: Infinity,
        point: hit.point,
      };
      target.ms += ms;
      const distance = Math.abs(time - middle);
      if (distance < target.distance) {
        target.distance = distance;
        target.point = hit.point;
      }
      targets.set(hit.object, target);
    }
    const required = duration * MIN_TARGET_COVERAGE;
    for (const [object, target] of targets) {
      if (target.ms >= required) {
        return {status: 'match', object, point: target.point.clone()};
      }
    }
    return {status: observed >= required ? 'ambiguous' : 'missing'};
  }

  /** Release retained objects when the source or scene changes. */
  clear(): void {
    this.samples.length = 0;
  }
}
