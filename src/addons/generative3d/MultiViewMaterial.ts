import * as THREE from 'three';

import type {RgbaBuffer} from './MultiViewTypes.js';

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

function createBakedDataTexture(
  rgba: RgbaBuffer,
  colorSpace: THREE.ColorSpace
): THREE.DataTexture {
  const bytes = new Uint8Array(
    rgba.data.buffer,
    rgba.data.byteOffset,
    rgba.data.byteLength
  );
  const texture = new THREE.DataTexture(
    bytes,
    rgba.width,
    rgba.height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  texture.colorSpace = colorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Builds a standard Three.js `MeshStandardMaterial` backed by the baked 2x2
 * albedo and object-space normal atlas textures (working natively on WebGL,
 * WebGPU, depth occlusion, and glTF export without custom shader hooks).
 * Falls back to vertex colors when baked textures are omitted.
 */
export function createBakedMultiViewMaterial(
  bakedAlbedo: RgbaBuffer | null,
  bakedNormal: RgbaBuffer | null,
  options: BakedMaterialOptions = {}
): MultiViewMaterialBundle {
  const roughness = options.roughness ?? 0.58;
  const metalness = options.metalness ?? 0.06;
  const textures: THREE.Texture[] = [];

  if (!bakedAlbedo) {
    return {
      material: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness,
        metalness,
      }),
      textures,
    };
  }

  const albedoTexture = createBakedDataTexture(
    bakedAlbedo,
    THREE.SRGBColorSpace
  );
  textures.push(albedoTexture);

  let normalTexture: THREE.DataTexture | undefined;
  if (bakedNormal) {
    normalTexture = createBakedDataTexture(bakedNormal, THREE.NoColorSpace);
    textures.push(normalTexture);
  }

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: albedoTexture,
    ...(normalTexture
      ? {
          normalMap: normalTexture,
          normalMapType: THREE.ObjectSpaceNormalMap,
        }
      : {}),
    roughness,
    metalness,
  });

  return {material, textures};
}
