/** LiteRT.js runs the CLIP models: WebGPU when the device allows, else WASM. */
export const LITERT_VERSION = '2.5.3';
export const LITERT_CORE_URL = `https://cdn.jsdelivr.net/npm/@litertjs/core@${LITERT_VERSION}/+esm`;
export const LITERT_WASM_URL = `https://cdn.jsdelivr.net/npm/@litertjs/core@${LITERT_VERSION}/wasm/`;

/**
 * CLIP ViT-B/32 exported with export_tflite.py: float16 weights, static
 * shapes. Hosted in xrblocks/proprietary-assets and served by githack at a
 * pinned commit, so the files never change under a cached copy.
 */
export const ASSETS_REPO = 'princemittalr/proprietary-assets';
export const ASSETS_COMMIT = 'e19a55a873314e55c07741522a92b96fecb06c31';
export const MODEL_BASE = `https://rawcdn.githack.com/${ASSETS_REPO}/${ASSETS_COMMIT}/tflite_models/clip_vit_b32/`;
export const VISION_MODEL = 'clip_vit_b32_vision_fp16.tflite';
export const TEXT_MODEL = 'clip_vit_b32_text_fp16.tflite';

/**
 * Each model is stored as parts under 50 MB, GitHub's recommended file size,
 * as [file, bytes, sha256]. The worker joins them after reading the cache.
 * The block is rewritten by export_tflite.py --split-to.
 */
export const MODEL_PARTS = Object.freeze({
  // BEGIN GENERATED MODEL PARTS
  'clip_vit_b32_vision_fp16.tflite': [
    [
      'clip_vit_b32_vision_fp16.tflite.part0',
      48000000,
      '33124d4320df575e7aef3187e9a795da6ed70519e66bdfc1d91aac0b04202c98',
    ],
    [
      'clip_vit_b32_vision_fp16.tflite.part1',
      48000000,
      '825cf36e41672ce499357e07a0900004b6e0e6d039823f5b40d67dd5736d98ff',
    ],
    [
      'clip_vit_b32_vision_fp16.tflite.part2',
      48000000,
      'acc46d561fb2989c23e3c9b3f630a1022784d756f8ea167f2fa17e89a7e9a702',
    ],
    [
      'clip_vit_b32_vision_fp16.tflite.part3',
      32308176,
      '3afef03667d53495bd3b890076c6f25003bd92fa1a18f9d4d7f48c9e9222080f',
    ],
  ],
  'clip_vit_b32_text_fp16.tflite': [
    [
      'clip_vit_b32_text_fp16.tflite.part0',
      48000000,
      'cca839a9bffd8563909bc4dc7937d6cd3aa67664e29d719b5d0b28c937461e89',
    ],
    [
      'clip_vit_b32_text_fp16.tflite.part1',
      48000000,
      '03fc1c426e09da8053f1e55ed5e23a4401fd98073e9c87326c4dbe92a7d33bba',
    ],
    [
      'clip_vit_b32_text_fp16.tflite.part2',
      31189408,
      'ffab334bf64d14a968c0c13594fd46332ebc1c30f3cdba0475c400918aca66b4',
    ],
  ],
  // END GENERATED MODEL PARTS
});
/** Crops per vision call; frames with more crops take several calls. */
export const VISION_BATCH = 32;
/** Captions per text call: one per prompt template. */
export const TEXT_BATCH = 5;
export const IMAGE_SIZE = 224;
export const CONTEXT_LENGTH = 77;
export const EMBEDDING_SIZE = 512;
export const END_OF_TEXT = 49407;

/** Only the CLIP tokenizer comes from Transformers.js; it runs no model. */
export const TOKENIZER_ID = 'Xenova/clip-vit-base-patch32';
export const TOKENIZER_REVISION = 'd15189d7028b43f1d3e65039190477f6af591c2a';
export const TOKENIZER_BASE = `https://huggingface.co/${TOKENIZER_ID}/resolve/${TOKENIZER_REVISION}/`;
export const TRANSFORMERS_VERSION = '4.3.0';
export const RUNTIME_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_VERSION}/dist/transformers.min.js`;
export const CACHE_NAME = 'xrblocks-visual-search-litert-1';

/**
 * Every file the worker needs, with exact byte counts and SHA-256 digests.
 * The explicit Download action is the only code path that fetches these.
 */
export const ASSETS = Object.freeze(
  [
    [
      TOKENIZER_BASE,
      'tokenizer.json',
      2224119,
      'f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd',
    ],
    [
      TOKENIZER_BASE,
      'tokenizer_config.json',
      775,
      '60ba2912bc6344c94bc16bbdec27fa1209409167b6f2fdf3cfe9e65462ea3967',
    ],
    ...Object.values(MODEL_PARTS)
      .flat()
      .map(([file, bytes, sha256]) => [MODEL_BASE, file, bytes, sha256]),
  ].map(([base, file, bytes, sha256]) =>
    Object.freeze({file, url: base + file, bytes, sha256})
  )
);

export const TOTAL_BYTES = ASSETS.reduce((total, {bytes}) => total + bytes, 0);
export const DOWNLOAD_LABEL = `Download search model (~${Math.round(TOTAL_BYTES / 1e6)} MB)`;
export const CACHED_LABEL = 'Load cached search model';
export const LOADED_LABEL = 'Search model ready';
