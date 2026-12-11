import {GEMINI_DEFAULT_IMAGE_MODEL, type AI} from 'xrblocks';

import {
  MULTI_VIEW_EDIT_SYSTEM_INSTRUCTION,
  MULTI_VIEW_PERCEPTION_SYSTEM_INSTRUCTION,
  MULTI_VIEW_SHEET_SYSTEM_INSTRUCTION,
  buildDepthFromAlbedoStripPrompt,
  buildMultiViewAlbedoEditPrompt,
  buildMultiViewAlbedoStripPrompt,
  buildMultiViewSheetEditPrompt,
  buildMultiViewSheetPrompt,
  buildNormalFromAlbedoStripPrompt,
  normalizeObjectPrompt,
} from './MultiViewPrompt.js';
import {
  reconstructMultiViewMeshAsync,
  reconstructMultiViewStripsAsync,
} from './MultiViewReconstructor.js';
import type {
  Generated3DObjectResult,
  GenerationProgress,
  MultiViewGenerationMode,
  MultiViewStripSet,
  NanoBanana3DOptions,
  ReconstructMeshOptions,
  ReconstructedMeshResult,
  RgbaBuffer,
} from './MultiViewTypes.js';

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('3D generation was cancelled.', 'AbortError');
  }
}

/** Decodes an image data URL into a raw RGBA pixel buffer using a browser 2D canvas. */
export async function decodeImageDataUrl(
  dataUrl: string,
  signal?: AbortSignal
): Promise<RgbaBuffer> {
  checkAborted(signal);
  if (!dataUrl.startsWith('data:image/')) {
    throw new Error('Expected a data:image/ URL from image generation.');
  }
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    throw new Error('Image decoding requires a browser DOM environment.');
  }
  return new Promise<RgbaBuffer>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const onAbort = () => {
      img.onload = null;
      img.onerror = null;
      reject(new DOMException('3D generation was cancelled.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, {once: true});

    img.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        if (!ctx) {
          reject(new Error('2D canvas context unavailable for image decode.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        resolve({data: imageData.data, width, height});
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Failed to decode generated multi-view image.'));
    };
    img.src = dataUrl;
  });
}

/** Encodes a raw RGBA buffer to a PNG data URL in browser environments. */
export function rgbaBufferToDataUrl(buffer: RgbaBuffer): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = buffer.width;
  canvas.height = buffer.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imageData = ctx.createImageData(buffer.width, buffer.height);
  imageData.data.set(buffer.data);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Composites three 4x1 strips into a compact 4x3 preview PNG for UI inspection. */
function compositeStripsPreviewDataUrl(
  strips: MultiViewStripSet,
  previewWidth = 1024
): string | null {
  if (typeof document === 'undefined') return null;
  const rowH = Math.round(previewWidth / 4);
  const canvas = document.createElement('canvas');
  canvas.width = previewWidth;
  canvas.height = rowH * 3;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const drawRow = (buf: RgbaBuffer, row: number, bg: string) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, row * rowH, previewWidth, rowH);
    const tmp = document.createElement('canvas');
    tmp.width = buf.width;
    tmp.height = buf.height;
    const tCtx = tmp.getContext('2d');
    if (!tCtx) return;
    const id = tCtx.createImageData(buf.width, buf.height);
    id.data.set(buf.data);
    tCtx.putImageData(id, 0, 0);
    ctx.drawImage(tmp, 0, row * rowH, previewWidth, rowH);
  };

  drawRow(strips.albedo, 0, '#6b7280');
  drawRow(strips.depth, 1, '#000000');
  drawRow(strips.normal, 2, '#000000');
  return canvas.toDataURL('image/png');
}

function yieldForUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function assertDataImageUrl(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) {
    throw new Error(
      `Nano Banana 3 did not return a ${label} image. Check API access and try again.`
    );
  }
  return value;
}

export interface NanoBanana3DGeneratorDeps {
  /** Optional custom image decoder for tests or headless harnesses. */
  decodeImage?: (dataUrl: string, signal?: AbortSignal) => Promise<RgbaBuffer>;
}

/**
 * Generates and iteratively edits watertight, UV-baked 3D meshes using Gemini
 * Nano Banana 3 (`gemini-nano-banana-3`):
 *
 * - **`two-pass` (default)**: Generates a 4:1 2K transparent PNG albedo strip
 *   (`4096x1024`, i.e., `1024x1024` per angle), then generates pixel-locked
 *   4:1 2K depth and normal strips in parallel. Provides 3x higher per-angle
 *   resolution, native RGBA cutouts, and pose-locked iterative editing.
 * - **`single-pass`**: Generates all 4 angles x 3 maps in a single 4:3 2K PNG.
 */
export class NanoBanana3DGenerator {
  private readonly decodeImage: (
    dataUrl: string,
    signal?: AbortSignal
  ) => Promise<RgbaBuffer>;

  constructor(deps: NanoBanana3DGeneratorDeps = {}) {
    this.decodeImage = deps.decodeImage ?? decodeImageDataUrl;
  }

