import { RgbaBuffer } from "./MultiViewTypes.js";
import * as THREE from "three";
//#region src/addons/generative3d/MultiViewMaterial.d.ts
export interface BakedMaterialOptions {
  /** PBR roughness (`0..1`). Defaults to `0.58`. */
  roughness?: number;
  /** PBR metalness (`0..1`). Defaults to `0.06`. */
  metalness?: number;
}
export interface MultiViewMaterialBundle {
  material: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
}
/**
 * Builds a standard Three.js `MeshStandardMaterial` backed by the baked 2x2
 * albedo and object-space normal atlas textures (working natively on WebGL,
 * WebGPU, depth occlusion, and glTF export without custom shader hooks).
 * Falls back to vertex colors when baked textures are omitted.
 */
export declare function createBakedMultiViewMaterial(bakedAlbedo: RgbaBuffer | null, bakedNormal: RgbaBuffer | null, options?: BakedMaterialOptions): MultiViewMaterialBundle;
//#endregion