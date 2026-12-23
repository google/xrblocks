/**
* Copyright 2025 Google LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*     http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*
* @file xrblocks.js
* @version v0.26.0
* @commitid 4a5a315
* @builddate 2026-12-23T23:55:21.670Z
* @description XR Blocks SDK, built from source with the above commit ID.
* @agent When using with Gemini to create XR apps, use **Gemini Canvas** mode,
* and follow rules below:
* 1. Include the following importmap for maximum compatibility:
"three": "https://cdn.jsdelivr.net/npm/three@0.186.0/build/three.module.js",
"three/addons/": "https://cdn.jsdelivr.net/npm/three@0.186.0/examples/jsm/",
"@pmndrs/uikit": "https://cdn.jsdelivr.net/npm/@pmndrs/uikit@1.0.77/dist/index.min.js",
"@pmndrs/uikit-pub-sub": "https://cdn.jsdelivr.net/npm/@pmndrs/uikit-pub-sub@1.0.77/dist/index.min.js",
"@pmndrs/msdfonts": "https://cdn.jsdelivr.net/npm/@pmndrs/msdfonts@1.0.77/dist/index.min.js",
"@pmndrs/msdfonts/inter": "https://cdn.jsdelivr.net/npm/@pmndrs/msdfonts@1.0.77/dist/inter.js",
"@pmndrs/msdfonts/": "https://cdn.jsdelivr.net/npm/@pmndrs/msdfonts@1.0.77/dist/",
"zod": "https://cdn.jsdelivr.net/npm/zod@4.4.3/+esm",
"@preact/signals-core": "https://cdn.jsdelivr.net/npm/@preact/signals-core@1.14.0/dist/signals-core.mjs",
"yoga-layout/load": "https://cdn.jsdelivr.net/npm/yoga-layout@3.2.1/dist/src/load.js",
"lit": "https://esm.sh/lit@3.3.1",
"lit/": "https://esm.sh/lit@3.3.1/",
"three-pathfinding": "https://cdn.jsdelivr.net/npm/three-pathfinding@1.3.0/dist/three-pathfinding.module.js",
2. If the app focus on standalone objects, spawn it in front of the user in
WebXR and rescale to reasonable physical size. Wrap them with xb.ModelViewer
and make sure users can drag the platform to move it around in XR.
3. When rendering a large scene, remember users may navigate the scene in a
physical world space, also add locomotion methods like pinch to teleport.
4. Do not halluciate mode files --- use either public high-quality assets,
or generate from primitive shapes of use vox formats for voxels or
lego-styles.
*/
import * as THREE from "three";
//#region src/input/components/HandMeshGeometry.ts
const POSITION_QUANTIZE_SCALE = 1e5;
const NORMAL_EPSILON = 1e-6;
const PALM_ANCHOR_BONES = [
	"middle-finger-metacarpal",
	"middle-finger-phalanx-proximal",
	"index-finger-metacarpal"
];
const geometryCache = /* @__PURE__ */ new WeakMap();
const sourceDisposeListeners = /* @__PURE__ */ new WeakMap();
const scratchMatrix = new THREE.Matrix4();
const scratchWristPos = new THREE.Vector3();
const scratchPalmPos = new THREE.Vector3();
const scratchAxis = new THREE.Vector3();
const scratchVertex = new THREE.Vector3();
const scratchEdgeA = new THREE.Vector3();
const scratchEdgeB = new THREE.Vector3();
const scratchFaceNormal = new THREE.Vector3();
function computeFallbackNormals(position, index) {
	const normals = new Float32Array(position.count * 3);
	const vA = new THREE.Vector3();
	const vB = new THREE.Vector3();
	const vC = new THREE.Vector3();
	const accumulateTriangle = (i0, i1, i2) => {
		vA.fromBufferAttribute(position, i0);
		vB.fromBufferAttribute(position, i1);
		vC.fromBufferAttribute(position, i2);
		scratchEdgeA.subVectors(vC, vB);
		scratchEdgeB.subVectors(vA, vB);
		scratchFaceNormal.crossVectors(scratchEdgeA, scratchEdgeB);
		for (const idx of [
			i0,
			i1,
			i2
		]) {
			normals[idx * 3] += scratchFaceNormal.x;
			normals[idx * 3 + 1] += scratchFaceNormal.y;
			normals[idx * 3 + 2] += scratchFaceNormal.z;
		}
	};
	if (index) for (let i = 0; i + 2 < index.count; i += 3) accumulateTriangle(index.getX(i), index.getX(i + 1), index.getX(i + 2));
	else for (let i = 0; i + 2 < position.count; i += 3) accumulateTriangle(i, i + 1, i + 2);
	for (let i = 0; i < position.count; i++) {
		const nx = normals[i * 3];
		const ny = normals[i * 3 + 1];
		const nz = normals[i * 3 + 2];
		const len = Math.hypot(nx, ny, nz);
		if (len > NORMAL_EPSILON) {
			normals[i * 3] = nx / len;
			normals[i * 3 + 1] = ny / len;
			normals[i * 3 + 2] = nz / len;
		}
	}
	return normals;
}
/**
* Welds normals across vertices sharing the same quantized bind-pose position
* so inverted-hull extrusion does not split UV seams.
*/
function computeSmoothNormals(source) {
	const position = source.getAttribute("position");
	if (!position) return new THREE.Float32BufferAttribute(/* @__PURE__ */ new Float32Array(0), 3);
	const count = position.count;
	const sourceNormal = source.getAttribute("normal");
	const fallbackNormals = sourceNormal ? void 0 : computeFallbackNormals(position, source.getIndex());
	const buckets = /* @__PURE__ */ new Map();
	const keys = new Array(count);
	for (let i = 0; i < count; i++) {
		const key = `${Math.round(position.getX(i) * POSITION_QUANTIZE_SCALE)},${Math.round(position.getY(i) * POSITION_QUANTIZE_SCALE)},${Math.round(position.getZ(i) * POSITION_QUANTIZE_SCALE)}`;
		keys[i] = key;
		const nx = sourceNormal ? sourceNormal.getX(i) : fallbackNormals[i * 3];
		const ny = sourceNormal ? sourceNormal.getY(i) : fallbackNormals[i * 3 + 1];
		const nz = sourceNormal ? sourceNormal.getZ(i) : fallbackNormals[i * 3 + 2];
		const sum = buckets.get(key);
		if (sum) {
			sum[0] += nx;
			sum[1] += ny;
			sum[2] += nz;
		} else buckets.set(key, [
			nx,
			ny,
			nz
		]);
	}
	const smooth = new Float32Array(count * 3);
	for (let i = 0; i < count; i++) {
		const sum = buckets.get(keys[i]);
		const len = Math.hypot(sum[0], sum[1], sum[2]);
		if (len > NORMAL_EPSILON) {
			smooth[i * 3] = sum[0] / len;
			smooth[i * 3 + 1] = sum[1] / len;
			smooth[i * 3 + 2] = sum[2] / len;
		} else {
			const nx = sourceNormal ? sourceNormal.getX(i) : fallbackNormals[i * 3];
			const ny = sourceNormal ? sourceNormal.getY(i) : fallbackNormals[i * 3 + 1];
			const nz = sourceNormal ? sourceNormal.getZ(i) : fallbackNormals[i * 3 + 2];
			const origLen = Math.hypot(nx, ny, nz);
			if (origLen > NORMAL_EPSILON) {
				smooth[i * 3] = nx / origLen;
				smooth[i * 3 + 1] = ny / origLen;
				smooth[i * 3 + 2] = nz / origLen;
			}
		}
	}
	return new THREE.Float32BufferAttribute(smooth, 3);
}
function getBindPoseBonePosition(skeleton, boneIndex, bindMatrixInverse, out) {
	const inverse = skeleton.boneInverses[boneIndex];
	if (inverse) {
		scratchMatrix.copy(inverse).invert();
		if (bindMatrixInverse) scratchMatrix.premultiply(bindMatrixInverse);
		out.setFromMatrixPosition(scratchMatrix);
		return true;
	}
	const bone = skeleton.bones[boneIndex];
	if (!bone) return false;
	bone.updateWorldMatrix(true, false);
	scratchMatrix.copy(bone.matrixWorld);
	if (bindMatrixInverse) scratchMatrix.premultiply(bindMatrixInverse);
	out.setFromMatrixPosition(scratchMatrix);
	return true;
}
/**
* Computes a per-vertex fade weight in `[0, 1]` that smoothly dissolves the
* open wrist cuff edge over `wristFadeLength` meters along the wrist-to-palm
* axis in bind-pose space.
*/
function computeWristFadeAttribute(source, skeleton, bindMatrixInverse, wristFadeLength = .03) {
	const position = source.getAttribute("position");
	if (!position) return new THREE.Float32BufferAttribute(/* @__PURE__ */ new Float32Array(0), 1);
	const count = position.count;
	const fade = new Float32Array(count);
	fade.fill(1);
	if (!skeleton || !Number.isFinite(wristFadeLength) || wristFadeLength <= 0 || count === 0) return new THREE.Float32BufferAttribute(fade, 1);
	const wristIndex = skeleton.bones.findIndex((bone) => bone.name === "wrist");
	if (wristIndex < 0) return new THREE.Float32BufferAttribute(fade, 1);
	let palmIndex = -1;
	for (const name of PALM_ANCHOR_BONES) {
		palmIndex = skeleton.bones.findIndex((bone) => bone.name === name);
		if (palmIndex >= 0) break;
	}
	if (palmIndex < 0) return new THREE.Float32BufferAttribute(fade, 1);
	if (!getBindPoseBonePosition(skeleton, wristIndex, bindMatrixInverse, scratchWristPos) || !getBindPoseBonePosition(skeleton, palmIndex, bindMatrixInverse, scratchPalmPos)) return new THREE.Float32BufferAttribute(fade, 1);
	scratchAxis.subVectors(scratchPalmPos, scratchWristPos);
	if (scratchAxis.lengthSq() <= NORMAL_EPSILON * NORMAL_EPSILON) return new THREE.Float32BufferAttribute(fade, 1);
	scratchAxis.normalize();
	let minProj = Infinity;
	const projections = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		scratchVertex.fromBufferAttribute(position, i).sub(scratchWristPos);
		const proj = scratchVertex.dot(scratchAxis);
		projections[i] = proj;
		if (proj < minProj) minProj = proj;
	}
	for (let i = 0; i < count; i++) {
		const t = Math.max(0, Math.min(1, (projections[i] - minProj) / wristFadeLength));
		fade[i] = t * t * (3 - 2 * t);
	}
	return new THREE.Float32BufferAttribute(fade, 1);
}
function createSharedGeometryView(source) {
	const view = new THREE.BufferGeometry();
	const index = source.getIndex();
	if (index) view.setIndex(index);
	for (const [name, attribute] of Object.entries(source.attributes)) view.setAttribute(name, attribute);
	for (const group of source.groups) view.addGroup(group.start, group.count, group.materialIndex);
	view.setDrawRange(source.drawRange.start, source.drawRange.count);
	if (source.boundingBox) view.boundingBox = source.boundingBox.clone();
	if (source.boundingSphere) view.boundingSphere = source.boundingSphere.clone();
	return view;
}
function disposeDerivedGeometryView(view, ownedAttributes) {
	view.setIndex(null);
	for (const name of Object.keys(view.attributes)) {
		const attr = view.attributes[name];
		if (!ownedAttributes.has(attr)) view.deleteAttribute(name);
	}
	view.dispose();
}
function disposeCachedEntry(source, cacheKey, entry) {
	if (entry.disposed) return;
	entry.disposed = true;
	const perSource = geometryCache.get(source);
	if (perSource?.get(cacheKey) === entry) {
		perSource.delete(cacheKey);
		if (perSource.size === 0) {
			geometryCache.delete(source);
			const listener = sourceDisposeListeners.get(source);
			if (listener) {
				source.removeEventListener("dispose", listener);
				sourceDisposeListeners.delete(source);
			}
		}
	}
	disposeDerivedGeometryView(entry.geometries.infillGeometry, entry.ownedInfillAttributes);
	disposeDerivedGeometryView(entry.geometries.outlineGeometry, entry.ownedOutlineAttributes);
}
function getOrCreateCachedEntry(source, skeleton, bindMatrixInverse, wristFadeLength = 0) {
	const normalizedFade = Number.isFinite(wristFadeLength) && wristFadeLength > 0 ? Math.round(wristFadeLength * 1e5) / 1e5 : 0;
	const hasWristBone = normalizedFade > 0 && Boolean(skeleton?.bones.some((bone) => bone.name === "wrist"));
	const cacheKey = hasWristBone ? `fade:${normalizedFade}` : "nofade";
	let perSource = geometryCache.get(source);
	if (!perSource) {
		perSource = /* @__PURE__ */ new Map();
		geometryCache.set(source, perSource);
		const onSourceDispose = () => {
			const entries = geometryCache.get(source);
			if (!entries) return;
			for (const [key, item] of [...entries.entries()]) disposeCachedEntry(source, key, item);
		};
		sourceDisposeListeners.set(source, onSourceDispose);
		source.addEventListener("dispose", onSourceDispose);
	}
	let entry = perSource.get(cacheKey);
	if (entry && !entry.disposed) return {
		cacheKey,
		entry
	};
	const smoothNormals = computeSmoothNormals(source);
	const wristFade = hasWristBone ? computeWristFadeAttribute(source, skeleton, bindMatrixInverse, normalizedFade) : void 0;
	const infillGeometry = createSharedGeometryView(source);
	const outlineGeometry = createSharedGeometryView(source);
	outlineGeometry.setAttribute("normal", smoothNormals);
	const ownedInfillAttributes = /* @__PURE__ */ new Set();
	const ownedOutlineAttributes = /* @__PURE__ */ new Set([smoothNormals]);
	if (wristFade) {
		infillGeometry.setAttribute("aWristFade", wristFade);
		outlineGeometry.setAttribute("aWristFade", wristFade);
		ownedInfillAttributes.add(wristFade);
	}
	entry = {
		geometries: {
			infillGeometry,
			outlineGeometry
		},
		ownedInfillAttributes,
		ownedOutlineAttributes,
		refCount: 0,
		unmanaged: false,
		disposed: false
	};
	perSource.set(cacheKey, entry);
	return {
		cacheKey,
		entry
	};
}
/**
* Acquires a reference-counted handle to cached stylized hand geometry views.
* Calling `release()` disposes the derived views and their newly allocated
* attributes once all active holders have released, preventing GPU VAO/buffer
* retention across repeated init/dispose cycles on the same renderer context.
*/
function acquireStylizedHandGeometries(source, skeleton, bindMatrixInverse, wristFadeLength = 0) {
	const { cacheKey, entry } = getOrCreateCachedEntry(source, skeleton, bindMatrixInverse, wristFadeLength);
	entry.refCount++;
	let released = false;
	return {
		infillGeometry: entry.geometries.infillGeometry,
		outlineGeometry: entry.geometries.outlineGeometry,
		release() {
			if (released) return;
			released = true;
			entry.refCount = Math.max(0, entry.refCount - 1);
			if (entry.refCount === 0 && !entry.unmanaged) disposeCachedEntry(source, cacheKey, entry);
		}
	};
}
//#endregion
//#region src/input/components/HandMeshVisual.ts
const noopRaycast = () => {};
/**
* Returns Three.js blending parameters for the requested compositing mode.
* `'overVirtual'` uses premultiplied Porter-Duff `source-atop` blending so
* hands appear only where virtual pixels already wrote destination alpha.
*/
function createCompositeBlendParams(compositeMode) {
	if (compositeMode === "overVirtual") return {
		premultipliedAlpha: true,
		blending: THREE.CustomBlending,
		blendEquation: THREE.AddEquation,
		blendSrc: THREE.DstAlphaFactor,
		blendDst: THREE.OneMinusSrcAlphaFactor,
		blendEquationAlpha: THREE.AddEquation,
		blendSrcAlpha: THREE.ZeroFactor,
		blendDstAlpha: THREE.OneFactor
	};
	return {
		premultipliedAlpha: false,
		blending: THREE.NormalBlending
	};
}
function patchDepthWristFade(material) {
	material.customProgramCacheKey = () => "xb-hand-depth-wristfade";
	material.onBeforeCompile = (shader) => {
		shader.vertexShader = shader.vertexShader.replace("#include <common>", [
			"#include <common>",
			"attribute float aWristFade;",
			"varying float vWristFade;"
		].join("\n")).replace("#include <begin_vertex>", ["#include <begin_vertex>", "vWristFade = aWristFade;"].join("\n"));
		shader.fragmentShader = shader.fragmentShader.replace("#include <common>", ["#include <common>", "varying float vWristFade;"].join("\n")).replace("vec4 diffuseColor = vec4( diffuse, opacity );", ["if ( vWristFade < 0.01 ) discard;", "vec4 diffuseColor = vec4( diffuse, opacity );"].join("\n"));
	};
}
function patchInfillWristFade(material) {
	material.customProgramCacheKey = () => "xb-hand-infill-wristfade";
	material.onBeforeCompile = (shader) => {
		shader.vertexShader = shader.vertexShader.replace("#include <common>", [
			"#include <common>",
			"attribute float aWristFade;",
			"varying float vWristFade;"
		].join("\n")).replace("#include <begin_vertex>", ["#include <begin_vertex>", "vWristFade = aWristFade;"].join("\n"));
		shader.fragmentShader = shader.fragmentShader.replace("#include <common>", ["#include <common>", "varying float vWristFade;"].join("\n")).replace("vec4 diffuseColor = vec4( diffuse, opacity );", "vec4 diffuseColor = vec4( diffuse, opacity * vWristFade );");
	};
}
function patchOutlineExtrusion(material, outlineThickness, outlineDepthBias, useWristFade) {
	const safeThickness = Number.isFinite(outlineThickness) && outlineThickness > 0 ? outlineThickness : 0;
	const safeDepthBias = Number.isFinite(outlineDepthBias) && outlineDepthBias > 0 ? outlineDepthBias : 0;
	material.customProgramCacheKey = () => useWristFade ? "xb-hand-outline-wristfade" : "xb-hand-outline";
	material.onBeforeCompile = (shader) => {
		shader.uniforms.uOutlineThickness = { value: safeThickness };
		shader.uniforms.uOutlineDepthBias = { value: safeDepthBias };
		const commonAdditions = [
			"#include <common>",
			"uniform float uOutlineThickness;",
			"uniform float uOutlineDepthBias;"
		];
		if (useWristFade) commonAdditions.push("attribute float aWristFade;", "varying float vWristFade;");
		shader.vertexShader = shader.vertexShader.replace("#include <common>", commonAdditions.join("\n")).replace("#include <project_vertex>", [
			"vec4 mvPosition = vec4( transformed, 1.0 );",
			"#ifdef USE_BATCHING",
			"  mvPosition = batchingMatrix * mvPosition;",
			"#endif",
			"#ifdef USE_INSTANCING",
			"  mvPosition = instanceMatrix * mvPosition;",
			"#endif",
			"mvPosition = modelViewMatrix * mvPosition;",
			"#ifdef USE_SKINNING",
			"  vec3 xbRawNormal = objectNormal;",
			"#else",
			"  vec3 xbRawNormal = normal;",
			"#endif",
			"float xbNormalLen = length( xbRawNormal );",
			"vec3 xbUnitNormal = xbNormalLen > 1e-6 ? xbRawNormal / xbNormalLen : vec3( 0.0 );",
			"vec3 xbViewNormal = normalMatrix * xbUnitNormal;",
			"float xbViewLen = length( xbViewNormal );",
			"vec3 xbExtrudeDir = xbViewLen > 1e-6 ? xbViewNormal / xbViewLen : vec3( 0.0 );",
			"xbExtrudeDir.z = min( xbExtrudeDir.z, 0.0 );",
			useWristFade ? "vWristFade = aWristFade;\nfloat xbFadeScale = aWristFade;" : "float xbFadeScale = 1.0;",
			"mvPosition.xyz += xbExtrudeDir * ( uOutlineThickness * xbFadeScale );",
			"float xbViewDist = max( -mvPosition.z, 0.01 );",
			"mvPosition.xyz *= ( xbViewDist + uOutlineDepthBias ) / xbViewDist;",
			"gl_Position = projectionMatrix * mvPosition;"
		].join("\n"));
		if (useWristFade) shader.fragmentShader = shader.fragmentShader.replace("#include <common>", ["#include <common>", "varying float vWristFade;"].join("\n")).replace("vec4 diffuseColor = vec4( diffuse, opacity );", "vec4 diffuseColor = vec4( diffuse, opacity * vWristFade );");
	};
}
/**
* Creates the three WebGL materials (depth pre-pass, translucent infill, and
* inverted-hull outline) for stylized hand rendering.
*/
function createWebGLHandMeshMaterials(options, hasWristFade = options.wristFade && options.wristFadeLength > 0) {
	const blendParams = createCompositeBlendParams(options.compositeMode);
	const depth = new THREE.MeshBasicMaterial({
		colorWrite: false,
		depthWrite: true,
		depthTest: true,
		transparent: true,
		side: THREE.FrontSide,
		toneMapped: false
	});
	if (hasWristFade) patchDepthWristFade(depth);
	const infill = new THREE.MeshBasicMaterial({
		color: new THREE.Color(options.fillColor),
		opacity: options.fillOpacity,
		transparent: true,
		depthWrite: false,
		depthTest: true,
		depthFunc: THREE.LessEqualDepth,
		side: THREE.FrontSide,
		toneMapped: false,
		...blendParams
	});
	if (hasWristFade) patchInfillWristFade(infill);
	const outline = new THREE.MeshBasicMaterial({
		color: new THREE.Color(options.outlineColor),
		opacity: options.outlineOpacity,
		transparent: true,
		depthWrite: false,
		depthTest: true,
		side: THREE.BackSide,
		toneMapped: false,
		...blendParams
	});
	patchOutlineExtrusion(outline, options.outlineThickness, options.outlineDepthBias, hasWristFade);
	return {
		depth,
		infill,
		outline
	};
}
function configureHandPassMesh(mesh, renderOrder) {
	mesh.renderOrder = renderOrder;
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.frustumCulled = false;
	mesh.raycast = noopRaycast;
	mesh.xb = {
		...mesh.xb,
		pointerEvents: "none"
	};
}
function clonePassSkinnedMesh(source, geometry, material, suffix, renderOrder) {
	const passMesh = new THREE.SkinnedMesh(geometry, material);
	passMesh.name = `${source.name || "hand"}_${suffix}`;
	passMesh.position.copy(source.position);
	passMesh.quaternion.copy(source.quaternion);
	passMesh.scale.copy(source.scale);
	passMesh.matrixAutoUpdate = source.matrixAutoUpdate;
	passMesh.bindMode = source.bindMode;
	passMesh.bind(source.skeleton, source.bindMatrix);
	configureHandPassMesh(passMesh, renderOrder);
	return passMesh;
}
/**
* Applies the three-pass white outline and translucent white infill appearance
* to every `THREE.SkinnedMesh` under `root`, sharing each mesh's `Skeleton`.
*/
function applyStylizedHandAppearance(root, options, materialFactory) {
	const skinnedMeshes = [];
	root.traverse((obj) => {
		if (obj.isSkinnedMesh) skinnedMeshes.push(obj);
	});
	if (skinnedMeshes.length === 0) return;
	const depthMeshes = [];
	const infillMeshes = [];
	const outlineMeshes = [];
	const ownedMaterials = [];
	const geometryReleases = [];
	const restoredGeometries = [];
	for (const sourceMesh of skinnedMeshes) {
		const originalGeometry = sourceMesh.geometry;
		const fadeLength = options.wristFade ? options.wristFadeLength : 0;
		const { infillGeometry, outlineGeometry, release } = acquireStylizedHandGeometries(originalGeometry, sourceMesh.skeleton, sourceMesh.bindMatrixInverse, fadeLength);
		geometryReleases.push(release);
		restoredGeometries.push({
			mesh: sourceMesh,
			geometry: originalGeometry
		});
		const hasWristFade = Boolean(infillGeometry.getAttribute("aWristFade"));
		const materials = materialFactory ? materialFactory({
			...options,
			wristFade: hasWristFade
		}) : createWebGLHandMeshMaterials(options, hasWristFade);
		ownedMaterials.push(materials.depth, materials.infill, materials.outline);
		sourceMesh.geometry = infillGeometry;
		sourceMesh.material = materials.depth;
		configureHandPassMesh(sourceMesh, options.renderOrder);
		depthMeshes.push(sourceMesh);
		const parent = sourceMesh.parent ?? root;
		const infillMesh = clonePassSkinnedMesh(sourceMesh, infillGeometry, materials.infill, "infill", options.renderOrder + 1);
		parent.add(infillMesh);
		infillMeshes.push(infillMesh);
		const outlineMesh = clonePassSkinnedMesh(sourceMesh, outlineGeometry, materials.outline, "outline", options.renderOrder + 2);
		parent.add(outlineMesh);
		outlineMeshes.push(outlineMesh);
	}
	let disposed = false;
	return {
		depthMeshes,
		infillMeshes,
		outlineMeshes,
		dispose() {
			if (disposed) return;
			disposed = true;
			for (const mesh of infillMeshes) mesh.removeFromParent();
			for (const mesh of outlineMeshes) mesh.removeFromParent();
			for (const { mesh, geometry } of restoredGeometries) mesh.geometry = geometry;
			for (const release of geometryReleases) release();
			for (const material of ownedMaterials) material.dispose();
		}
	};
}
//#endregion
export { createCompositeBlendParams as n, applyStylizedHandAppearance as t };

//# sourceMappingURL=HandMeshVisual.js.map