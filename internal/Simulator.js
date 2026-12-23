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
import { J as Script } from "./PanelBackfaceVisibility.js";
import { Et as WaitFrame, Nt as Interaction, V as callInitWithDependencyInjection, c as SIMULATOR_HAND_POSE_ROTATIONS, cr as XRDeviceCamera, h as World, ht as Depth, kt as Registry, l as applySimulatorHandPoseRotationConstraints, mt as Reticle, qt as Options, st as Input, t as ModelLoader, tt as Physics, u as resolveSimulatorHandPoseRotations } from "./ModelLoader.js";
import { _ as hasInitialCameraPositionOverride, a as SetSimulatorPlaneTrackingModeEvent, c as SetSimulatorModeEvent, d as SimulatorHandPoseChangeRequestEvent, f as SetSimulatorEnvironmentEvent, h as SimulatorOptions, i as SetSimulatorTwoFingerWalkEvent, l as SetSimulatorDayNightEvent, n as SimulatorHandPose, o as SetSimulatorHandPhysicsEvent, r as SetSimulatorTouchJoystickEvent, s as ShowSimulatorInstructionsEvent, u as SetSimulatorTimeOfDayEvent, v as hasNavMeshEyeHeightOverride, w as HAND_JOINT_NAMES, y as Keycodes } from "./HandPoses.js";
import { i as disposeObjectTree, l as isWebGPURenderer, r as disposeObjectChildren } from "./ThreeDisposal.js";
import { n as BaseSimulatorCompositor, t as WebGLDirectCompositor } from "./WebGLDirectCompositor.js";
import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
//#region src/simulator/internal/compositing/SimulatorBackgroundVideo.ts
/**
* Manages the HTMLVideoElement and THREE.VideoTexture for simulator background video playback.
*/
var SimulatorBackgroundVideo = class {
	/**
	* Sets or clears the background video path, tearing down any previous video element and texture.
	*
	* @param path - Optional URL or file path to the background video.
	* @returns The created THREE.VideoTexture, or undefined if path is empty/undefined.
	*/
	setPath(path) {
		this.videoElement?.pause();
		this.videoElement?.removeAttribute("src");
		this.videoElement?.load();
		this.videoElement = void 0;
		this.videoTexture?.dispose();
		this.videoTexture = void 0;
		if (!path) return void 0;
		const video = document.createElement("video");
		video.src = path;
		video.loop = true;
		video.muted = true;
		video.playsInline = true;
		video.play().catch((error) => {
			console.error(`Simulator: Failed to play video at ${path}`, error);
		});
		video.addEventListener("error", () => {
			console.error(`Simulator: Error loading video at ${path}`, video.error);
		});
		const texture = new THREE.VideoTexture(video);
		texture.colorSpace = THREE.SRGBColorSpace;
		this.videoElement = video;
		this.videoTexture = texture;
		return texture;
	}
	/**
	* Disposes of the active video element and texture.
	*/
	dispose() {
		this.setPath(void 0);
	}
};
//#endregion
//#region src/simulator/internal/compositing/WebGLRenderTargetCompositor.ts
/**
* Compositor that renders the main scene to an offscreen WebGLRenderTarget
* and composites it onto the simulator scene via a fullscreen quad.
*/
var WebGLRenderTargetCompositor = class extends BaseSimulatorCompositor {
	constructor(deps) {
		super(deps);
		this.clearColor = new THREE.Color();
		this.stencilBuffer = deps.stencil;
		this.virtualSceneRenderTarget = new THREE.WebGLRenderTarget(deps.renderer.domElement.width, deps.renderer.domElement.height, { stencilBuffer: this.stencilBuffer });
		const virtualSceneMaterial = new THREE.MeshBasicMaterial({
			map: this.virtualSceneRenderTarget.texture,
			transparent: true
		});
		if (deps.blendingMode === "screen") {
			virtualSceneMaterial.blending = THREE.CustomBlending;
			virtualSceneMaterial.blendSrc = THREE.OneFactor;
			virtualSceneMaterial.blendDst = THREE.OneMinusSrcColorFactor;
			virtualSceneMaterial.blendEquation = THREE.AddEquation;
		}
		this.virtualSceneFullScreenQuad = new FullScreenQuad(virtualSceneMaterial);
	}
	renderFrame(renderCamera, mainCamera) {
		if (this.virtualSceneRenderTarget.width !== this.deps.renderer.domElement.width || this.virtualSceneRenderTarget.height !== this.deps.renderer.domElement.height) {
			this.virtualSceneRenderTarget.dispose();
			this.virtualSceneRenderTarget = new THREE.WebGLRenderTarget(this.deps.renderer.domElement.width, this.deps.renderer.domElement.height, { stencilBuffer: this.stencilBuffer });
			this.virtualSceneFullScreenQuad.material.map = this.virtualSceneRenderTarget.texture;
		}
		this.deps.renderer.setRenderTarget(this.virtualSceneRenderTarget);
		const renderer = this.deps.renderer;
		renderer.setClearColor(renderer.getClearColor(this.clearColor), renderer.getClearAlpha());
		this.deps.renderer.clear();
		this.deps.renderMainScene(renderCamera);
		this.renderSimulatorScenePass(renderCamera, mainCamera);
		this.virtualSceneFullScreenQuad.render(this.deps.renderer);
	}
	dispose() {
		this.virtualSceneFullScreenQuad.material.dispose();
		this.virtualSceneFullScreenQuad.dispose();
		this.virtualSceneRenderTarget.dispose();
		super.dispose();
	}
};
//#endregion
//#region src/simulator/internal/compositing/SimulatorCompositor.ts
/**
* Factory function to create the appropriate SimulatorCompositor instance based
* on the active renderer and render-target configuration.
*
* @param deps - Dependencies for the compositor.
* @param renderToRenderTexture - Whether to render the main scene to an offscreen render target.
* @returns The instantiated SimulatorCompositor.
*/
async function createSimulatorCompositor(deps, renderToRenderTexture) {
	if (isWebGPURenderer(deps.renderer)) {
		if (renderToRenderTexture) {
			const { WebGPURenderTargetCompositor } = await import("./WebGPURenderTargetCompositor.js");
			return new WebGPURenderTargetCompositor(deps);
		} else {
			const { WebGPUDirectCompositor } = await import("./WebGPUDirectCompositor.js");
			return new WebGPUDirectCompositor(deps);
		}
	} else if (renderToRenderTexture) return new WebGLRenderTargetCompositor(deps);
	else return new WebGLDirectCompositor(deps);
}
//#endregion
//#region src/simulator/SimulatorMediaDeviceInfo.ts
var SimulatorMediaDeviceInfo = class {
	constructor(deviceId = "simulator", groupId = "simulator", kind = "videoinput", label = "Simulator Camera") {
		this.deviceId = deviceId;
		this.groupId = groupId;
		this.kind = kind;
		this.label = label;
	}
};
//#endregion
//#region src/simulator/utils/CameraUtils.ts
/**
* Evaluates how a string value satisfies a ConstrainDOMString constraint.
*
* @param constraint - The ConstrainDOMString to check against.
* @param value - The string value to test.
* @returns A `ConstrainDomStringMatch` enum indicating the match level.
*/
function evaluateConstrainDOMString(constraint, value) {
	const matches = (c, v) => {
		return typeof c === "string" ? v === c : c.includes(v);
	};
	if (constraint == null) return 2;
	if (typeof constraint === "string" || Array.isArray(constraint)) return matches(constraint, value) ? 0 : 3;
	if (typeof constraint === "object") {
		if (constraint.exact !== void 0) return matches(constraint.exact, value) ? 0 : 3;
		if (constraint.ideal !== void 0) {
			if (matches(constraint.ideal, value)) return 1;
		}
		return 2;
	}
	return 3;
}
//#endregion
//#region src/simulator/SimulatorCamera.ts
var SimulatorCamera = class {
	constructor(renderer) {
		this.renderer = renderer;
		this.cameraCreated = false;
		this.fps = 30;
		this.matchRenderingCamera = true;
		this.width = 512;
		this.height = 512;
		this.camera = new THREE.PerspectiveCamera();
	}
	init() {
		this.createSimulatorCamera();
	}
	createSimulatorCamera() {
		if (this.cameraCreated) return;
		this.canvas = document.createElement("canvas");
		this.canvas.width = this.width;
		this.canvas.height = this.height;
		this.context = this.canvas.getContext("2d");
		this.mediaStream = this.canvas.captureStream(this.fps);
		const videoTrack = this.mediaStream.getVideoTracks()[0];
		const id = this.mediaStream.getVideoTracks()[0].getSettings().deviceId;
		this.cameraInfo = new SimulatorMediaDeviceInfo(id);
		videoTrack.stop();
		this.cameraCreated = true;
	}
	async enumerateDevices() {
		if (this.cameraInfo) return [this.cameraInfo];
		return [];
	}
	onBeforeSimulatorSceneRender(camera, renderScene) {
		if (!this.cameraCreated) return;
		if (!this.matchRenderingCamera) {
			this.camera.position.copy(camera.position);
			this.camera.quaternion.copy(camera.quaternion);
			renderScene(this.camera);
			this.captureFromRendererCanvas();
		}
	}
	onSimulatorSceneRendered() {
		if (!this.cameraCreated) return;
		if (this.matchRenderingCamera) this.captureFromRendererCanvas();
	}
	captureFromRendererCanvas() {
		const sWidth = this.renderer.domElement.width;
		const sHeight = this.renderer.domElement.height;
		const aspectRatio = this.width / this.height;
		const croppedSourceWidth = Math.min(sWidth, sHeight * aspectRatio);
		const croppedSourceHeight = Math.min(sHeight, sWidth / aspectRatio);
		const sx = (sWidth - croppedSourceWidth) / 2;
		const sy = (sHeight - croppedSourceHeight) / 2;
		this.context.drawImage(this.renderer.domElement, sx, sy, croppedSourceWidth, croppedSourceHeight, 0, 0, this.width, this.height);
	}
	restartVideoTrack() {
		if (!this.cameraCreated) return;
		this.mediaStream = this.canvas.captureStream(this.fps);
		const id = this.mediaStream.getVideoTracks()[0].getSettings().deviceId;
		this.cameraInfo.deviceId = id || "";
	}
	getMedia(constraints = {}) {
		if (!this.cameraCreated) return;
		if (!constraints?.deviceId || evaluateConstrainDOMString(constraints?.deviceId, this.cameraInfo.deviceId) != 3) {
			if (this.mediaStream.getVideoTracks()[0].readyState == "ended") this.restartVideoTrack();
			return this.mediaStream;
		}
		return null;
	}
	dispose() {
		for (const track of this.mediaStream?.getTracks() ?? []) track.stop();
		this.mediaStream = void 0;
		this.cameraInfo = void 0;
		this.canvas = void 0;
		this.context = void 0;
		this.cameraCreated = false;
	}
};
//#endregion
//#region src/simulator/SimulatorConstants.ts
const AVERAGE_IPD_METERS = .063;
//#endregion
//#region src/simulator/SimulatorControllerState.ts
var SimulatorControllerState = class {
	constructor() {
		this.localControllerPositions = [new THREE.Vector3(-.3, -.1, -.3), new THREE.Vector3(.3, -.1, -.3)];
		this.localControllerOrientations = [new THREE.Quaternion(), new THREE.Quaternion()];
		this.currentControllerIndex = 0;
		this.touchJoystick = new THREE.Vector2();
	}
};
//#endregion
//#region src/simulator/controlModes/SimulatorControlMode.ts
const { A_CODE: A_CODE$1, D_CODE: D_CODE$1, E_CODE: E_CODE$1, Q_CODE: Q_CODE$1, S_CODE: S_CODE$1, W_CODE: W_CODE$1 } = Keycodes;
const vector3$2 = new THREE.Vector3();
const desiredCameraPosition = new THREE.Vector3();
const originVec = new THREE.Vector3();
const forwardVec = new THREE.Vector3(0, 0, -1);
const offsetVec = new THREE.Vector3();
const axisVec = new THREE.Vector3();
const currentOffsetVec = new THREE.Vector3();
const newOffsetVec = new THREE.Vector3();
const euler = new THREE.Euler();
const yawEuler = new THREE.Euler();
const yawQuaternion = new THREE.Quaternion();
const HAND_POSES = Object.values(SimulatorHandPose);
var SimulatorControlMode = class {
	/**
	* Create a SimulatorControlMode
	*/
	constructor(simulatorControllerState, downKeys, hands, navMesh, setStereoRenderMode, toggleUserInterface, cycleSimulatorMode = () => {}) {
		this.simulatorControllerState = simulatorControllerState;
		this.downKeys = downKeys;
		this.hands = hands;
		this.navMesh = navMesh;
		this.setStereoRenderMode = setStereoRenderMode;
		this.toggleUserInterface = toggleUserInterface;
		this.cycleSimulatorMode = cycleSimulatorMode;
	}
	/**
	* Initialize the simulator control mode.
	*/
	init({ camera, input, interaction, timer, domElement, simulatorOptions }) {
		this.camera = camera;
		this.input = input;
		this.interaction = interaction;
		this.timer = timer;
		this.domElement = domElement;
		this.simulatorOptions = simulatorOptions;
		input.gamepadController.init({ camera });
	}
	onPointerDown(_) {}
	onPointerUp(_) {}
	onPointerMove(_) {}
	onWheel(_) {
		return false;
	}
	onKeyDown(event) {
		if (event.code == "Digit1") this.setStereoRenderMode("left");
		else if (event.code == "Digit2") this.setStereoRenderMode("right");
		else if (event.code == "Backquote") this.toggleUserInterface();
	}
	onModeActivated() {}
	onModeDeactivated() {}
	update() {
		this.updateGamepad();
		this.updateCameraPosition();
		this.updateControllerPositions();
	}
	/**
	* Poll the gamepad and handle button actions. Called from all modes.
	*/
	updateGamepad() {
		const gp = this.input.gamepadController;
		gp.update();
		if (gp.userData.connected) this.updateGamepadUI(gp);
	}
	updateCameraPosition() {
		const gp = this.input.gamepadController;
		if (gp.menuActive) return;
		const deltaTime = this.timer.getDelta();
		const cameraRotation = this.camera.quaternion;
		const downKeys = this.downKeys;
		this.applyYawRelativeMovement(Number(downKeys.has(D_CODE$1)) - Number(downKeys.has(A_CODE$1)), this.navMesh.constrained ? 0 : Number(downKeys.has(Q_CODE$1)) - Number(downKeys.has(E_CODE$1)), Number(downKeys.has(S_CODE$1)) - Number(downKeys.has(W_CODE$1)), deltaTime);
		const { touchJoystick } = this.simulatorControllerState;
		if (touchJoystick.x !== 0 || touchJoystick.y !== 0) this.applyYawRelativeMovement(touchJoystick.x, 0, touchJoystick.y, deltaTime);
		if (gp.userData.connected && document.hasFocus()) {
			const [lx, ly, rx, ry] = gp.getAxes();
			if (lx !== 0 || ly !== 0) this.applyYawRelativeMovement(lx, 0, ly, deltaTime);
			if (rx !== 0 || ry !== 0) {
				const LOOK_SPEED = 2;
				euler.setFromQuaternion(cameraRotation, "YXZ");
				euler.y -= rx * LOOK_SPEED * deltaTime;
				euler.x -= ry * LOOK_SPEED * deltaTime;
				const PI_2 = Math.PI / 2;
				euler.x = Math.max(-PI_2 + .01, Math.min(PI_2 - .01, euler.x));
				cameraRotation.setFromEuler(euler);
			}
			if (!this.navMesh.constrained) {
				const downVal = gp.getButtonValue(gp.bindings.getBinding("moveDown"));
				const verticalDelta = (gp.getButtonValue(gp.bindings.getBinding("moveUp")) - downVal) * deltaTime;
				if (verticalDelta !== 0) {
					desiredCameraPosition.copy(this.camera.position);
					desiredCameraPosition.y += verticalDelta;
					this.navMesh.applyUserMovement(this.camera, desiredCameraPosition);
				}
			}
		}
	}
	applyYawRelativeMovement(localX, localY, localZ, deltaTime) {
		euler.setFromQuaternion(this.camera.quaternion, "YXZ");
		yawEuler.set(0, euler.y, 0, "YXZ");
		yawQuaternion.setFromEuler(yawEuler);
		vector3$2.set(localX, 0, localZ).multiplyScalar(deltaTime).applyQuaternion(yawQuaternion);
		vector3$2.y += localY * deltaTime;
		desiredCameraPosition.copy(this.camera.position).add(vector3$2);
		this.navMesh.applyUserMovement(this.camera, desiredCameraPosition);
	}
	/**
	* Handle gamepad buttons for simulator UI using configurable bindings.
	*/
	updateGamepadUI(gp) {
		if (gp.captureActive || gp.menuActive) return;
		const b = gp.bindings;
		if (gp.isButtonJustPressed(b.getBinding("cycleHandPoseLeft"))) this.cycleHandPose(-1);
		if (gp.isButtonJustPressed(b.getBinding("cycleHandPoseRight"))) this.cycleHandPose(1);
		if (gp.isButtonJustPressed(b.getBinding("cycleSimulatorMode"))) this.cycleSimulatorMode();
		if (gp.isButtonJustPressed(b.getBinding("toggleUI"))) this.toggleUserInterface();
		if (gp.isButtonJustPressed(b.getBinding("toggleHand"))) this.hands.toggleHandedness();
		if (gp.isButtonJustPressed(b.getBinding("openSettings"))) gp.onOpenSettings?.();
	}
	cycleHandPose(direction) {
		const idx = this.simulatorControllerState.currentControllerIndex;
		const currentPose = idx === 0 ? this.hands.leftHandPose : this.hands.rightHandPose;
		const nextIdx = (HAND_POSES.indexOf(currentPose ?? HAND_POSES[0]) + direction + HAND_POSES.length) % HAND_POSES.length;
		const nextPose = HAND_POSES[nextIdx];
		if (idx === 0) this.hands.setLeftHandLerpPose(nextPose);
		else this.hands.setRightHandLerpPose(nextPose);
	}
	getHandOrigin(idx, target) {
		const distOpt = this.simulatorOptions?.reachDistance;
		const angleOpt = this.simulatorOptions?.reachAngle;
		if (!distOpt?.enabled && !angleOpt?.enabled) return false;
		const originObj = idx === 0 ? this.simulatorOptions.leftHandOrigin : this.simulatorOptions.rightHandOrigin;
		target.set(originObj.x, originObj.y, originObj.z);
		return true;
	}
	limitMovementAtReachEdge(idx, localPos, delta) {
		if (!this.getHandOrigin(idx, originVec)) return;
		const distOpt = this.simulatorOptions.reachDistance;
		const angleOpt = this.simulatorOptions.reachAngle;
		currentOffsetVec.copy(localPos).sub(originVec);
		newOffsetVec.copy(currentOffsetVec).add(delta);
		if (distOpt.enabled) {
			const curDistSq = currentOffsetVec.lengthSq();
			if (curDistSq >= distOpt.radius * distOpt.radius && newOffsetVec.lengthSq() >= curDistSq) {
				delta.set(0, 0, 0);
				return;
			}
		}
		if (angleOpt.enabled) {
			const maxAngle = angleOpt.angle * .5;
			const curAngle = currentOffsetVec.angleTo(forwardVec);
			if (curAngle >= maxAngle && newOffsetVec.angleTo(forwardVec) >= curAngle) delta.set(0, 0, 0);
		}
	}
	updateControllerPositions() {
		const distOpt = this.simulatorOptions?.reachDistance;
		const angleOpt = this.simulatorOptions?.reachAngle;
		const distEnabled = !!distOpt?.enabled;
		const angleEnabled = !!angleOpt?.enabled;
		if (distEnabled || angleEnabled) {
			const radius = distOpt.radius;
			const maxAngle = angleOpt.angle * .5;
			for (let i = 0; i < 2; i++) {
				this.getHandOrigin(i, originVec);
				const localPos = this.simulatorControllerState.localControllerPositions[i];
				offsetVec.copy(localPos).sub(originVec);
				const dist = offsetVec.length();
				const angle = offsetVec.angleTo(forwardVec);
				const atMax = distEnabled && dist >= radius || angleEnabled && angle >= maxAngle;
				if (i === 0) this.hands.leftHandAtMaxRange = atMax;
				else this.hands.rightHandAtMaxRange = atMax;
				if (angleEnabled && angle > maxAngle) {
					axisVec.copy(offsetVec).cross(forwardVec);
					if (axisVec.lengthSq() < 1e-6) axisVec.set(0, 1, 0);
					else axisVec.normalize();
					offsetVec.applyAxisAngle(axisVec, angle - maxAngle);
				}
				if (distEnabled && offsetVec.lengthSq() > radius * radius) offsetVec.clampLength(0, radius);
				localPos.copy(originVec).add(offsetVec);
			}
		} else {
			this.hands.leftHandAtMaxRange = false;
			this.hands.rightHandAtMaxRange = false;
		}
		this.camera.updateMatrixWorld();
		for (let i = 0; i < 2 && i < this.input.controllers.length; i++) {
			const controller = this.input.controllers[i];
			controller.position.copy(this.simulatorControllerState.localControllerPositions[i]).applyMatrix4(this.camera.matrixWorld);
			controller.quaternion.copy(this.simulatorControllerState.localControllerOrientations[i]).premultiply(this.camera.quaternion);
			controller.updateMatrix();
			const mesh = i == 0 ? this.hands.leftController : this.hands.rightController;
			mesh.position.copy(controller.position);
			mesh.quaternion.copy(controller.quaternion);
		}
	}
	rotateOnPointerMove(event, objectQuaternion, multiplier = .002) {
		euler.setFromQuaternion(objectQuaternion, "YXZ");
		euler.y += event.movementX * multiplier;
		euler.x += event.movementY * multiplier;
		const PI_2 = Math.PI / 2;
		euler.x = Math.max(-PI_2 + .01, Math.min(PI_2 - .01, euler.x));
		objectQuaternion.setFromEuler(euler);
	}
	enableSimulatorHands() {
		this.hands.showHands();
		this.input.dispatchEvent({
			type: "connected",
			target: this.input.controllers[0],
			data: { handedness: "left" }
		});
		this.input.dispatchEvent({
			type: "connected",
			target: this.input.controllers[1],
			data: { handedness: "right" }
		});
	}
	disableSimulatorHands() {
		this.hands.hideHands();
		this.input.dispatchEvent({
			type: "disconnected",
			target: this.input.controllers[0],
			data: { handedness: "left" }
		});
		this.input.dispatchEvent({
			type: "disconnected",
			target: this.input.controllers[1],
			data: { handedness: "right" }
		});
	}
};
//#endregion
//#region src/simulator/controlModes/SimulatorControllerMode.ts
const vector3$1 = new THREE.Vector3();
const { A_CODE, D_CODE, E_CODE, LEFT_SHIFT_CODE, Q_CODE, S_CODE, SPACE_CODE, T_CODE, W_CODE } = Keycodes;
var SimulatorControllerMode = class extends SimulatorControlMode {
	isLeftShiftMovementActive() {
		const modeToggle = this.simulatorOptions?.modeToggle;
		return !(Boolean(modeToggle?.enabled) && modeToggle?.toggleKey === LEFT_SHIFT_CODE) && this.downKeys.has(LEFT_SHIFT_CODE);
	}
	onPointerMove(event) {
		if (event.buttons & 2) this.rotateOnPointerMove(event, this.camera.quaternion);
		else if (event.buttons & 1) {
			const controllerOrientation = this.simulatorControllerState.localControllerOrientations[this.simulatorControllerState.currentControllerIndex];
			this.rotateOnPointerMove(event, controllerOrientation, -.002);
		}
	}
	update() {
		this.updateGamepad();
		this.updateCameraPosition();
		this.updateControllerPositions();
	}
	updateCameraPosition() {
		if (!this.isLeftShiftMovementActive()) return;
		const deltaTime = this.timer.getDelta();
		const downKeys = this.downKeys;
		this.applyYawRelativeMovement(Number(downKeys.has(D_CODE)) - Number(downKeys.has(A_CODE)), this.navMesh.constrained ? 0 : Number(downKeys.has(Q_CODE)) - Number(downKeys.has(E_CODE)), Number(downKeys.has(S_CODE)) - Number(downKeys.has(W_CODE)), deltaTime);
	}
	onModeActivated() {
		this.enableSimulatorHands();
	}
	updateControllerPositions() {
		const deltaTime = this.timer.getDelta();
		const downKeys = this.downKeys;
		const idx = this.simulatorControllerState.currentControllerIndex;
		const localPos = this.simulatorControllerState.localControllerPositions[idx];
		if (!this.isLeftShiftMovementActive()) {
			vector3$1.set(Number(downKeys.has(D_CODE)) - Number(downKeys.has(A_CODE)), Number(downKeys.has(Q_CODE)) - Number(downKeys.has(E_CODE)), Number(downKeys.has(S_CODE)) - Number(downKeys.has(W_CODE))).multiplyScalar(deltaTime);
			this.limitMovementAtReachEdge(idx, localPos, vector3$1);
			localPos.add(vector3$1);
		}
		const gp = this.input.gamepadController;
		if (gp.userData.connected && !gp.menuActive && document.hasFocus()) {
			const [lx, ly] = gp.getAxes();
			const downVal = gp.getButtonValue(gp.bindings.getBinding("moveDown"));
			const upVal = gp.getButtonValue(gp.bindings.getBinding("moveUp"));
			vector3$1.set(lx, upVal - downVal, ly).multiplyScalar(deltaTime);
			this.limitMovementAtReachEdge(idx, localPos, vector3$1);
			localPos.add(vector3$1);
		}
		super.updateControllerPositions();
	}
	toggleControllerIndex() {
		this.hands.toggleHandedness();
	}
	onKeyDown(event) {
		super.onKeyDown(event);
		if (event.code == T_CODE) this.toggleControllerIndex();
		else if (event.code == SPACE_CODE) {
			const newSelectingState = !this.input.controllers[this.simulatorControllerState.currentControllerIndex].userData?.selected;
			if (this.simulatorControllerState.currentControllerIndex == 0) this.hands.setLeftHandPinching(newSelectingState);
			else this.hands.setRightHandPinching(newSelectingState);
		}
	}
};
//#endregion
//#region src/simulator/controlModes/SimulatorUserMode.ts
const WHEEL_LINE_HEIGHT = 16;
/** Meters a two-finger drag walks per screen height. */
const TOUCH_WALK_DISTANCE = 3;
function isTouch(event) {
	return !!event && "pointerType" in event && event.pointerType === "touch";
}
var SimulatorUserMode = class extends SimulatorControlMode {
	constructor(..._args) {
		super(..._args);
		this.touches = /* @__PURE__ */ new Map();
	}
	onModeActivated() {
		this.disableSimulatorHands();
		this.input.mouseController.connect();
	}
	onModeDeactivated() {
		this.resetTouches();
		this.input.mouseController.disconnect();
	}
	/**
	* In User mode, hands are hidden — switch to a hand-visible mode
	* before cycling so the change is visible.
	*/
	cycleHandPose(direction) {
		this.cycleSimulatorMode();
		super.cycleHandPose(direction);
	}
	onPointerDown(event) {
		if (isTouch(event)) {
			const startsGesture = this.touches.size === 0;
			this.touches.set(event.pointerId, {
				x: event.clientX,
				y: event.clientY
			});
			if (!startsGesture) return;
			this.primaryTouch = event.pointerId;
		}
		if (event.buttons & 1) {
			this.input.mouseController.updateMousePositionFromEvent(event);
			this.input.mouseController.callSelectStart();
		}
	}
	onPointerUp(event) {
		if (isTouch(event)) {
			this.touches.delete(event.pointerId);
			if (this.touches.size < 2) this.walking = void 0;
			if (this.touches.size > 0) {
				if (event.pointerId === this.primaryTouch) {
					this.primaryTouch = void 0;
					this.endSelection();
				}
				return;
			}
		}
		this.resetTouches();
		this.endSelection();
	}
	endSelection() {
		if (this.input.mouseController.userData.selected) this.input.mouseController.callSelectEnd();
	}
	resetTouches() {
		this.touches.clear();
		this.primaryTouch = void 0;
		this.walking = void 0;
	}
	onPointerMove(event) {
		if (isTouch(event)) {
			this.onTouchMove(event);
			return;
		}
		this.input.mouseController.updateMousePositionFromEvent(event);
		if (event.buttons & 2) this.rotateOnPointerMove(event, this.camera.quaternion);
	}
	/**
	* Touch has no right button or keys. A finger dragged from empty space
	* turns the view, and two fingers walk. A drag that starts on something
	* interactive stays with it.
	*/
	onTouchMove(event) {
		const last = this.touches.get(event.pointerId);
		if (!last) return;
		const movementX = event.clientX - last.x;
		const movementY = event.clientY - last.y;
		last.x = event.clientX;
		last.y = event.clientY;
		if (this.touches.size > 1) this.walking ??= (this.simulatorOptions?.twoFingerWalk.enabled ?? true) && this.primaryTouch !== void 0 && this.isSelectingNothing();
		if (this.walking) {
			const meters = TOUCH_WALK_DISTANCE / ((this.domElement?.clientHeight || window.innerHeight) * this.touches.size);
			this.applyYawRelativeMovement(movementX * meters, 0, movementY * meters, 1);
			return;
		}
		if (event.pointerId !== this.primaryTouch) return;
		this.input.mouseController.updateMousePositionFromEvent(event);
		if (this.isSelectingNothing()) this.rotateOnPointerMove({
			movementX,
			movementY
		}, this.camera.quaternion);
	}
	isSelectingNothing() {
		return this.interaction?.isSelectingNothing(this.input.mouseController) ?? false;
	}
	onWheel(event) {
		let deltaY = event.deltaY;
		if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) deltaY *= WHEEL_LINE_HEIGHT;
		else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) deltaY *= this.domElement?.clientHeight || window.innerHeight;
		if (deltaY === 0) return false;
		const mouseController = this.input.mouseController;
		mouseController.updateMousePositionFromEvent(event);
		if (!mouseController.userData.connected) return false;
		return this.interaction?.queueWheelIntent(mouseController, deltaY) ?? false;
	}
};
//#endregion
//#region src/simulator/controlModes/SimulatorEditorMode.ts
/**
* Identical to SimulatorUserMode for camera movement and click-raycast
* behavior (WASDQE navigation, plain left-click = raycast) -- it exists as
* its own SimulatorMode purely so an addon (e.g. a scene editor) can key
* off `simulatorMode === SimulatorMode.EDITOR` to decide whether to show
* its own UI, without changing how the user navigates or clicks.
*/
var SimulatorEditorMode = class extends SimulatorUserMode {};
//#endregion
//#region src/simulator/controlModes/SimulatorPoseMode.ts
var SimulatorPoseMode = class extends SimulatorControlMode {
	onModeActivated() {
		this.enableSimulatorHands();
	}
	onPointerMove(event) {
		if (event.buttons) this.rotateOnPointerMove(event, this.camera.quaternion);
	}
};
//#endregion
//#region src/simulator/SimulatorPointerLockController.ts
var SimulatorPointerLockController = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.type = "SimulatorPointerLockController";
		this.name = "Simulator Pointer Lock Controller";
		this.userData = {
			connected: false,
			selected: false
		};
		this.reticle = new Reticle();
	}
	static {
		this.dependencies = { camera: THREE.Camera };
	}
	init({ camera }) {
		this.camera = camera;
	}
	updatePose() {
		this.position.copy(this.camera.position);
		this.quaternion.copy(this.camera.quaternion);
		this.updateMatrixWorld();
	}
	update() {
		super.update();
		if (!this.userData.connected) return;
		this.updatePose();
	}
	callSelectStart() {
		this.dispatchEvent({
			type: "selectstart",
			target: this
		});
	}
	callSelectEnd() {
		this.dispatchEvent({
			type: "selectend",
			target: this
		});
	}
	connect() {
		this.dispatchEvent({
			type: "connected",
			target: this
		});
	}
	disconnect() {
		this.dispatchEvent({
			type: "disconnected",
			target: this
		});
	}
};
//#endregion
//#region src/simulator/controlModes/SimulatorPointerLockMode.ts
var SimulatorPointerLockMode = class extends SimulatorControlMode {
	constructor(..._args) {
		super(..._args);
		this.isPointerLocked = false;
		this.pointerLockController = new SimulatorPointerLockController();
		this.onPointerLockChange = () => {
			this.isPointerLocked = document.pointerLockElement === this.domElement;
		};
	}
	init(params) {
		super.init(params);
		this.pointerLockController.init({ camera: params.camera });
	}
	onModeActivated() {
		this.disableSimulatorHands();
		this.input.enableController(this.pointerLockController);
		document.addEventListener("pointerlockchange", this.onPointerLockChange);
	}
	onModeDeactivated() {
		this.input.disableController(this.pointerLockController);
		this.exitLock();
		document.removeEventListener("pointerlockchange", this.onPointerLockChange);
	}
	exitLock() {
		if (document.pointerLockElement === this.domElement) document.exitPointerLock();
	}
	onPointerDown(event) {
		if (!this.isPointerLocked && this.domElement) this.domElement.requestPointerLock();
		else if (this.isPointerLocked && event.buttons & 1) {
			this.pointerLockController.userData.selected = true;
			this.pointerLockController.callSelectStart();
		}
	}
	onPointerUp() {
		if (this.pointerLockController.userData.selected) {
			this.pointerLockController.userData.selected = false;
			this.pointerLockController.callSelectEnd();
		}
	}
	onPointerMove(event) {
		if (this.isPointerLocked) this.rotateOnPointerMove(event, this.camera.quaternion);
	}
};
//#endregion
//#region src/simulator/SimulatorControls.ts
function preventDefault(event) {
	event.preventDefault();
}
function isTextEntry(event) {
	return [...event.composedPath(), document.activeElement].some((target) => target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable));
}
function isIgnorablePointerCaptureError(error) {
	if (typeof error !== "object" || error === null || !("name" in error)) return false;
	return error.name === "NotFoundError" || error.name === "InvalidStateError";
}
var SimulatorControls = class {
	#enabled;
	get enabled() {
		return this.#enabled;
	}
	set enabled(value) {
		this.setEnabled(value);
	}
	/**
	* Create the simulator controls.
	* @param hands - The simulator hands manager.
	* @param setStereoRenderMode - A function to set the stereo mode.
	* @param userInterface - The simulator user interface manager.
	*/
	constructor(simulatorControllerState, hands, navMesh, setStereoRenderMode, userInterface) {
		this.simulatorControllerState = simulatorControllerState;
		this.hands = hands;
		this.navMesh = navMesh;
		this.userInterface = userInterface;
		this.pointerDown = false;
		this.downKeys = /* @__PURE__ */ new Set();
		this.simulatorMode = "User";
		this.previousTouchAction = "";
		this.claimsTouch = false;
		this.connected = false;
		this.initialized = false;
		this.#enabled = true;
		this.onPointerMove = (event) => {
			if (!this.enabled) return;
			if (this.pointerDown || event.buttons > 0 || this.renderer?.domElement && document.pointerLockElement === this.renderer.domElement) this.userInterface.notifyUserInteraction?.();
			this.simulatorModeControls.onPointerMove(event);
		};
		this.onPointerDown = (event) => {
			if (!this.enabled) return;
			this.userInterface.notifyUserInteraction?.();
			this.simulatorModeControls.onPointerDown(event);
			this.pointerDown = true;
			if (this.simulatorMode !== "PointerLock") this.capturePointer(event.pointerId);
		};
		this.onPointerUp = (event) => {
			if (!this.enabled) return;
			this.endPointerInteraction(event);
			this.releasePointerCapture(event.pointerId);
		};
		this.onPointerCancel = (event) => {
			this.endPointerInteraction(event);
			this.releasePointerCapture(event.pointerId);
		};
		this.onLostPointerCapture = (event) => {
			if (this.activePointerId === void 0 || event.pointerId !== this.activePointerId) return;
			this.activePointerId = void 0;
			this.endPointerInteraction(event);
		};
		this.onWheel = (event) => {
			if (!this.enabled) return;
			if (this.simulatorModeControls.onWheel(event)) {
				this.userInterface.notifyUserInteraction?.();
				event.preventDefault();
			}
		};
		this.onKeyDown = (event) => {
			if (!this.enabled) return;
			if (event.isComposing || isTextEntry(event)) {
				this.downKeys.clear();
				return;
			}
			if (event.metaKey || event.code === "MetaLeft" || event.code === "MetaRight") {
				this.downKeys.clear();
				return;
			}
			this.userInterface.notifyUserInteraction?.();
			this.downKeys.add(event.code);
			if (this.simulatorOptions?.modeToggle.enabled && event.code === this.simulatorOptions.modeToggle.toggleKey) this.setSimulatorMode(this.simulatorOptions.modeToggle.toggleOrder[this.simulatorMode]);
			this.simulatorModeControls.onKeyDown(event);
		};
		this.onKeyUp = (event) => {
			if (!this.enabled) return;
			this.downKeys.delete(event.code);
		};
		this.onBlur = () => {
			this.downKeys.clear();
			this.cancelPointerInteraction();
		};
		this.onFocusIn = (event) => {
			if (isTextEntry(event)) this.downKeys.clear();
		};
		this.onSetSimulatorMode = (event) => {
			if (event instanceof SetSimulatorModeEvent) this.setSimulatorMode(event.simulatorMode);
		};
		const toggleUserInterface = () => {
			this.userInterface.toggleInterfaceVisible();
		};
		const cycleSimulatorMode = () => {
			if (!this.simulatorOptions) return;
			this.setSimulatorMode(this.simulatorOptions.modeToggle.toggleOrder[this.simulatorMode]);
		};
		this.simulatorModes = {
			["User"]: new SimulatorUserMode(this.simulatorControllerState, this.downKeys, hands, navMesh, setStereoRenderMode, toggleUserInterface, cycleSimulatorMode),
			["Navigation"]: new SimulatorPoseMode(this.simulatorControllerState, this.downKeys, hands, navMesh, setStereoRenderMode, toggleUserInterface, cycleSimulatorMode),
			["Hands"]: new SimulatorControllerMode(this.simulatorControllerState, this.downKeys, hands, navMesh, setStereoRenderMode, toggleUserInterface, cycleSimulatorMode),
			["PointerLock"]: new SimulatorPointerLockMode(this.simulatorControllerState, this.downKeys, hands, navMesh, setStereoRenderMode, toggleUserInterface, cycleSimulatorMode),
			["Editor"]: new SimulatorEditorMode(this.simulatorControllerState, this.downKeys, hands, navMesh, setStereoRenderMode, toggleUserInterface, cycleSimulatorMode)
		};
		this.simulatorModeControls = this.simulatorModes[this.simulatorMode];
	}
	/**
	* Initialize the simulator controls.
	*/
	init({ camera, input, interaction, timer, renderer, simulatorOptions }) {
		for (const mode in this.simulatorModes) this.simulatorModes[mode].init({
			camera,
			input,
			interaction,
			timer,
			domElement: renderer.domElement,
			simulatorOptions
		});
		this.renderer = renderer;
		this.setSimulatorMode(simulatorOptions.defaultMode);
		this.simulatorControllerState.currentControllerIndex = simulatorOptions.defaultHand === 0 ? 0 : 1;
		this.simulatorOptions = simulatorOptions;
		this.initialized = true;
		this.connect();
	}
	connect() {
		if (this.connected) return;
		const domElement = this.renderer?.domElement;
		if (!domElement) throw new Error("SimulatorControls is not initialized.");
		document.addEventListener("keyup", this.onKeyUp);
		document.addEventListener("keydown", this.onKeyDown);
		document.addEventListener("focusin", this.onFocusIn);
		domElement.addEventListener("pointermove", this.onPointerMove);
		domElement.addEventListener("pointerdown", this.onPointerDown);
		domElement.addEventListener("pointerup", this.onPointerUp);
		domElement.addEventListener("pointercancel", this.onPointerCancel);
		domElement.addEventListener("lostpointercapture", this.onLostPointerCapture);
		domElement.addEventListener("wheel", this.onWheel, { passive: false });
		domElement.addEventListener("contextmenu", preventDefault);
		window.addEventListener("blur", this.onBlur);
		document.addEventListener("visibilitychange", this.onBlur);
		this.connected = true;
		this.syncTouchAction();
	}
	disconnect() {
		if (!this.connected) return;
		const domElement = this.renderer?.domElement;
		if (!domElement) {
			this.connected = false;
			return;
		}
		document.removeEventListener("keyup", this.onKeyUp);
		document.removeEventListener("keydown", this.onKeyDown);
		document.removeEventListener("focusin", this.onFocusIn);
		domElement.removeEventListener("pointermove", this.onPointerMove);
		domElement.removeEventListener("pointerdown", this.onPointerDown);
		domElement.removeEventListener("pointerup", this.onPointerUp);
		domElement.removeEventListener("pointercancel", this.onPointerCancel);
		domElement.removeEventListener("lostpointercapture", this.onLostPointerCapture);
		domElement.removeEventListener("wheel", this.onWheel);
		domElement.removeEventListener("contextmenu", preventDefault);
		window.removeEventListener("blur", this.onBlur);
		document.removeEventListener("visibilitychange", this.onBlur);
		this.connected = false;
		this.syncTouchAction();
		this.onBlur();
	}
	update() {
		this.simulatorModeControls.update();
	}
	setSimulatorMode(mode) {
		this.simulatorMode = mode;
		this.simulatorModeControls.onModeDeactivated();
		this.simulatorModeControls = this.simulatorModes[this.simulatorMode];
		this.simulatorModeControls.onModeActivated();
		if (this.simulatorSettingsPanelElement) this.simulatorSettingsPanelElement.simulatorMode = mode;
		this.userInterface.setSimulatorMode?.(mode);
	}
	setSimulatorSettingsPanelElement(element) {
		this.simulatorSettingsPanelElement?.removeEventListener("setSimulatorMode", this.onSetSimulatorMode);
		element.simulatorMode = this.simulatorMode;
		element.addEventListener("setSimulatorMode", this.onSetSimulatorMode);
		this.simulatorSettingsPanelElement = element;
	}
	dispose() {
		this.disconnect();
		if (this.initialized) {
			this.simulatorModeControls.onModeDeactivated();
			this.initialized = false;
		}
		this.simulatorSettingsPanelElement?.removeEventListener("setSimulatorMode", this.onSetSimulatorMode);
		this.simulatorSettingsPanelElement = void 0;
		this.simulatorOptions = void 0;
		this.setEnabled(false);
		this.renderer = void 0;
	}
	setEnabled(value) {
		if (value == this.#enabled) return;
		this.#enabled = value;
		if (!value) {
			this.downKeys.clear();
			this.cancelPointerInteraction();
		}
		this.syncTouchAction();
	}
	/**
	* Claims touch on the canvas while the controls handle input. Otherwise the
	* browser turns touch drags into panning and cancels them.
	*/
	syncTouchAction() {
		const domElement = this.renderer?.domElement;
		const claim = this.connected && this.#enabled;
		if (!domElement || claim === this.claimsTouch) return;
		if (claim) {
			this.previousTouchAction = domElement.style.touchAction;
			domElement.style.touchAction = "none";
		} else domElement.style.touchAction = this.previousTouchAction;
		this.claimsTouch = claim;
	}
	cancelPointerInteraction() {
		if (!this.pointerDown && this.activePointerId === void 0) return;
		this.endPointerInteraction(new MouseEvent("mouseup"));
		this.releasePointerCapture();
	}
	endPointerInteraction(event) {
		this.simulatorModeControls.onPointerUp(event);
		this.pointerDown = false;
	}
	capturePointer(pointerId) {
		if (!Number.isFinite(pointerId)) return;
		const domElement = this.renderer?.domElement;
		if (!domElement?.setPointerCapture) return;
		try {
			domElement.setPointerCapture(pointerId);
			this.activePointerId = pointerId;
		} catch (error) {
			if (!isIgnorablePointerCaptureError(error)) throw error;
		}
	}
	releasePointerCapture(pointerId = this.activePointerId) {
		if (pointerId === void 0) return;
		const domElement = this.renderer?.domElement;
		if (!domElement) return;
		if (pointerId === this.activePointerId) this.activePointerId = void 0;
		if (domElement.hasPointerCapture?.(pointerId)) domElement.releasePointerCapture(pointerId);
	}
};
//#endregion
//#region src/simulator/SimulatorDisplayFov.ts
/** Applies and restores a simulated display FOV across mono and stereo cameras. */
var SimulatorDisplayFov = class {
	constructor(mainCamera, stereoCameras, options) {
		this.mainCamera = mainCamera;
		this.stereoCameras = stereoCameras;
		this.options = options;
	}
	apply() {
		if (!(this.mainCamera instanceof THREE.PerspectiveCamera)) return;
		const diagonalFov = this.options.displayDiagonalFov;
		const aspect = this.mainCamera.aspect;
		if (diagonalFov === this.appliedDisplayDiagonalFov && (diagonalFov === void 0 || aspect === this.appliedDisplayAspect)) {
			this.syncStereoCameraProjection();
			return;
		}
		if (diagonalFov === void 0) {
			this.restore();
			this.syncStereoCameraProjection();
			return;
		}
		if (!Number.isFinite(diagonalFov) || diagonalFov <= 0 || diagonalFov >= 180) throw new RangeError(`Simulator displayDiagonalFov must be greater than 0 and less than 180 degrees.`);
		this.defaultCameraFov ??= this.mainCamera.fov;
		const aspectForDiagonal = aspect > 0 ? aspect : 1;
		const verticalTangent = Math.tan(THREE.MathUtils.degToRad(diagonalFov / 2)) / Math.hypot(aspectForDiagonal, 1);
		this.mainCamera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(verticalTangent));
		this.mainCamera.updateProjectionMatrix();
		this.appliedDisplayDiagonalFov = diagonalFov;
		this.appliedDisplayAspect = aspect;
		this.appliedCameraFov = this.mainCamera.fov;
		this.appliedCameraProjection = this.mainCamera.projectionMatrix.clone();
		this.syncStereoCameraProjection();
	}
	dispose() {
		this.restore();
	}
	syncStereoCameraProjection() {
		if (!(this.mainCamera instanceof THREE.PerspectiveCamera)) return;
		for (const camera of this.stereoCameras) {
			if (!(camera instanceof THREE.PerspectiveCamera)) continue;
			camera.fov = this.mainCamera.fov;
			camera.aspect = this.mainCamera.aspect;
			camera.near = this.mainCamera.near;
			camera.far = this.mainCamera.far;
			camera.zoom = this.mainCamera.zoom;
			camera.projectionMatrix.copy(this.mainCamera.projectionMatrix);
			camera.projectionMatrixInverse.copy(this.mainCamera.projectionMatrixInverse);
		}
	}
	restore() {
		const camera = this.mainCamera;
		const appliedCameraFov = this.appliedCameraFov;
		const appliedCameraProjection = this.appliedCameraProjection;
		const defaultCameraFov = this.defaultCameraFov;
		this.defaultCameraFov = void 0;
		this.appliedCameraFov = void 0;
		this.appliedCameraProjection = void 0;
		this.appliedDisplayDiagonalFov = void 0;
		this.appliedDisplayAspect = void 0;
		if (!(camera instanceof THREE.PerspectiveCamera) || defaultCameraFov === void 0 || appliedCameraFov === void 0 || appliedCameraProjection === void 0 || camera.fov !== appliedCameraFov || !camera.projectionMatrix.equals(appliedCameraProjection)) return;
		camera.fov = defaultCameraFov;
		camera.updateProjectionMatrix();
		this.syncStereoCameraProjection();
	}
};
//#endregion
//#region src/simulator/scene/SimulatorDepthMaterial.ts
var SimulatorDepthMaterial = class extends THREE.MeshBasicMaterial {
	onBeforeCompile(shader) {
		shader.vertexShader = shader.vertexShader.replace("#include <clipping_planes_pars_vertex>", ["#include <clipping_planes_pars_vertex>", "varying vec4 vViewCoordinates;"].join("\n")).replace("#include <project_vertex>", ["#include <project_vertex>", "vViewCoordinates = mvPosition;"].join("\n"));
		shader.fragmentShader = shader.fragmentShader.replace("#include <clipping_planes_pars_fragment>", ["#include <clipping_planes_pars_fragment>", "varying vec4 vViewCoordinates;"].join("\n")).replace("#include <dithering_fragment>", ["#include <dithering_fragment>", "gl_FragColor = vec4(-vViewCoordinates.z, 0.0, 0.0, 1.0);"].join("\n"));
	}
};
//#endregion
//#region src/simulator/scene/SimulatorDepthWebGLRenderer.ts
/**
* WebGL backend implementation for rendering and reading back Simulator depth buffers.
*/
var SimulatorDepthWebGLRenderer = class {
	constructor(renderer) {
		this.renderer = renderer;
		this.depthMaterial = new SimulatorDepthMaterial();
		this.depthBufferSlice = /* @__PURE__ */ new Float32Array();
	}
	readRenderTargetPixels(renderTarget, width, height, outputBuffer) {
		const context = this.renderer.getContext();
		context.bindBuffer(context.PIXEL_PACK_BUFFER, null);
		return this.renderer.readRenderTargetPixelsAsync(renderTarget, 0, 0, width, height, outputBuffer);
	}
	unpackDepthPixels(_readbackResult, width, height, outputBuffer) {
		if (this.depthBufferSlice.length !== width) this.depthBufferSlice = new Float32Array(width);
		for (let i = 0; i < height / 2; ++i) {
			const j = height - 1 - i;
			const iOffset = i * width;
			const jOffset = j * width;
			this.depthBufferSlice.set(outputBuffer.subarray(iOffset, iOffset + width));
			outputBuffer.copyWithin(iOffset, jOffset, jOffset + width);
			outputBuffer.set(this.depthBufferSlice, jOffset);
		}
	}
	dispose() {
		this.depthMaterial.dispose();
	}
};
//#endregion
//#region src/simulator/scene/SimulatorDepth.ts
var SimulatorDepth = class {
	constructor(simulatorScene) {
		this.simulatorScene = simulatorScene;
		this.publishToDepth = true;
		this.excludedObjects = [];
		this.excludedObjectSet = /* @__PURE__ */ new Set();
		this.depthWidth = 160;
		this.depthHeight = 160;
		this.tempClearColor = new THREE.Color();
		this.autoUpdateDepthCameraProjection = true;
		this.autoUpdateDepthCameraTransform = true;
		this.projectionMatrixArray = /* @__PURE__ */ new Float32Array(16);
		this.updateInFlight = false;
		this.disposed = false;
		this.resourcesDisposed = false;
		this.maxDepthAgeMs = 500;
		this.lastDepthPosition = new THREE.Vector3(NaN, NaN, NaN);
		this.lastDepthQuaternion = new THREE.Quaternion(NaN, NaN, NaN, NaN);
		this.lastSceneSignature = NaN;
		this.lastDepthUpdateMs = -Infinity;
		this.hashFloat = /* @__PURE__ */ new Float64Array(1);
		this.hashInts = new Int32Array(this.hashFloat.buffer);
	}
	get depthMaterial() {
		if (!this.depthRenderer) throw new Error("SimulatorDepth is not initialized.");
		return this.depthRenderer.depthMaterial;
	}
	get isInitialized() {
		return Boolean(this.depthRenderer) && !this.disposed;
	}
	setDepthFrameListener(listener) {
		this.depthFrameListener = listener;
	}
	setExcludedObjects(objects) {
		this.excludedObjects = [...objects];
		this.excludedObjectSet = new Set(objects);
	}
	invalidateCache() {
		this.lastDepthPosition.set(NaN, NaN, NaN);
		this.lastDepthQuaternion.set(NaN, NaN, NaN, NaN);
		this.lastSceneSignature = NaN;
		this.lastDepthUpdateMs = -Infinity;
	}
	/**
	* Initialize Simulator Depth.
	*/
	async init(renderer, camera, depth, options) {
		this.disposed = false;
		this.resourcesDisposed = false;
		this.renderer = renderer;
		this.camera = camera;
		this.depth = depth;
		this.publishToDepth = options?.publishToDepth ?? Boolean(depth);
		this.invalidateCache();
		if (this.camera instanceof THREE.PerspectiveCamera) this.depthCamera = new THREE.PerspectiveCamera();
		else if (this.camera instanceof THREE.OrthographicCamera) this.depthCamera = new THREE.OrthographicCamera();
		else throw new Error("Unknown camera type");
		this.depthCamera.copy(this.camera, false);
		this.createRenderTarget();
		if (isWebGPURenderer(this.renderer)) {
			const { SimulatorDepthWebGPURenderer } = await import("./SimulatorDepthWebGPURenderer.js");
			if (this.disposed) return;
			this.depthRenderer = new SimulatorDepthWebGPURenderer(this.renderer);
		} else this.depthRenderer = new SimulatorDepthWebGLRenderer(this.renderer);
	}
	createRenderTarget() {
		this.depthRenderTarget = new THREE.WebGLRenderTarget(this.depthWidth, this.depthHeight, {
			format: THREE.RedFormat,
			type: THREE.FloatType
		});
		this.depthBuffer = new Float32Array(this.depthWidth * this.depthHeight);
	}
	update() {
		if (this.disposed || !this.depthRenderer) return;
		this.updateDepthCamera();
		if (this.updateInFlight) return;
		if (!this.depthNeedsUpdate()) return;
		this.renderDepthScene();
		this.markDepthUpdated();
		this.updateInFlight = true;
		this.updateDepth().finally(() => {
			this.updateInFlight = false;
			if (this.disposed) this.disposeResources();
		});
	}
	/**
	* Whether the depth buffer would differ from the one already captured.
	*
	* @returns True when the camera moved, the scene moved, or the buffer has
	* gone stale.
	*/
	depthNeedsUpdate() {
		if (performance.now() - this.lastDepthUpdateMs >= this.maxDepthAgeMs) return true;
		if (!this.depthCamera.position.equals(this.lastDepthPosition) || !this.depthCamera.quaternion.equals(this.lastDepthQuaternion)) return true;
		return this.computeSceneSignature() !== this.lastSceneSignature;
	}
	/**
	* Cheap hash over the world transforms of everything the depth pass draws.
	*
	* Anything that moves, rotates, scales, or is shown or hidden changes the
	* hash, so a still camera in front of a moving object still refreshes. This
	* is arithmetic over a few hundred nodes, which is orders of magnitude
	* cheaper than the GPU stall a readback costs.
	*
	* @returns A hash of the scene's current visible transforms.
	*/
	computeSceneSignature() {
		let hash = 0;
		const visit = (object) => {
			if (this.excludedObjectSet.has(object)) return;
			hash = hash ^ (object.visible ? 2654435769 : 2246822507) | 0;
			if (!object.visible) return;
			const e = object.matrixWorld.elements;
			for (let i = 0; i < 16; i++) {
				this.hashFloat[0] = e[i];
				hash = Math.imul(hash ^ this.hashInts[0], 656542357) | 0;
				hash = Math.imul(hash ^ this.hashInts[1], 656542357) | 0;
			}
			for (const child of object.children) visit(child);
		};
		visit(this.simulatorScene);
		return hash;
	}
	markDepthUpdated() {
		this.lastDepthPosition.copy(this.depthCamera.position);
		this.lastDepthQuaternion.copy(this.depthCamera.quaternion);
		this.lastSceneSignature = this.computeSceneSignature();
		this.lastDepthUpdateMs = performance.now();
	}
	updateDepthCamera() {
		const renderingCamera = this.camera;
		const depthCamera = this.depthCamera;
		if (this.autoUpdateDepthCameraProjection) {
			depthCamera.projectionMatrix.copy(renderingCamera.projectionMatrix);
			depthCamera.projectionMatrixInverse.copy(renderingCamera.projectionMatrixInverse);
		}
		if (this.autoUpdateDepthCameraTransform) {
			renderingCamera.updateWorldMatrix(true, false);
			renderingCamera.matrixWorld.decompose(depthCamera.position, depthCamera.quaternion, depthCamera.scale);
			depthCamera.rotation.order = renderingCamera.rotation.order;
			depthCamera.matrix.copy(renderingCamera.matrixWorld);
			depthCamera.matrixWorld.copy(renderingCamera.matrixWorld);
			depthCamera.matrixWorldInverse.copy(renderingCamera.matrixWorld).invert();
		}
	}
	renderDepthScene() {
		const depthRenderer = this.depthRenderer;
		if (!depthRenderer) return;
		const originalRenderTarget = this.renderer.getRenderTarget();
		const originalClearColor = this.renderer.getClearColor(this.tempClearColor);
		const originalClearAlpha = this.renderer.getClearAlpha();
		const hiddenObjects = [];
		for (const object of this.excludedObjects) if (object.visible) {
			object.visible = false;
			hiddenObjects.push(object);
		}
		try {
			this.renderer.setRenderTarget(this.depthRenderTarget);
			this.renderer.setClearColor(0, 0);
			this.renderer.clear();
			this.simulatorScene.overrideMaterial = depthRenderer.depthMaterial;
			this.renderer.render(this.simulatorScene, this.depthCamera);
		} finally {
			this.simulatorScene.overrideMaterial = null;
			for (const object of hiddenObjects) object.visible = true;
			this.renderer.setClearColor(originalClearColor, originalClearAlpha);
			this.renderer.setRenderTarget(originalRenderTarget);
		}
	}
	async updateDepth() {
		const depthRenderer = this.depthRenderer;
		if (!depthRenderer) return;
		const projectionMatrix = this.depthCamera.projectionMatrix.clone();
		this.depthCamera.updateWorldMatrix(true, false);
		const cameraPosition = this.depthCamera.getWorldPosition(new THREE.Vector3());
		const cameraQuaternion = this.depthCamera.getWorldQuaternion(new THREE.Quaternion());
		const transform = this.publishToDepth && this.depth ? new XRRigidTransform(cameraPosition, cameraQuaternion) : void 0;
		const result = await depthRenderer.readRenderTargetPixels(this.depthRenderTarget, this.depthWidth, this.depthHeight, this.depthBuffer);
		if (this.disposed) return;
		depthRenderer.unpackDepthPixels(result, this.depthWidth, this.depthHeight, this.depthBuffer);
		projectionMatrix.toArray(this.projectionMatrixArray);
		if (this.publishToDepth && this.depth && transform) {
			const depthData = {
				width: this.depthWidth,
				height: this.depthHeight,
				data: this.depthBuffer.buffer,
				rawValueToMeters: 1,
				projectionMatrix: this.projectionMatrixArray,
				transform
			};
			this.depth.updateCPUDepthData(depthData, 0, "float32");
		}
		this.depthFrameListener?.({
			width: this.depthWidth,
			height: this.depthHeight,
			depthBuffer: this.depthBuffer,
			projectionMatrix: this.projectionMatrixArray,
			cameraPosition,
			cameraQuaternion,
			timestampMs: performance.now()
		});
	}
	dispose() {
		this.disposed = true;
		this.depthFrameListener = void 0;
		this.excludedObjects = [];
		this.excludedObjectSet.clear();
		this.invalidateCache();
		if (!this.updateInFlight) this.disposeResources();
	}
	disposeResources() {
		if (this.resourcesDisposed) return;
		this.resourcesDisposed = true;
		this.depthRenderTarget?.dispose();
		this.depthRenderer?.dispose();
		this.depthRenderer = void 0;
	}
};
//#endregion
//#region src/simulator/SimulatorXRHand.ts
var SimulatorXRHand = class {};
//#endregion
//#region src/simulator/SimulatorHands.ts
const DEFAULT_HAND_PROFILE_PATH = "https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0/dist/profiles/generic-hand/";
const vector3 = new THREE.Vector3();
const poseWristPosition = new THREE.Vector3();
const quaternion = new THREE.Quaternion();
const wristPosition = new THREE.Vector3();
const metacarpalPosition = new THREE.Vector3();
const desiredPalmPosition = new THREE.Vector3();
const constrainedPalmPosition = new THREE.Vector3();
const controllerWorldPosition = new THREE.Vector3();
const handOriginWorldPosition = new THREE.Vector3();
const inverseHandWorldMatrix = new THREE.Matrix4();
const ROTATION_JOINT_NAMES = HAND_JOINT_NAMES.filter((jointName) => !jointName.endsWith("-tip"));
function cloneHandPoseRotations(rotations) {
	const clonedRotations = {};
	for (const jointName of ROTATION_JOINT_NAMES) {
		const rotation = rotations[jointName];
		if (!rotation) continue;
		clonedRotations[jointName] = [
			rotation[0],
			rotation[1],
			rotation[2]
		];
	}
	return clonedRotations;
}
function lerpHandPoseRotations(currentRotations, targetRotations, lerpSpeed) {
	for (const jointName of ROTATION_JOINT_NAMES) {
		const currentRotation = currentRotations[jointName] ?? (currentRotations[jointName] = [
			0,
			0,
			0
		]);
		const targetRotation = targetRotations[jointName] ?? [
			0,
			0,
			0
		];
		currentRotation[0] += (targetRotation[0] - currentRotation[0]) * lerpSpeed;
		currentRotation[1] += (targetRotation[1] - currentRotation[1]) * lerpSpeed;
		currentRotation[2] += (targetRotation[2] - currentRotation[2]) * lerpSpeed;
	}
}
function applyHandJoints(bones, joints) {
	poseWristPosition.fromArray(joints[0].t);
	for (let i = 0; i < bones.length; i++) {
		const bone = bones[i];
		const jointData = joints[i];
		if (!bone || !jointData) continue;
		bone.position.fromArray(jointData.t).sub(poseWristPosition);
		bone.quaternion.fromArray(jointData.r);
		bone.scale.fromArray([
			1,
			1,
			1
		]);
	}
}
function lerpHandJoints(bones, joints, lerpSpeed) {
	poseWristPosition.fromArray(joints[0].t);
	for (let i = 0; i < bones.length; i++) {
		const bone = bones[i];
		const targetJoint = joints[i];
		if (!bone || !targetJoint) continue;
		vector3.fromArray(targetJoint.t).sub(poseWristPosition);
		quaternion.fromArray(targetJoint.r);
		bone.position.lerp(vector3, lerpSpeed);
		bone.quaternion.slerp(quaternion, lerpSpeed);
	}
}
var SimulatorHands = class {
	constructor(simulatorControllerState, simulatorScene) {
		this.simulatorControllerState = simulatorControllerState;
		this.simulatorScene = simulatorScene;
		this.leftController = new THREE.Object3D();
		this.rightController = new THREE.Object3D();
		this.leftHandBones = [];
		this.rightHandBones = [];
		this.leftHandPose = "relaxed";
		this.rightHandPose = "relaxed";
		this.leftHandAtMaxRange = false;
		this.rightHandAtMaxRange = false;
		this.leftHandCurrentRotations = cloneHandPoseRotations(SIMULATOR_HAND_POSE_ROTATIONS["relaxed"]);
		this.rightHandCurrentRotations = cloneHandPoseRotations(SIMULATOR_HAND_POSE_ROTATIONS["relaxed"]);
		this.leftHandTargetRotations = cloneHandPoseRotations(SIMULATOR_HAND_POSE_ROTATIONS["relaxed"]);
		this.rightHandTargetRotations = cloneHandPoseRotations(SIMULATOR_HAND_POSE_ROTATIONS["relaxed"]);
		this.lerpSpeed = .1;
		this.leftXRHand = new SimulatorXRHand();
		this.rightXRHand = new SimulatorXRHand();
		this.onHandPoseChangeRequest = (event) => {
			if (event.type != SimulatorHandPoseChangeRequestEvent.type) return;
			const handPoseChangeEvent = event;
			if (this.simulatorControllerState.currentControllerIndex === 0) this.setLeftHandLerpPose(handPoseChangeEvent.pose);
			else this.setRightHandLerpPose(handPoseChangeEvent.pose);
		};
		this.leftController.visible = false;
		this.rightController.visible = false;
	}
	/**
	* Initialize Simulator Hands.
	*/
	async init({ input, physics, camera, simulatorOptions }) {
		this.input = input;
		this.physics = physics;
		this.camera = camera;
		this.simulatorOptions = simulatorOptions;
		await this.loadMeshes();
		this.simulatorScene.add(this.leftController);
		this.simulatorScene.add(this.rightController);
	}
	loadMeshes() {
		this.loader = new GLTFLoader();
		this.loader.setPath(DEFAULT_HAND_PROFILE_PATH);
		return Promise.all([this.loadHandMesh("left.glb", 0), this.loadHandMesh("right.glb", 1)]);
	}
	loadHandMesh(path, handedness) {
		return new Promise((resolve, reject) => {
			this.loader.load(path, (gltf) => {
				const isLeft = handedness === 0;
				const handednessName = isLeft ? "left" : "right";
				const bones = isLeft ? this.leftHandBones : this.rightHandBones;
				bones.length = 0;
				if (isLeft) {
					this.leftHand = gltf.scene;
					this.leftController.add(this.leftHand);
				} else {
					this.rightHand = gltf.scene;
					this.rightController.add(this.rightHand);
				}
				HAND_JOINT_NAMES.forEach((jointName) => {
					const bone = gltf.scene.getObjectByName(jointName);
					bones.push(bone);
					if (!bone) console.warn(`Couldn't find ${jointName} in ${handednessName} hand mesh`);
				});
				applyHandJoints(bones, resolveSimulatorHandPoseRotations(handedness, isLeft ? this.leftHandCurrentRotations : this.rightHandCurrentRotations));
				this.syncHandJoints();
				this.input.hands[isLeft ? 0 : 1]?.dispatchEvent?.({
					type: "connected",
					data: {
						hand: isLeft ? this.leftXRHand : this.rightXRHand,
						handedness: handednessName
					}
				});
				resolve();
			}, () => {}, (error) => reject(error));
		});
	}
	setLeftHandLerpPose(pose) {
		if (this.leftHandPose !== "pinching" && pose === "pinching") this.input.dispatchEvent({
			type: "selectstart",
			target: this.input.controllers[0],
			data: { handedness: "left" }
		});
		else if (this.leftHandPose === "pinching" && pose !== "pinching") this.input.dispatchEvent({
			type: "selectend",
			target: this.input.controllers[0],
			data: { handedness: "left" }
		});
		this.leftHandPose = pose;
		this.leftHandRawTargetJoints = void 0;
		this.leftHandTargetRotations = cloneHandPoseRotations(SIMULATOR_HAND_POSE_ROTATIONS[pose]);
		this.updateHandPosePanel();
	}
	setRightHandLerpPose(pose) {
		if (this.rightHandPose !== "pinching" && pose === "pinching") this.input.dispatchEvent({
			type: "selectstart",
			target: this.input.controllers[1],
			data: { handedness: "right" }
		});
		else if (this.rightHandPose === "pinching" && pose !== "pinching") this.input.dispatchEvent({
			type: "selectend",
			target: this.input.controllers[1],
			data: { handedness: "right" }
		});
		this.rightHandPose = pose;
		this.rightHandRawTargetJoints = void 0;
		this.rightHandTargetRotations = cloneHandPoseRotations(SIMULATOR_HAND_POSE_ROTATIONS[pose]);
		this.updateHandPosePanel();
	}
	/** Applies semantic biomechanical rotations from SimulatorHandPoseRotations. */
	setLeftHandRotations(rotations, applyConstraints = false) {
		if (this.leftHandPose === "pinching") this.input.dispatchEvent({
			type: "selectend",
			target: this.input.controllers[0],
			data: { handedness: "left" }
		});
		this.leftHandPose = void 0;
		this.leftHandRawTargetJoints = void 0;
		this.leftHandTargetRotations = cloneHandPoseRotations(applyConstraints ? applySimulatorHandPoseRotationConstraints(rotations) : rotations);
		this.updateHandPosePanel();
	}
	/** Applies semantic biomechanical rotations from SimulatorHandPoseRotations. */
	setRightHandRotations(rotations, applyConstraints = false) {
		if (this.rightHandPose === "pinching") this.input.dispatchEvent({
			type: "selectend",
			target: this.input.controllers[1],
			data: { handedness: "right" }
		});
		this.rightHandPose = void 0;
		this.rightHandRawTargetJoints = void 0;
		this.rightHandTargetRotations = cloneHandPoseRotations(applyConstraints ? applySimulatorHandPoseRotationConstraints(rotations) : rotations);
		this.updateHandPosePanel();
	}
	setLeftHandJoints(joints) {
		if (this.leftHandPose === "pinching") this.input.dispatchEvent({
			type: "selectend",
			target: this.input.controllers[0],
			data: { handedness: "left" }
		});
		this.leftHandPose = void 0;
		this.leftHandRawTargetJoints = joints;
		applyHandJoints(this.leftHandBones, joints);
	}
	setRightHandJoints(joints) {
		if (this.rightHandPose === "pinching") this.input.dispatchEvent({
			type: "selectend",
			target: this.input.controllers[1],
			data: { handedness: "right" }
		});
		this.rightHandPose = void 0;
		this.rightHandRawTargetJoints = joints;
		applyHandJoints(this.rightHandBones, joints);
	}
	update() {
		this.lerpLeftHandPose();
		this.lerpRightHandPose();
		this.constrainHand(0, this.leftController, this.leftHand);
		this.constrainHand(1, this.rightController, this.rightHand);
		this.syncHandJoints();
	}
	constrainHand(index, controller, hand) {
		if (!this.physics) return;
		controller.updateWorldMatrix(true, true);
		const wrist = hand?.getObjectByName("wrist");
		const metacarpal = hand?.getObjectByName("middle-finger-metacarpal");
		if (wrist && metacarpal) {
			wrist.getWorldPosition(wristPosition);
			metacarpal.getWorldPosition(metacarpalPosition);
			desiredPalmPosition.lerpVectors(wristPosition, metacarpalPosition, .5);
		} else controller.getWorldPosition(desiredPalmPosition);
		constrainedPalmPosition.copy(desiredPalmPosition);
		if (this.camera && this.simulatorOptions) {
			const origin = index === 0 ? this.simulatorOptions.leftHandOrigin : this.simulatorOptions.rightHandOrigin;
			handOriginWorldPosition.set(origin.x, origin.y, origin.z).applyMatrix4(this.camera.matrixWorld);
		}
		this.physics.constrainHand(index, constrainedPalmPosition, controller.visible, this.camera && this.simulatorOptions ? handOriginWorldPosition : void 0);
		if (!controller.visible) return;
		controller.getWorldPosition(controllerWorldPosition);
		controllerWorldPosition.add(constrainedPalmPosition.sub(desiredPalmPosition));
		if (controller.parent) controller.parent.worldToLocal(controllerWorldPosition);
		controller.position.copy(controllerWorldPosition);
		controller.updateWorldMatrix(true, true);
	}
	lerpLeftHandPose() {
		if (this.leftHandRawTargetJoints) {
			lerpHandJoints(this.leftHandBones, this.leftHandRawTargetJoints, this.lerpSpeed);
			return;
		}
		lerpHandPoseRotations(this.leftHandCurrentRotations, this.leftHandTargetRotations, this.lerpSpeed);
		applyHandJoints(this.leftHandBones, resolveSimulatorHandPoseRotations(0, this.leftHandCurrentRotations));
	}
	lerpRightHandPose() {
		if (this.rightHandRawTargetJoints) {
			lerpHandJoints(this.rightHandBones, this.rightHandRawTargetJoints, this.lerpSpeed);
			return;
		}
		lerpHandPoseRotations(this.rightHandCurrentRotations, this.rightHandTargetRotations, this.lerpSpeed);
		applyHandJoints(this.rightHandBones, resolveSimulatorHandPoseRotations(1, this.rightHandCurrentRotations));
	}
	syncHandJoints() {
		const hands = this.input.hands;
		const leftHand = hands[0];
		if (leftHand) this.syncXRHandJoints(leftHand, this.leftController, this.leftHandBones);
		const rightHand = hands[1];
		if (rightHand) this.syncXRHandJoints(rightHand, this.rightController, this.rightHandBones);
	}
	syncXRHandJoints(hand, controller, bones) {
		controller.updateWorldMatrix(true, true);
		hand.position.set(0, 0, 0);
		hand.quaternion.identity();
		hand.scale.setScalar(1);
		hand.updateMatrix();
		hand.updateWorldMatrix(true, false);
		inverseHandWorldMatrix.copy(hand.matrixWorld).invert();
		for (let i = 0; i < HAND_JOINT_NAMES.length; i++) {
			const jointName = HAND_JOINT_NAMES[i];
			let joint = hand.joints[jointName];
			if (!joint) {
				joint = new THREE.Group();
				joint.matrixAutoUpdate = false;
				hand.joints[jointName] = joint;
				hand.add(joint);
			}
			const bone = bones[i];
			joint.visible = bone !== void 0;
			if (!bone) continue;
			joint.matrix.multiplyMatrices(inverseHandWorldMatrix, bone.matrixWorld);
			joint.matrix.decompose(joint.position, joint.quaternion, joint.scale);
			joint.matrixWorldNeedsUpdate = true;
		}
		hand.updateWorldMatrix(false, true);
	}
	setLeftHandPinching(pinching = true) {
		this.setLeftHandLerpPose(pinching ? "pinching" : "relaxed");
	}
	setRightHandPinching(pinching = true) {
		this.setRightHandLerpPose(pinching ? "pinching" : "relaxed");
	}
	showHands() {
		this.leftController.visible = true;
		this.rightController.visible = true;
		if (this.input?.hands) {
			for (const hand of this.input.hands) if (hand) hand.visible = true;
		}
		this.updateHandPosePanel();
	}
	hideHands() {
		this.leftController.visible = false;
		this.rightController.visible = false;
		if (this.input?.hands) {
			for (const hand of this.input.hands) if (hand) hand.visible = false;
		}
		this.updateHandPosePanel();
	}
	updateHandPosePanel() {
		if (!this.handPosePanelElement) return;
		if (this.simulatorControllerState.currentControllerIndex === 0) {
			this.handPosePanelElement.visible = this.leftController.visible;
			this.handPosePanelElement.handPose = this.leftHandPose;
		} else {
			this.handPosePanelElement.visible = this.rightController.visible;
			this.handPosePanelElement.handPose = this.rightHandPose;
		}
	}
	setHandPosePanelElement(element) {
		if (this.handPosePanelElement) this.handPosePanelElement.removeEventListener(SimulatorHandPoseChangeRequestEvent.type, this.onHandPoseChangeRequest);
		element.addEventListener(SimulatorHandPoseChangeRequestEvent.type, this.onHandPoseChangeRequest);
		this.handPosePanelElement = element;
		this.updateHandPosePanel();
	}
	dispose() {
		this.handPosePanelElement?.removeEventListener(SimulatorHandPoseChangeRequestEvent.type, this.onHandPoseChangeRequest);
		this.handPosePanelElement = void 0;
		this.onHandednessChanged = void 0;
		this.hideHands();
		if (this.input?.hands) {
			for (const hand of this.input.hands) {
				if (!hand?.joints) continue;
				for (const joint of Object.values(hand.joints)) if (joint) joint.visible = false;
			}
			this.input.hands[0]?.dispatchEvent?.({
				type: "disconnected",
				data: {
					hand: this.leftXRHand,
					handedness: "left"
				}
			});
			this.input.hands[1]?.dispatchEvent?.({
				type: "disconnected",
				data: {
					hand: this.rightXRHand,
					handedness: "right"
				}
			});
		}
		disposeObjectChildren(this.leftController);
		disposeObjectChildren(this.rightController);
		this.leftController.removeFromParent();
		this.rightController.removeFromParent();
		this.leftHand = void 0;
		this.rightHand = void 0;
		this.leftHandBones.length = 0;
		this.rightHandBones.length = 0;
		this.physics = void 0;
		this.camera = void 0;
		this.simulatorOptions = void 0;
	}
	toggleHandedness() {
		this.simulatorControllerState.currentControllerIndex = (this.simulatorControllerState.currentControllerIndex + 1) % 2;
		this.updateHandPosePanel();
		this.onHandednessChanged?.(this.simulatorControllerState.currentControllerIndex === 0 ? "left" : "right");
	}
};
//#endregion
//#region src/simulator/SimulatorInterface.ts
function loadSimulatorElements() {
	return import("./SimulatorElements.js");
}
/** Standard gamepad button names for display. */
const BUTTON_NAMES = {
	0: "A",
	1: "B",
	2: "X",
	3: "Y",
	4: "LB",
	5: "RB",
	6: "LT",
	7: "RT",
	8: "Back",
	9: "Start",
	10: "L3",
	11: "R3",
	12: "D-Up",
	13: "D-Down",
	14: "D-Left",
	15: "D-Right"
};
function btnName(index) {
	return BUTTON_NAMES[index] ?? `Btn ${index}`;
}
/** Whether the primary pointer is a finger. */
function isTouchscreen() {
	return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}
