// @vitest-environment node
import {describe, expect, it, vi} from 'vitest';

import {
  MAX_TILES,
  PROGRESS_MS,
  SearchRuntime,
  TEXT_CACHE_SIZE,
  compileWithFallback,
  precomputedEmbeddings,
  runModel,
  validateFrame,
} from './SearchRuntime.js';
import {
  CONTEXT_LENGTH,
  EMBEDDING_SIZE,
  END_OF_TEXT,
  IMAGE_SIZE,
  TEXT_BATCH,
  TEXT_MODEL,
  VISION_BATCH,
  VISION_MODEL,
} from './modelConfig.js';
import {BACKGROUND_LABELS, PRESETS, promptsFor, queryKey} from './search.js';
import {TEXT_EMBEDDINGS} from './textEmbeddings.js';

type Message = Record<string, unknown>;
type Data = Float32Array | Int32Array;

const START_OF_TEXT = 49406;
const CUP_TOKEN = 1000;
const OTHER_TOKEN = 2000;
const CROP_VALUES = 3 * IMAGE_SIZE * IMAGE_SIZE;

/** A unit-free embedding whose first values are given and the rest zero. */
function vector(...head: number[]) {
  const out = new Float32Array(EMBEDDING_SIZE);
  out.set(head);
  return out;
}

/** Axis 0 is "cup", axis 1 every background caption. */
const CUP_TEXT = vector(1, 0, 0, 0);
const BACKGROUND_TEXT = vector(0, 1, 0, 0.1);

class FakeTensor {
  deleted = false;
  constructor(
    public values: Data,
    public shape: number[]
  ) {}
  async data() {
    return this.values;
  }
  delete() {
    this.deleted = true;
  }
}

/**
 * The fake scene has a red cup in the 100 x 100 px square at the origin of a
 * 200 x 200 frame; everything else is black.
 */
function frame(width = 200, height = 200) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < Math.min(100, height); y++) {
    for (let x = 0; x < Math.min(100, width); x++) {
      data[(y * width + x) * 4] = 255;
    }
  }
  return {data, width, height};
}

function fakeCore({textOnGpu = false, visionOnGpu = true} = {}) {
  const tensors: FakeTensor[] = [];
  const visionInputs: FakeTensor[] = [];
  const textInputs: {ids: Int32Array; mask: Float32Array}[] = [];
  const models: {name: string; accelerator: string; delete: () => void}[] = [];
  class Tensor extends FakeTensor {
    constructor(values: Data, shape: number[]) {
      super(values, shape);
      tensors.push(this);
    }
  }
  const output = (values: Float32Array) => {
    const tensor = new Tensor(values, [values.length / EMBEDDING_SIZE]);
    return tensor;
  };
  /** Each crop's embedding: how much of it is red, i.e. the cup. */
  const vision = async ([input]: FakeTensor[]) => {
    visionInputs.push(input);
    expect(input.shape).toEqual([VISION_BATCH, 3, IMAGE_SIZE, IMAGE_SIZE]);
    const out = new Float32Array(VISION_BATCH * EMBEDDING_SIZE);
    for (let i = 0; i < VISION_BATCH; i++) {
      const red = input.values.subarray(
        i * CROP_VALUES,
        i * CROP_VALUES + IMAGE_SIZE * IMAGE_SIZE
      );
      let share = 0;
      for (const value of red) share += value;
      share /= red.length;
      out.set(vector(share, 1 - share, 0, 0.05), i * EMBEDDING_SIZE);
    }
    return [output(out)];
  };
  const text = async ([ids, mask]: FakeTensor[]) => {
    expect(ids.shape).toEqual([TEXT_BATCH, CONTEXT_LENGTH]);
    expect(mask.shape).toEqual([TEXT_BATCH, CONTEXT_LENGTH]);
    textInputs.push({
      ids: ids.values as Int32Array,
      mask: mask.values as Float32Array,
    });
    const out = new Float32Array(TEXT_BATCH * EMBEDDING_SIZE);
    for (let row = 0; row < TEXT_BATCH; row++) {
      const word = ids.values[row * CONTEXT_LENGTH + 1];
      out.set(
        word === CUP_TOKEN ? CUP_TEXT : BACKGROUND_TEXT,
        row * EMBEDDING_SIZE
      );
    }
    return [output(out)];
  };
  const core = {
    Tensor,
    loadAndCompile: vi.fn(
      async (bytes: Uint8Array, {accelerator}: {accelerator: string}) => {
        const name = new TextDecoder().decode(bytes);
        const isVision = name === VISION_MODEL;
        if (accelerator === 'webgpu' && !(isVision ? visionOnGpu : textOnGpu)) {
          throw new Error('Unsupported op on WebGPU');
        }
        const model = {
          name,
          accelerator,
          deleted: false,
          run: vi.fn(isVision ? vision : text),
          delete: vi.fn(() => {
            model.deleted = true;
          }),
        };
        models.push(model);
        return model;
      }
    ),
  };
  return {core, tensors, visionInputs, textInputs, models};
}

