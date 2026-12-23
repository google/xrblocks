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
import { n as createCompositeBlendParams } from "./HandMeshVisual.js";
import * as THREE from "three";
import { attribute, cameraPosition, dot, float, length, max, modelNormalMatrix, modelWorldMatrix, modelWorldMatrixInverse, normalLocal, positionLocal, select, vec3, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
//#region src/input/components/HandMeshWebGPUMaterials.ts
/**
* TSL (`MeshBasicNodeMaterial`) implementations of the stylized hand mesh
* materials for `THREE.WebGPURenderer` and serializer backends. Loaded
* dynamically from `Core.init()` so the core SDK bundle never statically
* imports `three/webgpu` or `three/tsl`.
*/
/**
* Creates the three WebGPU TSL materials (depth pre-pass, translucent infill,
* and inverted-hull outline) for stylized hand rendering.
*/
function createWebGPUHandMeshMaterials(options) {
	const hasWristFade = options.wristFade && options.wristFadeLength > 0;
	const blendParams = createCompositeBlendParams(options.compositeMode);
	const safeThickness = Number.isFinite(options.outlineThickness) && options.outlineThickness > 0 ? options.outlineThickness : 0;
	const safeDepthBias = Number.isFinite(options.outlineDepthBias) && options.outlineDepthBias > 0 ? options.outlineDepthBias : 0;
	const depth = new MeshBasicNodeMaterial({
		colorWrite: false,
		depthWrite: true,
		depthTest: true,
		transparent: true,
		side: THREE.FrontSide,
		toneMapped: false
	});
	if (hasWristFade) depth.maskNode = attribute("aWristFade", "float").toVarying("vWristFade").greaterThanEqual(.01);
	const infill = new MeshBasicNodeMaterial({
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
	if (hasWristFade) {
		const wristFade = attribute("aWristFade", "float").toVarying("vWristFade");
		infill.opacityNode = float(options.fillOpacity).mul(wristFade);
	}
	const outline = new MeshBasicNodeMaterial({
		color: new THREE.Color(options.outlineColor),
		opacity: options.outlineOpacity,
		transparent: true,
		depthWrite: false,
		depthTest: true,
		side: THREE.BackSide,
		toneMapped: false,
		...blendParams
	});
	const rawNormal = normalLocal;
	const normalLen = length(rawNormal);
	const unitLocalNormal = select(normalLen.greaterThan(1e-6), rawNormal.div(max(normalLen, 1e-6)), vec3(0, 0, 0));
	const worldPos = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz;
	const worldNormal = modelNormalMatrix.mul(unitLocalNormal);
	const worldNormalLen = length(worldNormal);
	const unitWorldNormal = select(worldNormalLen.greaterThan(1e-6), worldNormal.div(max(worldNormalLen, 1e-6)), vec3(0, 0, 0));
	const toCamera = cameraPosition.sub(worldPos);
	const camDist = max(length(toCamera), .01);
	const viewDir = toCamera.div(camDist);
	const forwardComponent = max(dot(unitWorldNormal, viewDir), 0);
	const clampedWorldNormal = unitWorldNormal.sub(viewDir.mul(forwardComponent));
	const thickness = hasWristFade ? float(safeThickness).mul(attribute("aWristFade", "float")) : float(safeThickness);
	const rayFromCam = worldPos.add(clampedWorldNormal.mul(thickness)).sub(cameraPosition);
	const rayDist = max(length(rayFromCam), .01);
	const pushedWorldPos = cameraPosition.add(rayFromCam.mul(rayDist.add(float(safeDepthBias)).div(rayDist)));
	outline.positionNode = modelWorldMatrixInverse.mul(vec4(pushedWorldPos, 1)).xyz;
	if (hasWristFade) {
		const wristFade = attribute("aWristFade", "float").toVarying("vWristFade");
		outline.opacityNode = float(options.outlineOpacity).mul(wristFade);
	}
	return {
		depth,
		infill,
		outline
	};
}
//#endregion
export { createWebGPUHandMeshMaterials };

//# sourceMappingURL=HandMeshWebGPUMaterials.js.map