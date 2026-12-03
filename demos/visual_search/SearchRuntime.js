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
import * as modelStore from './modelStore.js';
import {
  BACKGROUND_LABELS,
  contrast,
  cropToPlanar,
  decodeEmbedding,
  meanEmbedding,
  promptsFor,
  queryKey,
  similarities,
} from './search.js';
import {TEXT_EMBEDDINGS} from './textEmbeddings.js';

export const PROGRESS_MS = 100;
/** Query embeddings are cheap to keep and save model calls on repeat queries. */
export const TEXT_CACHE_SIZE = 32;
/** The default grid makes at most 32 crops, one vision call. */
export const MAX_TILES = 40;
export const MAX_FRAME_PIXELS = 4096 * 4096;
const CROP_VALUES = 3 * IMAGE_SIZE * IMAGE_SIZE;

export function checkCapabilities() {
  if (typeof WebAssembly !== 'object') {
    throw new Error('This browser does not support WebAssembly.');
  }
  if (!globalThis.caches) {
    throw new Error('Browser cache storage is unavailable here.');
  }
}

/**
 * Transformers.js only builds the tokenizer from cached JSON, so it never
 * needs the network: refuse every request.
 * @param {any} tf Transformers.js module.
 * @param {{cacheOnlyFetch: typeof fetch}} store
 */
export function configureTokenizerRuntime(tf, store) {
  tf.env.allowLocalModels = false;
  tf.env.allowRemoteModels = false;
  tf.env.useBrowserCache = false;
  tf.env.fetch = store.cacheOnlyFetch;
}

/**
 * Checks a frame and its crop rectangles before they reach the model.
 * @param {{data: ArrayLike<number>, width: number, height: number}} image RGBA.
 * @param {{x: number, y: number, side: number}[]} tiles
 */
export function validateFrame(image, tiles) {
  const {width, height, data} = image ?? {};
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > MAX_FRAME_PIXELS ||
    !data ||
    data.length !== width * height * 4
  ) {
    throw new Error('Invalid camera frame.');
  }
  if (!Array.isArray(tiles) || !tiles.length || tiles.length > MAX_TILES) {
    throw new Error('Invalid crop list.');
  }
  for (const tile of tiles) {
    const {x, y, side} = tile ?? {};
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(side) ||
      x < 0 ||
      y < 0 ||
      side < 1 ||
      x + side > width ||
      y + side > height
    ) {
      throw new Error('A crop falls outside the camera frame.');
    }
  }
}

/**
 * Text embeddings shipped with the demo for the background captions and the
 * presets, keyed like the text cache.
 * @param {Record<string, {prompts: string[], embedding: string}>} table
 * @returns {Map<string, Float32Array>}
 */
export function precomputedEmbeddings(table = TEXT_EMBEDDINGS) {
  const map = new Map();
  for (const {prompts, embedding} of Object.values(table)) {
    map.set(queryKey(prompts), decodeEmbedding(embedding, EMBEDDING_SIZE));
  }
  return map;
}

/**
 * Runs one inference: wraps the inputs in tensors, reads every output back
 * to host memory, and deletes all tensors, also when the run throws.
 * @param {any} core The @litertjs/core module.
 * @param {any} model A compiled LiteRT model.
 * @param {{data: Float32Array | Int32Array, shape: number[]}[]} inputs
 * @returns {Promise<Float32Array[]>}
 */
export async function runModel(core, model, inputs) {
  const tensors = [];
  let outputs = [];
  try {
    for (const {data, shape} of inputs) {
      tensors.push(new core.Tensor(data, shape));
    }
    outputs = await model.run(tensors);
    const results = [];
    for (const output of outputs) results.push(await output.data());
    return results;
  } finally {
    for (const tensor of [...tensors, ...outputs]) {
      try {
        if (!tensor.deleted) tensor.delete();
      } catch {
        // Already freed by LiteRT.
      }
    }
  }
}

