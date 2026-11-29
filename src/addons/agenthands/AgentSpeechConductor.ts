import type {GestureStep} from './AgentGestures';

// Extra time after the estimated speech duration before the hands rest, so the
// last gesture holds briefly rather than snapping back the instant TTS ends.
const REST_DELAY_S = 0.8;

// Speech-duration estimate: a per-character rate with a floor so even a very
// short reply leaves time for its gestures to play.
const MIN_SPEECH_DURATION_S = 1.2;
const SECONDS_PER_CHAR = 0.06;

/**
 * Estimates how long `text` takes to speak, in seconds. Used to schedule the
 * gesture timeline when the synthesizer does not report its own duration.
 * @param text - The text to be spoken.
 * @returns The estimated duration in seconds.
 */
export function estimateSpeechDuration(text: string): number {
  return Math.max(MIN_SPEECH_DURATION_S, text.length * SECONDS_PER_CHAR);
}

/**
 * The minimal speech-synthesizer surface the conductor uses: speak some text,
 * and (optionally) report word boundaries as they are spoken.
 */
export interface SpeechSynthesizerLike {
  /** Speaks the text. May resolve when finished. */
  speak(text: string): Promise<unknown> | void;
  /** Cancels any active speech utterance, if supported. */
  cancel?(): void;
  /** Called with the character index into the text as each word begins. */
  onBoundaryCallback?: ((charIndex: number) => void) | undefined;
}

/** One entry on the conductor's timeline. */
export interface TimelineEntry {
  /** Seconds from the start at which this entry fires. */
  at: number;
  /** A gesture step to play. */
  step?: GestureStep;
  /** Marks the end of speech: clears speaking and calls `onRest`. */
  rest?: boolean;
  /** Advances to another scripted line (calls `onNext`). */
  next?: number;
}

/** Callbacks the conductor invokes as the timeline plays. */
export interface AgentSpeechConductorCallbacks {
  /** Play a gesture step (pose, motion, or point). */
  onStep: (step: GestureStep) => void;
  /** Return the hands to rest at the end of speech. */
  onRest: () => void;
  /** Advance to a scripted line index (scripted mode only). */
  onNext?: (index: number) => void;
}

type ActiveSpeechState = {
  kind: 'speaking';
  generation: number;
  queue: TimelineEntry[];
  timer: number;
  fired: Set<GestureStep>;
  boundaryCallback?: (charIndex: number) => void;
};

type ActiveTimelineState = {
  kind: 'timeline';
  generation: number;
  queue: TimelineEntry[];
  timer: number;
  fired: Set<GestureStep>;
};

type ConductorState = {kind: 'idle'} | ActiveSpeechState | ActiveTimelineState;

export type AgentSpeechConductorState = ConductorState['kind'];

/**
 * Synchronizes gesture playback with spoken text: the "TTS timestamp matcher".
 * A timed queue is the guaranteed driver (it works regardless of the voice),
 * and when the synthesizer emits word boundaries the conductor additionally
 * fires pending steps a touch early for tighter sync. Each step plays at most
 * once per utterance, so a step fired early on a boundary is not replayed when
 * the timed queue reaches it (which matters for animated motions).
 */
export class AgentSpeechConductor {
  private conductorState: ConductorState = {kind: 'idle'};
  private generation = 0;
  private readonly synth?: SpeechSynthesizerLike | null;
  private readonly callbacks: AgentSpeechConductorCallbacks;

  /**
   * @param options - The synthesizer to speak through (optional) and the
   *     callbacks that apply the timeline to the hands.
   */
  constructor(
    options: {
      synthesizer?: SpeechSynthesizerLike | null;
    } & AgentSpeechConductorCallbacks
  ) {
    this.synth = options.synthesizer;
    this.callbacks = options;
  }

  /** Current playback mode of the conductor. */
  get state(): AgentSpeechConductorState {
    return this.conductorState.kind;
  }

  /** Whether the agent is currently speaking. */
  get speaking(): boolean {
    return this.conductorState.kind === 'speaking';
  }

