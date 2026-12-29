/**
 * Prompt-driven skeletal motion synthesis and creature-aware motion idea
 * generation for XR Blocks `generative3d`.
 *
 * Routes model invocations through the shared {@link callGeminiRigClient}
 * helper (`xb.AI` / `@google/genai` with `store: false` by default, or
 * explicit/proxy REST endpoints) and compiles structured JSON motion plans via
 * {@link compileMotionPlan}.
 */

import type {GeminiUsageMetadata} from 'xrblocks';

import {
  GeminiTimeoutError,
  callGeminiRigClient,
  createAbortError,
  isAbortError,
  isXbGeminiAvailable,
  sanitizeErrorMessage,
} from './GeminiRigClient.js';
import {compileMotionPlan} from './MotionCompiler.js';
import {
  extractRigDescriptor,
  isRecord,
  roundNum,
  selectMotionGroundContactMode,
  selectMotionRepresentation,
  stripJsonFences,
} from './MotionDescriptor.js';
import type {
  CompiledMotionAnimation,
  MotionGenerationMetrics,
  MotionGenerationOptions,
  MotionGenerationResult,
  MotionIdeaOptions,
  MotionIdeaResult,
  MotionReferenceImageInput,
  NormalizedReferenceImage,
  RigDescriptor,
  RigSkeletonData,
  RiggedMeshResult,
} from './RiggingTypes.js';
import {DEFAULT_VISION_RIGGING_MODEL} from './SkeletonTriangulation.js';

/** Default Gemini model used by {@link generateMotion}. */
export const DEFAULT_MOTION_MODEL = DEFAULT_VISION_RIGGING_MODEL;

/** Default low-latency Gemini model used by {@link suggestMotionIdea}. */
export const DEFAULT_MOTION_IDEA_MODEL = 'gemini-helium';

const FALLBACK_MOTION_IDEAS: Record<string, readonly string[]> = {
  humanoid: [
    'cheerful bouncing walk cycle',
    'friendly waving greeting with a head tilt',
    'enthusiastic jumping celebration dance',
    'heroic martial arts ready stance',
  ],
  winged_quadruped: [
    'dramatic dragon roar rearing up with spread wings',
    'stealthy quadruped prowl stalking low',
    'playful bouncy bow with wagging tail',
    'powerful flying wingbeat soaring forward',
  ],
  quadruped: [
    'stealthy quadruped prowl stalking low with swaying tail',
    'playful bouncy bow with wagging tail',
    'alert sniffing stride lifting head and swaying tail',
    'rhythmic stomping walk swaying hips and shoulders',
  ],
  swimmer: [
    'smooth underwater S-wave swim with tail propulsion',
    'agile banking swim turn tilting pectoral fins',
    'coiled tail lunge strike lunging forward',
  ],
  arthropod: [
    'alternating tripod skittering walk across the ground',
    'defensive threat pose raising front legs',
    'curious crouching creep shifting body side to side',
  ],
  cephalopod: [
    'undulating radial tentacle swimming pulse',
    'playful waving of radiating tentacles',
    'rhythmic seafloor crawl curling tentacles forward',
  ],
};

// ============================================================================
// Reference Image Normalization & Prompt Engineering
// ============================================================================

export function normalizeReferenceImage(
  img: MotionReferenceImageInput | null | undefined
): NormalizedReferenceImage | null {
  if (!img) return null;
  if (typeof img === 'string') {
    if (img.startsWith('data:')) {
      const commaIdx = img.indexOf(',');
      if (commaIdx < 0) return null;
      const hdr = img.slice(0, commaIdx);
      const data = img.slice(commaIdx + 1);
      const m = hdr.match(/data:([^;]+);/);
      return {
        label: 'reference_view',
        mimeType: m ? m[1] : 'image/png',
        base64: data,
      };
    }
    return {label: 'reference_view', mimeType: 'image/png', base64: img};
  }
  let base64 = img.base64 ?? img.imageBase64 ?? null;
  let mimeType = img.mimeType ?? img.imageMimeType ?? 'image/png';
  if (!base64 && typeof img.dataUrl === 'string' && img.dataUrl.includes(',')) {
    const commaIdx = img.dataUrl.indexOf(',');
    const hdr = img.dataUrl.slice(0, commaIdx);
    base64 = img.dataUrl.slice(commaIdx + 1);
    const m = hdr.match(/data:([^;]+);/);
    if (m) mimeType = m[1];
  }
  if (!base64) return null;
  return {
    label: String(img.label ?? img.name ?? 'reference_view'),
    mimeType,
    base64,
  };
}

