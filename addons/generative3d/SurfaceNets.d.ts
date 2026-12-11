//#region src/addons/generative3d/SurfaceNets.d.ts
/**
 * Naive Surface Nets isosurface extractor + Taubin non-shrinking mesh
 * smoother. Produces watertight, manifold, well-proportioned triangle meshes
 * from a 3D signed distance field (`< 0` inside, `>= 0` outside) with zero
 * lookup tables and ~40% fewer triangles than Marching Cubes at equal grid
 * resolution.
 */
export interface SurfaceNetsGrid {
  /** Scalar field indexed as `(z * ny + y) * nx + x`. Negative = inside. */
  sdf: Float32Array;
  nx: number;
  ny: number;
  nz: number;
  /** World/object coordinate of grid sample `(0, 0, 0)`. */
  origin: readonly [number, number, number];
  /** Distance between adjacent grid samples along X, Y, Z. */
  voxelSize: number;
}
export interface RawIndexedMesh {
  positions: Float32Array;
  indices: Uint32Array;
}
/** Extracts an indexed triangle mesh along the `sdf = 0` isosurface. */
export declare function extractSurfaceNets(grid: SurfaceNetsGrid): RawIndexedMesh;
/**
 * Volume-preserving Taubin smoothing (`λ` shrink + `μ` inflate).
 * Removes voxel stair-stepping while keeping thin silhouettes and total volume
 * intact.
 */
export declare function taubinSmooth(positions: Float32Array, indices: Uint32Array, iterations?: number, lambda?: number, mu?: number): void;
/**
 * Prunes tiny disconnected floating mesh islands (e.g., stray boundary slivers
 * from minor multi-view silhouette noise), keeping connected components whose
 * triangle count is at least `minFraction` of the largest component.
 */
export declare function pruneSmallMeshComponents(mesh: RawIndexedMesh, minFraction?: number): RawIndexedMesh;
//#endregion