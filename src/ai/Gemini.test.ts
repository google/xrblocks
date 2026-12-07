import * as THREE from 'three';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {LiveConnectParameters, Session} from '@google/genai';
import {DeviceCameraOptions} from '../camera/CameraOptions';
import {XRDeviceCamera} from '../camera/XRDeviceCamera';
import {GeminiDetectorBackend} from '../world/objects/backends/GeminiDetectorBackend';
import {WorldOptions} from '../world/WorldOptions';
import {AI} from './AI';
import {
  AIOptions,
  type GeminiInteractionRequest,
  type GeminiLiveSession,
} from './AIOptions';
import {Gemini} from './Gemini';

// Replace the remote provider boundary. AI and Gemini run their real code.
const {connect, createInteraction, clientConfigs, liveConnectClients} =
  vi.hoisted(() => ({
    connect: vi.fn<(params: LiveConnectParameters) => Promise<Session>>(),
    createInteraction: vi.fn(),
    clientConfigs: [] as Array<{apiKey: string; apiVersion?: string}>,
    liveConnectClients: [] as Array<{apiKey: string; apiVersion?: string}>,
  }));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    live: {connect: typeof connect};
    interactions = {create: createInteraction};
    constructor({
      apiKey,
      httpOptions,
    }: {
      apiKey: string;
      httpOptions?: {apiVersion?: string};
    }) {
      const config = {apiKey, apiVersion: httpOptions?.apiVersion};
      clientConfigs.push(config);
      this.live = {
        connect: ((params: LiveConnectParameters) => {
          liveConnectClients.push(config);
          return connect(params);
        }) as unknown as typeof connect,
      };
    }
  },
  EndSensitivity: {},
  StartSensitivity: {},
  Modality: {AUDIO: 'AUDIO'},
}));

function session() {
  const close = vi.fn();
  return {value: {close} as unknown as Session, close};
}
function pending() {
  let resolve!: (session: Session) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Session>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return {promise, resolve, reject};
}
const callbacks = (index = 0) => connect.mock.calls[index][0].callbacks;

let ai: AI;
let gemini: Gemini;
beforeEach(async () => {
  connect.mockReset();
  createInteraction.mockReset();
  clientConfigs.length = 0;
  liveConnectClients.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const options = new AIOptions();
  options.enabled = options.gemini.enabled = true;
  options.gemini.apiKey = 'query-key';
  ai = new AI();
  await ai.init({aiOptions: options});
  gemini = ai.model as Gemini;
});
afterEach(() => {
  ai.dispose();
  gemini.dispose();
  vi.restoreAllMocks();
});

async function startPending() {
  const connection = pending();
  const expectedCalls = connect.mock.calls.length + 1;
  connect.mockReturnValueOnce(connection.promise);
  const started = ai.startLiveSession();
  for (let i = 0; i < 5 && connect.mock.calls.length < expectedCalls; i++) {
    await Promise.resolve();
  }
  expect(connect).toHaveBeenCalledTimes(expectedCalls);
  return {connection, started};
}