  /**
   * Speaks `text` and plays its gesture `steps` in sync. The timed queue fires
   * each step at its estimated time and rests at the end; if the voice emits
   * boundaries, matching steps fire early for tighter timing.
   * @param text - The text to speak.
   * @param steps - The timed gesture steps for `text`.
   * @param duration - Estimated spoken duration of `text`, in seconds.
   */
  speak(text: string, steps: GestureStep[], duration: number) {
    this.clearActiveBoundaryCallback_();
    const generation = ++this.generation;
    const queue: TimelineEntry[] = [
      ...steps.map((step) => ({at: step.at, step})),
      {at: duration + REST_DELAY_S, rest: true},
    ];
    const speechState: ActiveSpeechState = {
      kind: 'speaking',
      generation,
      queue,
      timer: 0,
      fired: new Set<GestureStep>(),
    };
    this.conductorState = speechState;

    const synth = this.synth;
    if (synth?.speak) {
      const pending = [...steps];
      const boundaryCallback = (charIndex: number) => {
        if (
          this.conductorState !== speechState ||
          this.generation !== generation
        ) {
          return;
        }
        while (pending.length && pending[0].charIndex <= charIndex) {
          this.fireStep_(speechState, pending.shift()!);
        }
      };
      speechState.boundaryCallback = boundaryCallback;
      synth.onBoundaryCallback = boundaryCallback;

      const clearIfCurrent = () => {
        if (
          this.generation === generation &&
          synth.onBoundaryCallback === boundaryCallback
        ) {
          synth.onBoundaryCallback = undefined;
        }
        if (speechState.boundaryCallback === boundaryCallback) {
          speechState.boundaryCallback = undefined;
        }
      };

      // Clear the callback only if this utterance is still the active
      // generation, whether speak() throws synchronously or rejects later.
      try {
        Promise.resolve(synth.speak(text))
          .catch(() => {})
          .finally(clearIfCurrent);
      } catch {
        clearIfCurrent();
      }
    }
  }

  /**
   * Plays a bare timeline with no speech, e.g. a scripted (no-key) demo line.
   * @param entries - The timeline entries to play.
   */
  playTimeline(entries: TimelineEntry[]) {
    this.clearActiveBoundaryCallback_();
    const generation = ++this.generation;
    if (entries.length === 0) {
      this.conductorState = {kind: 'idle'};
      return;
    }
    this.conductorState = {
      kind: 'timeline',
      generation,
      queue: [...entries],
      timer: 0,
      fired: new Set<GestureStep>(),
    };
  }

  /**
   * Stops any active speech or scripted timeline, clearing pending entries and
   * detaching any synthesizer boundary callback owned by this conductor.
   */
  stop() {
    this.clearActiveBoundaryCallback_();
    this.generation++;
    this.conductorState = {kind: 'idle'};
    this.synth?.cancel?.();
  }

  /**
   * Advances the timeline, firing each entry whose time has arrived.
   * @param dt - Elapsed time since the last tick, in seconds.
   */
  tick(dt: number) {
    if (this.conductorState.kind === 'idle') return;
    let active: ActiveSpeechState | ActiveTimelineState = this.conductorState;
    const generation = active.generation;
    active.timer += dt;

    while (
      this.conductorState === active &&
      this.generation === generation &&
      active.queue.length &&
      active.timer >= active.queue[0].at
    ) {
      const entry = active.queue.shift()!;
      if (entry.rest) {
        this.clearActiveBoundaryCallback_();
        if (active.queue.length === 0) {
          this.conductorState = {kind: 'idle'};
        } else {
          const nextState: ActiveTimelineState = {
            kind: 'timeline',
            generation,
            queue: active.queue,
            timer: active.timer,
            fired: active.fired,
          };
          this.conductorState = nextState;
          active = nextState;
        }
        this.callbacks.onRest();
      } else if (entry.step) {
        this.fireStep_(active, entry.step);
      }
      if (entry.next !== undefined && this.generation === generation) {
        this.callbacks.onNext?.(entry.next);
      }
    }

    if (
      this.conductorState === active &&
      active.kind === 'timeline' &&
      active.queue.length === 0
    ) {
      this.conductorState = {kind: 'idle'};
    }
  }

  private clearActiveBoundaryCallback_() {
    if (
      this.conductorState.kind === 'speaking' &&
      this.conductorState.boundaryCallback &&
      this.synth &&
      this.synth.onBoundaryCallback === this.conductorState.boundaryCallback
    ) {
      this.synth.onBoundaryCallback = undefined;
      this.conductorState.boundaryCallback = undefined;
    }
  }

  // Plays a step at most once per utterance (boundary firing and the timed
  // queue both route through here, so a step never plays twice).
  private fireStep_(
    state: ActiveSpeechState | ActiveTimelineState,
    step: GestureStep
  ) {
    if (state.fired.has(step)) return;
    state.fired.add(step);
    this.callbacks.onStep(step);
  }
}
