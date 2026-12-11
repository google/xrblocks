import { AlignedOrthographicView, SlicedMultiViewSheet } from "./MultiViewTypes.js";
//#region src/addons/generative3d/NormalDepthFusion.d.ts
/**
 * Calibrates each view's relative depth map against the orthogonal silhouettes'
 * per-row metric envelopes using **per-row near-surface anchoring**:
 *
 *   `surfaceCoord(x, y) = tNear(y) - scale * (dNearSmooth(y) - rawDepth(x, y))`
 *
 * Anchoring each horizontal slice `y` to its orthogonal silhouette's frontmost
 * extent `tNear(y)` preserves protruding extremities (wings, snouts, handles,
 * claws), while estimating `scale` from metric camera-space normal gradients
 * and curved-rim silhouettes prevents flat faces with shallow surface relief
 * (such as boxes or chests) from being over-carved.
 */
export declare function calibrateDepthViews(sliced: SlicedMultiViewSheet): void;
/**
 * Nehab-style normal-guided depth refinement using alternating-sweep
 * Gauss-Seidel on the screened Poisson objective `min λ ||z - anchor||² + ||∇z - g||²`.
 */
export declare function refineDepthWithNormals(view: AlignedOrthographicView, orthoHalfSpan: number, weight?: number, iterations?: number): void;
//#endregion