function buildSharedSkeletonContext(
  descriptor: RigDescriptor,
  actionPrompt: string,
  hasImages: boolean
): string {
  const compactBones = descriptor.bones.map((b) => ({
    name: b.name,
    parent: b.parent,
    chain: b.chain,
    rest_pos: b.restPosNorm,
    rest_dir: b.restDir,
    len: b.lengthNorm,
  }));

  const wingElev = descriptor.postureSummary.wingRestElevDeg;
  const wingNote =
    descriptor.postureSummary.hasWings && wingElev
      ? `Measured wing rest elevation above horizontal: Left=${wingElev.l}°, Right=${wingElev.r}°. Remember all angles are DELTAS from this rest pose!`
      : 'This character does not have wing chains.';

  return [
    'You are an expert 3D creature technical animator authoring a seamless looping 3D skeletal animation for Three.js.',
    `TARGET ACTION PROMPT: "${actionPrompt}"`,
    hasImages
      ? 'Reference image(s) of the character in its REST/BIND pose are attached. Respect its silhouette, limb proportions, and wing/tail layout.'
      : '',
    '',
    'CHARACTER SKELETON (character-local normalized coordinates [left, up, forward]):',
    JSON.stringify({
      root: descriptor.rootBoneName,
      posture: descriptor.postureSummary,
      chains: descriptor.chains,
      bones: compactBones,
    }),
    wingNote,
    '',
    'STRICT RIGHT-HANDED ROTATION SIGN CONVENTIONS (all values in DEGREES as DELTAS from rest pose):',
    '- pitch (around character RIGHT axis):',
    '  * Forward chains (hips/spine/chest/neck/head): +pitch tilts UP (rearing up / looking up), -pitch tilts DOWN (crouching / bowing).',
    '  * Downward legs (front_*/back_*/leg_*): +pitch swings leg FORWARD, -pitch swings leg BACKWARD (and bends knees/elbows backward!).',
    '  * Backward tail (tail_*): -pitch lifts tail UP, +pitch lowers tail DOWN.',
    '  * Lateral wings (wing_*): +pitch tilts leading edge UP (nose-up feathering), -pitch tilts leading edge DOWN.',
    '- yaw (around character UP axis):',
    "  * Forward chains (chest/neck/head): +yaw turns toward character's LEFT, -yaw turns toward character's RIGHT.",
    "  * Backward tail (tail_*): +yaw wags tail toward character's RIGHT, -yaw wags tail toward character's LEFT.",
    '  * Wings: wing_*_l +yaw sweeps BACKWARD (-yaw forward); wing_*_r +yaw sweeps FORWARD (-yaw backward).',
    '- roll (around character FORWARD axis):',
    '  * CRITICAL SYMMETRIC WING FLAP RULE: wing_*_l +roll lifts LEFT wing UP (-roll flaps DOWN). wing_*_r -roll lifts RIGHT wing UP (+roll flaps DOWN)!',
    '  * Therefore, for symmetric bilateral wingbeats, wing_*_l and wing_*_r MUST have OPPOSITE roll signs and OPPOSITE yaw signs (and SAME pitch sign)!',
    '  * Trunk/head: +roll tilts right (left side rises), -roll tilts left.',
    '- root_offset: [left, up, forward] as FRACTIONS of character extent (typical range -0.12 to +0.18).',
    '',
    'BIOMECHANICS & SKINNING SAFETY:',
    `- Use expressive, unmistakably readable poses that clearly portray "${actionPrompt}", with coordinated whole-body motion (spine, neck, head, wings, tail, legs, and root bounce/shift).`,
    '- Use progressive distal follow-through / phase lag along multi-segment chains (wing root->elbow->wrist, neck, tail).',
    `- Keep per-bone angles anatomically plausible (typically 8–35° per joint). Distribute bends across serial chains: e.g. use \`${descriptor.rootBoneName}\` pitch for whole-body rear-up/crouch tilt instead of stacking +30° on every spine+neck+head bone simultaneously (total neck+head bend should stay <=42°!).`,
    '- Use ONLY exact bone names (and chain names) present in the skeleton JSON above.',
    '- Output COMPACT minified single-line JSON (no indentation or extra whitespace). Omit stationary [0,0,0] bones and zero-amplitude channels!',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildKeyframePrompt(
  descriptor: RigDescriptor,
  actionPrompt: string,
  hasImages = false
): string {
  return [
    buildSharedSkeletonContext(descriptor, actionPrompt, hasImages),
    '',
    'OUTPUT FORMAT — SPARSE KEYFRAME POSE SEQUENCE JSON (strict JSON only, no markdown):',
    'Return 8 keyframes spanning one seamless loop (phases 0.0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875 — cyclic spline automatically wraps 0.875 smoothly back to 0.0!).',
    'Schema:',
    '{',
    '  "clip_name": "ShortCamelCaseName",',
    '  "duration_sec": 1.4,',
    '  "description": "1-sentence biomechanical summary",',
    '  "keyframes": [',
    '    {',
    '      "phase": 0.0,',
    '      "label": "short_beat_name",',
    '      "root_offset": [left_frac, up_frac, fwd_frac],',
    '      "bones": {',
    '        "<bone_name>": [pitch_deg, yaw_deg, roll_deg]',
    '      }',
    '    }',
    '  ]',
    '}',
    'Include every moving bone across all 8 keyframes (omit stationary bones or set [0,0,0]). Ensure smooth progression from phase 0.875 back into phase 0.0!',
  ].join('\n');
}

export function buildHarmonicPrompt(
  descriptor: RigDescriptor,
  actionPrompt: string,
  hasImages = false
): string {
  return [
    buildSharedSkeletonContext(descriptor, actionPrompt, hasImages),
    '',
    'OUTPUT FORMAT — COMPACT PARAMETRIC HARMONIC & TRAVELING-WAVE JSON (strict JSON only, no markdown):',
    'Each channel evaluates analytically over phase p in [0, 1) as:',
    '  val(p) = base + amp*scale*sin(2*pi*(freq*p + phase_i)) + amp2*scale*sin(2*pi*(2*freq*p + phase2_i))',
    'For chain-level traveling waves (bone index i = 0, 1, 2... from proximal to distal):',
    '  phase_i = phase - i * lag_per_bone,  phase2_i = phase2 - 2 * i * lag_per_bone,  scale = max(0.15, 1 + i * amp_growth).',
    'CRITICAL: "freq" MUST be a positive integer (1, 2, or 3) so the loop is mathematically exact!',
    'Use optional 2nd harmonic ("amp2", "phase2") for asymmetric timings (e.g., sharper knee lift during swing, fast wing downstroke, or holding a dramatic roar pose!).',
    'Bones listed in "bones" override that specific axis from "chains" (unspecified axes still inherit from "chains").',
    'Schema:',
    '{',
    '  "clip_name": "ShortCamelCaseName",',
    '  "duration_sec": 1.4,',
    '  "description": "1-sentence biomechanical summary",',
    '  "root": {',
    '    "left":    {"base": 0, "amp": 0, "freq": 1, "phase": 0},',
    '    "up":      {"base": 0.05, "amp": 0.04, "freq": 1, "phase": -0.15},',
    '    "forward": {"base": 0, "amp": 0.01, "freq": 1, "phase": 0}',
    '  },',
    '  "chains": {',
    '    "wing_l": {',
    '      "roll":  {"base": 4, "amp": 28, "freq": 1, "phase": 0.25, "lag_per_bone": 0.13, "amp_growth": -0.15},',
    '      "pitch": {"base": 0, "amp": 10, "freq": 1, "phase": 0.0,  "lag_per_bone": 0.10, "amp_growth": -0.2}',
    '    },',
    '    "wing_r": {',
    '      "roll":  {"base": -4, "amp": -28, "freq": 1, "phase": 0.25, "lag_per_bone": 0.13, "amp_growth": -0.15},',
    '      "pitch": {"base": 0, "amp": 10, "freq": 1, "phase": 0.0,  "lag_per_bone": 0.10, "amp_growth": -0.2}',
    '    }',
    '  },',
    '  "bones": {',
    '    "<bone_name>": {',
    '      "pitch": {"base": 0, "amp": 20, "freq": 1, "phase": 0.0, "amp2": 6, "phase2": 0.25}',
    '    }',
    '  }',
    '}',
    'NOTE: Notice in the wing example above how wing_r has OPPOSITE base & amp signs on roll so both wings flap UP and DOWN together symmetrically! Rely on "chains" for multi-bone traveling waves and only list individual entries in "bones" when a joint genuinely differs from its chain.',
  ].join('\n');
}

// ============================================================================
// Motion Generation Entrypoint
// ============================================================================

/**
 * Generates a playable, seamless looping `THREE.AnimationClip` from a rigged
 * character, optional 1–2 reference views, and a natural-language action prompt.
 */
export async function generateMotion(
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
  actionPrompt: string,
  options: MotionGenerationOptions = {}
): Promise<MotionGenerationResult> {
  const {
    ai = null,
    apiKey = null,
    representation: requestedRep = 'auto',
    model = DEFAULT_MOTION_MODEL,
    thinkingLevel = 'low',
    temperature = 0.25,
    fps = 30,
    referenceImages = [],
    clipName = null,
    enableClamp = true,
    autoDampOnStretch = false,
    auditDeformation = false,
    maxAllowedStretch = 2.4,
    sampleCount = 12,
    groundContact: requestedGroundContact = 'auto',
    apiEndpoint,
    fetchImpl,
    callModel,
    timeoutMs = 90000,
    maxRetries = 3,
    retryBaseDelayMs = 4000,
    signal,
  } = options;

  if (signal?.aborted) {
    throw createAbortError('Motion generation was cancelled.');
  }
  const trimmedPrompt =
    typeof actionPrompt === 'string' ? actionPrompt.trim() : '';
  if (!trimmedPrompt) {
    throw new Error('actionPrompt must be a non-empty string.');
  }
  if (
    requestedRep !== 'auto' &&
    requestedRep !== 'keyframes' &&
    requestedRep !== 'harmonic'
  ) {
    throw new Error(
      `Invalid representation "${String(requestedRep)}"; expected "auto", "keyframes", or "harmonic".`
    );
  }

  const representation = selectMotionRepresentation(
    trimmedPrompt,
    requestedRep
  );
  const descriptor = extractRigDescriptor(rigOrSkeleton);
  const normImages = (Array.isArray(referenceImages) ? referenceImages : [])
    .map((img) => normalizeReferenceImage(img))
    .filter((img): img is NormalizedReferenceImage => img !== null)
    .slice(0, 2);

  const promptText =
    representation === 'keyframes'
      ? buildKeyframePrompt(descriptor, trimmedPrompt, normImages.length > 0)
      : buildHarmonicPrompt(descriptor, trimmedPrompt, normImages.length > 0);

  let rawText = '';
  let usage: GeminiUsageMetadata = {};
  let latencyMs = 0;
  let retriesUsed = 0;

  if (callModel) {
    const t0 = performance.now();
    const out = await callModel({
      prompt: promptText,
      images: normImages,
      model,
      thinkingLevel,
      temperature,
      signal,
    });
    if (signal?.aborted) {
      throw createAbortError('Motion generation was cancelled.');
    }
    latencyMs = roundNum(performance.now() - t0, 1);
    if (typeof out === 'string') {
      rawText = out;
    } else {
      rawText = out?.text ?? '';
      usage = out?.usageMetadata ?? {};
    }
  } else {
    const t0 = performance.now();
    const res = await callGeminiRigClient({
      ai,
      apiKey,
      apiEndpoint,
      fetchImpl,
      model,
      prompt: promptText,
      images: normImages.map((img) => ({
        label: `Reference view (${img.label}):`,
        mimeType: img.mimeType,
        data: img.base64,
      })),
      responseMimeType: 'application/json',
      thinkingLevel,
      temperature,
      timeoutMs,
      maxRetries,
      retryBaseDelayMs,
      signal,
    });
    latencyMs = roundNum(performance.now() - t0, 1);
    rawText = res.text;
    usage = res.usage ?? {};
    retriesUsed = res.retriesUsed;
  }

  const cleanedText = stripJsonFences(rawText);
  const baseMetrics: MotionGenerationMetrics = {
    model,
    thinkingLevel,
    numRefImages: normImages.length,
    latencyMs,
    retriesUsed,
    parseSuccess: false,
    promptTokens: usage.promptTokenCount ?? null,
    outputTokens: usage.candidatesTokenCount ?? null,
    thoughtTokens: usage.thoughtsTokenCount ?? null,
    totalTokens: usage.totalTokenCount ?? null,
    rawTextChars: rawText.length,
  };

  let rawPlan: unknown;
  try {
    rawPlan = JSON.parse(cleanedText);
  } catch (err) {
    return {
      ok: false,
      error: `JSON parse error: ${err instanceof Error ? err.message : String(err)}`,
      rawTextPreview: cleanedText.slice(0, 400),
      representation,
      actionPrompt: trimmedPrompt,
      metrics: baseMetrics,
    };
  }

  if (!isRecord(rawPlan)) {
    return {
      ok: false,
      error: 'Plan parse error: expected a top-level JSON object.',
      rawTextPreview: cleanedText.slice(0, 400),
      representation,
      actionPrompt: trimmedPrompt,
      metrics: baseMetrics,
    };
  }

  if (clipName) rawPlan.clip_name = clipName;

  const groundContactMode = selectMotionGroundContactMode(
    trimmedPrompt,
    requestedGroundContact
  );

  let compiled: CompiledMotionAnimation;
  try {
    compiled = compileMotionPlan(rawPlan, rigOrSkeleton, {
      representation,
      fps,
      enableClamp,
      autoDampOnStretch,
      auditDeformation,
      maxAllowedStretch,
      sampleCount,
      groundContact: groundContactMode,
      actionPrompt: trimmedPrompt,
      clipName,
    });
  } catch (err) {
    return {
      ok: false,
      error: `Plan compile error: ${err instanceof Error ? err.message : String(err)}`,
      rawPlan,
      representation,
      actionPrompt: trimmedPrompt,
      metrics: baseMetrics,
    };
  }

  return {
    ok: true,
    clip: compiled.clip,
    representation,
    actionPrompt: trimmedPrompt,
    rawPlan,
    sanitizedPlan: compiled.sanitizedPlan,
    dampingApplied: compiled.dampingApplied,
    metrics: {
      ...baseMetrics,
      parseSuccess: true,
      unknownBonesDropped: compiled.sanitizeStats.unknownBonesDropped,
      clampCount: compiled.sanitizeStats.clampCount,
      cumulativeChainClamps: compiled.sanitizeStats.cumulativeChainClamps,
      maxPreClampAngleDeg: roundNum(
        compiled.sanitizeStats.maxPreClampAngleDeg,
        2
      ),
      clampedSamples: compiled.sanitizeStats.clampedSamples,
      rawLoopQuatErrorDeg: compiled.sanitizeStats.rawLoopQuatErrorDeg,
      rawLoopPosErrorFrac: compiled.sanitizeStats.rawLoopPosErrorFrac,
      dampingApplied: compiled.dampingApplied,
      groundContactMode,
      groundPenetrationBeforeMm: compiled.groundContact
        ? roundNum(compiled.groundContact.maxPenetrationBefore * 1000, 2)
        : undefined,
      groundPenetrationAfterMm: compiled.groundContact
        ? roundNum(compiled.groundContact.maxPenetrationAfter * 1000, 2)
        : undefined,
      audit: compiled.audit,
    },
  };
}

// ============================================================================
// Motion Idea Generation (`gemini-helium`, `'minimal'` thinking)
// ============================================================================

function pickFallbackMotionIdea(
  descriptor: RigDescriptor,
  previousIdeas: readonly string[] = []
): string {
  const chainKeys = Object.keys(descriptor.chains);
  let bucket: readonly string[];
  if (descriptor.postureSummary.topologyMode === 'humanoid') {
    bucket = FALLBACK_MOTION_IDEAS.humanoid;
  } else if (chainKeys.some((k) => k.startsWith('tentacle_'))) {
    bucket = FALLBACK_MOTION_IDEAS.cephalopod;
  } else if (chainKeys.some((k) => k.includes('mid_leg'))) {
    bucket = FALLBACK_MOTION_IDEAS.arthropod;
  } else if (
    chainKeys.some((k) => k.includes('fin')) &&
    !chainKeys.some((k) => k.includes('leg'))
  ) {
    bucket = FALLBACK_MOTION_IDEAS.swimmer;
  } else if (descriptor.postureSummary.hasWings) {
    bucket = FALLBACK_MOTION_IDEAS.winged_quadruped;
  } else {
    bucket = FALLBACK_MOTION_IDEAS.quadruped;
  }
  const seen = new Set(
    previousIdeas.map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  for (const candidate of bucket) {
    if (!seen.has(candidate.toLowerCase())) return candidate;
  }
  return bucket[previousIdeas.length % bucket.length];
}

function sanitizeMotionIdeaText(rawText: string): string {
  const cleaned = stripJsonFences(rawText);
  const firstLine =
    cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? '';
  return firstLine
    .replace(/^(?:[-*•]+|\d+[.)])\s*/, '')
    .replace(/^["'`*_\s]+|["'`*_\s]+$/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .trim()
    .slice(0, 140);
}

/**
 * Builds a concise prompt instructing `gemini-helium` (`'minimal'` thinking) to
 * suggest one vivid, physically expressive looping 3D skeletal motion idea
 * matched to `descriptor`'s articulated bone chains.
 */
export function buildMotionIdeaPrompt(
  descriptor: RigDescriptor,
  options: {
    objectPrompt?: string | null;
    previousIdeas?: readonly string[];
  } = {}
): string {
  const chainsList = Object.entries(descriptor.chains)
    .map(([name, bones]) => `${name}(${bones.length})`)
    .join(', ');
  const subject = options.objectPrompt?.trim();
  const prev = (options.previousIdeas ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-8);

  const lines = [
    'Suggest ONE creative, physically expressive looping 3D skeletal animation prompt for this rigged 3D character.',
    subject ? `Character description: ${subject}` : null,
    `Rig topology: ${descriptor.postureSummary.topologyMode} (${descriptor.bones.length} bones, root: ${descriptor.rootBoneName}).`,
    chainsList ? `Articulated bone chains: ${chainsList}.` : null,
    prev.length > 0
      ? `Previously suggested ideas (generate something noticeably different and do NOT repeat or paraphrase these): ${prev.map((p) => `"${p}"`).join('; ')}.`
      : null,
    'Output ONLY the short motion prompt (6 to 12 words, plain text, no quotes, no bullet, no numbering, no explanation) highlighting its articulated parts.',
  ].filter((l): l is string => l !== null);

  return lines.join('\n');
}

/**
 * Generates a fresh, creature-aware looping animation prompt using
 * `gemini-helium` with `thinkingLevel: 'minimal'`.
 *
 * Gracefully falls back to a topology-matched preset when offline, on internal
 * timeouts, or on transient API errors — only throwing `AbortError` when the
 * caller's `options.signal` cancels the request.
 */
export async function suggestMotionIdea(
  rigOrSkeleton: RiggedMeshResult | RigSkeletonData,
  options: MotionIdeaOptions = {}
): Promise<MotionIdeaResult> {
  const {
    ai = null,
    apiKey = null,
    objectPrompt = null,
    previousIdeas = [],
    model = DEFAULT_MOTION_IDEA_MODEL,
    thinkingLevel = 'minimal',
    temperature = 0.9,
    maxOutputTokens = 64,
    apiEndpoint,
    fetchImpl,
    callModel,
    timeoutMs = 15000,
    signal,
  } = options;

  if (signal?.aborted) {
    throw createAbortError('Motion idea request was cancelled.');
  }

  const descriptor = extractRigDescriptor(rigOrSkeleton);
  const promptText = buildMotionIdeaPrompt(descriptor, {
    objectPrompt,
    previousIdeas,
  });
  const t0 = performance.now();

  const hasDirectBackend = Boolean(
    callModel ||
      (typeof apiKey === 'string' && apiKey.trim()) ||
      (typeof apiEndpoint === 'string' && apiEndpoint.trim()) ||
      isXbGeminiAvailable(ai)
  );
  if (!hasDirectBackend) {
    return {
      ok: true,
      prompt: pickFallbackMotionIdea(descriptor, previousIdeas),
      model,
      latencyMs: roundNum(performance.now() - t0, 1),
      fallback: true,
    };
  }

  let rawText = '';
  try {
    if (callModel) {
      const out = await callModel({
        prompt: promptText,
        model,
        thinkingLevel,
        temperature,
        maxOutputTokens,
        signal,
      });
      if (signal?.aborted) {
        throw createAbortError('Motion idea request was cancelled.');
      }
      rawText = typeof out === 'string' ? out : (out?.text ?? '');
    } else {
      const res = await callGeminiRigClient({
        ai,
        apiKey,
        apiEndpoint,
        fetchImpl,
        model,
        prompt: promptText,
        thinkingLevel,
        temperature,
        maxOutputTokens,
        timeoutMs,
        maxRetries: 0,
        signal,
      });
      rawText = res.text;
    }
  } catch (err) {
    // Only propagate AbortError on caller cancellation — internal timeouts
    // throw GeminiTimeoutError and gracefully fall back to a topology preset.
    if (
      signal?.aborted ||
      (isAbortError(err) && !(err instanceof GeminiTimeoutError))
    ) {
      throw createAbortError('Motion idea request was cancelled.');
    }
    const errMsg = sanitizeErrorMessage(
      err,
      apiKey || ai?.options?.gemini?.apiKey || null
    );
    return {
      ok: false,
      prompt: pickFallbackMotionIdea(descriptor, previousIdeas),
      model,
      latencyMs: roundNum(performance.now() - t0, 1),
      fallback: true,
      error: errMsg,
    };
  }

  const sanitized = sanitizeMotionIdeaText(rawText);
  const latencyMs = roundNum(performance.now() - t0, 1);
  if (!sanitized) {
    return {
      ok: false,
      prompt: pickFallbackMotionIdea(descriptor, previousIdeas),
      model,
      latencyMs,
      fallback: true,
      error: `Empty idea response from ${model}.`,
    };
  }

  return {
    ok: true,
    prompt: sanitized,
    model,
    latencyMs,
    fallback: false,
  };
}