function fakeTokenizerRuntime() {
  const tokenizerArgs: unknown[] = [];
  const disposed: ReturnType<typeof vi.fn>[] = [];
  class CLIPTokenizer {
    constructor(...args: unknown[]) {
      tokenizerArgs.push(...args);
      return ((texts: string[], options: unknown) => {
        expect(options).toEqual({
          padding: 'max_length',
          max_length: CONTEXT_LENGTH,
          truncation: true,
        });
        const data = new BigInt64Array(texts.length * CONTEXT_LENGTH).fill(
          BigInt(END_OF_TEXT)
        );
        texts.forEach((text, row) => {
          data[row * CONTEXT_LENGTH] = BigInt(START_OF_TEXT);
          data[row * CONTEXT_LENGTH + 1] = BigInt(
            text.includes('cup') ? CUP_TOKEN : OTHER_TOKEN
          );
        });
        const ids = {
          data,
          dims: [texts.length, CONTEXT_LENGTH],
          dispose: vi.fn(),
        };
        const mask = {dispose: vi.fn()};
        disposed.push(ids.dispose, mask.dispose);
        return {input_ids: ids, attention_mask: mask};
      }) as unknown as CLIPTokenizer;
    }
  }
  const tf = {env: {} as Record<string, unknown>, CLIPTokenizer};
  return {tf, tokenizerArgs, disposed};
}

function fakeStore(complete = true) {
  return {
    inspectCache: vi.fn(async () => ({complete})),
    readCachedJSON: vi.fn(async (file: string) => ({file})),
    readCachedModel: vi.fn(async (file: string) =>
      new TextEncoder().encode(file)
    ),
    downloadAssets: vi.fn(),
    cacheOnlyFetch: vi.fn(),
  };
}

/** Shipped embeddings: every background caption, plus "lamp". */
function fakePrecomputed() {
  const map = new Map<string, Float32Array>();
  for (const label of BACKGROUND_LABELS) {
    map.set(queryKey(promptsFor(label)), BACKGROUND_TEXT);
  }
  map.set(queryKey(promptsFor('lamp')), vector(0, 0, 1, 0));
  return map;
}

function setup({
  complete = true,
  webgpu = true,
  textOnGpu = false,
  precomputed = fakePrecomputed,
} = {}) {
  const messages: Message[] = [];
  const liteRt = fakeCore({textOnGpu});
  const tokenizer = fakeTokenizerRuntime();
  const store = fakeStore(complete);
  let now = 0;
  const runtime = new SearchRuntime({
    loadTokenizerRuntime: vi.fn(async () => tokenizer.tf),
    loadLiteRt: vi.fn(async () => ({core: liteRt.core, webgpu})),
    postMessage: (message: Message) => messages.push(message),
    probe: vi.fn(),
    store,
    now: () => (now += 5),
    precomputed,
  });
  return {
    runtime,
    messages,
    store,
    ...liteRt,
    ...tokenizer,
    setNow: (v: number) => (now = v),
  };
}

async function loaded(options = {}) {
  const context = setup(options);
  await context.runtime.handle({id: 1, type: 'load'});
  expect(context.messages.at(-1)).toMatchObject({type: 'result', id: 1});
  return context;
}