/** Whether any pointer is a finger, including on a mouse-first laptop. */
function hasTouchscreen() {
	return typeof matchMedia === "function" && matchMedia("(any-pointer: coarse)").matches || typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
}
/** Hands mode moves the hand rather than the camera, so the stick can't walk. */
const TOUCH_JOYSTICK_HIDDEN_MODES = ["Hands"];
var SimulatorInterface = class {
	constructor(simulatorElementsLoader = loadSimulatorElements) {
		this.simulatorElementsLoader = simulatorElementsLoader;
		this.elements = [];
		this.interfaceVisible = true;
		this.touchJoystickWanted = false;
		this.touchSeen = false;
		this.simulatorMode = "User";
		this.hasUserInteracted = false;
		this.onFirstTouch = (event) => {
			if (event.pointerType !== "touch") return;
			document.removeEventListener("pointerdown", this.onFirstTouch, { capture: true });
			this.touchSeen = true;
			this.syncTouchJoystick();
		};
		this.onGamepadConnected = () => {
			const gp = this.gamepadController;
			if (!gp || gp.hasShownToast) return;
			gp.hasShownToast = true;
			this.showGamepadToast(gp);
		};
	}
	/**
	* Initialize the simulator interface.
	*/
	async init(simulatorOptions, simulatorControls, simulatorHands, input, setEnvironment, handPhysicsAvailable = false, lighting, planeTracking) {
		this.lighting = lighting;
		this.planeTracking = planeTracking;
		this.simulatorOptions = simulatorOptions;
		this.hasUserInteracted = false;
		this.clearOverlayTimers();
		if (!await this.ensureElementsAvailable()) return;
		if (setEnvironment) this.createSimulatorSettingsPanel(simulatorOptions, simulatorControls, setEnvironment, handPhysicsAvailable, lighting, planeTracking);
		this.showGeminiLivePanel(simulatorOptions);
		this.createHandPosePanel(simulatorOptions, simulatorHands);
		this.createTouchJoystick(simulatorOptions, simulatorControls);
		this.createOverlayInstructions(simulatorOptions, simulatorControls.simulatorMode);
		this.simulatorHands = simulatorHands;
		simulatorHands.onHandednessChanged = (handedness) => {
			this._ensureGamepadToast().flash(`Active Hand: ${handedness === "left" ? "Left" : "Right"}`);
		};
		if (simulatorOptions.instructions.showAutomatically) this.showInstructions(simulatorOptions);
		if (input) this._initGamepadUI(input);
	}
	ensureElementsAvailable() {
		this.elementsAvailable ??= this.simulatorElementsLoader().then(() => true).catch((error) => {
			console.info("The simulator interface was not shown because Lit is not available. Add \"lit\" and \"lit/\" to the import map to enable it.", error);
			return false;
		});
		return this.elementsAvailable;
	}
	createSimulatorSettingsPanel(simulatorOptions, simulatorControls, setEnvironment, handPhysicsAvailable, lighting, planeTracking) {
		if (simulatorOptions.simulatorSettingsPanel.enabled) {
			const settingsElement = document.createElement(simulatorOptions.simulatorSettingsPanel.element);
			settingsElement.environments = simulatorOptions.environments;
			settingsElement.activeEnvironmentIndex = simulatorOptions.activeEnvironmentIndex;
			settingsElement.instructionsEnabled = simulatorOptions.instructions.enabled;
			settingsElement.handPhysicsAvailable = handPhysicsAvailable;
			settingsElement.handPhysicsEnabled = simulatorOptions.handPhysics.enabled;
			settingsElement.touchJoystickAvailable = simulatorOptions.touchJoystick.enabled && hasTouchscreen();
			settingsElement.touchJoystickEnabled = settingsElement.touchJoystickAvailable;
			settingsElement.twoFingerWalkAvailable = hasTouchscreen() && simulatorOptions.twoFingerWalk.enabled;
			settingsElement.twoFingerWalkEnabled = settingsElement.twoFingerWalkAvailable;
			this.settingsElement = settingsElement;
			this.syncLightingState();
			this.syncPlaneTrackingState();
			document.body.appendChild(settingsElement);
			simulatorControls.setSimulatorSettingsPanelElement(settingsElement);
			settingsElement.addEventListener(SetSimulatorEnvironmentEvent.type, (event) => {
				if (event instanceof SetSimulatorEnvironmentEvent) {
					const environment = simulatorOptions.environments[event.environmentIndex];
					if (!environment) {
						console.error(`Simulator environment index ${event.environmentIndex} does not exist.`);
						return;
					}
					setEnvironment(environment).catch((error) => {
						console.error("Failed to switch simulator environment.", error);
					});
				}
			});
			settingsElement.addEventListener(SetSimulatorDayNightEvent.type, (event) => {
				if (event instanceof SetSimulatorDayNightEvent && lighting) Promise.resolve(lighting.setEnabled(event.enabled)).then(() => {
					this.syncLightingState();
				});
			});
			settingsElement.addEventListener(SetSimulatorTimeOfDayEvent.type, (event) => {
				if (event instanceof SetSimulatorTimeOfDayEvent) lighting?.setTimeOfDay(event.timeOfDay);
			});
			settingsElement.addEventListener(ShowSimulatorInstructionsEvent.type, (event) => {
				const mode = event instanceof ShowSimulatorInstructionsEvent ? event.simulatorMode : void 0;
				this.showInstructions(simulatorOptions, mode);
			});
			settingsElement.addEventListener(SetSimulatorHandPhysicsEvent.type, (event) => {
				if (event instanceof SetSimulatorHandPhysicsEvent) simulatorOptions.handPhysics.enabled = event.enabled;
			});
			settingsElement.addEventListener(SetSimulatorTouchJoystickEvent.type, (event) => {
				if (event instanceof SetSimulatorTouchJoystickEvent) {
					this.touchJoystickWanted = event.enabled;
					this.syncTouchJoystick();
				}
			});
			settingsElement.addEventListener(SetSimulatorTwoFingerWalkEvent.type, (event) => {
				if (event instanceof SetSimulatorTwoFingerWalkEvent) {
					simulatorOptions.twoFingerWalk.enabled = event.enabled;
					if (this.overlayInstructionsElement) this.overlayInstructionsElement.twoFingerWalk = event.enabled;
				}
			});
			settingsElement.addEventListener(SetSimulatorPlaneTrackingModeEvent.type, (event) => {
				if (event instanceof SetSimulatorPlaneTrackingModeEvent && planeTracking) Promise.resolve(planeTracking.setMode(event.mode)).then(() => {
					this.syncPlaneTrackingState();
				}).catch((error) => {
					console.error("Failed to change simulator plane tracking mode.", error);
					this.syncPlaneTrackingState();
				});
			});
			this.elements.push(settingsElement);
		}
	}
	/**
	* Re-reads the day/night lighting binding into the settings panel. Called
	* after environment switches (the environment may declare lighting or not),
	* after enable/disable, and after API-driven changes so the slider can
	* never show a time of day the simulator is not actually at.
	*/
	syncLightingState() {
		const element = this.settingsElement;
		const lighting = this.lighting;
		if (!element || !lighting) return;
		element.dayNightAvailable = lighting.isAvailable();
		element.dayNightEnabled = lighting.isEnabled();
		element.timeOfDay = lighting.getTimeOfDay();
	}
	/**
	* Re-reads the plane tracking binding into the settings panel after mode or
	* environment changes.
	*/
	syncPlaneTrackingState() {
		const element = this.settingsElement;
		const planeTracking = this.planeTracking;
		if (!element || !planeTracking) return;
		element.planeTrackingAvailable = planeTracking.isAvailable();
		element.planeTrackingMode = planeTracking.getMode();
	}
	showInstructions(simulatorOptions, simulatorMode) {
		if (simulatorOptions.instructions.enabled) {
			if (document.querySelector(simulatorOptions.instructions.element)) return;
			const element = document.createElement(simulatorOptions.instructions.element);
			element.customInstructions = simulatorOptions.instructions.customInstructions;
			element.simulatorMode = simulatorMode;
			document.body.appendChild(element);
			this.elements.push(element);
		}
	}
	showGeminiLivePanel(simulatorOptions) {
		if (simulatorOptions.geminiLivePanel.enabled) {
			const element = document.createElement(simulatorOptions.geminiLivePanel.element);
			document.body.appendChild(element);
			this.elements.push(element);
		}
	}
	createHandPosePanel(simulatorOptions, simulatorHands) {
		if (simulatorOptions.handPosePanel.enabled) {
			const handsPanelElement = document.createElement(simulatorOptions.handPosePanel.element);
			document.body.appendChild(handsPanelElement);
			simulatorHands.setHandPosePanelElement(handsPanelElement);
			this.elements.push(handsPanelElement);
		}
	}
	createTouchJoystick(simulatorOptions, simulatorControls) {
		this.simulatorControls = simulatorControls;
		this.simulatorMode = simulatorControls.simulatorMode;
		this.touchJoystickWanted = simulatorOptions.touchJoystick.enabled && hasTouchscreen();
		this.touchSeen = isTouchscreen();
		if (this.touchJoystickWanted && !this.touchSeen) document.addEventListener("pointerdown", this.onFirstTouch, { capture: true });
		this.syncTouchJoystick();
	}
	/** Shows the joystick only where it can walk, and keeps the hint in step. */
	syncTouchJoystick() {
		const shown = this.touchJoystickWanted && this.touchSeen && !TOUCH_JOYSTICK_HIDDEN_MODES.includes(this.simulatorMode);
		if (this.overlayInstructionsElement) this.overlayInstructionsElement.touchJoystick = shown;
		if (!shown) {
			this.touchJoystickElement?.remove();
			this.touchJoystickElement = void 0;
			return;
		}
		if (this.touchJoystickElement || !this.simulatorOptions) return;
		const joystick = document.createElement(this.simulatorOptions.touchJoystick.element);
		joystick.axes = this.simulatorControls.simulatorControllerState.touchJoystick;
		if (!this.interfaceVisible) joystick.style.display = "none";
		document.body.appendChild(joystick);
		this.elements.push(joystick);
		this.touchJoystickElement = joystick;
	}
	createOverlayInstructions(simulatorOptions, simulatorMode) {
		if (simulatorOptions.instructions.enabled && simulatorOptions.instructions.overlayEnabled) {
			this.overlayInstructionsElement?.remove();
			const element = document.createElement(simulatorOptions.instructions.overlayElement);
			element.simulatorMode = simulatorMode;
			element.touchJoystick = !!this.touchJoystickElement;
			element.twoFingerWalk = simulatorOptions.twoFingerWalk.enabled;
			element.visible = false;
			document.body.appendChild(element);
			this.overlayInstructionsElement = element;
			this.elements.push(element);
		}
	}
	/**
	* Starts the 5-second idle timer after the simulator finishes initializing.
	* If no user interaction occurs before the timer expires, the overlay
	* instructions fade in.
	*/
	startOverlayInstructionsTimer(simulatorOptions = this.simulatorOptions, simulatorMode) {
		if (!simulatorOptions?.instructions.enabled || !simulatorOptions.instructions.overlayEnabled || this.hasUserInteracted) return;
		this.simulatorOptions = simulatorOptions;
		if (simulatorMode && this.overlayInstructionsElement) this.overlayInstructionsElement.simulatorMode = simulatorMode;
		this.clearOverlayTimers();
		this.overlayFadeInTimer = setTimeout(() => {
			this.overlayFadeInTimer = void 0;
			if (!this.hasUserInteracted && this.overlayInstructionsElement) this.overlayInstructionsElement.visible = true;
		}, simulatorOptions.instructions.fadeInDelayMs);
	}
	/**
	* Notifies the interface that the user has interacted with the simulator.
	* Cancels the fade-in timer if the overlay has not yet appeared, or fades
	* the overlay out immediately.
	*/
	notifyUserInteraction() {
		if (this.hasUserInteracted) return;
		this.hasUserInteracted = true;
		if (this.overlayFadeInTimer !== void 0) {
			clearTimeout(this.overlayFadeInTimer);
			this.overlayFadeInTimer = void 0;
			this.overlayInstructionsElement?.remove();
			this.overlayInstructionsElement = void 0;
			return;
		}
		if (this.overlayInstructionsElement) {
			this.overlayInstructionsElement.visible = false;
			this.overlayRemoveTimer = setTimeout(() => {
				this.overlayRemoveTimer = void 0;
				this.overlayInstructionsElement?.remove();
				this.overlayInstructionsElement = void 0;
			}, 500);
		}
	}
	setSimulatorMode(mode) {
		if (this.overlayInstructionsElement) this.overlayInstructionsElement.simulatorMode = mode;
		this.simulatorMode = mode;
		this.syncTouchJoystick();
	}
	clearOverlayTimers() {
		if (this.overlayFadeInTimer !== void 0) {
			clearTimeout(this.overlayFadeInTimer);
			this.overlayFadeInTimer = void 0;
		}
		if (this.overlayRemoveTimer !== void 0) {
			clearTimeout(this.overlayRemoveTimer);
			this.overlayRemoveTimer = void 0;
		}
	}
	hideUiElements() {
		this.elements = this.elements.filter((el) => el.isConnected);
		for (const element of this.elements) element.style.display = "none";
		this.interfaceVisible = false;
	}
	showUiElements() {
		this.elements = this.elements.filter((el) => el.isConnected);
		for (const element of this.elements) element.style.display = "";
		this.interfaceVisible = true;
	}
	/** Returns whether the simulator overlay UI elements are currently visible. */
	getInterfaceVisible() {
		return this.interfaceVisible;
	}
	toggleInterfaceVisible() {
		if (this.interfaceVisible) this.hideUiElements();
		else this.showUiElements();
	}
	_initGamepadUI(input) {
		const gp = input.gamepadController;
		this.gamepadController?.removeEventListener("connected", this.onGamepadConnected);
		this.gamepadController = gp;
		gp.addEventListener("connected", this.onGamepadConnected);
		gp.onOpenSettings = () => this.toggleGamepadSettings(gp);
	}
	dispose() {
		this.clearOverlayTimers();
		this.overlayInstructionsElement?.remove();
		this.overlayInstructionsElement = void 0;
		this.touchJoystickElement = void 0;
		document.removeEventListener("pointerdown", this.onFirstTouch, { capture: true });
		this.simulatorControls = void 0;
		this.simulatorOptions = void 0;
		this.settingsElement = void 0;
		this.lighting = void 0;
		this.planeTracking = void 0;
		this.hasUserInteracted = false;
		if (this.gamepadController) {
			this.gamepadController.removeEventListener("connected", this.onGamepadConnected);
			this.gamepadController.onOpenSettings = void 0;
			this.gamepadController = void 0;
		}
		if (this.simulatorHands) {
			this.simulatorHands.onHandednessChanged = void 0;
			this.simulatorHands = void 0;
		}
		for (const element of this.elements) element.remove();
		this.elements.length = 0;
		this._gamepadToast?.remove();
		this._gamepadToast = void 0;
		this._gamepadSettings?.remove();
		this._gamepadSettings = void 0;
	}
	_ensureGamepadToast() {
		if (!this._gamepadToast) {
			this._gamepadToast = document.createElement("xrblocks-gamepad-toast");
			document.body.appendChild(this._gamepadToast);
		}
		return this._gamepadToast;
	}
	showGamepadToast(gp) {
		const toast = this._ensureGamepadToast();
		const b = gp.bindings;
		toast.show({
			"Left Stick": "Move (or Hand in Controller mode)",
			"Right Stick": "Look",
			[btnName(b.getBinding("moveUp")) + " / " + btnName(b.getBinding("moveDown"))]: "Up / Down",
			[btnName(b.getBinding("select"))]: "Select / Interact",
			[btnName(b.getBinding("cycleHandPoseLeft")) + " / " + btnName(b.getBinding("cycleHandPoseRight"))]: "Cycle Hand Pose",
			[btnName(b.getBinding("cycleSimulatorMode"))]: "Cycle Simulator Mode",
			[btnName(b.getBinding("toggleUI"))]: "Toggle UI",
			[btnName(b.getBinding("toggleHand"))]: "Swap Active Hand",
			[btnName(b.getBinding("openSettings"))]: "Gamepad Settings"
		});
	}
	toggleGamepadSettings(gp) {
		if (!this._gamepadSettings) {
			this._gamepadSettings = document.createElement("xrblocks-gamepad-settings");
			this._gamepadSettings.bindings = gp.bindings;
			this._gamepadSettings.gamepadController = gp;
			this._gamepadSettings.hidden = true;
			document.body.appendChild(this._gamepadSettings);
		}
		if (this._gamepadSettings.hidden) this._gamepadSettings.show();
		else this._gamepadSettings.hide();
	}
};
//#endregion
//#region src/simulator/internal/navmesh/SimulatorNavMesh.ts
const DEFAULT_ZONE_ID = "simulator";
const RANDOM_PATH_SAMPLE_ATTEMPTS = 8;
const desiredGroundPosition = new THREE.Vector3();
const startGroundPosition = new THREE.Vector3();
const clampedGroundPosition = new THREE.Vector3();
const environmentMatrix = new THREE.Matrix4();
const targetWorldPosition = new THREE.Vector3();
const randomTriangleA = new THREE.Vector3();
const randomTriangleB = new THREE.Vector3();
const randomTriangleC = new THREE.Vector3();
const randomTriangleAB = new THREE.Vector3();
const randomTriangleAC = new THREE.Vector3();
var SimulatorNavMesh = class {
	constructor() {
		this.enabled = false;
		this.ready = false;
		this.debugVisualization = new THREE.Group();
		this.zoneId = DEFAULT_ZONE_ID;
		this.groupId = null;
		this.currentNode = null;
		this.debugVisualizationVisible = false;
		this.debugVisualization.name = "Simulator Navmesh Visualization";
		this.debugVisualization.raycast = () => {};
	}
	get constrained() {
		return this.enabled && this.ready;
	}
	get debugVisualizationsVisible() {
		return this.debugVisualizationVisible;
	}
	showDebugVisualizations(visible = true) {
		this.debugVisualizationVisible = visible;
		this.debugVisualization.visible = visible;
	}
	async prepareEnvironment(manifest, options) {
		const prepared = {
			enabled: options.navMesh.enabled,
			eyeHeight: hasNavMeshEyeHeightOverride(options) ? options.navMesh.eyeHeight : void 0
		};
		if (!(prepared.enabled || options.navMesh.showDebugVisualizations)) return prepared;
		if (!manifest.navMeshPath) {
			console.warn("SimulatorNavMesh: navmesh is enabled or visualized, but the active environment has no navMeshPath.");
			return prepared;
		}
		try {
			environmentMatrix.compose(new THREE.Vector3().fromArray(manifest.position ?? [
				0,
				0,
				0
			]), new THREE.Quaternion().fromArray(manifest.quaternion ?? [
				0,
				0,
				0,
				1
			]), new THREE.Vector3().fromArray(manifest.scale ?? [
				1,
				1,
				1
			]));
			const geometry = await this.loadGeometry(manifest.navMeshPath, environmentMatrix);
			try {
				prepared.debugGeometry = geometry.clone();
				if (prepared.enabled) {
					const Pathfinding = await this.loadPathfinding();
					const zone = Pathfinding.createZone(geometry);
					const pathfinding = new Pathfinding();
					pathfinding.setZoneData(this.zoneId, zone);
					prepared.zone = zone;
					prepared.pathfinding = pathfinding;
				}
			} finally {
				geometry.dispose();
			}
		} catch (error) {
			prepared.debugGeometry?.dispose();
			throw new Error(`SimulatorNavMesh: failed to load navmesh at ${manifest.navMeshPath}.`, { cause: error });
		}
		return prepared;
	}
	commitEnvironment(prepared) {
		this.enabled = prepared.enabled;
		this.configuredEyeHeight = prepared.eyeHeight;
		this.pathfinding = prepared.pathfinding;
		this.zone = prepared.zone;
		this.ready = !!prepared.pathfinding;
		this.groupId = null;
		this.currentNode = null;
		this.setDebugGeometry(prepared.debugGeometry);
	}
	/** Sets the fallback eye height used when `options.navMesh.eyeHeight` is unset. */
	setDefaultEyeHeight(eyeHeight) {
		this.defaultEyeHeight = eyeHeight;
	}
	resolveEyeHeight(cameraY) {
		return this.configuredEyeHeight ?? this.defaultEyeHeight ?? cameraY;
	}
	dispose() {
		this.setDebugGeometry();
		this.pathfinding = void 0;
		this.zone = void 0;
		this.ready = false;
		this.groupId = null;
		this.currentNode = null;
	}
	setDebugGeometry(geometry) {
		for (const child of [...this.debugVisualization.children]) {
			const mesh = child;
			mesh.geometry.dispose();
			const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
			for (const material of materials) material.dispose();
			child.removeFromParent();
		}
		if (!geometry) return;
		const wireframe = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 1), new THREE.LineBasicMaterial({
			color: 58879,
			transparent: true,
			opacity: .9,
			depthTest: false
		}));
		wireframe.renderOrder = 1e3;
		wireframe.raycast = () => {};
		this.debugVisualization.add(wireframe);
		geometry.dispose();
	}
	async setGeometry(geometry) {
		const Pathfinding = await this.loadPathfinding();
		const zone = Pathfinding.createZone(geometry);
		this.pathfinding = new Pathfinding();
		this.pathfinding.setZoneData(this.zoneId, zone);
		this.zone = zone;
		this.ready = true;
		this.groupId = null;
		this.currentNode = null;
	}
	applyUserMovement(camera, desiredCameraPosition) {
		if (!this.constrained || !this.pathfinding) {
			camera.position.copy(desiredCameraPosition);
			return;
		}
		const eyeHeight = this.resolveEyeHeight(camera.position.y);
		startGroundPosition.copy(camera.position);
		startGroundPosition.y -= eyeHeight;
		desiredGroundPosition.copy(desiredCameraPosition);
		desiredGroundPosition.y -= eyeHeight;
		if (this.groupId === null || this.currentNode === null) {
			this.groupId = this.pathfinding.getGroup(this.zoneId, startGroundPosition);
			if (this.groupId === null) {
				camera.position.copy(desiredCameraPosition);
				return;
			}
			this.currentNode = this.pathfinding.getClosestNode(startGroundPosition, this.zoneId, this.groupId, true);
			this.currentNode ??= this.pathfinding.getClosestNode(startGroundPosition, this.zoneId, this.groupId, false);
		}
		if (!this.currentNode || this.groupId === null) {
			camera.position.copy(desiredCameraPosition);
			return;
		}
		this.currentNode = this.pathfinding.clampStep(startGroundPosition, desiredGroundPosition, this.currentNode, this.zoneId, this.groupId, clampedGroundPosition);
		camera.position.set(clampedGroundPosition.x, clampedGroundPosition.y + eyeHeight, clampedGroundPosition.z);
	}
	findPathTo(startCameraPosition, targetGroundPosition) {
		if (!this.constrained || !this.pathfinding) return null;
		const start = startGroundPosition.copy(startCameraPosition);
		start.y -= this.resolveEyeHeight(startCameraPosition.y);
		const groupId = this.getGroup(start);
		if (groupId === null) return null;
		return this.pathfinding.findPath(start, targetGroundPosition, this.zoneId, groupId);
	}
	findRandomPathFrom(startCameraPosition) {
		if (!this.constrained || !this.pathfinding || !this.zone) return null;
		const start = startGroundPosition.copy(startCameraPosition);
		start.y -= this.resolveEyeHeight(startCameraPosition.y);
		const groupId = this.getGroup(start);
		if (groupId === null) return null;
		for (let i = 0; i < RANDOM_PATH_SAMPLE_ATTEMPTS; i++) {
			const target = this.getRandomPointInGroup(groupId);
			if (!target) continue;
			const path = this.pathfinding.findPath(start, target, this.zoneId, groupId);
			if (path) return {
				target,
				path
			};
		}
		return null;
	}
	isGroundPositionReachable(startCameraPosition, targetGroundPosition) {
		return this.isLocationReachable(startCameraPosition, targetGroundPosition);
	}
	isLocationReachable(startCameraPosition, targetGroundPosition) {
		return this.findPathTo(startCameraPosition, targetGroundPosition) !== null;
	}
	isObjectReachable(startCameraPosition, object) {
		object.getWorldPosition(targetWorldPosition);
		return this.isGroundPositionReachable(startCameraPosition, targetWorldPosition);
	}
	getGroup(position) {
		if (!this.pathfinding) return null;
		return this.pathfinding.getGroup(this.zoneId, position);
	}
	getRandomPointInGroup(groupId) {
		const group = this.zone?.groups[groupId];
		if (!group) return null;
		let totalArea = 0;
		const areas = group.map((node) => {
			const area = this.getNodeArea(node);
			totalArea += area;
			return totalArea;
		});
		if (totalArea <= 0) return null;
		const targetArea = Math.random() * totalArea;
		const nodeIndex = areas.findIndex((area) => area >= targetArea);
		const node = group[nodeIndex === -1 ? group.length - 1 : nodeIndex];
		return this.sampleNode(node);
	}
	getNodeArea(node) {
		if (!node || !this.zone) return 0;
		const [a, b, c] = node.vertexIds.map((id) => this.zone.vertices[id]);
		randomTriangleAB.subVectors(b, a);
		randomTriangleAC.subVectors(c, a);
		return randomTriangleAB.cross(randomTriangleAC).length() * .5;
	}
	sampleNode(node) {
		if (!node || !this.zone) return null;
		const [a, b, c] = node.vertexIds.map((id) => this.zone.vertices[id]);
		randomTriangleA.copy(a);
		randomTriangleB.copy(b);
		randomTriangleC.copy(c);
		let u = Math.random();
		let v = Math.random();
		if (u + v > 1) {
			u = 1 - u;
			v = 1 - v;
		}
		return new THREE.Vector3().copy(randomTriangleA).addScaledVector(randomTriangleAB.subVectors(randomTriangleB, randomTriangleA), u).addScaledVector(randomTriangleAC.subVectors(randomTriangleC, randomTriangleA), v);
	}
	async loadGeometry(path, transform) {
		const gltf = await new GLTFLoader().loadAsync(path);
		try {
			gltf.scene.applyMatrix4(transform);
			gltf.scene.updateMatrixWorld(true);
			const navMesh = this.findFirstMesh(gltf.scene);
			if (!navMesh) throw new Error("No mesh found in navmesh glTF/GLB.");
			const geometry = navMesh.geometry.clone();
			geometry.applyMatrix4(navMesh.matrixWorld);
			return geometry;
		} finally {
			this.disposeGLTFResources(gltf);
		}
	}
	disposeGLTFResources(gltf) {
		gltf.scene.traverse((object) => {
			const mesh = object;
			if (!mesh.isMesh) return;
			mesh.geometry?.dispose();
			const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
			for (const material of materials) this.disposeMaterial(material);
		});
	}
	disposeMaterial(material) {
		if (!material) return;
		for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
		material.dispose();
	}
	findFirstMesh(root) {
		const queue = [root];
		while (queue.length > 0) {
			const object = queue.shift();
			const mesh = object;
			if (mesh.isMesh && mesh.geometry) return mesh;
			queue.push(...object.children);
		}
		return null;
	}
	async loadPathfinding() {
		if (!this.Pathfinding) {
			const module = await import("three-pathfinding");
			this.Pathfinding = module.Pathfinding;
		}
		return this.Pathfinding;
	}
};
//#endregion
//#region src/simulator/planes/SimulatorPlaneTracker.ts
const DEFAULT_POSITION_DELTA_METERS = .02;
const DEFAULT_ROTATION_DELTA_RADIANS = .02;
const DEFAULT_IDLE_REFRESH_MIN_MS = 1e3;
function isSecurityError(error) {
	return typeof error === "object" && error !== null && "name" in error && error.name === "SecurityError";
}
function snapshotPolygonToVector2(polygon) {
	const vertices = [];
	for (let i = 0; i + 1 < polygon.length; i += 2) vertices.push(new THREE.Vector2(polygon[i], polygon[i + 1]));
	return vertices;
}
/**
* Converts a worker {@link TrackedPlaneSnapshot} into a Three.js
* {@link SimulatorPlane} consumable by {@link PlaneDetector}.
*/
function snapshotToSimulatorPlane(snapshot) {
	return {
		type: snapshot.type,
		label: snapshot.label,
		area: snapshot.area,
		position: new THREE.Vector3(snapshot.position[0], snapshot.position[1], snapshot.position[2]),
		quaternion: new THREE.Quaternion(snapshot.quaternion[0], snapshot.quaternion[1], snapshot.quaternion[2], snapshot.quaternion[3]),
		polygon: snapshotPolygonToVector2(snapshot.polygon),
		lastChangedTime: snapshot.lastChangedTime
	};
}
function updateSimulatorPlaneFromSnapshot(plane, snapshot) {
	plane.type = snapshot.type;
	plane.label = snapshot.label;
	plane.area = snapshot.area;
	plane.position.set(snapshot.position[0], snapshot.position[1], snapshot.position[2]);
	plane.quaternion.set(snapshot.quaternion[0], snapshot.quaternion[1], snapshot.quaternion[2], snapshot.quaternion[3]);
	if (plane.lastChangedTime !== snapshot.lastChangedTime) {
		plane.polygon = snapshotPolygonToVector2(snapshot.polygon);
		plane.lastChangedTime = snapshot.lastChangedTime;
	}
}
/**
* Main-thread controller that feeds simulated depth frames to the dedicated
* plane-tracking WebWorker without blocking the render loop.
*
* The worker is created lazily on the first submitted frame so rooms using
* hardcoded planes incur zero worker startup or depth readback overhead.
*/
var SimulatorPlaneTracker = class SimulatorPlaneTracker {
	constructor(options = {}) {
		this.worker = null;
		this.blobWorkerUrl = null;
		this.workerFailed = false;
		this.active = false;
		this.paused = false;
		this.disposed = false;
		this.sceneGeneration = 0;
		this.nextRequestId = 1;
		this.inFlight = false;
		this.hasSubmittedInGeneration = false;
		this.lastSubmitTimestampMs = -Infinity;
		this.lastSubmittedPosition = new THREE.Vector3(NaN, NaN, NaN);
		this.lastSubmittedQuaternion = new THREE.Quaternion(NaN, NaN, NaN, NaN);
		this.scratchPosition = new THREE.Vector3();
		this.scratchQuaternion = new THREE.Quaternion();
		this.trackedPlanesById = /* @__PURE__ */ new Map();
		this.latestPlanes = [];
		this.updateIntervalMs = Math.max(0, options.updateIntervalMs ?? 200);
		const posDelta = options.positionDeltaMeters ?? DEFAULT_POSITION_DELTA_METERS;
		this.positionDeltaSq = posDelta * posDelta;
		this.rotationDeltaRadians = options.rotationDeltaRadians ?? DEFAULT_ROTATION_DELTA_RADIANS;
		this.trackerConfig = { ...options.trackerConfig };
		this.workerFactory = options.workerFactory;
		this.onPlanesUpdated = options.onPlanesUpdated;
	}
	static fromSimulatorOptions(planeTrackingOptions, callbacks) {
		return new SimulatorPlaneTracker({
			updateIntervalMs: planeTrackingOptions.updateIntervalMs,
			trackerConfig: {
				maxDepthMeters: planeTrackingOptions.maxDepthMeters,
				maxTrackedPlanes: planeTrackingOptions.maxTrackedPlanes
			},
			onPlanesUpdated: callbacks?.onPlanesUpdated,
			workerFactory: callbacks?.workerFactory
		});
	}
	get isActive() {
		return this.active && !this.disposed;
	}
	get isPaused() {
		return this.paused;
	}
	get isInFlight() {
		return this.inFlight;
	}
	get currentSceneGeneration() {
		return this.sceneGeneration;
	}
	get hasWorker() {
		return this.worker !== null;
	}
	get trackedPlanes() {
		return this.latestPlanes;
	}
	isSupported() {
		if (this.workerFailed) return false;
		return Boolean(this.workerFactory) || typeof Worker !== "undefined";
	}
	setOnPlanesUpdated(callback) {
		this.onPlanesUpdated = callback;
	}
	configure(config, options) {
		this.trackerConfig = {
			...this.trackerConfig,
			...config
		};
		if (options?.updateIntervalMs !== void 0) this.updateIntervalMs = Math.max(0, options.updateIntervalMs);
		if (this.worker && !this.disposed) this.worker.postMessage({
			type: "configure",
			config: this.trackerConfig
		});
	}
	/**
	* Activates or deactivates realistic depth-based plane tracking.
	* Does not spawn the worker until the first depth frame is submitted.
	*/
	setActive(active) {
		if (this.disposed || this.active === active) return;
		this.active = active;
		if (active) {
			this.hasSubmittedInGeneration = false;
			this.lastSubmitTimestampMs = -Infinity;
		} else {
			this.inFlight = false;
			this.inFlightRequestId = void 0;
		}
	}
	/** Pauses frame submission and suppresses worker updates (e.g. during XR sessions). */
	pause() {
		this.paused = true;
	}
	/** Resumes frame submission after {@link pause}. */
	resume() {
		if (this.disposed) return;
		this.paused = false;
	}
	/**
	* Advances the scene generation, clears tracked planes, and resets worker
	* state so stale in-flight replies from a previous scene are discarded.
	*/
	reset() {
		this.sceneGeneration++;
		this.inFlight = false;
		this.inFlightRequestId = void 0;
		this.hasSubmittedInGeneration = false;
		this.lastSubmitTimestampMs = -Infinity;
		this.lastSubmittedPosition.set(NaN, NaN, NaN);
		this.lastSubmittedQuaternion.set(NaN, NaN, NaN, NaN);
		this.trackedPlanesById.clear();
		this.latestPlanes = [];
		if (this.worker && !this.disposed) this.worker.postMessage({
			type: "reset",
			sceneGeneration: this.sceneGeneration
		});
		return this.sceneGeneration;
	}
	/**
	* Returns true when the tracker is ready for a new depth capture from the
	* simulator camera. Used to avoid unnecessary GPU depth readbacks when the
	* worker is busy, throttled, or the camera has not moved.
	*/
	wantsDepthFrame(camera, nowMs = performance.now()) {
		if (this.disposed || !this.active || this.paused || this.inFlight || !this.isSupported()) return false;
		camera.updateWorldMatrix(true, false);
		camera.getWorldPosition(this.scratchPosition);
		camera.getWorldQuaternion(this.scratchQuaternion);
		return this.shouldProcessPose(this.scratchPosition, this.scratchQuaternion, nowMs);
	}
	/**
	* Submits a captured depth frame to the WebWorker when active and not
	* throttled or waiting on an in-flight pass.
	*
	* @returns True if the frame was posted to the worker, false if dropped.
	*/
	submitDepthFrame(frame) {
		if (this.disposed || !this.active || this.paused || this.inFlight || !this.isSupported()) return false;
		if (frame.width <= 0 || frame.height <= 0 || frame.depthBuffer.length < frame.width * frame.height || frame.projectionMatrix.length < 16) return false;
		if (!this.shouldProcessPose(frame.cameraPosition, frame.cameraQuaternion, frame.timestampMs)) return false;
		const worker = this.ensureWorker();
		if (!worker) return false;
		const requestId = this.nextRequestId++;
		const pixelCount = frame.width * frame.height;
		const depthCopy = new Float32Array(pixelCount);
		depthCopy.set(frame.depthBuffer.subarray(0, pixelCount));
		const projectionCopy = /* @__PURE__ */ new Float32Array(16);
		projectionCopy.set(frame.projectionMatrix.subarray(0, 16));
		const request = {
			type: "processDepth",
			requestId,
			sceneGeneration: this.sceneGeneration,
			timestampMs: frame.timestampMs,
			width: frame.width,
			height: frame.height,
			depthBuffer: depthCopy,
			projectionMatrix: projectionCopy,
			cameraPosition: [
				frame.cameraPosition.x,
				frame.cameraPosition.y,
				frame.cameraPosition.z
			],
			cameraQuaternion: [
				frame.cameraQuaternion.x,
				frame.cameraQuaternion.y,
				frame.cameraQuaternion.z,
				frame.cameraQuaternion.w
			]
		};
		this.inFlight = true;
		this.inFlightRequestId = requestId;
		this.hasSubmittedInGeneration = true;
		this.lastSubmitTimestampMs = frame.timestampMs;
		this.lastSubmittedPosition.copy(frame.cameraPosition);
		this.lastSubmittedQuaternion.copy(frame.cameraQuaternion);
		try {
			worker.postMessage(request, [depthCopy.buffer, projectionCopy.buffer]);
		} catch (error) {
			this.inFlight = false;
			this.inFlightRequestId = void 0;
			console.warn("SimulatorPlaneTracker failed to post depth frame to worker:", error);
			return false;
		}
		return true;
	}
	/**
	* Terminates the worker, revokes any Blob shim URL, and releases state.
	* Safe to call multiple times.
	*/
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.active = false;
		this.paused = false;
		this.inFlight = false;
		this.inFlightRequestId = void 0;
		this.trackedPlanesById.clear();
		this.latestPlanes = [];
		this.onPlanesUpdated = void 0;
		this.teardownWorker();
	}
	shouldProcessPose(position, quaternion, timestampMs) {
		if (!this.hasSubmittedInGeneration) return true;
		const elapsedMs = timestampMs - this.lastSubmitTimestampMs;
		if (elapsedMs < this.updateIntervalMs) return false;
		if (position.distanceToSquared(this.lastSubmittedPosition) >= this.positionDeltaSq) return true;
		const dot = Math.min(1, Math.abs(quaternion.dot(this.lastSubmittedQuaternion)));
		if (2 * Math.acos(dot) >= this.rotationDeltaRadians) return true;
		return elapsedMs >= Math.max(this.updateIntervalMs * 5, DEFAULT_IDLE_REFRESH_MIN_MS);
	}
	ensureWorker() {
		if (this.worker) return this.worker;
		if (this.disposed || this.workerFailed) return null;
		let worker = null;
		try {
			worker = this.createWorker();
		} catch (error) {
			this.workerFailed = true;
			console.warn("SimulatorPlaneTracker could not start WebWorker:", error);
			return null;
		}
		if (!worker) return null;
		worker.onmessage = (event) => {
			this.handleWorkerMessage(event.data);
		};
		worker.onerror = (event) => {
			this.inFlight = false;
			this.inFlightRequestId = void 0;
			this.workerFailed = true;
			const detail = event.message || "unknown error";
			console.warn(`SimulatorPlaneTracker WebWorker error: ${detail}`);
			this.teardownWorker();
		};
		this.worker = worker;
		worker.postMessage({
			type: "configure",
			config: this.trackerConfig
		});
		if (this.sceneGeneration > 0) worker.postMessage({
			type: "reset",
			sceneGeneration: this.sceneGeneration
		});
		return worker;
	}
	createWorker() {
		const workerUrl = new URL("./SimulatorPlaneTrackingWorker.js", import.meta.url);
		if (this.workerFactory) return this.workerFactory(workerUrl);
		if (typeof Worker === "undefined") return null;
		const currentOrigin = globalThis.location?.origin;
		if (!(Boolean(currentOrigin) && currentOrigin !== "null" && workerUrl.origin !== currentOrigin)) try {
			return new Worker(workerUrl, { type: "module" });
		} catch (error) {
			if (!isSecurityError(error)) throw error;
		}
		if (typeof Blob === "undefined" || typeof URL.createObjectURL !== "function") return null;
		const blob = new Blob([`import ${JSON.stringify(workerUrl.href)};`], { type: "text/javascript" });
		this.blobWorkerUrl = URL.createObjectURL(blob);
		return new Worker(this.blobWorkerUrl, { type: "module" });
	}
	handleWorkerMessage(message) {
		if (this.disposed) return;
		if (message.type === "error") {
			if (message.requestId === void 0 || message.requestId === this.inFlightRequestId) {
				this.inFlight = false;
				this.inFlightRequestId = void 0;
			}
			console.warn(`SimulatorPlaneTracker worker reported error: ${message.message}`);
			return;
		}
		if (message.requestId === this.inFlightRequestId) {
			this.inFlight = false;
			this.inFlightRequestId = void 0;
		}
		if (message.sceneGeneration !== this.sceneGeneration) return;
		if (!this.active || this.paused) return;
		const activeIds = /* @__PURE__ */ new Set();
		const planes = [];
		for (const snapshot of message.planes) {
			activeIds.add(snapshot.id);
			let plane = this.trackedPlanesById.get(snapshot.id);
			if (plane) updateSimulatorPlaneFromSnapshot(plane, snapshot);
			else {
				plane = snapshotToSimulatorPlane(snapshot);
				this.trackedPlanesById.set(snapshot.id, plane);
			}
			planes.push(plane);
		}
		for (const id of this.trackedPlanesById.keys()) if (!activeIds.has(id)) this.trackedPlanesById.delete(id);
		this.latestPlanes = planes;
		this.onPlanesUpdated?.(planes, message.sceneGeneration);
	}
	teardownWorker() {
		if (this.worker) {
			try {
				this.worker.postMessage({ type: "dispose" });
			} catch {}
			this.worker.onmessage = null;
			this.worker.onerror = null;
			this.worker.terminate();
			this.worker = null;
		}
		if (this.blobWorkerUrl) {
			URL.revokeObjectURL(this.blobWorkerUrl);
			this.blobWorkerUrl = null;
		}
	}
};
//#endregion
//#region src/simulator/scene/SimulatorScene.ts
var SimulatorScene = class extends THREE.Scene {
	constructor() {
		super();
		this.add(new THREE.HemisphereLight(12303291, 8947848, 3));
	}
	createEnvironmentRoot(manifest) {
		const root = new THREE.Group();
		root.name = "Simulator Environment";
		if (manifest.position) root.position.fromArray(manifest.position);
		if (manifest.quaternion) root.quaternion.fromArray(manifest.quaternion);
		if (manifest.scale) root.scale.fromArray(manifest.scale);
		const objects = new THREE.Group();
		objects.name = "Simulator Objects";
		root.add(objects);
		return {
			root,
			objects
		};
	}
	commitEnvironment(root, gltf) {
		const previousRoot = this.environmentRoot;
		this.add(root);
		this.environmentRoot = root;
		this.gltf = gltf;
		previousRoot?.removeFromParent();
		return previousRoot;
	}
	clearEnvironment() {
		this.environmentRoot?.removeFromParent();
		this.environmentRoot = void 0;
		this.gltf = void 0;
	}
};
//#endregion
//#region src/simulator/SimulatorUser.ts
var SimulatorUser = class extends Script {
	static {
		this.dependencies = {
			waitFrame: WaitFrame,
			registry: Registry
		};
	}
	constructor() {
		super();
		this.name = "Simulator User";
		this.journeyId = 0;
	}
	init({ waitFrame, registry }) {
		this.waitFrame = waitFrame;
		this.registry = registry;
	}
	stopJourney() {
		++this.journeyId;
	}
	isOnJourneyId(id) {
		return id == this.journeyId;
	}
	/**
	* Runs each action sequentially, awaiting dependency-injected `init()` before
	* `play()`. Rejects if an action declares a missing required dependency.
	*/
	async loadJourney(actions) {
		console.log("Load journey");
		const currentJourneyId = ++this.journeyId;
		for (let i = 0; this.isOnJourneyId(currentJourneyId) && i < actions.length; ++i) {
			await callInitWithDependencyInjection(actions[i], this.registry, void 0);
			if (!this.isOnJourneyId(currentJourneyId)) break;
			await actions[i].play({
				simulatorUser: this,
				journeyId: currentJourneyId,
				waitFrame: this.waitFrame
			});
		}
		console.log("Journey finished");
	}
};
//#endregion
//#region src/simulator/scene/SimulatorGeometry.ts
const worldPosition$1 = new THREE.Vector3();
const worldQuaternion$1 = new THREE.Quaternion();
const rigidWorldMatrix = new THREE.Matrix4();
const inverseRigidWorldMatrix = new THREE.Matrix4();
const relativeMatrix = new THREE.Matrix4();
/**
* Merges the meshes below an object into geometry expressed relative to the
* object's world-space rigid transform. Scale is baked into the vertices.
*/
function mergeObjectGeometry(root) {
	root.updateWorldMatrix(true, true);
	root.getWorldPosition(worldPosition$1);
	root.getWorldQuaternion(worldQuaternion$1);
	rigidWorldMatrix.compose(worldPosition$1, worldQuaternion$1, new THREE.Vector3(1, 1, 1));
	inverseRigidWorldMatrix.copy(rigidWorldMatrix).invert();
	const geometries = [];
	root.traverse((object) => {
		const mesh = object;
		if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", mesh.geometry.attributes.position.clone());
		if (mesh.geometry.index) geometry.setIndex(mesh.geometry.index.clone());
		relativeMatrix.multiplyMatrices(inverseRigidWorldMatrix, mesh.matrixWorld);
		geometry.applyMatrix4(relativeMatrix);
		geometries.push(geometry);
	});
	if (geometries.length === 0) return null;
	const merged = mergeGeometries(geometries, false);
	for (const geometry of geometries) geometry.dispose();
	if (!merged) return null;
	if (!merged.index) {
		const count = merged.attributes.position.count;
		const indices = new Uint32Array(count);
		for (let i = 0; i < count; i++) indices[i] = i;
		merged.setIndex(new THREE.BufferAttribute(indices, 1));
	}
	merged.computeVertexNormals();
	return merged;
}
function geometryVertices(geometry) {
	const position = geometry.getAttribute("position");
	const vertices = new Float32Array(position.count * 3);
	for (let i = 0; i < position.count; i++) {
		const offset = i * 3;
		vertices[offset] = position.getX(i);
		vertices[offset + 1] = position.getY(i);
		vertices[offset + 2] = position.getZ(i);
	}
	return vertices;
}
function geometryIndices(geometry) {
	const index = geometry.getIndex();
	if (!index) return /* @__PURE__ */ new Uint32Array();
	return new Uint32Array(index.array);
}
//#endregion
//#region src/simulator/scene/SimulatorEnvironmentManifest.ts
const MANIFEST_KEYS = /* @__PURE__ */ new Set([
	"name",
	"scenePath",
	"videoPath",
	"scenePlanesPath",
	"navMeshPath",
	"position",
	"quaternion",
	"scale",
	"initialCameraPose",
	"locations",
	"objects",
	"lighting"
]);
const CAMERA_POSE_KEYS = /* @__PURE__ */ new Set(["position", "quaternion"]);
const LOCATION_KEYS = /* @__PURE__ */ new Set(["description", "position"]);
const OBJECT_KEYS = /* @__PURE__ */ new Set([
	"id",
	"assetPath",
	"position",
	"quaternion",
	"scale",
	"visible",
	"detectObject",
	"label",
	"data",
	"physics"
]);
const LIGHTING_KEYS = /* @__PURE__ */ new Set([
	"kind",
	"nightScenePath",
	"pairing"
]);
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function assertKnownKeys(value, keys, location) {
	for (const key of Object.keys(value)) if (!keys.has(key)) throw new Error(`${location}: unknown field '${key}'.`);
}
function parseString(value, location) {
	if (value === void 0) return void 0;
	if (typeof value !== "string" || value.length === 0) throw new Error(`${location}: expected a non-empty string.`);
	return value;
}
function parseTuple(value, length, location) {
	if (value === void 0) return void 0;
	if (!Array.isArray(value) || value.length !== length || value.some((item) => typeof item !== "number" || !Number.isFinite(item))) throw new Error(`${location}: expected an array of ${length} finite numbers.`);
	return value;
}
function parseBoolean(value, location) {
	if (value === void 0) return void 0;
	if (typeof value !== "boolean") throw new Error(`${location}: expected a boolean.`);
	return value;
}
function parsePhysics(value, location) {
	if (value === void 0 || value === false) return false;
	if (value !== "fixed" && value !== "dynamic") throw new Error(`${location}: expected false, 'fixed', or 'dynamic'.`);
	return value;
}
function parseCameraPose(value) {
	if (value === void 0) return void 0;
	const location = "manifest.initialCameraPose";
	if (!isRecord(value)) throw new Error(`${location}: expected an object.`);
	assertKnownKeys(value, CAMERA_POSE_KEYS, location);
	const position = parseTuple(value.position, 3, `${location}.position`);
	const quaternion = parseTuple(value.quaternion, 4, `${location}.quaternion`);
	if (quaternion && quaternion.every((component) => component === 0)) throw new Error(`${location}.quaternion: expected a non-zero quaternion.`);
	return {
		position,
		quaternion
	};
}
function parseLocations(value) {
	if (value === void 0) return void 0;
	if (!isRecord(value)) throw new Error("manifest.locations: expected an object.");
	const locations = {};
	for (const [name, definition] of Object.entries(value)) {
		const location = `manifest.locations.${name}`;
		if (!name) throw new Error("manifest.locations: expected non-empty names.");
		if (!isRecord(definition)) throw new Error(`${location}: expected an object.`);
		assertKnownKeys(definition, LOCATION_KEYS, location);
		const description = parseString(definition.description, `${location}.description`);
		const position = parseTuple(definition.position, 3, `${location}.position`);
		if (!description || !position) throw new Error(`${location}: description and position are required.`);
		locations[name] = {
			description,
			position
		};
	}
	return locations;
}
function parseObject(value, index, seenIds) {
	const location = `objects[${index}]`;
	if (!isRecord(value)) throw new Error(`${location}: expected an object.`);
	assertKnownKeys(value, OBJECT_KEYS, location);
	const id = parseString(value.id, `${location}.id`);
	if (id && seenIds.has(id)) throw new Error(`${location}: duplicate id '${id}'.`);
	if (id) seenIds.add(id);
	const assetPath = parseString(value.assetPath, `${location}.assetPath`);
	if (!assetPath) throw new Error(`${location}: assetPath is required.`);
	const detectObject = parseBoolean(value.detectObject, `${location}.detectObject`);
	const label = parseString(value.label, `${location}.label`);
	if (detectObject && !label) throw new Error(`${location}: detectObject requires label.`);
	const quaternion = parseTuple(value.quaternion, 4, `${location}.quaternion`);
	if (quaternion && quaternion.every((component) => component === 0)) throw new Error(`${location}.quaternion: expected a non-zero quaternion.`);
	const scale = parseTuple(value.scale, 3, `${location}.scale`);
	if (scale?.some((component) => component === 0)) throw new Error(`${location}.scale: components must be non-zero.`);
	return {
		id,
		assetPath,
		position: parseTuple(value.position, 3, `${location}.position`),
		quaternion,
		scale,
		visible: parseBoolean(value.visible, `${location}.visible`),
		detectObject,
		label,
		data: value.data,
		physics: parsePhysics(value.physics, `${location}.physics`)
	};
}
function resolveOptionalUrl(path, baseUrl) {
	return path ? new URL(path, baseUrl).href : void 0;
}
function parseLighting(value, baseUrl) {
	if (value === void 0) return void 0;
	const location = "manifest.lighting";
	if (!isRecord(value)) throw new Error(`${location}: expected an object.`);
	assertKnownKeys(value, LIGHTING_KEYS, location);
	if (value.kind !== "dayNight") throw new Error(`${location}.kind: expected 'dayNight'.`);
	const nightScenePath = parseString(value.nightScenePath, `${location}.nightScenePath`);
	if (!nightScenePath) throw new Error(`${location}: nightScenePath is required.`);
	if (value.pairing !== "bake-crossfade-v1") throw new Error(`${location}.pairing: expected 'bake-crossfade-v1'.`);
	return {
		kind: "dayNight",
		nightScenePath: resolveOptionalUrl(nightScenePath, baseUrl) ?? nightScenePath,
		pairing: "bake-crossfade-v1"
	};
}
function parseSimulatorSceneManifest(value, manifestUrl) {
	if (!isRecord(value)) throw new Error(`Invalid simulator manifest at ${manifestUrl}: expected an object.`);
	try {
		assertKnownKeys(value, MANIFEST_KEYS, "manifest");
		const scenePath = parseString(value.scenePath, "manifest.scenePath");
		const videoPath = parseString(value.videoPath, "manifest.videoPath");
		if (scenePath && videoPath) throw new Error("manifest: scenePath and videoPath are mutually exclusive.");
		const objectValues = value.objects;
		if (objectValues !== void 0 && !Array.isArray(objectValues)) throw new Error("manifest.objects: expected an array.");
		const seenIds = /* @__PURE__ */ new Set();
		const objects = (objectValues ?? []).map((object, index) => parseObject(object, index, seenIds));
		const quaternion = parseTuple(value.quaternion, 4, "manifest.quaternion");
		if (quaternion && quaternion.every((component) => component === 0)) throw new Error("manifest.quaternion: expected a non-zero quaternion.");
		const scale = parseTuple(value.scale, 3, "manifest.scale");
		if (scale?.some((component) => component === 0)) throw new Error("manifest.scale: components must be non-zero.");
		return {
			name: parseString(value.name, "manifest.name"),
			scenePath: resolveOptionalUrl(scenePath, manifestUrl),
			videoPath: resolveOptionalUrl(videoPath, manifestUrl),
			scenePlanesPath: resolveOptionalUrl(parseString(value.scenePlanesPath, "manifest.scenePlanesPath"), manifestUrl),
			navMeshPath: resolveOptionalUrl(parseString(value.navMeshPath, "manifest.navMeshPath"), manifestUrl),
			position: parseTuple(value.position, 3, "manifest.position"),
			quaternion,
			scale,
			initialCameraPose: parseCameraPose(value.initialCameraPose),
			locations: parseLocations(value.locations),
			objects: objects.map((object) => ({
				...object,
				assetPath: resolveOptionalUrl(object.assetPath, manifestUrl)
			})),
			lighting: parseLighting(value.lighting, manifestUrl),
			manifestUrl
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Invalid simulator manifest at ${manifestUrl}: ${message}`);
	}
}
async function loadSimulatorSceneManifest(manifestPath, baseUrl = document.baseURI) {
	const manifestUrl = new URL(manifestPath, baseUrl).href;
	const response = await fetch(manifestUrl, { cache: "no-store" });
	if (!response.ok) throw new Error(`Failed to load simulator manifest at ${manifestUrl}: ${response.status} ${response.statusText}`);
	return parseSimulatorSceneManifest(await response.json(), manifestUrl);
}
//#endregion
//#region src/simulator/scene/SimulatorEnvironmentManager.ts
function getManifestFallbackName(manifestUrl) {
	return new URL(manifestUrl).pathname.split("/").pop() || manifestUrl;
}
var SimulatorEnvironmentManager = class {
	constructor(options, renderer, simulatorScene, simulatorObjects, navMesh, simulatorWorld, physics, setVideoPath, onEnvironmentChanged) {
		this.options = options;
		this.renderer = renderer;
		this.simulatorScene = simulatorScene;
		this.simulatorObjects = simulatorObjects;
		this.navMesh = navMesh;
		this.simulatorWorld = simulatorWorld;
		this.physics = physics;
		this.setVideoPath = setVideoPath;
		this.onEnvironmentChanged = onEnvironmentChanged;
		this.generation = 0;
		this.simulatorObjects.onChanged = this.refreshMeshes.bind(this);
	}
	/**
	* Resolves manifest names for the settings panel without loading scene assets.
	*/
	async resolveEnvironmentNames(environments) {
		await Promise.all(environments.map(async (environment) => {
			if (environment.name) return;
			try {
				environment.name = (await loadSimulatorSceneManifest(environment.manifestPath)).name;
			} catch (error) {
				console.warn(`Failed to read simulator environment name from ${environment.manifestPath}.`, error);
			}
		}));
	}
	async setEnvironment(environment) {
		this.dayNight?.dispose();
		this.dayNight = void 0;
		const generation = ++this.generation;
		const manifest = await loadSimulatorSceneManifest(environment.manifestPath);
		if (generation !== this.generation) return false;
		const { root, objects: objectsGroup } = this.simulatorScene.createEnvironmentRoot(manifest);
		let gltf;
		let roomGeometry;
		try {
			const roomPromise = manifest.scenePath ? new ModelLoader().loadGLTF({
				url: manifest.scenePath,
				renderer: this.renderer
			}) : Promise.resolve(void 0);
			const results = await Promise.allSettled([
				roomPromise,
				this.simulatorObjects.prepareObjects(manifest.objects, manifest.manifestUrl, { replaceExisting: true }),
				this.navMesh.prepareEnvironment(manifest, this.options),
				this.simulatorWorld.preparePlanes(manifest)
			]);
			const failure = results.find((result) => result.status === "rejected");
			if (failure) {
				const loadedRoom = results[0];
				if (loadedRoom.status === "fulfilled" && loadedRoom.value) root.add(loadedRoom.value.scene);
				const loadedObjects = results[1];
				if (loadedObjects.status === "fulfilled") for (const record of loadedObjects.value.records) objectsGroup.add(record.object);
				const loadedNavMesh = results[2];
				if (loadedNavMesh.status === "fulfilled") loadedNavMesh.value.debugGeometry?.dispose();
				throw failure.reason;
			}
			const [loadedRoom, loadedObjects, loadedNavMesh, loadedPlanes] = results;
			const preparedObjects = loadedObjects.value;
			const preparedNavMesh = loadedNavMesh.value;
			const preparedPlanes = loadedPlanes.value;
			gltf = loadedRoom.value;
			if (gltf) root.add(gltf.scene);
			for (const record of preparedObjects.records) objectsGroup.add(record.object);
			if (gltf && this.physics) {
				roomGeometry = mergeObjectGeometry(gltf.scene) ?? void 0;
				if (!roomGeometry) throw new Error("Simulator room has no mesh geometry for physics.");
			}
			if (generation !== this.generation) {
				roomGeometry?.dispose();
				preparedNavMesh.debugGeometry?.dispose();
				disposeObjectTree(root);
				return false;
			}
			const previousRoot = this.simulatorScene.environmentRoot;
			this.disposeRoomPhysics();
			this.simulatorObjects.reset();
			this.simulatorScene.commitEnvironment(root, gltf);
			this.simulatorObjects.setEnvironmentGroup(objectsGroup);
			this.simulatorObjects.activatePrepared(preparedObjects, objectsGroup);
			this.createRoomPhysics(gltf?.scene, roomGeometry);
			roomGeometry = void 0;
			this.navMesh.commitEnvironment(preparedNavMesh);
			this.simulatorWorld.commitPlanes(preparedPlanes, manifest);
			this.refreshMeshes();
			this.setVideoPath(manifest.videoPath);
			environment.name = environment.name ?? manifest.name ?? getManifestFallbackName(manifest.manifestUrl);
			this.activeEnvironment = environment;
			this.manifest = manifest;
			this.onEnvironmentChanged?.(generation);
			if (previousRoot) disposeObjectTree(previousRoot);
			return true;
		} catch (error) {
			roomGeometry?.dispose();
			if (root !== this.simulatorScene.environmentRoot) disposeObjectTree(root);
			throw error;
		}
	}
	createRoomPhysics(room, geometry) {
		if (!room || !this.physics) return;
		if (!geometry) throw new Error("Simulator room has no mesh geometry for physics.");
		room.updateWorldMatrix(true, true);
		const position = new THREE.Vector3();
		const quaternion = new THREE.Quaternion();
		room.getWorldPosition(position);
		room.getWorldQuaternion(quaternion);
		const body = this.physics.world.createRigidBody(this.physics.RAPIER.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z).setRotation(quaternion));
		this.physics.world.createCollider(this.physics.RAPIER.ColliderDesc.trimesh(geometryVertices(geometry), geometryIndices(geometry)), body);
		geometry.dispose();
		this.roomPhysics = { rigidBody: body };
	}
	disposeRoomPhysics() {
		if (this.physics && this.roomPhysics) this.physics.world.removeRigidBody(this.roomPhysics.rigidBody);
		this.roomPhysics = void 0;
	}
	refreshMeshes() {
		this.simulatorWorld.commitMeshes(this.simulatorScene.gltf?.scene, this.simulatorObjects);
	}
	suspendSensing() {
		this.simulatorWorld.suspendSimulatorSensing();
	}
	resumeSensing() {
		this.simulatorWorld.restoreSimulatorPlanes();
		this.refreshMeshes();
	}
	/**
	* Fetches the environment's night bake for day/night lighting ahead of
	* first use. No-op when the manifest declares no day/night lighting.
	*/
	async preloadDayNight() {
		await (await this.ensureDayNight())?.preload();
	}
	/**
	* Sets the time of day for the environment's day/night lighting (0 = day
	* endpoint, 1 = night endpoint). Initializes the lighting lazily on first
	* use. No-op when the manifest declares no day/night lighting.
	*/
	async setTimeOfDay(t) {
		(await this.ensureDayNight())?.setTimeOfDay(t);
	}
	/** True when day/night lighting is initialized for the active environment. */
	get dayNightEnabled() {
		return !!this.dayNight;
	}
	/** Current time of day (0 = day, 1 = night); 0 while lighting is off. */
	get timeOfDay() {
		return this.dayNight?.timeOfDay ?? 0;
	}
	/**
	* Enables or disables day/night lighting for the active environment. The
	* DayNightCycle chunk and the night bake are only fetched on first enable,
	* never at environment load; disabling restores the day-only render and
	* frees the night resources. No-op when the manifest declares no day/night
	* lighting.
	*/
	async setDayNightEnabled(enabled) {
		if (enabled) await (await this.ensureDayNight())?.preload();
		else if (this.dayNight) {
			this.dayNight.dispose();
			this.dayNight = void 0;
		}
	}
	/**
	* Lazily initializes the environment's day/night lighting. Returns the
	* cached cycle, or null when the active environment declares no day/night
	* lighting (or the backend cannot render it).
	*/
	async ensureDayNight() {
		if (this.dayNight !== void 0) return this.dayNight;
		const lighting = this.manifest?.lighting;
		const root = this.simulatorScene.environmentRoot;
		const dayScene = this.simulatorScene.gltf?.scene;
		if (!lighting || !root || !dayScene) {
			this.dayNight = null;
			return null;
		}
		const generation = this.generation;
		try {
			const { DayNightCycle } = await import("./DayNightCycle.js");
			const dayNight = await DayNightCycle.create({
				renderer: this.renderer,
				root,
				dayScene,
				loader: new ModelLoader(),
				lighting
			});
			if (generation !== this.generation) {
				dayNight?.dispose();
				return null;
			}
			this.dayNight = dayNight ?? null;
		} catch (error) {
			console.warn("Simulator day/night lighting failed to initialize.", error);
			this.dayNight = null;
		}
		return this.dayNight;
	}
	dispose() {
		this.dayNight?.dispose();
		this.dayNight = void 0;
		this.generation++;
		this.simulatorWorld.suspendSimulatorSensing();
		this.disposeRoomPhysics();
		this.simulatorObjects.dispose();
		this.navMesh.dispose();
		const root = this.simulatorScene.environmentRoot;
		root?.removeFromParent();
		if (root) disposeObjectTree(root);
		this.simulatorScene.clearEnvironment();
		this.activeEnvironment = void 0;
		this.manifest = void 0;
		this.setVideoPath(void 0);
	}
};
//#endregion
//#region src/world/objects/SimulatorObjectDetectionSource.ts
const samplePoints = Array.from({ length: 15 }, () => new THREE.Vector3());
/** Ground-truth object detection for the desktop simulator. */
var SimulatorObjectDetectionSource = class {
	constructor(camera, scene, objects) {
		this.camera = camera;
		this.scene = scene;
		this.objects = objects;
		this.frustum = new THREE.Frustum();
		this.raycaster = new THREE.Raycaster();
		this.raycaster.camera = camera;
	}
	detect() {
		this.camera.updateWorldMatrix(true, false);
		this.scene.updateWorldMatrix(true, true);
		const projectionView = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
		this.frustum.setFromProjectionMatrix(projectionView);
		const cameraPosition = new THREE.Vector3();
		this.camera.getWorldPosition(cameraPosition);
		const results = [];
		for (const record of this.objects.get()) {
			if (!record.definition.detectObject || !record.definition.label) continue;
			if (!record.object.visible) continue;
			const box = new THREE.Box3().setFromObject(record.object);
			if (box.isEmpty() || !this.frustum.intersectsBox(box)) continue;
			this.fillSamples(box);
			if (!this.isVisible(record.object, cameraPosition, samplePoints)) continue;
			const boundingBox = this.projectBox();
			if (boundingBox.isEmpty()) continue;
			const boxCenter = box.getCenter(new THREE.Vector3());
			results.push({
				label: record.definition.label,
				position: this.findDetectionPoint(record.object, boundingBox, boxCenter, cameraPosition),
				boundingBox,
				data: record.definition.data ?? {}
			});
		}
		return results;
	}
	fillSamples(box) {
		const center = box.getCenter(samplePoints[0]);
		let index = 1;
		for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) samplePoints[index++].set(x, y, z);
		samplePoints[index++].set(box.min.x, center.y, center.z);
		samplePoints[index++].set(box.max.x, center.y, center.z);
		samplePoints[index++].set(center.x, box.min.y, center.z);
		samplePoints[index++].set(center.x, box.max.y, center.z);
		samplePoints[index++].set(center.x, center.y, box.min.z);
		samplePoints[index].set(center.x, center.y, box.max.z);
	}
	isVisible(target, cameraPosition, points) {
		const roots = this.scene.environmentRoot ? [this.scene.environmentRoot] : [];
		let visibleSamples = 0;
		for (const point of points) {
			const direction = point.clone().sub(cameraPosition);
			const distance = direction.length();
			if (distance === 0) return true;
			this.raycaster.set(cameraPosition, direction.normalize());
			this.raycaster.far = distance + .001;
			const hit = this.raycaster.intersectObjects(roots, true)[0];
			if (!hit || this.isDescendantOf(hit.object, target)) {
				visibleSamples++;
				if (visibleSamples >= 2) return true;
			}
		}
		return false;
	}
	isDescendantOf(object, ancestor) {
		for (let current = object; current; current = current.parent) if (current === ancestor) return true;
		return false;
	}
	projectBox() {
		const projected = new THREE.Box2();
		for (let i = 1; i < samplePoints.length; i++) {
			const point = samplePoints[i].clone().project(this.camera);
			projected.expandByPoint(new THREE.Vector2(THREE.MathUtils.clamp((point.x + 1) / 2, 0, 1), THREE.MathUtils.clamp((1 - point.y) / 2, 0, 1)));
		}
		return projected;
	}
	findDetectionPoint(target, boundingBox, fallback, cameraPosition) {
		const screenCenter = boundingBox.getCenter(new THREE.Vector2());
		const ndc = new THREE.Vector2(screenCenter.x * 2 - 1, 1 - screenCenter.y * 2);
		this.raycaster.setFromCamera(ndc, this.camera);
		const centerHit = this.raycaster.intersectObject(target, true)[0];
		if (centerHit) return centerHit.point.clone();
		const meshCenters = [];
		target.traverse((object) => {
			const mesh = object;
			if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
			mesh.geometry.computeBoundingSphere();
			if (!mesh.geometry.boundingSphere) return;
			meshCenters.push(mesh.geometry.boundingSphere.center.clone().applyMatrix4(mesh.matrixWorld));
		});
		for (const meshCenter of meshCenters) {
			this.raycaster.set(cameraPosition, meshCenter.clone().sub(cameraPosition).normalize());
			const hit = this.raycaster.intersectObject(target, true)[0];
			if (hit) return hit.point.clone();
		}
		return fallback;
	}
};
//#endregion
//#region src/simulator/scene/SimulatorObjects.ts
const worldPosition = new THREE.Vector3();
const worldQuaternion = new THREE.Quaternion();
const localPosition = new THREE.Vector3();
const parentQuaternion = new THREE.Quaternion();
/** @internal */
var SimulatorObjectsManager = class {
	constructor() {
		this.records = /* @__PURE__ */ new Map();
		this.nextId = 1;
	}
	init(renderer, physics) {
		this.renderer = renderer;
		this.physics = physics;
	}
	async prepareObjects(definitions, baseUrl = document.baseURI, { replaceExisting = false } = {}) {
		const assignedIds = new Set(replaceExisting ? [] : this.records.keys());
		const assignedObjects = new Set(replaceExisting ? [] : Array.from(this.records.values(), (record) => record.object));
		let nextId = replaceExisting ? 1 : this.nextId;
		const normalized = definitions.map((definition) => {
			let id = definition.id;
			while (!id) {
				const candidate = `simulator-object-${nextId++}`;
				if (!assignedIds.has(candidate)) id = candidate;
			}
			if (assignedIds.has(id)) throw new Error(`Simulator object id '${id}' is already in use.`);
			assignedIds.add(id);
			if (!!definition.assetPath === !!definition.object) throw new Error(`Simulator object '${id}' must provide exactly one of assetPath or object.`);
			if (definition.object && assignedObjects.has(definition.object)) throw new Error(`Simulator object '${id}' uses the same runtime object more than once.`);
			if (definition.object) assignedObjects.add(definition.object);
			if (definition.detectObject && !definition.label) throw new Error(`Simulator object '${id}' requires label when detectObject is true.`);
			if ((definition.physics ?? false) && !this.physics) throw new Error(`Simulator object '${id}' requires physics, but simulator physics is not enabled.`);
			return {
				definition,
				id
			};
		});
		const settled = await Promise.allSettled(normalized.map(async ({ definition, id }) => {
			if (definition.object) return {
				definition,
				id,
				object: definition.object
			};
			const assetUrl = new URL(definition.assetPath, baseUrl).href;
			return {
				definition,
				id,
				object: (await new ModelLoader().loadGLTF({
					url: assetUrl,
					renderer: this.renderer
				})).scene
			};
		}));
		const failure = settled.find((result) => result.status === "rejected");
		if (failure) {
			for (const result of settled) if (result.status === "fulfilled" && !result.value.definition.object) disposeObjectTree(result.value.object);
			throw failure.reason;
		}
		const loaded = settled.map((result) => result.value);
		const records = [];
		try {
			for (const { definition, id, object } of loaded) {
				const hasTransform = !!definition.position || !!definition.quaternion || !!definition.scale;
				object.name ||= id;
				if (definition.position) object.position.fromArray(definition.position);
				if (definition.quaternion) object.quaternion.fromArray(definition.quaternion);
				if (definition.scale) object.scale.fromArray(definition.scale);
				object.visible = definition.visible ?? true;
				const physicsGeometry = definition.physics ?? false ? mergeObjectGeometry(object) ?? void 0 : void 0;
				if ((definition.physics ?? false) && !physicsGeometry) throw new Error(`Simulator object '${id}' has no mesh geometry for physics.`);
				records.push({
					id,
					object,
					definition: {
						...definition,
						id
					},
					physicsGeometry,
					ownsObject: !definition.object,
					preserveWorldTransform: !!definition.object?.parent && !hasTransform
				});
			}
		} catch (error) {
			for (const record of records) record.physicsGeometry?.dispose();
			for (const entry of loaded) if (!entry.definition.object) disposeObjectTree(entry.object);
			throw error;
		}
		return {
			records,
			nextId
		};
	}
	activatePrepared(prepared, targetGroup) {
		for (const record of prepared.records) {
			if (record.object.parent !== targetGroup) {
				if (record.preserveWorldTransform) targetGroup.attach(record.object);
				else targetGroup.add(record.object);
			}
			this.createPhysics(record);
			this.records.set(record.id, record);
		}
		this.group = targetGroup;
		this.nextId = prepared.nextId;
		return prepared.records;
	}
	setEnvironmentGroup(group) {
		this.group = group;
		this.nextId = 1;
	}
	async addObjects(definitions, { baseUrl = document.baseURI } = {}) {
		if (!this.group) throw new Error("Simulator environment is not ready.");
		const prepared = await this.prepareObjects(definitions, baseUrl);
		try {
			const activated = this.activatePrepared(prepared, this.group);
			if (activated.length > 0) this.onChanged?.();
			return activated;
		} catch (error) {
			for (const record of prepared.records) {
				this.disposeRecord(record);
				this.records.delete(record.id);
			}
			throw error;
		}
	}
	get(ids) {
		if (!ids) return Array.from(this.records.values());
		return ids.map((id) => this.records.get(id)).filter((record) => !!record);
	}
	async updateObjects(updates) {
		const seen = /* @__PURE__ */ new Set();
		const entries = updates.map((update) => {
			if (seen.has(update.id)) throw new Error(`Simulator object '${update.id}' is updated more than once.`);
			seen.add(update.id);
			const record = this.records.get(update.id);
			if (!record) throw new Error(`Simulator object '${update.id}' does not exist.`);
			this.validateUpdate(update);
			return {
				record,
				update
			};
		});
		const snapshots = entries.map(({ record }) => ({
			record,
			definition: { ...record.definition },
			position: record.object.position.clone(),
			quaternion: record.object.quaternion.clone(),
			scale: record.object.scale.clone(),
			visible: record.object.visible
		}));
		const geometries = /* @__PURE__ */ new Map();
		const physicsUpdates = new Set(entries.filter(({ update }) => [
			"position",
			"quaternion",
			"scale",
			"physics"
		].some((key) => Object.prototype.hasOwnProperty.call(update, key))).map(({ record }) => record));
		try {
			for (const { record, update } of entries) {
				this.applyUpdate(record, update);
				if (physicsUpdates.has(record) && (record.definition.physics ?? false) && this.physics) {
					const geometry = mergeObjectGeometry(record.object);
					if (!geometry) throw new Error(`Simulator object '${record.id}' has no mesh geometry for physics.`);
					geometries.set(record, geometry);
				}
			}
			for (const { record } of entries) {
				if (!physicsUpdates.has(record)) continue;
				this.removePhysics(record);
				record.physicsGeometry = geometries.get(record);
				this.createPhysics(record);
			}
		} catch (error) {
			for (const geometry of geometries.values()) geometry.dispose();
			for (const snapshot of snapshots) {
				if (physicsUpdates.has(snapshot.record)) this.removePhysics(snapshot.record);
				snapshot.record.definition = snapshot.definition;
				snapshot.record.object.position.copy(snapshot.position);
				snapshot.record.object.quaternion.copy(snapshot.quaternion);
				snapshot.record.object.scale.copy(snapshot.scale);
				snapshot.record.object.visible = snapshot.visible;
				if (physicsUpdates.has(snapshot.record) && (snapshot.definition.physics ?? false) && this.physics) {
					snapshot.record.physicsGeometry = mergeObjectGeometry(snapshot.record.object) ?? void 0;
					this.createPhysics(snapshot.record);
				}
			}
			throw error;
		}
		if (entries.length > 0) this.onChanged?.();
		return entries.map(({ record }) => record);
	}
	validateUpdate(update) {
		const finiteTuple = (value, length) => value === void 0 || value.length === length && value.every(Number.isFinite);
		if (!finiteTuple(update.position, 3)) throw new Error(`Simulator object '${update.id}' has an invalid position.`);
		if (!finiteTuple(update.quaternion, 4) || update.quaternion?.every((component) => component === 0)) throw new Error(`Simulator object '${update.id}' has an invalid quaternion.`);
		if (!finiteTuple(update.scale, 3) || update.scale?.some((component) => component === 0)) throw new Error(`Simulator object '${update.id}' has an invalid scale.`);
		if (update.label !== void 0 && update.label !== null && !update.label) throw new Error(`Simulator object '${update.id}' has an invalid label.`);
		if (update.physics && !this.physics) throw new Error(`Simulator object '${update.id}' requires physics, but simulator physics is not enabled.`);
		const detectObject = update.detectObject;
		const label = update.label;
		if (detectObject && label === null) throw new Error(`Simulator object '${update.id}' requires label when detectObject is true.`);
	}
	applyUpdate(record, update) {
		if (update.position) record.object.position.fromArray(update.position);
		if (update.quaternion) record.object.quaternion.fromArray(update.quaternion).normalize();
		if (update.scale) record.object.scale.fromArray(update.scale);
		if (update.visible !== void 0) record.object.visible = update.visible;
		const definition = record.definition;
		if (update.position) definition.position = [...update.position];
		if (update.quaternion) definition.quaternion = [...update.quaternion];
		if (update.scale) definition.scale = [...update.scale];
		if (update.visible !== void 0) definition.visible = update.visible;
		if (update.detectObject !== void 0) definition.detectObject = update.detectObject;
		if (update.label !== void 0) definition.label = update.label ?? void 0;
		if (Object.prototype.hasOwnProperty.call(update, "data")) definition.data = update.data;
		if (update.physics !== void 0) definition.physics = update.physics;
		if (definition.detectObject && !definition.label) throw new Error(`Simulator object '${record.id}' requires label when detectObject is true.`);
	}
	getMeshRecords() {
		return Array.from(this.records.values());
	}
	setDetectedMeshes(meshes) {
		for (const record of this.records.values()) record.detectedMesh = meshes.get(record.id);
	}
	removeObjects(ids) {
		if (this.removeRecords(ids)) this.onChanged?.();
		return this;
	}
	removeRecords(ids) {
		let changed = false;
		for (const id of ids) {
			const record = this.records.get(id);
			if (!record) continue;
			this.disposeRecord(record);
			this.records.delete(id);
			changed = true;
		}
		return changed;
	}
	clear() {
		if (this.removeRecords(Array.from(this.records.keys()))) this.onChanged?.();
		return this;
	}
	reset() {
		this.removeRecords(Array.from(this.records.keys()));
		this.nextId = 1;
	}
	physicsStep() {
		for (const record of this.records.values()) {
			if (record.definition.physics !== "dynamic" || !record.rigidBody) continue;
			const translation = record.rigidBody.translation();
			const rotation = record.rigidBody.rotation();
			worldPosition.set(translation.x, translation.y, translation.z);
			worldQuaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
			const parent = record.object.parent;
			if (parent) {
				parent.updateWorldMatrix(true, false);
				localPosition.copy(worldPosition);
				parent.worldToLocal(localPosition);
				parent.getWorldQuaternion(parentQuaternion).invert();
				record.object.position.copy(localPosition);
				record.object.quaternion.copy(parentQuaternion.multiply(worldQuaternion));
			} else {
				record.object.position.copy(worldPosition);
				record.object.quaternion.copy(worldQuaternion);
			}
			record.object.updateWorldMatrix(true, true);
			if (record.detectedMesh) {
				record.detectedMesh.position.copy(worldPosition);
				record.detectedMesh.quaternion.copy(worldQuaternion);
				record.detectedMesh.updateWorldMatrix(true, true);
				const virtualBody = record.detectedMesh.getRigidBody;
				virtualBody?.setTranslation(worldPosition, false);
				virtualBody?.setRotation(worldQuaternion, false);
			}
		}
	}
	createPhysics(record) {
		const mode = record.definition.physics ?? false;
		if (!mode || !this.physics) return;
		const geometry = record.physicsGeometry;
		if (!geometry) throw new Error(`Simulator object '${record.id}' has no mesh geometry for physics.`);
		record.object.getWorldPosition(worldPosition);
		record.object.getWorldQuaternion(worldQuaternion);
		const bodyDesc = this.createBodyDesc(mode).setTranslation(worldPosition.x, worldPosition.y, worldPosition.z).setRotation(worldQuaternion);
		const body = this.physics.world.createRigidBody(bodyDesc);
		const vertices = geometryVertices(geometry);
		let colliderDesc = this.physics.RAPIER.ColliderDesc.convexHull(vertices);
		if (!colliderDesc) {
			geometry.computeBoundingBox();
			const size = new THREE.Vector3();
			geometry.boundingBox.getSize(size).multiplyScalar(.5);
			colliderDesc = this.physics.RAPIER.ColliderDesc.cuboid(Math.max(size.x, .001), Math.max(size.y, .001), Math.max(size.z, .001));
		}
		record.rigidBody = body;
		this.physics.world.createCollider(colliderDesc, body);
		geometry.dispose();
		record.physicsGeometry = void 0;
	}
	removePhysics(record) {
		if (this.physics && record.rigidBody) {
			this.physics.world.removeRigidBody(record.rigidBody);
			record.rigidBody = void 0;
		}
		record.physicsGeometry?.dispose();
		record.physicsGeometry = void 0;
	}
	createBodyDesc(mode) {
		return mode === "dynamic" ? this.physics.RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true) : this.physics.RAPIER.RigidBodyDesc.fixed();
	}
	disposeRecord(record) {
		this.removePhysics(record);
		record.object.removeFromParent();
		if (record.ownsObject) disposeObjectTree(record.object);
	}
	dispose() {
		this.reset();
		this.onChanged = void 0;
		this.group = void 0;
		this.physics = void 0;
		this.renderer = void 0;
	}
};
//#endregion
//#region src/simulator/scene/SimulatorPhysics.ts
const handPosition = new THREE.Vector3();
const handInputDelta = new THREE.Vector3();
const identityRotation = new THREE.Quaternion();
/** Physics world isolated to the simulated physical environment. */
var SimulatorPhysics = class {
	constructor(physics, handOptions) {
		this.handOptions = handOptions;
		this.hands = [];
		this.RAPIER = physics.RAPIER;
		this.world = new this.RAPIER.World(physics.options?.gravity ?? {
			x: 0,
			y: -9.81,
			z: 0
		});
		this.world.timestep = physics.timestep;
	}
	constrainHand(index, position, enabled, handOrigin) {
		let hand = this.hands[index];
		if (!this.handOptions.enabled) {
			if (hand?.enabled) {
				hand.enabled = false;
				hand.body.setEnabled(false);
			}
			return;
		}
		if (!enabled) {
			if (hand?.enabled) {
				hand.enabled = false;
				hand.body.setEnabled(false);
			}
			return;
		}
		const tethered = this.clampHandToOrigin(position, handOrigin);
		if (!hand) {
			hand = this.createHand(position);
			this.hands[index] = hand;
			return;
		}
		if (!hand.enabled) {
			hand.enabled = true;
			hand.body.setTranslation(position, true);
			hand.body.setEnabled(true);
			return;
		}
		if (tethered) {
			hand.body.setTranslation(position, true);
			return;
		}
		const translation = hand.body.translation();
		handInputDelta.set(position.x - translation.x, position.y - translation.y, position.z - translation.z);
		if (handInputDelta.lengthSq() > 0) {
			hand.controller.computeColliderMovement(hand.collider, handInputDelta);
			const movement = hand.controller.computedMovement();
			handPosition.set(translation.x + movement.x, translation.y + movement.y, translation.z + movement.z);
			hand.body.setTranslation(handPosition, true);
		} else handPosition.set(translation.x, translation.y, translation.z);
		position.copy(handPosition);
	}
	createHand(position) {
		this.validateHandOptions();
		const body = this.world.createRigidBody(this.RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(position.x, position.y, position.z));
		const collider = this.world.createCollider(this.RAPIER.ColliderDesc.ball(this.handOptions.radius).setFriction(this.handOptions.friction).setRestitution(this.handOptions.restitution), body);
		const controller = this.world.createCharacterController(this.handOptions.contactOffset);
		controller.setSlideEnabled(true);
		controller.setApplyImpulsesToDynamicBodies(true);
		controller.setCharacterMass(this.handOptions.mass);
		return {
			body,
			collider,
			controller,
			enabled: true
		};
	}
	clampHandToOrigin(position, origin) {
		if (!origin) return false;
		handInputDelta.copy(position).sub(origin);
		if (handInputDelta.lengthSq() === 0) return false;
		const hit = this.world.castShape(origin, identityRotation, handInputDelta, new this.RAPIER.Ball(this.handOptions.radius), this.handOptions.contactOffset, 1, false, this.RAPIER.QueryFilterFlags.ONLY_FIXED);
		if (!hit) return false;
		position.copy(origin).addScaledVector(handInputDelta, hit.time_of_impact);
		return true;
	}
	validateHandOptions() {
		if (this.handOptions.radius <= 0) throw new RangeError("Simulator hand physics radius must be positive.");
		if (this.handOptions.contactOffset <= 0 || this.handOptions.contactOffset >= this.handOptions.radius) throw new RangeError("Simulator hand physics contactOffset must be positive and smaller than radius.");
		if (this.handOptions.mass <= 0) throw new RangeError("Simulator hand physics mass must be positive.");
	}
	step() {
		this.world.step();
	}
	dispose() {
		for (const hand of this.hands) if (hand) this.world.removeCharacterController(hand.controller);
		this.hands.length = 0;
		this.world.free();
	}
};
//#endregion
//#region src/simulator/scene/SimulatorWorld.ts
/** World-sensing adapters for the simulator environment. */
var SimulatorWorld = class {
	constructor() {
		this.planeTrackingMode = "auto";
		this.planeLoadGeneration = 0;
		this.suspended = false;
	}
	async init(options, world) {
		this.options = options;
		this.world = world;
		this.planeTrackingMode = options.simulator.planeTracking.mode;
		await world.initializedPromise;
	}
	get currentPlaneTrackingMode() {
		return this.planeTrackingMode;
	}
	/** True when the active environment manifest supplied non-empty hardcoded planes. */
	get hasHardcodedPlanes() {
		return Boolean(this.hardcodedPlanes && this.hardcodedPlanes.length > 0);
	}
	/** True when realistic depth-based plane tracking should drive simulator planes. */
	get isRealisticPlaneTrackingActive() {
		if (!this.options?.world.planes.enabled) return false;
		if (this.planeTrackingMode === "realistic") return true;
		if (this.planeTrackingMode === "hardcoded") return false;
		return !this.hasHardcodedPlanes;
	}
	async preparePlanes(manifest) {
		if (!this.options.world.planes.enabled) return void 0;
		if (this.planeTrackingMode === "realistic") return void 0;
		return this.loadHardcodedPlanes(manifest);
	}
	async loadHardcodedPlanes(manifest) {
		if (!manifest.scenePlanesPath) return [];
		const response = await fetch(manifest.scenePlanesPath, { cache: "no-store" });
		if (!response.ok) throw new Error(`Failed to load simulator planes at ${manifest.scenePlanesPath}: ${response.status} ${response.statusText}`);
		const data = await response.json();
		if (!Array.isArray(data.planes)) throw new Error(`Invalid simulator planes at ${manifest.scenePlanesPath}: expected planes array.`);
		const rootPosition = new THREE.Vector3().fromArray(manifest.position ?? [
			0,
			0,
			0
		]);
		const rootQuaternion = new THREE.Quaternion().fromArray(manifest.quaternion ?? [
			0,
			0,
			0,
			1
		]);
		const rootScale = new THREE.Vector3().fromArray(manifest.scale ?? [
			1,
			1,
			1
		]);
		const matrix = new THREE.Matrix4().compose(rootPosition, rootQuaternion, rootScale);
		return data.planes.map((plane) => {
			const position = new THREE.Vector3(plane.position.x, plane.position.y, plane.position.z).applyMatrix4(matrix);
			const quaternion = rootQuaternion.clone().multiply(new THREE.Quaternion().fromArray(plane.quaternion));
			return {
				type: plane.type,
				area: plane.area * Math.abs(rootScale.x * rootScale.z),
				position,
				quaternion,
				polygon: plane.polygon.map((point) => new THREE.Vector2(point.x * rootScale.x, point.y * rootScale.z)),
				label: plane.label
			};
		});
	}
	commitPlanes(planes, manifest) {
		this.planeLoadGeneration++;
		this.activeManifest = manifest;
		this.trackedPlanes = void 0;
		if (planes !== void 0) this.hardcodedPlanes = planes;
		else if (!manifest?.scenePlanesPath) this.hardcodedPlanes = [];
		else this.hardcodedPlanes = void 0;
		this.applyActivePlanes();
	}
	/**
	* Switches the simulator plane tracking mode at runtime.
	* Updates mode synchronously before any on-demand hardcoded plane fetch.
	*/
	async setPlaneTrackingMode(mode) {
		const wasRealistic = this.isRealisticPlaneTrackingActive;
		this.planeTrackingMode = mode;
		if (this.options) this.options.simulator.planeTracking.mode = mode;
		const generation = ++this.planeLoadGeneration;
		if (!this.options?.world.planes.enabled) return;
		if (mode === "realistic") {
			if (!wasRealistic) this.trackedPlanes = void 0;
			this.applyActivePlanes();
			return;
		}
		if (this.hardcodedPlanes === void 0 && this.activeManifest) {
			const manifest = this.activeManifest;
			this.trackedPlanes = void 0;
			if (!this.suspended) this.world.planes?.setSimulatorPlanes([]);
			const loaded = await this.loadHardcodedPlanes(manifest);
			if (generation !== this.planeLoadGeneration || this.activeManifest !== manifest) return;
			this.hardcodedPlanes = loaded;
		}
		if (!this.isRealisticPlaneTrackingActive) this.trackedPlanes = void 0;
		this.applyActivePlanes();
	}
	/** Publishes planes produced by the depth-based WebWorker plane tracker. */
	setTrackedPlanes(planes) {
		if (!this.isRealisticPlaneTrackingActive || this.suspended) return;
		this.trackedPlanes = planes;
		this.world.planes?.setSimulatorPlanes(planes);
	}
	applyActivePlanes() {
		if (this.suspended || !this.options?.world.planes.enabled || !this.world?.planes) return;
		if (this.isRealisticPlaneTrackingActive) this.world.planes.setSimulatorPlanes(this.trackedPlanes ?? []);
		else if (this.hardcodedPlanes) this.world.planes.setSimulatorPlanes(this.hardcodedPlanes);
		else this.world.planes.setSimulatorPlanes([]);
	}
	suspendSimulatorSensing() {
		this.suspended = true;
		this.world.planes?.clearSimulatorPlanes();
		this.world.meshes?.clearSimulatorMeshes();
	}
	restoreSimulatorPlanes() {
		this.suspended = false;
		this.applyActivePlanes();
	}
	commitMeshes(room, objects) {
		if (!this.world.meshes) return;
		const sources = [];
		if (room) sources.push(...this.createRoomMeshSources(room));
		for (const record of objects.getMeshRecords()) {
			const source = this.createMeshSource(record.object, "other", record.id);
			if (source) sources.push(source);
		}
		const detectedMeshes = this.world.meshes.setSimulatorMeshes(sources);
		const objectMeshes = new Map(sources.flatMap((source, index) => source.simulatorObjectId ? [[source.simulatorObjectId, detectedMeshes[index]]] : []));
		objects.setDetectedMeshes(objectMeshes);
	}
	/** Preserves the original simulator behavior of exposing each room submesh. */
	createRoomMeshSources(root) {
		root.updateWorldMatrix(true, true);
		const sources = [];
		root.traverse((object) => {
			const mesh = object;
			if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
			const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
			sources.push({
				vertices: geometryVertices(geometry),
				indices: geometryIndices(geometry),
				lastChangedTime: 0
			});
			geometry.dispose();
		});
		return sources;
	}
	createMeshSource(object, semanticLabel, simulatorObjectId) {
		const geometry = mergeObjectGeometry(object);
		if (!geometry) return void 0;
		const position = new THREE.Vector3();
		const quaternion = new THREE.Quaternion();
		object.getWorldPosition(position);
		object.getWorldQuaternion(quaternion);
		const source = {
			vertices: geometryVertices(geometry),
			indices: geometryIndices(geometry),
			lastChangedTime: 0,
			semanticLabel,
			position,
			quaternion,
			simulatorObjectId
		};
		geometry.dispose();
		return source;
	}
};
//#endregion
//#region src/simulator/Simulator.ts
var Simulator = class extends Script {
	static {
		this.dependencies = {
			simulatorOptions: SimulatorOptions,
			input: Input,
			interaction: Interaction,
			timer: THREE.Timer,
			camera: THREE.Camera,
			scene: THREE.Scene,
			registry: Registry,
			options: Options,
			depth: Depth,
			world: World
		};
	}
	constructor(renderMainScene, renderer) {
		super();
		this.renderMainScene = renderMainScene;
		this.renderer = renderer;
		this.editorIcon = "simulation";
		this.simulatorScene = new SimulatorScene();
		this.simulatorWorld = new SimulatorWorld();
		this.navMesh = new SimulatorNavMesh();
		this.simulatorObjects = new SimulatorObjectsManager();
		this.objects = this.simulatorObjects;
		this.depth = new SimulatorDepth(this.simulatorScene);
		this.simulatorControllerState = new SimulatorControllerState();
		this.hands = new SimulatorHands(this.simulatorControllerState, this.simulatorScene);
		this.simulatorUser = new SimulatorUser();
		this.userInterface = new SimulatorInterface();
		this.controls = new SimulatorControls(this.simulatorControllerState, this.hands, this.navMesh, this.setStereoRenderMode.bind(this), this.userInterface);
		this.renderDepthPass = false;
		this.renderMode = "default";
		this.stereoCameras = [];
		this.initialized = false;
		this.disposed = false;
		this.backgroundVideo = new SimulatorBackgroundVideo();
		this.useSimulatorObjectDetection = false;
		this.planesEnabled = false;
		this.renderer = renderer;
		this.add(this.simulatorUser);
	}
	get userMovementConstrained() {
		return this.navMesh.constrained;
	}
	moveUser(desiredCameraPosition) {
		this.navMesh.applyUserMovement(this.mainCamera, desiredCameraPosition);
	}
	findRandomUserPath() {
		return this.navMesh.findRandomPathFrom(this.mainCamera.position);
	}
	async init({ simulatorOptions, input, interaction, timer, camera, scene, registry, options, depth, world }) {
		if (this.initialized) return;
		this.disposed = false;
		const renderer = this.renderer ?? registry.get(THREE.WebGLRenderer);
		if (!renderer) throw new Error("Simulator requires a renderer instance.");
		this.renderer = renderer;
		const deviceCamera = registry.get(XRDeviceCamera);
		this.deviceCamera = deviceCamera;
		const physics = registry.get(Physics);
		this.simulatorPhysics = physics && simulatorOptions.physics.enabled ? new SimulatorPhysics(physics, simulatorOptions.handPhysics) : void 0;
		this.options = simulatorOptions;
		this.mainCamera = camera;
		this.displayFov = new SimulatorDisplayFov(camera, this.stereoCameras, simulatorOptions);
		this.displayFov.apply();
		this.mainScene = scene;
		this.registry = registry;
		registry.register(this.navMesh);
		this.world = world;
		this.simulatorScene.add(this.navMesh.debugVisualization);
		this.navMesh.showDebugVisualizations(this.options.navMesh.showDebugVisualizations);
		if (deviceCamera && !this.simulatorCamera && this.options.deviceCamera.enabled) {
			this.simulatorCamera = new SimulatorCamera(renderer);
			this.simulatorCamera.init();
			deviceCamera.registerSimulatorCamera(this.simulatorCamera);
		}
		deviceCamera?.init();
		this.compositor = await createSimulatorCompositor({
			renderer,
			simulatorScene: this.simulatorScene,
			renderMainScene: this.renderMainScene,
			registry,
			simulatorCamera: this.simulatorCamera,
			stencil: options.stencil,
			blendingMode: this.options.blendingMode
		}, this.options.renderToRenderTexture);
		await this.simulatorWorld.init(options, world);
		this.planesEnabled = options.world.planes.enabled;
		if (this.planesEnabled) this.planeTracker = SimulatorPlaneTracker.fromSimulatorOptions(simulatorOptions.planeTracking, { onPlanesUpdated: (planes) => {
			this.simulatorWorld.setTrackedPlanes(planes);
		} });
		this.simulatorObjects.init(renderer, this.simulatorPhysics);
		this.environment = new SimulatorEnvironmentManager(simulatorOptions, renderer, this.simulatorScene, this.simulatorObjects, this.navMesh, this.simulatorWorld, this.simulatorPhysics, this.setVideoPath.bind(this), () => {
			if (this.planeTracker) {
				this.planeTracker.reset();
				this.planeTracker.setActive(this.isRealisticPlaneTrackingActive);
			}
		});
		const initialEnvironment = this.options.environments[this.options.activeEnvironmentIndex];
		if (!initialEnvironment) throw new Error(`Simulator environment index ${this.options.activeEnvironmentIndex} does not exist.`);
		if (!await this.environment.setEnvironment(initialEnvironment) || this.disposed) return;
		this.applyInitialCameraPose(this.activeEnvironmentManifest);
		await this.environment.resolveEnvironmentNames(this.options.environments);
		await this.userInterface.init(simulatorOptions, this.controls, this.hands, input, this.activateEnvironment.bind(this), !!this.simulatorPhysics, {
			isAvailable: () => !!this.activeEnvironmentManifest?.lighting,
			isEnabled: () => this.dayNightEnabled,
			getTimeOfDay: () => this.environment?.timeOfDay ?? 0,
			setEnabled: (enabled) => this.setDayNightEnabled(enabled),
			setTimeOfDay: (timeOfDay) => void this.setTimeOfDay(timeOfDay)
		}, {
			isAvailable: () => this.planesEnabled,
			getMode: () => this.planeTrackingMode,
			setMode: (mode) => this.setPlaneTrackingMode(mode)
		});
		this.useSimulatorObjectDetection = options.world.objects.enabled && options.world.objects.simulatorOverride;
		if (this.useSimulatorObjectDetection && world.objects) {
			this.objectDetectionSource = new SimulatorObjectDetectionSource(camera, this.simulatorScene, this.objects);
			world.objects.setSimulatorSource(this.objectDetectionSource);
		}
		await this.hands.init({
			input,
			physics: this.simulatorPhysics,
			camera,
			simulatorOptions
		});
		this.controls.init({
			camera,
			input,
			interaction,
			timer,
			renderer,
			simulatorOptions
		});
		if (options.depth.enabled) {
			this.renderDepthPass = true;
			await this.depth.init(renderer, camera, depth, { publishToDepth: true });
			this.depth.setExcludedObjects([this.navMesh.debugVisualization]);
		}
		if (this.planeTracker) {
			this.depth.setDepthFrameListener((frame) => {
				this.planeTracker?.submitDepthFrame(frame);
			});
			await this.syncPlaneTrackingState({ resetTracker: true });
		}
		scene.add(camera);
		if (this.options.stereo.enabled) this.setupStereoCameras(camera);
		this.initialized = true;
		this.userInterface.startOverlayInstructionsTimer(this.options, this.controls.simulatorMode);
	}
	async setEnvironment(nameOrPath, manifestPathOrOptions, options) {
		const environment = typeof manifestPathOrOptions === "string" ? {
			name: nameOrPath,
			manifestPath: manifestPathOrOptions
		} : { manifestPath: nameOrPath };
		const resolvedOptions = typeof manifestPathOrOptions === "string" ? options : manifestPathOrOptions;
		await this.activateEnvironment(environment, resolvedOptions);
	}
	async activateEnvironment(environment, { resetCameraPose = false } = {}) {
		if (!this.initialized || !this.environment) throw new Error("Simulator is not initialized.");
		const index = this.options.environments.findIndex((candidate) => candidate.manifestPath === environment.manifestPath);
		if (index !== -1) this.options.activeEnvironmentIndex = index;
		if (!await this.environment.setEnvironment(environment) || this.disposed) return;
		if (resetCameraPose) this.applyInitialCameraPose(this.activeEnvironmentManifest);
		await this.syncPlaneTrackingState({ resetTracker: false });
		if (this.disposed) return;
		this.userInterface.syncLightingState();
		this.userInterface.syncPlaneTrackingState();
	}
	applyInitialCameraPose(manifest) {
		const manifestPose = manifest?.initialCameraPose;
		if (hasInitialCameraPositionOverride(this.options)) this.mainCamera.position.copy(this.options.initialCameraPosition);
		else if (manifestPose?.position) this.mainCamera.position.fromArray(manifestPose.position);
		else this.mainCamera.position.copy(this.options.initialCameraPosition);
		if (manifestPose?.quaternion) this.mainCamera.quaternion.fromArray(manifestPose.quaternion).normalize();
		else this.mainCamera.quaternion.identity();
		this.mainCamera.updateMatrixWorld(true);
		this.navMesh.setDefaultEyeHeight(this.mainCamera.position.y);
	}
	/** Current simulator plane tracking mode (`'auto'`, `'hardcoded'`, or `'realistic'`). */
	get planeTrackingMode() {
		return this.simulatorWorld.currentPlaneTrackingMode;
	}
	/** True when realistic depth-based WebWorker plane tracking is currently active. */
	get isRealisticPlaneTrackingActive() {
		return this.simulatorWorld.isRealisticPlaneTrackingActive;
	}
	/**
	* Switches the simulator plane tracking mode at runtime.
	*/
	async setPlaneTrackingMode(mode) {
		const wasRealistic = this.isRealisticPlaneTrackingActive;
		if (mode !== "realistic") this.planeTracker?.setActive(false);
		await this.simulatorWorld.setPlaneTrackingMode(mode);
		if (this.disposed) return;
		const isNowRealistic = this.isRealisticPlaneTrackingActive;
		await this.syncPlaneTrackingState({ resetTracker: isNowRealistic && !wasRealistic });
		this.userInterface.syncPlaneTrackingState();
	}
	async syncPlaneTrackingState({ resetTracker }) {
		if (!this.planeTracker || this.disposed) return;
		const realisticActive = this.isRealisticPlaneTrackingActive;
		if (resetTracker) this.planeTracker.reset();
		this.planeTracker.setActive(realisticActive);
		if (realisticActive) {
			await this.ensureDepthInitializedForPlaneTracking();
			if (!this.disposed && this.isRealisticPlaneTrackingActive) this.depth.invalidateCache();
		}
	}
	async ensureDepthInitializedForPlaneTracking() {
		if (this.disposed || this.depth.isInitialized || !this.renderer) return;
		if (!this.depthInitPromise) {
			const renderer = this.renderer;
			const camera = this.mainCamera;
			this.depthInitPromise = this.depth.init(renderer, camera, void 0, { publishToDepth: false }).then(() => {
				if (this.disposed) return;
				this.depth.setExcludedObjects([
					this.navMesh.debugVisualization,
					this.hands.leftController,
					this.hands.rightController
				]);
			}).finally(() => {
				this.depthInitPromise = void 0;
			});
		}
		await this.depthInitPromise;
	}
	get activeEnvironment() {
		return this.environment?.activeEnvironment;
	}
	get activeEnvironmentManifest() {
		return this.environment?.manifest;
	}
	/** Returns the named world-space locations for the active environment. */
	getLocations() {
		return this.environment?.manifest?.locations ?? {};
	}
	/**
	* Sets the time of day for the active environment's day/night lighting
	* (0 = day endpoint, 1 = night endpoint). Initializes the lighting lazily
	* on first use. No-op when the active environment declares no day/night
	* lighting.
	*/
	async setTimeOfDay(t) {
		await this.environment?.setTimeOfDay(t);
		this.userInterface.syncLightingState();
	}
	/**
	* Fetches the active environment's night bake ahead of first use so the
	* day/night lighting can start without a visible delay. No-op when the
	* active environment declares no day/night lighting.
	*/
	async preloadDayNight() {
		await this.environment?.preloadDayNight();
	}
	/**
	* Enables or disables day/night lighting for the active environment. The
	* DayNightCycle chunk and the night bake are only fetched on first enable,
	* never at environment load. No-op when the active environment declares no
	* day/night lighting.
	*/
	async setDayNightEnabled(enabled) {
		await this.environment?.setDayNightEnabled(enabled);
		this.userInterface.syncLightingState();
	}
	/** True when day/night lighting is enabled for the active environment. */
	get dayNightEnabled() {
		return this.environment?.dayNightEnabled ?? false;
	}
	physicsStep() {
		this.simulatorPhysics?.step();
		this.simulatorObjects.physicsStep();
	}
	onXRSessionStarted() {
		this.planeTracker?.pause();
		if (this.useSimulatorObjectDetection) this.world?.objects?.clear();
		this.world?.objects?.setSimulatorSource(void 0);
		this.environment?.suspendSensing();
	}
	onXRSessionEnded() {
		if (this.useSimulatorObjectDetection) {
			this.world?.objects?.clear();
			this.world?.objects?.setSimulatorSource(this.objectDetectionSource);
		}
		this.environment?.resumeSensing();
		this.planeTracker?.resume();
		if (this.isRealisticPlaneTrackingActive) this.depth.invalidateCache();
	}
	dispose() {
		this.disposed = true;
		let firstError;
		const cleanups = [
			() => {
				const displayFov = this.displayFov;
				this.displayFov = void 0;
				displayFov?.dispose();
			},
			() => {
				if (this.registry?.get(SimulatorNavMesh) === this.navMesh) this.registry.unregister(SimulatorNavMesh);
				this.registry = void 0;
			},
			() => this.controls.dispose(),
			() => this.userInterface.dispose(),
			() => this.hands.dispose(),
			() => {
				const planeTracker = this.planeTracker;
				this.planeTracker = void 0;
				planeTracker?.dispose();
			},
			() => this.depth.dispose(),
			() => {
				const deviceCamera = this.deviceCamera;
				this.deviceCamera = void 0;
				deviceCamera?.registerSimulatorCamera(void 0);
			},
			() => {
				const simulatorCamera = this.simulatorCamera;
				this.simulatorCamera = void 0;
				simulatorCamera?.dispose();
			},
			() => this.world?.objects?.setSimulatorSource(void 0),
			() => {
				const environment = this.environment;
				this.environment = void 0;
				environment?.dispose();
			},
			() => {
				const simulatorPhysics = this.simulatorPhysics;
				this.simulatorPhysics = void 0;
				simulatorPhysics?.dispose();
			},
			() => this.setVideoPath(void 0),
			() => this.backgroundVideo.dispose(),
			() => {
				const compositor = this.compositor;
				this.compositor = void 0;
				compositor?.dispose();
			}
		];
		for (const cleanup of cleanups) try {
			cleanup();
		} catch (error) {
			firstError ??= error;
		}
		this.renderDepthPass = false;
		this.planesEnabled = false;
		this.depthInitPromise = void 0;
		this.renderer = void 0;
		this.initialized = false;
		if (firstError !== void 0) throw firstError;
	}
	simulatorUpdate() {
		this.controls.update();
		this.hands.update();
		if (this.renderDepthPass) this.depth.update();
		else if (this.isRealisticPlaneTrackingActive && this.depth.isInitialized && this.planeTracker?.wantsDepthFrame(this.mainCamera)) this.depth.update();
	}
	setStereoRenderMode(mode) {
		if (!this.options.stereo.enabled) return;
		this.renderMode = mode;
	}
	setupStereoCameras(camera) {
		const leftCamera = camera.clone();
		const rightCamera = camera.clone();
		leftCamera.layers.disableAll();
		leftCamera.layers.enable(0);
		leftCamera.layers.enable(1);
		rightCamera.layers.disableAll();
		rightCamera.layers.enable(0);
		rightCamera.layers.enable(2);
		leftCamera.position.set(-.063 / 2, 0, 0);
		rightCamera.position.set(AVERAGE_IPD_METERS / 2, 0, 0);
		leftCamera.updateWorldMatrix(true, false);
		rightCamera.updateWorldMatrix(true, false);
		this.stereoCameras.length = 0;
		this.stereoCameras.push(leftCamera, rightCamera);
		camera.add(leftCamera, rightCamera);
		this.setStereoRenderMode("left");
	}
	getRenderCamera() {
		return {
			["default"]: this.mainCamera,
			["left"]: this.stereoCameras[0],
			["right"]: this.stereoCameras[1]
		}[this.renderMode];
	}
	/**
	* Renders one complete simulator frame (physical environment + virtual scene)
	* to the default framebuffer. Called by Core when the simulator is running.
	*/
	renderFrame() {
		if (!this.initialized || !this.compositor) return;
		this.displayFov?.apply();
		this.compositor.renderFrame(this.getRenderCamera(), this.mainCamera);
	}
	setVideoPath(path) {
		this.currentVideoTexture = this.backgroundVideo.setPath(path);
		this.compositor?.setBackgroundVideo(this.currentVideoTexture);
	}
};
//#endregion
export { Simulator };

//# sourceMappingURL=Simulator.js.map