  /** Generates a brand-new 3D mesh from a text description. */
  async generate(
    ai: AI,
    prompt: string,
    options: NanoBanana3DOptions = {}
  ): Promise<Generated3DObjectResult> {
    const cleanPrompt = normalizeObjectPrompt(prompt);
    const mode: MultiViewGenerationMode = options.mode ?? 'two-pass';
    checkAborted(options.signal);
    if (!ai.isAvailable()) {
      throw new Error(
        'Gemini AI is not ready. Provide a Gemini API key to generate 3D objects.'
      );
    }

    if (mode === 'single-pass') {
      return this.runSinglePass(
        ai,
        cleanPrompt,
        buildMultiViewSheetPrompt(cleanPrompt),
        MULTI_VIEW_SHEET_SYSTEM_INSTRUCTION,
        [cleanPrompt],
        options,
        'generating'
      );
    }
    return this.runTwoPass(
      ai,
      cleanPrompt,
      buildMultiViewAlbedoStripPrompt(cleanPrompt),
      MULTI_VIEW_SHEET_SYSTEM_INSTRUCTION,
      [cleanPrompt],
      options,
      'generating'
    );
  }

  /**
   * Iteratively edits an existing generated 3D object while preserving its
   * 4-angle orthographic pose, scale, and unchanged details.
   *
   * Note: forcing `mode: 'single-pass'` on a `'two-pass'` result edits from its
   * `1024x768` composite preview rather than the full-resolution `4:1` strips.
   */
  async edit(
    ai: AI,
    previous: Pick<
      Generated3DObjectResult,
      'mode' | 'sheetDataUrl' | 'albedoDataUrl' | 'history'
    >,
    editInstruction: string,
    options: NanoBanana3DOptions = {}
  ): Promise<Generated3DObjectResult> {
    const cleanEdit = normalizeObjectPrompt(editInstruction);
    checkAborted(options.signal);
    if (!ai.isAvailable()) {
      throw new Error(
        'Gemini AI is not ready. Provide a Gemini API key to edit 3D objects.'
      );
    }

    const mode: MultiViewGenerationMode =
      options.mode ??
      (previous.albedoDataUrl ? 'two-pass' : (previous.mode ?? 'single-pass'));
    const history = [...(previous.history ?? []), cleanEdit];

    if (mode === 'two-pass' && previous.albedoDataUrl) {
      return this.runTwoPass(
        ai,
        cleanEdit,
        [previous.albedoDataUrl, buildMultiViewAlbedoEditPrompt(cleanEdit)],
        MULTI_VIEW_EDIT_SYSTEM_INSTRUCTION,
        history,
        options,
        'editing'
      );
    }

    return this.runSinglePass(
      ai,
      cleanEdit,
      [previous.sheetDataUrl, buildMultiViewSheetEditPrompt(cleanEdit)],
      MULTI_VIEW_EDIT_SYSTEM_INSTRUCTION,
      history,
      options,
      'editing'
    );
  }

  /** Reconstructs a 3D mesh from a decoded 4x3 multi-view RGBA buffer. */
  async reconstructFromRgba(
    sheet: RgbaBuffer,
    options: ReconstructMeshOptions & {
      signal?: AbortSignal;
      onProgress?: (progress: GenerationProgress) => void;
    } = {}
  ): Promise<ReconstructedMeshResult> {
    return this.runReconstruct(
      () => reconstructMultiViewMeshAsync(sheet, options),
      options
    );
  }

  /** Reconstructs a 3D mesh from three decoded 4x1 multi-view strips. */
  async reconstructFromStrips(
    strips: MultiViewStripSet,
    options: ReconstructMeshOptions & {
      signal?: AbortSignal;
      onProgress?: (progress: GenerationProgress) => void;
    } = {}
  ): Promise<ReconstructedMeshResult> {
    return this.runReconstruct(
      () => reconstructMultiViewStripsAsync(strips, options),
      options
    );
  }

  private async runReconstruct(
    task: () => Promise<ReconstructedMeshResult>,
    options: {
      signal?: AbortSignal;
      onProgress?: (progress: GenerationProgress) => void;
    }
  ): Promise<ReconstructedMeshResult> {
    const {signal, onProgress} = options;
    const emit = (progress: GenerationProgress) => {
      if (!signal?.aborted) onProgress?.(progress);
    };
    checkAborted(signal);
    emit({
      stage: 'reconstructing',
      progress: 0.84,
      message: 'Fusing 4-angle depth + normals & baking UV atlas...',
    });
    await yieldForUi();
    checkAborted(signal);

    const result = await task();
    checkAborted(signal);
    emit({
      stage: 'complete',
      progress: 1.0,
      message: `Ready (${(result.stats.triangles / 1000).toFixed(1)}k tris)`,
    });
    return result;
  }

