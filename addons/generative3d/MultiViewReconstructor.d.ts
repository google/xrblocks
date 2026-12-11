import { MultiViewStripSet, ReconstructMeshOptions, ReconstructedMeshBuffers, ReconstructedMeshResult, RgbaBuffer } from "./MultiViewTypes.js";
import { computeSignedMaskDistanceField } from "./ReconstructionCore.js";
//#region src/addons/generative3d/MultiViewReconstructor.d.ts
/** Wraps pure CPU / Worker mesh buffers into a Three.js Mesh + baked PBR material. */
export declare function buffersToMeshResult(buffers: ReconstructedMeshBuffers, options?: ReconstructMeshOptions): ReconstructedMeshResult;
/** Synchronous reconstruction from a single 4x3 multi-view RGBA sheet. */
export declare function reconstructMultiViewMesh(sheet: RgbaBuffer, options?: ReconstructMeshOptions): ReconstructedMeshResult;
/** Synchronous reconstruction from three 4x1 multi-view RGBA strips (two-pass). */
export declare function reconstructMultiViewStrips(strips: MultiViewStripSet, options?: ReconstructMeshOptions): ReconstructedMeshResult;
/** Terminates the shared reconstruction Web Worker if running. */
export declare function disposeReconstructionWorker(): void;
/**
 * Off-main-thread Web Worker reconstruction from a single 4x3 multi-view sheet
 * (automatically falls back to the main thread when `Worker` is unavailable).
 */
export declare function reconstructMultiViewMeshAsync(sheet: RgbaBuffer, options?: ReconstructMeshOptions & {
  signal?: AbortSignal;
}): Promise<ReconstructedMeshResult>;
/**
 * Off-main-thread Web Worker reconstruction from three 4x1 multi-view strips
 * (automatically falls back to the main thread when `Worker` is unavailable).
 */
export declare function reconstructMultiViewStripsAsync(strips: MultiViewStripSet, options?: ReconstructMeshOptions & {
  signal?: AbortSignal;
}): Promise<ReconstructedMeshResult>;
//#endregion
export { computeSignedMaskDistanceField };