describe('Gemini Live through AI', () => {
  it('connects API-key Live sessions on v1beta instead of default v1', async () => {
    const live = session();
    connect.mockResolvedValueOnce(live.value);
    await ai.startLiveSession();
    expect(liveConnectClients).toEqual([
      {apiKey: 'query-key', apiVersion: 'v1beta'},
    ]);
    expect(clientConfigs).toContainEqual({
      apiKey: 'query-key',
      apiVersion: undefined,
    });
  });

  it('obtains a fresh token on restart through the AI options', async () => {
    const tokens = ['auth_tokens/first', 'auth_tokens/second'];
    ai.options.gemini.tokenProvider = async () => tokens.shift()!;
    const first = session(),
      second = session();
    connect
      .mockResolvedValueOnce(first.value)
      .mockResolvedValueOnce(second.value);
    await ai.startLiveSession();
    await ai.stopLiveSession();
    await ai.startLiveSession();
    expect(liveConnectClients).toEqual([
      {apiKey: 'auth_tokens/first', apiVersion: 'v1alpha'},
      {apiKey: 'auth_tokens/second', apiVersion: 'v1alpha'},
    ]);
    expect(first.close).toHaveBeenCalledOnce();
    expect(ai.getLiveSessionStatus().hasSession).toBe(true);
  });

  it('rejects a failed token request and permits a later start', async () => {
    ai.options.gemini.tokenProvider = async () => {
      throw new Error('Token service unavailable');
    };
    await expect(ai.startLiveSession()).rejects.toThrow(
      'Token service unavailable'
    );
    expect(ai.getLiveSessionStatus().hasSession).toBe(false);
    expect(connect).not.toHaveBeenCalled();
    ai.options.gemini.tokenProvider = async () => 'auth_tokens/retry';
    const live = session();
    connect.mockResolvedValueOnce(live.value);
    await expect(ai.startLiveSession()).resolves.toBe(live.value);
  });

  it('does not open a connection with a token returned after cancellation', async () => {
    let resolve!: (token: string) => void;
    ai.options.gemini.tokenProvider = () =>
      new Promise<string>((yes) => {
        resolve = yes;
      });
    const started = ai.startLiveSession();
    const cancelled = expect(started).rejects.toMatchObject({
      name: 'AbortError',
    });
    await Promise.resolve();
    await ai.stopLiveSession();
    resolve('auth_tokens/cancelled');
    await cancelled;
    expect(connect).not.toHaveBeenCalled();
  });

  it('shares a pending connection across concurrent and reentrant starts', async () => {
    const {connection, started} = await startPending();
    const joined = ai.startLiveSession();
    let reentered: Promise<Session> | undefined;
    await ai.setLiveCallbacks({
      onmessage() {},
      onopen() {
        reentered = ai.startLiveSession();
      },
    });
    callbacks().onopen?.();
    const live = session();
    connection.resolve(live.value);
    expect(await started).toBe(live.value);
    expect(await joined).toBe(live.value);
    expect(await reentered).toBe(live.value);
    expect(connect).toHaveBeenCalledOnce();
  });

  it('keeps a replacement session when a cancelled connection and stale callbacks arrive', async () => {
    const first = await startPending();
    const cancelled = expect(first.started).rejects.toMatchObject({
      name: 'AbortError',
    });
    await ai.stopLiveSession();
    const second = await startPending();
    const current = session();
    second.connection.resolve(current.value);
    await second.started;
    const messages: unknown[] = [];
    await ai.setLiveCallbacks({onmessage: (message) => messages.push(message)});
    const late = session();
    first.connection.resolve(late.value);
    await cancelled;
    callbacks().onmessage({text: 'stale'} as never);
    callbacks().onclose?.(new CloseEvent('close'));
    expect(late.close).toHaveBeenCalledOnce();
    expect(current.close).not.toHaveBeenCalled();
    expect(messages).toEqual([]);
    callbacks(1).onopen?.();
    callbacks(1).onmessage({text: 'current'} as never);
    expect(messages).toEqual([{text: 'current'}]);
    callbacks(1).onclose?.(new CloseEvent('close'));
    expect(ai.getLiveSessionStatus().hasSession).toBe(false);
  });

  it('rejects a connection closed during setup and releases a late native session', async () => {
    const {connection, started} = await startPending();
    const closed = expect(started).rejects.toMatchObject({
      name: 'GeminiLiveSessionClosedError',
      code: 1007,
    });
    callbacks().onclose?.(
      new CloseEvent('close', {code: 1007, reason: 'Invalid payload'})
    );
    const late = session();
    connection.resolve(late.value);
    await closed;
    await Promise.resolve();
    expect(late.close).toHaveBeenCalledOnce();
    expect(ai.getLiveSessionStatus().hasSession).toBe(false);
  });

  it('can retry after a connection failure', async () => {
    const {connection, started} = await startPending();
    const failed = expect(started).rejects.toThrow('Connection failed');
    connection.reject(new Error('Connection failed'));
    await failed;
    const live = session();
    connect.mockResolvedValueOnce(live.value);
    await expect(ai.startLiveSession()).resolves.toBe(live.value);
  });

  it.each(['pending', 'active'])(
    'releases a %s session when its script is disposed',
    async (phase) => {
      const {connection, started} = await startPending();
      const live = session();
      if (phase === 'active') {
        connection.resolve(live.value);
        await started;
      }
      const cancelled =
        phase === 'pending'
          ? expect(started).rejects.toMatchObject({name: 'AbortError'})
          : undefined;
      ai.dispose();
      ai.dispose();
      if (phase === 'pending') {
        connection.resolve(live.value);
        await cancelled;
      }
      expect(live.close).toHaveBeenCalledOnce();
      expect(ai.getLiveSessionStatus()).toMatchObject({
        hasSession: false,
        isActive: false,
      });
    }
  );
});

