import { RgbaBuffer, SlicedMultiViewSheet } from "./MultiViewTypes.js";
//#region src/addons/generative3d/AtlasBaker.d.ts
export interface BakedUvAtlasResult {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  bakedAlbedo: RgbaBuffer;
  bakedNormal: RgbaBuffer;
  atlasSize: number;
}
/**
 * Packs a reconstructed mesh into a 4-chart 2x2 UV atlas (Front, Right, Back,
 * Left) and rasterizes every triangle directly into seamless `bakedAlbedo`
 * (sRGB) and `bakedNormal` (object-space RGB) textures with gutter dilation.
 *
 * Pure CPU TypedArray implementation (zero `three` imports) so it runs inside
 * a module Web Worker with zero importmap dependencies.
 */
export declare function bakeMultiViewAtlas(positions: Float32Array, normals: Float32Array, colors: Float32Array, indices: Uint32Array, sliced: SlicedMultiViewSheet, options: {
  atlasTileSize?: number;
  voxelSize: number;
  normalMapStrength?: number;
}): BakedUvAtlasResult | null;
//#endregion