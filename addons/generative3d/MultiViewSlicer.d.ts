import { MultiViewStripSet, PixelBounds, RgbaBuffer, SliceMultiViewOptions, SlicedMultiViewSheet } from "./MultiViewTypes.js";
//#region src/addons/generative3d/MultiViewSlicer.d.ts
/** Computes tight pixel bounding box of non-zero mask pixels, or null if empty. */
export declare function computeMaskBounds(mask: Uint8Array, width: number, height: number): PixelBounds | null;
/**
 * Dilates foreground RGB values outward by `radius` pixels into background
 * pixels so bilinear texture sampling near silhouettes never bleeds background
 * color onto the 3D mesh.
 */
export declare function dilateMaskedRgba(rgba: RgbaBuffer, mask: Uint8Array, radius: number): RgbaBuffer;
/**
 * Mask-aware bilinear sampler for `surfaceCoord` so foreground depth near
 * silhouette rims never interpolates with background sentinel values.
 */
export declare function sampleMaskedFloatBilinear(grid: Float32Array, mask: Uint8Array, size: number, fx: number, fy: number): number;
/**
 * Slices a single 4-column x 3-row multi-view sheet (Row 0 = albedo,
 * Row 1 = depth, Row 2 = normal; Columns = Front, Right, Back, Left).
 */
export declare function sliceMultiViewSheet(sheet: RgbaBuffer, options?: SliceMultiViewOptions): SlicedMultiViewSheet;
/**
 * Slices three separate 4-column x 1-row turnaround strips (`albedo`, `depth`,
 * `normal`) produced by the two-pass Nano Banana 3 pipeline. Native alpha
 * transparency on `albedo` is used directly as the primary silhouette mask.
 */
export declare function sliceMultiViewStrips(strips: MultiViewStripSet, options?: SliceMultiViewOptions): SlicedMultiViewSheet;
//#endregion