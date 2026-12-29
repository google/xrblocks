/**
 * Shared Gemini client for `generative3d` rigging and motion synthesis.
 *
 * Routes standard calls through XR Blocks' `xb.AI` (`@google/genai`
 * Interactions API with `store: false`, respecting `ai.options.enabled` and
 * `ai.options.model === 'gemini'`, including Gemini Canvas host credentials).
 * Supports direct REST `generateContent` calls when an explicit `apiKey`,
 * validated `apiEndpoint` (including keyless proxies), or custom `fetchImpl`
 * is supplied, with per-request timeout, bounded retry/backoff on transient
 * 429/5xx/network failures, and secret redaction before truncation.
 */

import type {
  AI,
  GeminiResponse,
  GeminiThinkingLevel,
  GeminiUsageMetadata,
} from 'xrblocks';

export type {GeminiThinkingLevel, GeminiUsageMetadata};

export const DEFAULT_GEMINI_API_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models';

const TRUSTED_GEMINI_API_ORIGIN = 'https://generativelanguage.googleapis.com';
const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface GeminiClientImagePart {
  label?: string;
  mimeType: string;
  data: string;
}

export interface GeminiRigRequest {
  ai?: AI | null;
  apiKey?: string | null;
  apiEndpoint?: string;
  fetchImpl?: typeof fetch;
  model: string;
  prompt: string;
  images?: readonly GeminiClientImagePart[];
  responseMimeType?: string;
  thinkingLevel?: GeminiThinkingLevel;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  signal?: AbortSignal;
}

export interface GeminiRigResponse {
  text: string;
  usage?: GeminiUsageMetadata;
  backend: 'ai' | 'rest';
  retriesUsed: number;
}

interface GeminiRestGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{text?: string; thought?: boolean}>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

export class GeminiHttpError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GeminiHttpError';
    this.status = status;
    this.retryable = status === 429 || status >= 500;
  }
}

export class GeminiTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiTimeoutError';
  }
}

export function createAbortError(message = 'Request was cancelled.'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as {name?: string}).name === 'AbortError'
  );
}

/**
 * Redacts API keys and auth tokens from arbitrary thrown values or HTTP bodies
 * BEFORE any length truncation so secret prefixes can never leak across slice
 * boundaries.
 */
