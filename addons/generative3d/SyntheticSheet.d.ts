import { RgbaBuffer } from "./MultiViewTypes.js";
//#region src/addons/generative3d/SyntheticSheet.d.ts
export type SyntheticShapePreset = 'sphere' | 'torus' | 'ceramic-vase';
export interface SyntheticSheetOptions {
  /** Preset 3D shape to raymarch into the 4x3 sheet. Defaults to `'ceramic-vase'`. */
  shape?: SyntheticShapePreset;
  /** Width and height of each square tile in pixels. Defaults to `192`. */
  tileSize?: number;
  /** Optional simulated AI tile jitter (px offset & scale drift) for testing. */
  rowJitterPx?: [number, number];
}
/**
 * Generates an exact synthetic 4-angle x 3-map (4:3) RGBA turnaround sheet
 * matching Nano Banana 3's output contract. Useful for deterministic unit
 * tests and zero-key offline demo previews.
 */
export declare function createSyntheticMultiViewSheet(options?: SyntheticSheetOptions): RgbaBuffer;
//#endregion