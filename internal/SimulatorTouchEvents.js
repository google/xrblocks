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
* @version v0.25.0
* @commitid 222a798
* @builddate 2026-12-11T15:26:56.320Z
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
//#region src/simulator/events/SimulatorLightingEvents.ts
var SetSimulatorTimeOfDayEvent = class SetSimulatorTimeOfDayEvent extends Event {
	static {
		this.type = "setSimulatorTimeOfDay";
	}
	constructor(timeOfDay) {
		super(SetSimulatorTimeOfDayEvent.type, {
			bubbles: true,
			composed: true
		});
		this.timeOfDay = timeOfDay;
	}
};
var SetSimulatorDayNightEvent = class SetSimulatorDayNightEvent extends Event {
	static {
		this.type = "setSimulatorDayNight";
	}
	constructor(enabled) {
		super(SetSimulatorDayNightEvent.type, {
			bubbles: true,
			composed: true
		});
		this.enabled = enabled;
	}
};
//#endregion
//#region src/simulator/events/SimulatorTouchEvents.ts
var SetSimulatorTouchJoystickEvent = class SetSimulatorTouchJoystickEvent extends Event {
	static {
		this.type = "setSimulatorTouchJoystick";
	}
	constructor(enabled) {
		super(SetSimulatorTouchJoystickEvent.type, {
			bubbles: true,
			composed: true
		});
		this.enabled = enabled;
	}
};
var SetSimulatorTwoFingerWalkEvent = class SetSimulatorTwoFingerWalkEvent extends Event {
	static {
		this.type = "setSimulatorTwoFingerWalk";
	}
	constructor(enabled) {
		super(SetSimulatorTwoFingerWalkEvent.type, {
			bubbles: true,
			composed: true
		});
		this.enabled = enabled;
	}
};
//#endregion
export { SetSimulatorTimeOfDayEvent as i, SetSimulatorTwoFingerWalkEvent as n, SetSimulatorDayNightEvent as r, SetSimulatorTouchJoystickEvent as t };

//# sourceMappingURL=SimulatorTouchEvents.js.map