/**
 * Compiles a model for the first accelerator that both compiles and runs a
 * warmup input, trying WebGPU before WASM. Some graphs compile on WebGPU on
 * one device and not another, so the fallback is per model.
 * @param {any} core The @litertjs/core module.
 * @param {Uint8Array} bytes The .tflite file.
 * @param {('webgpu' | 'wasm')[]} accelerators In order of preference.
 * @param {{data: Float32Array | Int32Array, shape: number[]}[]} warmup
 * @param {() => number} [now] Clock for the warmup time.
 */
export async function compileWithFallback(
  core,
  bytes,
  accelerators,
  warmup,
  now = () => performance.now()
) {
  let lastError;
  for (const accelerator of accelerators) {
    let model = null;
    try {
      model = await core.loadAndCompile(bytes, {accelerator});
      const started = now();
      await runModel(core, model, warmup);
      return {model, accelerator, warmupMs: now() - started};
    } catch (error) {
      lastError = error;
      try {
        if (model && !model.deleted) model.delete();
      } catch {
        // Nothing left to free.
      }
    }
  }
  throw lastError ?? new Error('No LiteRT accelerator is available.');
}

/** Worker-side request handler; one operation runs at a time. */
export class SearchRuntime {
  constructor({
    loadTokenizerRuntime,
    loadLiteRt,
    postMessage,
    probe = checkCapabilities,
    store = modelStore,
    now = () => performance.now(),
    precomputed = precomputedEmbeddings,
  }) {
    this.loadTokenizerRuntime = loadTokenizerRuntime;
    this.loadLiteRt = loadLiteRt;
    this.post = postMessage;
    this.probe = probe;
    this.store = store;
    this.now = now;
    this.precomputedTable = precomputed;
    this.core = null;
    this.tokenizer = null;
    this.textModel = null;
    this.visionModel = null;
    this.pixels = null;
    this.precomputed = new Map();
    this.textCache = new Map();
    this.backgrounds = null;
    this.active = null;
    this.closing = false;
  }

  get loaded() {
    return !!(this.textModel && this.visionModel);
  }

  handle(message) {
    const id = message?.id;
    if (!Number.isSafeInteger(id) || id < 1) {
      this.error(id, new Error('Invalid worker request ID.'));
      return Promise.resolve();
    }
    if (this.closing) {
      this.error(id, new Error('The search worker has been disposed.'));
      return Promise.resolve();
    }
    if (message.type === 'stop') return this.stop(message);
    if (message.type === 'dispose') return this.dispose(id);
    if (this.active) {
      this.error(id, new Error('The search worker is busy.'));
      return Promise.resolve();
    }
    const operation = {id, abort: new AbortController(), promise: null};
    this.active = operation;
    operation.promise = Promise.resolve()
      .then(() => this.perform(message, operation))
      .then(
        (result) => this.post({type: 'result', id, result}),
        (error) => this.error(id, error)
      )
      .finally(() => {
        this.active = null;
      });
    return operation.promise;
  }

  perform(message, operation) {
    switch (message.type) {
      case 'check':
        this.probe();
        return {};
      case 'download':
        return this.download(operation);
      case 'load':
        return this.load();
      case 'search':
        return this.search(message);
      default:
        throw new Error(`Unknown search operation: ${message.type}`);
    }
  }

  async download(operation) {
    this.probe();
    let last = -Infinity;
    let pending = null;
    const result = await this.store.downloadAssets({
      signal: operation.abort.signal,
      onProgress: (event) => {
        pending = event;
        const now = this.now();
        if (now - last < PROGRESS_MS && event.loaded < event.total) return;
        last = now;
        pending = null;
        this.post({type: 'progress', id: operation.id, event});
      },
    });
    if (pending) {
      this.post({type: 'progress', id: operation.id, event: pending});
    }
    return result;
  }