describe('Gemini queries through AI', () => {
  it('sends multimodal input with caller settings and returns text without storing the interaction', async () => {
    ai.options.gemini.config = {system_instruction: 'Be concise'};
    createInteraction.mockResolvedValue({output_text: 'A tree', steps: []});
    expect(
      await ai.query({
        type: 'multiPart',
        parts: [
          {inlineData: {mimeType: 'image/png', data: 'QUFB'}},
          {text: 'What is this?'},
        ],
      })
    ).toEqual({text: 'A tree'});
    expect(createInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          {
            type: 'user_input',
            content: [
              {type: 'image', mime_type: 'image/png', data: 'QUFB'},
              {type: 'text', text: 'What is this?'},
            ],
          },
        ],
        system_instruction: 'Be concise',
        store: false,
      })
    );
  });

  it('wraps base64 image queries in a user_input step', async () => {
    createInteraction.mockResolvedValue({output_text: 'A chair', steps: []});
    expect(
      await ai.query({
        type: 'base64',
        base64: 'QUFB',
        mimeType: 'image/jpeg',
      })
    ).toEqual({text: 'A chair'});
    expect(createInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          {
            type: 'user_input',
            content: [{type: 'image', mime_type: 'image/jpeg', data: 'QUFB'}],
          },
        ],
        store: false,
      })
    );
  });

  it('returns a requested tool call instead of unrelated generated text', async () => {
    createInteraction.mockResolvedValue({
      output_text: 'Thinking',
      steps: [
        {
          type: 'function_call',
          id: 'call-1',
          name: 'weather',
          arguments: {city: 'Boston'},
        },
      ],
    });
    expect(await ai.query({prompt: 'Weather?'})).toEqual({
      toolCall: {name: 'weather', args: {city: 'Boston'}},
    });
  });

  it('generates an image with the requested model and image prompt', async () => {
    createInteraction.mockResolvedValue({
      steps: [
        {
          type: 'model_output',
          content: [{type: 'image', data: 'QkJC', mime_type: 'image/png'}],
        },
      ],
    });
    expect(
      await ai.generate(
        ['data:image/png;base64,QUFB', 'a red cube'],
        'image',
        'Draw a cube',
        'custom-image-model'
      )
    ).toBe('data:image/png;base64,QkJC');
    expect(createInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'custom-image-model',
        system_instruction: 'Draw a cube',
        store: false,
        input: [
          {
            type: 'user_input',
            content: [
              {type: 'image', mime_type: 'image/png', data: 'QUFB'},
              {type: 'text', text: 'a red cube'},
            ],
          },
        ],
      })
    );
  });

  it('skips image generation when an array prompt produces no content blocks', async () => {
    expect(await ai.generate([])).toBeUndefined();
    expect(createInteraction).not.toHaveBeenCalled();
  });
});

