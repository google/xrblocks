import { Generated3DObjectResult, GenerationProgress, MultiViewStripSet, NanoBanana3DOptions, ReconstructMeshOptions, ReconstructedMeshResult, RgbaBuffer } from "./MultiViewTypes.js";
import { AI } from "xrblocks";
//#region src/addons/generative3d/NanoBanana3DGenerator.d.ts
/** Decodes an image data URL into a raw RGBA pixel buffer using a browser 2D canvas. */
export declare function decodeImageDataUrl(dataUrl: string, signal?: AbortSignal): Promise<RgbaBuffer>;
/** Encodes a raw RGBA buffer to a PNG data URL in browser environments. */
export declare function rgbaBufferToDataUrl(buffer: RgbaBuffer): string | null;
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
export declare class NanoBanana3DGenerator {
  private readonly decodeImage;
  constructor(deps?: NanoBanana3DGeneratorDeps);
  /** Generates a brand-new 3D mesh from a text description. */
  generate(ai: AI, prompt: string, options?: NanoBanana3DOptions): Promise<Generated3DObjectResult>;
  /**
   * Iteratively edits an existing generated 3D object while preserving its
   * 4-angle orthographic pose, scale, and unchanged details.
   *
   * Note: forcing `mode: 'single-pass'` on a `'two-pass'` result edits from its
   * `1024x768` composite preview rather than the full-resolution `4:1` strips.
   */
  edit(ai: AI, previous: Pick<Generated3DObjectResult, 'mode' | 'sheetDataUrl' | 'albedoDataUrl' | 'history'>, editInstruction: string, options?: NanoBanana3DOptions): Promise<Generated3DObjectResult>;
  /** Reconstructs a 3D mesh from a decoded 4x3 multi-view RGBA buffer. */
  reconstructFromRgba(sheet: RgbaBuffer, options?: ReconstructMeshOptions & {
    signal?: AbortSignal;
    onProgress?: (progress: GenerationProgress) => void;
  }): Promise<ReconstructedMeshResult>;
  /** Reconstructs a 3D mesh from three decoded 4x1 multi-view strips. */
  reconstructFromStrips(strips: MultiViewStripSet, options?: ReconstructMeshOptions & {
    signal?: AbortSignal;
    onProgress?: (progress: GenerationProgress) => void;
  }): Promise<ReconstructedMeshResult>;
  private runReconstruct;
  private runTwoPass;
  private runSinglePass;
}
//#endregion