const TILES = [
  {x: 0, y: 0, side: 100},
  {x: 100, y: 0, side: 100},
  {x: 0, y: 100, side: 100},
  {x: 100, y: 100, side: 100},
];

type SearchResult = {
  scores: number[];
  probabilities: number[];
  textMs: number;
  visionMs: number;
};

describe('SearchRuntime', () => {
  it('loads from cache, compiling each model for the best accelerator', async () => {
    const {runtime, messages, tf, store, tokenizerArgs, models} =
      await loaded();
    const result = messages.at(-1)!.result as Record<string, unknown>;
    expect(result).toMatchObject({
      visionAccelerator: 'webgpu',
      textAccelerator: 'wasm',
    });
    expect(result.loadMs).toBeGreaterThan(0);
    expect(result.warmupMs).toBeGreaterThanOrEqual(0);
    expect(tf.env).toMatchObject({
      allowLocalModels: false,
      allowRemoteModels: false,
      fetch: store.cacheOnlyFetch,
    });
    expect(tokenizerArgs).toEqual([
      {file: 'tokenizer.json'},
      {file: 'tokenizer_config.json'},
    ]);
    expect(store.readCachedModel).toHaveBeenCalledWith(VISION_MODEL);
    expect(store.readCachedModel).toHaveBeenCalledWith(TEXT_MODEL);
    // The text model failed on WebGPU and was compiled again for WASM.
    expect(models.map(({name, accelerator}) => [name, accelerator])).toEqual([
      [VISION_MODEL, 'webgpu'],
      [TEXT_MODEL, 'wasm'],
    ]);
    expect(runtime.loaded).toBe(true);
  });

  it('compiles both models for WASM when there is no WebGPU device', async () => {
    const {messages, core} = await loaded({webgpu: false});
    expect(messages.at(-1)!.result).toMatchObject({
      visionAccelerator: 'wasm',
      textAccelerator: 'wasm',
    });
    for (const [, options] of core.loadAndCompile.mock.calls) {
      expect(options).toEqual({accelerator: 'wasm'});
    }
  });

  it('warms up each model once and uses the shipped background embeddings', async () => {
    const {runtime, visionInputs, textInputs, tensors, disposed} =
      await loaded();
    expect(visionInputs).toHaveLength(1);
    expect(visionInputs[0].values.every((v) => v === 0)).toBe(true);
    // One text call: the warmup. The background captions are not embedded.
    expect(textInputs).toHaveLength(1);
    expect(runtime.backgrounds).toHaveLength(BACKGROUND_LABELS.length);
    expect(runtime.backgrounds[0]).toBe(BACKGROUND_TEXT);
    expect(runtime.textCache.size).toBe(0);
    for (const tensor of tensors) expect(tensor.deleted).toBe(true);
    for (const dispose of disposed) expect(dispose).toHaveBeenCalled();
  });

  it('refuses to load without a shipped embedding for every background caption', async () => {
    const {runtime, messages, core} = setup({precomputed: () => new Map()});
    await runtime.handle({id: 1, type: 'load'});
    expect(messages.at(-1)).toMatchObject({
      type: 'error',
      message: expect.stringMatching(/No precomputed text for "a wall"/),
    });
    expect(core.loadAndCompile).not.toHaveBeenCalled();
  });

  it('refuses to load an incomplete cache or load twice', async () => {
    const {runtime, messages} = setup({complete: false});
    await runtime.handle({id: 1, type: 'load'});
    expect(messages.at(-1)).toMatchObject({
      type: 'error',
      message: expect.stringMatching(/not cached/),
    });
    const ready = await loaded();
    await ready.runtime.handle({id: 2, type: 'load'});
    expect(ready.messages.at(-1)).toMatchObject({
      type: 'error',
      message: expect.stringMatching(/already loaded/),
    });
  });

  it('scores crops and finds where the query beats the background', async () => {
    const {runtime, messages, visionInputs} = await loaded();
    await runtime.handle({
      id: 2,
      type: 'search',
      image: frame(),
      tiles: TILES,
      query: 'cup',
    });
    const {result} = messages.at(-1) as {result: SearchResult};
    expect(result.scores).toHaveLength(4);
    expect(result.probabilities).toHaveLength(4);
    expect(result.scores[0]).toBeGreaterThan(0.99);
    expect(Math.max(...result.scores.slice(1))).toBeLessThan(0.01);
    expect(result.probabilities[0]).toBeGreaterThan(0.99);
    expect(Math.max(...result.probabilities.slice(1))).toBeLessThan(0.01);
    expect(result.textMs).toBeGreaterThan(0);
    expect(result.visionMs).toBeGreaterThan(0);
    // One batch: four crops, the rest of the slots zero.
    const input = visionInputs.at(-1)!.values;
    expect(input[0]).toBeCloseTo(1);
    expect(input[CROP_VALUES]).toBeCloseTo(0);
    expect(input.subarray(4 * CROP_VALUES).every((v) => v === 0)).toBe(true);
  });

  it('embeds more crops than one batch in several calls', async () => {
    const {runtime, messages, visionInputs} = await loaded();
    const tiles = Array.from({length: MAX_TILES}, (_, i) => ({
      x: (i % 10) * 20,
      y: Math.floor(i / 10) * 20,
      side: 20,
    }));
    const before = visionInputs.length;
    await runtime.handle({
      id: 2,
      type: 'search',
      image: frame(),
      tiles,
      query: 'cup',
    });
    const {result} = messages.at(-1) as {result: SearchResult};
    expect(visionInputs.length - before).toBe(2);
    expect(result.scores).toHaveLength(MAX_TILES);
    // Tiles in the top-left 100 px square are inside the cup.
    expect(result.scores[0]).toBeGreaterThan(0.99);
    expect(result.scores[9]).toBeLessThan(0.01);
    expect(result.scores[MAX_TILES - 1]).toBeLessThan(0.01);
  });

  it('feeds the text model token ids and a mask at the end-of-text token', async () => {
    const {runtime, textInputs} = await loaded();
    await runtime.handle({
      id: 2,
      type: 'search',
      image: frame(),
      tiles: TILES,
      query: 'cup',
    });
    const {ids, mask} = textInputs.at(-1)!;
    expect(ids).toBeInstanceOf(Int32Array);
    for (let row = 0; row < TEXT_BATCH; row++) {
      const start = row * CONTEXT_LENGTH;
      expect([...ids.subarray(start, start + 3)]).toEqual([
        START_OF_TEXT,
        CUP_TOKEN,
        END_OF_TEXT,
      ]);
      const ones = [...mask.subarray(start, start + CONTEXT_LENGTH)]
        .map((v, i) => (v ? i : -1))
        .filter((i) => i >= 0);
      expect(ones).toEqual([2]);
    }
  });

  it('uses shipped embeddings for presets without running the text model', async () => {
    const {runtime, messages, textInputs} = await loaded();
    const before = textInputs.length;
    await runtime.handle({
      id: 2,
      type: 'search',
      image: frame(),
      tiles: TILES,
      query: 'Lamp',
    });
    expect(messages.at(-1)).toMatchObject({type: 'result', id: 2});
    expect(textInputs.length).toBe(before);
  });

  it('reuses query embeddings and evicts the least recently used', async () => {
    const {runtime, textInputs} = await loaded();
    const search = (id: number, query: string) =>
      runtime.handle({id, type: 'search', image: frame(), tiles: TILES, query});
    const before = textInputs.length;
    await search(2, 'cup');
    await search(3, 'CUP');
    expect(textInputs.length - before).toBe(1);
    expect(runtime.textCache.has('a photo of a cup.')).toBe(true);
    for (let i = 0; i < TEXT_CACHE_SIZE; i++)
      await search(10 + i, `thing ${i}`);
    expect(runtime.textCache.size).toBe(TEXT_CACHE_SIZE);
    expect(runtime.textCache.has('a photo of a cup.')).toBe(false);
  });

  it('rejects searches before loading and malformed frames', async () => {
    const {runtime, messages} = setup();
    await runtime.handle({
      id: 1,
      type: 'search',
      image: frame(),
      tiles: TILES,
      query: 'cup',
    });
    expect(messages.at(-1)).toMatchObject({
      message: expect.stringMatching(/Load the search model first/),
    });
    const ready = await loaded();
    await ready.runtime.handle({
      id: 2,
      type: 'search',
      image: frame(),
      tiles: TILES,
      query: '  ',
    });
    expect(ready.messages.at(-1)).toMatchObject({
      message: expect.stringMatching(/what to look for/),
    });
    await ready.runtime.handle({
      id: 3,
      type: 'search',
      image: frame(),
      tiles: [{x: 150, y: 0, side: 100}],
      query: 'cup',
    });
    expect(ready.messages.at(-1)).toMatchObject({
      message: expect.stringMatching(/outside the camera frame/),
    });
  });

  it('allows one operation at a time and rejects unknown requests', async () => {
    const {runtime, messages} = await loaded();
    const first = runtime.handle({
      id: 2,
      type: 'search',
      image: frame(),
      tiles: TILES,
      query: 'cup',
    });
    await runtime.handle({id: 3, type: 'check'});
    expect(messages.at(-1)).toMatchObject({
      id: 3,
      type: 'error',
      message: expect.stringMatching(/busy/),
    });
    await first;
    await runtime.handle({id: 4, type: 'teleport'});
    expect(messages.at(-1)).toMatchObject({
      id: 4,
      message: expect.stringMatching(/Unknown search operation/),
    });
    await runtime.handle({id: 0, type: 'check'});
    expect(messages.at(-1)).toMatchObject({
      type: 'error',
      message: expect.stringMatching(/Invalid worker request ID/),
    });
  });

  it('throttles download progress and always reports the last event', async () => {
    const {runtime, messages, store, setNow} = setup();
    store.downloadAssets.mockImplementation(
      async ({onProgress}: {onProgress: (e: unknown) => void}) => {
        setNow(1000);
        onProgress({loaded: 1, total: 10, file: 'a'});
        setNow(1000 + PROGRESS_MS / 2);
        onProgress({loaded: 2, total: 10, file: 'a'});
        onProgress({loaded: 3, total: 10, file: 'a'});
        return {downloadedBytes: 3};
      }
    );
    // Freeze the clock inside the callback so throttling is deterministic.
    runtime.now = () => 1000;
    await runtime.handle({id: 1, type: 'download'});
    const progress = messages.filter((m) => m.type === 'progress');
    expect(progress.map((m) => (m.event as {loaded: number}).loaded)).toEqual([
      1, 3,
    ]);
    expect(messages.at(-1)).toMatchObject({
      type: 'result',
      result: {downloadedBytes: 3},
    });
  });

  it('cancels a running download with stop', async () => {
    const {runtime, messages, store} = setup();
    store.downloadAssets.mockImplementation(
      ({signal}: {signal: AbortSignal}) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason))
        )
    );
    const download = runtime.handle({id: 1, type: 'download'});
    await Promise.resolve();
    await runtime.handle({id: 2, type: 'stop', targetId: 1});
    await download;
    expect(messages).toContainEqual(
      expect.objectContaining({
        id: 1,
        type: 'error',
        message: 'Download canceled.',
      })
    );
    expect(messages).toContainEqual({type: 'result', id: 2, result: {}});
  });

  it('frees both models on dispose and refuses later work', async () => {
    const {runtime, messages, models} = await loaded();
    await runtime.handle({id: 2, type: 'dispose'});
    for (const model of models) expect(model.delete).toHaveBeenCalled();
    expect(runtime.loaded).toBe(false);
    expect(messages.at(-1)).toEqual({type: 'result', id: 2, result: {}});
    await runtime.handle({id: 3, type: 'check'});
    expect(messages.at(-1)).toMatchObject({
      message: expect.stringMatching(/disposed/),
    });
  });

  it('flags memory and GPU device failures as fatal so the client resets', () => {
    const {runtime, messages} = setup();
    runtime.error(5, new Error('RuntimeError: memory access out of bounds'));
    expect(messages.at(-1)).toMatchObject({id: 5, fatal: true});
    runtime.error(6, new Error('WebGPU device was lost'));
    expect(messages.at(-1)).toMatchObject({id: 6, fatal: true});
    runtime.error(7, new Error('Type what to look for.'));
    expect(messages.at(-1)).toMatchObject({id: 7, fatal: false});
  });
});

