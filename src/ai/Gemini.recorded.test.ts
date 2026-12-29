import {setDefaultBaseUrls} from '@google/genai';
import type * as GoogleGenAITypes from '@google/genai';
import type {ChildProcess} from 'node:child_process';
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {startTestServer, stopTestServer} from 'test-server-sdk';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {Tool} from '../agent/Tool';
import type {XRDeviceCamera} from '../camera/XRDeviceCamera';
import {GeminiDetectorBackend} from '../world/objects/backends/GeminiDetectorBackend';
import type {CameraSnapshot} from '../world/objects/ObjectDetector';
import {WorldOptions} from '../world/WorldOptions';
import {AI} from './AI';
import {AIOptions} from './AIOptions';

// Sends the real requests @google/genai builds for xrblocks to Gemini traffic
// recorded from the API in test/gemini. A request the recording does not match,
// such as a new API version or body shape, fails here without an API key.
// After changing a request, record again with your own key, as described in
// test/gemini/README.md. The test:gemini:record script runs Vitest with
// --mode record.
const RECORD = process.env.MODE === 'record';
// Replays never reach Google, so any key works there.
const API_KEY = (RECORD && process.env.GEMINI_API_KEY) || 'replay-key';
const ROOT = resolve(import.meta.dirname, '../../test/gemini');
const SENSITIVE_HEADER_PATTERN =
  /^(x-google-|x-goog-|authorization$|cookie$|set-cookie$|proxy-authorization$)/i;
const INTERNAL_CONTENT_PATTERN =
  /\/bns\/|BUILD=GOOGLE3|Mentat oracle|borg_user:|borg_job:/i;

interface RecordedInteraction {
  request?: {headers?: Record<string, string>};
  response?: {headers?: Record<string, string>};
}

interface RecordedFixture {
  interactions?: RecordedInteraction[];
}

function stripSensitiveHeaders(headers: Record<string, string> | undefined) {
  if (!headers) return false;
  let changed = false;
  for (const key of Object.keys(headers)) {
    if (SENSITIVE_HEADER_PATTERN.test(key)) {
      delete headers[key];
      changed = true;
    }
  }
  return changed;
}

/** Removes internal Google and credential headers from recorded JSON fixtures. */
function sanitizeRecordings(recordingDir: string): void {
  for (const name of readdirSync(recordingDir)) {
    if (!name.endsWith('.json')) continue;
    const file = resolve(recordingDir, name);
    const data = JSON.parse(readFileSync(file, 'utf8')) as RecordedFixture;
    let changed = false;
    for (const interaction of data.interactions ?? []) {
      if (stripSensitiveHeaders(interaction.request?.headers)) changed = true;
      if (stripSensitiveHeaders(interaction.response?.headers)) changed = true;
    }
    if (changed) {
      writeFileSync(file, JSON.stringify(data, null, 2));
    }
  }
}

function assertRecordingsSanitized(recordingDir: string): void {
  for (const name of readdirSync(recordingDir)) {
    const file = resolve(recordingDir, name);
    const raw = readFileSync(file, 'utf8');
    expect(raw, `${name} contains internal routing metadata`).not.toMatch(
      INTERNAL_CONTENT_PATTERN
    );
    if (!name.endsWith('.json')) continue;
    const data = JSON.parse(raw) as RecordedFixture;
    for (const interaction of data.interactions ?? []) {
      for (const headers of [
        interaction.request?.headers,
        interaction.response?.headers,
      ]) {
        for (const key of Object.keys(headers ?? {})) {
          expect(key, `${name} exposes sensitive header ${key}`).not.toMatch(
            SENSITIVE_HEADER_PATTERN
          );
        }
      }
    }
  }
}
// A 16x16 red PNG.
const RED_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mO8IyfHQApgYiARjGoY1TB0NAAAjEsBOPY5fDQAAAAASUVORK5CYII=';
// A 64x64 red circle on white, for the object detector.
const RED_CIRCLE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAp0lEQVR42u3ZwQ3AIAwEwauE/otKL0kDiQQEzGEWUcDOC2Hr3vwIAAAAAAAAAADADHCV8nqtAV/RszGKTx/L0ML6IQYtTB/CkEP9H4NM6rsN8qnvMxwGmF3fYZBbfavhGEBkfZMBAIAIQHx9vQEAAAAAAMwH8BIDAMCPzAGw/aeeuZAHYPvRYobhbobxeoYFR5IVU4YlX5I1a6pFNwAAAAAAAADgFMADZNh3i+S0WuMAAAAASUVORK5CYII=';
const WEATHER = new Tool({
  name: 'get_weather',
  description: 'Gets the current weather in a city.',
  parameters: {
    type: 'OBJECT',
    properties: {city: {type: 'STRING'}},
    required: ['city'],
  },
});

let server: ChildProcess | undefined;
let options: AIOptions;
let ai: AI;

// detect() is protected; this calls it without a camera or depth mesh.
class RecordedDetector extends GeminiDetectorBackend<unknown> {
  detectSnapshot(snapshot: CameraSnapshot) {
    return this.detect(snapshot);
  }
}

