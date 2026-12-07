import type * as GoogleGenAITypes from '@google/genai';

export const GEMINI_DEFAULT_FLASH_MODEL = 'gemini-3.8-flash';
export const GEMINI_DEFAULT_LIVE_MODEL = 'gemini-3.8-live';
export const GEMINI_DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';

/**
 * Non-live configuration for the Gemini Interactions API
 * (`client.interactions.create`). `model` and `input` come from each query
 * and interactions always run statelessly (`store` is forced off), so
 * history/state parameters are not accepted here.
 */
export type GeminiInteractionConfig = Omit<
  GoogleGenAITypes.Interactions.CreateModelInteractionParamsNonStreaming,
  'model' | 'input' | 'stream' | 'store' | 'previous_interaction_id'
>;

/** Non-streaming Gemini Interactions request passed to an interaction provider. */
export type GeminiInteractionRequest =
  GoogleGenAITypes.Interactions.CreateModelInteractionParamsNonStreaming & {
    stream?: false;
  };

/** Minimal structural result read by Gemini.query() and Gemini.generate(). */
export interface GeminiInteractionResult {
  output_text?: string | null;
  steps?: GoogleGenAITypes.Interactions.Interaction['steps'];
}

/** Proxies non-Live Gemini Interactions requests (query / generate) via a server. */
export type GeminiInteractionProvider = (
  params: GeminiInteractionRequest
) => Promise<GeminiInteractionResult>;

/** Supplies a fresh Gemini ephemeral auth token for each Live session start. */
export type GeminiTokenProvider = () => Promise<string>;

/** Minimal session contract needed by Gemini Live and GeminiManager. */
export type GeminiLiveSession = Pick<
  GoogleGenAITypes.Session,
  'sendRealtimeInput' | 'sendToolResponse' | 'close'
>;

/** Connects a Gemini Live session through a custom server-side bridge. */
export type GeminiLiveSessionProvider = (
  params: GoogleGenAITypes.LiveConnectParameters
) => Promise<GeminiLiveSession>;

export class GeminiOptions {
  apiKey = '';
  /**
   * Optional async provider for non-Live Gemini Interactions requests
   * (`xb.ai.query()`, `xb.ai.generate()`, `GeminiDetectorBackend`, and
   * `Roomcraft`). Keeps the Gemini API key on a server you control and allows
   * non-Live requests to run without loading `@google/genai` in the browser.
   */
  interactionProvider?: GeminiInteractionProvider;
  /**
   * Optional async provider for Gemini Live ephemeral tokens. The returned
   * string should be the `name` from `authTokens.create()` (for example,
   * `auth_tokens/...`). It is called for every new Live session; it does not
   * replace `apiKey` or `interactionProvider` for queries or image generation.
   */
  tokenProvider?: GeminiTokenProvider;
  /**
   * Optional async provider for connecting Gemini Live through a custom
   * server-side bridge (for example, a backend WebSocket proxy). When set,
   * `startLiveSession()` uses this provider instead of instantiating a browser
   * `@google/genai` client, taking precedence over `tokenProvider` and `apiKey`.
   */
  liveSessionProvider?: GeminiLiveSessionProvider;
  urlParam = 'geminiKey';
  keyValid = false;
  enabled = false;
  model = GEMINI_DEFAULT_FLASH_MODEL;
  liveModel = GEMINI_DEFAULT_LIVE_MODEL;
  config: GeminiInteractionConfig = {};
}

export class OpenAIOptions {
  apiKey = '';
  urlParam = 'openaiKey';
  model = 'gpt-6-luna';
  enabled = false;
}

export type AIModel = 'gemini' | 'openai';

export class AIOptions {
  enabled = false;
  model: AIModel = 'gemini';
  /**
   * Show a browser dialog before AI starts so a prototype user can provide,
   * replace, or remove an API key kept only for the current page. Disabled by
   * default. The dialog is skipped when the page URL or keys.json already
   * provides a key.
   */
  promptForApiKey = false;
  gemini = new GeminiOptions();
  openai = new OpenAIOptions();
  globalUrlParams = {
    key: 'key', // Generic key parameter
  };
}
