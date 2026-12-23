import * as GoogleGenAITypes from '@google/genai';
import {GEMINI_DEFAULT_IMAGE_MODEL, GeminiOptions} from './AIOptions';
import type {GeminiResponse, GeminiUsageMetadata} from './AITypes';
import {BaseAIModel} from './BaseAIModel';
import {isRunningInGeminiCanvas} from '../utils/EnvironmentUtils';

export type {GeminiResponse, GeminiUsageMetadata};

/** Discrete reasoning effort level for Gemini models that support thinking. */
export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

type InteractionContent = GoogleGenAITypes.Interactions.Content;
type InteractionUserStep = GoogleGenAITypes.Interactions.UserInputStep;
// Explicit `stream?: false` keeps create() overload resolution on the
// non-streaming variant across @google/genai versions (2.27+ widened the
// namespaced params type to include streaming).
type InteractionParams =
  GoogleGenAITypes.Interactions.CreateModelInteractionParamsNonStreaming & {
    stream?: false;
    api_version?: string;
  };

let GoogleGenAI: typeof GoogleGenAITypes.GoogleGenAI | undefined;
let EndSensitivity: typeof GoogleGenAITypes.EndSensitivity | undefined;
let StartSensitivity: typeof GoogleGenAITypes.StartSensitivity | undefined;
let Modality: typeof GoogleGenAITypes.Modality | undefined;

// --- Attempt Dynamic Import ---
async function loadGoogleGenAIModule() {
  if (GoogleGenAI) {
    return;
  }
  try {
    const genAIModule = await import('@google/genai');
    if (genAIModule && genAIModule.GoogleGenAI) {
      GoogleGenAI = genAIModule.GoogleGenAI;
      EndSensitivity = genAIModule.EndSensitivity;
      StartSensitivity = genAIModule.StartSensitivity;
      Modality = genAIModule.Modality;
      console.log("'@google/genai' module loaded successfully.");
    } else {
      throw new Error("'@google/genai' module loaded but is not valid.");
    }
  } catch (error) {
    const errorMessage = `The '@google/genai' module is required for Gemini but failed to load. Error: ${
      error
    }`;
    console.error(errorMessage);
    throw new Error(errorMessage);
  }
}

/** Maps an input media type onto the Interactions tagged content blocks. */
function interactionMediaType(
  mimeType: string
): 'image' | 'audio' | 'video' | 'document' {
  const prefix = mimeType.split('/')[0];
  return prefix === 'image' || prefix === 'audio' || prefix === 'video'
    ? prefix
    : 'document';
}

/**
 * Converts the SDK's Part-based payloads into the tagged content blocks the
 * Interactions API accepts as `input`.
 */
function partToInteractionContent(
  part: GoogleGenAITypes.Part
): InteractionContent | null {
  if (part.text !== undefined) {
    return {type: 'text', text: part.text} as InteractionContent;
  }
  const inline = part.inlineData;
  if (inline?.data !== undefined) {
    const mimeType = inline.mimeType ?? 'application/octet-stream';
    return {
      type: interactionMediaType(mimeType),
      mime_type: mimeType,
      data: inline.data,
    } as InteractionContent;
  }
  const file = part.fileData;
  if (file?.fileUri !== undefined) {
    const mimeType = file.mimeType ?? 'application/octet-stream';
    return {
      type: interactionMediaType(mimeType),
      mime_type: mimeType,
      uri: file.fileUri,
    } as InteractionContent;
  }
  console.warn('Unsupported Gemini query part dropped from the input:', part);
  return null;
}

/**
 * Wraps interaction content blocks in a `user_input` step for v1 compatibility.
 */
function toUserInputSteps(
  blocks: InteractionContent[]
): [InteractionUserStep] | null {
  return blocks.length > 0 ? [{type: 'user_input', content: blocks}] : null;
}

function buildInteractionInput(
  input: GeminiQueryInput | {prompt: string}
): string | [InteractionUserStep] | null {
  if (!('type' in input)) {
    return input.prompt!;
  }
  switch (input.type) {
    case 'text':
      return input.text!;
    case 'base64': {
      const block = partToInteractionContent({
        inlineData: {
          mimeType: input.mimeType ?? 'image/png',
          data: input.base64,
        },
      });
      return block ? toUserInputSteps([block]) : null;
    }
    case 'uri':
    case 'multiPart': {
      const parts: GoogleGenAITypes.Part[] =
        input.type === 'uri'
          ? [
              {
                fileData: {fileUri: input.uri!, mimeType: input.mimeType!},
              },
              ...(input.text ? [{text: input.text}] : []),
            ]
          : (input.parts ?? []);
      const blocks = parts
        .map(partToInteractionContent)
        .filter((block): block is InteractionContent => block !== null);
      return toUserInputSteps(blocks);
    }
    default:
      return null;
  }
}

