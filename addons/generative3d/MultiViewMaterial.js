import * as THREE from "three";
//#region src/addons/generative3d/MultiViewMaterial.ts
function createBakedDataTexture(rgba, colorSpace) {
	const bytes = new Uint8Array(rgba.data.buffer, rgba.data.byteOffset, rgba.data.byteLength);
	const texture = new THREE.DataTexture(bytes, rgba.width, rgba.height, THREE.RGBAFormat, THREE.UnsignedByteType);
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
function createBakedMultiViewMaterial(bakedAlbedo, bakedNormal, options = {}) {
	const roughness = options.roughness ?? .58;
	const metalness = options.metalness ?? .06;
	const textures = [];
	if (!bakedAlbedo) return {
		material: new THREE.MeshStandardMaterial({
			color: 16777215,
			vertexColors: true,
			roughness,
			metalness
		}),
		textures
	};
	const albedoTexture = createBakedDataTexture(bakedAlbedo, THREE.SRGBColorSpace);
	textures.push(albedoTexture);
	let normalTexture;
	if (bakedNormal) {
		normalTexture = createBakedDataTexture(bakedNormal, THREE.NoColorSpace);
		textures.push(normalTexture);
	}
	return {
		material: new THREE.MeshStandardMaterial({
			color: 16777215,
			map: albedoTexture,
			...normalTexture ? {
				normalMap: normalTexture,
				normalMapType: THREE.ObjectSpaceNormalMap
			} : {},
			roughness,
			metalness
		}),
		textures
	};
}
//#endregion
export { createBakedMultiViewMaterial };