  private async runTwoPass(
    ai: AI,
    labelPrompt: string,
    step1Input: string | string[],
    step1System: string,
    history: string[],
    options: NanoBanana3DOptions,
    firstStage: 'generating' | 'editing'
  ): Promise<Generated3DObjectResult> {
    const {signal, onProgress} = options;
    const emit = (progress: GenerationProgress) => {
      if (!signal?.aborted) onProgress?.(progress);
    };

    const model = options.model ?? GEMINI_DEFAULT_IMAGE_MODEL;
    const imageSize = options.imageSize ?? '2K';
    const mimeType = options.mimeType ?? 'image/png';
    const thinkingLevel = options.thinkingLevel ?? 'medium';

    const tGenStart = performance.now();
    emit({
      stage: firstStage,
      progress: 0.1,
      message:
        firstStage === 'editing'
          ? 'Step 1/2: Editing 4-angle texture with Nano Banana 3...'
          : 'Step 1/2: Generating 4-angle transparent texture (2K)...',
    });

    const albedoDataUrl = assertDataImageUrl(
      await ai.generate(step1Input, 'image', step1System, model, {
        imageSize,
        aspectRatio: '4:1',
        mimeType,
        background: 'transparent',
        thinkingLevel,
        signal,
      }),
      '4-angle albedo'
    );
    checkAborted(signal);

    emit({
      stage: 'generating-maps',
      progress: 0.42,
      message: 'Step 2/2: Generating pixel-locked depth & normal maps...',
    });

    const [depthRaw, normalRaw] = await Promise.all([
      ai.generate(
        [albedoDataUrl, buildDepthFromAlbedoStripPrompt()],
        'image',
        MULTI_VIEW_PERCEPTION_SYSTEM_INSTRUCTION,
        model,
        {
          imageSize,
          aspectRatio: '4:1',
          mimeType,
          thinkingLevel,
          signal,
        }
      ),
      ai.generate(
        [albedoDataUrl, buildNormalFromAlbedoStripPrompt()],
        'image',
        MULTI_VIEW_PERCEPTION_SYSTEM_INSTRUCTION,
        model,
        {
          imageSize,
          aspectRatio: '4:1',
          mimeType,
          thinkingLevel,
          signal,
        }
      ),
    ]);
    checkAborted(signal);
    const generationMs = performance.now() - tGenStart;

    const depthDataUrl = assertDataImageUrl(depthRaw, 'depth map');
    const normalDataUrl = assertDataImageUrl(normalRaw, 'normal map');

    emit({
      stage: 'decoding',
      progress: 0.76,
      message: 'Decoding 4-angle albedo, depth & normal strips...',
    });

    const [albedo, depth, normal] = await Promise.all([
      this.decodeImage(albedoDataUrl, signal),
      this.decodeImage(depthDataUrl, signal),
      this.decodeImage(normalDataUrl, signal),
    ]);
    checkAborted(signal);

    const strips: MultiViewStripSet = {albedo, depth, normal};
    const meshResult = await this.reconstructFromStrips(strips, options);
    const sheetDataUrl = compositeStripsPreviewDataUrl(strips) ?? albedoDataUrl;

    return {
      ...meshResult,
      prompt: labelPrompt,
      mode: 'two-pass',
      sheetDataUrl,
      albedoDataUrl,
      depthDataUrl,
      normalDataUrl,
      history,
      generationMs,
    };
  }

  private async runSinglePass(
    ai: AI,
    labelPrompt: string,
    input: string | string[],
    systemInstruction: string,
    history: string[],
    options: NanoBanana3DOptions,
    firstStage: 'generating' | 'editing'
  ): Promise<Generated3DObjectResult> {
    const {signal, onProgress} = options;
    const emit = (progress: GenerationProgress) => {
      if (!signal?.aborted) onProgress?.(progress);
    };

    const model = options.model ?? GEMINI_DEFAULT_IMAGE_MODEL;
    const imageSize = options.imageSize ?? '2K';
    const mimeType = options.mimeType ?? 'image/png';
    const thinkingLevel = options.thinkingLevel ?? 'medium';

    const tGenStart = performance.now();
    emit({
      stage: firstStage,
      progress: 0.12,
      message:
        firstStage === 'editing'
          ? 'Editing 4-angle 2K sheet with Nano Banana 3...'
          : `Generating 4-angle ${imageSize} maps with Nano Banana 3...`,
    });

    const sheetDataUrl = assertDataImageUrl(
      await ai.generate(input, 'image', systemInstruction, model, {
        imageSize,
        aspectRatio: '4:3',
        mimeType,
        thinkingLevel,
        signal,
      }),
      '4-angle sheet'
    );
    checkAborted(signal);
    const generationMs = performance.now() - tGenStart;

    emit({
      stage: 'decoding',
      progress: 0.68,
      message: 'Decoding 2K multi-view image...',
    });
    const rgba = await this.decodeImage(sheetDataUrl, signal);
    checkAborted(signal);

    const meshResult = await this.reconstructFromRgba(rgba, options);
    return {
      ...meshResult,
      prompt: labelPrompt,
      mode: 'single-pass',
      sheetDataUrl,
      history,
      generationMs,
    };
  }
}