function findFunctionCallStep(
  interaction: GoogleGenAITypes.Interactions.Interaction
): GoogleGenAITypes.Interactions.FunctionCallStep | undefined {
  for (const step of interaction.steps ?? []) {
    if (step.type === 'function_call') {
      return step;
    }
  }
  return undefined;
}

export interface GeminiImageGenerateOptions {
  /** Output resolution tier (`'1K'`/`'2K'`/`'4K'`; `'8K'` on Nano Banana 3, `'512'` on 3.1 Flash Image). */
  imageSize?: '512' | '1K' | '2K' | '4K' | '8K' | (string & {});
  /** Output aspect ratio (e.g. `'1:1'`, `'4:3'`, `'16:9'`). */
  aspectRatio?: string;
  /** Output MIME type (e.g. `'image/png'`, `'image/jpeg'`). */
  mimeType?: string;
  /**
   * Background mode supported by Nano Banana 3 (`'transparent'` outputs PNG
   * and cannot be combined with `'image/jpeg'`).
   */
  background?: 'auto' | 'opaque' | 'transparent';
  /** Reasoning effort for models that support thinking (e.g. Nano Banana 3). */
  thinkingLevel?: GeminiThinkingLevel;
  /** Optional AbortSignal to cancel the underlying HTTP request. */
  signal?: AbortSignal;
}

export interface GeminiQueryInput {
  type: 'live' | 'text' | 'uri' | 'base64' | 'multiPart';
  action?: 'start' | 'stop' | 'send';
  text?: string;
  uri?: string;
  base64?: string;
  mimeType?: string;
  parts?: GoogleGenAITypes.Part[];
  config?: GoogleGenAITypes.LiveConnectConfig;
  data?: GoogleGenAITypes.LiveSendRealtimeInputParameters;
  useExponentialBackoff?: boolean;
  /** Optional per-call model override (defaults to `options.model`). */
  model?: string;
  /** Optional MIME type for structured text output (e.g. `'application/json'`). */
  responseMimeType?: string;
  /** Optional discrete reasoning effort for thinking-capable models. */
  thinkingLevel?: GeminiThinkingLevel;
  /** Optional sampling temperature override. */
  temperature?: number;
  /** Optional max output token cap. */
  maxOutputTokens?: number;
  /** Optional AbortSignal to cancel the underlying HTTP request. */
  signal?: AbortSignal;
}

export class Gemini extends BaseAIModel {
  inited = false;
  liveSession?: GoogleGenAITypes.Session;
  isLiveMode = false;
  liveCallbacks: Partial<GoogleGenAITypes.LiveCallbacks> = {};
  ai?: GoogleGenAITypes.GoogleGenAI;
  private liveSessionPromise?: Promise<GoogleGenAITypes.Session>;
  private liveSessionGeneration = 0;
  private liveSessionStopped = false;

  constructor(protected options: GeminiOptions) {
    super();
  }

  async init() {
    await loadGoogleGenAIModule();
  }

  isAvailable() {
    if (!GoogleGenAI) {
      return false;
    }
    if (!this.inited) {
      // Use a random string as API key to avoid Google GenAI from complaining.
      this.ai = new GoogleGenAI({apiKey: this.options.apiKey || 'X'});
      this.inited = true;
    }
    return true;
  }

  isLiveAvailable() {
    return this.isAvailable() && EndSensitivity && StartSensitivity && Modality;
  }