beforeAll(async () => {
  if (RECORD && !process.env.GEMINI_API_KEY) {
    throw new Error('Set GEMINI_API_KEY to record Gemini traffic.');
  }
  const recordingDir = resolve(ROOT, 'recordings');
  mkdirSync(recordingDir, {recursive: true});
  server = await startTestServer({
    configPath: resolve(ROOT, 'test-server.yml'),
    recordingDir,
    mode: RECORD ? 'record' : 'replay',
    // Live sends the key in its WebSocket URL. test-server swaps these values
    // for REDACTED in both modes, so URLs match and the key is never saved.
    env: {TEST_SERVER_SECRETS: API_KEY},
    // A missing HTTP recording still shows in the failing request's error.
    onStdOut: () => {},
  });
  setDefaultBaseUrls({geminiUrl: 'http://localhost:1453'});
  options = new AIOptions();
  options.enabled = options.gemini.enabled = true;
  options.gemini.apiKey = API_KEY;
  ai = new AI();
  await ai.init({aiOptions: options});
}, 60_000);

afterAll(async () => {
  ai?.dispose();
  setDefaultBaseUrls({geminiUrl: undefined});
  if (server) await stopTestServer(server);
  if (RECORD) {
    const recordingDir = resolve(ROOT, 'recordings');
    sanitizeRecordings(recordingDir);
    assertRecordingsSanitized(recordingDir);
  }
});

function text(reply: Awaited<ReturnType<AI['query']>>) {
  return typeof reply === 'string' ? reply : reply?.text;
}

describe('Gemini requests against recorded API traffic', () => {
  it('answers a text prompt', async () => {
    const reply = await ai.query({prompt: 'Reply with one word: hello.'});
    expect(text(reply)).toMatch(/hello/i);
  }, 60_000);

  it('answers about an image sent with a text prompt', async () => {
    const reply = await ai.query({
      type: 'multiPart',
      parts: [
        {inlineData: {mimeType: 'image/png', data: RED_PNG}},
        {text: 'What color is this image? Answer in one word.'},
      ],
    });
    expect(text(reply)).toMatch(/red/i);
  }, 60_000);

  it('answers about an image sent on its own', async () => {
    const reply = await ai.query({
      type: 'base64',
      base64: RED_PNG,
      mimeType: 'image/png',
    });
    expect(text(reply)).toMatch(/red/i);
  }, 60_000);

  it('returns the tool call the model asks for', async () => {
    const config = options.gemini.config;
    options.gemini.config = {tools: [WEATHER.toInteractions()]};
    try {
      const reply = await ai.query({prompt: 'What is the weather in Paris?'});
      expect(reply).toMatchObject({
        toolCall: {name: 'get_weather', args: {city: 'Paris'}},
      });
    } finally {
      options.gemini.config = config;
    }
  }, 60_000);

  it('finds objects with the Gemini detector backend', async () => {
    const detector = new RecordedDetector({
      options: new WorldOptions(),
      ai,
      aiOptions: options,
      deviceCamera: {} as XRDeviceCamera,
    });
    // A failed request also returns no objects, so expect at least one.
    const objects = await detector.detectSnapshot({
      base64: `data:image/png;base64,${RED_CIRCLE_PNG}`,
    });
    expect(objects.length).toBeGreaterThan(0);
  }, 60_000);

  it('generates an image with the default image model', async () => {
    // With no options, as GenerateSkyboxTool and the generative object demo
    // call it.
    const image = await ai.generate(
      'A plain red circle on a white background.'
    );
    expect(image).toMatch(/^data:image\/\w+;base64,\S+$/);
  }, 120_000);

  // One session, because test-server names a Live recording after its URL
  // alone, so a second session would overwrite the first.
  it('answers a text turn and a tool call in a Live session', async () => {
    const calls: GoogleGenAITypes.FunctionCall[] = [];
    let transcript = '';
    let turnRequestedTool = false;
    let endTurn = () => {};
    const closed = new Promise<never>((_, reject) => {
      ai.setLiveCallbacks({
        onmessage: (message) => {
          // Answers the way GeminiManager does.
          for (const call of message.toolCall?.functionCalls ?? []) {
            turnRequestedTool = true;
            calls.push(call);
            ai.sendToolResponse({
              functionResponses: {
                id: call.id,
                name: call.name,
                response: {output: 'Sunny and 21 degrees.'},
              },
            });
          }
          const content = message.serverContent;
          if (content?.outputTranscription?.text) {
            transcript += content.outputTranscription.text;
          }
          if (!content?.turnComplete) return;
          // The tool request's turn can include a spoken preamble. Only the
          // next turn answers with the result, even if its transcript is empty.
          if (turnRequestedTool) {
            turnRequestedTool = false;
            transcript = '';
            return;
          }
          endTurn();
        },
        onclose: (event) =>
          reject(
            new Error(`Live session closed: ${event.code} ${event.reason}`)
          ),
      });
    });
    // Stopping the session at the end closes it too.
    closed.catch(() => {});
    // Sends a text turn and resolves with what the model said.
    const say = (text: string) => {
      transcript = '';
      const turn = new Promise<string>((resolve) => {
        endTurn = () => resolve(transcript);
      });
      ai.sendRealtimeInput({text});
      return Promise.race([turn, closed]);
    };
    await Promise.race([
      ai.startLiveSession({
        tools: [{functionDeclarations: [WEATHER.toJSON()]}],
      }),
      closed,
    ]);
    expect(await say('Reply with one word: hello.')).toMatch(/hello/i);
    expect(await say('What is the weather in Paris?')).toMatch(/sunny/i);
    expect(calls).toMatchObject([{name: 'get_weather', args: {city: 'Paris'}}]);
    await ai.stopLiveSession();
  }, 60_000);

  it('stores no internal Google or credential headers in recordings', () => {
    if (RECORD) return;
    assertRecordingsSanitized(resolve(ROOT, 'recordings'));
  });
});