describe('runModel', () => {
  it('deletes input and output tensors, also when the run throws', async () => {
    const {core, tensors} = fakeCore();
    const model = {
      run: vi.fn(async () => [new core.Tensor(new Float32Array(2), [2])]),
    };
    const [out] = await runModel(core, model, [
      {data: new Float32Array(3), shape: [3]},
    ]);
    expect(out).toHaveLength(2);
    expect(tensors.every((t) => t.deleted)).toBe(true);
    model.run.mockRejectedValueOnce(new Error('boom'));
    await expect(
      runModel(core, model, [{data: new Float32Array(3), shape: [3]}])
    ).rejects.toThrow('boom');
    expect(tensors.every((t) => t.deleted)).toBe(true);
  });
});

describe('compileWithFallback', () => {
  it('moves to WASM when a WebGPU model compiles but fails its warmup', async () => {
    const broken = {
      run: vi.fn(async () => {
        throw new Error('GPU run failed');
      }),
      delete: vi.fn(),
      deleted: false,
    };
    const working = {
      run: vi.fn(async () => [new FakeTensor(new Float32Array(1), [1])]),
      delete: vi.fn(),
      deleted: false,
    };
    const core = {
      Tensor: FakeTensor,
      loadAndCompile: vi
        .fn()
        .mockResolvedValueOnce(broken)
        .mockResolvedValueOnce(working),
    };
    const result = await compileWithFallback(
      core,
      new Uint8Array(1),
      ['webgpu', 'wasm'],
      [{data: new Float32Array(1), shape: [1]}]
    );
    expect(result).toMatchObject({model: working, accelerator: 'wasm'});
    expect(broken.delete).toHaveBeenCalled();
  });

  it('rethrows the last error when no accelerator works', async () => {
    const core = {
      Tensor: FakeTensor,
      loadAndCompile: vi.fn(async () => {
        throw new Error('no luck');
      }),
    };
    await expect(
      compileWithFallback(core, new Uint8Array(1), ['wasm'], [])
    ).rejects.toThrow('no luck');
  });
});