  /**
   * Shares a pending connection between concurrent starts. Stopping or disposing
   * invalidates that start; any session returned later is closed and the start
   * rejects with AbortError. A socket close during setup rejects promptly even
   * if the SDK's connect promise stalls. The token provider cannot be aborted
   * before it returns.
   */
  async startLiveSession(
    params: GoogleGenAITypes.LiveConnectConfig = {},
    model?: string
  ) {
    if (!this.isLiveAvailable()) {
      throw new Error(
        'Live API not available. Make sure @google/genai module is loaded.'
      );
    }

    if (this.liveSession) {
      return this.liveSession;
    }
    if (this.liveSessionPromise) {
      return this.liveSessionPromise;
    }

    const generation = ++this.liveSessionGeneration;
    this.liveSessionStopped = false;
    const isCurrent = () => generation === this.liveSessionGeneration;
    const isRunning = () => isCurrent() && !this.liveSessionStopped;
    let isConnecting = true;
    let setupCloseEvent: CloseEvent | undefined;
    let rejectClosedDuringSetup!: (error: Error) => void;
    const closedDuringSetup = new Promise<never>((_, reject) => {
      rejectClosedDuringSetup = reject;
    });

    const defaultConfig: GoogleGenAITypes.LiveConnectConfig = {
      responseModalities: [Modality!.AUDIO],
      speechConfig: {
        voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Aoede'}},
      },
      outputAudioTranscription: {},
      inputAudioTranscription: {},
      ...params,
    };

    const callbacks: GoogleGenAITypes.LiveCallbacks = {
      onopen: () => {
        if (!isRunning()) return;
        this.isLiveMode = true;
        console.log('🔓 Live session opened.');
        if (this.liveCallbacks?.onopen) {
          this.liveCallbacks.onopen();
        }
      },
      onmessage: (e: GoogleGenAITypes.LiveServerMessage) => {
        if (!isRunning()) return;
        if (this.liveCallbacks?.onmessage) {
          this.liveCallbacks.onmessage(e);
        }
      },
      onerror: (e: ErrorEvent) => {
        if (!isRunning()) return;
        console.error('❌ Live session error:', e);
        if (this.liveCallbacks?.onerror) {
          this.liveCallbacks.onerror(e);
        }
      },
      onclose: (event: CloseEvent) => {
        if (!isCurrent()) return;
        if (isConnecting) {
          isConnecting = false;
          setupCloseEvent = event;
          const closeError = isRunning()
            ? Object.assign(
                new Error(
                  event.reason ||
                    `Live socket closed during setup (code ${event.code}).`
                ),
                {
                  name: 'GeminiLiveSessionClosedError',
                  code: event.code,
                  reason: event.reason,
                }
              )
            : new DOMException('Live session start cancelled.', 'AbortError');
          rejectClosedDuringSetup(closeError);
        }
        this.liveSessionStopped = true;
        this.liveSessionPromise = undefined;
        this.isLiveMode = false;
        this.liveSession = undefined;
        console.warn('🔒 Live session closed:', event.code, event.reason);
        if (this.liveCallbacks?.onclose) {
          this.liveCallbacks.onclose(event);
        }
      },
    };
    const connectParams: GoogleGenAITypes.LiveConnectParameters = {
      model: model ?? this.options.liveModel,
      callbacks: callbacks,
      config: defaultConfig,
    };
    // Publish the pending promise before provider callbacks can reenter start.
    this.liveSessionPromise = Promise.resolve().then(async () => {
      try {
        if (!isRunning()) {
          throw new DOMException('Live session start cancelled.', 'AbortError');
        }
        console.log('Connecting with params:', connectParams);
        const liveClient = await this.createLiveClient();
        if (!isRunning()) {
          throw new DOMException('Live session start cancelled.', 'AbortError');
        }
        const connection = liveClient.live.connect(connectParams);
        void connection.then(
          (lateSession) => {
            if (!setupCloseEvent) return;
            try {
              lateSession.close();
            } catch (error) {
              console.error(
                'Failed to close a Gemini Live session returned after socket close:',
                error
              );
            }
          },
          () => {}
        );
        const session = await Promise.race([connection, closedDuringSetup]);
        isConnecting = false;
        if (!isRunning()) {
          session.close();
          throw new DOMException('Live session start cancelled.', 'AbortError');
        }
        this.liveSession = session;
        return session;
      } catch (error) {
        if (isCurrent()) {
          this.liveSessionStopped = true;
          this.isLiveMode = false;
        }
        console.error('❌ Failed to start live session:', error);
        throw error;
      } finally {
        isConnecting = false;
        if (isCurrent()) this.liveSessionPromise = undefined;
      }
    });
    return this.liveSessionPromise;
  }