export function sanitizeErrorMessage(
  value: unknown,
  apiKey?: string | null
): string {
  let out = value instanceof Error ? value.message : String(value ?? '');
  if (apiKey && apiKey.length >= 4) {
    out = out.split(apiKey).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]');
  out = out.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
  out = out.replace(/(x-goog-api-key\s*[:=]\s*)[^\s"',;]+/gi, '$1[REDACTED]');
  return out;
}

/**
 * Validates `apiEndpoint` and verifies whether `x-goog-api-key` may safely be
 * attached. Refuses sending an explicit Google API key to untrusted third-party
 * origins while permitting keyless proxy URLs when `apiKey` is omitted.
 */
export function validateGeminiApiEndpoint(
  endpoint: string,
  hasApiKey: boolean
): {normalizedEndpoint: string; sendApiKeyHeader: boolean} {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error(`Invalid Gemini apiEndpoint URL: "${endpoint}".`);
  }

  const isHttps = parsed.protocol === 'https:';
  const isLocalHttp =
    parsed.protocol === 'http:' && LOCALHOST_HOSTNAMES.has(parsed.hostname);
  if (!isHttps && !isLocalHttp) {
    throw new Error(
      `Unsupported Gemini apiEndpoint protocol "${parsed.protocol}". Use https: (or http://localhost for local proxies).`
    );
  }

  const isTrustedGoogleOrigin = parsed.origin === TRUSTED_GEMINI_API_ORIGIN;
  if (hasApiKey && !isTrustedGoogleOrigin) {
    throw new Error(
      `Refusing to send a Gemini API key to untrusted apiEndpoint origin "${parsed.origin}". Omit apiKey for a keyless proxy or use ${TRUSTED_GEMINI_API_ORIGIN}.`
    );
  }

  return {
    normalizedEndpoint: endpoint.replace(/\/+$/, ''),
    sendApiKeyHeader: hasApiKey && isTrustedGoogleOrigin,
  };
}

/**
 * Returns `true` when the provided `xb.AI` instance is enabled, configured for
 * Gemini, and ready to execute `ai.query()`.
 */
export function isXbGeminiAvailable(ai: AI | null | undefined): ai is AI {
  if (!ai || typeof ai.query !== 'function') return false;
  if (typeof ai.isAvailable === 'function' && !ai.isAvailable()) return false;
  if (ai.options) {
    if (ai.options.enabled === false) return false;
    if (ai.options.model && ai.options.model !== 'gemini') return false;
    if (ai.options.gemini && ai.options.gemini.enabled === false) return false;
  }
  return true;
}

function getNumericStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const raw = (err as {status?: unknown; code?: unknown}).status;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof GeminiHttpError) {
    return err.retryable;
  }
  if (err instanceof GeminiTimeoutError) {
    return true;
  }
  const status = getNumericStatus(err);
  if (status !== null) {
    return status === 429 || status >= 500;
  }
  if (err instanceof TypeError) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b(429|500|502|503|504)\b|fetch failed|network|econnreset|etimedout|socket hang up/i.test(
    msg
  );
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError('Gemini request was cancelled.'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError('Gemini request was cancelled.'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

function extractXbQueryResult(result: GeminiResponse | string | null): {
  text: string;
  usage?: GeminiUsageMetadata;
} {
  if (typeof result === 'string') {
    return {text: result};
  }
  if (result && typeof result === 'object') {
    const text =
      'text' in result && typeof result.text === 'string' ? result.text : '';
    const usage = 'usage' in result ? result.usage : undefined;
    return {text, usage};
  }
  return {text: ''};
}

/**
 * Executes a multimodal or text Gemini request with unified `xb.AI` routing,
 * validated REST fallback (including keyless proxies), per-attempt timeouts,
 * bounded exponential retry/backoff, and secret redaction.
 */
export async function callGeminiRigClient(
  request: GeminiRigRequest
): Promise<GeminiRigResponse> {
  const {
    ai,
    apiKey,
    apiEndpoint,
    fetchImpl,
    model,
    prompt,
    images = [],
    responseMimeType,
    thinkingLevel,
    temperature,
    maxOutputTokens,
    timeoutMs = 90_000,
    maxRetries = 2,
    retryBaseDelayMs = 800,
    signal,
  } = request;

  if (signal?.aborted) {
    throw createAbortError('Gemini request was cancelled.');
  }

  const explicitKey =
    typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : null;
  const hasExplicitEndpoint =
    typeof apiEndpoint === 'string' && apiEndpoint.trim().length > 0;
  const useDirectRest = Boolean(explicitKey || hasExplicitEndpoint);
  const canUseAI = !useDirectRest && isXbGeminiAvailable(ai);

  if (!useDirectRest && !canUseAI) {
    throw new Error(
      'Gemini AI (enabled with model "gemini"), an explicit apiKey, or a keyless apiEndpoint proxy is required.'
    );
  }

  let restUrl = '';
  let sendApiKeyHeader = false;
  if (useDirectRest) {
    const endpointToUse = hasExplicitEndpoint
      ? apiEndpoint!.trim()
      : DEFAULT_GEMINI_API_ENDPOINT;
    const validated = validateGeminiApiEndpoint(
      endpointToUse,
      Boolean(explicitKey)
    );
    if (!explicitKey && !hasExplicitEndpoint) {
      throw new Error(
        'Direct Gemini REST requests require an explicit apiKey or a custom keyless apiEndpoint proxy.'
      );
    }
    restUrl = `${validated.normalizedEndpoint}/${encodeURIComponent(model)}:generateContent`;
    sendApiKeyHeader = validated.sendApiKeyHeader;
  }

  const secretKey = explicitKey ?? ai?.options?.gemini?.apiKey ?? null;
  const maxAttempts = Math.max(1, maxRetries + 1);
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw createAbortError('Gemini request was cancelled.');
    }

    const attemptController =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const onCallerAbort = () => attemptController?.abort();
    signal?.addEventListener('abort', onCallerAbort, {once: true});
    const timer =
      attemptController && timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            attemptController.abort();
          }, timeoutMs)
        : null;

    try {
      if (canUseAI) {
        const parts: Array<
          {text: string} | {inlineData: {mimeType: string; data: string}}
        > = [{text: prompt}];
        for (const img of images) {
          if (img.label) parts.push({text: img.label});
          parts.push({
            inlineData: {mimeType: img.mimeType, data: img.data},
          });
        }
        const raw = await ai!.query({
          type: 'multiPart',
          parts,
          model,
          responseMimeType,
          thinkingLevel,
          temperature,
          maxOutputTokens,
          signal: attemptController?.signal ?? signal,
          useExponentialBackoff: false,
        });
        if (signal?.aborted) {
          throw createAbortError('Gemini request was cancelled.');
        }
        if (timedOut) {
          throw new GeminiTimeoutError(
            `Gemini ${model} request timed out after ${timeoutMs}ms.`
          );
        }
        const {text, usage} = extractXbQueryResult(raw);
        return {text, usage, backend: 'ai', retriesUsed: attempt};
      }

      // Direct REST `generateContent` path (explicit apiKey, keyless proxy, or fetchImpl).
      const restParts: Array<
        {text: string} | {inline_data: {mime_type: string; data: string}}
      > = [{text: prompt}];
      for (const img of images) {
        if (img.label) restParts.push({text: img.label});
        restParts.push({
          inline_data: {mime_type: img.mimeType, data: img.data},
        });
      }

      const generationConfig: Record<string, unknown> = {};
      if (responseMimeType !== undefined) {
        generationConfig.responseMimeType = responseMimeType;
      }
      if (temperature !== undefined) {
        generationConfig.temperature = temperature;
      }
      if (maxOutputTokens !== undefined) {
        generationConfig.maxOutputTokens = maxOutputTokens;
      }
      if (thinkingLevel !== undefined) {
        generationConfig.thinkingConfig = {thinkingLevel};
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (sendApiKeyHeader && explicitKey) {
        headers['x-goog-api-key'] = explicitKey;
      }

      const fetchFn = fetchImpl ?? globalThis.fetch;
      const resp = await fetchFn(restUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          contents: [{parts: restParts}],
          generationConfig,
        }),
        signal: attemptController?.signal ?? signal,
      });

      if (!resp.ok) {
        const rawBody = await resp.text();
        // Redact BEFORE truncating so a key spanning index 300 cannot leak.
        const errText = sanitizeErrorMessage(rawBody, secretKey).slice(0, 300);
        throw new GeminiHttpError(
          resp.status,
          `Gemini ${model} request failed: HTTP ${resp.status} ${errText}`
        );
      }

      const body = (await resp.json()) as GeminiRestGenerateContentResponse;
      if (signal?.aborted) {
        throw createAbortError('Gemini request was cancelled.');
      }
      const respParts = body.candidates?.[0]?.content?.parts ?? [];
      const text = respParts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text!)
        .join('');
      const usage: GeminiUsageMetadata | undefined = body.usageMetadata
        ? {
            promptTokenCount: body.usageMetadata.promptTokenCount,
            candidatesTokenCount: body.usageMetadata.candidatesTokenCount,
            thoughtsTokenCount: body.usageMetadata.thoughtsTokenCount,
            totalTokenCount: body.usageMetadata.totalTokenCount,
          }
        : undefined;
      return {text, usage, backend: 'rest', retriesUsed: attempt};
    } catch (err) {
      if (signal?.aborted) {
        throw createAbortError('Gemini request was cancelled.');
      }
      let normalizedErr: Error;
      if (timedOut) {
        normalizedErr = new GeminiTimeoutError(
          `Gemini ${model} request timed out after ${timeoutMs}ms.`
        );
      } else if (err instanceof GeminiHttpError) {
        normalizedErr = err;
      } else if (err instanceof GeminiTimeoutError) {
        normalizedErr = err;
      } else if (isAbortError(err)) {
        throw createAbortError('Gemini request was cancelled.');
      } else {
        const safeMsg = sanitizeErrorMessage(err, secretKey);
        const status = getNumericStatus(err);
        normalizedErr =
          status !== null
            ? new GeminiHttpError(status, safeMsg)
            : new Error(safeMsg);
      }

      lastError = normalizedErr;
      if (attempt < maxAttempts - 1 && isRetryableError(normalizedErr)) {
        const delayMs = retryBaseDelayMs * Math.pow(2, attempt);
        await waitWithSignal(delayMs, signal);
        continue;
      }
      throw normalizedErr;
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  throw lastError ?? new Error(`Gemini ${model} request failed.`);
}
