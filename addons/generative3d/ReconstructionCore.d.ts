import { MultiViewStripSet, ReconstructMeshOptions, ReconstructedMeshBuffers, RgbaBuffer, SlicedMultiViewSheet } from "./MultiViewTypes.js";
//#region src/addons/generative3d/ReconstructionCore.d.ts
/** Computes an exact 2D signed Euclidean distance field (negative inside, positive outside). */
export declare function computeSignedMaskDistanceField(mask: Uint8Array, size: number, orthoHalfSpan: number): Float32Array;
/** Reconstructs pure TypedArray mesh buffers and baked UV atlas from a sliced sheet. */
export declare function reconstructBuffersFromSliced(sliced: SlicedMultiViewSheet, sourceDims: {
  width: number;
  height: number;
}, slicingMs: number, options?: ReconstructMeshOptions): ReconstructedMeshBuffers;
/** Pure CPU reconstruction from a single 4x3 multi-view RGBA sheet. */
export declare function reconstructMeshBuffersFromSheet(sheet: RgbaBuffer, options?: ReconstructMeshOptions): ReconstructedMeshBuffers;
/** Pure CPU reconstruction from three 4x1 multi-view RGBA strips (two-pass). */
export declare function reconstructMeshBuffersFromStrips(strips: MultiViewStripSet, options?: ReconstructMeshOptions): ReconstructedMeshBuffers;
//#endregion