describe('precomputed text embeddings', () => {
  it('cover every background caption and preset with matching prompts', () => {
    for (const label of [...BACKGROUND_LABELS, ...PRESETS]) {
      const entry = (TEXT_EMBEDDINGS as Record<string, {prompts: string[]}>)[
        label
      ];
      expect(entry, label).toBeDefined();
      // export_tflite.py builds the prompts in Python; they must match search.js.
      expect(entry.prompts).toEqual(promptsFor(label));
    }
  });

  it('decode to unit-length vectors keyed like the text cache', () => {
    const map = precomputedEmbeddings();
    expect(map.size).toBe(BACKGROUND_LABELS.length + PRESETS.length);
    for (const label of [...BACKGROUND_LABELS, ...PRESETS]) {
      const embedding = map.get(queryKey(promptsFor(label)))!;
      expect(embedding).toHaveLength(EMBEDDING_SIZE);
      let norm = 0;
      for (const value of embedding) norm += value * value;
      expect(Math.sqrt(norm)).toBeCloseTo(1, 4);
    }
  });
});

describe('validateFrame', () => {
  it('accepts in-bounds integer crops', () => {
    expect(() => validateFrame(frame(), TILES)).not.toThrow();
  });

  it('rejects malformed frames and crop lists', () => {
    expect(() => validateFrame({...frame(), width: 0}, TILES)).toThrow(
      /Invalid camera frame/
    );
    expect(() =>
      validateFrame({...frame(), data: new Uint8ClampedArray(3)}, TILES)
    ).toThrow(/Invalid camera frame/);
    expect(() => validateFrame(frame(), [])).toThrow(/Invalid crop list/);
    expect(() =>
      validateFrame(
        frame(),
        Array.from({length: MAX_TILES + 1}, () => TILES[0])
      )
    ).toThrow(/Invalid crop list/);
    expect(() => validateFrame(frame(), [{x: 0.5, y: 0, side: 10}])).toThrow(
      /outside/
    );
    expect(() => validateFrame(frame(), [{x: 0, y: 150, side: 100}])).toThrow(
      /outside/
    );
  });
});