  async load() {
    if (this.loaded) throw new Error('The search model is already loaded.');
    this.probe();
    const cached = await this.store.inspectCache();
    if (!cached.complete) {
      throw new Error('The search model is not cached. Choose Download.');
    }
    const started = this.now();
    const precomputed = this.precomputedTable();
    const backgrounds = BACKGROUND_LABELS.map((label) => {
      const embedding = precomputed.get(queryKey(promptsFor(label)));
      if (!embedding) throw new Error(`No precomputed text for "${label}".`);
      return embedding;
    });
    const tf = await this.loadTokenizerRuntime();
    configureTokenizerRuntime(tf, this.store);
    const tokenizer = new tf.CLIPTokenizer(
      await this.store.readCachedJSON('tokenizer.json'),
      await this.store.readCachedJSON('tokenizer_config.json')
    );
    const {core, webgpu} = await this.loadLiteRt();
    const accelerators = webgpu ? ['webgpu', 'wasm'] : ['wasm'];
    const pixels = new Float32Array(VISION_BATCH * CROP_VALUES);
    const vision = await compileWithFallback(
      core,
      await this.store.readCachedModel(VISION_MODEL),
      accelerators,
      [{data: pixels, shape: [VISION_BATCH, 3, IMAGE_SIZE, IMAGE_SIZE]}],
      this.now
    );
    let text;
    try {
      text = await compileWithFallback(
        core,
        await this.store.readCachedModel(TEXT_MODEL),
        accelerators,
        this.textInputs(tokenizer, promptsFor('object')),
        this.now
      );
    } catch (error) {
      vision.model.delete();
      throw error;
    }
    this.core = core;
    this.tokenizer = tokenizer;
    this.visionModel = vision.model;
    this.textModel = text.model;
    this.pixels = pixels;
    this.precomputed = precomputed;
    this.backgrounds = backgrounds;
    this.textCache.clear();
    const warmupMs = vision.warmupMs + text.warmupMs;
    return {
      loadMs: this.now() - started - warmupMs,
      warmupMs,
      visionAccelerator: vision.accelerator,
      textAccelerator: text.accelerator,
    };
  }

  /**
   * Scores every crop of one camera frame against one query.
   * @param {{image: {data: Uint8ClampedArray, width: number, height: number},
   *   tiles: {x: number, y: number, side: number}[], query: string}} message
   * @returns {Promise<{scores: number[], probabilities: number[],
   *   textMs: number, visionMs: number}>} Per crop, the query similarity and
   *   the probability that the query beats the background captions.
   */
  async search({image, tiles, query}) {
    if (!this.loaded) throw new Error('Load the search model first.');
    if (typeof query !== 'string' || !query.trim()) {
      throw new Error('Type what to look for.');
    }
    validateFrame(image, tiles);
    const textStarted = this.now();
    const text = await this.embedQuery(query);
    const textMs = this.now() - textStarted;
    const visionStarted = this.now();
    const images = await this.embedTiles(image, tiles);
    const visionMs = this.now() - visionStarted;
    const scores = similarities(text, images);
    const backgrounds = this.backgrounds.map((background) =>
      similarities(background, images)
    );
    return {
      scores,
      probabilities: contrast(scores, backgrounds),
      textMs,
      visionMs,
    };
  }

  /** One embedding per query: the mean over the prompt templates. */
  async embedQuery(query) {
    const prompts = promptsFor(query);
    const key = queryKey(prompts);
    const shipped = this.precomputed.get(key);
    if (shipped) return shipped;
    const hit = this.textCache.get(key);
    if (hit) {
      // Refresh recency so the cache evicts the least recently used query.
      this.textCache.delete(key);
      this.textCache.set(key, hit);
      return hit;
    }
    const [embeds] = await runModel(
      this.core,
      this.textModel,
      this.textInputs(this.tokenizer, prompts)
    );
    const embedding = meanEmbedding(
      prompts.map((_, i) =>
        embeds.subarray(i * EMBEDDING_SIZE, (i + 1) * EMBEDDING_SIZE)
      )
    );
    this.textCache.set(key, embedding);
    if (this.textCache.size > TEXT_CACHE_SIZE) {
      this.textCache.delete(this.textCache.keys().next().value);
    }
    return embedding;
  }