  /** Creates a Live-only client using an ephemeral token or API key. */
  private async createLiveClient(): Promise<GoogleGenAITypes.GoogleGenAI> {
    if (!GoogleGenAI) {
      throw new Error("The '@google/genai' module is not loaded.");
    }
    if (!this.options.tokenProvider) {
      // Live API (BidiGenerateContent) is served on v1beta, whereas @google/genai v3+
      // defaults API-key clients to v1.
      return new GoogleGenAI({
        apiKey: this.options.apiKey || 'X',
        httpOptions: {apiVersion: 'v1beta'},
      });
    }

    const token = await this.options.tokenProvider();
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error('Gemini tokenProvider must return a non-empty token.');
    }
    return new GoogleGenAI({
      apiKey: token,
      httpOptions: {apiVersion: 'v1alpha'},
    });
  }

  async stopLiveSession() {
    this.closeLiveSession();
  }

  /** Invalidates live work synchronously without creating a teardown promise. */
  dispose(): void {
    ++this.liveSessionGeneration;
    this.closeLiveSession();
  }

  private closeLiveSession(): void {
    this.liveSessionStopped = true;
    this.liveSessionPromise = undefined;
    const session = this.liveSession;
    this.liveSession = undefined;
    this.isLiveMode = false;
    session?.close();
  }

  // Set Live session callbacks
  setLiveCallbacks(callbacks: GoogleGenAITypes.LiveCallbacks) {
    this.liveCallbacks = callbacks;
  }

  sendToolResponse(response: GoogleGenAITypes.LiveSendToolResponseParameters) {
    if (this.liveSession) {
      console.debug('Sending tool response to gemini:', response);
      this.liveSession.sendToolResponse(response);
    }
  }

  sendRealtimeInput(input: GoogleGenAITypes.LiveSendRealtimeInputParameters) {
    if (!this.liveSession) {
      return;
    }

    try {
      this.liveSession.sendRealtimeInput(input);
    } catch (error) {
      console.error('❌ Error sending realtime input:', error);
      throw error;
    }
  }

  getLiveSessionStatus() {
    return {
      isActive: this.isLiveMode,
      hasSession: !!this.liveSession,
      isAvailable: this.isLiveAvailable(),
    };
  }

  override async query(
    input: GeminiQueryInput | {prompt: string}
  ): Promise<GeminiResponse | null> {
    const useExponentialBackoff =
      'useExponentialBackoff' in input &&
      input.useExponentialBackoff !== undefined
        ? input.useExponentialBackoff
        : isRunningInGeminiCanvas();
    if (useExponentialBackoff) {
      return this.queryWithExponentialFalloff(input);
    }
    return this.queryOnce(input);
  }

  protected async queryOnce(
    input: GeminiQueryInput | {prompt: string}
  ): Promise<GeminiResponse | null> {
    if (!this.inited) {
      console.warn('Gemini not inited.');
      return null;
    }

    const interactionInput = buildInteractionInput(input);
    if (interactionInput === null) {
      return {text: null};
    }

    const params: InteractionParams = {
      ...this.options.config,
      model:
        'model' in input && input.model !== undefined
          ? input.model
          : this.options.model,
      input: interactionInput,
      // Stateless by design: never link interactions into server-side history.
      store: false,
    };
    if ('responseMimeType' in input && input.responseMimeType !== undefined) {
      params.response_format = [
        {
          type: 'text',
          mime_type: input.responseMimeType,
        },
      ];
    }
    const thinkingLevel =
      'thinkingLevel' in input ? input.thinkingLevel : undefined;
    const temperature = 'temperature' in input ? input.temperature : undefined;
    const maxOutputTokens =
      'maxOutputTokens' in input ? input.maxOutputTokens : undefined;
    if (
      thinkingLevel !== undefined ||
      temperature !== undefined ||
      maxOutputTokens !== undefined
    ) {
      const generationConfig: GoogleGenAITypes.Interactions.GenerationConfig = {
        ...params.generation_config,
      };
      if (thinkingLevel !== undefined) {
        generationConfig.thinking_level = thinkingLevel;
      }
      if (temperature !== undefined) {
        generationConfig.temperature = temperature;
      }
      if (maxOutputTokens !== undefined) {
        generationConfig.max_output_tokens = maxOutputTokens;
      }
      params.generation_config = generationConfig;
    }

    const signal = 'signal' in input ? input.signal : undefined;
    const interaction = signal
      ? await this.ai!.interactions.create(params, {signal})
      : await this.ai!.interactions.create(params);

    const toolCall = findFunctionCallStep(interaction);
    if (toolCall && toolCall.name) {
      return {toolCall: {name: toolCall.name, args: toolCall.arguments}};
    }
    const usage: GeminiUsageMetadata | undefined = interaction.usage
      ? {
          promptTokenCount: interaction.usage.total_input_tokens,
          candidatesTokenCount: interaction.usage.total_output_tokens,
          thoughtsTokenCount: interaction.usage.total_thought_tokens,
          totalTokenCount: interaction.usage.total_tokens,
        }
      : undefined;
    return usage
      ? {text: interaction.output_text || null, usage}
      : {text: interaction.output_text || null};
  }

  // Try to query multiple times with exponential backoff.
  // Only used within a Gemini Canvas environment.
  protected async queryWithExponentialFalloff(
    input: GeminiQueryInput | {prompt: string}
  ): Promise<GeminiResponse | null> {
    const delays = [1000, 2000, 4000, 8000, 16000];
    const signal = 'signal' in input ? input.signal : undefined;
    let attempt = 0;
    let lastError: unknown | null = null;
    while (attempt < delays.length) {
      if (signal?.aborted) {
        throw new DOMException('Gemini query was cancelled.', 'AbortError');
      }
      try {
        return await this.queryOnce(input);
      } catch (error: unknown) {
        if (signal?.aborted) {
          throw error;
        }
        console.warn(`Attempt ${attempt + 1} failed:`, error);
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        attempt++;
      }
    }
    console.error('Failed to query with exponential backoff:', lastError);
    return null;
  }

  async generate(
    prompt: string | string[],
    type: 'image' = 'image',
    systemInstruction = 'Generate an image',
    model = GEMINI_DEFAULT_IMAGE_MODEL,
    options?: GeminiImageGenerateOptions
  ) {
    if (!this.isAvailable()) return;

    let contents: string | [InteractionUserStep];

    if (Array.isArray(prompt)) {
      const blocks = prompt
        .map((item) => {
          if (typeof item === 'string') {
            if (item.startsWith('data:image/')) {
              const [header, data] = item.split(',');
              const mimeType = header.split(';')[0].split(':')[1];
              return partToInteractionContent({inlineData: {mimeType, data}});
            }
            return partToInteractionContent({text: item});
          }
          // Assumes other items are already valid Part objects
          return partToInteractionContent(item);
        })
        .filter((block): block is InteractionContent => block !== null);
      const wrapped = toUserInputSteps(blocks);
      if (!wrapped) return;
      contents = wrapped;
    } else {
      contents = prompt;
    }

    const imageFormat: GoogleGenAITypes.Interactions.ImageResponseFormat & {
      background?: 'auto' | 'opaque' | 'transparent';
    } = {type: 'image'};
    if (options?.aspectRatio !== undefined) {
      imageFormat.aspect_ratio = options.aspectRatio;
    }
    if (options?.imageSize !== undefined) {
      imageFormat.image_size = options.imageSize;
    }
    if (options?.mimeType !== undefined) {
      imageFormat.mime_type = options.mimeType;
    }
    if (options?.background !== undefined) {
      imageFormat.background = options.background;
    }

    const params: InteractionParams = {
      model: model,
      input: contents,
      system_instruction: systemInstruction,
      response_format: [imageFormat],
      // Stateless by design: never link interactions into server-side history.
      store: false,
    };
    if (options?.thinkingLevel !== undefined) {
      params.generation_config = {
        thinking_level: options.thinkingLevel,
      };
    }
    // PNG image responses and transparent backgrounds require v1beta on the
    // Gemini Developer API, whereas @google/genai v3+ defaults API-key clients to v1.
    const needsBeta =
      options?.mimeType === 'image/png' || options?.background !== undefined;
    if (needsBeta) {
      params.api_version = 'v1beta';
    }
    const interaction = options?.signal
      ? await this.ai!.interactions.create(params, {signal: options.signal})
      : await this.ai!.interactions.create(params);
    if (type === 'image') {
      for (const step of interaction.steps ?? []) {
        if (step.type !== 'model_output') continue;
        for (const block of step.content ?? []) {
          if (block.type === 'image' && block.data) {
            return (
              'data:' +
              (block.mime_type || 'image/png') +
              ';base64,' +
              block.data
            );
          }
        }
      }
    }
  }

  override async hasApiKey(): Promise<boolean> {
    return this.options.apiKey !== '' || isRunningInGeminiCanvas();
  }
}