describe('Gemini server-side providers through AI', () => {
  it('routes query() and generate() through interactionProvider without constructing GoogleGenAI or warning', async () => {
    const warnSpy = vi.mocked(console.warn);
    warnSpy.mockClear();
    clientConfigs.length = 0;

    const requests: GeminiInteractionRequest[] = [];
    const proxyAI = new AI();
    const options = new AIOptions();
    options.enabled = options.gemini.enabled = true;
    options.promptForApiKey = true;
    options.gemini.config = {system_instruction: 'Reply briefly'};
    options.gemini.interactionProvider = async (params) => {
      requests.push(params);
      if (params.response_format?.[0]?.type === 'image') {
        return {
          steps: [
            {
              type: 'model_output',
              content: [{type: 'image', data: 'QkJC', mime_type: 'image/png'}],
            },
          ],
        };
      }
      return {output_text: 'Proxied answer'};
    };

    try {
      await proxyAI.init({aiOptions: options});
      expect(warnSpy).not.toHaveBeenCalled();
      expect(proxyAI.isAvailable()).toBe(true);
      expect(await proxyAI.query({prompt: 'Hello'})).toEqual({
        text: 'Proxied answer',
      });
      expect(await proxyAI.generate('a blue sphere', 'image')).toBe(
        'data:image/png;base64,QkJC'
      );
      expect(clientConfigs).toEqual([]);
      expect(createInteraction).not.toHaveBeenCalled();
      expect(requests).toEqual([
        expect.objectContaining({
          input: 'Hello',
          system_instruction: 'Reply briefly',
          store: false,
        }),
        expect.objectContaining({
          input: 'a blue sphere',
          response_format: [{type: 'image'}],
          store: false,
        }),
      ]);
    } finally {
      proxyAI.dispose();
    }
  });

  it('routes tool calls and rejects invalid interactionProvider results', async () => {
    const proxyAI = new AI();
    const options = new AIOptions();
    options.enabled = options.gemini.enabled = true;
    options.gemini.interactionProvider = async () => ({
      steps: [
        {
          type: 'function_call',
          id: 'call-1',
          name: 'set_color',
          arguments: {color: '#ff0000'},
        },
      ],
    });
    try {
      await proxyAI.init({aiOptions: options});
      expect(await proxyAI.query({prompt: 'Make it red'})).toEqual({
        toolCall: {name: 'set_color', args: {color: '#ff0000'}},
      });

      options.gemini.interactionProvider = async () =>
        null as unknown as {output_text: string};
      await expect(proxyAI.query({prompt: 'Broken'})).rejects.toThrow(
        'interactionProvider must return an interaction result object'
      );
    } finally {
      proxyAI.dispose();
    }
  });

  it('powers GeminiDetectorBackend through interactionProvider without a browser API key', async () => {
    const proxyAI = new AI();
    const aiOptions = new AIOptions();
    aiOptions.enabled = aiOptions.gemini.enabled = true;
    aiOptions.gemini.interactionProvider = async () => ({
      output_text: JSON.stringify([
        {ymin: 200, xmin: 300, ymax: 600, xmax: 700, objectName: 'mug'},
      ]),
    });
    const deviceCamera = new XRDeviceCamera(new DeviceCameraOptions());
    const depthMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshBasicMaterial()
    );
    depthMesh.position.set(0, 0, -2);
    depthMesh.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 10);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    vi.stubGlobal('ImageData', class {});
    try {
      await proxyAI.init({aiOptions});
      const backend = new GeminiDetectorBackend({
        options: new WorldOptions(),
        ai: proxyAI,
        aiOptions,
        deviceCamera,
      });
      const clipFromView = camera.projectionMatrix.clone();
      const viewFromClip = camera.projectionMatrixInverse.clone();
      const worldFromView = camera.matrixWorld.clone();
      const worldFromClip = new THREE.Matrix4().multiplyMatrices(
        worldFromView,
        viewFromClip
      );
      const detections = await backend.run(
        depthMesh,
        {
          clipFromView,
          viewFromClip,
          worldFromView,
          worldFromClip,
        },
        {
          base64: 'data:image/jpeg;base64,QUFB',
          imageData: {} as ImageData,
        }
      );
      expect(detections).toHaveLength(1);
      expect(detections[0].label).toBe('mug');
      expect(detections[0].position.z).toBeCloseTo(-2);
      expect(clientConfigs).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      proxyAI.dispose();
      deviceCamera.dispose();
      depthMesh.geometry.dispose();
      (depthMesh.material as THREE.Material).dispose();
    }
  });

  it('routes Live sessions through liveSessionProvider with full lifecycle, precedence, and cleanup', async () => {
    clientConfigs.length = 0;
    liveConnectClients.length = 0;

    let capturedParams: LiveConnectParameters | undefined;
    const sendRealtimeInput = vi.fn();
    const sendToolResponse = vi.fn();
    const close = vi.fn();
    const customSession: GeminiLiveSession = {
      sendRealtimeInput,
      sendToolResponse,
      close,
    };

    const proxyAI = new AI();
    const options = new AIOptions();
    options.enabled = options.gemini.enabled = true;
    options.gemini.tokenProvider = async () => {
      throw new Error('tokenProvider should not be called');
    };
    options.gemini.liveSessionProvider = async (params) => {
      capturedParams = params;
      return customSession;
    };

    try {
      await proxyAI.init({aiOptions: options});
      expect(proxyAI.isLiveAvailable()).toBe(true);

      const messages: unknown[] = [];
      await proxyAI.setLiveCallbacks({
        onmessage: (message) => messages.push(message),
      });
      const started = await proxyAI.startLiveSession({
        systemInstruction: 'Proxy assistant',
      });
      expect(started).toBe(customSession);
      expect(clientConfigs).toEqual([]);
      expect(liveConnectClients).toEqual([]);
      expect(connect).not.toHaveBeenCalled();
      expect(capturedParams?.config?.systemInstruction).toBe('Proxy assistant');

      capturedParams?.callbacks?.onopen?.();
      expect(proxyAI.getLiveSessionStatus()).toMatchObject({
        isActive: true,
        hasSession: true,
        isAvailable: true,
      });

      proxyAI.sendRealtimeInput({
        audio: {data: 'QUFB', mimeType: 'audio/pcm;rate=16000'},
      });
      expect(sendRealtimeInput).toHaveBeenCalledWith({
        audio: {data: 'QUFB', mimeType: 'audio/pcm;rate=16000'},
      });

      capturedParams?.callbacks?.onmessage({text: 'hi'} as never);
      expect(messages).toEqual([{text: 'hi'}]);

      proxyAI.dispose();
      expect(close).toHaveBeenCalledOnce();
      expect(proxyAI.getLiveSessionStatus()).toMatchObject({
        isActive: false,
        hasSession: false,
      });
    } finally {
      proxyAI.dispose();
    }
  });

  it('cancels a pending liveSessionProvider connection cleanly on stopLiveSession()', async () => {
    let resolveSession!: (value: GeminiLiveSession) => void;
    const close = vi.fn();
    const proxyAI = new AI();
    const options = new AIOptions();
    options.enabled = options.gemini.enabled = true;
    options.gemini.liveSessionProvider = () =>
      new Promise<GeminiLiveSession>((resolve) => {
        resolveSession = resolve;
      });

    try {
      await proxyAI.init({aiOptions: options});
      const started = proxyAI.startLiveSession();
      const cancelled = expect(started).rejects.toMatchObject({
        name: 'AbortError',
      });
      await Promise.resolve();
      await proxyAI.stopLiveSession();
      resolveSession({
        sendRealtimeInput: vi.fn(),
        sendToolResponse: vi.fn(),
        close,
      });
      await cancelled;
      expect(close).toHaveBeenCalledOnce();
    } finally {
      proxyAI.dispose();
    }
  });

  it('runs interactionProvider and liveSessionProvider even when @google/genai cannot be imported', async () => {
    vi.resetModules();
    vi.doMock('@google/genai', () => {
      throw new Error('Cannot find package @google/genai');
    });
    try {
      const [{AI: IsolatedAI}, {AIOptions: IsolatedAIOptions}] =
        await Promise.all([import('./AI'), import('./AIOptions')]);

      const errorSpy = vi.mocked(console.error);
      errorSpy.mockClear();

      // 1. Both providers configured: no dynamic import attempted, both paths available.
      const fullProxy = new IsolatedAI();
      const fullOpts = new IsolatedAIOptions();
      fullOpts.enabled = fullOpts.gemini.enabled = true;
      fullOpts.gemini.interactionProvider = async () => ({
        output_text: 'No browser SDK needed',
      });
      const liveClose = vi.fn();
      fullOpts.gemini.liveSessionProvider = async () => ({
        sendRealtimeInput: vi.fn(),
        sendToolResponse: vi.fn(),
        close: liveClose,
      });

      await fullProxy.init({aiOptions: fullOpts});
      expect(errorSpy).not.toHaveBeenCalled();
      expect(fullProxy.isAvailable()).toBe(true);
      expect(fullProxy.isLiveAvailable()).toBe(true);
      expect(await fullProxy.query({prompt: 'Ping'})).toEqual({
        text: 'No browser SDK needed',
      });
      await fullProxy.startLiveSession();
      fullProxy.dispose();
      expect(liveClose).toHaveBeenCalledOnce();

      // 2. Only interactionProvider configured: queries work, Live reports unavailable.
      const queryOnly = new IsolatedAI();
      const queryOpts = new IsolatedAIOptions();
      queryOpts.enabled = queryOpts.gemini.enabled = true;
      queryOpts.gemini.interactionProvider = async () => ({
        output_text: 'Query only',
      });
      await queryOnly.init({aiOptions: queryOpts});
      expect(errorSpy).not.toHaveBeenCalled();
      expect(queryOnly.isAvailable()).toBe(true);
      expect(queryOnly.isLiveAvailable()).toBe(false);
      expect(await queryOnly.query({prompt: 'Hi'})).toEqual({
        text: 'Query only',
      });
      await expect(queryOnly.startLiveSession()).rejects.toThrow(
        'Live session is not available'
      );
      queryOnly.dispose();
    } finally {
      vi.doUnmock('@google/genai');
      vi.resetModules();
    }
  });
});