  /**
   * Token ids padded with end-of-text to CLIP's context, and a one-hot mask
   * at each caption's first end-of-text token, where CLIP pools.
   * @param {any} tokenizer Transformers.js CLIPTokenizer.
   * @param {string[]} prompts One caption per template.
   */
  textInputs(tokenizer, prompts) {
    if (prompts.length !== TEXT_BATCH) {
      throw new Error(`The text model takes ${TEXT_BATCH} captions.`);
    }
    const encoded = tokenizer(prompts, {
      padding: 'max_length',
      max_length: CONTEXT_LENGTH,
      truncation: true,
    });
    try {
      const {data, dims} = encoded.input_ids;
      if (dims[0] !== TEXT_BATCH || dims[1] !== CONTEXT_LENGTH) {
        throw new Error('Unexpected tokenizer output shape.');
      }
      const ids = new Int32Array(TEXT_BATCH * CONTEXT_LENGTH);
      const mask = new Float32Array(TEXT_BATCH * CONTEXT_LENGTH);
      for (let row = 0; row < TEXT_BATCH; row++) {
        let end = -1;
        for (let col = 0; col < CONTEXT_LENGTH; col++) {
          const i = row * CONTEXT_LENGTH + col;
          ids[i] = Number(data[i]);
          if (end < 0 && ids[i] === END_OF_TEXT) end = col;
        }
        if (end < 0) throw new Error('A caption has no end-of-text token.');
        mask[row * CONTEXT_LENGTH + end] = 1;
      }
      return [
        {data: ids, shape: [TEXT_BATCH, CONTEXT_LENGTH]},
        {data: mask, shape: [TEXT_BATCH, CONTEXT_LENGTH]},
      ];
    } finally {
      for (const value of Object.values(encoded)) value?.dispose?.();
    }
  }

  /** All crops, VISION_BATCH per call; unused slots of the last call are zero. */
  async embedTiles(image, tiles) {
    const embeddings = [];
    for (let start = 0; start < tiles.length; start += VISION_BATCH) {
      const chunk = tiles.slice(start, start + VISION_BATCH);
      chunk.forEach((tile, i) =>
        cropToPlanar(image, tile, IMAGE_SIZE, this.pixels, i * CROP_VALUES)
      );
      this.pixels.fill(0, chunk.length * CROP_VALUES);
      const [embeds] = await runModel(this.core, this.visionModel, [
        {
          data: this.pixels,
          shape: [VISION_BATCH, 3, IMAGE_SIZE, IMAGE_SIZE],
        },
      ]);
      for (let i = 0; i < chunk.length; i++) {
        embeddings.push(
          Float32Array.from(
            embeds.subarray(i * EMBEDDING_SIZE, (i + 1) * EMBEDDING_SIZE)
          )
        );
      }
    }
    return embeddings;
  }

  async stop({id, targetId}) {
    const operation = this.active;
    if (operation && operation.id === targetId) {
      operation.abort.abort(new Error('Download canceled.'));
      await operation.promise;
    }
    this.post({type: 'result', id, result: {}});
  }

  async dispose(id) {
    this.closing = true;
    if (this.active) {
      this.active.abort.abort(new Error('The search worker was disposed.'));
      await this.active.promise;
    }
    try {
      this.textModel?.delete?.();
      this.visionModel?.delete?.();
      this.textModel = null;
      this.visionModel = null;
      this.tokenizer = null;
      this.core = null;
      this.pixels = null;
      this.backgrounds = null;
      this.precomputed.clear();
      this.textCache.clear();
      this.post({type: 'result', id, result: {}});
    } catch (error) {
      this.error(id, error);
    }
  }

  error(id, error) {
    this.post({
      type: 'error',
      id,
      message: error?.message ?? String(error),
      fatal: /out of memory|memory access|runtimeerror|device.*lost/i.test(
        `${error?.name}: ${error?.message}`
      ),
    });
  }
}
