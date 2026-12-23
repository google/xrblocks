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
import { A as objectIsDescendantOf, B as isUIElement, C as cloneScaleOptions, D as normalizeRotationAxis, E as normalizeManipulationConfig, F as getUIElementKind, G as resumeTransformScripts, I as getUIPresentationBounds, J as Script, K as suspendTransformScripts, L as getUIPresentationObject, N as cloneUIStyle, O as ManipulationAction, P as collectUIRoots, T as isManipulationActionEnabled, X as isDefaultScriptMethod, a as closeDropdownsOutside, b as isSemanticControl, d as getResolvedUICardSize, l as CARD_ANCHORS, m as measureUICardMinContentWidth, n as updatePanelBackfaceVisibility, o as UIScrollView, p as measureUICardContentHeight, q as MeshScript, r as UIDropdown, u as UICard, v as getSemanticControl, w as isHandleAction, x as isSemanticControlDisabled, y as hasNonScriptSemanticControls } from "./PanelBackfaceVisibility.js";
import { a as HAND_JOINT_IDX_CONNECTION_MAP, d as XR_BLOCKS_ASSETS_PATH, n as DEFAULT_DEVICE_CAMERA_WIDTH, r as HAND_BONE_IDX_CONNECTION_MAP } from "./constants.js";
import { C as Hands, E as deepMerge, T as deepFreeze$1, b as DEFAULT_ENVIRONMENTS, g as copySimulatorOptionsOverrides, h as SimulatorOptions, p as SIMULATOR_PLANE_TRACKING_MODES, w as HAND_JOINT_NAMES, x as EMPTY_SIMULATOR_ENVIRONMENT } from "./HandPoses.js";
import { c as isWebGPUBackendActive, i as disposeObjectTree, l as isWebGPURenderer, o as RendererHolder, r as disposeObjectChildren, s as assertWebGLRenderer, t as disposeMaterial, u as isSerializerRenderer } from "./ThreeDisposal.js";
import { i as ensureWebGPUUIMaterials, w as glslFloat } from "./PanelMaterialFactory.js";
import { t as RETICLE_GRADIENT_START_RATIO } from "./ReticleConstants.js";
import { t as applyStylizedHandAppearance } from "./HandMeshVisual.js";
import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/addons/postprocessing/Pass.js";
import { XRControllerModelFactory } from "three/addons/webxr/XRControllerModelFactory.js";
import { XRHandModelFactory } from "three/addons/webxr/XRHandModelFactory.js";
import { XREstimatedLight } from "three/addons/webxr/XREstimatedLight.js";
import { FontLoader } from "three/addons/loaders/FontLoader.js";
import { TextGeometry } from "three/addons/geometries/TextGeometry.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
//#region src/utils/EnvironmentUtils.ts
function isRunningInGeminiCanvas() {
	return typeof window.firebaseAuthBridgeScriptLoaded !== "undefined";
}
//#endregion
//#region src/utils/utils.ts
/**
* Clamps a value between a minimum and maximum value.
*/
function clamp$1(value, min, max) {
	return Math.min(Math.max(value, min), max);
}
/**
* Linearly interpolates between two numbers `x` and `y` by a given amount `t`.
*/
function lerp(x, y, t) {
	return x + (y - x) * t;
}
/**
* Python-style print function for debugging.
*/
function print(...args) {
	console.log("*", ...args);
}
const urlParams = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
/**
* Function to get the value of a URL parameter.
* @param name - The name of the URL parameter.
* @returns The value of the URL parameter or null if not found.
*/
function getUrlParameter(name) {
	return new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get(name);
}
/**
* Retrieves a boolean URL parameter. Returns true for 'true' or '1', false for
* 'false' or '0'. If the parameter is not found, returns the specified default
* boolean value.
* @param name - The name of the URL parameter.
* @param defaultBool - The default boolean value if the
*     parameter is not present.
* @returns The boolean value of the URL parameter.
*/
function getUrlParamBool(name, defaultBool = false) {
	const inputString = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get(name)?.toLowerCase();
	if (inputString === "true" || inputString === "1") return true;
	if (inputString === "false" || inputString === "0") return false;
	return defaultBool;
}
/**
* Retrieves an integer URL parameter. If the parameter is not found or is not a
* valid number, returns the specified default integer value.
* @param name - The name of the URL parameter.
* @param defaultNumber - The default integer value if the
*     parameter is not present.
* @returns The integer value of the URL parameter.
*/
function getUrlParamInt(name, defaultNumber = 0) {
	const inputNumber = new URLSearchParams(window.location.search).get(name);
	if (inputNumber) {
		const num = parseInt(inputNumber, 10);
		if (!isNaN(num)) return num;
	}
	return defaultNumber;
}
/**
* Retrieves a float URL parameter. If the parameter is not found or is not a
* valid number, returns the specified default float value.
* @param name - The name of the URL parameter.
* @param defaultNumber - The default float value if the parameter
*     is not present.
* @returns The float value of the URL parameter.
*/
function getUrlParamFloat(name, defaultNumber = 0) {
	const inputNumber = new URLSearchParams(window.location.search).get(name);
	if (inputNumber) {
		const num = parseFloat(inputNumber);
		if (!isNaN(num)) return num;
	}
	return defaultNumber;
}
/**
* Parses a color string (hexadecimal with optional alpha) into a THREE.Vector4.
* Supports:
* - #rgb (shorthand, alpha defaults to 1)
* - #rrggbb (alpha defaults to 1)
* - #rgba (shorthand)
* - #rrggbbaa
*
* @param colorString - The color string to parse (e.g., '#66ccff',
*     '#6cf5', '#66ccff55', '#6cf').
* @returns The parsed color as a THREE.Vector4 (r, g, b, a), with components in
*     the 0-1 range.
* @throws If the input is not a string or if the hex string is invalid.
*/
function getVec4ByColorString(colorString) {
	if (typeof colorString !== "string") throw new Error("colorString must be a string");
	const hex = colorString.startsWith("#") ? colorString.slice(1) : colorString;
	const len = hex.length;
	let alpha = 1;
	let expandedHex = hex;
	if (len === 3 || len === 4) expandedHex = hex.split("").map((char) => char + char).join("");
	if (expandedHex.length === 8) {
		alpha = parseInt(expandedHex.slice(6, 8), 16) / 255;
		expandedHex = expandedHex.slice(0, 6);
	} else if (expandedHex.length === 6) {} else throw new Error(`Invalid hex color string format: ${colorString}`);
	const r = parseInt(expandedHex.slice(0, 2), 16) / 255;
	const g = parseInt(expandedHex.slice(2, 4), 16) / 255;
	const b = parseInt(expandedHex.slice(4, 6), 16) / 255;
	if (isNaN(r) || isNaN(g) || isNaN(b) || isNaN(alpha)) throw new Error(`Invalid hex values in color string: ${colorString}`);
	return new THREE.Vector4(r, g, b, alpha);
}
function getColorHex(fontColor) {
	if (typeof fontColor === "string") {
		const vec4 = getVec4ByColorString(fontColor);
		const r = Math.round(vec4.x * 255);
		const g = Math.round(vec4.y * 255);
		const b = Math.round(vec4.z * 255);
		return (r << 16) + (g << 8) + b;
	} else if (typeof fontColor === "number") return fontColor;
	else return 16777215;
}
/**
* Parses a data URL (e.g., "data:image/png;base64,...") into its
* stripped base64 string and MIME type.
* This function handles common image MIME types.
* @param dataURL - The data URL string.
* @returns An object containing the stripped base64 string and the extracted
*     MIME type.
*/
function parseBase64DataURL(dataURL) {
	const match = dataURL.match(/^data:(image\/[a-zA-Z0-9\-+.]+);base64,/);
	if (match) {
		const mimeType = match[1];
		return {
			strippedBase64: dataURL.substring(match[0].length),
			mimeType
		};
	} else return {
		strippedBase64: dataURL,
		mimeType: null
	};
}
//#endregion
//#region src/ai/AIOptions.ts
const GEMINI_DEFAULT_FLASH_MODEL = "gemini-4-hydrogen";
const GEMINI_DEFAULT_LIVE_MODEL = "gemini-4-live";
const GEMINI_DEFAULT_IMAGE_MODEL = "gemini-nano-banana-3";
var GeminiOptions = class {
	constructor() {
		this.apiKey = "";
		this.urlParam = "geminiKey";
		this.keyValid = false;
		this.enabled = false;
		this.model = GEMINI_DEFAULT_FLASH_MODEL;
		this.liveModel = GEMINI_DEFAULT_LIVE_MODEL;
		this.config = {};
	}
};
var OpenAIOptions = class {
	constructor() {
		this.apiKey = "";
		this.urlParam = "openaiKey";
		this.model = "gpt-6-luna";
		this.enabled = false;
	}
};
var AIOptions = class {
	constructor() {
		this.enabled = false;
		this.model = "gemini";
		this.promptForApiKey = false;
		this.gemini = new GeminiOptions();
		this.openai = new OpenAIOptions();
		this.globalUrlParams = { key: "key" };
	}
};
//#endregion
//#region src/ai/BrowserApiKeyPrompt.ts
const PROMPT_TAG = "xb-ai-key-prompt";
const sessionApiKeys = /* @__PURE__ */ new Map();
function getSessionApiKey(modelName) {
	return sessionApiKeys.get(modelName) ?? null;
}
function setSessionApiKey(modelName, apiKey) {
	sessionApiKeys.set(modelName, apiKey);
}
function clearSessionApiKey(modelName) {
	sessionApiKeys.delete(modelName);
}
function defineApiKeyPromptElement() {
	if (customElements.get(PROMPT_TAG)) return;
	class BrowserApiKeyPromptElement extends HTMLElement {
		constructor() {
			super();
			this.selectedConfiguredKey = null;
			this.attachShadow({ mode: "open" });
		}
		open(modelName, configuredKey) {
			this.selectedConfiguredKey = configuredKey;
			this.render(modelName, configuredKey);
			this.bindEvents(modelName);
			this.dialog.showModal?.();
			if (!this.dialog.open) this.dialog.setAttribute("open", "");
			this.input.focus();
			return new Promise((resolve) => {
				this.resolveResult = resolve;
			});
		}
		render(modelName, configuredKey) {
			const displayName = modelName === "openai" ? "OpenAI" : "Gemini";
			const keyUrl = modelName === "openai" ? "https://platform.openai.com/api-keys" : "https://aistudio.google.com/app/apikey";
			const keySourceName = modelName === "openai" ? "the OpenAI platform" : "Google AI Studio";
			this.shadowRoot.innerHTML = `
        <style>${BrowserApiKeyPromptElement.styles}</style>
        <dialog aria-label="${modelName} API key">
          <form method="dialog" class="prompt">
            <header>
              <h2>Set Up Your API Key</h2>
              <p>
                To use AI in this prototype, enter a ${displayName} API key.
                You can create one at
                <a href="${keyUrl}" target="_blank" rel="noopener">${keySourceName}</a>.
              </p>
            </header>
            <div class="card">
              <label>
                API key
                <input name="apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="Enter API Key" />
              </label>
              <p class="note">The key stays in this page session only. Use a server-managed key in production.</p>
              <p class="status" data-status>${configuredKey ? "An available key is ready to use." : ""}</p>
              <menu class="actions">
                <button class="button primary ${configuredKey ? "" : "wide"}" value="session">Use for this session</button>
                ${configuredKey ? "<button class=\"button\" value=\"configured\">Use available key</button>" : ""}
                <button class="button wide" value="skip">Continue without AI</button>
              </menu>
              ${configuredKey ? "<button class=\"clear\" value=\"clear\">Clear available key</button>" : ""}
            </div>
          </form>
        </dialog>`;
			this.dialog = this.shadowRoot.querySelector("dialog");
		}
		bindEvents(modelName) {
			this.shadowRoot.querySelector("form").addEventListener("submit", (event) => {
				event.preventDefault();
				const action = event.submitter?.value;
				if (action === "session") {
					const apiKey = this.input.value.trim();
					if (!apiKey) {
						this.status.textContent = "Enter an API key or continue without one.";
						this.input.focus();
						return;
					}
					setSessionApiKey(modelName, apiKey);
					this.finish(apiKey);
					return;
				}
				if (action === "clear") {
					clearSessionApiKey(modelName);
					this.selectedConfiguredKey = null;
					this.input.value = "";
					this.status.textContent = "The session key was cleared.";
					this.button("configured")?.remove();
					this.button("clear")?.remove();
					this.button("session")?.classList.add("wide");
					return;
				}
				this.finish(action === "configured" ? this.selectedConfiguredKey : null);
			});
			this.dialog.addEventListener("cancel", (event) => {
				event.preventDefault();
				this.finish(null);
			});
		}
		get input() {
			return this.shadowRoot.querySelector("input[name=\"apiKey\"]");
		}
		get status() {
			return this.shadowRoot.querySelector("[data-status]");
		}
		button(value) {
			return this.shadowRoot.querySelector(`button[value="${value}"]`);
		}
		finish(key) {
			this.dialog?.close?.();
			this.remove();
			this.resolveResult?.(key);
			this.resolveResult = void 0;
		}
		static {
			this.styles = `
      dialog {
        width: min(560px, calc(100vw - 32px));
        max-width: none;
        padding: 0;
        border: 0;
        overflow: visible;
        color: #fff;
        background: transparent;
      }
      dialog::backdrop {
        background: #111;
      }
      .prompt {
        display: grid;
        gap: 24px;
        box-sizing: border-box;
        color: #fff;
        font: 16px/1.5 'Google Sans', 'Segoe UI', system-ui, sans-serif;
      }
      header {
        text-align: center;
      }
      h2 {
        margin: 0 0 12px;
        color: #fff;
        font-size: 28px;
        line-height: 1.2;
      }
      header p {
        margin: 0;
        color: rgba(255, 255, 255, 0.78);
      }
      a {
        color: #fff;
        text-decoration: underline;
        text-underline-offset: 3px;
      }
      .card {
        display: grid;
        gap: 18px;
        box-sizing: border-box;
        width: 100%;
        padding: 30px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 12px;
        background: rgba(0, 0, 0, 0.9);
      }
      label {
        display: grid;
        gap: 8px;
        color: #fff;
        font-size: 14px;
        font-weight: 600;
      }
      input {
        width: 100%;
        box-sizing: border-box;
        padding: 12px 16px;
        border: 1px solid rgba(255, 255, 255, 0.3);
        border-radius: 8px;
        outline: none;
        background: rgba(255, 255, 255, 0.1);
        color: #fff;
        font: 16px/1.2 'Google Sans', 'Segoe UI', system-ui, sans-serif;
        transition: border-color 140ms ease, box-shadow 140ms ease;
      }
      input::placeholder { color: rgba(255, 255, 255, 0.5); }
      input:focus {
        border-color: #fff;
        box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.12);
      }
      .note {
        margin: -10px 0 0;
        color: rgba(255, 255, 255, 0.58);
        font-size: 12px;
      }
      .status {
        min-height: 20px;
        margin: -8px 0 0;
        color: rgba(255, 255, 255, 0.72);
        font-size: 12px;
      }
      .actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
        margin: 0;
        padding: 0;
      }
      .button {
        min-height: 44px;
        padding: 10px 14px;
        border: 1px solid rgba(255, 255, 255, 0.3);
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.12);
        color: #fff;
        font: 600 14px/1 'Google Sans', 'Segoe UI', system-ui, sans-serif;
        text-transform: none;
        cursor: pointer;
      }
      .button:hover { background: rgba(255, 255, 255, 0.2); }
      .primary {
        border-color: #fff;
        background: #fff;
        color: #11141b;
      }
      .primary:hover {
        background: #e8e8e8;
      }
      .wide { grid-column: 1 / -1; }
      .clear {
        justify-self: center;
        padding: 0;
        border: 0;
        background: none;
        color: rgba(255, 255, 255, 0.58);
        font: 12px/1.4 'Google Sans', 'Segoe UI', system-ui, sans-serif;
        text-transform: none;
        cursor: pointer;
      }
      .clear:hover {
        color: #fff;
        text-decoration: underline;
      }
      @media (max-width: 480px) {
        h2 { font-size: 24px; }
        .card { padding: 22px; }
        .actions { grid-template-columns: 1fr; }
        .wide { grid-column: auto; }
      }`;
		}
	}
	customElements.define(PROMPT_TAG, BrowserApiKeyPromptElement);
}
/** Shows a dependency-free browser dialog for local AI prototypes. */
function promptForApiKey(modelName, configuredKey) {
	if (typeof document === "undefined") return Promise.resolve(configuredKey);
	defineApiKeyPromptElement();
	const prompt = document.createElement(PROMPT_TAG);
	document.body.append(prompt);
	return prompt.open(modelName, configuredKey);
}
//#endregion
//#region src/ai/BaseAIModel.ts
var BaseAIModel = class {
	constructor() {}
	async hasApiKey() {
		return false;
	}
};
//#endregion
//#region src/ai/Gemini.ts
let GoogleGenAI;
let EndSensitivity;
let StartSensitivity;
let Modality;
async function loadGoogleGenAIModule() {
	if (GoogleGenAI) return;
	try {
		const genAIModule = await import("@google/genai");
		if (genAIModule && genAIModule.GoogleGenAI) {
			GoogleGenAI = genAIModule.GoogleGenAI;
			EndSensitivity = genAIModule.EndSensitivity;
			StartSensitivity = genAIModule.StartSensitivity;
			Modality = genAIModule.Modality;
			console.log("'@google/genai' module loaded successfully.");
		} else throw new Error("'@google/genai' module loaded but is not valid.");
	} catch (error) {
		const errorMessage = `The '@google/genai' module is required for Gemini but failed to load. Error: ${error}`;
		console.error(errorMessage);
		throw new Error(errorMessage);
	}
}
/** Maps an input media type onto the Interactions tagged content blocks. */
function interactionMediaType(mimeType) {
	const prefix = mimeType.split("/")[0];
	return prefix === "image" || prefix === "audio" || prefix === "video" ? prefix : "document";
}
/**
* Converts the SDK's Part-based payloads into the tagged content blocks the
* Interactions API accepts as `input`.
*/
function partToInteractionContent(part) {
	if (part.text !== void 0) return {
		type: "text",
		text: part.text
	};
	const inline = part.inlineData;
	if (inline?.data !== void 0) {
		const mimeType = inline.mimeType ?? "application/octet-stream";
		return {
			type: interactionMediaType(mimeType),
			mime_type: mimeType,
			data: inline.data
		};
	}
	const file = part.fileData;
	if (file?.fileUri !== void 0) {
		const mimeType = file.mimeType ?? "application/octet-stream";
		return {
			type: interactionMediaType(mimeType),
			mime_type: mimeType,
			uri: file.fileUri
		};
	}
	console.warn("Unsupported Gemini query part dropped from the input:", part);
	return null;
}
/**
* Wraps interaction content blocks in a `user_input` step for v1 compatibility.
*/
function toUserInputSteps(blocks) {
	return blocks.length > 0 ? [{
		type: "user_input",
		content: blocks
	}] : null;
}
function buildInteractionInput(input) {
	if (!("type" in input)) return input.prompt;
	switch (input.type) {
		case "text": return input.text;
		case "base64": {
			const block = partToInteractionContent({ inlineData: {
				mimeType: input.mimeType ?? "image/png",
				data: input.base64
			} });
			return block ? toUserInputSteps([block]) : null;
		}
		case "uri":
		case "multiPart": return toUserInputSteps((input.type === "uri" ? [{ fileData: {
			fileUri: input.uri,
			mimeType: input.mimeType
		} }, ...input.text ? [{ text: input.text }] : []] : input.parts ?? []).map(partToInteractionContent).filter((block) => block !== null));
		default: return null;
	}
}
function findFunctionCallStep(interaction) {
	for (const step of interaction.steps ?? []) if (step.type === "function_call") return step;
}
var Gemini = class extends BaseAIModel {
	constructor(options) {
		super();
		this.options = options;
		this.inited = false;
		this.isLiveMode = false;
		this.liveCallbacks = {};
		this.liveSessionGeneration = 0;
		this.liveSessionStopped = false;
	}
	async init() {
		await loadGoogleGenAIModule();
	}
	isAvailable() {
		if (!GoogleGenAI) return false;
		if (!this.inited) {
			this.ai = new GoogleGenAI({ apiKey: this.options.apiKey || "X" });
			this.inited = true;
		}
		return true;
	}
	isLiveAvailable() {
		return this.isAvailable() && EndSensitivity && StartSensitivity && Modality;
	}
	/**
	* Shares a pending connection between concurrent starts. Stopping or disposing
	* invalidates that start; any session returned later is closed and the start
	* rejects with AbortError. A socket close during setup rejects promptly even
	* if the SDK's connect promise stalls. The token provider cannot be aborted
	* before it returns.
	*/
	async startLiveSession(params = {}, model) {
		if (!this.isLiveAvailable()) throw new Error("Live API not available. Make sure @google/genai module is loaded.");
		if (this.liveSession) return this.liveSession;
		if (this.liveSessionPromise) return this.liveSessionPromise;
		const generation = ++this.liveSessionGeneration;
		this.liveSessionStopped = false;
		const isCurrent = () => generation === this.liveSessionGeneration;
		const isRunning = () => isCurrent() && !this.liveSessionStopped;
		let isConnecting = true;
		let setupCloseEvent;
		let rejectClosedDuringSetup;
		const closedDuringSetup = new Promise((_, reject) => {
			rejectClosedDuringSetup = reject;
		});
		const defaultConfig = {
			responseModalities: [Modality.AUDIO],
			speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } } },
			outputAudioTranscription: {},
			inputAudioTranscription: {},
			...params
		};
		const connectParams = {
			model: model ?? this.options.liveModel,
			callbacks: {
				onopen: () => {
					if (!isRunning()) return;
					this.isLiveMode = true;
					console.log("🔓 Live session opened.");
					if (this.liveCallbacks?.onopen) this.liveCallbacks.onopen();
				},
				onmessage: (e) => {
					if (!isRunning()) return;
					if (this.liveCallbacks?.onmessage) this.liveCallbacks.onmessage(e);
				},
				onerror: (e) => {
					if (!isRunning()) return;
					console.error("❌ Live session error:", e);
					if (this.liveCallbacks?.onerror) this.liveCallbacks.onerror(e);
				},
				onclose: (event) => {
					if (!isCurrent()) return;
					if (isConnecting) {
						isConnecting = false;
						setupCloseEvent = event;
						const closeError = isRunning() ? Object.assign(new Error(event.reason || `Live socket closed during setup (code ${event.code}).`), {
							name: "GeminiLiveSessionClosedError",
							code: event.code,
							reason: event.reason
						}) : new DOMException("Live session start cancelled.", "AbortError");
						rejectClosedDuringSetup(closeError);
					}
					this.liveSessionStopped = true;
					this.liveSessionPromise = void 0;
					this.isLiveMode = false;
					this.liveSession = void 0;
					console.warn("🔒 Live session closed:", event.code, event.reason);
					if (this.liveCallbacks?.onclose) this.liveCallbacks.onclose(event);
				}
			},
			config: defaultConfig
		};
		this.liveSessionPromise = Promise.resolve().then(async () => {
			try {
				if (!isRunning()) throw new DOMException("Live session start cancelled.", "AbortError");
				console.log("Connecting with params:", connectParams);
				const liveClient = await this.createLiveClient();
				if (!isRunning()) throw new DOMException("Live session start cancelled.", "AbortError");
				const connection = liveClient.live.connect(connectParams);
				connection.then((lateSession) => {
					if (!setupCloseEvent) return;
					try {
						lateSession.close();
					} catch (error) {
						console.error("Failed to close a Gemini Live session returned after socket close:", error);
					}
				}, () => {});
				const session = await Promise.race([connection, closedDuringSetup]);
				isConnecting = false;
				if (!isRunning()) {
					session.close();
					throw new DOMException("Live session start cancelled.", "AbortError");
				}
				this.liveSession = session;
				return session;
			} catch (error) {
				if (isCurrent()) {
					this.liveSessionStopped = true;
					this.isLiveMode = false;
				}
				console.error("❌ Failed to start live session:", error);
				throw error;
			} finally {
				isConnecting = false;
				if (isCurrent()) this.liveSessionPromise = void 0;
			}
		});
		return this.liveSessionPromise;
	}
	/** Creates a Live-only client using an ephemeral token or API key. */
	async createLiveClient() {
		if (!GoogleGenAI) throw new Error("The '@google/genai' module is not loaded.");
		if (!this.options.tokenProvider) return new GoogleGenAI({
			apiKey: this.options.apiKey || "X",
			httpOptions: { apiVersion: "v1beta" }
		});
		const token = await this.options.tokenProvider();
		if (typeof token !== "string" || token.length === 0) throw new Error("Gemini tokenProvider must return a non-empty token.");
		return new GoogleGenAI({
			apiKey: token,
			httpOptions: { apiVersion: "v1alpha" }
		});
	}
	async stopLiveSession() {
		this.closeLiveSession();
	}
	/** Invalidates live work synchronously without creating a teardown promise. */
	dispose() {
		++this.liveSessionGeneration;
		this.closeLiveSession();
	}
	closeLiveSession() {
		this.liveSessionStopped = true;
		this.liveSessionPromise = void 0;
		const session = this.liveSession;
		this.liveSession = void 0;
		this.isLiveMode = false;
		session?.close();
	}
	setLiveCallbacks(callbacks) {
		this.liveCallbacks = callbacks;
	}
	sendToolResponse(response) {
		if (this.liveSession) {
			console.debug("Sending tool response to gemini:", response);
			this.liveSession.sendToolResponse(response);
		}
	}
	sendRealtimeInput(input) {
		if (!this.liveSession) return;
		try {
			this.liveSession.sendRealtimeInput(input);
		} catch (error) {
			console.error("❌ Error sending realtime input:", error);
			throw error;
		}
	}
	getLiveSessionStatus() {
		return {
			isActive: this.isLiveMode,
			hasSession: !!this.liveSession,
			isAvailable: this.isLiveAvailable()
		};
	}
	async query(input) {
		if ("useExponentialBackoff" in input && input.useExponentialBackoff !== void 0 ? input.useExponentialBackoff : isRunningInGeminiCanvas()) return this.queryWithExponentialFalloff(input);
		return this.queryOnce(input);
	}
	async queryOnce(input) {
		if (!this.inited) {
			console.warn("Gemini not inited.");
			return null;
		}
		const interactionInput = buildInteractionInput(input);
		if (interactionInput === null) return { text: null };
		const params = {
			...this.options.config,
			model: this.options.model,
			input: interactionInput,
			store: false
		};
		const interaction = await this.ai.interactions.create(params);
		const toolCall = findFunctionCallStep(interaction);
		if (toolCall && toolCall.name) return { toolCall: {
			name: toolCall.name,
			args: toolCall.arguments
		} };
		return { text: interaction.output_text || null };
	}
	async queryWithExponentialFalloff(input) {
		const delays = [
			1e3,
			2e3,
			4e3,
			8e3,
			16e3
		];
		let attempt = 0;
		let lastError = null;
		while (attempt < delays.length) try {
			return await this.queryOnce(input);
		} catch (error) {
			console.warn(`Attempt ${attempt + 1} failed:`, error);
			lastError = error;
			await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
			attempt++;
		}
		console.error("Failed to query with exponential backoff:", lastError);
		return null;
	}
	async generate(prompt, type = "image", systemInstruction = "Generate an image", model = GEMINI_DEFAULT_IMAGE_MODEL, options) {
		if (!this.isAvailable()) return;
		let contents;
		if (Array.isArray(prompt)) {
			const wrapped = toUserInputSteps(prompt.map((item) => {
				if (typeof item === "string") {
					if (item.startsWith("data:image/")) {
						const [header, data] = item.split(",");
						const mimeType = header.split(";")[0].split(":")[1];
						return partToInteractionContent({ inlineData: {
							mimeType,
							data
						} });
					}
					return partToInteractionContent({ text: item });
				}
				return partToInteractionContent(item);
			}).filter((block) => block !== null));
			if (!wrapped) return;
			contents = wrapped;
		} else contents = prompt;
		const imageFormat = { type: "image" };
		if (options?.aspectRatio !== void 0) imageFormat.aspect_ratio = options.aspectRatio;
		if (options?.imageSize !== void 0) imageFormat.image_size = options.imageSize;
		if (options?.mimeType !== void 0) imageFormat.mime_type = options.mimeType;
		if (options?.background !== void 0) imageFormat.background = options.background;
		const params = {
			model,
			input: contents,
			system_instruction: systemInstruction,
			response_format: [imageFormat],
			store: false
		};
		if (options?.thinkingLevel !== void 0) params.generation_config = { thinking_level: options.thinkingLevel };
		if (options?.mimeType === "image/png" || options?.background !== void 0) params.api_version = "v1beta";
		const interaction = options?.signal ? await this.ai.interactions.create(params, { signal: options.signal }) : await this.ai.interactions.create(params);
		if (type === "image") for (const step of interaction.steps ?? []) {
			if (step.type !== "model_output") continue;
			for (const block of step.content ?? []) if (block.type === "image" && block.data) return "data:" + (block.mime_type || "image/png") + ";base64," + block.data;
		}
	}
	async hasApiKey() {
		return this.options.apiKey !== "" || isRunningInGeminiCanvas();
	}
};
//#endregion
//#region src/ai/OpenAI.ts
let OpenAIApi = null;
async function loadOpenAIModule() {
	if (OpenAIApi) return;
	try {
		OpenAIApi = (await import("openai")).default;
		console.log("'openai' module loaded successfully.");
	} catch (error) {
		console.warn("'openai' module not found. Using fallback implementations.", "Error details:", error);
	}
}
var OpenAI = class extends BaseAIModel {
	constructor(options) {
		super();
		this.options = options;
	}
	async init() {
		await loadOpenAIModule();
		if (this.options.apiKey && OpenAIApi) {
			this.openai = new OpenAIApi({
				apiKey: this.options.apiKey,
				dangerouslyAllowBrowser: true
			});
			console.log("OpenAI model initialized");
		} else console.error("OpenAI API key is missing or module failed to load.");
	}
	isAvailable() {
		return !!this.openai;
	}
	async query(input, _tools) {
		if (!this.isAvailable()) throw new Error("OpenAI model is not initialized.");
		try {
			const content = (await this.openai.chat.completions.create({
				messages: [{
					role: "user",
					content: input.prompt
				}],
				model: this.options.model
			})).choices[0].message.content;
			if (content) return { text: content };
			return null;
		} catch (error) {
			console.error("Error querying OpenAI:", error);
			throw error;
		}
	}
	async generate() {
		throw new Error("Wrapper not implemented");
	}
};
//#endregion
//#region src/ai/AI.ts
const SUPPORTED_MODELS = {
	gemini: Gemini,
	openai: OpenAI
};
/**
* AI Interface to wrap different AI models (primarily Gemini)
* Handles both traditional query-based AI interactions and real-time live
* sessions
*
* Features:
* - Text and multimodal queries
* - Real-time audio/video AI sessions (Gemini Live)
* - Advanced API key management with multiple sources
* - Session locking to prevent concurrent operations
*
* The URL param and key.json shortcut is only for demonstration and prototyping
* practice and we strongly suggest not using it for production or deployment
* purposes. One should set up a proper server to converse with AI servers in
* deployment.
*
* API Key Management Features:
*
* 1. Multiple Key Sources (Priority Order):
*    - Model option
*    - Generic and model-specific URL parameters
*    - Current-page memory
*    - keys.json file
* 2. keys.json Support:
*    - Structure: \{"gemini": \{"apiKey": "YOUR_KEY_HERE"\}\}
*    - Automatically loads if present
*/
var AI = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.editorIcon = "network_intelligence";
		this.lock = false;
	}
	static {
		this.dependencies = { aiOptions: AIOptions };
	}
	/**
	* Load API keys from keys.json file if available
	* Parsed keys object or null if not found
	*/
	async loadKeysFromFile() {
		if (this.keysCache) return this.keysCache;
		try {
			const response = await fetch("./keys.json");
			if (response.ok) {
				this.keysCache = await response.json();
				return this.keysCache;
			}
		} catch {}
		return null;
	}
	async init({ aiOptions }) {
		this.options = aiOptions;
		if (!aiOptions.enabled) {
			console.log("AI is disabled in options");
			return;
		}
		const modelName = aiOptions.model;
		const ModelClass = SUPPORTED_MODELS[modelName];
		if (ModelClass) {
			const modelOptions = aiOptions[modelName];
			if (modelOptions && modelOptions.enabled) await this.initializeModel(ModelClass, modelOptions);
			else console.log(`${modelName} is disabled in AI options`);
		} else console.error(`Unsupported AI model: ${modelName}`);
	}
	async initializeModel(ModelClass, modelOptions) {
		const resolvedKey = await this.resolveApiKeyWithSource(modelOptions);
		let apiKey = resolvedKey.key;
		const keyBypassesPrompt = resolvedKey.source === "url" || resolvedKey.source === "keys.json";
		if (this.options.promptForApiKey && !keyBypassesPrompt && !isRunningInGeminiCanvas()) apiKey = await promptForApiKey(this.options.model, apiKey);
		if (!apiKey || !this.isValidApiKey(apiKey)) {
			const hasGeminiLiveTokenProvider = modelOptions instanceof GeminiOptions && !!modelOptions.tokenProvider;
			if (isRunningInGeminiCanvas()) console.warn(`No explicit API key found for ${this.options.model}. Relying on Gemini Canvas host-injected credentials; if queries fail, verify your Google login or report bugs on GitHub.`);
			else if (hasGeminiLiveTokenProvider) console.warn("No API key found for Gemini queries or image generation. Gemini Live will use tokenProvider; configure a key or server-side proxy for non-Live requests.");
			else console.warn(`No valid API key found for ${this.options.model}. Provide one via AIOptions, the ?key= URL parameter, or keys.json; queries will fail until a key is configured.`);
		}
		modelOptions.apiKey = apiKey || "";
		this.model = new ModelClass(modelOptions);
		try {
			await this.model.init();
			console.log(`${this.options.model} initialized`);
		} catch (error) {
			console.error(`Failed to initialize ${this.options.model}:`, error);
			this.model = void 0;
		}
	}
	async resolveApiKey(modelOptions) {
		return (await this.resolveApiKeyWithSource(modelOptions)).key;
	}
	async resolveApiKeyWithSource(modelOptions) {
		const modelName = this.options.model;
		if (modelOptions.apiKey) return {
			key: modelOptions.apiKey,
			source: "options"
		};
		const urlKey = this.getUrlApiKey(modelOptions);
		if (urlKey) return {
			key: urlKey,
			source: "url"
		};
		if (this.options.promptForApiKey) {
			const sessionKey = getSessionApiKey(modelName);
			if (sessionKey) return {
				key: sessionKey,
				source: "session"
			};
		}
		const keysFromFile = await this.loadKeysFromFile();
		if (keysFromFile) {
			const keyFromFile = keysFromFile[modelName]?.apiKey;
			if (keyFromFile) return {
				key: keyFromFile,
				source: "keys.json"
			};
		}
		return {
			key: null,
			source: "none"
		};
	}
	getUrlApiKey(modelOptions) {
		return getUrlParameter(this.options.globalUrlParams.key) || getUrlParameter(modelOptions.urlParam);
	}
	isValidApiKey(key) {
		return key && typeof key === "string" && key.length > 0;
	}
	isAvailable() {
		return this.model && this.model.isAvailable();
	}
	async query(input, tools) {
		if (!this.isAvailable()) throw new Error("AI is not available. Check if it's enabled and properly initialized.");
		if (this.model instanceof Gemini) return await this.model.query(input);
		if (typeof input !== "object" || input === null || !("prompt" in input)) throw new Error(`${this.options.model} only supports {prompt: string} query inputs.`);
		return await this.model.query(input, tools);
	}
	/**
	* Concurrent starts share a connection. A start invalidated by stop or dispose
	* rejects with AbortError when the provider returns, closing that late session.
	*/
	async startLiveSession(config = {}, model) {
		if (!this.model) throw new Error("AI model is not initialized.");
		if (!("isLiveAvailable" in this.model) || !this.model.isLiveAvailable()) throw new Error("Live session is not available for the current model.");
		try {
			return await this.model.startLiveSession(config, model);
		} catch (error) {
			console.error("❌ Failed to start Live session:", error);
			throw error;
		}
	}
	/**
	* Invalidates pending live work and closes any established session. This does
	* not wait for an in-flight provider connection to finish.
	*/
	async stopLiveSession() {
		if (!this.model) return;
		try {
			await ("stopLiveSession" in this.model && this.model.stopLiveSession());
		} catch (error) {
			console.error("❌ Error stopping Live session:", error);
		}
	}
	/** Closes live resources synchronously for the Script disposal contract. */
	dispose() {
		if (this.model instanceof Gemini) this.model.dispose();
		super.dispose();
	}
	async setLiveCallbacks(callbacks) {
		if (this.model && "setLiveCallbacks" in this.model) this.model.setLiveCallbacks(callbacks);
	}
	sendToolResponse(response) {
		if (this.model && "sendToolResponse" in this.model) this.model.sendToolResponse(response);
	}
	sendRealtimeInput(input) {
		if (!this.model || !("sendRealtimeInput" in this.model)) return false;
		return this.model.sendRealtimeInput(input);
	}
	getLiveSessionStatus() {
		if (!this.model || !("getLiveSessionStatus" in this.model)) return {
			isActive: false,
			hasSession: false,
			isAvailable: false
		};
		return this.model.getLiveSessionStatus();
	}
	isLiveAvailable() {
		return this.model && "isLiveAvailable" in this.model && this.model.isLiveAvailable();
	}
	async generate(prompt, type = "image", systemInstruction = "Generate an image", model, options) {
		if (!this.isAvailable()) throw new Error("AI is not available. Check if it's enabled and properly initialized.");
		if (this.model instanceof Gemini) return this.model.generate(prompt, type, systemInstruction, model, options);
		throw new Error(`${this.options.model} does not support generate().`);
	}
	/**
	* Create a sample keys.json file structure for reference
	* @returns Sample keys.json structure
	*/
	static createSampleKeysStructure() {
		return {
			gemini: { apiKey: "YOUR_GEMINI_API_KEY_HERE" },
			openai: { apiKey: "YOUR_OPENAI_API_KEY_HERE" }
		};
	}
	/**
	* Check if the current model has an API key available from any source
	* @returns True if API key is available
	*/
	async hasApiKey() {
		if (!this.options) return false;
		const modelOptions = this.options[this.options.model];
		if (!modelOptions) return false;
		if (this.model?.hasApiKey ? await this.model.hasApiKey() : false) return true;
		const apiKey = await this.resolveApiKey(modelOptions);
		return apiKey && this.isValidApiKey(apiKey);
	}
};
//#endregion
//#region src/camera/CameraOptions.ts
/**
* Default parameters for rgb to depth projection.
* For RGB and depth, 4:3 and 1:1, respectively.
*/
const DEFAULT_RGB_TO_DEPTH_PARAMS = {
	scale: 1,
	scaleX: .75,
	scaleY: .63,
	translateU: .2,
	translateV: -.02,
	k1: -.046,
	k2: 0,
	k3: 0,
	p1: 0,
	p2: 0,
	xc: 0,
	yc: 0
};
/**
* Configuration options for the device camera.
*/
var DeviceCameraOptions = class {
	constructor(options) {
		this.enabled = false;
		this.willCaptureFrequently = false;
		this.rgbToDepthParams = { ...DEFAULT_RGB_TO_DEPTH_PARAMS };
		deepMerge(this, options);
	}
};
const baseCaptureOptions = {
	enabled: true,
	videoConstraints: {
		width: { ideal: DEFAULT_DEVICE_CAMERA_WIDTH },
		height: { ideal: 720 }
	}
};
const xrDeviceCameraEnvironmentOptions = deepFreeze$1(new DeviceCameraOptions({
	...baseCaptureOptions,
	videoConstraints: {
		...baseCaptureOptions.videoConstraints,
		facingMode: "environment"
	}
}));
const xrDeviceCameraUserOptions = deepFreeze$1(new DeviceCameraOptions({
	...baseCaptureOptions,
	videoConstraints: {
		...baseCaptureOptions.videoConstraints,
		facingMode: "user"
	}
}));
const xrDeviceCameraEnvironmentContinuousOptions = deepFreeze$1(new DeviceCameraOptions({
	...xrDeviceCameraEnvironmentOptions,
	willCaptureFrequently: true
}));
const xrDeviceCameraUserContinuousOptions = deepFreeze$1(new DeviceCameraOptions({
	...xrDeviceCameraUserOptions,
	willCaptureFrequently: true
}));
//#endregion
//#region src/camera/CameraParameterUtils.ts
function intrinsicsToProjectionMatrix(K, width, height, near, far, target = new THREE.Matrix4()) {
	const fx = K[0];
	const fy = K[4];
	const cx = K[2];
	const cy = K[5];
	const x = 2 * fx / width;
	const y = 2 * fy / height;
	const a = 1 - 2 * cx / width;
	const b = 2 * cy / height - 1;
	const c = -(far + near) / (far - near);
	const d = -(2 * far * near) / (far - near);
	target.set(x, 0, a, 0, 0, y, b, 0, 0, 0, c, d, 0, 0, -1, 0);
	return target;
}
const AURA_PROJECTION_MATRIX = intrinsicsToProjectionMatrix([
	850,
	0,
	640,
	0,
	850,
	360,
	0,
	0,
	1
], 1280, 720, .1, 1e3, new THREE.Matrix4());
const AURA_CAMERA_POSE_POSITION = new THREE.Vector3(0, 0, -.06);
const AURA_CAMERA_POSE_ROTATION = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0, "YXZ"));
const AURA_CAMERA_POSE_SCALE = new THREE.Vector3(1, 1, 1);
new THREE.Matrix4().compose(AURA_CAMERA_POSE_POSITION, AURA_CAMERA_POSE_ROTATION, new THREE.Vector3(1, 1, 1));
function getAuraCameraPose(camera, _xrCameras, target) {
	target.compose(AURA_CAMERA_POSE_POSITION, AURA_CAMERA_POSE_ROTATION, AURA_CAMERA_POSE_SCALE);
	target.premultiply(camera.matrixWorld);
}
const MOOHAN_PROJECTION_MATRIX = intrinsicsToProjectionMatrix([
	800,
	0,
	640,
	0,
	800,
	360,
	0,
	0,
	1
], 1280, 720, .1, 1e3, new THREE.Matrix4());
const MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_POSITION = new THREE.Vector3(0, -.003, 0);
const MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_ROTATION = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.02, -.05, 0, "YXZ"));
const MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_SCALE = new THREE.Vector3(1, 1, 1);
new THREE.Matrix4().compose(MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_POSITION, MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_ROTATION, MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_SCALE);
function getMoohanCameraPose(_camera, xrCameras, target) {
	target.compose(MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_POSITION, MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_ROTATION, MOOHAN_CAMERA_POSE_IN_RIGHT_CAMERA_SCALE);
	target.premultiply(xrCameras.cameras[1].matrixWorld);
}
const QUEST_3_PROJECTION_MATRIX = intrinsicsToProjectionMatrix([
	800,
	0,
	640,
	0,
	800,
	360,
	0,
	0,
	1
], 1280, 720, .1, 1e3, new THREE.Matrix4());
const QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA_POSITION = new THREE.Vector3(-.032, .02, -.025);
const QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA_ROTATION = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.26, 0, 0, "YXZ"));
const QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA_SCALE = new THREE.Vector3(1, 1, 1);
const QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA = new THREE.Matrix4().compose(QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA_POSITION, QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA_ROTATION, QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA_SCALE);
function getQuestCameraPose(_camera, xrCameras, target) {
	target.copy(QUEST_3_CAMERA_POSE_IN_RIGHT_CAMERA);
	target.premultiply(xrCameras.cameras[1].matrixWorld);
}
//#endregion
//#region src/camera/CameraUtils.ts
const DEVICE_CAMERA_PARAMETERS = {
	galaxyxr: {
		projectionMatrix: MOOHAN_PROJECTION_MATRIX,
		getCameraPose: getMoohanCameraPose
	},
	aura: {
		projectionMatrix: AURA_PROJECTION_MATRIX,
		getCameraPose: getAuraCameraPose
	},
	quest3: {
		projectionMatrix: QUEST_3_PROJECTION_MATRIX,
		getCameraPose: getQuestCameraPose
	}
};
/**
* The {@link DEVICE_CAMERA_PARAMETERS} profile for the running browser:
* `'quest3'` in the Meta Quest browser, `'galaxyxr'` otherwise. The two
* profiles share intrinsics but not the camera-to-eye extrinsics (the Quest
* camera is pitched ~15° down), so every consumer of the device-camera pose
* must resolve the same profile.
* @param userAgent - Defaults to `navigator.userAgent` when available.
*/
function detectDeviceCameraTarget(userAgent = typeof navigator !== "undefined" ? navigator.userAgent : "") {
	return /OculusBrowser|Quest/i.test(userAgent) ? "quest3" : "galaxyxr";
}
/**
* Resolves the {@link DEVICE_CAMERA_PARAMETERS} profile for this page: a
* `?camera=<profile>` URL parameter (matched case-insensitively), then
* `configured` (an exact key), then {@link detectDeviceCameraTarget}. Unknown
* names are ignored with a console warning. `XRDeviceCamera` resolves its
* `targetDevice` this way when it is created.
* @param configured - The profile chosen in code, normally
*     `options.deviceCamera.targetDevice`.
*/
function resolveDeviceCameraTarget(configured) {
	const fromUrl = getUrlParameter("camera")?.trim();
	if (fromUrl) {
		const target = Object.keys(DEVICE_CAMERA_PARAMETERS).find((key) => key.toLowerCase() === fromUrl.toLowerCase());
		if (target) return target;
		warnUnknownDeviceCameraTarget(fromUrl, "?camera=");
	}
	if (configured) {
		if (Object.hasOwn(DEVICE_CAMERA_PARAMETERS, configured)) return configured;
		warnUnknownDeviceCameraTarget(configured, "targetDevice");
	}
	return detectDeviceCameraTarget();
}
/**
* Throws unless `targetDevice` is a {@link DEVICE_CAMERA_PARAMETERS} key. Keys
* are exact, so a different case or an inherited name such as `'toString'`
* throws.
*/
function assertDeviceCameraTarget(targetDevice) {
	if (!Object.hasOwn(DEVICE_CAMERA_PARAMETERS, targetDevice)) throw new Error(`Unknown device camera profile "${targetDevice}"; expected one of: ${Object.keys(DEVICE_CAMERA_PARAMETERS).join(", ")}.`);
}
function warnUnknownDeviceCameraTarget(name, source) {
	console.warn(`[xrblocks] Ignoring unknown device camera profile "${name}" in ${source}; expected one of: ${Object.keys(DEVICE_CAMERA_PARAMETERS).join(", ")}.`);
}
function getDeviceCameraClipFromView(renderCamera, deviceCamera, targetDevice) {
	if (deviceCamera.simulatorCamera) {
		const simulatorCamera = new THREE.PerspectiveCamera();
		const originalAspect = renderCamera.aspect;
		if (originalAspect > 1) simulatorCamera.fov = renderCamera.fov;
		else {
			const vFovRad = THREE.MathUtils.degToRad(renderCamera.fov);
			const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * originalAspect);
			simulatorCamera.fov = THREE.MathUtils.radToDeg(hFovRad);
		}
		simulatorCamera.aspect = 1;
		simulatorCamera.near = renderCamera.near;
		simulatorCamera.far = renderCamera.far;
		simulatorCamera.updateProjectionMatrix();
		return simulatorCamera.projectionMatrix;
	} else return DEVICE_CAMERA_PARAMETERS[targetDevice].projectionMatrix;
}
function getDeviceCameraWorldFromView(renderCamera, xrCameras, deviceCamera, targetDevice) {
	if (deviceCamera?.simulatorCamera) return renderCamera.matrixWorld.clone();
	else if (xrCameras && xrCameras.cameras.length > 0) {
		const target = new THREE.Matrix4();
		DEVICE_CAMERA_PARAMETERS[targetDevice].getCameraPose(renderCamera, xrCameras, target);
		return target;
	}
	throw new Error("No XR cameras available");
}
function getDeviceCameraWorldFromClip(renderCamera, xrCameras, deviceCamera, targetDevice) {
	const projectionMatrix = getDeviceCameraClipFromView(renderCamera, deviceCamera, targetDevice);
	const viewMatrix = getDeviceCameraWorldFromView(renderCamera, xrCameras, deviceCamera, targetDevice).invert();
	return new THREE.Matrix4().multiplyMatrices(projectionMatrix, viewMatrix).invert();
}
const DEVICE_CAMERA_READY_GRACE_MS = 5e3;
let deviceCameraUnavailableSinceMs = null;
let warnedDeviceCameraUnavailable = false;
/**
* Whether a device-camera pose can currently be resolved. This is false during
* the brief startup window before either the simulator camera is registered or
* the WebXR session exposes its cameras. While false, camera parameters are
* genuinely unavailable, and camera-dependent work should be skipped rather
* than run against a camera that does not exist yet.
*
* @param deviceCamera - The device camera, if configured.
* @param xrCameras - The WebXR array camera, or null outside an XR session.
* @returns True once a camera pose can be resolved.
*/
function isDeviceCameraPoseAvailable(deviceCamera, xrCameras) {
	return !!(deviceCamera?.simulatorCamera || xrCameras && xrCameras.cameras.length > 0);
}
/**
* Builds a snapshot of the device camera's view/projection matrices, or returns
* `null` while no camera pose is available yet (see
* {@link isDeviceCameraPoseAvailable}). Returning `null` lets per-frame callers
* skip cleanly during startup instead of throwing on every frame until a
* camera appears.
*/
function getCameraParametersSnapshot(camera, xrCameras, deviceCamera, targetDevice) {
	if (!isDeviceCameraPoseAvailable(deviceCamera, xrCameras)) {
		const now = typeof performance !== "undefined" ? performance.now() : Date.now();
		if (deviceCameraUnavailableSinceMs === null) deviceCameraUnavailableSinceMs = now;
		else if (!warnedDeviceCameraUnavailable && now - deviceCameraUnavailableSinceMs > DEVICE_CAMERA_READY_GRACE_MS) {
			warnedDeviceCameraUnavailable = true;
			console.warn(`[xrblocks] Device camera is still unavailable after ${DEVICE_CAMERA_READY_GRACE_MS} ms; camera-dependent detection is being skipped. Check that the camera is permitted and that a session or simulator is running.`);
		}
		return null;
	}
	deviceCameraUnavailableSinceMs = null;
	const clipFromView = getDeviceCameraClipFromView(camera, deviceCamera, targetDevice);
	if (!clipFromView) throw new Error("Could not get clip from view");
	return {
		clipFromView: clipFromView.clone(),
		viewFromClip: clipFromView.clone().invert(),
		worldFromClip: getDeviceCameraWorldFromClip(camera, xrCameras, deviceCamera, targetDevice),
		worldFromView: getDeviceCameraWorldFromView(camera, xrCameras, deviceCamera, targetDevice)
	};
}
/**
* Raycasts to the depth mesh to find the world position and normal at a given UV coordinate.
* @param rgbUv - The UV coordinate to raycast from.
* @param depthMeshSnapshot - The depth mesh to raycast against.
* @param cameraParametersSnapshot - Parameters of the device camera relative to the render camera's world.
* @returns The world position, normal, and depth at the given UV coordinate.
*/
function transformRgbUvToWorld(rgbUv, depthMeshSnapshot, cameraParametersSnapshot) {
	const origin = new THREE.Vector3().applyMatrix4(cameraParametersSnapshot.worldFromView);
	const direction = new THREE.Vector3(2 * rgbUv.x - 1, 2 * (1 - rgbUv.y) - 1, -1).applyMatrix4(cameraParametersSnapshot.worldFromClip).sub(origin).normalize();
	const intersections = new THREE.Raycaster(origin, direction).intersectObject(depthMeshSnapshot);
	if (intersections.length === 0) {
		console.warn("No intersections found for UV:", rgbUv);
		return null;
	}
	const intersection = intersections[0];
	return {
		worldPosition: intersection.point,
		worldNormal: intersection.face.normal.clone().applyQuaternion(depthMeshSnapshot.quaternion),
		depthInMeters: intersection.distance
	};
}
/**
* Helper function to prepare a canvas for the bounding box for rendering purposes.
* Calculates the clamped bounding box and returns the canvas, context, and dimensions.
*/
function createBoundingBoxCanvasResult(width, height, boundingBox) {
	const unitBox = new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(1, 1));
	const clampedBox = boundingBox.clone().intersect(unitBox);
	const cropSize = new THREE.Vector2();
	clampedBox.getSize(cropSize);
	if (cropSize.x === 0 || cropSize.y === 0) return null;
	const sourceX = Math.floor(width * clampedBox.min.x);
	const sourceY = Math.floor(height * clampedBox.min.y);
	const sourceWidth = Math.ceil(width * cropSize.x);
	const sourceHeight = Math.ceil(height * cropSize.y);
	const canvas = document.createElement("canvas");
	canvas.width = sourceWidth;
	canvas.height = sourceHeight;
	return {
		canvas,
		ctx: canvas.getContext("2d"),
		sourceX,
		sourceY,
		sourceWidth,
		sourceHeight
	};
}
/**
* Asynchronously crops an image (provided as a base64 string or ImageData) using a THREE.Box2 bounding box.
* This function draws a specified portion of the image to a canvas and returns the canvas content as a new base64 string.
* @param imageSource - The source image as a base64 string or ImageData object.
* @param boundingBox - The bounding box with relative coordinates (0-1) for cropping.
* @returns A promise that resolves with the base64 string of the cropped image.
*/
async function cropImage(imageSource, boundingBox) {
	if (!imageSource) throw new Error("No image data provided for cropping.");
	let width;
	let height;
	let drawOp;
	if (typeof imageSource === "string") {
		const img = new Image();
		await new Promise((resolve, reject) => {
			img.onload = resolve;
			img.onerror = (err) => {
				console.error("Error loading image for cropping:", err);
				reject(/* @__PURE__ */ new Error("Failed to load image for cropping."));
			};
			img.src = imageSource.startsWith("data:image") ? imageSource : `data:image/png;base64,${imageSource}`;
		});
		width = img.width;
		height = img.height;
		drawOp = (ctx, canvasResult) => {
			ctx.drawImage(img, canvasResult.sourceX, canvasResult.sourceY, canvasResult.sourceWidth, canvasResult.sourceHeight, 0, 0, canvasResult.sourceWidth, canvasResult.sourceHeight);
		};
	} else if (imageSource instanceof ImageData) {
		width = imageSource.width;
		height = imageSource.height;
		drawOp = (ctx, canvasResult) => {
			ctx.putImageData(imageSource, -canvasResult.sourceX, -canvasResult.sourceY, canvasResult.sourceX, canvasResult.sourceY, canvasResult.sourceWidth, canvasResult.sourceHeight);
		};
	} else {
		console.warn("Unsupported image source type for cropping.");
		return "data:image/png;base64,";
	}
	const canvasResult = createBoundingBoxCanvasResult(width, height, boundingBox);
	if (!canvasResult) {
		console.warn("Unable to create CanvasResult for cropping.");
		return "data:image/png;base64,";
	}
	drawOp(canvasResult.ctx, canvasResult);
	return canvasResult.canvas.toDataURL("image/png");
}
//#endregion
//#region src/video/VideoStream.ts
/**
* Enum for video stream states.
*/
let StreamState = /* @__PURE__ */ function(StreamState) {
	StreamState["IDLE"] = "idle";
	StreamState["INITIALIZING"] = "initializing";
	StreamState["STREAMING"] = "streaming";
	StreamState["ERROR"] = "error";
	StreamState["NO_DEVICES_FOUND"] = "no_devices_found";
	return StreamState;
}({});
function blobToBase64(blob) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onloadend = () => resolve(reader.result);
		reader.readAsDataURL(blob);
		reader.onerror = () => reject(reader.error);
	});
}
/**
* The base class for handling video streams (from camera or file), managing
* the underlying <video> element, streaming state, and snapshot logic.
*/
var VideoStream = class extends Script {
	get video() {
		return this.video_;
	}
	/**
	* @param options - The configuration options.
	*/
	constructor({ willCaptureFrequently = false } = {}) {
		super();
		this.loaded = false;
		this.state = "idle";
		this.stream_ = null;
		this.video_ = document.createElement("video");
		this.frozenTexture_ = null;
		this.canvas_ = null;
		this.context_ = null;
		this.willCaptureFrequently_ = willCaptureFrequently;
		this.video_.autoplay = true;
		this.video_.muted = true;
		this.video_.playsInline = true;
		this.texture = new THREE.VideoTexture(this.video_);
		this.texture.colorSpace = THREE.SRGBColorSpace;
		this.texture.minFilter = THREE.LinearFilter;
		this.texture.magFilter = THREE.LinearFilter;
		const texture = this.texture;
		const videoEl = this.video_;
		texture.update = function() {
			if (videoEl.readyState >= videoEl.HAVE_CURRENT_DATA) texture.needsUpdate = true;
		};
	}
	/**
	* Sets the stream's state and dispatches a 'statechange' event.
	* @param state - The new state.
	* @param details - Additional data for the event payload.
	*/
	setState_(state, details = {}) {
		if (this.state === state && !details.force) return;
		this.state = state;
		this.dispatchEvent({
			type: "statechange",
			state: this.state,
			...details
		});
		console.debug(`VideoStream state changed to ${state} with details:`, details);
	}
	/**
	* Processes video metadata, sets dimensions, and resolves a promise.
	* @param resolve - The resolve function of the wrapping Promise.
	* @param reject - The reject function of the wrapping Promise.
	* @param allowRetry - Whether to allow a retry attempt on failure.
	*/
	handleVideoStreamLoadedMetadata(resolve, reject, allowRetry = false) {
		try {
			if (this.video_.videoWidth > 0 && this.video_.videoHeight > 0) {
				this.width = this.video_.videoWidth;
				this.height = this.video_.videoHeight;
				this.aspectRatio = this.width / this.height;
				this.loaded = true;
				resolve();
			} else if (allowRetry) setTimeout(() => {
				this.handleVideoStreamLoadedMetadata(resolve, reject, false);
			}, 500);
			else {
				const error = /* @__PURE__ */ new Error("Failed to get valid video dimensions.");
				this.setState_("error", { error });
				reject(error);
			}
		} catch (error) {
			if (error instanceof Error) {
				this.setState_("error", { error });
				reject(error);
			}
		}
	}
	/**
	* Waits for the next new video frame before returning, so a subsequent
	* {@link getSnapshot} reads fresh pixels instead of whatever (possibly
	* stale) frame the `<video>` element currently holds. Hidden or
	* non-composited video elements — the normal situation inside an immersive
	* XR session — can be throttled by the browser, in which case the held
	* frame may be arbitrarily old.
	*
	* Resolves with the frame's metadata (whose `captureTime`, when present,
	* dates the pixels in the `performance.now()` timebase), or `null` when the
	* signal is unavailable (`requestVideoFrameCallback` unsupported, no active
	* media stream) or no frame arrived within `timeoutMs`.
	*/
	waitForFreshFrame(timeoutMs = 400) {
		const video = this.video_;
		if (!this.loaded || !video.requestVideoFrameCallback || !video.srcObject) return Promise.resolve(null);
		return new Promise((resolve) => {
			let done = false;
			const handle = video.requestVideoFrameCallback((_now, metadata) => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				resolve(metadata);
			});
			const timer = setTimeout(() => {
				if (done) return;
				done = true;
				video.cancelVideoFrameCallback?.(handle);
				resolve(null);
			}, timeoutMs);
		});
	}
	/**
	* Whether the current snapshot source has pixels available.
	* Subclasses may override this to provide non-video sources while preserving
	* {@link getSnapshot}'s format handling.
	*/
	snapshotSourceAvailable_() {
		return this.video_.readyState >= this.video_.HAVE_CURRENT_DATA;
	}
	/**
	* Draws the current snapshot source into `context` at the requested size.
	* Subclasses may override this to provide pixels from another source.
	*/
	drawSnapshotSource_(context, width, height) {
		context.drawImage(this.video_, 0, 0, width, height);
	}
	getSnapshot({ width = this.width, height = this.height, outputFormat = "texture", ...rest } = {}) {
		if (!this.loaded || !width || !height || !this.snapshotSourceAvailable_()) return null;
		if (width > this.width || height > this.height) console.warn(`The requested snapshot width (${width}px x ${height}px) is larger than the source video width (${this.width}px x ${this.height}px). The snapshot will be upscaled.`);
		const mimeType = ("mimeType" in rest ? rest.mimeType : void 0) ?? "image/jpeg";
		const quality = ("quality" in rest ? rest.quality : void 0) ?? .9;
		try {
			if (!this.canvas_ || this.canvas_.width !== width || this.canvas_.height !== height) {
				this.canvas_ = document.createElement("canvas");
				this.canvas_.width = width;
				this.canvas_.height = height;
				this.context_ = this.canvas_.getContext("2d", { willReadFrequently: this.willCaptureFrequently_ });
			}
			this.drawSnapshotSource_(this.context_, width, height);
			switch (outputFormat) {
				case "imageData": return this.context_.getImageData(0, 0, width, height);
				case "base64": return new Promise((resolve) => this.canvas_.toBlob(resolve, mimeType, quality)).then(async (blob) => blob ? await blobToBase64(blob) : null);
				case "blob": return new Promise((resolve) => this.canvas_.toBlob(resolve, mimeType, quality));
				default: {
					const frozenTexture = new THREE.Texture(this.canvas_);
					frozenTexture.needsUpdate = true;
					frozenTexture.colorSpace = THREE.SRGBColorSpace;
					this.frozenTexture_ = frozenTexture;
					return this.frozenTexture_;
				}
			}
		} catch (error) {
			console.error("Error capturing snapshot:", error);
			return null;
		}
	}
	/**
	* Stops the current video stream tracks.
	*/
	stop_() {
		if (this.stream_) {
			this.stream_.getTracks().forEach((track) => track.stop());
			this.stream_ = null;
		}
		if (this.video_.srcObject) this.video_.srcObject = null;
		if (this.video_.src && this.video_.src.startsWith("blob:")) URL.revokeObjectURL(this.video_.src);
		this.video_.src = "";
		this.loaded = false;
		this.setState_("idle");
	}
	/**
	* Disposes of all resources used by this stream.
	*/
	dispose() {
		this.stop_();
		this.texture?.dispose();
		this.frozenTexture_?.dispose();
		this.canvas_ = null;
		this.context_ = null;
		super.dispose();
	}
};
//#endregion
//#region src/camera/XRCameraSnapshot.ts
/** Flips RGBA pixels read from WebGL's bottom-left origin into top-left image order. */
function flipWebGLPixelRows(source, width, height) {
	const rowBytes = width * 4;
	const target = new Uint8ClampedArray(source.length);
	for (let y = 0; y < height; y++) {
		const sourceStart = (height - 1 - y) * rowBytes;
		const targetStart = y * rowBytes;
		target.set(source.subarray(sourceStart, sourceStart + rowBytes), targetStart);
	}
	return target;
}
//#endregion
//#region src/camera/XRDeviceCamera.ts
/**
* Handles video capture from a device camera, manages the device list,
* and reports its state using VideoStream's event model.
*/
var XRDeviceCamera = class XRDeviceCamera extends VideoStream {
	static {
		this.XR_CAMERA_ACCESS_TIMEOUT_MS = 5e3;
	}
	/**
	* @param options - The configuration options.
	*/
	constructor(options) {
		super({ willCaptureFrequently: options.willCaptureFrequently ?? false });
		this.options = options;
		this.isInitializing_ = false;
		this.availableDevices_ = [];
		this.currentDeviceIndex_ = -1;
		this.useXRCameraAccess_ = false;
		this.xrCameraSnapshotImageData_ = null;
		this.xrCameraSnapshotCanvas_ = null;
		this.xrCameraSnapshotContext_ = null;
		this.pendingXRCameraCaptures_ = [];
		this.xrCameraAccessTimeout_ = null;
		this.disposed_ = false;
		this.mediaTexture_ = this.texture;
		this.videoConstraints_ = options.videoConstraints ?? { facingMode: "environment" };
		this.rgbToDepthParams = options.rgbToDepthParams ?? DEFAULT_RGB_TO_DEPTH_PARAMS;
		this.targetDevice_ = resolveDeviceCameraTarget(options.targetDevice);
	}
	/**
	* The `DEVICE_CAMERA_PARAMETERS` profile used for this camera's intrinsics
	* and pose, resolved once from `?camera=`, `options.targetDevice` and the
	* user agent (see `resolveDeviceCameraTarget`). Assign an exact profile key
	* to switch it at runtime; unknown keys throw.
	*/
	get targetDevice() {
		return this.targetDevice_;
	}
	set targetDevice(targetDevice) {
		assertDeviceCameraTarget(targetDevice);
		this.targetDevice_ = targetDevice;
	}
	/**
	* Retrieves the list of available video input devices.
	* @returns A promise that resolves with an
	* array of video devices.
	*/
	async getAvailableVideoDevices() {
		if (!navigator.mediaDevices?.enumerateDevices) {
			console.warn("navigator.mediaDevices.enumerateDevices() is not supported.");
			return [];
		}
		const devices = [...await navigator.mediaDevices.enumerateDevices()];
		if (this.simulatorCamera) {
			const simulatorDevices = await this.simulatorCamera.enumerateDevices();
			devices.push(...simulatorDevices);
		}
		return devices.filter((device) => device.kind === "videoinput");
	}
	/**
	* Sets the renderer reference, needed for WebXR camera access fallback.
	*/
	setRenderer(renderer) {
		this.renderer_ = renderer;
	}
	/**
	* Initializes the camera based on the initial constraints.
	*/
	async init() {
		if (this.disposed_) return;
		this.useXRCameraAccess_ = false;
		this.disposeXRCameraAccessResources_();
		this.clearXRCameraAccessTimeout_();
		this.setState_("initializing");
		try {
			this.availableDevices_ = await this.getAvailableVideoDevices();
			if (this.disposed_) return;
			if (this.availableDevices_.length > 0) await this.initStream_();
			else if (this.renderer_) {
				this.startXRCameraAccessFallback_("No video devices found.");
				return;
			} else {
				this.setState_("no_devices_found");
				console.warn("No video devices found.");
			}
		} catch (error) {
			if (this.renderer_) {
				this.startXRCameraAccessFallback_("Camera initialization failed.", error);
				return;
			}
			this.setState_("error", { error });
			console.error("Error initializing XRDeviceCamera:", error);
			throw error;
		}
	}
	getDeviceIdFromLabel(label) {
		return this.availableDevices_.find((x) => x.label == label)?.deviceId ?? null;
	}
	/**
	* Initializes the media stream from the user's camera. After the stream
	* starts, it updates the current device index based on the stream's active
	* track.
	*/
	async initStream_() {
		if (this.isInitializing_ || this.disposed_) return;
		this.isInitializing_ = true;
		this.setState_("initializing");
		this.currentTrackSettings_ = void 0;
		this.currentDeviceIndex_ = -1;
		try {
			console.debug("Requesting media stream with constraints:", this.videoConstraints_);
			let stream = null;
			const deviceIdConstraint = this.videoConstraints_.deviceId;
			let targetDeviceId = typeof deviceIdConstraint === "string" ? deviceIdConstraint : Array.isArray(deviceIdConstraint) ? deviceIdConstraint[0] : deviceIdConstraint?.exact;
			const useSimulatorCamera = !!this.simulatorCamera && (targetDeviceId && this.availableDevices_.find((d) => d.deviceId === targetDeviceId)?.groupId === "simulator" || !targetDeviceId && this.videoConstraints_.facingMode === "environment");
			const targetDeviceIdFromLabel = this.options.cameraLabel ? this.getDeviceIdFromLabel(this.options.cameraLabel) : null;
			if (!this.videoConstraints_.deviceId && targetDeviceIdFromLabel) {
				this.videoConstraints_ = {
					deviceId: targetDeviceIdFromLabel,
					...this.videoConstraints_
				};
				targetDeviceId = targetDeviceIdFromLabel;
			}
			if (useSimulatorCamera) {
				stream = this.simulatorCamera.getMedia(this.videoConstraints_);
				if (!stream) throw new Error("Simulator camera failed to provide a media stream.");
			} else {
				const constraints = { ...this.videoConstraints_ };
				if (targetDeviceId === "") delete constraints.deviceId;
				stream = await navigator.mediaDevices.getUserMedia({ video: constraints });
				if (this.disposed_) {
					for (const track of stream.getTracks()) track.stop();
					return;
				}
				this.availableDevices_ = await this.getAvailableVideoDevices();
			}
			if (this.disposed_) {
				for (const track of stream?.getTracks() ?? []) track.stop();
				return;
			}
			const videoTracks = stream?.getVideoTracks() || [];
			if (!videoTracks.length) throw new Error("MediaStream has no video tracks.");
			const activeTrack = videoTracks[0];
			this.currentTrackSettings_ = activeTrack.getSettings();
			console.debug("Active track settings:", this.currentTrackSettings_);
			if (this.currentTrackSettings_.deviceId) {
				this.currentDeviceIndex_ = this.availableDevices_.findIndex((device) => device.deviceId === this.currentTrackSettings_.deviceId);
				if (targetDeviceId === "") this.videoConstraints_.deviceId = { exact: this.currentTrackSettings_.deviceId };
			} else console.warn("Stream started without deviceId as it was unavailable");
			this.video_.onerror = null;
			this.video_.onloadedmetadata = null;
			this.stop_();
			this.stream_ = stream;
			this.video_.srcObject = stream;
			await new Promise((resolve, reject) => {
				this.video_.onloadedmetadata = () => {
					this.handleVideoStreamLoadedMetadata(resolve, reject, true);
				};
				this.video_.play().catch((playError) => {
					console.warn("video.play() rejected (may still autoplay):", playError);
				});
			});
			if (this.disposed_) {
				this.stop_();
				return;
			}
			const details = {
				width: this.width,
				height: this.height,
				aspectRatio: this.aspectRatio,
				device: this.getCurrentDevice(),
				facingMode: this.currentTrackSettings_.facingMode,
				trackSettings: this.currentTrackSettings_
			};
			this.setState_("streaming", details);
		} finally {
			this.isInitializing_ = false;
		}
	}
	/**
	* Sets the active camera by its device ID. Removes potentially conflicting
	* constraints such as facingMode.
	* @param deviceId - Device ID
	*/
	async setDeviceId(deviceId) {
		const newIndex = this.availableDevices_.findIndex((device) => device.deviceId === deviceId);
		if (newIndex === -1) throw new Error(`Device with ID ${deviceId} not found.`);
		if (newIndex === this.currentDeviceIndex_) {
			console.log(`Device ${deviceId} is already active.`);
			return;
		}
		delete this.videoConstraints_.facingMode;
		this.videoConstraints_.deviceId = { exact: deviceId };
		await this.initStream_();
	}
	/**
	* Sets the active camera by its facing mode ('user' or 'environment').
	* @param facingMode - facing mode
	*/
	async setFacingMode(facingMode) {
		delete this.videoConstraints_.deviceId;
		this.videoConstraints_.facingMode = facingMode;
		this.currentDeviceIndex_ = -1;
		await this.initStream_();
	}
	/**
	* Gets the list of enumerated video devices.
	*/
	getAvailableDevices() {
		return this.availableDevices_;
	}
	/**
	* Gets the currently active device info, if available.
	*/
	getCurrentDevice() {
		if (this.currentDeviceIndex_ === -1 || !this.availableDevices_.length) return;
		return this.availableDevices_[this.currentDeviceIndex_];
	}
	/**
	* Gets the settings of the currently active video track.
	*/
	getCurrentTrackSettings() {
		return this.currentTrackSettings_;
	}
	/**
	* Gets the index of the currently active device.
	*/
	getCurrentDeviceIndex() {
		return this.currentDeviceIndex_;
	}
	/**
	* Whether the camera is using the WebXR Raw Camera Access API fallback.
	*/
	get isUsingXRCameraAccess() {
		return this.useXRCameraAccess_;
	}
	captureSnapshot(options = {}) {
		if (!this.useXRCameraAccess_) return Promise.resolve(this.getSnapshot(options));
		if (!this.renderer_) return Promise.resolve(null);
		return new Promise((resolve) => {
			const request = {
				options,
				resolve,
				timeout: setTimeout(() => {
					const index = this.pendingXRCameraCaptures_.indexOf(request);
					if (index !== -1) {
						this.pendingXRCameraCaptures_.splice(index, 1);
						resolve(null);
					}
				}, 1e3)
			};
			this.pendingXRCameraCaptures_.push(request);
		});
	}
	snapshotSourceAvailable_() {
		if (this.useXRCameraAccess_) return this.xrCameraSnapshotImageData_ !== null;
		return super.snapshotSourceAvailable_();
	}
	drawSnapshotSource_(context, width, height) {
		if (!this.useXRCameraAccess_) {
			super.drawSnapshotSource_(context, width, height);
			return;
		}
		const imageData = this.xrCameraSnapshotImageData_;
		if (!imageData) return;
		if (width === imageData.width && height === imageData.height) {
			context.putImageData(imageData, 0, 0);
			return;
		}
		const canvas = this.snapshotCanvasForImageData_(imageData);
		if (canvas) context.drawImage(canvas, 0, 0, width, height);
	}
	/**
	* Updates the camera texture from the WebXR Raw Camera Access API.
	* Must be called each frame from the render loop when in XR camera mode.
	*/
	updateXRCamera(frame) {
		if (!this.useXRCameraAccess_ || !this.renderer_ || !frame) return;
		assertWebGLRenderer(this.renderer_, "XRDeviceCamera.updateXRCamera");
		const binding = this.renderer_.xr.getBinding();
		const refSpace = this.renderer_.xr.getReferenceSpace();
		if (!binding || !refSpace) return;
		const pose = frame.getViewerPose(refSpace);
		if (!pose) return;
		for (const view of pose.views) {
			const xrCamera = view.camera;
			if (!xrCamera) continue;
			const glTexture = binding.getCameraImage?.(xrCamera);
			if (!glTexture) continue;
			if (!this.xrCameraTexture_) {
				this.xrCameraTexture_ = new THREE.ExternalTexture(glTexture);
				this.xrCameraTexture_.minFilter = THREE.LinearFilter;
				this.xrCameraTexture_.magFilter = THREE.LinearFilter;
				this.xrCameraTexture_.colorSpace = THREE.SRGBColorSpace;
				this.xrCameraTexture_.generateMipmaps = false;
			} else this.xrCameraTexture_.sourceTexture = glTexture;
			this.width = xrCamera.width;
			this.height = xrCamera.height;
			this.aspectRatio = this.width / this.height;
			const texProperties = this.renderer_.properties.get(this.xrCameraTexture_);
			texProperties.__webglTexture = glTexture;
			texProperties.__version = 1;
			this.texture = this.xrCameraTexture_;
			if (!this.loaded) {
				this.clearXRCameraAccessTimeout_();
				this.loaded = true;
				this.setState_("streaming", {
					force: true,
					width: this.width,
					height: this.height,
					aspectRatio: this.aspectRatio
				});
			}
			this.processPendingXRCameraCapture_();
			break;
		}
	}
	registerSimulatorCamera(simulatorCamera) {
		this.simulatorCamera = simulatorCamera;
	}
	dispose() {
		this.disposed_ = true;
		this.clearXRCameraAccessTimeout_();
		this.disposeXRCameraAccessResources_();
		this.renderer_ = void 0;
		this.simulatorCamera = void 0;
		this.useXRCameraAccess_ = false;
		super.dispose();
	}
	processPendingXRCameraCapture_() {
		if (!this.pendingXRCameraCaptures_.length) return;
		const requests = this.pendingXRCameraCaptures_.splice(0);
		for (const request of requests) clearTimeout(request.timeout);
		try {
			this.xrCameraSnapshotImageData_ = this.captureXRCameraSnapshot_();
			for (const request of requests) {
				const result = this.getSnapshot(request.options);
				request.resolve(result);
			}
		} catch (error) {
			console.error("Error capturing WebXR camera snapshot:", error);
			for (const request of requests) request.resolve(null);
		}
	}
	captureXRCameraSnapshot_() {
		if (!this.renderer_ || !this.xrCameraTexture_ || !this.width || !this.height) return null;
		assertWebGLRenderer(this.renderer_, "XRDeviceCamera.captureSnapshot");
		this.ensureXRCameraCopyObjects_();
		this.ensureXRCameraRenderTarget_();
		if (!this.xrCameraRenderTarget_) return null;
		if (this.xrCameraCopyMaterial_.map !== this.xrCameraTexture_) {
			this.xrCameraCopyMaterial_.map = this.xrCameraTexture_;
			this.xrCameraCopyMaterial_.needsUpdate = true;
		}
		const previousTarget = this.renderer_.getRenderTarget();
		const previousXrEnabled = this.renderer_.xr.enabled;
		this.renderer_.xr.enabled = false;
		try {
			this.renderer_.setRenderTarget(this.xrCameraRenderTarget_);
			this.renderer_.render(this.xrCameraCopyScene_, this.xrCameraCopyCamera_);
		} finally {
			this.renderer_.setRenderTarget(previousTarget);
			this.renderer_.xr.enabled = previousXrEnabled;
		}
		const width = this.xrCameraRenderTarget_.width;
		const height = this.xrCameraRenderTarget_.height;
		const pixels = new Uint8Array(width * height * 4);
		this.renderer_.readRenderTargetPixels(this.xrCameraRenderTarget_, 0, 0, width, height, pixels);
		return new ImageData(flipWebGLPixelRows(pixels, width, height), width, height);
	}
	ensureXRCameraRenderTarget_() {
		if (this.xrCameraRenderTarget_ && this.xrCameraRenderTarget_.width === this.width && this.xrCameraRenderTarget_.height === this.height) return;
		this.xrCameraRenderTarget_?.dispose();
		this.xrCameraRenderTarget_ = new THREE.WebGLRenderTarget(this.width, this.height, {
			format: THREE.RGBAFormat,
			type: THREE.UnsignedByteType,
			depthBuffer: false,
			stencilBuffer: false
		});
		this.xrCameraRenderTarget_.texture.colorSpace = THREE.SRGBColorSpace;
	}
	ensureXRCameraCopyObjects_() {
		if (this.xrCameraCopyScene_) return;
		this.xrCameraCopyScene_ = new THREE.Scene();
		this.xrCameraCopyCamera_ = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		this.xrCameraCopyMaterial_ = new THREE.MeshBasicMaterial({
			depthTest: false,
			depthWrite: false,
			toneMapped: false
		});
		const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.xrCameraCopyMaterial_);
		this.xrCameraCopyScene_.add(quad);
	}
	snapshotCanvasForImageData_(imageData) {
		if (!this.xrCameraSnapshotCanvas_ || this.xrCameraSnapshotCanvas_.width !== imageData.width || this.xrCameraSnapshotCanvas_.height !== imageData.height) {
			this.xrCameraSnapshotCanvas_ = document.createElement("canvas");
			this.xrCameraSnapshotCanvas_.width = imageData.width;
			this.xrCameraSnapshotCanvas_.height = imageData.height;
			this.xrCameraSnapshotContext_ = this.xrCameraSnapshotCanvas_.getContext("2d");
		}
		if (!this.xrCameraSnapshotContext_) return null;
		this.xrCameraSnapshotContext_.putImageData(imageData, 0, 0);
		return this.xrCameraSnapshotCanvas_;
	}
	resolvePendingXRCameraCaptures_(value) {
		const requests = this.pendingXRCameraCaptures_.splice(0);
		for (const request of requests) {
			clearTimeout(request.timeout);
			request.resolve(value);
		}
	}
	disposeXRCameraAccessResources_() {
		this.resolvePendingXRCameraCaptures_(null);
		this.xrCameraSnapshotImageData_ = null;
		if (this.texture === this.xrCameraTexture_) this.texture = this.mediaTexture_;
		this.xrCameraTexture_?.dispose();
		this.xrCameraTexture_ = void 0;
		this.xrCameraRenderTarget_?.dispose();
		this.xrCameraRenderTarget_ = void 0;
		if (this.xrCameraCopyMaterial_) {
			this.xrCameraCopyMaterial_.map = null;
			this.xrCameraCopyMaterial_.dispose();
		}
		this.xrCameraCopyMaterial_ = void 0;
		this.xrCameraCopyScene_?.traverse((object) => {
			if (object instanceof THREE.Mesh) object.geometry.dispose();
		});
		this.xrCameraCopyScene_ = void 0;
		this.xrCameraCopyCamera_ = void 0;
		this.xrCameraSnapshotCanvas_ = null;
		this.xrCameraSnapshotContext_ = null;
	}
	onXRSessionEnded() {
		if (!this.useXRCameraAccess_) return;
		this.useXRCameraAccess_ = false;
		this.loaded = false;
		this.disposeXRCameraAccessResources_();
		this.setState_("idle");
	}
	startXRCameraAccessFallback_(reason, error) {
		if (this.disposed_) return;
		if (!this.isXRCameraAccessGranted_()) {
			this.useXRCameraAccess_ = false;
			this.loaded = false;
			this.setState_("no_devices_found", { force: true });
			console.warn(`${reason} WebXR Raw Camera Access API is not available in this session.`, error);
			return;
		}
		console.warn(`${reason} Falling back to WebXR Raw Camera Access API.`, error);
		this.useXRCameraAccess_ = true;
		this.loaded = false;
		this.setState_("initializing", { force: true });
		this.clearXRCameraAccessTimeout_();
		this.xrCameraAccessTimeout_ = setTimeout(() => {
			if (this.disposed_ || !this.useXRCameraAccess_ || this.loaded) return;
			this.useXRCameraAccess_ = false;
			this.setState_("no_devices_found", { force: true });
			console.warn("WebXR Raw Camera Access API did not provide frames in time.");
		}, XRDeviceCamera.XR_CAMERA_ACCESS_TIMEOUT_MS);
	}
	isXRCameraAccessGranted_() {
		if (this.renderer_ && isWebGPURenderer(this.renderer_)) return false;
		const session = this.renderer_?.xr.getSession();
		if (!session) return true;
		if (!("enabledFeatures" in session) || !session.enabledFeatures) return true;
		return session.enabledFeatures.includes("camera-access");
	}
	clearXRCameraAccessTimeout_() {
		if (!this.xrCameraAccessTimeout_) return;
		clearTimeout(this.xrCameraAccessTimeout_);
		this.xrCameraAccessTimeout_ = null;
	}
};
//#endregion
//#region src/core/components/ScreenshotSynthesizer.ts
const DEFAULT_CANVAS_WIDTH = 640;
function flipBufferVertically(buffer, width, height) {
	const bytesPerRow = width * 4;
	const tempRow = new Uint8Array(bytesPerRow);
	for (let y = 0; y < height / 2; y++) {
		const topRowY = y;
		const bottomRowY = height - 1 - y;
		const topRowOffset = topRowY * bytesPerRow;
		const bottomRowOffset = bottomRowY * bytesPerRow;
		tempRow.set(buffer.subarray(topRowOffset, topRowOffset + bytesPerRow));
		buffer.set(buffer.subarray(bottomRowOffset, bottomRowOffset + bytesPerRow), topRowOffset);
		buffer.set(tempRow, bottomRowOffset);
	}
}
/**
* Writes `renderer.xr.isPresenting`. Both backends expose it, but the WebGPU
* renderer's type marks the accessor read-only.
*/
function setXrPresenting(renderer, value) {
	renderer.xr.isPresenting = value;
}
function isArrayRenderTarget(target) {
	return target?.texture.isArrayTexture === true;
}
var PendingScreenshotRequest = class {
	constructor(resolve, reject, overlayOnCamera) {
		this.resolve = resolve;
		this.reject = reject;
		this.overlayOnCamera = overlayOnCamera;
	}
};
var ScreenshotSynthesizer = class {
	constructor() {
		this.pendingScreenshotRequests = [];
		this.virtualBuffer = /* @__PURE__ */ new Uint8Array();
		this.virtualRealBuffer = /* @__PURE__ */ new Uint8Array();
		this.renderTargetWidth = DEFAULT_CANVAS_WIDTH;
		this.virtualCaptureInFlight = false;
		this.virtualRealCaptureInFlight = false;
	}
	onAfterRender(renderer, renderSceneFn, deviceCamera) {
		if (this.pendingScreenshotRequests.length == 0) return;
		if (this.pendingScreenshotRequests.every((request) => !request.overlayOnCamera) && !this.virtualCaptureInFlight) {
			this.virtualCaptureInFlight = true;
			this.createVirtualImageDataURL(renderer, renderSceneFn).then((virtualImageDataUrl) => {
				this.resolveVirtualOnlyRequests(virtualImageDataUrl);
			}).catch((error) => {
				this.rejectVirtualOnlyRequests(error);
			}).finally(() => {
				this.virtualCaptureInFlight = false;
			});
		}
		const haveVirtualAndRealReqeusts = this.pendingScreenshotRequests.some((request) => request.overlayOnCamera);
		if (haveVirtualAndRealReqeusts && deviceCamera && !this.virtualRealCaptureInFlight) {
			this.virtualRealCaptureInFlight = true;
			this.createVirtualRealImageDataURL(renderer, renderSceneFn, deviceCamera).then((virtualRealImageDataUrl) => {
				if (virtualRealImageDataUrl) this.resolveVirtualRealRequests(virtualRealImageDataUrl);
			}).catch((error) => {
				this.rejectVirtualRealRequests(error);
			}).finally(() => {
				this.virtualRealCaptureInFlight = false;
			});
		} else if (haveVirtualAndRealReqeusts && !deviceCamera) this.rejectVirtualRealRequests(/* @__PURE__ */ new Error("No device camera provided"));
	}
	async createVirtualImageDataURL(renderer, renderSceneFn) {
		const mainRenderTarget = renderer.getRenderTarget();
		const isRenderingStereo = renderer.xr.isPresenting && renderer.xr.getCamera().cameras.length == 2;
		const mainRenderTargetSize = new THREE.Vector2();
		if (mainRenderTarget) mainRenderTargetSize.set(mainRenderTarget.width, mainRenderTarget.height);
		else renderer.getSize(mainRenderTargetSize);
		const mainRenderTargetSingleViewWidth = isRenderingStereo && !isArrayRenderTarget(mainRenderTarget) ? mainRenderTargetSize.x / 2 : mainRenderTargetSize.x;
		const scaledHeight = Math.round(mainRenderTargetSize.y * (this.renderTargetWidth / mainRenderTargetSingleViewWidth));
		if (!this.virtualRenderTarget || this.virtualRenderTarget.width != this.renderTargetWidth) {
			this.virtualRenderTarget?.dispose();
			this.virtualRenderTarget = this.createRenderTarget(renderer, this.renderTargetWidth, scaledHeight);
		}
		const xrIsPresenting = renderer.xr.isPresenting;
		const virtualRenderTarget = this.virtualRenderTarget;
		try {
			renderer.setRenderTarget(virtualRenderTarget);
			setXrPresenting(renderer, false);
			renderer.clearColor();
			renderer.clearDepth();
			renderSceneFn();
		} finally {
			try {
				setXrPresenting(renderer, xrIsPresenting);
			} finally {
				renderer.setRenderTarget(mainRenderTarget);
			}
		}
		const expectedBufferLength = virtualRenderTarget.width * virtualRenderTarget.height * 4;
		if (this.virtualBuffer.length != expectedBufferLength) this.virtualBuffer = new Uint8Array(expectedBufferLength);
		const buffer = this.virtualBuffer;
		await this.readRenderTargetInto(renderer, virtualRenderTarget, buffer);
		const canvas = this.virtualCanvas || (this.virtualCanvas = document.createElement("canvas"));
		canvas.width = virtualRenderTarget.width;
		canvas.height = virtualRenderTarget.height;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Failed to get 2D context");
		const imageData = new ImageData(new Uint8ClampedArray(buffer), virtualRenderTarget.width, virtualRenderTarget.height);
		context.putImageData(imageData, 0, 0);
		return canvas.toDataURL();
	}
	resolveVirtualOnlyRequests(virtualImageDataUrl) {
		let remainingRequests = 0;
		for (let i = 0; i < this.pendingScreenshotRequests.length; i++) {
			const request = this.pendingScreenshotRequests[i];
			if (!request.overlayOnCamera) request.resolve(virtualImageDataUrl);
			else this.pendingScreenshotRequests[remainingRequests++] = request;
		}
		this.pendingScreenshotRequests.length = remainingRequests;
	}
	rejectVirtualOnlyRequests(error) {
		let remainingRequests = 0;
		for (let i = 0; i < this.pendingScreenshotRequests.length; i++) {
			const request = this.pendingScreenshotRequests[i];
			if (!request.overlayOnCamera) request.reject(error);
			else this.pendingScreenshotRequests[remainingRequests++] = request;
		}
		this.pendingScreenshotRequests.length = remainingRequests;
	}
	async createVirtualRealImageDataURL(renderer, renderSceneFn, deviceCamera) {
		if (!deviceCamera.loaded) {
			console.debug("Waiting for device camera to be loaded");
			return null;
		}
		const mainRenderTarget = renderer.getRenderTarget();
		const isRenderingStereo = renderer.xr.isPresenting && renderer.xr.getCamera().cameras.length == 2;
		const mainRenderTargetSize = new THREE.Vector2();
		if (mainRenderTarget) mainRenderTargetSize.set(mainRenderTarget.width, mainRenderTarget.height);
		else renderer.getSize(mainRenderTargetSize);
		const mainRenderTargetSingleViewWidth = isRenderingStereo && !isArrayRenderTarget(mainRenderTarget) ? mainRenderTargetSize.x / 2 : mainRenderTargetSize.x;
		const scaledHeight = Math.round(mainRenderTargetSize.y * (this.renderTargetWidth / mainRenderTargetSingleViewWidth));
		if (!this.virtualRealRenderTarget || this.virtualRealRenderTarget.height != scaledHeight) {
			this.virtualRealRenderTarget?.dispose();
			this.virtualRealRenderTarget = this.createRenderTarget(renderer, this.renderTargetWidth, scaledHeight);
		}
		const renderTarget = this.virtualRealRenderTarget;
		let webgpuQuad;
		if (isWebGPURenderer(renderer)) webgpuQuad = await this.getWebGPUQuad();
		const xrIsPresenting = renderer.xr.isPresenting;
		const autoClearColor = renderer.autoClearColor;
		try {
			renderer.setRenderTarget(renderTarget);
			setXrPresenting(renderer, false);
			if (isWebGPURenderer(renderer)) {
				const quad = webgpuQuad;
				quad.mesh.material.map = deviceCamera.texture;
				renderer.render(quad.mesh, quad.camera);
			} else {
				const quad = this.getFullScreenQuad();
				quad.material.map = deviceCamera.texture;
				quad.render(renderer);
			}
			renderer.autoClearColor = false;
			try {
				renderSceneFn();
			} finally {
				renderer.autoClearColor = autoClearColor;
			}
		} finally {
			try {
				setXrPresenting(renderer, xrIsPresenting);
			} finally {
				renderer.setRenderTarget(mainRenderTarget);
			}
		}
		if (this.virtualRealBuffer.length != renderTarget.width * renderTarget.height * 4) this.virtualRealBuffer = new Uint8Array(renderTarget.width * renderTarget.height * 4);
		const buffer = this.virtualRealBuffer;
		await this.readRenderTargetInto(renderer, renderTarget, buffer);
		const canvas = this.virtualRealCanvas || (this.virtualRealCanvas = document.createElement("canvas"));
		canvas.width = renderTarget.width;
		canvas.height = renderTarget.height;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Failed to get 2D context");
		const imageData = new ImageData(new Uint8ClampedArray(buffer), renderTarget.width, renderTarget.height);
		context.putImageData(imageData, 0, 0);
		return canvas.toDataURL();
	}
	resolveVirtualRealRequests(virtualRealImageDataUrl) {
		let remainingRequests = 0;
		for (let i = 0; i < this.pendingScreenshotRequests.length; i++) {
			const request = this.pendingScreenshotRequests[i];
			if (request.overlayOnCamera) request.resolve(virtualRealImageDataUrl);
			else this.pendingScreenshotRequests[remainingRequests++] = request;
		}
		this.pendingScreenshotRequests.length = remainingRequests;
	}
	rejectVirtualRealRequests(error) {
		let remainingRequests = 0;
		for (let i = 0; i < this.pendingScreenshotRequests.length; i++) {
			const request = this.pendingScreenshotRequests[i];
			if (request.overlayOnCamera) request.reject(error);
			else this.pendingScreenshotRequests[remainingRequests++] = request;
		}
		this.pendingScreenshotRequests.length = remainingRequests;
	}
	createRenderTarget(renderer, width, height) {
		return isWebGPURenderer(renderer) ? new THREE.RenderTarget(width, height, { colorSpace: THREE.SRGBColorSpace }) : new THREE.WebGLRenderTarget(width, height, { colorSpace: THREE.SRGBColorSpace });
	}
	/**
	* Reads `target` into `buffer` as top-down RGBA8. WebGL readbacks are
	* bottom-up, native WebGPU readbacks are top-down but row-padded to 256
	* bytes, and the WebGPU renderer's WebGL2 fallback is bottom-up again (the
	* same conventions as SimulatorDepthWebGPURenderer).
	*/
	async readRenderTargetInto(renderer, target, buffer) {
		const width = target.width;
		const height = target.height;
		if (!isWebGPURenderer(renderer)) {
			await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, buffer);
			flipBufferVertically(buffer, width, height);
			return;
		}
		const readback = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
		const rowBytes = width * 4;
		const srcStride = readback.length > buffer.length ? Math.ceil(rowBytes / 256) * 256 : rowBytes;
		const isWebGLFallback = "isWebGLBackend" in renderer.backend && renderer.backend.isWebGLBackend === true;
		for (let y = 0; y < height; y++) {
			const srcOffset = (isWebGLFallback ? height - 1 - y : y) * srcStride;
			buffer.set(readback.subarray(srcOffset, srcOffset + rowBytes), y * rowBytes);
		}
	}
	/** Full-screen textured quad for the WebGPU device-camera overlay path. */
	async getWebGPUQuad() {
		if (!this.webgpuQuad) {
			const { MeshBasicNodeMaterial } = await import("three/webgpu");
			this.webgpuQuad = {
				mesh: new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new MeshBasicNodeMaterial({ transparent: true })),
				camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
			};
		}
		return this.webgpuQuad;
	}
	getFullScreenQuad() {
		if (!this.fullScreenQuad) this.fullScreenQuad = new FullScreenQuad(new THREE.MeshBasicMaterial({ transparent: true }));
		return this.fullScreenQuad;
	}
	/**
	* Requests a screenshot from the scene as a DataURL.
	* @param overlayOnCamera - If true, overlays the image on a camera image
	*     without any projection or aspect ratio correction.
	* @returns Promise which returns the screenshot as a data uri.
	*/
	async getScreenshot(overlayOnCamera = false) {
		return new Promise((resolve, reject) => {
			this.pendingScreenshotRequests.push(new PendingScreenshotRequest(resolve, reject, overlayOnCamera));
		});
	}
};
//#endregion
//#region src/context/scene/SceneOptions.ts
var SceneDerivedContextOptions = class {
	constructor(options) {
		this.enabled = false;
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
};
var SceneVisibilityOptions = class extends SceneDerivedContextOptions {
	constructor(..._args) {
		super(..._args);
		this.occlusionOpacityThreshold = 0;
	}
};
var SceneSetOfMarkOptions = class extends SceneDerivedContextOptions {};
var SceneOptions = class {
	constructor(options) {
		this.enabled = false;
		this.pollingIntervalMs = 3e3;
		this.visibleObjects = new SceneVisibilityOptions();
		this.som = new SceneSetOfMarkOptions();
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
	enableVisibleObjects() {
		this.enabled = true;
		this.visibleObjects.enable();
		return this;
	}
	enableSetOfMark() {
		this.enabled = true;
		this.som.enable();
		return this;
	}
};
//#endregion
//#region src/context/ContextOptions.ts
var ContextOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.scene = new SceneOptions();
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		this.scene.enable();
		this.scene.enableVisibleObjects();
		this.scene.enableSetOfMark();
		return this;
	}
	enableScene() {
		this.enabled = true;
		this.scene.enable();
		return this;
	}
	enableVisibleObjects() {
		this.enabled = true;
		this.scene.enableVisibleObjects();
		return this;
	}
	enableSetOfMark() {
		this.enabled = true;
		this.scene.enableSetOfMark();
		return this;
	}
};
//#endregion
//#region src/core/components/SimulationTimer.ts
/**
* Tracks elapsed simulation time independently from browser wall time.
*/
var SimulationTimer = class {
	constructor() {
		this.elapsedMs = 0;
	}
	getElapsedMs() {
		return this.elapsedMs;
	}
	update(frameTimeMs, timescale) {
		if (this.previousFrameTimeMs !== void 0) this.elapsedMs += Math.max(0, frameTimeMs - this.previousFrameTimeMs) * timescale;
		this.previousFrameTimeMs = frameTimeMs;
	}
	step(dtMs, timescale) {
		this.elapsedMs += dtMs * timescale;
		this.previousFrameTimeMs = void 0;
	}
	pause() {
		this.previousFrameTimeMs = void 0;
	}
};
//#endregion
//#region src/core/SerializerSupport.ts
/**
* Returns true when running inside a Split Engine host environment where a
* global `SplitEngineSerializer` instance or constructor is registered.
*/
function isSplitEngineEnvironment() {
	const globalScope = globalThis;
	return Boolean(globalScope.__splitEngineSerializer || typeof globalScope.ThreeSplitEngine?.SplitEngineSerializer === "function");
}
/**
* Resolves a `SerializerRenderer` from `Options.serializer` or from the global
* `ThreeSplitEngine.SplitEngineSerializer` runtime entrypoint.
*/
async function resolveSerializerRenderer(serializer) {
	if (typeof serializer === "function") return await serializer();
	if (serializer != null) return serializer;
	const globalScope = globalThis;
	if (globalScope.__splitEngineSerializer) return globalScope.__splitEngineSerializer;
	if (typeof globalScope.ThreeSplitEngine?.SplitEngineSerializer === "function") return new globalScope.ThreeSplitEngine.SplitEngineSerializer();
	throw new Error("Options.rendererBackend is \"serializer\", but no serializer instance or factory was provided in Options.serializer and globalThis.ThreeSplitEngine.SplitEngineSerializer is unavailable.");
}
//#endregion
//#region src/depth/DepthOptions.ts
var DepthMeshOptions = class {
	constructor() {
		this.enabled = false;
		this.updateVertexNormals = false;
		this.showDebugTexture = false;
		this.useDepthTexture = false;
		this.renderShadow = false;
		this.shadowOpacity = .25;
		this.patchHoles = false;
		this.patchHolesUpper = false;
		this.opacity = 1;
		this.useDualCollider = false;
		this.useDownsampledGeometry = true;
		this.updateFullResolutionGeometry = false;
		this.colliderUpdateFps = 5;
		this.depthMeshUpdateFps = 0;
		this.depthFullResolution = 160;
		this.ignoreEdgePixels = 3;
	}
};
var DepthOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.depthMesh = new DepthMeshOptions();
		this.depthTexture = {
			enabled: false,
			constantKernel: false,
			applyGaussianBlur: false,
			applyKawaseBlur: false
		};
		this.occlusion = {
			enabled: false,
			resolutionScale: .5
		};
		this.usagePreference = [];
		this.dataFormatPreference = ["float32", "luminance-alpha"];
		this.depthTypeRequest = ["raw"];
		this.matchDepthView = false;
		this.updateAllViews = false;
		deepMerge(this, options);
	}
};
const xrDepthMeshOptions = deepFreeze$1(new DepthOptions({
	enabled: true,
	depthMesh: {
		enabled: true,
		updateVertexNormals: false,
		showDebugTexture: false,
		useDepthTexture: false,
		renderShadow: false,
		shadowOpacity: .25,
		patchHoles: true,
		useDownsampledGeometry: true,
		updateFullResolutionGeometry: false,
		colliderUpdateFps: 5
	}
}));
const xrDepthMeshVisualizationOptions = deepFreeze$1(new DepthOptions({
	enabled: true,
	depthMesh: {
		enabled: true,
		updateVertexNormals: true,
		showDebugTexture: true,
		useDepthTexture: true,
		renderShadow: false,
		shadowOpacity: .25,
		patchHoles: true,
		opacity: .1,
		useDownsampledGeometry: true,
		updateFullResolutionGeometry: true,
		colliderUpdateFps: 5
	},
	depthTexture: {
		enabled: true,
		constantKernel: true,
		applyGaussianBlur: true,
		applyKawaseBlur: true
	}
}));
const xrDepthMeshPhysicsOptions = deepFreeze$1(new DepthOptions({
	enabled: true,
	depthMesh: {
		enabled: true,
		updateVertexNormals: false,
		showDebugTexture: false,
		useDepthTexture: false,
		renderShadow: true,
		shadowOpacity: .25,
		patchHoles: true,
		patchHolesUpper: true,
		useDualCollider: false,
		useDownsampledGeometry: true,
		updateFullResolutionGeometry: false,
		colliderUpdateFps: 5
	}
}));
//#endregion
//#region src/input/HandsOptions.ts
/** Configuration for stylized tracked hand mesh rendering. */
var HandMeshVisualizationOptions = class {
	constructor(options) {
		this.style = "outline";
		this.outlineColor = 16777215;
		this.outlineOpacity = .9;
		this.outlineThickness = .0015;
		this.outlineDepthBias = .02;
		this.fillColor = 16777215;
		this.fillOpacity = .25;
		this.compositeMode = "overVirtual";
		this.wristFade = true;
		this.wristFadeLength = .03;
		this.renderOrder = 1e9;
		deepMerge(this, options);
	}
};
var HandsOptions = class {
	constructor(options) {
		this.enabled = false;
		this.visualization = false;
		this.visualizeMeshes = true;
		this.mesh = new HandMeshVisualizationOptions();
		this.debugging = false;
		deepMerge(this, options);
	}
	/**
	* Enables hands tracking.
	* @returns The instance for chaining.
	*/
	enableHands() {
		this.enabled = true;
		return this;
	}
	/**
	* Enables hand tracking and stylized hand mesh visualization.
	* @param meshOptions - Optional overrides for hand mesh appearance.
	* @returns The instance for chaining.
	*/
	enableHandsVisualization(meshOptions) {
		this.enabled = true;
		this.visualization = true;
		this.visualizeMeshes = true;
		if (meshOptions) deepMerge(this.mesh, meshOptions);
		return this;
	}
};
//#endregion
//#region src/layers/LayersOptions.ts
/**
* Options for WebXR composition layers.
*
* Off by default. Layers are an optional session feature and the layer types
* an app would want are newer than the SDK's baseline browser, so asking for
* them unconditionally would mean every app pays for a capability most do not
* use.
*/
var LayersOptions = class {
	constructor() {
		this.enabled = false;
		this.video = true;
	}
};
//#endregion
//#region src/input/gestures/HandPoseMetrics.ts
const FINGER_ORDER = [
	"index",
	"middle",
	"ring",
	"pinky"
];
const FINGER_PREFIX = {
	index: "index-finger",
	middle: "middle-finger",
	ring: "ring-finger",
	pinky: "pinky-finger"
};
const DIGIT_JOINTS = {
	thumb: [
		"thumb-metacarpal",
		"thumb-phalanx-proximal",
		"thumb-phalanx-distal",
		"thumb-tip"
	],
	index: [
		"index-finger-metacarpal",
		"index-finger-phalanx-proximal",
		"index-finger-phalanx-intermediate",
		"index-finger-phalanx-distal",
		"index-finger-tip"
	],
	middle: [
		"middle-finger-metacarpal",
		"middle-finger-phalanx-proximal",
		"middle-finger-phalanx-intermediate",
		"middle-finger-phalanx-distal",
		"middle-finger-tip"
	],
	ring: [
		"ring-finger-metacarpal",
		"ring-finger-phalanx-proximal",
		"ring-finger-phalanx-intermediate",
		"ring-finger-phalanx-distal",
		"ring-finger-tip"
	],
	pinky: [
		"pinky-finger-metacarpal",
		"pinky-finger-phalanx-proximal",
		"pinky-finger-phalanx-intermediate",
		"pinky-finger-phalanx-distal",
		"pinky-finger-tip"
	]
};
const EPSILON$3 = 1e-6;
function getFingerJoint(context, finger, suffix) {
	const prefix = FINGER_PREFIX[finger];
	return context.getJoint(`${prefix}-${suffix}`);
}
function estimateHandScale(context) {
	const wrist = context.getJoint("wrist");
	const middleTip = context.getJoint("middle-finger-tip");
	const palmWidth = getPalmWidth(context);
	const measurements = [];
	if (wrist && middleTip) measurements.push(middleTip.distanceTo(wrist));
	if (palmWidth) measurements.push(palmWidth);
	if (!measurements.length) return .08;
	return average(measurements);
}
function getPalmWidth(context) {
	const indexBase = getFingerJoint(context, "index", "metacarpal");
	const pinkyBase = getFingerJoint(context, "pinky", "metacarpal");
	if (!indexBase || !pinkyBase) return null;
	return indexBase.distanceTo(pinkyBase);
}
function getPalmNormal(context) {
	const wrist = context.getJoint("wrist");
	const indexBase = getFingerJoint(context, "index", "metacarpal");
	const pinkyBase = getFingerJoint(context, "pinky", "metacarpal");
	if (!wrist || !indexBase || !pinkyBase) return null;
	const u = new THREE.Vector3().subVectors(indexBase, wrist);
	const v = new THREE.Vector3().subVectors(pinkyBase, wrist);
	if (u.lengthSq() === 0 || v.lengthSq() === 0) return null;
	const normal = new THREE.Vector3().crossVectors(u, v);
	if (normal.lengthSq() === 0) return null;
	if (context.handLabel === "left") normal.multiplyScalar(-1);
	return normal.normalize();
}
function getPalmRight(context) {
	const indexBase = getFingerJoint(context, "index", "metacarpal");
	const pinkyBase = getFingerJoint(context, "pinky", "metacarpal");
	if (!indexBase || !pinkyBase) return null;
	const right = new THREE.Vector3().subVectors(indexBase, pinkyBase);
	if (context.handLabel === "left") right.multiplyScalar(-1);
	if (right.lengthSq() === 0) return null;
	return right.normalize();
}
function getPalmUp(context) {
	const normal = getPalmNormal(context);
	const right = getPalmRight(context);
	if (!normal || !right) return null;
	const up = new THREE.Vector3().copy(right).cross(normal);
	if (up.lengthSq() === 0) return null;
	return up.normalize();
}
function getPalmPose(context) {
	const wrist = context.getJoint("wrist");
	const indexBase = getFingerJoint(context, "index", "metacarpal");
	const pinkyBase = getFingerJoint(context, "pinky", "metacarpal");
	const width = getPalmWidth(context);
	const normal = getPalmNormal(context);
	const right = getPalmRight(context);
	const up = getPalmUp(context);
	if (!wrist || !indexBase || !pinkyBase || !width || !normal || !right || !up) return null;
	return {
		center: new THREE.Vector3().add(wrist).add(indexBase).add(pinkyBase).multiplyScalar(1 / 3),
		width,
		normal,
		right,
		up
	};
}
function getFingerBendAngles(context, finger) {
	return getDigitBendAngles(context, finger);
}
function getFingerStraightness(context, finger) {
	return getDigitStraightness(context, finger);
}
function getFingerCurl(context, finger) {
	return 1 - getFingerStraightness(context, finger);
}
function getFingerDirection(context, finger) {
	return getDigitDirection(context, finger);
}
function getFingerPalmAlignment(context, finger) {
	const direction = getFingerDirection(context, finger);
	const palmUp = getPalmUp(context);
	if (!direction || !palmUp) return 0;
	return clamp01((direction.dot(palmUp) - .2) / .8);
}
function getFingerSpread(context, fingerA, fingerB) {
	const directionA = getFingerDirection(context, fingerA);
	const directionB = getFingerDirection(context, fingerB);
	if (!directionA || !directionB) return 0;
	return clamp01((1 - directionA.dot(directionB)) / .45);
}
function getAdjacentFingerSpreads(context) {
	return {
		indexMiddle: getFingerSpread(context, "index", "middle"),
		middleRing: getFingerSpread(context, "middle", "ring"),
		ringPinky: getFingerSpread(context, "ring", "pinky")
	};
}
function getThumbBendAngles(context) {
	return getDigitBendAngles(context, "thumb");
}
function getThumbStraightness(context) {
	return getDigitStraightness(context, "thumb");
}
function getThumbCurl(context) {
	return 1 - getThumbStraightness(context);
}
function getThumbDirection(context) {
	return getDigitDirection(context, "thumb");
}
function getThumbOpposition(context, finger = "index") {
	const distance = getFingertipDistance(context, "thumb", finger);
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	if (distance === null || scale < EPSILON$3) return 0;
	return clamp01(1 - distance / (scale * .7));
}
function getThumbVerticalDirection(context) {
	const direction = getThumbDirection(context);
	if (!direction) return 0;
	return direction.y;
}
function getFingertipDistance(context, digitA, digitB) {
	const tipA = getDigitTip(context, digitA);
	const tipB = getDigitTip(context, digitB);
	if (!tipA || !tipB) return null;
	return tipA.distanceTo(tipB);
}
function getFingertipPalmDistance(context, digit) {
	const tip = getDigitTip(context, digit);
	const palmPose = getPalmPose(context);
	if (!tip || !palmPose) return null;
	return tip.distanceTo(palmPose.center);
}
function getBoneVectors(context) {
	return HAND_JOINT_IDX_CONNECTION_MAP.map(([joint1, joint2]) => {
		const start = context.getJoint(HAND_JOINT_NAMES[joint1]);
		const end = context.getJoint(HAND_JOINT_NAMES[joint2]);
		if (!start || !end) return new THREE.Vector3();
		const boneVector = new THREE.Vector3().subVectors(end, start);
		if (boneVector.lengthSq() === 0) return boneVector;
		return boneVector.normalize();
	});
}
function getRelativeBoneAngles(context) {
	const boneVectors = getBoneVectors(context);
	const angles = new Float32Array(HAND_BONE_IDX_CONNECTION_MAP.length);
	HAND_BONE_IDX_CONNECTION_MAP.forEach(([bone1, bone2], index) => {
		angles[index] = boneVectors[bone1].dot(boneVectors[bone2]);
	});
	return angles;
}
function average(values) {
	if (!values.length) return 0;
	return values.reduce((sum, value) => sum + value, 0) / values.length;
}
function clamp01(value) {
	return THREE.MathUtils.clamp(value, 0, 1);
}
function getDigitBendAngles(context, digit) {
	const segments = getDigitSegmentDirections(context, digit);
	if (!segments || segments.length < 2) return [];
	const angles = [];
	for (let i = 0; i < segments.length - 1; i++) angles.push(segments[i].dot(segments[i + 1]));
	return angles;
}
function getDigitStraightness(context, digit) {
	const bendAngles = getDigitBendAngles(context, digit);
	if (!bendAngles.length) return 0;
	return average(bendAngles.map(normalizeStraightness));
}
function getDigitDirection(context, digit) {
	const base = getDigitBase(context, digit);
	const tip = getDigitTip(context, digit);
	if (!base || !tip) return null;
	const direction = new THREE.Vector3().subVectors(tip, base);
	if (direction.lengthSq() === 0) return null;
	return direction.normalize();
}
function getDigitBase(context, digit) {
	return context.getJoint(DIGIT_JOINTS[digit][0]);
}
function getDigitTip(context, digit) {
	return context.getJoint(DIGIT_JOINTS[digit][DIGIT_JOINTS[digit].length - 1]);
}
function getDigitSegmentDirections(context, digit) {
	const joints = DIGIT_JOINTS[digit].map((jointName) => context.getJoint(jointName)).filter(Boolean);
	if (joints.length !== DIGIT_JOINTS[digit].length) return null;
	const segments = [];
	for (let i = 0; i < joints.length - 1; i++) {
		const segment = new THREE.Vector3().subVectors(joints[i + 1], joints[i]);
		if (segment.lengthSq() === 0) return null;
		segments.push(segment.normalize());
	}
	return segments;
}
function normalizeStraightness(bendCosine) {
	return clamp01((bendCosine - .55) / .4);
}
//#endregion
//#region src/input/gestures/gestureRecognizers/BuiltInHeuristicGestures.ts
const EPSILON$2 = 1e-6;
function detectPinch(context, config) {
	const distance = getFingertipDistance(context, "thumb", "index");
	if (distance === null || !Number.isFinite(distance)) return void 0;
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	if (scale < EPSILON$2) return { confidence: 0 };
	const threshold = Math.max(config.threshold ?? 0, scale * .32, .025);
	const distanceScore = clamp01((threshold * 1.8 - distance) / (threshold * 1.2));
	const supportPenalty = clamp01((average([
		"middle",
		"ring",
		"pinky"
	].map((finger) => getFingerStraightness(context, finger))) - .55) / .45);
	return {
		confidence: clamp01(distanceScore * (1 - supportPenalty * .35)),
		data: {
			distance,
			threshold,
			supportPenalty
		}
	};
}
function detectOpenPalm(context, config) {
	const straightnessScores = FINGER_ORDER.map((finger) => getFingerStraightness(context, finger));
	const extensionScores = FINGER_ORDER.map((finger) => getFingerExtensionScore(context, finger));
	const straightness = average(straightnessScores);
	const extension = average(extensionScores);
	const allFingersStraight = Math.min(...straightnessScores);
	const allFingersExtended = Math.min(...extensionScores);
	const palmAlignment = average(FINGER_ORDER.map((finger) => getFingerPalmAlignment(context, finger)));
	const spread = getTipSpreadScore(context);
	const openGate = Math.min(allFingersStraight, allFingersExtended);
	return {
		confidence: clamp01(openGate * (straightness * .3 + extension * .35 + spread * .15 + palmAlignment * .2)),
		data: {
			straightness,
			extension,
			allFingersStraight,
			allFingersExtended,
			openGate,
			palmAlignment,
			spread,
			threshold: config.threshold
		}
	};
}
function detectFist(context, config) {
	const closed = average(FINGER_ORDER.map((finger) => getFingerClosedScore(context, finger)));
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	const palmDistanceAverage = average(FINGER_ORDER.map((finger) => getFingertipPalmDistance(context, finger)).filter((distance) => distance !== null));
	const palmDistanceScore = scale > EPSILON$2 ? clamp01(1 - palmDistanceAverage / (scale * 1.35)) : 0;
	const thumbWrap = Math.max(getThumbOpposition(context, "index"), getThumbOpposition(context, "middle"));
	const thumbStraightness = getThumbStraightness(context);
	const thumbVertical = getThumbVerticalDirection(context);
	const verticalThumbPenalty = thumbStraightness * clamp01((Math.abs(thumbVertical) - .25) / .5);
	return {
		confidence: clamp01(clamp01(closed * .7 + palmDistanceScore * .2 + thumbWrap * .1) * (1 - verticalThumbPenalty * .85)),
		data: {
			closed,
			palmDistanceScore,
			thumbWrap,
			thumbStraightness,
			thumbVertical,
			verticalThumbPenalty,
			threshold: config.threshold
		}
	};
}
function detectThumbsUp(context, config) {
	const thumbStraightness = getThumbStraightness(context);
	const thumbVertical = clamp01((getThumbVerticalDirection(context) - .35) / .5);
	const otherCurl = average(FINGER_ORDER.map((finger) => getFingerClosedScore(context, finger)));
	const indexDistance = getFingertipDistance(context, "thumb", "index");
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	const separation = indexDistance !== null && scale > EPSILON$2 ? clamp01((indexDistance - scale * .65) / (scale * .5)) : 0;
	const thumbWrapPenalty = Math.max(getThumbOpposition(context, "index"), getThumbOpposition(context, "middle"));
	return {
		confidence: clamp01(thumbStraightness * thumbVertical * (otherCurl * .45 + separation * .35 + (1 - thumbWrapPenalty) * .2)),
		data: {
			thumbStraightness,
			thumbVertical,
			otherCurl,
			separation,
			thumbWrapPenalty,
			threshold: config.threshold
		}
	};
}
function detectThumbsDown(context, config) {
	const thumbStraightness = getThumbStraightness(context);
	const thumbVertical = clamp01((-getThumbVerticalDirection(context) - .35) / .5);
	const otherCurl = average(FINGER_ORDER.map((finger) => getFingerClosedScore(context, finger)));
	const indexDistance = getFingertipDistance(context, "thumb", "index");
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	const separation = indexDistance !== null && scale > EPSILON$2 ? clamp01((indexDistance - scale * .65) / (scale * .5)) : 0;
	const thumbWrapPenalty = Math.max(getThumbOpposition(context, "index"), getThumbOpposition(context, "middle"));
	return {
		confidence: clamp01(thumbStraightness * thumbVertical * (otherCurl * .45 + separation * .35 + (1 - thumbWrapPenalty) * .2)),
		data: {
			thumbStraightness,
			thumbVertical,
			otherCurl,
			separation,
			thumbWrapPenalty,
			threshold: config.threshold
		}
	};
}
function detectPoint(context, config) {
	const indexStraightness = getFingerStraightness(context, "index");
	const indexAlignment = getFingerPalmAlignment(context, "index");
	const indexExtension = getFingerExtensionScore(context, "index");
	const middleClosed = getFingerClosedScore(context, "middle");
	const ringClosed = getFingerClosedScore(context, "ring");
	const pinkyClosed = getFingerClosedScore(context, "pinky");
	const otherCurl = average([
		middleClosed,
		ringClosed,
		pinkyClosed
	]);
	const allOtherFingersClosed = Math.min(middleClosed, ringClosed, pinkyClosed);
	return {
		confidence: clamp01(average([
			indexStraightness,
			indexExtension,
			Math.max(indexAlignment, .5)
		]) * (otherCurl * .65 + allOtherFingersClosed * .35)),
		data: {
			indexStraightness,
			indexExtension,
			indexAlignment,
			otherCurl,
			allOtherFingersClosed,
			threshold: config.threshold
		}
	};
}
function getFingerClosedScore(context, finger) {
	return Math.max(getFingerCurl(context, finger), 1 - getFingerExtensionScore(context, finger));
}
function getFingerExtensionScore(context, finger) {
	const distance = getFingertipPalmDistance(context, finger);
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	if (distance === null || scale < EPSILON$2) return 0;
	return clamp01((distance - scale * .45) / (scale * .85));
}
function detectSpread(context, config) {
	const straightnessScores = FINGER_ORDER.map((finger) => getFingerStraightness(context, finger));
	const extensionScores = FINGER_ORDER.map((finger) => getFingerExtensionScore(context, finger));
	const straightness = average(straightnessScores);
	const extension = average(extensionScores);
	const allFingersStraight = Math.min(...straightnessScores);
	const allFingersExtended = Math.min(...extensionScores);
	const adjacentSpreads = getAdjacentFingerSpreads(context);
	const directionSpread = average(Object.values(adjacentSpreads));
	const tipSpread = getTipSpreadScore(context);
	const spread = Math.max(directionSpread, tipSpread);
	const palmAlignment = average(FINGER_ORDER.map((finger) => getFingerPalmAlignment(context, finger)));
	const indexPinkySpread = getFingerSpread(context, "index", "pinky");
	const openGate = average([allFingersStraight, allFingersExtended]);
	return {
		confidence: clamp01(openGate * (straightness * .2 + extension * .2 + spread * .45 + Math.max(indexPinkySpread, palmAlignment) * .15)),
		data: {
			straightness,
			extension,
			allFingersStraight,
			allFingersExtended,
			openGate,
			spread,
			indexPinkySpread,
			palmAlignment,
			threshold: config.threshold
		}
	};
}
function getTipSpreadScore(context) {
	const scale = getPalmWidth(context) ?? estimateHandScale(context);
	if (scale < EPSILON$2) return 0;
	const distances = [
		getFingertipDistance(context, "index", "middle"),
		getFingertipDistance(context, "middle", "ring"),
		getFingertipDistance(context, "ring", "pinky")
	].filter((distance) => distance !== null);
	if (!distances.length) return 0;
	return clamp01((average(distances) - scale * .25) / (scale * .45));
}
//#endregion
//#region src/input/gestures/gestureRecognizers/HeuristicGestureRecognizer.ts
var HeuristicGestureRecognizer = class {
	constructor(initBuiltInGestures = true) {
		this.gestures = /* @__PURE__ */ new Map();
		if (initBuiltInGestures) this.registerBuiltInGestures();
	}
	registerGesture(name, detector, config = {}) {
		this.gestures.set(name, {
			detector,
			config: {
				enabled: true,
				...config
			}
		});
		return this;
	}
	unregisterGesture(name) {
		this.gestures.delete(name);
		return this;
	}
	getGestureConfigurations() {
		const configs = {};
		for (const [name, gesture] of this.gestures.entries()) configs[name] = { ...gesture.config };
		return configs;
	}
	recognize(context) {
		const scores = {};
		for (const [name, gesture] of this.gestures.entries()) scores[name] = gesture.detector(context, gesture.config);
		return scores;
	}
	registerBuiltInGestures() {
		this.registerGesture("pinch", detectPinch, {
			enabled: true,
			threshold: .025
		});
		this.registerGesture("open-palm", detectOpenPalm);
		this.registerGesture("fist", detectFist);
		this.registerGesture("thumbs-up", detectThumbsUp);
		this.registerGesture("thumbs-down", detectThumbsDown);
		this.registerGesture("point", detectPoint, { enabled: false });
		this.registerGesture("spread", detectSpread, {
			enabled: false,
			threshold: .04
		});
	}
};
//#endregion
//#region src/input/gestures/GestureTypes.ts
const HAND_INDEX_TO_LABEL = {
	[0]: "left",
	[1]: "right"
};
//#endregion
//#region src/input/gestures/poseEstimators/WebXRHandPoseEstimator.ts
var WebXRHandContext = class {
	constructor(handedness, handLabel, joints, jointRotations) {
		this.handedness = handedness;
		this.handLabel = handLabel;
		this.joints = joints;
		this.jointRotations = jointRotations;
	}
	getJoint(jointName) {
		return this.joints.get(jointName);
	}
};
var WebXRHandPoseEstimator = class {
	constructor(user) {
		this.user = user;
	}
	init({ user } = {}) {
		if (user) this.user = user;
		return Promise.resolve();
	}
	getHandContext(handedness) {
		if (!this.user?.hands) return null;
		const hand = this.user.hands.hands[handedness];
		const handLabel = HAND_INDEX_TO_LABEL[handedness];
		if (!hand?.visible || !hand.joints || !handLabel) return null;
		const joints = /* @__PURE__ */ new Map();
		const jointRotations = /* @__PURE__ */ new Map();
		const position = new THREE.Vector3();
		const rotation = new THREE.Quaternion();
		const scale = new THREE.Vector3();
		for (const jointName of HAND_JOINT_NAMES) {
			const joint = hand.joints[jointName];
			if (!joint) continue;
			joint.matrixWorld.decompose(position, rotation, scale);
			joints.set(jointName, position.clone());
			jointRotations.set(jointName, rotation.clone());
		}
		if (!joints.size) return null;
		return new WebXRHandContext(handedness, handLabel, joints, jointRotations);
	}
	getHandContexts() {
		return {
			left: this.getHandContext(0) ?? void 0,
			right: this.getHandContext(1) ?? void 0
		};
	}
};
//#endregion
//#region src/input/gestures/GestureRecognitionOptions.ts
var GestureRecognitionOptions = class {
	constructor(options) {
		this.enabled = false;
		this.minimumConfidence = .6;
		this.updateIntervalMs = 33;
		this.poseEstimator = new WebXRHandPoseEstimator();
		this.gestureRecognizer = new HeuristicGestureRecognizer();
		this.gestures = {};
		if (options) {
			const { poseEstimator, gestureRecognizer, gestures, ...baseOptions } = options;
			deepMerge(this, baseOptions);
			if (poseEstimator) this.poseEstimator = poseEstimator;
			if (gestureRecognizer) this.gestureRecognizer = gestureRecognizer;
			this.applyGestureRecognizerConfigurations();
			if (gestures) for (const [name, config] of Object.entries(gestures)) this.setGestureConfig(name, config);
			return;
		}
		this.applyGestureRecognizerConfigurations();
	}
	enable() {
		this.enabled = true;
		return this;
	}
	setGestureEnabled(name, enabled) {
		this.gestures[name] ??= { enabled };
		this.gestures[name].enabled = enabled;
		return this;
	}
	setPoseEstimator(poseEstimator) {
		this.poseEstimator = poseEstimator;
		return this;
	}
	setGestureRecognizer(gestureRecognizer) {
		this.gestureRecognizer = gestureRecognizer;
		this.gestures = {};
		this.applyGestureRecognizerConfigurations();
		return this;
	}
	setGestureConfig(name, config) {
		const mergedConfig = {
			...this.gestures[name],
			enabled: this.gestures[name]?.enabled ?? true
		};
		deepMerge(mergedConfig, config);
		this.gestures[name] = mergedConfig;
		return this;
	}
	applyGestureRecognizerConfigurations() {
		const configs = this.gestureRecognizer.getGestureConfigurations?.() ?? {};
		for (const [name, config] of Object.entries(configs)) this.setGestureConfig(name, config);
	}
};
//#endregion
//#region src/input/headGestures/gestureRecognizers/BuiltInHeuristicHeadGestures.ts
const RELATIVE_ORIENTATION = new THREE.Quaternion();
const INVERSE_BASELINE = new THREE.Quaternion();
const EULER = new THREE.Euler(0, 0, 0, "YXZ");
function detectNod(context, config, options) {
	const threshold = config.threshold ?? THREE.MathUtils.degToRad(12);
	const series = buildMotionSeries(context, options);
	if (!series) return;
	return findSingleExcursion(series, "pitch", threshold, options, (value) => value >= 0 ? "up" : "down");
}
function detectShake(context, config, options) {
	const threshold = config.threshold ?? THREE.MathUtils.degToRad(10);
	const series = buildMotionSeries(context, options);
	if (!series) return;
	return findSingleExcursion(series, "yaw", threshold, options, (value) => value >= 0 ? "left" : "right");
}
function findSingleExcursion(series, axis, threshold, options, directionLabel) {
	const tolerance = threshold * options.returnToleranceFactor;
	const extrema = findExtrema(series, axis, threshold);
	let best;
	for (const peakIndex of extrema) {
		const peakValue = series[peakIndex][axis];
		const startIndex = findLastNearBaseline(series, axis, peakIndex, tolerance);
		const endIndex = findFirstNearBaseline(series, axis, peakIndex, tolerance);
		if (startIndex === void 0 || endIndex === void 0) continue;
		const durationMs = series[endIndex].timestamp - series[startIndex].timestamp;
		if (!validDuration(durationMs, options)) continue;
		if (series.at(-1).timestamp - series[endIndex].timestamp > options.detectionHoldMs) continue;
		const amplitude = Math.abs(peakValue);
		const offAxisRatio = maximumAbsoluteValue(series, startIndex, endIndex, axis === "pitch" ? ["yaw", "roll"] : ["pitch", "roll"]) / amplitude;
		if (offAxisRatio > options.maximumOffAxisRatio) continue;
		const expectedVariation = Math.abs(peakValue - series[startIndex][axis]) + Math.abs(series[endIndex][axis] - peakValue);
		const actualVariation = totalVariation(series, axis, startIndex, endIndex);
		const pathEfficiency = expectedVariation / Math.max(actualVariation, 1e-6);
		if (pathEfficiency < options.minimumPathEfficiency) continue;
		const peakAngularSpeed = getPeakAngularSpeed(series, axis, startIndex, endIndex);
		if (peakAngularSpeed < options.minimumPeakAngularSpeed) continue;
		const confidence = scoreCandidate({
			amplitude,
			threshold,
			durationMs,
			returnError: Math.abs(series[endIndex][axis]),
			returnTolerance: tolerance,
			offAxisRatio,
			pathEfficiency,
			peakAngularSpeed,
			options
		});
		const completedAt = series[endIndex].timestamp;
		const result = {
			confidence,
			data: {
				amplitudeRadians: amplitude,
				durationMs,
				peakAngularSpeed,
				initialDirection: directionLabel(peakValue)
			}
		};
		if (!best || completedAt > best.completedAt) best = {
			result,
			completedAt
		};
	}
	return best?.result;
}
function buildMotionSeries(context, options) {
	const samples = context.samples;
	if (samples.length < 5) return;
	if (samples.at(-1).timestamp - samples[0].timestamp < options.quietPrefixDurationMs + options.minimumGestureDurationMs) return;
	const quietEnd = samples[0].timestamp + options.quietPrefixDurationMs;
	const quietSamples = samples.filter((sample) => sample.timestamp <= quietEnd);
	if (quietSamples.length < 2) return;
	const baseline = quietSamples[0].orientation.clone();
	for (let i = 1; i < quietSamples.length; i++) baseline.slerp(quietSamples[i].orientation, 1 / (i + 1));
	INVERSE_BASELINE.copy(baseline).invert();
	const series = [];
	let previous;
	for (const sample of samples) {
		RELATIVE_ORIENTATION.copy(INVERSE_BASELINE).multiply(sample.orientation);
		EULER.setFromQuaternion(RELATIVE_ORIENTATION, "YXZ");
		const point = {
			timestamp: sample.timestamp,
			pitch: EULER.x,
			yaw: EULER.y,
			roll: EULER.z
		};
		if (previous) {
			const elapsed = Math.max(0, point.timestamp - previous.timestamp);
			const alpha = elapsed / (options.smoothingTimeConstantMs + elapsed || 1);
			point.pitch = THREE.MathUtils.lerp(previous.pitch, point.pitch, alpha);
			point.yaw = THREE.MathUtils.lerp(previous.yaw, point.yaw, alpha);
			point.roll = THREE.MathUtils.lerp(previous.roll, point.roll, alpha);
		}
		series.push(point);
		previous = point;
	}
	return series;
}
function findExtrema(series, axis, threshold) {
	const extrema = [];
	for (let i = 1; i < series.length - 1; i++) {
		const previous = series[i - 1][axis];
		const current = series[i][axis];
		const next = series[i + 1][axis];
		if ((current >= previous && current > next || current <= previous && current < next) && Math.abs(current) >= threshold) extrema.push(i);
	}
	return extrema;
}
function findLastNearBaseline(series, axis, before, tolerance) {
	for (let i = before - 1; i >= 0; i--) if (Math.abs(series[i][axis]) <= tolerance) return i;
}
function findFirstNearBaseline(series, axis, after, tolerance) {
	for (let i = after + 1; i < series.length; i++) if (Math.abs(series[i][axis]) <= tolerance) return i;
}
function validDuration(durationMs, options) {
	return durationMs >= options.minimumGestureDurationMs && durationMs <= options.maximumGestureDurationMs;
}
function maximumAbsoluteValue(series, start, end, axes) {
	let maximum = 0;
	for (let i = start; i <= end; i++) for (const axis of axes) maximum = Math.max(maximum, Math.abs(series[i][axis]));
	return maximum;
}
function totalVariation(series, axis, start, end) {
	let variation = 0;
	for (let i = start + 1; i <= end; i++) variation += Math.abs(series[i][axis] - series[i - 1][axis]);
	return variation;
}
function getPeakAngularSpeed(series, axis, start, end) {
	let peak = 0;
	for (let i = start + 1; i <= end; i++) {
		const elapsedSeconds = (series[i].timestamp - series[i - 1].timestamp) / 1e3;
		if (elapsedSeconds <= 0) continue;
		peak = Math.max(peak, Math.abs(series[i][axis] - series[i - 1][axis]) / elapsedSeconds);
	}
	return peak;
}
function scoreCandidate({ amplitude, threshold, durationMs, returnError, returnTolerance, offAxisRatio, pathEfficiency, peakAngularSpeed, options }) {
	const midpoint = (options.minimumGestureDurationMs + options.maximumGestureDurationMs) / 2;
	const halfRange = (options.maximumGestureDurationMs - options.minimumGestureDurationMs) / 2;
	const scores = [
		quality((amplitude - threshold) / Math.max(threshold, 1e-6)),
		quality(1 - Math.abs(durationMs - midpoint) / Math.max(halfRange, 1)),
		quality(1 - returnError / Math.max(returnTolerance, 1e-6)),
		quality(1 - offAxisRatio / options.maximumOffAxisRatio),
		quality((pathEfficiency - options.minimumPathEfficiency) / (1 - options.minimumPathEfficiency)),
		quality((peakAngularSpeed - options.minimumPeakAngularSpeed) / options.minimumPeakAngularSpeed)
	];
	const product = scores.reduce((value, score) => value * score, 1);
	return THREE.MathUtils.clamp(product ** (1 / scores.length), 0, 1);
}
function quality(value) {
	return .6 + .4 * THREE.MathUtils.clamp(value, 0, 1);
}
//#endregion
//#region src/input/headGestures/gestureRecognizers/HeuristicHeadGestureRecognizer.ts
const DEFAULT_OPTIONS = {
	minimumGestureDurationMs: 200,
	maximumGestureDurationMs: 750,
	maximumOffAxisRatio: .5,
	quietPrefixDurationMs: 200,
	detectionHoldMs: 180,
	returnToleranceFactor: .55,
	smoothingTimeConstantMs: 35,
	minimumPathEfficiency: .65,
	minimumPeakAngularSpeed: .6
};
var HeuristicHeadGestureRecognizer = class {
	constructor(initBuiltInGestures = true, options = {}) {
		this.gestures = /* @__PURE__ */ new Map();
		this.options = {
			...DEFAULT_OPTIONS,
			...options
		};
		if (initBuiltInGestures) this.registerBuiltInGestures();
	}
	registerGesture(name, detector, config = {}) {
		this.gestures.set(name, {
			detector,
			config: {
				enabled: true,
				...config
			}
		});
		return this;
	}
	unregisterGesture(name) {
		this.gestures.delete(name);
		return this;
	}
	getGestureConfigurations() {
		const configs = {};
		for (const [name, gesture] of this.gestures.entries()) configs[name] = { ...gesture.config };
		return configs;
	}
	setGestureConfig(name, config) {
		const gesture = this.gestures.get(name);
		if (gesture) gesture.config = { ...config };
		return this;
	}
	recognize(context) {
		const scores = {};
		for (const [name, gesture] of this.gestures.entries()) scores[name] = gesture.detector(context, gesture.config);
		return scores;
	}
	registerBuiltInGestures() {
		const nodThreshold = 12 * Math.PI / 180;
		const shakeThreshold = 10 * Math.PI / 180;
		this.registerGesture("nod", (context, config) => detectNod(context, config, this.options), {
			enabled: true,
			threshold: nodThreshold
		});
		this.registerGesture("shake", (context, config) => detectShake(context, config, this.options), {
			enabled: true,
			threshold: shakeThreshold
		});
		this.registerGesture("nod-up", this.detectDirection(detectNod, "up"), {
			enabled: true,
			threshold: nodThreshold
		});
		this.registerGesture("nod-down", this.detectDirection(detectNod, "down"), {
			enabled: true,
			threshold: nodThreshold
		});
		this.registerGesture("shake-left", this.detectDirection(detectShake, "left"), {
			enabled: true,
			threshold: shakeThreshold
		});
		this.registerGesture("shake-right", this.detectDirection(detectShake, "right"), {
			enabled: true,
			threshold: shakeThreshold
		});
	}
	detectDirection(detector, direction) {
		return (context, config) => {
			const result = detector(context, config, this.options);
			return result?.data?.initialDirection === direction ? result : void 0;
		};
	}
};
//#endregion
//#region src/input/headGestures/HeadGestureRecognitionOptions.ts
var HeadGestureRecognitionOptions = class {
	constructor(options) {
		this.enabled = false;
		this.minimumConfidence = .6;
		this.releaseConfidence = .4;
		this.updateIntervalMs = 16;
		this.historyDurationMs = 1500;
		this.warmupDurationMs = 200;
		this.maximumSampleGapMs = 250;
		this.maximumSampleAngleRadians = Math.PI / 3;
		this.gestureRecognizer = new HeuristicHeadGestureRecognizer();
		this.gestures = {};
		if (options) {
			const { gestureRecognizer, gestures, ...baseOptions } = options;
			deepMerge(this, baseOptions);
			if (gestureRecognizer) this.gestureRecognizer = gestureRecognizer;
			this.applyGestureRecognizerConfigurations();
			if (gestures) for (const [name, config] of Object.entries(gestures)) this.setGestureConfig(name, config);
			return;
		}
		this.applyGestureRecognizerConfigurations();
	}
	enable() {
		this.enabled = true;
		return this;
	}
	setGestureEnabled(name, enabled) {
		return this.setGestureConfig(name, { enabled });
	}
	setGestureRecognizer(gestureRecognizer) {
		this.gestureRecognizer = gestureRecognizer;
		this.gestures = {};
		this.applyGestureRecognizerConfigurations();
		return this;
	}
	setGestureConfig(name, config) {
		const mergedConfig = {
			...this.gestures[name],
			enabled: this.gestures[name]?.enabled ?? true
		};
		deepMerge(mergedConfig, config);
		this.gestures[name] = mergedConfig;
		this.gestureRecognizer.setGestureConfig?.(name, mergedConfig);
		return this;
	}
	applyGestureRecognizerConfigurations() {
		const configs = this.gestureRecognizer.getGestureConfigurations?.() ?? {};
		for (const [name, config] of Object.entries(configs)) this.setGestureConfig(name, config);
	}
};
//#endregion
//#region src/input/strokes/StrokeRecognizerBackend.ts
/**
* Abstract base class for stroke recognition backends.
*/
var StrokeRecognizerBackend = class {
	constructor(context) {
		this.context = context;
	}
};
//#endregion
//#region src/input/strokes/providers/OneDollarUnistrokeRecognizer.ts
const DEFAULT_SUPPORTED_SHAPES = [
	"Triangle",
	"Rectangle",
	"Circle",
	"V",
	"Caret"
];
/** Calculates the Euclidean distance between two 2D points. */
function distance(p1, p2) {
	const dx = p2.x - p1.x;
	const dy = p2.y - p1.y;
	return Math.sqrt(dx * dx + dy * dy);
}
/** Calculates the total length of a path defined by a list of points. */
function pathLength(points) {
	let d = 0;
	for (let i = 1; i < points.length; i++) d += distance(points[i - 1], points[i]);
	return d;
}
/** Resamples a path into n evenly spaced points, or returns null if it cannot advance. */
function resample(points, n) {
	const interval = pathLength(points) / (n - 1);
	if (points.length < 2 || !Number.isFinite(interval) || interval <= 0) return null;
	let D = 0;
	const newPoints = [points[0]];
	const pts = points.slice();
	let i = 1;
	const maxIterations = points.length + n;
	let iterations = 0;
	while (i < pts.length) {
		if (iterations++ >= maxIterations) return null;
		const pt1 = pts[i - 1];
		const pt2 = pts[i];
		const d = distance(pt1, pt2);
		if (D + d >= interval) {
			const t = (interval - D) / d;
			const q = {
				x: pt1.x + t * (pt2.x - pt1.x),
				y: pt1.y + t * (pt2.y - pt1.y)
			};
			if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || q.x === pt1.x && q.y === pt1.y) return null;
			newPoints.push(q);
			pts.splice(i, 0, q);
			D = 0;
		} else D += d;
		i++;
	}
	if (newPoints.length === n - 1) newPoints.push(pts[pts.length - 1]);
	return newPoints;
}
/** Calculates the centroid (center of mass) of a list of points. */
function getCentroid(points) {
	let x = 0, y = 0;
	for (let i = 0; i < points.length; i++) {
		x += points[i].x;
		y += points[i].y;
	}
	return {
		x: x / points.length,
		y: y / points.length
	};
}
/** Calculates the bounding box of a list of points. */
function boundingBox(points) {
	let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
	for (let i = 0; i < points.length; i++) {
		minX = Math.min(minX, points[i].x);
		maxX = Math.max(maxX, points[i].x);
		minY = Math.min(minY, points[i].y);
		maxY = Math.max(maxY, points[i].y);
	}
	return {
		x: minX,
		y: minY,
		width: maxX - minX,
		height: maxY - minY
	};
}
/** Rotates a list of points by a given angle in radians around their centroid. */
function rotateBy(points, radians, centroid = getCentroid(points)) {
	const cos = Math.cos(radians);
	const sin = Math.sin(radians);
	const newPoints = [];
	for (let i = 0; i < points.length; i++) {
		const qx = (points[i].x - centroid.x) * cos - (points[i].y - centroid.y) * sin + centroid.x;
		const qy = (points[i].x - centroid.x) * sin + (points[i].y - centroid.y) * cos + centroid.y;
		newPoints.push({
			x: qx,
			y: qy
		});
	}
	return newPoints;
}
/** Rotates a list of points so that the angle between the first point and the centroid is zero. */
function rotateToZero(points) {
	const centroid = getCentroid(points);
	return rotateBy(points, -Math.atan2(points[0].y - centroid.y, points[0].x - centroid.x), centroid);
}
/** Scales a list of points to a standard size (bounding box width/height becomes size). */
function scaleTo(points, size) {
	const B = boundingBox(points);
	const newPoints = [];
	const EPSILON = 1e-5;
	const width = Math.max(B.width, EPSILON);
	const height = Math.max(B.height, EPSILON);
	for (let i = 0; i < points.length; i++) {
		const qx = points[i].x * (size / width);
		const qy = points[i].y * (size / height);
		newPoints.push({
			x: qx,
			y: qy
		});
	}
	return newPoints;
}
/** Translates a list of points so that their centroid matches the given point. */
function translateTo(points, pt) {
	const centroid = getCentroid(points);
	const newPoints = [];
	for (let i = 0; i < points.length; i++) {
		const qx = points[i].x + pt.x - centroid.x;
		const qy = points[i].y + pt.y - centroid.y;
		newPoints.push({
			x: qx,
			y: qy
		});
	}
	return newPoints;
}
/** Calculates the average distance between corresponding points in two paths. */
function pathDistance(pts1, pts2) {
	let d = 0;
	for (let i = 0; i < pts1.length; i++) d += distance(pts1[i], pts2[i]);
	return d / pts1.length;
}
/** Calculates the path distance between a candidate path and a template at a specific angle. */
function distanceAtAngle(points, template, radians, centroid = getCentroid(points)) {
	return pathDistance(rotateBy(points, radians, centroid), template.points);
}
/** Finds the minimum path distance between a candidate path and a template by searching for the best angle using Golden Section Search. */
function distanceAtBestAngle(points, template, a, b, threshold) {
	const phi = .5 * (Math.sqrt(5) - 1);
	const centroid = getCentroid(points);
	let x1 = phi * a + (1 - phi) * b;
	let x2 = (1 - phi) * a + phi * b;
	let f1 = distanceAtAngle(points, template, x1, centroid);
	let f2 = distanceAtAngle(points, template, x2, centroid);
	while (Math.abs(b - a) > threshold) if (f1 < f2) {
		b = x2;
		x2 = x1;
		f2 = f1;
		x1 = phi * a + (1 - phi) * b;
		f1 = distanceAtAngle(points, template, x1, centroid);
	} else {
		a = x1;
		x1 = x2;
		f1 = f2;
		x2 = (1 - phi) * a + phi * b;
		f2 = distanceAtAngle(points, template, x2, centroid);
	}
	return Math.min(f1, f2);
}
/**
* Implementation of the $1 Unistroke recognizer algorithm.
* It recognizes 2D strokes by comparing them against a set of predefined templates
* (e.g., Triangle, Rectangle, Circle) after preprocessing them (resampling, rotating, scaling).
* Supports bi-directional strokes by checking both forward and backward directions.
* Based on https://depts.washington.edu/acelab/proj/dollar/index.html.
*/
var OneDollarUnistrokeRecognizer = class extends StrokeRecognizerBackend {
	constructor(context) {
		super(context);
		this.templates = [];
		const enabledTemplates = context.supportedShapes || DEFAULT_SUPPORTED_SHAPES;
		this.populateTemplates(enabledTemplates);
	}
	/**
	* Recognizes a stroke from a list of 2D points by comparing it against stored templates.
	* Supports both forward and backward matching to handle bi-directional strokes.
	* Returns Unknown with zero confidence for input that cannot form a valid normalized stroke.
	* @param points - The list of points captured during the stroke.
	* @returns The recognition result containing the shape name and confidence score.
	*/
	recognize(points) {
		if (points.length < 2 || points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return {
			recognizedShape: "Unknown",
			confidence: 0
		};
		const length = pathLength(points);
		if (length === 0 || !Number.isFinite(length)) return {
			recognizedShape: "Unknown",
			confidence: 0
		};
		const resampledForward = resample(points, 64);
		if (!resampledForward) return {
			recognizedShape: "Unknown",
			confidence: 0
		};
		const resampledBackward = resampledForward.slice().reverse();
		const pointsForwardUnrotated = this.scaleAndTranslate(resampledForward);
		const pointsBackwardUnrotated = pointsForwardUnrotated.slice().reverse();
		const pointsForwardRotated = this.scaleAndTranslate(rotateToZero(resampledForward));
		const pointsBackwardRotated = this.scaleAndTranslate(rotateToZero(resampledBackward));
		let bestDistance = Infinity;
		let bestTemplateIndex = -1;
		for (let i = 0; i < this.templates.length; i++) {
			const useRotation = this.templates[i].useRotation;
			const ptsForward = useRotation ? pointsForwardRotated : pointsForwardUnrotated;
			const ptsBackward = useRotation ? pointsBackwardRotated : pointsBackwardUnrotated;
			const forwardDistance = distanceAtBestAngle(ptsForward, this.templates[i], -45 * Math.PI / 180, 45 * Math.PI / 180, 2 * Math.PI / 180);
			const backwardDistance = distanceAtBestAngle(ptsBackward, this.templates[i], -45 * Math.PI / 180, 45 * Math.PI / 180, 2 * Math.PI / 180);
			if (forwardDistance < bestDistance) {
				bestDistance = forwardDistance;
				bestTemplateIndex = i;
			}
			if (backwardDistance < bestDistance) {
				bestDistance = backwardDistance;
				bestTemplateIndex = i;
			}
		}
		return bestTemplateIndex !== -1 ? {
			recognizedShape: this.templates[bestTemplateIndex].name,
			confidence: this.calculateConfidence(bestDistance)
		} : {
			recognizedShape: "Unknown",
			confidence: 0
		};
	}
	/**
	* Populates the templates based on the enabled shapes.
	* @param enabledTemplates - List of shape names to enable.
	*/
	populateTemplates(enabledTemplates) {
		if (enabledTemplates.includes("Triangle")) this.addClosedTemplate("Triangle", [
			{
				x: 0,
				y: 0
			},
			{
				x: 50,
				y: 100
			},
			{
				x: 100,
				y: 0
			}
		]);
		if (enabledTemplates.includes("Rectangle")) this.addClosedTemplate("Rectangle", [
			{
				x: 0,
				y: 0
			},
			{
				x: 0,
				y: 100
			},
			{
				x: 100,
				y: 100
			},
			{
				x: 100,
				y: 0
			}
		]);
		if (enabledTemplates.includes("V")) this.addTemplate("V", [
			{
				x: 0,
				y: 100
			},
			{
				x: 50,
				y: 0
			},
			{
				x: 100,
				y: 100
			}
		], false);
		if (enabledTemplates.includes("Caret")) this.addTemplate("Caret", [
			{
				x: 0,
				y: 0
			},
			{
				x: 50,
				y: 100
			},
			{
				x: 100,
				y: 0
			}
		], false);
		if (enabledTemplates.includes("Circle")) for (let offset = 0; offset < 4; offset++) {
			const circlePoints = [];
			const startAngle = offset / 4 * Math.PI * 2;
			for (let i = 0; i <= 20; i++) {
				const angle = startAngle + i / 20 * Math.PI * 2;
				circlePoints.push({
					x: Math.cos(angle) * 100,
					y: Math.sin(angle) * 100
				});
			}
			this.addTemplate("Circle", circlePoints);
		}
	}
	/**
	* Adds a template for a closed shape by automatically generating cyclic permutations
	* of the points to support different starting points.
	* @param name - The name of the shape.
	* @param points -  The points defining the shape.
	* @param useRotation - Whether to use rotation invariance.
	* @throws RangeError if the template cannot be resampled.
	*/
	addClosedTemplate(name, points, useRotation = true) {
		const n = points.length;
		for (let i = 0; i < n; i++) {
			const permutedPoints = [];
			for (let j = 0; j <= n; j++) permutedPoints.push(points[(i + j) % n]);
			this.addTemplate(name, permutedPoints, useRotation);
		}
	}
	/**
	* Adds a template to the recognizer.
	* @param name - The name of the shape.
	* @param points - The points defining the shape.
	* @param useRotation - Whether to use rotation invariance.
	* @throws RangeError if the template cannot be resampled.
	*/
	addTemplate(name, points, useRotation = true) {
		this.templates.push({
			name,
			points: this.preprocess(points, useRotation),
			useRotation
		});
	}
	/**
	* Preprocesses a list of points by resampling, optionally rotating to zero,
	* scaling to a standard size, and translating to the origin.
	* @param points - The list of points to preprocess.
	* @param useRotation - Whether to rotate the points to zero.
	* @returns The preprocessed list of points.
	* @throws RangeError if the stroke cannot be resampled.
	*/
	preprocess(points, useRotation = true) {
		const resampled = resample(points, 64);
		if (!resampled) throw new RangeError("Cannot normalize stroke: resampling failed.");
		points = resampled;
		if (useRotation) points = rotateToZero(points);
		return this.scaleAndTranslate(points);
	}
	/**
	* Scales points to a standard size and translates them to the origin.
	* @param points - The list of points to scale and translate.
	* @returns The scaled and translated list of points.
	*/
	scaleAndTranslate(points) {
		return translateTo(scaleTo(points, 250), {
			x: 0,
			y: 0
		});
	}
	/**
	* Calculates the confidence score based on the distance to the best matching template.
	* @param distance - The distance to the best matching template.
	* @returns The confidence score between 0 and 1.
	*/
	calculateConfidence(distance) {
		return 1 - distance / (.5 * Math.sqrt(125e3));
	}
};
//#endregion
//#region src/input/strokes/StrokeRecognitionOptions.ts
var StrokeRecognitionOptions = class {
	constructor(options) {
		this.enabled = true;
		this.providerConfig = {
			/**
			* Backing provider that recognizes strokes.
			*  - 'onedollar': $1 Unistroke recognizer.
			*/
			provider: "onedollar",
			/**
			* Options specific to the 'onedollar' provider.
			*/
			onedollar: { supportedShapes: DEFAULT_SUPPORTED_SHAPES }
		};
		this.startDelay = .2;
		this.endDelay = .2;
		this.joint = "index-finger-tip";
		this.maxPoints = 1e3;
		deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/lighting/LightingOptions.ts
/**
* Default options for controlling Lighting module features.
*/
var LightingOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.useAmbientSH = false;
		this.useDirectionalLight = false;
		this.castDirectionalLightShadow = false;
		this.useDynamicSoftShadow = false;
		deepMerge(this, options);
	}
};
//#endregion
//#region src/physics/PhysicsOptions.ts
var PhysicsOptions = class {
	constructor() {
		this.fps = 45;
		this.gravity = {
			x: 0,
			y: -9.81,
			z: 0
		};
		this.worldStep = true;
		this.useEventQueue = false;
	}
};
//#endregion
//#region src/sound/SoundOptions.ts
var SpeechSynthesizerOptions = class {
	constructor() {
		this.enabled = false;
		this.allowInterruptions = false;
	}
};
var SpeechRecognizerOptions = class {
	constructor() {
		this.enabled = true;
		this.lang = "en-US";
		this.continuous = false;
		this.commands = [];
		this.interimResults = false;
		this.commandConfidenceThreshold = .7;
		this.playSimulatorActivationSounds = true;
	}
};
var SoundOptions = class {
	constructor() {
		this.speechSynthesizer = new SpeechSynthesizerOptions();
		this.speechRecognizer = new SpeechRecognizerOptions();
	}
};
//#endregion
//#region src/splats/SplatsOptions.ts
/**
* Configuration options for 3D Gaussian Splatting (`@sparkjsdev/radix`) on
* `THREE.WebGPURenderer` (covering both native WebGPU and its WebGL2 fallback).
*/
var SplatsOptions = class {
	constructor(options) {
		this.enabled = false;
		this.method = "ewa";
		this.sortBits = 16;
		this.maxStdDev = Math.sqrt(4);
		this.minAlpha = 5 / 255;
		this.renderOrder = -1;
		deepMerge(this, options);
	}
	/**
	* Enables Radix splat configuration and merges optional overrides.
	*/
	enable(options) {
		this.enabled = true;
		if (options) deepMerge(this, options);
		return this;
	}
};
//#endregion
//#region src/world/mesh/MeshDetectionOptions.ts
var MeshDetectionOptions = class {
	constructor(options) {
		this.showDebugVisualizations = false;
		this.enabled = false;
		if (options) deepMerge(this, options);
	}
	/**
	* Enables the mesh detector.
	*/
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/objects/ObjectsOptions.ts
/**
* Configuration options for the ObjectDetector.
*/
var ObjectsOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.showDebugVisualizations = false;
		this.simulatorOverride = false;
		this.pollingIntervalMs = 0;
		this.objectImageMargin = .05;
		this.backendConfig = {
			/** The active backend to use for detection. */
			activeBackend: "gemini",
			gemini: {
				systemInstruction: `Please provide me with the bounding box coordinates for the primary objects in the given image, prioritizing objects that are nearby. For each bounding box, include ymin, xmin, ymax, and xmax. These coordinates should be absolute values ranging from 0 to 1000, corresponding to the image as if it were resized to 1000x1000 pixels. The origin (xmin:0; ymin:0) is the top-left corner of the image, and (xmax:1000; ymax:1000) is the bottom-right corner. List a maximum of 5 objects. Ignore hands and other human body parts, as well as any UI elements attached to them (e.g., a blue circle attached to a finger).`,
				/**
				* Extra Gemini generation config merged into the per-call config (over
				* the SDK defaults). Use to pin sampling parameters such as
				* `temperature: 0` for deterministic detections.
				*/
				generationConfig: {},
				responseSchema: {
					type: "ARRAY",
					items: {
						type: "OBJECT",
						required: [
							"objectName",
							"ymin",
							"xmin",
							"ymax",
							"xmax"
						],
						properties: {
							objectName: { type: "STRING" },
							ymin: { type: "NUMBER" },
							xmin: { type: "NUMBER" },
							ymax: { type: "NUMBER" },
							xmax: { type: "NUMBER" }
						}
					}
				}
			},
			/** Configuration for MediaPipe backend. */
			mediapipe: {
				wasmFilesUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/wasm",
				modelAssetPath: "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/int8/latest/efficientdet_lite2.tflite",
				scoreThreshold: .5
			}
		};
		if (options) deepMerge(this, options);
	}
	/**
	* Enables the object detector.
	*/
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/planes/PlanesOptions.ts
var PlanesOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.showDebugVisualizations = false;
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/sounds/SoundsOptions.ts
var SoundsOptions = class {
	constructor(options) {
		this.enabled = false;
		this.showDebugInfo = false;
		this.backendConfig = {
			activeBackend: "mediapipe",
			mediapipe: {
				wasmFilesUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@0.10.35/wasm",
				modelAssetPath: "https://tfhub.dev/google/lite-model/yamnet/classification/tflite/1?lite-format=tflite",
				chunkSamples: 16e3
			}
		};
		if (options) deepMerge(this, options);
	}
	/**
	* Enables sound detection.
	*/
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/humans/HumansOptions.ts
/**
* Configuration options for the Human Pose Detection system.
*/
var HumansOptions = class {
	constructor(options) {
		this.enabled = false;
		this.pollingIntervalMs = 0;
		this.useDepthProjection = true;
		this.backendConfig = {
			activeBackend: "mediapipe",
			mediapipe: {
				wasmFilesUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/wasm",
				modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
				/**
				* Run inference in a web worker so a detection pass does not stall the
				* render loop. The worker is limited to the CPU delegate because
				* MediaPipe only creates a GPU surface for a real DOM canvas, so set
				* this to false to trade a blocked main thread for GPU inference.
				* Falls back to the main thread automatically when workers are
				* unavailable.
				*/
				useWorker: true,
				/**
				* The maximum number of simultaneous human poses/bodies to track.
				*/
				numPoses: 1,
				/**
				* The minimum confidence score [0.0, 1.0] required for a pose to be detected.
				*/
				minPoseDetectionConfidence: .5,
				/**
				* The minimum confidence score [0.0, 1.0] required to confirm a pose is still present.
				*/
				minPosePresenceConfidence: .5,
				/**
				* The minimum confidence score [0.0, 1.0] required for tracking landmarks between frames.
				*/
				minTrackingConfidence: .5
			}
		};
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/faces/FacesOptions.ts
/**
* Configuration options for the Face Landmark Detection system.
*/
var FacesOptions = class {
	constructor(options) {
		this.enabled = false;
		this.pollingIntervalMs = 0;
		this.backendConfig = {
			activeBackend: "mediapipe",
			mediapipe: {
				wasmFilesUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/wasm",
				modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
				/**
				* The maximum number of simultaneous faces to track.
				*/
				numFaces: 1,
				/**
				* The minimum confidence score [0.0, 1.0] required for a face to be
				* detected.
				*/
				minFaceDetectionConfidence: .5,
				/**
				* The minimum confidence score [0.0, 1.0] required to confirm a face is
				* still present.
				*/
				minFacePresenceConfidence: .5,
				/**
				* The minimum confidence score [0.0, 1.0] required for tracking
				* landmarks between frames.
				*/
				minTrackingConfidence: .5,
				/**
				* Whether to compute and emit per-face blendshape weights (52
				* ARKit-compatible categories). Required for facial expression
				* mirroring, lipsync feeds, and avatar animation.
				*/
				outputFaceBlendshapes: true,
				/**
				* Whether to compute and emit the 4x4 facial transformation matrix
				* for each face. Provides a stable rigid head pose for parenting
				* objects to the head (glasses, masks, hats).
				*/
				outputFacialTransformationMatrixes: true
			}
		};
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/segmentation/SegmentationOptions.ts
/**
* Configuration options for the semantic segmentation system. Mirrors the
* other `world/*` perception options (humans, faces, objects).
*/
var SegmentationOptions = class {
	constructor(options) {
		this.enabled = false;
		this.pollingIntervalMs = 66;
		this.backendConfig = {
			activeBackend: "mediapipe",
			mediapipe: {
				wasmFilesUrl: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/wasm",
				modelAssetPath: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
				/**
				* Output the per-pixel category mask. Required to produce a
				* {@link SegmentationMask}.
				*/
				outputCategoryMask: true
			}
		};
		if (options) deepMerge(this, options);
	}
	enable() {
		this.enabled = true;
		return this;
	}
};
//#endregion
//#region src/world/anchors/AnchorsOptions.ts
/**
* Builds the default storage key for a page.
*
* Scoped to the path because anchors are stored per origin: two apps served
* from one host would otherwise restore each other's anchors, which reads as
* mysterious content appearing on first run rather than as a shared store.
*
* @param pathname - Page path; omit when there is no document.
* @returns The storage key to default to.
*/
function defaultAnchorStorageKey(pathname) {
	if (!pathname) return "xrblocks.anchors";
	const withoutFile = pathname.replace(/\/[^/]*\.[^/]*$/, "/");
	return `xrblocks.anchors:${withoutFile.endsWith("/") ? withoutFile : `${withoutFile}/`}`;
}
/**
* Configuration for the spatial anchor subsystem.
*
* Anchors pin content to a real place so the platform keeps it there as its
* understanding of the room improves. With {@link AnchorsOptions.persistent}
* enabled, anchor handles are saved so the same content can be restored in a
* later session.
*/
var AnchorsOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.persistent = false;
		this.simulatorFallback = false;
		this.storageKey = defaultAnchorStorageKey(typeof location === "undefined" ? void 0 : location.pathname);
		this.maxStoredAnchors = 128;
		if (options) deepMerge(this, options);
	}
	/**
	* Enables anchors.
	* @returns This options object, for chaining.
	*/
	enable() {
		this.enabled = true;
		return this;
	}
	/**
	* Enables anchors and saves handles for restoration in later sessions.
	* @returns This options object, for chaining.
	*/
	enablePersistence() {
		this.enabled = true;
		this.persistent = true;
		return this;
	}
};
//#endregion
//#region src/world/WorldOptions.ts
var WorldOptions = class {
	constructor(options) {
		this.debugging = false;
		this.enabled = false;
		this.initiateRoomCapture = false;
		this.planes = new PlanesOptions();
		this.objects = new ObjectsOptions();
		this.meshes = new MeshDetectionOptions();
		this.sounds = new SoundsOptions();
		this.humans = new HumansOptions();
		this.faces = new FacesOptions();
		this.segmentation = new SegmentationOptions();
		this.anchors = new AnchorsOptions();
		if (options) deepMerge(this, options);
	}
	/**
	* Enables plane detection.
	*/
	enablePlaneDetection() {
		this.enabled = true;
		this.planes.enable();
		return this;
	}
	/**
	* Enables object detection.
	*/
	enableObjectDetection() {
		this.enabled = true;
		this.objects.enable();
		return this;
	}
	/**
	* Enables mesh detection.
	*/
	enableMeshDetection() {
		this.enabled = true;
		this.meshes.enable();
		return this;
	}
	/**
	* Enables spatial anchors.
	*/
	enableAnchors() {
		this.enabled = true;
		this.anchors.enable();
		return this;
	}
	/**
	* Enables spatial anchors and saves their handles so anchored content can be
	* restored in a later session.
	*/
	enableAnchorPersistence() {
		this.enabled = true;
		this.anchors.enablePersistence();
		return this;
	}
	/**
	* Enables sound detection.
	*/
	enableSoundDetection() {
		this.enabled = true;
		this.sounds.enable();
		return this;
	}
	/**
	* Enables human detection.
	*/
	enableHumanDetection() {
		this.enabled = true;
		this.humans.enable();
		return this;
	}
	/**
	* Enables face landmark detection.
	*/
	enableFaceDetection() {
		this.enabled = true;
		this.faces.enable();
		return this;
	}
	/**
	* Enables semantic segmentation (person / background category masks).
	*/
	enableSegmentation() {
		this.enabled = true;
		this.segmentation.enable();
		return this;
	}
};
//#endregion
//#region src/core/Options.ts
function hasDefaultSimulatorEnvironments(environments) {
	return environments.length === DEFAULT_ENVIRONMENTS.length && environments.every((environment, index) => environment.name === DEFAULT_ENVIRONMENTS[index].name && environment.manifestPath === DEFAULT_ENVIRONMENTS[index].manifestPath);
}
const OPTIONAL_REFERENCE_SPACES = [
	"local-floor",
	"bounded-floor",
	"unbounded"
];
/**
* Default options for XR controllers, which encompass hands by default in
* Android XR, mouse input on desktop, tracked controllers, and gamepads.
*/
var InputOptions = class {
	constructor() {
		this.enabled = true;
		this.enabledMouse = true;
		this.debug = false;
		this.visualization = false;
		this.visualizeRays = false;
	}
};
/**
* Default options for the reticle (pointing cursor).
*/
var ReticleOptions = class {
	constructor() {
		this.enabled = true;
		this.projectOnDepthMesh = false;
		this.defaultRenderDistance = 0;
		this.scaleWithDistance = true;
		this.hoverRing = false;
	}
};
var InteractionOptions = class {
	constructor() {
		this.raycastMode = "continuous";
		this.longSelectDuration = .75;
	}
};
/**
* Options for the XR transition effect.
*/
var XRTransitionOptions = class {
	constructor() {
		this.enabled = false;
		this.transitionTime = .5;
		this.defaultBackgroundColor = 16777215;
	}
};
const FORM_FACTORS = [
	"auto",
	"xr",
	"hud",
	"vr",
	"desktop",
	"mobile"
];
const RENDERER_BACKENDS = [
	"webgl",
	"webgpu",
	"serializer"
];
/**
* A central configuration class for the entire XR Blocks system. It aggregates
* all settings and provides chainable methods for enabling common features.
*/
var Options = class {
	/**
	* Whether to use antialiasing.
	*/
	get antialias() {
		return this._antialias;
	}
	set antialias(value) {
		this._antialias = value;
		this.hasExplicitAntialias = true;
	}
	/**
	* The rendering backend to use.
	*/
	get rendererBackend() {
		return this._rendererBackend;
	}
	set rendererBackend(value) {
		this._rendererBackend = value;
		this.hasExplicitRendererBackend = true;
	}
	get formFactor() {
		return this._formFactor;
	}
	/**
	* Form factor is a preset that configures the experience for a specific
	* device type. Currently it only controls whether the simulator is enabled
	* and should always be autostarted.
	*/
	set formFactor(formFactor) {
		this._formFactor = formFactor;
		this.enableSimulator = formFactor === "desktop" || formFactor === "auto" || formFactor === "mobile";
		this.xrButton.alwaysAutostartSimulator = formFactor === "desktop";
		if (formFactor === "vr") this.enableVR();
	}
	/**
	* Constructs the Options object by merging default values with provided
	* custom options.
	* @param options - A custom options object to override the defaults.
	*/
	constructor(options) {
		this._antialias = true;
		this.hasExplicitAntialias = false;
		this.logarithmicDepthBuffer = false;
		this.debugging = false;
		this.stencil = false;
		this._rendererBackend = "webgl";
		this.hasExplicitRendererBackend = false;
		this.simulateAdditiveDisplay = false;
		this.simulatedDimming = 0;
		this.webxrRequiredFeatures = [];
		this.webxrOptionalFeatures = [...OPTIONAL_REFERENCE_SPACES];
		this.referenceSpaceType = "local-floor";
		this.controllers = new InputOptions();
		this.depth = new DepthOptions();
		this.lighting = new LightingOptions();
		this.deviceCamera = new DeviceCameraOptions();
		this.hands = new HandsOptions();
		this.gestures = new GestureRecognitionOptions();
		this.headGestures = new HeadGestureRecognitionOptions();
		this.strokes = new StrokeRecognitionOptions();
		this.reticles = new ReticleOptions();
		this.interaction = new InteractionOptions();
		this.sound = new SoundOptions();
		this.ai = new AIOptions();
		this.simulator = new SimulatorOptions();
		this.world = new WorldOptions();
		this.context = new ContextOptions();
		this.physics = new PhysicsOptions();
		this.layers = new LayersOptions();
		this.splats = new SplatsOptions();
		this.transition = new XRTransitionOptions();
		this.camera = {
			fov: 75,
			near: .01,
			far: 500
		};
		this.usePostprocessing = false;
		this.enableSimulator = true;
		this.catchScriptExceptions = true;
		this.xrButton = {
			appTitle: "",
			appDescription: "",
			enabled: true,
			startText: "Enter XR",
			endText: "Exit XR",
			invalidText: "XR Not Supported",
			startSimulatorText: "Enter Simulator",
			showEnterSimulatorButton: false,
			alwaysAutostartSimulator: false
		};
		this.permissions = {
			geolocation: false,
			camera: false,
			microphone: false
		};
		this.xrSessionMode = "immersive-ar";
		this.fallbackToVR = true;
		this._formFactor = "auto";
		deepMerge(this, options);
		if (options?.simulator instanceof SimulatorOptions) copySimulatorOptionsOverrides(this.simulator, options.simulator);
		this.parseUrlParams();
	}
	parseUrlParams() {
		const formFactorUrlParam = getUrlParameter("formFactor");
		if (formFactorUrlParam && FORM_FACTORS.includes(formFactorUrlParam)) this.formFactor = formFactorUrlParam;
		const rendererBackendUrlParam = getUrlParameter("rendererBackend");
		if (rendererBackendUrlParam && RENDERER_BACKENDS.includes(rendererBackendUrlParam)) this.rendererBackend = rendererBackendUrlParam;
		if (getUrlParameter("antialias") !== null) this.antialias = getUrlParamBool("antialias", this.antialias);
		const scaleFactorUrlParam = getUrlParameter("framebufferScaleFactor");
		if (scaleFactorUrlParam === "native") this.framebufferScaleFactor = "native";
		else if (scaleFactorUrlParam !== null && scaleFactorUrlParam !== "") {
			const parsedScale = Number(scaleFactorUrlParam);
			if (Number.isFinite(parsedScale) && parsedScale > 0) this.framebufferScaleFactor = parsedScale;
		}
		if (getUrlParameter("forceWebGL") !== null) this.webgpuOptions = {
			...this.webgpuOptions,
			forceWebGL: getUrlParamBool("forceWebGL", false)
		};
		const planeTrackingUrlParam = getUrlParameter("simulatorPlaneTracking");
		if (planeTrackingUrlParam && SIMULATOR_PLANE_TRACKING_MODES.includes(planeTrackingUrlParam)) this.simulator.planeTracking.mode = planeTrackingUrlParam;
		if (getUrlParamBool("xrAutomation")) this.enableAutomationMode();
	}
	/**
	* Configures Core to use THREE.WebGPURenderer instead of THREE.WebGLRenderer.
	* @param options - Optional WebGPU renderer settings such as `forceWebGL`.
	*/
	enableWebGPU(options) {
		this.rendererBackend = "webgpu";
		if (options !== void 0) this.webgpuOptions = {
			...this.webgpuOptions,
			...options
		};
		return this;
	}
	/**
	* Enables 3D Gaussian Splatting (`@sparkjsdev/radix`) and switches the
	* renderer backend to `WebGPURenderer` unless another backend was explicitly
	* selected (for example `'serializer'` or `?rendererBackend=webgl`).
	*
	* On XR devices where WebXR+WebGPU is not yet enabled (such as default
	* Chrome on Android XR), `Core.init()` automatically initializes
	* `WebGPURenderer` on its WebGL2 backend and Radix uses its built-in WebGL2 +
	* Web Worker sort fallback.
	*
	* @param options - Optional Radix splat rendering settings.
	* @returns The instance for chaining.
	*/
	enableSplats(options) {
		this.splats.enable(options);
		if (!this.hasExplicitRendererBackend && this._rendererBackend === "webgl") this._rendererBackend = "webgpu";
		if (!this.hasExplicitAntialias) this._antialias = false;
		this.framebufferScaleFactor ??= .8;
		return this;
	}
	/**
	* Configures Core to use a SplitEngineSerializer renderer backend instead of
	* THREE.WebGLRenderer.
	* @param serializer - Optional SplitEngineSerializer instance or factory function.
	*/
	enableSerializer(serializer) {
		this.rendererBackend = "serializer";
		if (serializer !== void 0) this.serializer = serializer;
		return this;
	}
	/**
	* Alias for `enableSerializer` that configures Core to use a
	* SplitEngineSerializer renderer backend.
	* @param serializer - Optional SplitEngineSerializer instance or factory function.
	*/
	useSerializer(serializer) {
		return this.enableSerializer(serializer);
	}
	/**
	* Sets the session mode to VR and replaces the default simulator environments
	* with an empty virtual environment (resetting `activeEnvironmentIndex` to
	* `0`), unless custom simulator environments were already configured.
	*/
	enableVR() {
		this.xrSessionMode = "immersive-vr";
		if (hasDefaultSimulatorEnvironments(this.simulator.environments)) {
			this.simulator.environments = [{ ...EMPTY_SIMULATOR_ENVIRONMENT }];
			this.simulator.activeEnvironmentIndex = 0;
		}
		return this;
	}
	/**
	* Enables a standard simulator-driven setup for automation and external test
	* harnesses.
	* @returns The instance for chaining.
	*/
	enableAutomationMode(config = {}) {
		const { hideSimulatorUi = true, defaultHand = 1, defaultMode = "Navigation", enableHands = true, enableCamera = true } = config;
		this.formFactor = "desktop";
		this.xrButton.enabled = false;
		this.xrButton.alwaysAutostartSimulator = true;
		if (enableHands) this.enableHands();
		if (enableCamera) this.enableCamera();
		this.enableContext();
		this.simulator.defaultMode = defaultMode;
		this.simulator.defaultHand = defaultHand;
		if (hideSimulatorUi) {
			this.simulator.simulatorSettingsPanel.enabled = false;
			this.simulator.instructions.enabled = false;
			this.simulator.instructions.overlayEnabled = false;
			this.simulator.handPosePanel.enabled = false;
		}
		return this;
	}
	/**
	* Enables reticles for visualizing targets of hand rays in WebXR.
	* @returns The instance for chaining.
	*/
	enableReticles() {
		this.reticles.enabled = true;
		return this;
	}
	/**
	* Enables depth sensing in WebXR with default options.
	* @returns The instance for chaining.
	*/
	enableDepth() {
		this.depth = new DepthOptions(xrDepthMeshOptions);
		return this;
	}
	/**
	* Enables WebXR composition layers.
	*
	* Content presented as a layer is composited once at its own resolution
	* rather than being drawn into the eye buffer and resampled again, so video
	* and text come out sharper, and the compositor keeps reprojecting it to the
	* latest head pose even when the app's own frame rate dips.
	*
	* Requested optionally, and each layer falls back to ordinary in-scene
	* rendering where the platform cannot present one.
	*
	* @returns The instance for chaining.
	*/
	enableLayers() {
		this.layers.enabled = true;
		return this;
	}
	/**
	* Enables plane detection.
	* @returns The instance for chaining.
	*/
	enablePlaneDetection() {
		this.world.enablePlaneDetection();
		return this;
	}
	/**
	* Enables object detection.
	* @returns The instance for chaining.
	*/
	enableObjectDetection() {
		this.permissions.camera = true;
		this.enableCamera();
		this.world.enableObjectDetection();
		return this;
	}
	/**
	* Enables human pose detection.
	* @returns The instance for chaining.
	*/
	enableHumanDetection() {
		this.permissions.camera = true;
		this.enableCamera();
		this.enableDepth();
		this.world.enableHumanDetection();
		return this;
	}
	/**
	* Enables face landmark detection. Provides 478 per-face landmarks in
	* world space, optional 52 ARKit-style blendshape weights, and an
	* optional rigid 4x4 facial transformation matrix per detected face.
	* @returns The instance for chaining.
	*/
	enableFaceDetection() {
		this.permissions.camera = true;
		this.enableCamera();
		this.enableDepth();
		this.world.enableFaceDetection();
		return this;
	}
	/**
	* Enables semantic segmentation. Produces per-pixel person / background
	* category masks from the device camera (MediaPipe, on-device). Unlike face
	* and human detection it does not require depth.
	* @returns The instance for chaining.
	*/
	enableSegmentation() {
		this.permissions.camera = true;
		this.enableCamera();
		this.world.enableSegmentation();
		return this;
	}
	/**
	* Enables device camera (passthrough) with a specific facing mode.
	* @param facingMode - The desired camera facing mode, either 'environment' or
	*     'user'.
	* @returns The instance for chaining.
	*/
	enableCamera(facingMode = "environment") {
		this.permissions.camera = true;
		const preset = facingMode === "environment" ? xrDeviceCameraEnvironmentOptions : xrDeviceCameraUserOptions;
		this.deviceCamera = new DeviceCameraOptions({
			...this.deviceCamera,
			enabled: preset.enabled,
			videoConstraints: preset.videoConstraints
		});
		return this;
	}
	/**
	* Enables hand tracking.
	* @returns The instance for chaining.
	*/
	enableHands() {
		this.hands.enabled = true;
		return this;
	}
	/**
	* Enables hand tracking and stylized hand mesh visualization.
	* @param meshOptions - Optional overrides for hand mesh appearance.
	* @returns The instance for chaining.
	*/
	enableHandsVisualization(meshOptions) {
		this.hands.enableHandsVisualization(meshOptions);
		return this;
	}
	/**
	* Enables the gesture recognition block and ensures hands are available.
	* @returns The instance for chaining.
	*/
	enableGestures() {
		this.enableHands();
		this.gestures.enable();
		return this;
	}
	/**
	* Enables completed nod and shake recognition from the user's head pose.
	* @returns The instance for chaining.
	*/
	enableHeadGestures() {
		this.headGestures.enable();
		return this;
	}
	/**
	* Enables the stroke recognition block and ensures gestures are available.
	* @returns The instance for chaining.
	*/
	enableStrokes() {
		this.enableGestures();
		this.strokes.enable();
		return this;
	}
	/**
	* Enables the visualization of rays for hand tracking.
	* @returns The instance for chaining.
	*/
	enableHandRays() {
		this.controllers.visualizeRays = true;
		return this;
	}
	/**
	* Enables a standard set of AI features, including Gemini Live.
	* @returns The instance for chaining.
	*/
	enableAI() {
		this.ai.enabled = true;
		this.ai.gemini.enabled = true;
		return this;
	}
	/**
	* Enables agent-facing context detectors such as semantic trees,
	* view visibility, and Set-of-Mark observations.
	* @returns The instance for chaining.
	*/
	enableContext() {
		this.context.enable();
		return this;
	}
	/**
	* Enables agent-facing scene context.
	* @returns The instance for chaining.
	*/
	enableSceneContext() {
		this.context.enableScene();
		return this;
	}
	/**
	* Enables agent-facing visible objects context.
	* @returns The instance for chaining.
	*/
	enableVisibleObjectsContext() {
		this.context.enableVisibleObjects();
		return this;
	}
	/**
	* Enables agent-facing Set-of-Mark context.
	* @returns The instance for chaining.
	*/
	enableSetOfMarkContext() {
		this.context.enableSetOfMark();
		return this;
	}
	/**
	* Enables the XR transition component for toggling VR.
	* @returns The instance for chaining.
	*/
	enableXRTransitions() {
		this.transition.enabled = true;
		return this;
	}
	/**
	* Enables input from hands and controllers.
	* Note that this is enabled by default and can also be changed at runtime with
	* xb.core.input.enableControllers() and xb.core.input.disableControllers().
	* @returns The instance for chaining.
	*/
	enableControllers() {
		this.controllers.enabled = true;
		return this;
	}
	/**
	* Sets the title of the app to be displayed above the XR button.
	* @param title - The title of the app.
	* @returns The instance for chaining.
	*/
	setAppTitle(title) {
		this.xrButton.appTitle = title;
		return this;
	}
	/**
	* Sets the description of the app to be displayed above the XR button.
	* @param description - The description of the app.
	* @returns The instance for chaining.
	*/
	setAppDescription(description) {
		this.xrButton.appDescription = description;
		return this;
	}
	/**
	* Sets the WebXR framebuffer scale factor (a numeric multiplier or `'native'`
	* to use `XRWebGLLayer.getNativeFramebufferScaleFactor(session)`).
	* @param scaleFactor - Numeric scale factor or `'native'`.
	* @returns The instance for chaining.
	*/
	setFramebufferScaleFactor(scaleFactor) {
		this.framebufferScaleFactor = scaleFactor;
		return this;
	}
};
//#endregion
//#region src/interaction/DirectTouch.ts
/**
* Converts registered-bounds contacts into source-neutral contact phases.
* Interaction owns callback dispatch, capture, completion, and cancellation.
*/
var DirectTouch = class DirectTouch {
	static {
		this.EXIT_PADDING = .01;
	}
	constructor(registry, resolver) {
		this.registry = registry;
		this.resolver = resolver;
		this.active = /* @__PURE__ */ new Map();
		this.awaitingExit = /* @__PURE__ */ new Set();
		this.contacts = [];
		this.present = /* @__PURE__ */ new Set();
	}
	update(inputs) {
		this.contacts.length = 0;
		this.present.clear();
		for (const input of inputs) {
			this.present.add(input.controller);
			const previous = this.active.get(input.controller);
			const resolved = previous?.captureRegion ? this.registry.containsPoint(previous.captureRegion, input.point, DirectTouch.EXIT_PADDING) ? {
				...previous.resolved,
				intersection: {
					...previous.resolved.intersection,
					point: input.point.clone()
				}
			} : void 0 : this.resolver.resolve(this.registry.intersectionsAt(input.point, previous ? DirectTouch.EXIT_PADDING : 0, previous?.resolved.hitObject), "direct-touch");
			if (this.awaitingExit.has(input.controller)) {
				if (!resolved) this.awaitingExit.delete(input.controller);
				continue;
			}
			if (!previous && !resolved?.target) continue;
			if (!previous && resolved?.target) {
				const active = {
					resolved,
					handIndex: input.handIndex,
					hand: input.hand,
					point: input.point.clone()
				};
				this.active.set(input.controller, active);
				this.contacts.push({
					phase: "start",
					controller: input.controller,
					resolved,
					handIndex: input.handIndex,
					hand: input.hand,
					point: input.point,
					orientation: input.orientation,
					selected: input.selected
				});
			} else if (previous && resolved && resolved.target === previous.resolved.target) {
				previous.resolved = resolved;
				previous.point.copy(input.point);
				this.contacts.push({
					phase: "move",
					controller: input.controller,
					resolved,
					handIndex: input.handIndex,
					hand: input.hand,
					point: input.point,
					orientation: input.orientation,
					selected: input.selected
				});
			} else if (previous) {
				if (resolved) this.awaitingExit.add(input.controller);
				this.contacts.push(this.endContact(input.controller, input.selected, resolved?.target ? "target-changed" : "left-target", input.handIndex, input.hand, input.point, input.orientation));
			}
		}
		for (const controller of this.active.keys()) if (!this.present.has(controller)) this.contacts.push(this.endContact(controller, false, "source-lost"));
		for (const controller of this.awaitingExit) if (!this.present.has(controller)) this.awaitingExit.delete(controller);
		return this.contacts;
	}
	remove(controller) {
		this.awaitingExit.delete(controller);
		return this.active.has(controller) ? this.endContact(controller, false, "source-lost") : void 0;
	}
	has(controller) {
		return this.active.has(controller);
	}
	/** A scroll candidate keeps contact with its viewport as children move. */
	setCaptureRegion(controller, region) {
		const contact = this.active.get(controller);
		if (contact) contact.captureRegion = region;
	}
	clear() {
		this.active.clear();
		this.awaitingExit.clear();
		this.contacts.length = 0;
		this.present.clear();
	}
	endContact(controller, selected, endReason, handIndex, hand, point, orientation) {
		const previous = this.active.get(controller);
		this.active.delete(controller);
		return {
			phase: "end",
			controller,
			handIndex: handIndex ?? previous.handIndex,
			hand: hand ?? previous.hand,
			point: point ?? previous.point,
			orientation,
			selected,
			endReason
		};
	}
};
//#endregion
//#region src/interaction/GazeDwell.ts
const DWELL_SECONDS = 1.5;
const MOVEMENT_THRESHOLD = .2;
/** Tracks stable gaze time for each source and emits one completion per target. */
var GazeDwell = class {
	constructor() {
		this.states = /* @__PURE__ */ new Map();
	}
	update(controller, resolved, deltaSeconds, paused = false) {
		const target = resolved?.target;
		const point = target ? resolved?.intersection.point : void 0;
		let state = this.states.get(controller);
		if (!state || state.target !== target) {
			state = {
				target,
				elapsed: 0,
				lastPoint: point?.clone(),
				armed: true
			};
			this.states.set(controller, state);
			return {
				progress: 0,
				completed: false
			};
		}
		if (!target || !point) return {
			progress: 0,
			completed: false
		};
		if (paused) {
			state.lastPoint?.copy(point);
			return {
				progress: state.elapsed / DWELL_SECONDS,
				completed: false
			};
		}
		if (!state.armed) {
			state.lastPoint?.copy(point);
			return {
				progress: 1,
				completed: false
			};
		}
		const delta = Math.max(0, deltaSeconds);
		const movement = (state.lastPoint?.distanceTo(point) ?? 0) / Math.max(delta, Number.EPSILON);
		state.lastPoint ??= point.clone();
		state.lastPoint.copy(point);
		if (movement > MOVEMENT_THRESHOLD) state.elapsed = 0;
		else state.elapsed = Math.min(DWELL_SECONDS, state.elapsed + delta);
		const completed = state.elapsed === DWELL_SECONDS;
		if (completed) state.armed = false;
		return {
			progress: state.elapsed / DWELL_SECONDS,
			completed
		};
	}
	remove(controller) {
		this.states.delete(controller);
	}
};
//#endregion
//#region src/interaction/HitRegistry.ts
const POINT_AND_LINE_THRESHOLD_METERS = .01;
/** Owns physical hit registration, collection, and logical mapping. */
var HitRegistry = class {
	constructor(camera) {
		this.raycaster = new THREE.Raycaster();
		this.mappings = /* @__PURE__ */ new WeakMap();
		this.registered = /* @__PURE__ */ new Set();
		this.touchCandidates = /* @__PURE__ */ new Map();
		if (camera) this.raycaster.camera = camera;
		this.raycaster.params.Line = { threshold: POINT_AND_LINE_THRESHOLD_METERS };
		this.raycaster.params.Points = { threshold: POINT_AND_LINE_THRESHOLD_METERS };
	}
	register(physical, logical, options = {}) {
		const entry = {
			physical,
			logical,
			...options
		};
		this.mappings.set(physical, entry);
		this.registered.add(entry);
		this.touchCandidates.set(physical, entry);
		return () => {
			if (this.mappings.get(physical) === entry) this.mappings.delete(physical);
			this.registered.delete(entry);
			if (this.touchCandidates.get(physical) === entry) this.touchCandidates.delete(physical);
		};
	}
	setWorldTouchCandidates(objects) {
		const next = /* @__PURE__ */ new Set();
		const visit = (object) => {
			if (!object.visible || object.xb?.pointerEvents === "none" || object.userData.xrblocksPrivate === true) return;
			if (object.geometry) next.add(object);
			for (const child of object.children) visit(child);
		};
		for (const object of objects) visit(object);
		for (const [physical, entry] of this.touchCandidates) if (!this.registered.has(entry)) this.touchCandidates.delete(physical);
		for (const object of next) {
			if (this.touchCandidates.has(object)) continue;
			if (this.resolve(object).physical !== object) continue;
			this.touchCandidates.set(object, {
				physical: object,
				logical: object
			});
		}
		for (const [physical, entry] of this.touchCandidates) {
			if (this.registered.has(entry)) continue;
			if (!next.has(physical)) this.touchCandidates.delete(physical);
		}
	}
	resolve(object) {
		let current = object;
		while (current) {
			const mapping = this.mappings.get(current);
			if (mapping) return mapping;
			current = current.parent;
		}
		return {
			physical: object,
			logical: object
		};
	}
	find(logical) {
		for (const entry of this.registered) if (entry.logical === logical) return entry;
	}
	containsPoint(physical, point, padding = 0) {
		if (physical.xb?.pointerEvents === "none" || !effectiveVisible$1(physical)) return false;
		const box = touchBounds(physical, new THREE.Box3(), true);
		if (padding > 0) box.expandByScalar(padding);
		return !box.isEmpty() && box.containsPoint(point) && this.resolve(physical).containsPoint?.(point, padding) !== false;
	}
	/** Collects ordered raw hits from the public scene and detached surfaces. */
	raycast(scene, ray, intersections) {
		intersections.length = 0;
		this.raycaster.ray.copy(ray);
		intersectTree(scene, this.raycaster, intersections);
		let publicCount = 0;
		for (const intersection of intersections) {
			if (hasPrivateAncestor$1(intersection.object)) continue;
			intersections[publicCount++] = intersection;
		}
		intersections.length = publicCount;
		for (const { physical } of this.registered) {
			if (physical.xb?.pointerEvents === "none") continue;
			if (this.isBelowScene(physical, scene) && !hasPrivateAncestor$1(physical)) continue;
			if (!effectiveVisible$1(physical)) continue;
			if (!physical.layers.test(this.raycaster.layers)) continue;
			physical.updateWorldMatrix(true, false);
			physical.raycast(this.raycaster, intersections);
		}
		intersections.sort(compareRayIntersections);
		return intersections;
	}
	intersectionsAt(point, padding = 0, preferred) {
		const intersections = [];
		const box = new THREE.Box3();
		const center = new THREE.Vector3();
		for (const entry of this.touchCandidates.values()) {
			const { physical, containsPoint, touchTarget } = entry;
			if (physical.xb?.pointerEvents === "none") continue;
			if (!effectiveVisible$1(physical)) continue;
			try {
				touchBounds(physical, box, this.registered.has(entry));
			} catch {
				continue;
			}
			if (padding > 0) box.expandByScalar(padding);
			if (box.isEmpty() || !box.containsPoint(point)) continue;
			if (containsPoint?.(point, padding) === false) continue;
			intersections.push({
				distance: box.getCenter(center).distanceTo(point),
				object: touchTarget?.(point) ?? physical,
				point: point.clone()
			});
		}
		intersections.sort((a, b) => compareTouchIntersections(a, b, preferred));
		return intersections;
	}
	isBelowScene(object, scene) {
		let current = object.parent;
		while (current) {
			if (current === scene) return true;
			current = current.parent;
		}
		return false;
	}
};
/** Recursively raycasts interactive scene branches. */
function intersectTree(object, raycaster, intersections) {
	if (object.userData.xrblocksPrivate === true) return;
	if (object.xb?.pointerEvents === "none") return;
	if (object.layers.test(raycaster.layers)) object.raycast(raycaster, intersections);
	for (const child of object.children) intersectTree(child, raycaster, intersections);
}
function compareRayIntersections(a, b) {
	const aOverlay = isOverlayHit(a.object);
	if (aOverlay !== isOverlayHit(b.object)) return aOverlay ? -1 : 1;
	const distance = a.distance - b.distance;
	if (distance !== 0) return distance;
	if (a.object.renderOrder !== b.object.renderOrder) return b.object.renderOrder - a.object.renderOrder;
	return b.object.id - a.object.id;
}
function compareTouchIntersections(a, b, preferred) {
	if (a.object === b.object) return 0;
	if (a.object === preferred) return -1;
	if (b.object === preferred) return 1;
	const aOverlay = isOverlayHit(a.object);
	if (aOverlay !== isOverlayHit(b.object)) return aOverlay ? -1 : 1;
	const aOrder = getInteractionHitOrder(a.object);
	const bOrder = getInteractionHitOrder(b.object);
	if (aOrder !== void 0 && bOrder !== void 0 && aOrder !== bOrder) return bOrder - aOrder;
	return a.distance - b.distance;
}
function getInteractionHitOrder(object) {
	let current = object;
	while (current) {
		const order = current.userData.xrblocksHitOrder;
		if (typeof order === "number") return order;
		current = current.parent;
	}
}
function isOverlayHit(object) {
	let current = object;
	while (current) {
		if (current.userData.xrblocksOverlay === true) return true;
		current = current.parent;
	}
	return false;
}
function hasPrivateAncestor$1(object) {
	let current = object;
	while (current) {
		if (current.userData.xrblocksPrivate === true) return true;
		current = current.parent;
	}
	return false;
}
function effectiveVisible$1(object) {
	let current = object;
	while (current) {
		if (!current.visible) return false;
		current = current.parent;
	}
	return true;
}
function touchBounds(object, bounds, recursive) {
	bounds.makeEmpty();
	const localBounds = new THREE.Box3();
	const visit = (node) => {
		if (!node.visible || node.xb?.pointerEvents === "none") return;
		node.updateWorldMatrix(true, false);
		const geometry = node.geometry;
		if (geometry) {
			const bounded = node;
			if (bounded.boundingBox === null) bounded.computeBoundingBox();
			if (bounded.boundingBox?.isBox3) localBounds.copy(bounded.boundingBox);
			else {
				if (geometry.boundingBox === null) geometry.computeBoundingBox();
				localBounds.copy(geometry.boundingBox);
			}
			bounds.union(localBounds.applyMatrix4(node.matrixWorld));
		}
		if (recursive) for (const child of node.children) visit(child);
	};
	visit(object);
	return bounds;
}
//#endregion
//#region src/interaction/HitResolver.ts
function cloneIntersection(intersection) {
	return {
		...intersection,
		point: intersection.point.clone(),
		normal: intersection.normal?.clone(),
		uv: intersection.uv?.clone(),
		uv1: intersection.uv1?.clone()
	};
}
const OUTER_BAND_YIELD_DEPTH = .1;
function outerBandDistance(intersection) {
	return intersection.outerBandDistance;
}
/** Resolves one ordered raw hit list into one blocking surface and target. */
var HitResolver = class {
	constructor(callbacks, manipulation, registry = new HitRegistry()) {
		this.callbacks = callbacks;
		this.manipulation = manipulation;
		this.registry = registry;
		this.orderedHits = [];
		this.passiveHits = [];
	}
	resolve(intersections, sourceType) {
		const resolved = this.resolveOrdered(this.yieldOuterBands(intersections, sourceType), sourceType);
		this.orderedHits.length = 0;
		return resolved;
	}
	/**
	* Moves band hits behind any interactive surface within
	* OUTER_BAND_YIELD_DEPTH of the nearest hit, and orders those bands by their
	* distance outside their owner, keeping ray order between equal distances.
	* Other surfaces there, such as a wall, stay behind the bands. Returns
	* `intersections` itself when the nearest hit is not a band.
	*/
	yieldOuterBands(intersections, sourceType) {
		const first = intersections[0];
		if (!first || outerBandDistance(first) === void 0) return intersections;
		let end = 1;
		while (end < intersections.length && intersections[end].distance - first.distance <= OUTER_BAND_YIELD_DEPTH) end++;
		const target = this.orderedHits;
		const passive = this.passiveHits;
		target.length = 0;
		passive.length = 0;
		for (let index = 0; index < end; index++) {
			const hit = intersections[index];
			if (outerBandDistance(hit) !== void 0) continue;
			if (this.takesHitFromBand(hit, sourceType)) target.push(hit);
			else passive.push(hit);
		}
		const bandsStart = target.length;
		for (let index = 0; index < end; index++) {
			const hit = intersections[index];
			const distance = outerBandDistance(hit);
			if (distance === void 0) continue;
			let slot = target.length;
			while (slot > bandsStart) {
				const previous = outerBandDistance(target[slot - 1]);
				if (previous === void 0 || previous <= distance) break;
				target[slot] = target[slot - 1];
				slot--;
			}
			target[slot] = hit;
		}
		for (const hit of passive) target.push(hit);
		passive.length = 0;
		for (let index = end; index < intersections.length; index++) target.push(intersections[index]);
		return target;
	}
	/**
	* Returns whether a hit just behind a band takes the hit from it: one that
	* resolves to a target through a manipulation, semantic control or target
	* handler, or lands on an owner with manipulation, such as a card grabbed by
	* its edge. Passive surfaces, such as a card without manipulation or a
	* decorative panel, do not.
	*/
	takesHitFromBand(intersection, sourceType) {
		const resolved = this.resolveOrdered([intersection], sourceType);
		if (!resolved) return false;
		return resolved.target !== void 0 || hasManipulableOwner(resolved.objectPath);
	}
	resolveOrdered(intersections, sourceType) {
		for (const rawIntersection of intersections) {
			const registered = this.registry.resolve(rawIntersection.object);
			if (registered.physical.xb?.pointerEvents === "none") continue;
			if (registered.containsPoint?.(rawIntersection.point) === false) continue;
			if (registered.logical === rawIntersection.object && hasPrivateAncestor(rawIntersection.object)) continue;
			const surface = registered.logical;
			const objectPath = this.getObjectPath(surface);
			if (this.isExcluded(objectPath)) continue;
			const eligiblePath = this.getEligiblePath(objectPath);
			const semanticCandidate = eligiblePath.find(isSemanticControl);
			const disabledSemantic = semanticCandidate !== void 0 && isSemanticControlDisabled(semanticCandidate);
			const scrollFallback = disabledSemantic ? eligiblePath.find((object) => getSemanticControl(object)?.kind === "scroll" && !isSemanticControlDisabled(object)) : void 0;
			const semanticControl = disabledSemantic ? scrollFallback : semanticCandidate;
			const physicalHandle = registered.physical !== eligiblePath[0] && registered.physical.xb?.manipulationHandle !== void 0 ? registered.physical : void 0;
			const manipulation = semanticCandidate ? void 0 : this.manipulation.resolve(physicalHandle ? [physicalHandle, ...eligiblePath] : eligiblePath);
			const callbackTarget = eligiblePath.find((object) => this.callbacks.hasTargetHandler(object, sourceType));
			const target = disabledSemantic && !scrollFallback ? void 0 : semanticControl ?? this.nearestTarget(eligiblePath, callbackTarget, manipulation?.owner);
			const scriptPath = target ? eligiblePath.filter((object) => this.callbacks.isScript(object)) : [];
			return {
				intersection: {
					...cloneIntersection(rawIntersection),
					object: surface
				},
				hitObject: rawIntersection.object,
				surface,
				target,
				scriptPath: Object.freeze(scriptPath),
				objectPath: Object.freeze(objectPath),
				reticleMode: this.getReticleMode(objectPath),
				semanticControl,
				manipulation
			};
		}
	}
	getObjectPath(surface) {
		const path = [];
		let object = surface;
		while (object) {
			path.push(object);
			object = object.parent;
		}
		return path;
	}
	isExcluded(path) {
		return path.some((object) => object.visible === false || object.xb?.pointerEvents === "none");
	}
	getEligiblePath(objectPath) {
		const barrierIndex = objectPath.findIndex((object) => object.xb?.interactionEnabled === false);
		return barrierIndex < 0 ? [...objectPath] : objectPath.slice(0, barrierIndex);
	}
	nearestTarget(path, callbackTarget, manipulationOwner) {
		if (!callbackTarget) return manipulationOwner;
		if (!manipulationOwner) return callbackTarget;
		return path.indexOf(callbackTarget) <= path.indexOf(manipulationOwner) ? callbackTarget : manipulationOwner;
	}
	getReticleMode(path) {
		for (const object of path) {
			const mode = object.xb?.reticleMode;
			if (mode === "auto" || mode === "surface" || mode === "hidden") return mode;
		}
		return "auto";
	}
};
/**
* Returns whether the nearest object on `path` that sets `manipulation`
* enables it, before any object that disables interaction.
*/
function hasManipulableOwner(path) {
	for (const object of path) {
		if (object.xb?.interactionEnabled === false) return false;
		const manipulation = object.xb?.manipulation;
		if (manipulation !== void 0) return normalizeManipulationConfig(manipulation) !== void 0;
	}
	return false;
}
function hasPrivateAncestor(object) {
	let current = object;
	while (current) {
		if (current.userData.xrblocksPrivate === true) return true;
		current = current.parent;
	}
	return false;
}
//#endregion
//#region src/interaction/InteractionTypes.ts
/** Mutable internal storage for one controller's current logical source. */
var InteractionSourceState = class {
	constructor(controller) {
		this.controller = controller;
		this.sourceType = "controller-ray";
		this.position = new THREE.Vector3();
		this.orientation = new THREE.Quaternion();
		this.rayValue = new THREE.Ray();
		this.selected = false;
		this.source = getInteractionSource(controller, this.sourceType);
	}
	updateRay(input) {
		this.source = getInteractionSource(this.controller, input.sourceType);
		this.sourceType = input.sourceType;
		if (input.position) this.position.copy(input.position);
		else this.controller.getWorldPosition(this.position);
		if (input.orientation) this.orientation.copy(input.orientation);
		else this.controller.getWorldQuaternion(this.orientation);
		this.rayValue.copy(input.ray);
		this.ray = this.rayValue;
		this.selected = input.sourceType === "gaze" ? false : input.selected;
		this.selectionProgress = void 0;
		return this;
	}
	updateTouch(point, orientation) {
		this.source = getInteractionSource(this.controller, "direct-touch");
		this.sourceType = "direct-touch";
		this.position.copy(point);
		if (orientation) this.orientation.copy(orientation);
		else this.controller.getWorldQuaternion(this.orientation);
		this.ray = void 0;
		this.selected = true;
		this.selectionProgress = void 0;
		return this;
	}
	copyFrom(source) {
		this.source = source.source;
		this.sourceType = source.sourceType;
		this.position.copy(source.position);
		this.orientation.copy(source.orientation);
		if (source.ray) {
			this.rayValue.copy(source.ray);
			this.ray = this.rayValue;
		} else this.ray = void 0;
		this.selected = source.selected;
		this.selectionProgress = source.selectionProgress;
		return this;
	}
};
const PUBLIC_SOURCES = /* @__PURE__ */ new WeakMap();
/** Returns one stable public source for a controller and modality. */
function getInteractionSource(controller, type) {
	let byType = PUBLIC_SOURCES.get(controller);
	if (!byType) {
		byType = /* @__PURE__ */ new Map();
		PUBLIC_SOURCES.set(controller, byType);
	}
	const source = byType.get(type);
	if (source) return source;
	const created = Object.freeze({
		type,
		controller,
		get handedness() {
			const value = controller.inputSource?.handedness;
			return value === "left" || value === "right" ? value : "none";
		}
	});
	byType.set(type, created);
	return created;
}
//#endregion
//#region src/interaction/InteractionUtils.ts
function dispatchInteractionPath(callbacks, path, hook, argument) {
	const state = { stopped: false };
	const event = eventWithPropagation(argument, state);
	for (const script of path) {
		callbacks.invokeTarget(script, hook, event);
		if (state.stopped) return;
	}
}
function eventWithPropagation(argument, state) {
	if (!argument || typeof argument !== "object") return argument;
	const event = Object.create(Object.getPrototypeOf(argument));
	Object.defineProperties(event, Object.getOwnPropertyDescriptors(argument));
	Object.defineProperty(event, "stopPropagation", {
		enumerable: true,
		configurable: true,
		value() {
			state.stopped = true;
		}
	});
	return event;
}
function selectionInvalidReason(selection, ancestry, semanticDisabled) {
	const ownerIndex = ancestry.indexOf(selection.owner);
	if (ownerIndex < 0) return "removed";
	for (let index = 0; index + 1 < ancestry.length; index++) if (ancestry[index].parent !== ancestry[index + 1]) return "removed";
	for (let index = 0; index < ancestry.length; index++) if (ancestry[index].visible === false) return "hidden";
	if (semanticDisabled) return "disabled";
	for (let index = 0; index < ancestry.length; index++) {
		const object = ancestry[index];
		if (object.xb?.pointerEvents === "none") return "disabled";
		if (index <= ownerIndex && object.xb?.interactionEnabled === false) return "disabled";
	}
}
//#endregion
//#region src/interaction/PlanarSurface.ts
/** Captures a mesh's local XY plane for continued pointer projection. */
function createPlanarSurfaceProjector(surface) {
	if (!(surface instanceof THREE.Mesh)) return void 0;
	surface.geometry.computeBoundingBox();
	const bounds = surface.geometry.boundingBox?.clone();
	if (!bounds || !hasFinitePlanarBounds(bounds)) return void 0;
	const width = bounds.max.x - bounds.min.x;
	const height = bounds.max.y - bounds.min.y;
	const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(bounds.min.z + bounds.max.z) / 2);
	const worldToLocal = new THREE.Matrix4();
	const localRay = new THREE.Ray();
	const localPoint = new THREE.Vector3();
	return (ray) => {
		surface.updateWorldMatrix(true, false);
		if (Math.abs(surface.matrixWorld.determinant()) < Number.EPSILON) return;
		worldToLocal.copy(surface.matrixWorld).invert();
		localRay.copy(ray).applyMatrix4(worldToLocal);
		if (!localRay.intersectPlane(plane, localPoint)) return void 0;
		return {
			point: localPoint.clone().applyMatrix4(surface.matrixWorld),
			uv: new THREE.Vector2((localPoint.x - bounds.min.x) / width, (localPoint.y - bounds.min.y) / height)
		};
	};
}
/** Supplies the same UV contract for a tracked contact as for a captured ray. */
function projectPointOnSurface(surface, point) {
	if (!(surface instanceof THREE.Mesh)) return void 0;
	surface.geometry.computeBoundingBox();
	const bounds = surface.geometry.boundingBox;
	if (!bounds || !hasFinitePlanarBounds(bounds)) return void 0;
	surface.updateWorldMatrix(true, false);
	if (Math.abs(surface.matrixWorld.determinant()) < Number.EPSILON) return void 0;
	const local = surface.worldToLocal(point.clone());
	local.z = (bounds.min.z + bounds.max.z) / 2;
	return {
		point: local.clone().applyMatrix4(surface.matrixWorld),
		uv: new THREE.Vector2((local.x - bounds.min.x) / (bounds.max.x - bounds.min.x), (local.y - bounds.min.y) / (bounds.max.y - bounds.min.y))
	};
}
function hasFinitePlanarBounds(bounds) {
	return Number.isFinite(bounds.min.x) && Number.isFinite(bounds.max.x) && Number.isFinite(bounds.min.y) && Number.isFinite(bounds.max.y) && Number.isFinite(bounds.min.z) && Number.isFinite(bounds.max.z) && bounds.max.x > bounds.min.x && bounds.max.y > bounds.min.y;
}
//#endregion
//#region src/interaction/ReticlePresenter.ts
const NORMAL_MATRIX = new THREE.Matrix3();
const WORLD_NORMAL = new THREE.Vector3();
const CAMERA_POSITION = new THREE.Vector3();
/** Presents resolved state. It never performs a raycast or changes targeting. */
var ReticlePresenter = class {
	constructor(options = new ReticleOptions(), camera) {
		this.options = options;
		this.camera = camera;
	}
	present(snapshot, resolved) {
		const reticle = snapshot.controller.reticle;
		if (!reticle) return;
		const ray = snapshot.ray;
		if (!ray) {
			this.clear(snapshot.controller);
			return;
		}
		reticle.direction.copy(ray.direction).normalize();
		if (snapshot.selectionProgress === void 0) reticle.setPressed(snapshot.selected);
		else reticle.setPressedAmount(snapshot.selectionProgress);
		if (resolved?.reticleMode === "hidden") {
			this.clear(snapshot.controller);
			return;
		}
		const beyondPresentationRange = resolved && this.options.maxDistance !== void 0 && resolved.intersection.distance >= this.options.maxDistance;
		if (!resolved || beyondPresentationRange) {
			reticle.intersection = void 0;
			reticle.targetObject = void 0;
			reticle.setHovering(false);
			if (this.options.defaultRenderDistance <= 0) {
				reticle.visible = false;
				return;
			}
			reticle.visible = true;
			reticle.position.copy(ray.origin).addScaledVector(reticle.direction, this.options.defaultRenderDistance);
			WORLD_NORMAL.copy(reticle.direction).negate();
			reticle.setRotationFromNormalVector(WORLD_NORMAL);
			this.place(reticle);
			return;
		}
		const { intersection } = resolved;
		reticle.visible = true;
		reticle.intersection = intersection;
		const showsTarget = resolved.reticleMode === "auto";
		reticle.targetObject = showsTarget ? resolved.target : void 0;
		reticle.setHovering(this.options.hoverRing && showsTarget && resolved.target !== void 0);
		reticle.position.copy(intersection.point);
		if (intersection.normal) {
			resolved.hitObject.updateWorldMatrix(true, false);
			NORMAL_MATRIX.getNormalMatrix(resolved.hitObject.matrixWorld);
			WORLD_NORMAL.copy(intersection.normal).applyMatrix3(NORMAL_MATRIX).normalize();
		} else WORLD_NORMAL.copy(ray.direction).negate().normalize();
		reticle.setRotationFromNormalVector(WORLD_NORMAL);
		this.place(reticle);
	}
	/** Lifts the reticle off its surface along WORLD_NORMAL and scales it. */
	place(reticle) {
		reticle.position.addScaledVector(WORLD_NORMAL, reticle.offset);
		if (!this.camera || !this.options.scaleWithDistance) {
			reticle.resetDistanceScale();
			return;
		}
		this.camera.getWorldPosition(CAMERA_POSITION);
		reticle.updateDistanceScale(CAMERA_POSITION);
	}
	clear(controller) {
		if (!controller.reticle) return;
		controller.reticle.visible = false;
		controller.reticle.intersection = void 0;
		controller.reticle.targetObject = void 0;
		controller.reticle.setHovering(false);
	}
};
//#endregion
//#region src/utils/HelperConstants.ts
const DOWN = Object.freeze(new THREE.Vector3(0, -1, 0));
const UP = Object.freeze(new THREE.Vector3(0, 1, 0));
const FORWARD = Object.freeze(new THREE.Vector3(0, 0, -1));
const BACK = Object.freeze(new THREE.Vector3(0, 0, 1));
const LEFT = Object.freeze(new THREE.Vector3(-1, 0, 0));
const RIGHT = Object.freeze(new THREE.Vector3(1, 0, 0));
const ZERO_VECTOR3 = Object.freeze(new THREE.Vector3(0, 0, 0));
/**
* Returns the share of the remaining gap that exponential smoothing with a
* `timeConstantSeconds` closes over `deltaSeconds`, independent of frame rate.
*/
function smoothingAlpha(deltaSeconds, timeConstantSeconds) {
	return 1 - Math.exp(-deltaSeconds / timeConstantSeconds);
}
/** Returns the time constant, in seconds, of a `smoothing` rate. */
function smoothingTimeConstant(smoothing) {
	return 1 / (smoothing * 60);
}
//#endregion
//#region src/utils/FaceCameraMath.ts
const DEFAULT_FACE_CAMERA_SMOOTHING = .1;
const DEFAULT_FACE_CAMERA_CAPSULE_HALF_HEIGHT = .25;
function faceCameraSlerpAlpha(smoothing, deltaSeconds) {
	return smoothingAlpha(deltaSeconds, smoothingTimeConstant(smoothing));
}
/** Computes the local rotation that makes an object face the camera. */
function faceCameraQuaternion(worldPosition, cameraPosition, parentWorldQuaternion, mode = "capsule", capsuleHalfHeight = DEFAULT_FACE_CAMERA_CAPSULE_HALF_HEIGHT, result = new THREE.Quaternion(), scratch) {
	if (!cameraPosition) return void 0;
	const target = scratch?.target.copy(cameraPosition) ?? cameraPosition.clone();
	if (mode === "cylindrical") target.y = worldPosition.y;
	if (mode === "capsule") target.y = THREE.MathUtils.clamp(worldPosition.y, cameraPosition.y - capsuleHalfHeight, cameraPosition.y + capsuleHalfHeight);
	if (target.distanceToSquared(worldPosition) < 1e-8) return void 0;
	const worldQuaternion = scratch?.worldQuaternion ?? new THREE.Quaternion();
	const matrix = scratch?.matrix ?? new THREE.Matrix4();
	worldQuaternion.setFromRotationMatrix(matrix.lookAt(target, worldPosition, UP));
	if (!parentWorldQuaternion) return result.copy(worldQuaternion);
	return result.copy(parentWorldQuaternion).invert().multiply(worldQuaternion);
}
//#endregion
//#region src/interaction/manipulation/ManipulationMath.ts
/**
* Time constant, in seconds, of the ease toward the pointer used by ray
* smoothing and resize smoothing.
*/
const MANIPULATION_EASE_SECONDS = .072;
const EPSILON$1 = 1e-8;
function worldPositionToLocal(worldPosition, parentWorldMatrix) {
	if (!parentWorldMatrix) return worldPosition.clone();
	return worldPosition.clone().applyMatrix4(parentWorldMatrix.clone().invert());
}
function worldQuaternionToLocal(worldQuaternion, parentWorldQuaternion) {
	if (!parentWorldQuaternion) return worldQuaternion.clone();
	return parentWorldQuaternion.clone().invert().multiply(worldQuaternion);
}
function clampScaleFactor(factor, baseline, options) {
	const minimum = scaleLimitVector(options.minScale, EPSILON$1, false);
	const maximum = scaleLimitVector(options.maxScale, Infinity, true);
	if (!minimum || !maximum) return NaN;
	const minimumFactor = Math.max(minimum.x / baseline.x, minimum.y / baseline.y, minimum.z / baseline.z);
	const maximumFactor = Math.min(maximum.x / baseline.x, maximum.y / baseline.y, maximum.z / baseline.z);
	if (minimumFactor > maximumFactor) return NaN;
	return THREE.MathUtils.clamp(factor, minimumFactor, maximumFactor);
}
function isPositiveFinite(value) {
	return Number.isFinite(value) && value > EPSILON$1;
}
function isFiniteVector(value) {
	return Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z);
}
function isPositiveVector(value) {
	return isFiniteVector(value) && value.x > 0 && value.y > 0 && value.z > 0;
}
function isFiniteQuaternion(value) {
	return Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z) && Number.isFinite(value.w);
}
function scaleLimitVector(value, fallback, allowInfinity) {
	if (value === void 0) return new THREE.Vector3(fallback, fallback, fallback);
	const result = typeof value === "number" ? new THREE.Vector3(value, value, value) : new THREE.Vector3(value.x, value.y, value.z);
	return [
		result.x,
		result.y,
		result.z
	].every((component) => component > 0 && (Number.isFinite(component) || allowInfinity && component === Infinity)) ? result : void 0;
}
//#endregion
//#region src/interaction/manipulation/drivers/ResizeDriver.ts
const DEFAULT_MIN_SIZE = .1;
const SIZE_EPSILON = 1e-4;
/**
* With `overshoot`, the share of the pointer travel past a size limit that the
* dragged edge still follows.
*/
const RESIZE_OVERSHOOT_RATIO = .045;
/**
* Farthest the dragged edge goes past a size limit, in meters.
*/
const RESIZE_OVERSHOOT_MAX = .021;
const _fixed = new THREE.Vector2();
const _offset = new THREE.Vector3();
/** Captures and proposes corner Resize data for `UICard` owners. */
var ResizeDriver = class {
	constructor(timer) {
		this.timer = timer;
		this.action = ManipulationAction.Resize;
		this.sessionCorners = /* @__PURE__ */ new WeakMap();
	}
	capture(session) {
		const card = asCard(session.owner);
		const options = session.config.resize;
		if (!card || !options) return void 0;
		const anchor = options.anchor ?? "center";
		if (anchor !== "center" && anchor !== "opposite") return void 0;
		const smoothing = options.smoothing ?? false;
		if (typeof smoothing !== "boolean") return void 0;
		const overshoot = options.overshoot ?? false;
		if (typeof overshoot !== "boolean") return void 0;
		const minSize = resolveLimit(options.minSize, DEFAULT_MIN_SIZE);
		const maxSize = resolveLimit(options.maxSize, 10);
		if (!minSize || !maxSize || minSize.width > maxSize.width || minSize.height > maxSize.height) return;
		let contentMinWidth;
		if (options.minSize?.width === void 0) {
			const content = measureUICardMinContentWidth(card);
			if (content !== void 0) {
				contentMinWidth = Math.min(content, maxSize.width);
				minSize.width = Math.max(minSize.width, contentMinWidth);
			}
		}
		const width = card.size.width === "auto" ? getResolvedUICardSize(card)?.width : card.size.width;
		if (width === void 0) return void 0;
		const height = card.size.height === "auto" ? getResolvedUICardSize(card)?.height ?? "auto" : card.size.height;
		if (!(width > 0) || height !== "auto" && !(height > 0)) return;
		const matrixWorld = card.matrixWorld.clone();
		const inverseMatrixWorld = matrixWorld.clone().invert();
		if (!isFiniteMatrix(inverseMatrixWorld)) return void 0;
		const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).transformDirection(matrixWorld), new THREE.Vector3().setFromMatrixPosition(matrixWorld));
		const baseline = {
			plane,
			inverseMatrixWorld
		};
		const pointer = pointerOnPlane(session.primary.snapshot, baseline) ?? session.primary.capture.point.clone().applyMatrix4(inverseMatrixWorld);
		const cardAnchor = new THREE.Vector2(CARD_ANCHORS[card.anchorX], CARD_ANCHORS[card.anchorY]);
		const centerX = (CARD_ANCHORS.center - cardAnchor.x) * width;
		const centerY = height === "auto" ? pointer.y : (CARD_ANCHORS.center - cardAnchor.y) * height;
		let corner = this.sessionCorners.get(session)?.clone();
		if (!corner) {
			corner = new THREE.Vector2(pointer.x >= centerX ? 1 : 0, pointer.y >= centerY ? 1 : 0);
			this.sessionCorners.set(session, corner.clone());
		}
		return {
			action: this.action,
			width,
			height,
			matrixWorld,
			inverseMatrixWorld,
			plane,
			pointer,
			corner,
			cardAnchor,
			autoHeight: card.size.height === "auto",
			autoWidth: card.size.width === "auto",
			options: {
				anchor,
				minSize,
				maxSize,
				fitContent: options.minSize?.height === void 0,
				preserveAspectRatio: options.preserveAspectRatio === true,
				smoothing,
				overshoot,
				contentMinWidth
			}
		};
	}
	propose(session, baseline) {
		const card = asCard(session.owner);
		const pointer = pointerOnPlane(session.primary.snapshot, baseline);
		if (!card || !pointer) return void 0;
		const { corner, options } = baseline;
		const fixed = fixedPoint(baseline, _fixed);
		let width = resizeAxis(baseline.width, pointer.x - baseline.pointer.x, corner.x, fixed.x, options.minSize.width, options.maxSize.width, options.overshoot);
		if (options.contentMinWidth !== void 0) width = Math.max(width, Math.min(options.contentMinWidth, baseline.width));
		let height = baseline.height === "auto" ? "auto" : resizeAxis(baseline.height, pointer.y - baseline.pointer.y, corner.y, fixed.y, options.minSize.height, options.maxSize.height, options.overshoot);
		const locked = options.preserveAspectRatio && baseline.height !== "auto";
		if (locked && height !== "auto") {
			const widthRatio = width / baseline.width;
			const heightRatio = height / baseline.height;
			const ratio = lockedRatio(Math.abs(Math.log(widthRatio)) >= Math.abs(Math.log(heightRatio)) ? widthRatio : heightRatio, baseline);
			width = baseline.width * ratio;
			height = baseline.height * ratio;
		}
		if (height !== "auto" && options.fitContent) {
			const floor = contentHeightFloor(card, baseline, width);
			if (floor !== void 0 && height < floor) {
				if (locked) {
					const ratio = lockedContentRatio(card, baseline, width / baseline.width, floor);
					width = baseline.width * ratio;
					height = baseline.height * ratio;
				} else height = floor;
			}
		}
		const smoothed = this.smoothSize(baseline, width, height);
		if (smoothed) ({width, height} = smoothed);
		return this.sizeProposal(session, card, baseline, width, height);
	}
	/**
	* Returns the proposal to commit when a drag ends. With `overshoot`, a size
	* past a limit snaps back to the limit at once.
	*/
	release(session, baseline, proposal) {
		const card = asCard(session.owner);
		if (!card || !baseline.options.overshoot) return proposal;
		if (proposal.action !== this.action) return proposal;
		const { minSize, maxSize } = baseline.options;
		const width = clampToLimits(proposal.width, baseline.width, minSize.width, maxSize.width);
		let height = proposal.height === "auto" || baseline.height === "auto" ? proposal.height : clampToLimits(proposal.height, baseline.height, minSize.height, maxSize.height);
		if (width < proposal.width && height !== "auto" && baseline.options.fitContent) {
			const floor = contentHeightFloor(card, baseline, width);
			if (floor !== void 0) height = Math.max(height, floor);
		}
		if (width === proposal.width && height === proposal.height) return proposal;
		return this.sizeProposal(session, card, baseline, width, height) ?? proposal;
	}
	sizeProposal(session, card, baseline, width, height) {
		const { cardAnchor } = baseline;
		const fixed = fixedPoint(baseline, _fixed);
		const worldPosition = _offset.set((fixed.x - cardAnchor.x) * (baseline.width - width), height === "auto" || baseline.height === "auto" ? 0 : (fixed.y - cardAnchor.y) * (baseline.height - height), 0).applyMatrix4(baseline.matrixWorld);
		const parent = session.owner.parent;
		parent?.updateWorldMatrix(true, false);
		const position = worldPositionToLocal(worldPosition, parent?.matrixWorld);
		if (!Number.isFinite(width) || !isFiniteVector(position)) return void 0;
		if (height !== "auto" && !Number.isFinite(height)) return void 0;
		const unchanged = (baseline.autoWidth || baseline.autoHeight) && (!baseline.autoWidth || card.size.width === "auto") && (!baseline.autoHeight || card.size.height === "auto") && Math.abs(width - baseline.width) < SIZE_EPSILON && (height === "auto" || Math.abs(height - baseline.height) < SIZE_EPSILON);
		const proposedHeight = unchanged && baseline.autoHeight ? "auto" : height;
		return {
			action: this.action,
			width,
			height: proposedHeight,
			position,
			apply: () => {
				if (unchanged) return;
				if (card.size.width !== width) card.size.width = width;
				if (proposedHeight !== "auto" && card.size.height !== proposedHeight) card.size.height = proposedHeight;
				session.owner.position.copy(position);
			}
		};
	}
	/**
	* Eases the proposed size from the last smoothed size, stepping once per
	* frame, and returns the baseline's smoothed size. Without smoothing or a
	* timer it returns undefined, and the size is used unchanged.
	*/
	smoothSize(baseline, width, height) {
		if (!baseline.options.smoothing || !this.timer) return void 0;
		const smoothed = baseline.smoothedSize ??= {
			width: baseline.width,
			height: baseline.height
		};
		const time = this.timer.getElapsed();
		if (baseline.smoothingTime !== time) {
			baseline.smoothingTime = time;
			const alpha = smoothingAlpha(this.timer.getDelta(), MANIPULATION_EASE_SECONDS);
			smoothed.width += (width - smoothed.width) * alpha;
			smoothed.height = height === "auto" || smoothed.height === "auto" ? height : smoothed.height + (height - smoothed.height) * alpha;
		}
		return smoothed;
	}
};
/** Returns the content height at `width`, capped by the maximum height. */
function contentHeightFloor(card, baseline, width) {
	const content = contentHeight(card, baseline, width);
	return content === void 0 ? void 0 : Math.min(content, baseline.options.maxSize.height);
}
/** Measures the content height at `width`, reusing the last measurement. */
function contentHeight(card, baseline, width) {
	const cached = baseline.contentFloor;
	if (cached && Math.abs(cached.width - width) < SIZE_EPSILON) return cached.height;
	const height = measureUICardContentHeight(card, width);
	baseline.contentFloor = {
		width,
		height
	};
	return height;
}
/**
* Finds the smallest aspect-locked ratio between `lower` and the `floor` ratio
* at which the card height still fits its content at that width.
*/
function lockedContentRatio(card, baseline, lower, floor) {
	const baseHeight = baseline.height;
	const maxHeight = baseline.options.maxSize.height;
	let high = lockedRatio(floor / baseHeight, baseline);
	let low = Math.min(lower, high);
	const fitsAt = (ratio) => {
		const measured = contentHeight(card, baseline, baseline.width * ratio);
		const needed = measured === void 0 ? 0 : Math.min(measured, maxHeight);
		return baseHeight * ratio >= needed - SIZE_EPSILON;
	};
	if (!fitsAt(high)) return high;
	while ((high - low) * baseline.width > SIZE_EPSILON) {
		const middle = (low + high) / 2;
		if (fitsAt(middle)) high = middle;
		else low = middle;
	}
	return high;
}
/** Clamps a uniform resize ratio so both axes stay within their limits. */
function lockedRatio(ratio, baseline) {
	const height = baseline.height;
	const { minSize, maxSize } = baseline.options;
	const lower = Math.min(1, Math.max(minSize.width / baseline.width, minSize.height / height));
	const upper = Math.max(1, Math.min(maxSize.width / baseline.width, maxSize.height / height));
	return THREE.MathUtils.clamp(ratio, lower, upper);
}
function asCard(owner) {
	return isUIElement(owner) && getUIElementKind(owner) === "card" ? owner : void 0;
}
/**
* Writes the normalized card coordinates of the point kept fixed while
* resizing into `target`.
*/
function fixedPoint(baseline, target) {
	const { corner, options } = baseline;
	return options.anchor === "center" ? target.set(CARD_ANCHORS.center, CARD_ANCHORS.center) : target.set(1 - corner.x, 1 - corner.y);
}
/**
* Resizes one axis by a pointer delta. With `overshoot`, the dragged edge goes
* slightly past a limit instead of stopping there.
*/
function resizeAxis(size, delta, corner, fixed, minimum, maximum, overshoot) {
	const span = Math.abs(corner - fixed);
	const next = size + (corner === 1 ? 1 : -1) * delta / span;
	const limited = clampToLimits(next, size, minimum, maximum);
	if (!overshoot || next === limited) return limited;
	const edge = Math.min(RESIZE_OVERSHOOT_RATIO * Math.abs(next - limited) * span, RESIZE_OVERSHOOT_MAX);
	return Math.max(0, limited + Math.sign(next - limited) * edge / span);
}
/** Clamps a size to its limits, widened to include the starting size. */
function clampToLimits(value, start, minimum, maximum) {
	return THREE.MathUtils.clamp(value, Math.min(minimum, start), Math.max(maximum, start));
}
function pointerOnPlane(snapshot, baseline) {
	const world = snapshot.ray ? snapshot.ray.intersectPlane(baseline.plane, new THREE.Vector3()) : baseline.plane.projectPoint(snapshot.position, new THREE.Vector3());
	if (!world || !isFiniteVector(world)) return void 0;
	return world.applyMatrix4(baseline.inverseMatrixWorld);
}
function resolveLimit(value, fallback) {
	const width = value?.width ?? fallback;
	const height = value?.height ?? fallback;
	if (!isLimit(width) || !isLimit(height)) return void 0;
	return {
		width,
		height
	};
}
function isLimit(value) {
	return typeof value === "number" && !Number.isNaN(value) && value >= 0;
}
function isFiniteMatrix(matrix) {
	return matrix.elements.every(Number.isFinite);
}
//#endregion
//#region src/interaction/manipulation/drivers/RotateDriver.ts
/** Captures and proposes Rotate data. It does not own sessions or events. */
var RotateDriver = class {
	constructor() {
		this.action = ManipulationAction.Rotate;
	}
	capture(session) {
		const raw = session.config.rotate ?? {};
		const axis = normalizeRotationAxis(raw.axis);
		const sensitivity = raw.sensitivity ?? 10;
		if (!axis || !Number.isFinite(sensitivity)) return void 0;
		return {
			action: this.action,
			localQuaternion: session.owner.quaternion.clone(),
			worldQuaternion: session.owner.getWorldQuaternion(new THREE.Quaternion()),
			sourcePosition: session.primary.snapshot.position.clone(),
			sourceOrientationInverse: session.primary.snapshot.orientation.clone().invert(),
			axis,
			options: {
				space: raw.space ?? "world",
				sensitivity
			}
		};
	}
	propose(session, baseline) {
		const snapshot = session.primary.snapshot;
		let angle;
		if (snapshot.sourceType === "mouse") {
			const deltaRotation = snapshot.orientation.clone().multiply(baseline.sourceOrientationInverse);
			angle = -new THREE.Euler().setFromQuaternion(deltaRotation, "YXZ").y * baseline.options.sensitivity;
		} else {
			const isX = Math.abs(Math.abs(baseline.axis.x) - 1) < 1e-4;
			const isZ = Math.abs(Math.abs(baseline.axis.z) - 1) < 1e-4;
			if (isX || isZ) {
				const worldAxis = baseline.options.space === "local" ? baseline.axis.clone().applyQuaternion(baseline.worldQuaternion) : baseline.axis;
				const deltaRotation = snapshot.orientation.clone().multiply(baseline.sourceOrientationInverse);
				let twistDot = deltaRotation.x * worldAxis.x + deltaRotation.y * worldAxis.y + deltaRotation.z * worldAxis.z;
				let twistW = deltaRotation.w;
				if (twistW < 0) {
					twistDot = -twistDot;
					twistW = -twistW;
				}
				angle = 2 * Math.atan2(twistDot, twistW) * baseline.options.sensitivity;
			} else angle = snapshot.position.clone().sub(baseline.sourcePosition).applyQuaternion(baseline.sourceOrientationInverse).x * baseline.options.sensitivity;
		}
		const offset = new THREE.Quaternion().setFromAxisAngle(baseline.axis, angle);
		let quaternion;
		if (baseline.options.space === "local") quaternion = baseline.localQuaternion.clone().multiply(offset);
		else {
			const world = offset.multiply(baseline.worldQuaternion);
			const parent = session.owner.parent;
			parent?.updateWorldMatrix(true, false);
			quaternion = worldQuaternionToLocal(world, parent?.getWorldQuaternion(new THREE.Quaternion()));
		}
		if (!Number.isFinite(angle) || !isFiniteQuaternion(quaternion)) return;
		return {
			action: this.action,
			angle,
			quaternion,
			apply: () => {
				if (Number.isFinite(angle) && isFiniteQuaternion(quaternion)) session.owner.quaternion.copy(quaternion).normalize();
			}
		};
	}
};
//#endregion
//#region src/interaction/manipulation/drivers/ScaleDriver.ts
/** Captures and proposes Scale data. It does not own sessions or events. */
var ScaleDriver = class {
	constructor() {
		this.action = ManipulationAction.Scale;
	}
	capture(session, auxiliary) {
		if (!auxiliary) return void 0;
		const distance = session.primary.snapshot.position.distanceTo(auxiliary.position);
		if (!isPositiveFinite(distance) || !isPositiveVector(session.owner.scale)) return;
		const options = cloneScaleOptions(session.config.scale);
		if (!isPositiveFinite(clampScaleFactor(1, session.owner.scale, options))) return;
		return {
			action: this.action,
			scale: session.owner.scale.clone(),
			distance,
			options
		};
	}
	propose(session, baseline) {
		if (!session.auxiliary) return void 0;
		let factor = session.primary.snapshot.position.distanceTo(session.auxiliary.position) / baseline.distance;
		if (!isPositiveFinite(factor)) return void 0;
		factor = clampScaleFactor(factor, baseline.scale, baseline.options);
		if (!isPositiveFinite(factor)) return void 0;
		const scale = baseline.scale.clone().multiplyScalar(factor);
		if (!isPositiveVector(scale)) return void 0;
		const center = session.primary.snapshot.position.clone().add(session.auxiliary.position).multiplyScalar(.5);
		return {
			action: this.action,
			factor,
			center,
			scale,
			apply: () => session.owner.scale.copy(scale)
		};
	}
};
//#endregion
//#region src/interaction/manipulation/drivers/TranslateDriver.ts
const PUSH_PULL_DEADZONE = .15;
const XR_STANDARD_THUMBSTICK_Y_AXIS = 3;
const DEFAULT_PUSH_PULL_SPEED = 1.5;
const MIN_RAY_DEPTH = .05;
/**
* Squared length below which a ray's cross product with world up is treated
* as zero, meaning the ray points straight up or down and the ray frame uses
* RAY_FRAME_FALLBACK_AXIS instead.
*/
const RAY_FRAME_PARALLEL_EPSILON_SQ = 1e-8;
/**
* Distance, in meters, at which the scaled distance equals the real one.
*/
const REFERENCE_SCALE_DISTANCE = 1.75;
/**
* Change in the scaled distance per meter of real distance, so owners look
* larger closer and smaller farther.
*/
const DISTANCE_SCALE_RATE$1 = .5;
/**
* Hand travel, in meters, that the ray ignores as the pinch starts.
*/
const RAY_DEADZONE_DISTANCE = .03;
/** Hand turn, in radians, that the ray ignores as the pinch starts. */
const RAY_DEADZONE_ANGLE = THREE.MathUtils.degToRad(1.6);
/** Hand turn, in radians, by which the ray follows the hand fully. */
const RAY_FULL_ANGLE = THREE.MathUtils.degToRad(7);
/** Shorter origin time constant while the hand reverses, in seconds. */
const RAY_REVERSAL_SMOOTHING_TIME = .018;
/** Angle between the remaining gap and the motion where reversal begins. */
const RAY_REVERSAL_START_ANGLE = THREE.MathUtils.degToRad(45);
/** Angle where the reversal time constant applies fully. */
const RAY_REVERSAL_FULL_ANGLE = THREE.MathUtils.degToRad(100);
/** Speed, in meters per second, below which the smoothed origin is still. */
const RAY_MIN_VELOCITY = .001;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const RAY_FRAME_FALLBACK_AXIS = new THREE.Vector3(0, 0, 1);
/** Grab offset used when a move has no ray capture. */
const ZERO_OFFSET = new THREE.Vector3();
const _rawDirection = new THREE.Vector3();
const _targetOrigin = new THREE.Vector3();
const _targetDirection = new THREE.Vector3();
const _previousOrigin = new THREE.Vector3();
const _gap = new THREE.Vector3();
const _rayPoint = new THREE.Vector3();
const _rayOffset = new THREE.Vector3();
const _rayFrameRotation = new THREE.Quaternion();
const _probePosition = new THREE.Vector3();
const _limitOffset = new THREE.Vector3();
const _frameForward = new THREE.Vector3();
const _frameRight = new THREE.Vector3();
const _frameUp = new THREE.Vector3();
const _frameBasis = new THREE.Matrix4();
const _slerpRotation = new THREE.Quaternion();
const _slerpPartial = new THREE.Quaternion();
/** Captures and proposes Translate data. It does not own sessions or events. */
var TranslateDriver = class {
	constructor(camera, timer) {
		this.camera = camera;
		this.timer = timer;
		this.action = ManipulationAction.Translate;
		this.viewerPosition = new THREE.Vector3();
		this.smoothedRay = new THREE.Ray();
		this.limitCorrection = new THREE.Vector3();
	}
	capture(session) {
		const snapshot = session.primary.snapshot;
		const options = session.config.translate ?? {};
		if (options.faceCamera && (options.mode !== void 0 && options.mode !== "capsule" && options.mode !== "cylindrical" && options.mode !== "spherical" || options.capsuleHalfHeight !== void 0 && (!Number.isFinite(options.capsuleHalfHeight) || options.capsuleHalfHeight < 0) || options.smoothing !== void 0 && (!Number.isFinite(options.smoothing) || options.smoothing < 0)) || !!options.pushPull && !resolvePushPull(options.pushPull) || !validDistanceLimits(options)) return;
		const worldPosition = session.owner.getWorldPosition(new THREE.Vector3());
		const viewerDistance = this.camera?.getWorldPosition(new THREE.Vector3()).distanceTo(worldPosition);
		const cameraDistance = options.scaleWithDistance ? viewerDistance : void 0;
		const hasLimits = options.minDistance !== void 0 || options.maxDistance !== void 0;
		const baseline = {
			action: this.action,
			worldPosition,
			sourcePosition: snapshot.position.clone(),
			options: { ...options },
			scale: session.owner.scale.clone(),
			cameraDistance: cameraDistance !== void 0 && isPositiveFinite(cameraDistance) && isPositiveVector(session.owner.scale) ? cameraDistance : void 0,
			distanceLimits: hasLimits && viewerDistance !== void 0 ? {
				min: Math.min(options.minDistance ?? 0, viewerDistance),
				max: Math.max(options.maxDistance ?? Infinity, viewerDistance)
			} : void 0,
			scaleOptions: cloneScaleOptions(session.config.scale)
		};
		if (snapshot.ray) {
			const { origin, direction } = snapshot.ray;
			baseline.rayDepth = direction.dot(session.primary.capture.point.clone().sub(origin));
			const rayPoint = snapshot.ray.at(baseline.rayDepth, new THREE.Vector3());
			baseline.rayOffset = worldPosition.clone().sub(rayPoint);
			if (options.faceCamera) baseline.rayOffset.applyQuaternion(rayFrame(direction, _rayFrameRotation).invert());
			if (options.raySmoothing) {
				const unit = direction.clone().normalize();
				baseline.raySmoothing = {
					startOrigin: origin.clone(),
					startDirection: unit.clone(),
					origin: origin.clone(),
					direction: unit,
					velocity: new THREE.Vector3(),
					weight: 0
				};
			}
		}
		return baseline;
	}
	propose(session, baseline) {
		const snapshot = session.primary.snapshot;
		const viewer = this.camera?.getWorldPosition(this.viewerPosition);
		let point;
		let worldPosition;
		if (snapshot.ray && baseline.rayDepth !== void 0 && baseline.rayOffset) {
			const ray = this.smoothRay(baseline, snapshot.ray);
			baseline.rayDepth = this.pushPull(session, baseline, ray, baseline.rayDepth, viewer);
			point = ray.at(baseline.rayDepth, new THREE.Vector3());
			worldPosition = this.rayWorldPosition(baseline, ray, baseline.rayDepth, viewer, new THREE.Vector3());
		} else {
			const moved = snapshot.position.clone().sub(baseline.sourcePosition);
			point = session.primary.capture.point.clone().add(moved);
			worldPosition = baseline.worldPosition.clone().add(moved);
		}
		point.add(this.limitDistance(baseline, worldPosition, viewer, this.limitCorrection));
		const delta = worldPosition.clone().sub(baseline.worldPosition);
		const parent = session.owner.parent;
		parent?.updateWorldMatrix(true, false);
		const localPosition = worldPositionToLocal(worldPosition, parent?.matrixWorld);
		const localQuaternion = baseline.options.faceCamera ? faceCameraQuaternion(worldPosition, viewer, parent?.getWorldQuaternion(new THREE.Quaternion()), baseline.options.mode, baseline.options.capsuleHalfHeight ?? .25) : void 0;
		const scale = this.scaleWithDistance(baseline, worldPosition, viewer);
		const rotationAlpha = this.timer ? faceCameraSlerpAlpha(baseline.options.smoothing ?? .1, this.timer.getDelta()) : 1;
		if (!isFiniteVector(point) || !isFiniteVector(delta) || !isFiniteVector(worldPosition) || !isFiniteVector(localPosition)) return;
		return {
			action: this.action,
			point,
			delta,
			position: localPosition,
			worldPosition,
			scale,
			apply: () => {
				if (!isFiniteVector(localPosition)) return;
				session.owner.position.copy(localPosition);
				if (baseline.cameraDistance !== void 0) session.owner.scale.copy(scale);
				if (localQuaternion) session.owner.quaternion.slerp(localQuaternion, rotationAlpha);
			}
		};
	}
	/**
	* Returns the ray that drives the move. With `raySmoothing`, the raw ray is
	* held by the deadzone, blended in by the unlock ramp, and then eased once
	* per frame. Without a timer it follows the blended ray directly. The
	* smoothed ray is reused by the next call, so callers must not keep it.
	*/
	smoothRay(baseline, raw) {
		const state = baseline.raySmoothing;
		if (!state) return raw;
		const rawDirection = _rawDirection.copy(raw.direction).normalize();
		state.weight = Math.max(state.weight, rayUnlockWeight(state, raw.origin, rawDirection));
		const targetOrigin = _targetOrigin.copy(state.startOrigin).lerp(raw.origin, state.weight);
		const targetDirection = slerpDirection(_targetDirection.copy(state.startDirection), rawDirection, state.weight);
		if (this.timer) this.easeRay(state, targetOrigin, targetDirection, this.timer);
		else {
			state.origin.copy(targetOrigin);
			state.direction.copy(targetDirection);
		}
		return this.smoothedRay.set(state.origin, state.direction);
	}
	/**
	* Eases the smoothed ray toward the target ray, once per frame, and tracks
	* the smoothed origin's velocity for reversals.
	*/
	easeRay(state, targetOrigin, targetDirection, timer) {
		const time = timer.getElapsed();
		const deltaTime = timer.getDelta();
		if (state.time === time) return;
		state.time = time;
		if (!isPositiveFinite(deltaTime)) return;
		const previous = _previousOrigin.copy(state.origin);
		state.origin.lerp(targetOrigin, smoothingAlpha(deltaTime, originSmoothingTime(state, targetOrigin)));
		state.velocity.subVectors(state.origin, previous).divideScalar(deltaTime);
		slerpDirection(state.direction, targetDirection, smoothingAlpha(deltaTime, MANIPULATION_EASE_SECONDS));
	}
	/**
	* Writes the owner's world position for a grab point at `depth` along `ray`
	* into `target`. The capture offset turns with the ray when the owner faces
	* the camera and scales with the owner when `scaleWithDistance` is on.
	*/
	rayWorldPosition(baseline, ray, depth, viewer, target) {
		const point = ray.at(depth, _rayPoint);
		const offset = _rayOffset.copy(baseline.rayOffset ?? ZERO_OFFSET);
		if (baseline.options.faceCamera) offset.applyQuaternion(rayFrame(ray.direction, _rayFrameRotation));
		const position = target.copy(point).add(offset);
		if (baseline.cameraDistance === void 0 || !viewer) return position;
		for (let pass = 0; pass < 2; pass++) {
			const factor = this.distanceScaleFactor(baseline, position, viewer);
			position.copy(point).addScaledVector(offset, factor);
		}
		return position;
	}
	/**
	* Moves `worldPosition` back within the distance limits from the viewer and
	* writes the correction that was applied into `correction`.
	*/
	limitDistance(baseline, worldPosition, viewer, correction) {
		correction.set(0, 0, 0);
		const limits = baseline.distanceLimits;
		if (!limits || !viewer) return correction;
		const offset = _limitOffset.copy(worldPosition).sub(viewer);
		const distance = offset.length();
		if (!isPositiveFinite(distance)) return correction;
		const clamped = THREE.MathUtils.clamp(distance, limits.min, limits.max);
		if (clamped === distance) return correction;
		correction.copy(offset).multiplyScalar(clamped / distance - 1);
		worldPosition.add(correction);
		return correction;
	}
	/**
	* Moves the grab point along the ray with the thumbstick's forward axis,
	* keeping the owner within the distance limits from the viewer.
	*/
	pushPull(session, baseline, ray, depth, viewer) {
		const speed = resolvePushPull(baseline.options.pushPull);
		const gamepad = session.primary.snapshot.controller.gamepad;
		const stick = gamepad?.mapping === "xr-standard" ? gamepad.axes[XR_STANDARD_THUMBSTICK_Y_AXIS] : void 0;
		if (!speed || !this.timer || stick === void 0 || !Number.isFinite(stick) || Math.abs(stick) < PUSH_PULL_DEADZONE) return depth;
		const time = this.timer.getElapsed();
		if (baseline.pushPullTime === time) return depth;
		baseline.pushPullTime = time;
		const next = Math.max(Math.min(MIN_RAY_DEPTH, depth), depth * Math.exp(-stick * speed * this.timer.getDelta()));
		const limits = baseline.distanceLimits;
		if (!limits || !viewer) return next;
		const current = this.rayWorldPosition(baseline, ray, depth, viewer, _probePosition).distanceTo(viewer);
		const candidate = this.rayWorldPosition(baseline, ray, next, viewer, _probePosition).distanceTo(viewer);
		if (candidate > current && candidate > limits.max) return depth;
		if (candidate < current && candidate < limits.min) return depth;
		return next;
	}
	scaleWithDistance(baseline, worldPosition, viewer) {
		const scale = baseline.scale.clone();
		if (baseline.cameraDistance === void 0 || !viewer) return scale;
		return scale.multiplyScalar(this.distanceScaleFactor(baseline, worldPosition, viewer));
	}
	/** Returns the distance scale factor at `worldPosition`, or 1 if invalid. */
	distanceScaleFactor(baseline, worldPosition, viewer) {
		if (baseline.cameraDistance === void 0) return 1;
		const factor = clampScaleFactor(sizeDistance(viewer.distanceTo(worldPosition)) / sizeDistance(baseline.cameraDistance), baseline.scale, baseline.scaleOptions);
		return isPositiveFinite(factor) ? factor : 1;
	}
};
/**
* Returns the distance that sets an owner's scale at a real `distance` from
* the viewer. Scale is the ratio of this value now to its value at capture.
* It stays positive for any distance, since DISTANCE_SCALE_RATE is below 1.
*/
function sizeDistance(distance) {
	return REFERENCE_SCALE_DISTANCE + DISTANCE_SCALE_RATE$1 * (distance - REFERENCE_SCALE_DISTANCE);
}
/**
* Writes the rotation of the ray-hit frame into `target`: forward along
* `direction`, right horizontal, and up perpendicular to both.
*/
function rayFrame(direction, target) {
	const forward = _frameForward.copy(direction).normalize();
	const right = _frameRight.copy(forward).cross(WORLD_UP);
	if (right.lengthSq() < RAY_FRAME_PARALLEL_EPSILON_SQ) right.copy(forward).cross(RAY_FRAME_FALLBACK_AXIS);
	right.normalize();
	const up = _frameUp.copy(right).cross(forward);
	return target.setFromRotationMatrix(_frameBasis.makeBasis(right, up, forward.negate()));
}
/** Deadzone and ramp weight: 0 inside the deadzone, 1 at full engagement. */
function rayUnlockWeight(state, origin, direction) {
	const distance = origin.distanceTo(state.startOrigin);
	const angle = direction.angleTo(state.startDirection);
	return Math.max(THREE.MathUtils.clamp((distance - RAY_DEADZONE_DISTANCE) / .07, 0, 1), THREE.MathUtils.clamp((angle - RAY_DEADZONE_ANGLE) / (RAY_FULL_ANGLE - RAY_DEADZONE_ANGLE), 0, 1));
}
/**
* Origin time constant, shortened as the remaining gap turns against the
* smoothed velocity so reversals do not lag behind the hand.
*/
function originSmoothingTime(state, target) {
	const gap = _gap.subVectors(target, state.origin);
	if (state.velocity.length() < RAY_MIN_VELOCITY || gap.lengthSq() === 0) return MANIPULATION_EASE_SECONDS;
	const reversal = THREE.MathUtils.clamp((gap.angleTo(state.velocity) - RAY_REVERSAL_START_ANGLE) / (RAY_REVERSAL_FULL_ANGLE - RAY_REVERSAL_START_ANGLE), 0, 1);
	return THREE.MathUtils.lerp(MANIPULATION_EASE_SECONDS, RAY_REVERSAL_SMOOTHING_TIME, reversal);
}
/** Rotates unit vector `from` toward unit vector `to` by `t` in place. */
function slerpDirection(from, to, t) {
	const rotation = _slerpRotation.setFromUnitVectors(from, to);
	return from.applyQuaternion(_slerpPartial.identity().slerp(rotation, t)).normalize();
}
/** Returns the push/pull speed, or undefined when disabled or invalid. */
function resolvePushPull(value) {
	if (!value) return void 0;
	const speed = (value === true ? void 0 : value.speed) ?? DEFAULT_PUSH_PULL_SPEED;
	return isPositiveFinite(speed) ? speed : void 0;
}
function validDistanceLimits({ minDistance, maxDistance }) {
	if (minDistance !== void 0 && !(minDistance >= 0)) return false;
	if (maxDistance !== void 0 && !(maxDistance > 0)) return false;
	return (minDistance ?? 0) <= (maxDistance ?? Infinity);
}
//#endregion
//#region src/interaction/manipulation/ManipulationManager.ts
/**
* Private runtime used by Interaction. It does not observe input or raycast.
* It is exported only so the sibling Interaction module can construct it.
*/
var ManipulationManager = class {
	constructor(dispatch, suppressSource, camera, timer) {
		this.dispatch = dispatch;
		this.suppressSource = suppressSource;
		this.sessions = /* @__PURE__ */ new Map();
		this.roles = /* @__PURE__ */ new Map();
		this.rotateDriver = new RotateDriver();
		this.scaleDriver = new ScaleDriver();
		this.translateDriver = new TranslateDriver(camera, timer);
		this.resizeDriver = new ResizeDriver(timer);
	}
	resolve(path) {
		let childHandle;
		let hasChildHandle = false;
		let handle;
		for (const current of path) {
			if (isUIElement(current) && getUIElementKind(current) === "overlay") return;
			const options = current.xb;
			if (!hasChildHandle && options?.manipulationHandle !== void 0) {
				hasChildHandle = true;
				handle = current;
				const action = options.manipulationHandle === "none" ? ManipulationAction.None : options.manipulationHandle.action;
				if (action !== void 0 && !isHandleAction(action)) return void 0;
				childHandle = action;
			}
			if (options?.manipulation !== void 0) {
				if (options.manipulation === false || options.manipulationHandle !== void 0) return;
				const config = normalizeManipulationConfig(options.manipulation);
				if (!config) return void 0;
				const edge = getCardEdge(current);
				if (edge && !hasChildHandle && !edge.translateFromSurface) return;
				const requested = hasChildHandle ? childHandle : config.handle;
				if (requested === ManipulationAction.None) return void 0;
				if (requested !== void 0) return isManipulationActionEnabled(config, requested) ? {
					owner: current,
					action: requested,
					handle
				} : void 0;
				const primaryActions = [config.translate && ManipulationAction.Translate, config.rotate && ManipulationAction.Rotate].filter(Boolean);
				if (primaryActions.length === 1) return {
					owner: current,
					action: primaryActions[0],
					handle
				};
				if (primaryActions.length === 0 && config.scale) return {
					owner: current,
					handle
				};
				return;
			}
		}
	}
	/** Starts a primary session after Interaction has dispatched Select start. */
	tryStart(capture, snapshot) {
		if (snapshot.sourceType === "gaze" || capture.source !== snapshot.controller || this.roles.has(snapshot.controller)) return false;
		const resolution = capture.manipulation;
		if (!resolution || this.sessions.has(resolution.owner)) return false;
		const config = normalizeManipulationConfig(resolution.owner.xb?.manipulation);
		if (!config) return false;
		const session = {
			owner: resolution.owner,
			ownerParent: resolution.owner.parent,
			config,
			primary: {
				capture,
				snapshot: new InteractionSourceState(snapshot.controller).copyFrom(snapshot)
			},
			primaryAction: resolution.action === ManipulationAction.Scale ? void 0 : resolution.action
		};
		if (getCardEdge(session.owner) && resolution.handle) session.cardEdge = true;
		const baseline = session.primaryAction ? this.captureBaseline(session, session.primaryAction) : void 0;
		if (session.primaryAction && !baseline) return false;
		this.sessions.set(session.owner, session);
		suspendTransformScripts(session.owner);
		this.roles.set(snapshot.controller, session);
		try {
			if (session.primaryAction && baseline && !this.beginPhase(session, session.primaryAction, baseline)) {
				this.removeSession(session, false);
				return false;
			}
			return true;
		} catch (error) {
			this.removeSession(session, false);
			throw error;
		}
	}
	/** Claims a free spatial Select for Scale before normal target resolution. */
	tryClaimScale(snapshot) {
		if (snapshot.sourceType === "gaze" || this.roles.has(snapshot.controller)) return false;
		let eligible;
		for (const session of this.sessions.values()) {
			if (!session.config.scale || session.auxiliary) continue;
			if (eligible) return false;
			eligible = session;
		}
		if (!eligible) return false;
		const session = eligible;
		const auxiliary = new InteractionSourceState(snapshot.controller).copyFrom(snapshot);
		const baseline = this.captureBaseline(session, ManipulationAction.Scale, auxiliary);
		if (baseline?.action !== ManipulationAction.Scale) return false;
		try {
			if (session.phase) this.finishPhase(session, "end");
			session.auxiliary = auxiliary;
			this.roles.set(snapshot.controller, session);
			if (!this.beginPhase(session, ManipulationAction.Scale, baseline)) {
				this.removeSession(session, true);
				return false;
			}
			return true;
		} catch (error) {
			this.removeSession(session, true);
			throw error;
		}
	}
	/** Runs a one-shot Scale phase for simulator and equivalent private intents. */
	applyScaleIntent(capture, snapshot, requestedFactor) {
		if (snapshot.sourceType === "gaze" || capture.source !== snapshot.controller || this.roles.has(snapshot.controller) || !isPositiveFinite(requestedFactor)) return false;
		const resolution = capture.manipulation;
		if (!resolution || this.sessions.has(resolution.owner)) return false;
		const config = normalizeManipulationConfig(resolution.owner.xb?.manipulation);
		if (!config?.scale || !isPositiveVector(resolution.owner.scale)) return false;
		const factor = clampScaleFactor(requestedFactor, resolution.owner.scale, config.scale);
		if (!isPositiveFinite(factor)) return false;
		const scale = resolution.owner.scale.clone().multiplyScalar(factor);
		if (!isPositiveVector(scale)) return false;
		const session = {
			owner: resolution.owner,
			ownerParent: resolution.owner.parent,
			config,
			primary: {
				capture,
				snapshot: new InteractionSourceState(snapshot.controller).copyFrom(snapshot)
			},
			primaryAction: resolution.action,
			phase: {
				action: ManipulationAction.Scale,
				baseline: {
					action: ManipulationAction.Scale,
					scale: resolution.owner.scale.clone(),
					distance: 1,
					options: { ...config.scale }
				},
				defaultPrevented: false
			}
		};
		const proposal = {
			action: ManipulationAction.Scale,
			factor,
			center: resolution.owner.getWorldPosition(new THREE.Vector3()),
			scale,
			apply: () => resolution.owner.scale.copy(scale)
		};
		const phase = session.phase;
		this.dispatchPhase(session, phase, "start", proposal);
		if (!phase.defaultPrevented) proposal.apply();
		this.dispatchPhase(session, phase, "update", proposal);
		session.phase = void 0;
		this.dispatchPhase(session, phase, "end", proposal);
		return true;
	}
	/** Updates active sessions from Interaction's current frame snapshots. */
	update(snapshots) {
		for (const snapshot of snapshots) {
			const session = this.roles.get(snapshot.controller);
			if (!session) continue;
			if (session.primary.snapshot.controller === snapshot.controller) session.primary.snapshot.copyFrom(snapshot);
			else if (session.auxiliary?.controller === snapshot.controller) session.auxiliary.copyFrom(snapshot);
		}
		for (const session of this.sessions.values()) {
			if (!this.validate(session)) continue;
			this.updateSession(session);
		}
	}
	/** Ends the role held by a source. Returns true when the source was claimed. */
	end(source, finalSnapshot) {
		const session = this.roles.get(source);
		if (!session) return false;
		const updated = Boolean(finalSnapshot);
		if (finalSnapshot) {
			if (session.primary.snapshot.controller === source) session.primary.snapshot.copyFrom(finalSnapshot);
			else if (session.auxiliary?.controller === source) session.auxiliary.copyFrom(finalSnapshot);
			this.updateSession(session, session.primary.snapshot.controller === source);
		}
		if (session.primary.snapshot.controller === source) {
			this.finishSession(session, "end", true, updated);
			return true;
		}
		if (session.auxiliary?.controller === source) {
			this.finishAuxiliary(session, source, "end", updated);
			return true;
		}
		return false;
	}
	cancelSource(source) {
		const session = this.roles.get(source);
		if (!session) return false;
		if (session.primary.snapshot.controller === source) {
			this.finishSession(session, "cancel", true);
			return true;
		}
		if (session.auxiliary?.controller === source) {
			this.finishAuxiliary(session, source, "cancel");
			return true;
		}
		return false;
	}
	cancelOwner(owner) {
		const session = this.sessions.get(owner);
		if (!session) return false;
		this.finishSession(session, "cancel", true);
		return true;
	}
	isManipulating(object) {
		return object ? this.sessions.has(object) : this.sessions.size > 0;
	}
	isSourceActive(source) {
		return this.roles.has(source);
	}
	validate(session) {
		const current = normalizeManipulationConfig(session.owner.xb?.manipulation);
		const edge = getCardEdge(session.owner);
		if (!current || !session.owner.visible || session.owner.parent !== session.ownerParent || !objectIsDescendantOf(session.primary.capture.surface, session.owner) || session.cardEdge && !edge) {
			this.cancelOwner(session.owner);
			return false;
		}
		if (session.phase?.action === ManipulationAction.Scale && !current.scale) {
			const auxiliary = session.auxiliary;
			session.config = current;
			if (auxiliary) this.finishAuxiliary(session, auxiliary.controller, "cancel");
			else this.finishPhase(session, "cancel");
			return false;
		}
		if (session.primaryAction && !isManipulationActionEnabled(current, session.primaryAction)) {
			this.cancelOwner(session.owner);
			return false;
		}
		session.config = current;
		return true;
	}
	removeSession(session, suppressAuxiliary) {
		session.phase = void 0;
		if (this.sessions.get(session.owner) === session) {
			this.sessions.delete(session.owner);
			resumeTransformScripts(session.owner);
		}
		if (this.roles.get(session.primary.snapshot.controller) === session) this.roles.delete(session.primary.snapshot.controller);
		if (session.auxiliary) {
			if (this.roles.get(session.auxiliary.controller) === session) this.roles.delete(session.auxiliary.controller);
			if (suppressAuxiliary && session.auxiliary.selected) this.suppressSource(session.auxiliary.controller);
		}
	}
	startPhase(session, action) {
		const baseline = this.captureBaseline(session, action);
		return baseline ? this.beginPhase(session, action, baseline) : false;
	}
	beginPhase(session, action, baseline) {
		session.phase = {
			action,
			baseline,
			defaultPrevented: false
		};
		const phase = session.phase;
		const proposal = this.propose(session);
		if (!proposal) {
			session.phase = void 0;
			return false;
		}
		phase.lastProposal = proposal;
		try {
			this.dispatchPhase(session, phase, "start", proposal);
		} catch (error) {
			if (session.phase === phase) session.phase = void 0;
			throw error;
		}
		return true;
	}
	finishPhase(session, phase, reuseLastProposal = false) {
		const active = session.phase;
		if (!active) return;
		const proposal = this.release(session, active, reuseLastProposal ? active.lastProposal ?? this.propose(session) : this.propose(session) ?? active.lastProposal);
		session.phase = void 0;
		this.dispatchPhase(session, active, phase, proposal);
	}
	/**
	* Proposes and applies the current frame. A `releasing` update already
	* carries the size a released Resize snaps back to, so no event reports an
	* overshoot that is never drawn.
	*/
	updateSession(session, releasing = false) {
		if (!session.phase) return;
		const proposed = this.propose(session);
		const proposal = releasing ? this.releasedProposal(session, session.phase, proposed) : proposed;
		if (!proposal) return;
		session.phase.lastProposal = proposal;
		if (!session.phase.defaultPrevented) proposal.apply();
		try {
			this.dispatchPhase(session, session.phase, "update", proposal);
		} catch (error) {
			this.removeSession(session, true);
			throw error;
		}
	}
	finishSession(session, phase, suppressAuxiliary, reuseLastProposal = false) {
		const active = session.phase;
		const proposal = active ? this.release(session, active, reuseLastProposal ? active.lastProposal ?? this.propose(session) : this.propose(session) ?? active.lastProposal) : void 0;
		this.removeSession(session, suppressAuxiliary);
		if (active) this.dispatchPhase(session, active, phase, proposal);
	}
	finishAuxiliary(session, source, phase, reuseLastProposal = false) {
		let phaseFinished = false;
		try {
			this.finishPhase(session, phase, reuseLastProposal);
			phaseFinished = true;
		} finally {
			this.releaseAuxiliaryRole(session, source);
			if (!phaseFinished) this.removeSession(session, true);
		}
		if (!session.primaryAction) return;
		try {
			if (this.startPhase(session, session.primaryAction)) return;
		} catch (error) {
			this.removeSession(session, true);
			throw error;
		}
		this.removeSession(session, true);
	}
	releaseAuxiliaryRole(session, source) {
		if (this.roles.get(source) === session) this.roles.delete(source);
		if (session.auxiliary?.controller === source) session.auxiliary = void 0;
	}
	captureBaseline(session, action, auxiliary = session.auxiliary) {
		session.owner.updateWorldMatrix(true, false);
		if (action === ManipulationAction.Translate) return this.translateDriver.capture(session);
		if (action === ManipulationAction.Rotate) return this.rotateDriver.capture(session);
		if (action === ManipulationAction.Resize) return this.resizeDriver.capture(session);
		return this.scaleDriver.capture(session, auxiliary);
	}
	propose(session) {
		const baseline = session.phase?.baseline;
		if (!baseline) return void 0;
		if (baseline.action === ManipulationAction.Translate) return this.translateDriver.propose(session, baseline);
		if (baseline.action === ManipulationAction.Rotate) return this.rotateDriver.propose(session, baseline);
		if (baseline.action === ManipulationAction.Resize) return this.resizeDriver.propose(session, baseline);
		return this.scaleDriver.propose(session, baseline);
	}
	/** Commits a released Resize that overshot its limits back to them. */
	release(session, active, proposal) {
		const released = this.releasedProposal(session, active, proposal);
		if (released && released !== proposal && !active.defaultPrevented) released.apply();
		return released;
	}
	/** Returns the proposal a released phase commits, without applying it. */
	releasedProposal(session, active, proposal) {
		const baseline = active.baseline;
		if (!proposal || baseline.action !== ManipulationAction.Resize) return proposal;
		return this.resizeDriver.release(session, baseline, proposal);
	}
	dispatchPhase(session, active, phase, proposal) {
		if (!proposal) return;
		const preventState = { value: active.defaultPrevented };
		const propagationState = { stopped: false };
		for (const script of session.primary.capture.scriptPath) {
			const event = createEvent(session, script, phase, proposal, preventState, propagationState);
			this.dispatch(script, event);
			if (propagationState.stopped) break;
		}
		if (phase === "start") active.defaultPrevented = preventState.value;
	}
};
function getCardEdge(owner) {
	const candidate = owner;
	if (!isUIElement(owner) || getUIElementKind(owner) !== "card" || !candidate.edge) return;
	return candidate.edge;
}
function createEvent(session, currentTarget, phase, proposal, preventState, propagationState) {
	const common = {
		phase,
		action: proposal.action,
		source: session.primary.snapshot.source,
		sources: Object.freeze([session.primary.snapshot.source, session.auxiliary?.source].filter(Boolean)),
		target: session.primary.capture.target,
		surface: session.primary.capture.surface,
		owner: session.owner,
		currentTarget,
		defaultPrevented: preventState.value,
		preventDefault() {
			if (phase === "start") preventState.value = true;
		},
		stopPropagation() {
			propagationState.stopped = true;
		}
	};
	if (proposal.action === ManipulationAction.Translate) return withDefaultPrevented({
		...common,
		action: proposal.action,
		point: proposal.point.clone(),
		delta: proposal.delta.clone(),
		position: proposal.position.clone(),
		worldPosition: proposal.worldPosition.clone(),
		scale: proposal.scale.clone()
	}, preventState);
	if (proposal.action === ManipulationAction.Rotate) return withDefaultPrevented({
		...common,
		action: proposal.action,
		angle: proposal.angle,
		quaternion: proposal.quaternion.clone()
	}, preventState);
	if (proposal.action === ManipulationAction.Resize) return withDefaultPrevented({
		...common,
		action: proposal.action,
		width: proposal.width,
		height: proposal.height,
		position: proposal.position.clone()
	}, preventState);
	return withDefaultPrevented({
		...common,
		action: proposal.action,
		factor: proposal.factor,
		center: proposal.center.clone(),
		scale: proposal.scale.clone()
	}, preventState);
}
function withDefaultPrevented(event, state) {
	Object.defineProperty(event, "defaultPrevented", {
		enumerable: true,
		get: () => state.value
	});
	return event;
}
//#endregion
//#region src/interaction/Interaction.ts
const DEFAULT_LONG_SELECT_DURATION = .75;
const SCROLL_DRAG_THRESHOLD = 6;
const WHEEL_SCALE_SPEED = .001;
const NOOP_PROPAGATION = () => {};
/** Owns all logical target, hover, capture, completion, and cancellation state. */
var Interaction = class {
	constructor(dependencies) {
		this.gazeDwell = new GazeDwell();
		this.sourceStates = /* @__PURE__ */ new Map();
		this.frameSnapshots = [];
		this.rawIntersections = /* @__PURE__ */ new Map();
		this.resolvedRays = /* @__PURE__ */ new Map();
		this.hoverPaths = /* @__PURE__ */ new Map();
		this.captures = /* @__PURE__ */ new Map();
		this.cursorSlots = /* @__PURE__ */ new WeakMap();
		this.exclusiveControls = /* @__PURE__ */ new Map();
		this.touches = /* @__PURE__ */ new Map();
		this.suppressedUntilRelease = /* @__PURE__ */ new Set();
		this.scaleIntents = /* @__PURE__ */ new Map();
		this.wheelIntents = /* @__PURE__ */ new Map();
		this.frameSources = /* @__PURE__ */ new Set();
		this.nextFrameSources = /* @__PURE__ */ new Set();
		this.registry = new HitRegistry(dependencies.camera);
		this.callbacks = dependencies.callbacks;
		this.scene = dependencies.scene;
		this.manipulation = new ManipulationManager((script, event) => this.callbacks.invokeManipulation(script, event), (controller) => this.suppressedUntilRelease.add(controller), dependencies.camera, dependencies.timer);
		this.reticleOptions = dependencies.reticleOptions ?? new ReticleOptions();
		this.reticle = dependencies.reticle ?? new ReticlePresenter(this.reticleOptions, dependencies.camera);
		this.longSelectDuration = dependencies.longSelectDuration ?? DEFAULT_LONG_SELECT_DURATION;
		this.raycastMode = dependencies.raycastMode ?? "continuous";
		this.resolver = new HitResolver(this.callbacks, this.manipulation, this.registry);
		this.directTouch = new DirectTouch(this.registry, this.resolver);
	}
	setLongSelectDuration(seconds) {
		if (!Number.isFinite(seconds) || seconds < 0) throw new Error("Options.interaction.longSelectDuration must be finite and nonnegative.");
		this.longSelectDuration = seconds;
	}
	setRaycastMode(mode) {
		this.raycastMode = mode;
	}
	/** Replaces all sampled physical interaction state for one engine frame. */
	update(frame, deltaSeconds = 0) {
		const nextSources = this.nextFrameSources;
		nextSources.clear();
		for (const input of frame.raySources) nextSources.add(input.controller);
		for (const input of frame.directTouches) nextSources.add(input.controller);
		for (const controller of this.frameSources) if (!nextSources.has(controller)) this.removeSource(controller, "source-lost");
		this.nextFrameSources = this.frameSources;
		this.frameSources = nextSources;
		for (const [controller, capture] of this.captures) if (capture.kind === "target") {
			const reason = selectionInvalidReason(capture.selection, capture.ancestry, capture.semanticControl !== void 0 && isSemanticControlDisabled(capture.semanticControl));
			if (reason) this.cancelCapture(controller, reason);
			else if (capture.scroll && isSemanticControlDisabled(capture.scroll.owner)) this.cancelCapture(controller, "disabled");
		}
		const snapshots = this.frameSnapshots;
		snapshots.length = 0;
		const touchContacts = this.directTouch.update(frame.directTouches);
		for (const contact of touchContacts) {
			const snapshot = this.processTouchContact(contact);
			if (contact.phase !== "end") snapshots.push(snapshot);
		}
		const deliberate = this.hasDeliberateInput(frame);
		for (const input of frame.raySources) {
			const snapshot = this.updateRay(input, deltaSeconds, deliberate);
			if (snapshot) snapshots.push(snapshot);
		}
		for (const [controller, factor] of this.scaleIntents) this.applyScaleIntent(controller, factor, "scale");
		this.scaleIntents.clear();
		for (const [controller, delta] of this.wheelIntents) this.applyWheelIntent(controller, delta);
		this.wheelIntents.clear();
		if (snapshots.length > 0) try {
			this.manipulation.update(snapshots);
		} catch (error) {
			this.cancelFailedManipulations(error);
		}
		for (const [controller, capture] of this.captures) if ((capture.kind === "auxiliary" || capture.kind === "target" && capture.action === "manipulate") && this.manipulation.isSourceActive(controller) === false) this.cancelCapture(controller, "disabled");
		for (const snapshot of snapshots) {
			const capture = this.captures.get(snapshot.controller);
			if (!capture) continue;
			try {
				if (capture.kind === "target") {
					this.updateScrollCapture(capture, snapshot);
					this.updateLongSelect(capture, snapshot, deltaSeconds);
					this.updateSemantic(capture, snapshot);
				}
				this.invokeGlobal(capture, "onSelecting", this.createSelectEvent(snapshot.controller, capture));
			} catch (error) {
				this.cancelFailedCapture(snapshot.controller, error);
			}
		}
	}
	clear() {
		for (const controller of this.frameSources) this.removeSource(controller, "source-lost");
		this.directTouch.clear();
		this.frameSnapshots.length = 0;
		this.rawIntersections.clear();
		this.frameSources.clear();
		this.nextFrameSources.clear();
		this.exclusiveControls.clear();
		this.scaleIntents.clear();
		this.wheelIntents.clear();
	}
	registerHitSurface(physical, logical, options) {
		return this.registry.register(physical, logical, options);
	}
	/**
	* Installs the UI runtime's focus policy without owning a second input path.
	* The handler runs when any source starts a selection, before object
	* callbacks, with the pressed surface or undefined for empty space.
	*/
	setSelectionFocusHandler(handler) {
		this.focusHandler = handler;
	}
	/** Refreshes bounded direct-touch candidates found by the lifecycle pass. */
	syncTouchCandidates(candidates) {
		this.registry.setWorldTouchCandidates(candidates);
	}
	/** Cancels captures that belong to an object before its Script is disposed. */
	cancelObject(object, reason = "removed") {
		for (const [controller, capture] of this.captures) if (capture.kind === "target" && selectionBelongsTo(capture.selection, object)) this.cancelCapture(controller, reason);
		for (const [controller, touch] of this.touches) {
			if (!selectionBelongsTo(touch.selection, object)) continue;
			const contact = this.directTouch.remove(controller);
			if (contact) this.processTouchContact(contact);
		}
		for (const [controller, resolved] of this.resolvedRays) if (objectIsDescendantOf(resolved.surface, object)) {
			this.clearResolvedRay(controller);
			this.reticle.clear(controller);
		}
	}
	removeSource(controller, reason = "source-lost") {
		this.cancelCapture(controller, reason);
		const contact = this.directTouch.remove(controller);
		if (contact) this.processTouchContact(contact);
		this.finishTouch(controller);
		this.clearResolvedRay(controller);
		this.reticle.clear(controller);
		this.sourceStates.delete(controller);
		this.rawIntersections.delete(controller);
		this.hoverPaths.delete(controller);
		this.gazeDwell.remove(controller);
		this.suppressedUntilRelease.delete(controller);
		this.scaleIntents.delete(controller);
		this.wheelIntents.delete(controller);
	}
	getSourceSnapshot(controller) {
		return this.sourceStates.get(controller);
	}
	getResolvedRay(controller) {
		return this.resolvedRays.get(controller);
	}
	isPointingAt(object) {
		for (const resolved of this.resolvedRays.values()) if (objectIsDescendantOf(resolved.surface, object)) return true;
		return false;
	}
	isSelectingAt(object) {
		for (const capture of this.captures.values()) if (captureSelects(capture, object)) return true;
		return false;
	}
	/** Whether `controller` is selecting but started on nothing interactive. */
	isSelectingNothing(controller) {
		return this.captures.get(controller)?.kind === "none";
	}
	isHovered(object) {
		for (const resolved of this.resolvedRays.values()) if (objectIsDescendantOf(resolved.target ?? resolved.surface, object)) return true;
		return false;
	}
	getIntersectionAt(object, controller) {
		let match;
		let matchIndex = Number.POSITIVE_INFINITY;
		for (const [source, resolved] of this.resolvedRays) {
			if (controller && source !== controller) continue;
			if (!objectIsDescendantOf(resolved.surface, object)) continue;
			const index = controllerIndex(source);
			if (index < matchIndex) {
				match = resolved;
				matchIndex = index;
			}
		}
		return match ? clonePublicIntersection(match.intersection, match.surface) : null;
	}
	/**
	* Writes up to two internal cursor points on `object`, one slot per
	* pointer, and whether each slot has one in `present`. A pointer keeps its
	* slot while another leaves, and free slots fill in controller order. A
	* pointer that holds a capture on `object` keeps its slot and last point on
	* it while its ray is elsewhere. When `selecting` is given, also writes
	* whether each slot's controller is selecting the object, as isSelectingAt
	* reports for all controllers.
	*/
	writeCursorPointsAt(object, first, second, present, selecting) {
		let slots = this.cursorSlots.get(object);
		if (!slots) {
			slots = [createCursorSlot(), createCursorSlot()];
			this.cursorSlots.set(object, slots);
		}
		for (const slot of slots) {
			const controller = slot.controller;
			if (controller && !this.pointsAt(controller, object) && !(slot.hasPoint && this.controllerSelects(controller, object))) slot.controller = void 0;
		}
		for (const slot of slots) {
			if (slot.controller) continue;
			slot.controller = this.nextCursorController(object, slots);
			slot.hasPoint = false;
		}
		object.updateWorldMatrix(true, false);
		for (let index = 0; index < slots.length; index++) {
			const slot = slots[index];
			const target = index === 0 ? first : second;
			const controller = slot.controller;
			const resolved = controller && this.resolvedRays.get(controller);
			if (resolved && objectIsDescendantOf(resolved.surface, object)) {
				target.copy(resolved.intersection.point);
				object.worldToLocal(slot.localPoint.copy(target));
				slot.hasPoint = true;
			} else if (slot.hasPoint) object.localToWorld(target.copy(slot.localPoint));
			present[index] = slot.hasPoint;
			if (selecting) selecting[index] = slot.hasPoint && this.controllerSelects(controller, object);
		}
	}
	pointsAt(controller, object) {
		const resolved = this.resolvedRays.get(controller);
		return !!resolved && objectIsDescendantOf(resolved.surface, object);
	}
	/**
	* Returns the lowest-indexed controller pointing at `object` that has no
	* cursor slot yet.
	*/
	nextCursorController(object, slots) {
		let next;
		let nextIndex = Number.POSITIVE_INFINITY;
		for (const [controller, resolved] of this.resolvedRays) {
			if (!objectIsDescendantOf(resolved.surface, object)) continue;
			if (slots[0].controller === controller) continue;
			if (slots[1].controller === controller) continue;
			const index = controllerIndex(controller);
			if (index < nextIndex) {
				next = controller;
				nextIndex = index;
			}
		}
		return next;
	}
	controllerSelects(controller, object) {
		const capture = controller && this.captures.get(controller);
		return !!capture && captureSelects(capture, object);
	}
	isManipulating(object) {
		return this.manipulation.isManipulating(object);
	}
	/** Explicit zoom also reaches a UI control's manipulable ancestor. */
	queueScaleIntent(controller, factor) {
		if (!Number.isFinite(factor) || factor <= 0) return false;
		this.scaleIntents.set(controller, (this.scaleIntents.get(controller) ?? 1) * factor);
		return true;
	}
	/** Routes a normalized wheel delta using the next frame's resolved target. */
	queueWheelIntent(controller, delta) {
		if (!Number.isFinite(delta) || delta === 0) return false;
		this.wheelIntents.set(controller, (this.wheelIntents.get(controller) ?? 0) + delta);
		return true;
	}
	applyWheelIntent(controller, delta) {
		const resolved = this.resolvedRays.get(controller);
		let owned = false;
		for (const object of resolved?.objectPath ?? []) {
			if (object.xb?.interactionEnabled === false) break;
			const control = getSemanticControl(object);
			if (!control?.scroll || control.isDisabled()) continue;
			owned = true;
			if (this.exclusiveControls.has(object)) return;
			let moved = false;
			this.callbacks.invokeSemantic(object, () => {
				moved = control.scroll.scrollBy(delta);
			});
			if (moved) return;
		}
		if (!owned) this.applyScaleIntent(controller, Math.exp(-delta * WHEEL_SCALE_SPEED), "wheel");
	}
	applyScaleIntent(controller, factor, intent) {
		const snapshot = this.sourceStates.get(controller);
		const resolved = this.resolvedRays.get(controller);
		if (!snapshot || !resolved?.target) return false;
		let scalingTarget = resolved;
		if (intent === "scale" && !resolved.manipulation && resolved.semanticControl) {
			const barrier = resolved.objectPath.findIndex((object) => object.xb?.interactionEnabled === false);
			const path = barrier < 0 ? resolved.objectPath : resolved.objectPath.slice(0, barrier);
			scalingTarget = {
				...resolved,
				manipulation: this.manipulation.resolve(path)
			};
		}
		const intentSnapshot = new InteractionSourceState(controller).copyFrom(snapshot);
		if (intent === "wheel") {
			intentSnapshot.source = getInteractionSource(controller, "simulator");
			intentSnapshot.sourceType = "simulator";
		}
		return this.manipulation.applyScaleIntent(this.createSelection(controller, scalingTarget), intentSnapshot, factor);
	}
	updateRay(input, deltaSeconds, deliberate) {
		if (this.directTouch.has(input.controller)) {
			this.clearResolvedRay(input.controller);
			this.reticle.clear(input.controller);
			return;
		}
		const previousSelected = this.sourceStates.get(input.controller)?.selected ?? false;
		const snapshot = this.updateRaySnapshot(input);
		if (!snapshot.selected) this.suppressedUntilRelease.delete(input.controller);
		if (this.suppressedUntilRelease.has(input.controller)) {
			this.clearResolvedRay(input.controller);
			this.reticle.clear(input.controller);
			return snapshot;
		}
		const intersections = input.intersections ?? this.collectIntersections(input, previousSelected);
		const resolved = this.resolver.resolve(intersections, input.sourceType);
		let gazeCompleted = false;
		if (input.sourceType === "gaze") {
			const gazeTarget = (resolved?.semanticControl ? getSemanticControl(resolved.semanticControl) : void 0)?.kind === "button" && resolved?.semanticControl ? resolved : void 0;
			const dwell = this.gazeDwell.update(input.controller, gazeTarget, deltaSeconds, deliberate);
			snapshot.selectionProgress = dwell.progress;
			gazeCompleted = dwell.completed;
		} else {
			snapshot.selectionProgress = void 0;
			this.gazeDwell.remove(input.controller);
		}
		this.setResolvedRay(input.controller, snapshot, resolved);
		if (gazeCompleted) {
			this.beginSelection(input.controller, true);
			this.endSelection(input.controller, "released");
		} else if (snapshot.selected !== previousSelected) {
			if (snapshot.selected) this.beginSelection(input.controller);
			else this.endSelection(input.controller, "released");
		}
		return snapshot;
	}
	collectIntersections(input, previousSelected) {
		let intersections = this.rawIntersections.get(input.controller);
		if (!intersections) {
			intersections = [];
			this.rawIntersections.set(input.controller, intersections);
		}
		if (!(this.raycastMode === "continuous" || input.sourceType === "gaze" || input.selected || previousSelected || input.released === true || this.scaleIntents.has(input.controller) || this.wheelIntents.has(input.controller)) || !this.scene) {
			intersections.length = 0;
			return intersections;
		}
		return this.registry.raycast(this.scene, input.ray, intersections);
	}
	beginSelection(controller, gaze = false) {
		if (this.directTouch.has(controller) || this.captures.has(controller)) return;
		const snapshot = this.sourceStates.get(controller);
		if (!snapshot) return;
		snapshot.selected = true;
		const resolved = this.resolvedRays.get(controller);
		const claimedScale = this.runManipulationTransition(() => this.manipulation.tryClaimScale(snapshot));
		if (this.suppressedUntilRelease.has(controller)) return;
		if (claimedScale) {
			const capture = { kind: "auxiliary" };
			this.installCapture(controller, capture);
			this.runCaptureTransition(controller, () => {
				this.clearResolvedRay(controller);
				this.reticle.clear(controller);
				this.invokeGlobal(capture, "onSelectStart", this.createSelectEvent(controller, capture));
			});
			return;
		}
		if (!resolved?.target) {
			this.focusHandler?.(resolved?.surface);
			const capture = { kind: "none" };
			this.installCapture(controller, capture);
			this.runCaptureTransition(controller, () => {
				this.invokeGlobal(capture, "onSelectStart", this.createSelectEvent(controller, capture));
			});
			return;
		}
		this.startTargetCapture(controller, snapshot, resolved, false, gaze);
	}
	startTargetCapture(controller, snapshot, resolved, touch, gaze = false) {
		const selection = this.createSelection(controller, resolved);
		const semantic = resolved.semanticControl ? getSemanticControl(resolved.semanticControl) : void 0;
		let action = "select";
		const wantsManipulation = !semantic && resolved.manipulation !== void 0;
		if (semantic) {
			action = "semantic";
			if (isContinuousControl(semantic) && resolved.semanticControl && this.exclusiveControls.has(resolved.semanticControl)) action = "none";
		} else if (wantsManipulation && !touch) action = "manipulate";
		if (gaze && semantic?.kind !== "button") action = "none";
		const physicalSurface = this.registry.resolve(resolved.hitObject).physical;
		const sliderProjector = action === "semantic" && isContinuousControl(semantic) ? createPlanarSurfaceProjector(physicalSurface) : void 0;
		const capture = {
			kind: "target",
			action,
			selection,
			ancestry: Object.freeze([...resolved.objectPath]),
			semantic,
			semanticControl: resolved.semanticControl,
			sliderProjector,
			physicalSurface,
			exclusiveControl: action === "semantic" && isContinuousControl(semantic) ? resolved.semanticControl : void 0,
			longSelectDuration: 0,
			longSelectFired: false,
			lastStablePoint: resolved.intersection.point.clone(),
			touch
		};
		if (!gaze && action !== "none") {
			capture.scroll = this.createScrollCapture(resolved);
			if (touch && capture.scroll) this.directTouch.setCaptureRegion(controller, capture.scroll.physical);
		}
		this.installCapture(controller, capture);
		this.runCaptureTransition(controller, () => {
			this.focusHandler?.(resolved.surface);
			if (capture.scroll?.scrollbar) {
				this.activateScrollCapture(capture, snapshot.controller);
				if (capture.scroll?.active) {
					const { state, scrollbar } = capture.scroll;
					this.callbacks.invokeSemantic(capture.scroll.owner, () => state.scrollBy(scrollbar.offset - state.getOffset()));
				}
			}
			const event = this.createSelectEvent(controller, capture);
			dispatchInteractionPath(this.callbacks, selection.scriptPath, "onObjectSelectStart", event);
			if (action === "manipulate" && !this.manipulation.tryStart(selection, snapshot)) capture.action = "none";
			if (capture.action === "semantic") this.invokeSemantic(capture, () => semantic?.begin?.(semanticInput(snapshot, resolved, sliderProjector, physicalSurface)));
			this.invokeGlobal(capture, "onSelectStart", event);
		});
		return capture;
	}
	endSelection(controller, reason, releasedTarget, finalSnapshot) {
		const capture = this.detachCapture(controller);
		if (!capture) return;
		const snapshot = this.sourceStates.get(controller);
		if (snapshot) snapshot.selected = false;
		let completed = false;
		let endReason = reason;
		if (capture.kind === "auxiliary") completed = this.runManipulationTransition(() => this.manipulation.end(controller, finalSnapshot ?? snapshot));
		else if (capture.kind === "target") {
			const released = this.resolvedRays.get(controller);
			const sameTarget = (releasedTarget ?? released?.target) === capture.selection.target && (!capture.touch || !capture.scroll || capture.scroll.active || this.registry.resolve(capture.physicalSurface).containsPoint?.((finalSnapshot ?? snapshot).position) !== false);
			if (capture.action === "manipulate") completed = this.runManipulationTransition(() => this.manipulation.end(controller, finalSnapshot ?? snapshot));
			else if (capture.action === "semantic") {
				const continuous = isContinuousControl(capture.semantic);
				completed = !capture.longSelectFired && !isSemanticControlDisabled(capture.semanticControl) && (continuous || sameTarget);
				if (completed) this.invokeSemantic(capture, () => {
					if (continuous) capture.semantic?.complete?.();
					else capture.semantic?.activate();
				});
				else this.invokeSemantic(capture, () => capture.semantic?.cancel?.());
			} else completed = capture.action === "select" && !capture.longSelectFired && sameTarget;
			endReason = capture.action === "scroll" ? "pointer-cancel" : completed ? "released" : sameTarget ? reason : "released-outside";
			const endEvent = {
				...this.createSelectEvent(controller, capture),
				completed,
				reason: endReason
			};
			dispatchInteractionPath(this.callbacks, capture.selection.scriptPath, "onObjectSelectEnd", endEvent);
		}
		const globalEvent = this.createSelectEvent(controller, capture);
		if (completed) this.invokeGlobal(capture, "onSelect", globalEvent);
		this.invokeGlobal(capture, "onSelectEnd", {
			...globalEvent,
			completed,
			reason: endReason
		});
		controller.dispatchEvent({
			type: "selectionend",
			target: controller,
			completed,
			reason: endReason
		});
	}
	cancelCapture(controller, reason) {
		const capture = this.detachCapture(controller);
		if (!capture) return;
		this.suppressedUntilRelease.add(controller);
		this.runManipulationTransition(() => this.manipulation.cancelSource(controller));
		const event = {
			...this.createSelectEvent(controller, capture),
			completed: false,
			reason
		};
		if (capture.kind === "target") {
			if (capture.action !== "scroll") this.invokeSemantic(capture, () => capture.semantic?.cancel?.());
			dispatchInteractionPath(this.callbacks, capture.selection.scriptPath, "onObjectSelectEnd", event);
		}
		this.invokeGlobal(capture, "onSelectEnd", event);
		controller.dispatchEvent({
			type: "selectionend",
			target: controller,
			completed: false,
			reason
		});
	}
	processTouchContact(contact) {
		const snapshot = this.updateTouchSnapshot(contact);
		this.updateTouch(contact, snapshot);
		if (contact.phase === "end") snapshot.selected = false;
		return snapshot;
	}
	updateTouch(contact, snapshot) {
		if (contact.phase === "start" && contact.resolved?.target) {
			const touchState = {
				selection: this.createSelection(contact.controller, contact.resolved),
				handIndex: contact.handIndex,
				hand: contact.hand,
				point: contact.point.clone(),
				prevented: false,
				grabbing: false
			};
			this.touches.set(contact.controller, touchState);
			try {
				this.clearResolvedRay(contact.controller);
				this.reticle.clear(contact.controller);
				const prevented = this.dispatchTouchStart(touchState);
				touchState.prevented = prevented;
				if (!prevented) this.startTargetCapture(contact.controller, snapshot, contact.resolved, true);
				this.updateGrab(touchState, contact, snapshot);
			} catch (error) {
				this.touches.delete(contact.controller);
				this.cancelFailedCapture(contact.controller, error);
			}
			return;
		}
		const touch = this.touches.get(contact.controller);
		if (!touch) return;
		touch.point.copy(contact.point);
		if (contact.phase === "move") {
			try {
				this.dispatchTouch(touch, "onObjectTouching");
				this.updateGrab(touch, contact, snapshot);
			} catch (error) {
				this.touches.delete(contact.controller);
				this.cancelFailedCapture(contact.controller, error);
			}
			return;
		}
		this.touches.delete(contact.controller);
		this.suppressedUntilRelease.add(contact.controller);
		try {
			this.finishGrab(touch, snapshot);
			this.dispatchTouch(touch, "onObjectTouchEnd");
		} finally {
			if (!touch.prevented) {
				const capture = this.captures.get(contact.controller);
				if (contact.endReason === "left-target" && capture?.kind === "target" && capture.touch && capture.action !== "none") this.endSelection(contact.controller, "released", touch.selection.target, snapshot);
				else this.cancelCapture(contact.controller, contact.endReason === "source-lost" ? "source-lost" : "released-outside");
			}
		}
	}
	finishTouch(controller) {
		const touch = this.touches.get(controller);
		if (!touch) return;
		this.touches.delete(controller);
		this.finishGrab(touch, this.sourceStates.get(controller));
		this.dispatchTouch(touch, "onObjectTouchEnd");
	}
	dispatchTouchStart(touch) {
		const state = { prevented: false };
		const event = {
			...this.createTouchEvent(touch),
			get defaultPrevented() {
				return state.prevented;
			},
			preventDefault() {
				state.prevented = true;
			}
		};
		dispatchInteractionPath(this.callbacks, touch.selection.scriptPath, "onObjectTouchStart", event);
		return state.prevented;
	}
	dispatchTouch(touch, hook) {
		dispatchInteractionPath(this.callbacks, touch.selection.scriptPath, hook, this.createTouchEvent(touch));
	}
	createTouchEvent(touch) {
		return {
			source: touch.selection.publicSource,
			target: touch.selection.target,
			surface: touch.selection.surface,
			handIndex: touch.handIndex,
			hand: touch.hand,
			touchPosition: touch.point.clone(),
			stopPropagation: NOOP_PROPAGATION
		};
	}
	updateGrab(touch, contact, snapshot) {
		if (!contact.selected || !touch.hand) {
			this.finishGrab(touch, snapshot);
			return;
		}
		const event = this.createGrabEvent(touch);
		if (!touch.grabbing) {
			touch.grabbing = true;
			dispatchInteractionPath(this.callbacks, touch.selection.scriptPath, "onObjectGrabStart", event);
			this.startGrabManipulation(touch, snapshot);
		} else dispatchInteractionPath(this.callbacks, touch.selection.scriptPath, "onObjectGrabbing", event);
	}
	startGrabManipulation(touch, snapshot) {
		const capture = this.captures.get(touch.selection.source);
		if (capture?.kind !== "target" || !capture.touch || capture.action !== "select" || !capture.selection.manipulation) return;
		capture.action = "manipulate";
		if (!this.manipulation.tryStart(capture.selection, snapshot)) capture.action = "select";
	}
	finishGrab(touch, snapshot) {
		if (!touch.grabbing || !touch.hand) return;
		const capture = this.captures.get(touch.selection.source);
		if (capture?.kind === "target" && capture.touch && capture.action === "manipulate") {
			this.runManipulationTransition(() => this.manipulation.end(touch.selection.source, snapshot));
			capture.action = "select";
		}
		touch.grabbing = false;
		dispatchInteractionPath(this.callbacks, touch.selection.scriptPath, "onObjectGrabEnd", this.createGrabEvent(touch));
	}
	createGrabEvent(touch) {
		return {
			...this.createTouchEvent(touch),
			hand: touch.hand
		};
	}
	updateSemantic(capture, snapshot) {
		if (capture.action !== "semantic" || !isContinuousControl(capture.semantic)) return;
		const projection = snapshot.ray ? capture.sliderProjector?.(snapshot.ray) : capture.physicalSurface ? projectPointOnSurface(capture.physicalSurface, snapshot.position) : void 0;
		if (projection) {
			this.invokeSemantic(capture, () => capture.semantic?.update?.({
				source: snapshot.source,
				point: projection.point,
				uv: projection.uv
			}));
			return;
		}
		const resolved = this.resolvedRays.get(snapshot.controller);
		if (resolved?.surface === capture.selection.surface && resolved.semanticControl === capture.semanticControl) this.invokeSemantic(capture, () => capture.semantic?.update?.(semanticInput(snapshot, resolved)));
	}
	createScrollCapture(resolved) {
		for (const owner of resolved.objectPath) {
			if (owner.xb?.interactionEnabled === false) break;
			const control = getSemanticControl(owner);
			if (control?.isDisabled()) continue;
			if (isContinuousControl(control) && !control?.scroll) return void 0;
			if (!control?.scroll) continue;
			const scrollbar = control.scroll.scrollbarHit?.(resolved.intersection.point);
			if (control.kind === "input" && !scrollbar) return void 0;
			if (control.kind !== "scroll" && !scrollbar) continue;
			const physical = this.registry.find(owner)?.physical ?? owner;
			const start = control.scroll.projectPoint(resolved.intersection.point);
			if (!start) return void 0;
			return {
				owner,
				physical,
				state: control.scroll,
				projector: createPlanarSurfaceProjector(physical),
				start,
				lastY: start.y,
				active: false,
				scrollbar
			};
		}
	}
	activateScrollCapture(capture, controller) {
		const scroll = capture.scroll;
		if (!scroll || scroll.active) return;
		const owner = this.exclusiveControls.get(scroll.owner);
		if (owner && owner !== controller) {
			capture.action = "none";
			capture.scroll = void 0;
			this.invokeSemantic(capture, () => capture.semantic?.cancel?.());
			return;
		}
		scroll.active = true;
		capture.action = "scroll";
		capture.exclusiveControl = scroll.owner;
		this.exclusiveControls.set(scroll.owner, controller);
		this.invokeSemantic(capture, () => capture.semantic?.cancel?.());
	}
	updateScrollCapture(capture, snapshot) {
		const scroll = capture.scroll;
		if (!scroll || capture.longSelectFired) return;
		const point = snapshot.ray ? scroll.projector?.(snapshot.ray)?.point ?? this.resolvedRays.get(snapshot.controller)?.intersection.point : snapshot.position;
		const projected = point && scroll.state.projectPoint(point);
		if (!projected) return;
		if (!scroll.active) {
			if (Math.abs(projected.y - scroll.start.y) < SCROLL_DRAG_THRESHOLD) return;
			this.activateScrollCapture(capture, snapshot.controller);
			if (!scroll.active) return;
		}
		const delta = (projected.y - scroll.lastY) * (scroll.scrollbar?.scale ?? -1);
		scroll.lastY = projected.y;
		this.callbacks.invokeSemantic(scroll.owner, () => scroll.state.scrollBy(delta));
	}
	updateLongSelect(capture, snapshot, deltaSeconds) {
		if (capture.longSelectFired || capture.action === "manipulate" || capture.action === "scroll" || isContinuousControl(capture.semantic) || snapshot.sourceType === "gaze" || !capture.selection.scriptPath.some((script) => this.callbacks.hasTargetHook(script, "onObjectLongSelect"))) return;
		const resolved = this.resolvedRays.get(snapshot.controller);
		const point = capture.touch ? this.touches.get(snapshot.controller)?.point : resolved?.target === capture.selection.target ? resolved.intersection.point : void 0;
		if (!point) {
			capture.longSelectDuration = 0;
			return;
		}
		const threshold = snapshot.sourceType === "direct-touch" ? .015 : .03;
		if (point && point.distanceTo(capture.lastStablePoint) > threshold) {
			capture.longSelectDuration = 0;
			capture.lastStablePoint.copy(point);
			return;
		}
		if (Number.isFinite(deltaSeconds) && deltaSeconds > 0) capture.longSelectDuration += deltaSeconds;
		if (capture.longSelectDuration < this.longSelectDuration) return;
		capture.longSelectFired = true;
		const event = {
			...this.createSelectEvent(snapshot.controller, capture),
			duration: capture.longSelectDuration
		};
		dispatchInteractionPath(this.callbacks, capture.selection.scriptPath, "onObjectLongSelect", event);
		this.invokeGlobal(capture, "onLongSelect", event);
	}
	setResolvedRay(controller, snapshot, resolved) {
		const previous = this.resolvedRays.get(controller);
		if (resolved) this.resolvedRays.set(controller, resolved);
		else this.resolvedRays.delete(controller);
		this.updateHoverPath(controller, resolved, previous);
		this.reticle.present(snapshot, resolved);
	}
	clearResolvedRay(controller) {
		const previous = this.resolvedRays.get(controller);
		this.resolvedRays.delete(controller);
		this.updateHoverPath(controller, void 0, previous);
	}
	updateHoverPath(controller, resolved, previous) {
		const nextPath = resolved?.scriptPath ?? [];
		const oldPath = this.hoverPaths.get(controller) ?? [];
		if (nextPath.length > 0) this.hoverPaths.set(controller, nextPath);
		else this.hoverPaths.delete(controller);
		let oldIndex = oldPath.length - 1;
		let nextIndex = nextPath.length - 1;
		while (oldIndex >= 0 && nextIndex >= 0 && oldPath[oldIndex] === nextPath[nextIndex]) {
			oldIndex--;
			nextIndex--;
		}
		const eventFor = (value) => ({
			source: this.getSourceSnapshot(controller)?.source ?? getInteractionSource(controller, "controller-ray"),
			target: value?.target,
			surface: value?.surface,
			intersection: value?.intersection ? clonePublicIntersection(value.intersection, value.surface) : void 0,
			stopPropagation: NOOP_PROPAGATION
		});
		dispatchInteractionPath(this.callbacks, oldPath.slice(0, oldIndex + 1), "onHoverExit", eventFor(previous));
		const event = eventFor(resolved);
		dispatchInteractionPath(this.callbacks, nextPath.slice(0, nextIndex + 1), "onHoverEnter", event);
		dispatchInteractionPath(this.callbacks, nextPath, "onHovering", event);
	}
	updateRaySnapshot(input) {
		return this.getSourceState(input.controller).updateRay(input);
	}
	updateTouchSnapshot(contact) {
		return this.getSourceState(contact.controller).updateTouch(contact.point, contact.orientation);
	}
	getSourceState(controller) {
		let snapshot = this.sourceStates.get(controller);
		if (snapshot) return snapshot;
		snapshot = new InteractionSourceState(controller);
		this.sourceStates.set(controller, snapshot);
		return snapshot;
	}
	createSelection(controller, resolved) {
		const target = resolved.target;
		return {
			source: controller,
			publicSource: this.getSourceSnapshot(controller)?.source ?? getInteractionSource(controller, "controller-ray"),
			target,
			surface: resolved.surface,
			owner: resolved.manipulation?.owner ?? target,
			point: resolved.intersection.point.clone(),
			uv: resolved.intersection.uv?.clone(),
			scriptPath: Object.freeze([...resolved.scriptPath]),
			manipulation: resolved.manipulation
		};
	}
	invokeGlobal(capture, hook, event) {
		if (!capture.globalPropagationStopped) this.callbacks.invokeGlobal(hook, event);
	}
	createSelectEvent(controller, capture) {
		const targetCapture = capture.kind === "target" ? capture : void 0;
		const resolved = this.resolvedRays.get(controller);
		const surface = targetCapture?.selection.surface ?? resolved?.surface;
		const intersection = resolved && surface && objectIsDescendantOf(resolved.surface, surface) ? clonePublicIntersection(resolved.intersection, resolved.surface) : void 0;
		return {
			source: targetCapture?.selection.publicSource ?? this.getSourceSnapshot(controller)?.source ?? getInteractionSource(controller, "controller-ray"),
			target: targetCapture?.selection.target,
			surface,
			intersection,
			stopPropagation: NOOP_PROPAGATION,
			stopGlobalPropagation() {
				capture.globalPropagationStopped = true;
			}
		};
	}
	hasDeliberateInput(frame) {
		if (frame.raySources.some((input) => input.sourceType !== "gaze" && input.selected) || this.touches.size > 0) return true;
		for (const capture of this.captures.values()) if (capture.kind === "auxiliary" || capture.kind === "target" && capture.action === "manipulate") return true;
		return false;
	}
	installCapture(controller, capture) {
		this.captures.set(controller, capture);
		if (capture.kind === "target" && capture.exclusiveControl) this.exclusiveControls.set(capture.exclusiveControl, controller);
	}
	detachCapture(controller) {
		const capture = this.captures.get(controller);
		if (!capture) return void 0;
		this.captures.delete(controller);
		this.directTouch.setCaptureRegion(controller);
		if (capture.kind === "target" && capture.exclusiveControl && this.exclusiveControls.get(capture.exclusiveControl) === controller) this.exclusiveControls.delete(capture.exclusiveControl);
		return capture;
	}
	runCaptureTransition(controller, transition) {
		try {
			transition();
		} catch (error) {
			this.cancelFailedCapture(controller, error);
		}
	}
	cancelFailedCapture(controller, error) {
		this.suppressedUntilRelease.add(controller);
		try {
			this.cancelCapture(controller, "pointer-cancel");
		} catch {}
		throw error;
	}
	cancelFailedManipulations(error) {
		for (const [controller, capture] of [...this.captures]) if ((capture.kind === "auxiliary" || capture.kind === "target" && capture.action === "manipulate") && !this.manipulation.isSourceActive(controller)) try {
			this.cancelCapture(controller, "pointer-cancel");
		} catch {}
		throw error;
	}
	runManipulationTransition(transition) {
		try {
			return transition();
		} catch (error) {
			this.cancelFailedManipulations(error);
		}
	}
	invokeSemantic(capture, callback) {
		if (!capture.semanticControl) return;
		this.callbacks.invokeSemantic(capture.semanticControl, callback);
	}
};
function semanticInput(snapshot, resolved, projector, physicalSurface) {
	const projection = snapshot.ray ? projector?.(snapshot.ray) : physicalSurface ? projectPointOnSurface(physicalSurface, snapshot.position) : void 0;
	return {
		source: snapshot.source,
		point: projection?.point ?? resolved.intersection.point.clone(),
		uv: projection?.uv ?? resolved.intersection.uv?.clone()
	};
}
function isContinuousControl(control) {
	return control?.kind === "slider" || control?.kind === "input";
}
function clonePublicIntersection(intersection, surface) {
	return {
		...intersection,
		object: surface,
		point: intersection.point.clone(),
		normal: intersection.normal?.clone(),
		uv: intersection.uv?.clone(),
		uv1: intersection.uv1?.clone()
	};
}
function createCursorSlot() {
	return {
		hasPoint: false,
		localPoint: new THREE.Vector3()
	};
}
function captureSelects(capture, object) {
	return capture.kind === "target" && objectIsDescendantOf(capture.scroll?.active ? capture.scroll.owner : capture.selection.surface, object);
}
function controllerIndex(controller) {
	const value = controller.userData.id;
	return typeof value === "number" ? value : Number.MAX_SAFE_INTEGER;
}
function selectionBelongsTo(selection, object) {
	return objectIsDescendantOf(selection.target, object) || selection.scriptPath.includes(object);
}
//#endregion
//#region src/context/shared/ContextNumberUtils.ts
const CONTEXT_NUMBER_SCALE = 1e4;
function roundContextNumber(value) {
	const rounded = Math.round(value * CONTEXT_NUMBER_SCALE) / CONTEXT_NUMBER_SCALE;
	return Object.is(rounded, -0) ? 0 : rounded;
}
//#endregion
//#region src/core/components/XRSystems.ts
/**
* A node to hold all XR Blocks Systems.
*/
var XRSystems = class extends THREE.Group {
	constructor(..._args) {
		super(..._args);
		this.type = "XRSystems";
		this.name = "XR Blocks Systems";
	}
};
//#endregion
//#region src/depth/DepthMeshGeometry.ts
/**
* Creates a PlaneGeometry with UVs remapped to the active depth sensor region.
*/
function createDepthPlaneGeometry(segments, minU, maxU, minV, maxV) {
	const geometry = new THREE.PlaneGeometry(1, 1, segments, segments);
	const uvs = geometry.attributes.uv.array;
	const rangeU = maxU - minU;
	const rangeV = maxV - minV;
	for (let i = 0; i < uvs.length; i += 2) {
		uvs[i] = minU + uvs[i] * rangeU;
		uvs[i + 1] = minV + uvs[i + 1] * rangeV;
	}
	return geometry;
}
/**
* Computes smooth vertex normals directly on a regular (cols x rows) grid
* using central differences, avoiding Three.js's indexed triangle accumulation.
*/
function computeGridVertexNormals(geometry, cols, rows) {
	const posAttr = geometry.attributes.position;
	const normAttr = geometry.attributes.normal;
	if (!normAttr || posAttr.count !== cols * rows) {
		geometry.computeVertexNormals();
		return;
	}
	const pos = posAttr.array;
	const norm = normAttr.array;
	for (let row = 0; row < rows; ++row) {
		const rowUp = row > 0 ? row - 1 : 0;
		const rowDown = row < rows - 1 ? row + 1 : rows - 1;
		const rowOffset = row * cols;
		const upOffset = rowUp * cols;
		const downOffset = rowDown * cols;
		for (let col = 0; col < cols; ++col) {
			const colLeft = col > 0 ? col - 1 : 0;
			const colRight = col < cols - 1 ? col + 1 : cols - 1;
			const iLeft = (rowOffset + colLeft) * 3;
			const iRight = (rowOffset + colRight) * 3;
			const iUp = (upOffset + col) * 3;
			const iDown = (downOffset + col) * 3;
			const txX = pos[iRight] - pos[iLeft];
			const txY = pos[iRight + 1] - pos[iLeft + 1];
			const txZ = pos[iRight + 2] - pos[iLeft + 2];
			const tyX = pos[iUp] - pos[iDown];
			const tyY = pos[iUp + 1] - pos[iDown + 1];
			const tyZ = pos[iUp + 2] - pos[iDown + 2];
			const nx = txY * tyZ - txZ * tyY;
			const ny = txZ * tyX - txX * tyZ;
			const nz = txX * tyY - txY * tyX;
			const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
			const iOut = (rowOffset + col) * 3;
			if (len > 0) {
				const invLen = 1 / len;
				norm[iOut] = nx * invLen;
				norm[iOut + 1] = ny * invLen;
				norm[iOut + 2] = nz * invLen;
			} else {
				norm[iOut] = 0;
				norm[iOut + 1] = 0;
				norm[iOut + 2] = 1;
			}
		}
	}
	normAttr.needsUpdate = true;
}
/**
* Caches per-vertex camera unprojection rays and performs vectorized depth-mesh
* vertex position updates.
*/
var DepthGeometryUpdater = class {
	constructor() {
		this.geometryRayCache = /* @__PURE__ */ new WeakMap();
		this.scratchVertexPosition = new THREE.Vector3();
	}
	getGeometryMetadata(geometry) {
		return this.geometryRayCache.get(geometry);
	}
	getOrComputeUnprojectionRays(geometry, projectionMatrixInverse) {
		const vertexCount = geometry.attributes.position.count;
		const projElements = projectionMatrixInverse.elements;
		let cached = this.geometryRayCache.get(geometry);
		if (cached && cached.rayXY.length === 2 * vertexCount) {
			let unchanged = true;
			for (let k = 0; k < 16; ++k) if (cached.projInvElements[k] !== projElements[k]) {
				unchanged = false;
				break;
			}
			if (unchanged) return cached.rayXY;
		} else {
			const gridX1 = Math.round(Math.sqrt(vertexCount));
			cached = {
				rayXY: new Float64Array(2 * vertexCount),
				projInvElements: /* @__PURE__ */ new Float64Array(16),
				segments: gridX1 - 1,
				isRectilinear: false,
				minVertexDepth: 0,
				maxVertexDepth: 0,
				hasDepthData: false
			};
			this.geometryRayCache.set(geometry, cached);
		}
		cached.projInvElements.set(projElements);
		const rayXY = cached.rayXY;
		const uvArray = geometry.attributes.uv.array;
		const vertexPosition = this.scratchVertexPosition;
		for (let i = 0; i < vertexCount; ++i) {
			const u = uvArray[2 * i];
			const v = uvArray[2 * i + 1];
			vertexPosition.set(2 * (u - .5), 2 * (v - .5), -1).applyMatrix4(projectionMatrixInverse);
			const invNegZ = -1 / vertexPosition.z;
			rayXY[2 * i] = vertexPosition.x * invNegZ;
			rayXY[2 * i + 1] = vertexPosition.y * invNegZ;
		}
		const gridX1 = cached.segments + 1;
		const lastIdx = 2 * (vertexCount - 1);
		cached.isRectilinear = cached.segments >= 1 && gridX1 * gridX1 === vertexCount && projElements[1] === 0 && projElements[2] === 0 && projElements[4] === 0 && projElements[6] === 0 && Math.abs(rayXY[lastIdx] - rayXY[0]) > 1e-6 && Math.abs(rayXY[lastIdx + 1] - rayXY[1]) > 1e-6;
		return rayXY;
	}
	updateGeometryPositions(params) {
		const { depthData, geometry, depthDataFormat, projectionMatrixInverse, patchHoles, patchHolesUpper, minDepthPrev, maxDepthPrev } = params;
		let { minDepth, maxDepth } = params;
		const width = depthData.width;
		const height = depthData.height;
		const maxX = width - 1;
		const maxY = height - 1;
		const rawValueToMeters = depthData.rawValueToMeters;
		const depthArray = depthDataFormat === "float32" ? new Float32Array(depthData.data) : new Uint16Array(depthData.data);
		const uvArray = geometry.attributes.uv.array;
		const posArray = geometry.attributes.position.array;
		const vertexCount = geometry.attributes.position.count;
		const rayXY = this.getOrComputeUnprojectionRays(geometry, projectionMatrixInverse);
		const cached = this.geometryRayCache.get(geometry);
		const transformMatrix = depthData.normDepthBufferFromNormView?.matrix;
		const hasTransform = Boolean(transformMatrix);
		let m0 = 1, m1 = 0, m3 = 0, m4 = 0, m5 = 1, m7 = 0, m12 = 0, m13 = 0, m15 = 1;
		let isAffineTransform = true;
		if (transformMatrix) {
			m0 = transformMatrix[0];
			m1 = transformMatrix[1];
			m3 = transformMatrix[3];
			m4 = transformMatrix[4];
			m5 = transformMatrix[5];
			m7 = transformMatrix[7];
			m12 = transformMatrix[12];
			m13 = transformMatrix[13];
			m15 = transformMatrix[15];
			isAffineTransform = m3 === 0 && m7 === 0 && m15 === 1;
		}
		let minVertexDepth = Infinity;
		let maxVertexDepth = 0;
		for (let i = 0; i < vertexCount; ++i) {
			const uvIdx = 2 * i;
			const u = uvArray[uvIdx];
			const v = uvArray[uvIdx + 1];
			const vInv = 1 - v;
			let sampleU = u;
			let sampleV = vInv;
			if (hasTransform) {
				sampleU = m0 * u + m4 * vInv + m12;
				sampleV = m1 * u + m5 * vInv + m13;
				if (!isAffineTransform) {
					const invW = 1 / (m3 * u + m7 * vInv + m15);
					sampleU *= invW;
					sampleV *= invW;
				}
			}
			const depthX = Math.round(clamp$1(sampleU * maxX, 0, maxX));
			let depth = rawValueToMeters * depthArray[Math.round(clamp$1(sampleV * maxY, 0, maxY)) * width + depthX];
			if (depth > 0) {
				if (depth < minDepth) minDepth = depth;
				else if (depth > maxDepth) maxDepth = depth;
			}
			if (depth === 0 && patchHoles) depth = maxDepthPrev;
			if (patchHolesUpper && v > .9) depth = minDepthPrev;
			if (depth < minVertexDepth) minVertexDepth = depth;
			if (depth > maxVertexDepth) maxVertexDepth = depth;
			const posIdx = 3 * i;
			posArray[posIdx] = depth * rayXY[uvIdx];
			posArray[posIdx + 1] = depth * rayXY[uvIdx + 1];
			posArray[posIdx + 2] = -depth;
		}
		cached.minVertexDepth = minVertexDepth <= maxVertexDepth ? minVertexDepth : 0;
		cached.maxVertexDepth = maxVertexDepth;
		cached.hasDepthData = maxVertexDepth > 0;
		return {
			minDepth,
			maxDepth
		};
	}
};
//#endregion
//#region src/depth/DepthMeshRaycast.ts
/**
* Performs a 2D projective grid walk over a rectilinear depth heightfield,
* testing only the grid cells crossed by the projected 3D ray segment.
*/
var DepthMeshRaycaster = class {
	constructor() {
		this.inverseMatrix = new THREE.Matrix4();
		this.localRay = new THREE.Ray();
		this.vA = new THREE.Vector3();
		this.vB = new THREE.Vector3();
		this.vC = new THREE.Vector3();
		this.vD = new THREE.Vector3();
		this.intersectPoint = new THREE.Vector3();
		this.worldPoint = new THREE.Vector3();
	}
	raycast(params) {
		const { targetObject, geometry, meta, material, matrixWorld, updateVertexNormals, raycaster, intersects } = params;
		const startIndex = intersects.length;
		this.raycastRectilinearGrid(targetObject, geometry, meta.rayXY, meta.segments, meta.minVertexDepth, meta.maxVertexDepth, material, matrixWorld, updateVertexNormals, raycaster, intersects);
		if (intersects.length - startIndex > 1) {
			const added = intersects.splice(startIndex);
			added.sort((a, b) => (a.faceIndex ?? 0) - (b.faceIndex ?? 0));
			intersects.push(...added);
		}
	}
	raycastRectilinearGrid(targetObject, geometry, rayXY, segments, minVertexDepth, maxVertexDepth, material, matrixWorld, updateVertexNormals, raycaster, intersects) {
		this.inverseMatrix.copy(matrixWorld).invert();
		const localRay = this.localRay.copy(raycaster.ray).applyMatrix4(this.inverseMatrix);
		const ox = localRay.origin.x;
		const oy = localRay.origin.y;
		const oz = localRay.origin.z;
		const dx = localRay.direction.x;
		const dy = localRay.direction.y;
		const dz = localRay.direction.z;
		const gridX1 = segments + 1;
		const lastIdx = 2 * (gridX1 * gridX1 - 1);
		const rx0 = rayXY[0];
		const ry0 = rayXY[1];
		const rx1 = rayXY[lastIdx];
		const ry1 = rayXY[lastIdx + 1];
		const rxMin = Math.min(rx0, rx1) - 1e-5;
		const rxMax = Math.max(rx0, rx1) + 1e-5;
		const ryMin = Math.min(ry0, ry1) - 1e-5;
		const ryMax = Math.max(ry0, ry1) + 1e-5;
		const zMin = Math.max(1e-4, minVertexDepth - 1e-4);
		const zMax = maxVertexDepth + 1e-4;
		let t0 = 0;
		let t1 = Infinity;
		const clipPlane = (a, b) => {
			if (a > 1e-12) {
				const t = b / a;
				if (t < t1) t1 = t;
			} else if (a < -1e-12) {
				const t = b / a;
				if (t > t0) t0 = t;
			} else if (b < -1e-7) return false;
			return t0 <= t1;
		};
		if (!clipPlane(dz, -oz - zMin) || !clipPlane(-dz, oz + zMax) || !clipPlane(-(dx + dz * rxMin), ox + oz * rxMin) || !clipPlane(dx + dz * rxMax, -(ox + oz * rxMax)) || !clipPlane(-(dy + dz * ryMin), oy + oz * ryMin) || !clipPlane(dy + dz * ryMax, -(oy + oz * ryMax)) || !Number.isFinite(t1)) return;
		const invNegZ0 = -1 / (oz + t0 * dz);
		const invNegZ1 = -1 / (oz + t1 * dz);
		const invRxSpan = segments / (rx1 - rx0);
		const invRySpan = segments / (ry1 - ry0);
		const c0 = ((ox + t0 * dx) * invNegZ0 - rx0) * invRxSpan;
		const r0 = ((oy + t0 * dy) * invNegZ0 - ry0) * invRySpan;
		const c1 = ((ox + t1 * dx) * invNegZ1 - rx0) * invRxSpan;
		const r1 = ((oy + t1 * dy) * invNegZ1 - ry0) * invRySpan;
		const dc = c1 - c0;
		const dr = r1 - r0;
		const maxCell = segments - 1;
		const posArray = geometry.attributes.position.array;
		const uvAttr = geometry.attributes.uv;
		const normalAttr = geometry.attributes.normal;
		if (Math.abs(dc) >= Math.abs(dr)) {
			const cMin = Math.min(c0, c1);
			const cMax = Math.max(c0, c1);
			const ixStart = Math.max(0, Math.min(maxCell, Math.floor(cMin - 1e-5)));
			const ixEnd = Math.max(0, Math.min(maxCell, Math.floor(cMax + 1e-5)));
			const slope = Math.abs(dc) > 1e-7 ? dr / dc : 0;
			for (let ix = ixStart; ix <= ixEnd; ++ix) {
				const segC0 = Math.max(cMin, Math.min(cMax, ix));
				const segC1 = Math.max(cMin, Math.min(cMax, ix + 1));
				const rAt0 = r0 + (segC0 - c0) * slope;
				const rAt1 = r0 + (segC1 - c0) * slope;
				const iyStart = Math.max(0, Math.min(maxCell, Math.floor(Math.min(rAt0, rAt1) - 1e-5)));
				const iyEnd = Math.max(0, Math.min(maxCell, Math.floor(Math.max(rAt0, rAt1) + 1e-5)));
				for (let iy = iyStart; iy <= iyEnd; ++iy) this.testGridCell(targetObject, ix, iy, gridX1, segments, posArray, uvAttr, normalAttr, material, matrixWorld, updateVertexNormals, raycaster, intersects);
			}
		} else {
			const rMin = Math.min(r0, r1);
			const rMax = Math.max(r0, r1);
			const iyStart = Math.max(0, Math.min(maxCell, Math.floor(rMin - 1e-5)));
			const iyEnd = Math.max(0, Math.min(maxCell, Math.floor(rMax + 1e-5)));
			const invSlope = Math.abs(dr) > 1e-7 ? dc / dr : 0;
			for (let iy = iyStart; iy <= iyEnd; ++iy) {
				const segR0 = Math.max(rMin, Math.min(rMax, iy));
				const segR1 = Math.max(rMin, Math.min(rMax, iy + 1));
				const cAt0 = c0 + (segR0 - r0) * invSlope;
				const cAt1 = c0 + (segR1 - r0) * invSlope;
				const ixStart = Math.max(0, Math.min(maxCell, Math.floor(Math.min(cAt0, cAt1) - 1e-5)));
				const ixEnd = Math.max(0, Math.min(maxCell, Math.floor(Math.max(cAt0, cAt1) + 1e-5)));
				for (let ix = ixStart; ix <= ixEnd; ++ix) this.testGridCell(targetObject, ix, iy, gridX1, segments, posArray, uvAttr, normalAttr, material, matrixWorld, updateVertexNormals, raycaster, intersects);
			}
		}
	}
	testGridCell(targetObject, ix, iy, gridX1, segments, posArray, uvAttr, normalAttr, material, matrixWorld, updateVertexNormals, raycaster, intersects) {
		const a = ix + gridX1 * iy;
		const b = ix + gridX1 * (iy + 1);
		const c = ix + 1 + gridX1 * (iy + 1);
		const d = ix + 1 + gridX1 * iy;
		const a3 = 3 * a;
		const b3 = 3 * b;
		const c3 = 3 * c;
		const d3 = 3 * d;
		this.vA.set(posArray[a3], posArray[a3 + 1], posArray[a3 + 2]);
		this.vB.set(posArray[b3], posArray[b3 + 1], posArray[b3 + 2]);
		this.vC.set(posArray[c3], posArray[c3 + 1], posArray[c3 + 2]);
		this.vD.set(posArray[d3], posArray[d3 + 1], posArray[d3 + 2]);
		const baseFaceIndex = 2 * (ix + segments * iy);
		this.testGridTriangle(targetObject, a, b, d, this.vA, this.vB, this.vD, baseFaceIndex, uvAttr, normalAttr, material, matrixWorld, updateVertexNormals, raycaster, intersects);
		this.testGridTriangle(targetObject, b, c, d, this.vB, this.vC, this.vD, baseFaceIndex + 1, uvAttr, normalAttr, material, matrixWorld, updateVertexNormals, raycaster, intersects);
	}
	testGridTriangle(targetObject, idxA, idxB, idxC, vA, vB, vC, faceIndex, uvAttr, normalAttr, material, matrixWorld, updateVertexNormals, raycaster, intersects) {
		const localRay = this.localRay;
		const intersectPoint = this.intersectPoint;
		if ((material.side === THREE.BackSide ? localRay.intersectTriangle(vC, vB, vA, true, intersectPoint) : localRay.intersectTriangle(vA, vB, vC, material.side === THREE.FrontSide, intersectPoint)) === null) return;
		const worldPoint = this.worldPoint.copy(intersectPoint).applyMatrix4(matrixWorld);
		const distance = raycaster.ray.origin.distanceTo(worldPoint);
		if (distance < raycaster.near || distance > raycaster.far) return;
		const barycoord = new THREE.Vector3();
		THREE.Triangle.getBarycoord(intersectPoint, vA, vB, vC, barycoord);
		const faceNormal = THREE.Triangle.getNormal(vA, vB, vC, new THREE.Vector3());
		const face = {
			a: idxA,
			b: idxB,
			c: idxC,
			normal: faceNormal,
			materialIndex: 0
		};
		let normal;
		if (normalAttr) {
			if (updateVertexNormals) {
				normal = THREE.Triangle.getInterpolatedAttribute(normalAttr, idxA, idxB, idxC, barycoord, new THREE.Vector3());
				if (normal.dot(localRay.direction) > 0) normal.multiplyScalar(-1);
			} else normal = faceNormal.clone();
		}
		const intersection = {
			distance,
			point: worldPoint.clone(),
			object: targetObject,
			face,
			faceIndex,
			barycoord
		};
		if (uvAttr) intersection.uv = THREE.Triangle.getInterpolatedAttribute(uvAttr, idxA, idxB, idxC, barycoord, new THREE.Vector2());
		if (normal) intersection.normal = normal;
		intersects.push(intersection);
	}
};
//#endregion
//#region src/depth/DepthMeshTexturedShader.ts
const DepthMeshTexturedShader = {
	name: "DepthMeshTexturedShader",
	vertexShader: `
varying vec3 vNormal;
varying vec3 vViewPosition;
varying vec3 vObjectPosition;
varying vec2 vUv;

void main() {
  vUv = uv;
  vNormal = normal;
  vObjectPosition = position;

  // Computes the view position.
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPosition = -mvPosition.xyz;

  gl_Position = projectionMatrix * mvPosition;
}
`,
	fragmentShader: `
#include <packing>

uniform vec3 uColor;
uniform sampler2D uDepthTexture;
uniform sampler2DArray uDepthTextureArray;
uniform vec3 uLightDirection;
uniform vec2 uResolution;
uniform float uRawValueToMeters;

varying vec3 vNormal;
varying vec3 vViewPosition;
varying vec3 vObjectPosition;
varying vec2 vUv;

const highp float kMaxDepthInMeters = 8.0;
const float kInvalidDepthThreshold = 0.01;
uniform float uMinDepth;
uniform float uMaxDepth;
uniform float uDebug;
uniform float uOpacity;
uniform bool uUsingFloatDepth;
uniform bool uIsTextureArray;
uniform bool uUseDerivativeNormals;
uniform mat4 uNormDepthBufferFromNormView;

float saturate(in float x) {
  return clamp(x, 0.0, 1.0);
}

vec3 TurboColormap(in float x) {
  const vec4 kRedVec4 = vec4(0.55305649, 3.00913185, -5.46192616, -11.11819092);
  const vec4 kGreenVec4 = vec4(0.16207513, 0.17712472, 15.24091500, -36.50657960);
  const vec4 kBlueVec4 = vec4(-0.05195877, 5.18000081, -30.94853351, 81.96403246);
  const vec2 kRedVec2 = vec2(27.81927491, -14.87899417);
  const vec2 kGreenVec2 = vec2(25.95549545, -5.02738237);
  const vec2 kBlueVec2 = vec2(-86.53476570, 30.23299484);

  // Adjusts color space via 6 degree poly interpolation to avoid pure red.
  vec4 v4 = vec4( 1.0, x, x * x, x * x * x);
  vec2 v2 = v4.zw * v4.z;
  return vec3(
    dot(v4, kRedVec4)   + dot(v2, kRedVec2),
    dot(v4, kGreenVec4) + dot(v2, kGreenVec2),
    dot(v4, kBlueVec4)  + dot(v2, kBlueVec2)
  );
}

// Depth is packed into the luminance and alpha components of its texture.
// The texture is in a normalized format, storing raw values that need to be
// converted to meters.
float DepthGetMeters(in sampler2D depth_texture, in vec2 depth_uv) {
  if (uUsingFloatDepth) {
    return texture2D(depth_texture, depth_uv).r * uRawValueToMeters;
  }
  vec2 packedDepthAndVisibility = texture2D(depth_texture, depth_uv).rg;
  return dot(packedDepthAndVisibility, vec2(255.0, 256.0 * 255.0)) * uRawValueToMeters;
}

float DepthArrayGetMeters(in sampler2DArray depth_texture, in vec2 depth_uv) {
  return uRawValueToMeters * texture(uDepthTextureArray, vec3 (depth_uv.x, depth_uv.y, 0)).r;
}

vec3 DepthGetColorVisualization(in float x) {
  return step(kInvalidDepthThreshold, x) * TurboColormap(x);
}

void main() {
  vec3 lightDirection = normalize(uLightDirection);
  vec3 surfaceNormal = uUseDerivativeNormals
    ? normalize(cross(dFdx(vObjectPosition), dFdy(vObjectPosition)))
    : normalize(vNormal);

  // Compute UV coordinates relative to resolution
  // vec2 uv = gl_FragCoord.xy / uResolution;
  vec2 uv = vUv;

  // Ambient, diffuse, and specular terms
  vec3 ambient = 0.1 * uColor;
  float diff = max(dot(surfaceNormal, lightDirection), 0.0);
  vec3 diffuse = diff * uColor;

  vec3 viewDir = normalize(vViewPosition);
  vec3 reflectDir = reflect(-lightDirection, surfaceNormal);
  float spec = pow(max(dot(viewDir, reflectDir), 0.0), 16.0);
  vec3 specular = vec3(0.5) * spec; // Adjust specular color/strength

  // Combine Phong lighting
  vec3 finalColor = ambient + diffuse + specular;
  // finalColor = vec3(surfaceNormal);

  // Output color
  gl_FragColor = uOpacity * vec4(finalColor, 1.0);

  if (uDebug > 0.5) {
    return;
  }

  vec2 view_uv = vec2(uv.x, 1.0 - uv.y);
  vec2 depth_uv = (uNormDepthBufferFromNormView * vec4(view_uv, 0.0, 1.0)).xy;

  float depth = (uIsTextureArray ? DepthArrayGetMeters(uDepthTextureArray, depth_uv) : DepthGetMeters(uDepthTexture, depth_uv)) * 8.0;
  float normalized_depth =
    saturate((depth - uMinDepth) / (uMaxDepth - uMinDepth));
  gl_FragColor =  vec4(TurboColormap(normalized_depth), 1.0);
}
`
};
//#endregion
//#region src/depth/DepthMesh.ts
var DepthMesh = class extends MeshScript {
	static {
		this.isDepthMesh = true;
	}
	constructor(depthOptions, width, height, depthTextures) {
		const options = depthOptions.depthMesh;
		const depthResolution = options.depthFullResolution;
		const ignoreEdgePixels = options.ignoreEdgePixels;
		const activeRes = Math.max(2, depthResolution - 2 * ignoreEdgePixels);
		const minU = ignoreEdgePixels / (depthResolution - 1);
		const maxU = (depthResolution - 1 - ignoreEdgePixels) / (depthResolution - 1);
		const minV = ignoreEdgePixels / (depthResolution - 1);
		const maxV = (depthResolution - 1 - ignoreEdgePixels) / (depthResolution - 1);
		const geometry = createDepthPlaneGeometry(activeRes - 1, minU, maxU, minV, maxV);
		let material;
		let uniforms;
		if (options.useDepthTexture || options.showDebugTexture) {
			uniforms = {
				uDepthTexture: { value: null },
				uDepthTextureArray: { value: null },
				uIsTextureArray: { value: 0 },
				uColor: { value: new THREE.Color(11184810) },
				uResolution: { value: new THREE.Vector2(width, height) },
				uRawValueToMeters: { value: 1 },
				uMinDepth: { value: 0 },
				uMaxDepth: { value: 8 },
				uOpacity: { value: options.opacity },
				uDebug: { value: options.showDebugTexture ? 1 : 0 },
				uLightDirection: { value: new THREE.Vector3(1, 1, 1).normalize() },
				uUsingFloatDepth: { value: depthOptions.dataFormatPreference[0] === "float32" },
				uUseDerivativeNormals: { value: !options.updateVertexNormals },
				uNormDepthBufferFromNormView: { value: new THREE.Matrix4() }
			};
			material = new THREE.ShaderMaterial({
				uniforms,
				vertexShader: DepthMeshTexturedShader.vertexShader,
				fragmentShader: DepthMeshTexturedShader.fragmentShader,
				side: THREE.DoubleSide,
				transparent: true
			});
		} else {
			material = new THREE.ShadowMaterial({ opacity: options.shadowOpacity });
			material.depthWrite = false;
		}
		material.visible = options.showDebugTexture || options.renderShadow;
		super(geometry, material);
		this.depthOptions = depthOptions;
		this.depthTextures = depthTextures;
		this.worldPosition = new THREE.Vector3();
		this.worldQuaternion = new THREE.Quaternion();
		this.updateVertexNormals = false;
		this.minDepth = 8;
		this.maxDepth = 0;
		this.minDepthPrev = 8;
		this.maxDepthPrev = 0;
		this.colliders = [];
		this.projectionMatrixInverse = new THREE.Matrix4();
		this.lastColliderUpdateTime = 0;
		this.colliderId = 0;
		this.disposed = false;
		this.geometryUpdater = new DepthGeometryUpdater();
		this.gridRaycaster = new DepthMeshRaycaster();
		this.gridResolution = activeRes;
		this.visible = true;
		this.xb = {
			pointerEvents: "none",
			reticleMode: "surface"
		};
		this.options = options;
		this.lastColliderUpdateTime = performance.now();
		this.updateVertexNormals = options.updateVertexNormals;
		this.colliderUpdateFps = options.colliderUpdateFps;
		this.depthTextureMaterialUniforms = uniforms;
		if (options.renderShadow) {
			this.receiveShadow = true;
			this.castShadow = false;
		}
		if (options.useDownsampledGeometry) {
			this.downsampledGeometry = createDepthPlaneGeometry(39, minU, maxU, minV, maxV);
			this.downsampledMesh = new THREE.Mesh(this.downsampledGeometry, material);
			this.downsampledMesh.visible = false;
		}
	}
	get depthTextureUniforms() {
		return this.depthTextureMaterialUniforms;
	}
	/**
	* Sets a custom material (such as a ShaderMaterial or WebGPU NodeMaterial)
	* and registers a callback to synchronize uniforms on depth updates.
	* Existing uniforms on the material are preserved while missing depth
	* texture uniforms are attached as live references.
	*
	* @param material - The material to apply to the depth mesh.
	* @param onUpdate - Optional callback invoked whenever depth uniforms change.
	*/
	setCustomMaterial(material, onUpdate) {
		disposeMaterial(this.material);
		material.visible = this.options.showDebugTexture || this.options.renderShadow;
		if (this.depthTextureMaterialUniforms) {
			const materialWithUniforms = material;
			if (materialWithUniforms.uniforms && typeof materialWithUniforms.uniforms === "object") {
				for (const [key, uniform] of Object.entries(this.depthTextureMaterialUniforms)) if (materialWithUniforms.uniforms[key] === void 0) materialWithUniforms.uniforms[key] = uniform;
			} else materialWithUniforms.uniforms = { ...this.depthTextureMaterialUniforms };
		}
		this.material = material;
		if (this.downsampledMesh) this.downsampledMesh.material = material;
		this.customMaterialUpdateCallback = onUpdate;
		this.onBeforeRender = () => {
			this.customMaterialUpdateCallback?.();
		};
	}
	/**
	* Updates the depth data and geometry positions based on the provided camera
	* and depth data.
	*/
	updateDepth(depthData, projectionMatrixInverse, depthDataFormat) {
		this.projectionMatrixInverse = projectionMatrixInverse;
		this.minDepth = 8;
		this.maxDepth = 0;
		if (this.options.updateFullResolutionGeometry) this.updateFullResolutionGeometry(depthData, depthDataFormat);
		if (this.downsampledGeometry) {
			this.updateGeometry(depthData, this.downsampledGeometry, depthDataFormat);
			this.downsampledGeometry.attributes.position.needsUpdate = true;
		}
		this.minDepthPrev = this.minDepth;
		this.maxDepthPrev = this.maxDepth;
		const depthTextureLeft = this.depthTextures?.get(0);
		if (depthTextureLeft && this.depthTextureMaterialUniforms) {
			this.depthTextureMaterialUniforms.uUsingFloatDepth.value = depthDataFormat === "float32";
			this.depthTextureMaterialUniforms.uUseDerivativeNormals.value = !this.options.updateVertexNormals;
			if (depthData.normDepthBufferFromNormView) this.depthTextureMaterialUniforms.uNormDepthBufferFromNormView.value.fromArray(depthData.normDepthBufferFromNormView.matrix);
			else this.depthTextureMaterialUniforms.uNormDepthBufferFromNormView.value.identity();
			const isTextureArray = depthTextureLeft instanceof THREE.ExternalTexture;
			this.depthTextureMaterialUniforms.uIsTextureArray.value = isTextureArray ? 1 : 0;
			if (isTextureArray) this.depthTextureMaterialUniforms.uDepthTextureArray.value = depthTextureLeft;
			else this.depthTextureMaterialUniforms.uDepthTexture.value = depthTextureLeft;
			this.depthTextureMaterialUniforms.uMinDepth.value = this.minDepth;
			this.depthTextureMaterialUniforms.uMaxDepth.value = this.maxDepth;
			this.depthTextureMaterialUniforms.uRawValueToMeters.value = this.depthTextures.depthData.length ? this.depthTextures.depthData[0].rawValueToMeters : 1;
		}
		this.customMaterialUpdateCallback?.();
		if (this.options.updateVertexNormals) computeGridVertexNormals(this.geometry, this.gridResolution, this.gridResolution);
		this.updateColliderIfNeeded();
	}
	updatePose(translation, quaternion) {
		this.position.copy(translation);
		this.quaternion.copy(quaternion);
		if (this.downsampledMesh) {
			this.downsampledMesh.position.copy(translation);
			this.downsampledMesh.quaternion.copy(quaternion);
			this.downsampledMesh.updateMatrixWorld();
		}
	}
	/**
	* Method to manually update the full resolution geometry.
	* Only needed if options.updateFullResolutionGeometry is false.
	*/
	updateFullResolutionGeometry(depthData, depthDataFormat) {
		this.updateGeometry(depthData, this.geometry, depthDataFormat);
		this.geometry.attributes.position.needsUpdate = true;
	}
	/**
	* Internal method to update the geometry of the depth mesh.
	*/
	updateGeometry(depthData, geometry, depthDataFormat) {
		const bounds = this.geometryUpdater.updateGeometryPositions({
			depthData,
			geometry,
			depthDataFormat,
			projectionMatrixInverse: this.projectionMatrixInverse,
			patchHoles: this.options.patchHoles,
			patchHolesUpper: this.options.patchHolesUpper,
			minDepthPrev: this.minDepthPrev,
			maxDepthPrev: this.maxDepthPrev,
			minDepth: this.minDepth,
			maxDepth: this.maxDepth
		});
		this.minDepth = bounds.minDepth;
		this.maxDepth = bounds.maxDepth;
	}
	/**
	* Optimizes collider updates to run periodically based on the specified FPS.
	*/
	updateColliderIfNeeded() {
		const timeSinceLastUpdate = performance.now() - this.lastColliderUpdateTime;
		if (this.RAPIER && timeSinceLastUpdate > 1e3 / this.colliderUpdateFps) {
			this.getWorldPosition(this.worldPosition);
			this.getWorldQuaternion(this.worldQuaternion);
			this.rigidBody.setTranslation(this.worldPosition, false);
			this.rigidBody.setRotation(this.worldQuaternion, false);
			const geometry = this.downsampledGeometry ? this.downsampledGeometry : this.geometry;
			const vertices = geometry.attributes.position.array;
			const indices = geometry.getIndex().array;
			const shape = this.RAPIER.ColliderDesc.trimesh(vertices, indices).setDensity(1);
			if (this.options.useDualCollider) {
				this.colliderId = (this.colliderId + 1) % 2;
				this.blendedWorld.removeCollider(this.colliders[this.colliderId], false);
				this.colliders[this.colliderId] = this.blendedWorld.createCollider(shape, this.rigidBody);
			} else {
				const newCollider = this.blendedWorld.createCollider(shape, this.rigidBody);
				this.blendedWorld.removeCollider(this.collider, false);
				this.collider = newCollider;
			}
			this.lastColliderUpdateTime = performance.now();
		}
	}
	initRapierPhysics(rapier, blendedWorld) {
		this.getWorldPosition(this.worldPosition);
		this.getWorldQuaternion(this.worldQuaternion);
		const desc = rapier.RigidBodyDesc.fixed().setTranslation(this.worldPosition.x, this.worldPosition.y, this.worldPosition.z).setRotation(this.worldQuaternion);
		this.rigidBody = blendedWorld.createRigidBody(desc);
		const vertices = this.geometry.attributes.position.array;
		const indices = this.geometry.getIndex().array;
		const shape = rapier.ColliderDesc.trimesh(vertices, indices);
		if (this.options.useDualCollider) {
			this.colliders = [];
			this.colliders.push(blendedWorld.createCollider(shape, this.rigidBody), blendedWorld.createCollider(shape, this.rigidBody));
			this.colliderId = 0;
		} else this.collider = blendedWorld.createCollider(shape, this.rigidBody);
		this.RAPIER = rapier;
		this.blendedWorld = blendedWorld;
		this.lastColliderUpdateTime = performance.now();
	}
	/**
	* Customizes raycasting to compute normals for intersections.
	* Uses a 2D projective grid walk over the depth heightfield when depth
	* data is available, avoiding brute-force tests across all grid triangles.
	* @param raycaster - The raycaster object.
	* @param intersects - Array to store intersections.
	* @returns - True if intersections are found.
	*/
	raycast(raycaster, intersects) {
		const geometry = this.downsampledGeometry ?? this.geometry;
		const material = this.material;
		if (material === void 0) return true;
		const meta = this.geometryUpdater.getGeometryMetadata(geometry);
		if (meta && meta.hasDepthData && meta.isRectilinear && !Array.isArray(material)) {
			this.gridRaycaster.raycast({
				targetObject: this,
				geometry,
				meta,
				material,
				matrixWorld: this.downsampledMesh ? this.downsampledMesh.matrixWorld : this.matrixWorld,
				updateVertexNormals: this.updateVertexNormals,
				raycaster,
				intersects
			});
			return true;
		}
		const intersections = [];
		if (this.downsampledMesh) this.downsampledMesh.raycast(raycaster, intersections);
		else super.raycast(raycaster, intersections);
		intersections.forEach((intersect) => {
			intersect.object = this;
		});
		if (!this.updateVertexNormals) intersections.forEach((intersect) => {
			if (intersect.normal && intersect.face) intersect.normal.copy(intersect.face.normal);
		});
		intersects.push(...intersections);
		return true;
	}
	getColliderFromHandle(handle) {
		if (this.collider?.handle == handle) return this.collider;
		for (const collider of this.colliders) if (collider?.handle == handle) return collider;
	}
	/** Called by Depth at terminal teardown, not on Script disconnection. */
	disposeResources() {
		if (this.disposed) return;
		this.disposed = true;
		const world = this.blendedWorld;
		const body = this.rigidBody;
		this.blendedWorld = void 0;
		this.rigidBody = void 0;
		this.RAPIER = void 0;
		this.collider = void 0;
		this.colliders.length = 0;
		let firstError;
		const cleanups = [
			() => {
				if (body) world.removeRigidBody(body);
			},
			() => this.geometry.dispose(),
			() => this.downsampledGeometry?.dispose(),
			() => disposeMaterial(this.material)
		];
		for (const cleanup of cleanups) try {
			cleanup();
		} catch (error) {
			firstError ??= error;
		}
		this.downsampledMesh?.removeFromParent();
		this.downsampledMesh = void 0;
		this.downsampledGeometry = void 0;
		if (this.depthTextureMaterialUniforms) {
			this.depthTextureMaterialUniforms.uDepthTexture.value = null;
			this.depthTextureMaterialUniforms.uDepthTextureArray.value = null;
		}
		this.depthTextures = void 0;
		if (firstError !== void 0) throw firstError;
	}
};
//#endregion
//#region src/context/shared/SemanticObjectUtils.ts
const boundsBox = new THREE.Box3();
const boundsCorner = new THREE.Vector3();
function isSemanticInternalObject(object) {
	if (object.userData.xrblocksPrivateSelf === true || isInternalRoot(object)) return true;
	let parent = object.parent;
	while (parent) {
		if (isInternalRoot(parent)) return true;
		parent = parent.parent;
	}
	return false;
}
function isObjectVisible(object) {
	let current = object;
	while (current) {
		if (!current.visible) return false;
		current = current.parent;
	}
	return true;
}
function hasRenderableDescendant(object) {
	const stack = [...object.children];
	while (stack.length > 0) {
		const child = stack.pop();
		if (child.userData.xrblocksPrivateSelf === true) {
			stack.push(...child.children);
			continue;
		}
		if (isSemanticInternalObject(child)) continue;
		if (child instanceof THREE.Mesh) return true;
		stack.push(...child.children);
	}
	return false;
}
function isDescendantOf$3(object, ancestor) {
	let current = object;
	while (current) {
		if (current === ancestor) return true;
		current = current.parent;
	}
	return false;
}
function getObjectBounds(object, target) {
	const clipped = getUIPresentationBounds(object, target ?? new THREE.Box3());
	if (clipped !== void 0) return clipped;
	const presentation = getUIPresentationObject(object);
	if (presentation) {
		const presentationBounds = getThreeObjectBounds(presentation, target);
		if (presentationBounds) return presentationBounds;
	}
	const uiBounds = getUIObjectBounds(object, target);
	if (uiBounds) return uiBounds;
	return getThreeObjectBounds(object, target);
}
function getThreeObjectBounds(object, target) {
	try {
		boundsBox.setFromObject(object);
	} catch (_error) {
		return null;
	}
	if (boundsBox.isEmpty()) return null;
	return target ? target.copy(boundsBox) : boundsBox.clone();
}
function isInternalRoot(object) {
	return object.userData.xrblocksPrivate === true || object instanceof XRSystems || object instanceof DepthMesh || object.constructor.isDepthMesh === true;
}
function getUIObjectBounds(object, target) {
	const uiObject = object;
	const size = (object instanceof UICard ? getResolvedUICardSize(object) : void 0) ?? uiObject.size;
	if (uiObject.isUI !== true || typeof size?.width !== "number" || typeof size.height !== "number") return null;
	object.updateMatrixWorld(true);
	const halfWidth = size.width / 2;
	const halfHeight = size.height / 2;
	boundsBox.makeEmpty();
	for (const x of [-halfWidth, halfWidth]) for (const y of [-halfHeight, halfHeight]) {
		boundsCorner.set(x, y, 0).applyMatrix4(object.matrixWorld);
		boundsBox.expandByPoint(boundsCorner);
	}
	return target ? target.copy(boundsBox) : boundsBox.clone();
}
//#endregion
//#region src/context/scene/semantic-tree/SemanticTreeBuilder.ts
const tempPosition$1 = new THREE.Vector3();
const tempBoundsCenter = new THREE.Vector3();
const tempBoundsSize = new THREE.Vector3();
const tempBoundsBox$2 = new THREE.Box3();
let snapshotCounter = 0;
function buildSemanticTree({ scene, registry, capturedAt, interaction }) {
	scene.updateMatrixWorld(true);
	const nodes = {};
	const rootIds = [];
	const nodeObjects = /* @__PURE__ */ new Map();
	const objectNodeIds = /* @__PURE__ */ new WeakMap();
	const roundedCapturedAt = roundContextNumber(capturedAt);
	const snapshotId = `ctx_snapshot_${Math.round(roundedCapturedAt)}_${snapshotCounter++}`;
	const visit = (object, semanticParentId) => {
		if (object.userData.xrblocksPrivateSelf === true) {
			for (const child of object.children) visit(child, semanticParentId);
			return;
		}
		if (shouldPruneObject(object)) return;
		const semantic = describeSemanticObject(object, interaction);
		let nextSemanticParentId = semanticParentId;
		if (semantic) {
			const id = registry.getNodeId(object);
			const node = createSemanticNode(object, id, semantic, semanticParentId);
			nodes[id] = node;
			nodeObjects.set(id, object);
			objectNodeIds.set(object, id);
			if (semanticParentId) nodes[semanticParentId]?.children.push(id);
			else rootIds.push(id);
			nextSemanticParentId = id;
		}
		for (const child of object.children) visit(child, nextSemanticParentId);
	};
	for (const child of scene.children) visit(child, void 0);
	return {
		tree: {
			snapshotId,
			capturedAt: roundedCapturedAt,
			rootIds,
			nodes
		},
		nodeObjects,
		objectNodeIds
	};
}
function shouldPruneObject(object) {
	if (object.userData.semantic?.hidden) return true;
	if (isUIElement(object) && object.parent instanceof UIDropdown && !object.visible) return true;
	return isSemanticInternalObject(object);
}
function describeSemanticObject(object, interaction) {
	const override = object.userData.semantic;
	const hasExplicitIdentity = hasExplicitSemanticIdentity(object);
	const role = resolveRole(object);
	if (!role) return null;
	if (!hasExplicitIdentity) {
		if (object instanceof THREE.Mesh && hasSemanticAncestor(object) || isLayoutOnlyContainer(object, role)) return null;
	}
	const disabled = override?.disabled ?? inferDisabled(object);
	return {
		role,
		name: override?.name ?? inferName(object),
		source: override?.source ?? inferSource(object),
		text: override?.text ?? inferText(object),
		traits: mergeTraits(inferTraits(object, disabled), override?.traits),
		disabled,
		selected: interaction?.isSelectingAt(object),
		hovered: interaction?.isHovered(object),
		pointerEvents: object.xb?.pointerEvents ?? "auto",
		interactionEnabled: object.xb?.interactionEnabled ?? true,
		...inferValue(object),
		...inferChecked(object),
		...object instanceof UIDropdown ? { expanded: object.open } : {},
		...inferEditingState(object)
	};
}
function hasSemanticAncestor(object) {
	let parent = object.parent;
	while (parent) {
		const hasExplicitIdentity = hasExplicitSemanticIdentity(parent);
		const role = resolveRole(parent);
		if (role && (hasExplicitIdentity || !isLayoutOnlyContainer(parent, role))) return true;
		parent = parent.parent;
	}
	return false;
}
function hasExplicitSemanticIdentity(object) {
	const semantic = object.userData.semantic;
	return Boolean(semantic?.role || semantic?.name);
}
function resolveRole(object) {
	const semantic = object.userData.semantic;
	if (semantic?.role) return semantic.role;
	const inferredRole = inferRole(object);
	if (inferredRole) return inferredRole;
	return semantic?.name ? inferExplicitRole(object) : "";
}
function inferRole(object) {
	if (isUIElement(object)) {
		const kind = getUIElementKind(object);
		if (kind === "button") return "button";
		if (kind === "slider") return "slider";
		if (kind === "toggle") return "switch";
		if (kind === "progress") return "progressbar";
		if (kind === "dropdown") return "combobox";
		if (kind === "dropdownOption") return "option";
		if (kind === "input") return "textbox";
		if (kind === "scroll") return object.parent instanceof UIDropdown ? "listbox" : "region";
		if (kind === "text") return "text";
		if (kind === "image" || kind === "icon") return "image";
		return "group";
	}
	if (object instanceof THREE.Mesh) return "object";
	if (object instanceof THREE.Group && hasRenderableDescendant(object)) return object.name ? "group" : "";
	return "";
}
function inferExplicitRole(object) {
	return object.children.length > 0 ? "group" : "object";
}
function inferName(object) {
	const semanticObject = object;
	return semanticObject.ariaLabel ?? semanticObject.label ?? semanticObject.text ?? semanticObject.icon ?? object.name ?? `${object.type}_${object.id}`;
}
function inferText(object) {
	if (object instanceof UIDropdown) return object.options.find((option) => option.value === object.value)?.label;
	return object.text;
}
function inferSource(object) {
	if (isUIElement(object)) return "xrblocks";
	return "three";
}
function inferTraits(object, disabled) {
	const traits = /* @__PURE__ */ new Set();
	if (object.xb?.manipulation) traits.add("manipulable");
	if (isUIElement(object) && (getUIElementKind(object) === "button" || getUIElementKind(object) === "slider" || getUIElementKind(object) === "toggle" || getUIElementKind(object) === "dropdown" || getUIElementKind(object) === "dropdownOption" || getUIElementKind(object) === "input") && object.xb?.interactionEnabled !== false && !disabled) traits.add("selectable");
	if (getSemanticControl(object)?.scroll) traits.add("scrollable");
	if (isUIElement(object) && getUIElementKind(object) === "input" && !object.readOnly && !disabled) traits.add("editable");
	return traits.size ? [...traits] : void 0;
}
function mergeTraits(inferred, explicit) {
	if (!inferred?.length && !explicit?.length) return void 0;
	return [.../* @__PURE__ */ new Set([...inferred ?? [], ...explicit ?? []])];
}
function inferValue(object) {
	if (object instanceof UIDropdown) return object.value === void 0 ? {} : { value: object.value };
	if (!isUIElement(object)) return {};
	const kind = getUIElementKind(object);
	if (kind !== "slider" && kind !== "progress") return {};
	const range = object;
	return {
		value: range.value,
		min: range.min,
		max: range.max
	};
}
function inferChecked(object) {
	if (!isUIElement(object)) return {};
	const kind = getUIElementKind(object);
	if (kind !== "toggle" && kind !== "dropdownOption") return {};
	return { checked: object.checked };
}
function inferDisabled(object) {
	return getSemanticControl(object)?.isDisabled() ?? object.disabled;
}
function inferEditingState(object) {
	const description = {};
	if (isUIElement(object) && getUIElementKind(object) === "input") {
		const input = object;
		description.focused = input.focused;
		description.readOnly = input.readOnly;
		description.multiline = input.multiline;
	}
	const scroll = getSemanticControl(object)?.scroll;
	if (scroll) {
		description.scroll = {
			offset: roundContextNumber(scroll.getOffset()),
			viewportHeight: roundContextNumber(scroll.getViewportHeight())
		};
		if (object instanceof UIScrollView) {
			description.scroll.maximum = roundContextNumber(object.maxScrollTop);
			description.scroll.contentHeight = roundContextNumber(object.scrollHeight);
		}
	}
	return description;
}
function isLayoutOnlyContainer(object, role) {
	const className = object.constructor.name;
	if (role !== "group") return false;
	return !object.name && (className === "Object3D" || className === "Group");
}
function createSemanticNode(object, id, semantic, parentId) {
	object.getWorldPosition(tempPosition$1);
	const node = {
		id,
		role: semantic.role,
		name: semantic.name,
		visible: isEffectivelyVisible(object),
		pointerEvents: semantic.pointerEvents,
		interactionEnabled: semantic.interactionEnabled,
		position: [
			roundContextNumber(tempPosition$1.x),
			roundContextNumber(tempPosition$1.y),
			roundContextNumber(tempPosition$1.z)
		],
		children: [],
		objectId: object.id,
		source: semantic.source,
		type: object.constructor.name || object.type
	};
	if (parentId) node.parentId = parentId;
	if (semantic.text) node.text = semantic.text;
	if (semantic.traits?.length) node.traits = semantic.traits;
	if (semantic.disabled !== void 0) node.disabled = semantic.disabled;
	if (semantic.selected !== void 0) node.selected = semantic.selected;
	if (semantic.hovered !== void 0) node.hovered = semantic.hovered;
	if (semantic.checked !== void 0) node.checked = semantic.checked;
	if (semantic.expanded !== void 0) node.expanded = semantic.expanded;
	if (semantic.focused !== void 0) node.focused = semantic.focused;
	if (semantic.readOnly !== void 0) node.readOnly = semantic.readOnly;
	if (semantic.multiline !== void 0) node.multiline = semantic.multiline;
	if (semantic.scroll !== void 0) node.scroll = semantic.scroll;
	if (semantic.value !== void 0) node.value = semantic.value;
	if (semantic.min !== void 0) node.min = semantic.min;
	if (semantic.max !== void 0) node.max = semantic.max;
	const bounds = getSemanticBounds(object);
	if (bounds) node.bounds = bounds;
	return node;
}
function isEffectivelyVisible(object) {
	let current = object;
	while (current) {
		if (!current.visible) return false;
		current = current.parent;
	}
	return true;
}
function getSemanticBounds(object) {
	const bounds = getObjectBounds(object, tempBoundsBox$2);
	if (!bounds) return;
	const center = bounds.getCenter(tempBoundsCenter);
	const size = bounds.getSize(tempBoundsSize);
	return {
		center: [
			roundContextNumber(center.x),
			roundContextNumber(center.y),
			roundContextNumber(center.z)
		],
		size: [
			roundContextNumber(size.x),
			roundContextNumber(size.y),
			roundContextNumber(size.z)
		]
	};
}
//#endregion
//#region src/context/shared/SemanticIdRegistry.ts
const LABEL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
function formatLabel(index) {
	let value = index;
	let label = "";
	do {
		label = LABEL_ALPHABET[value % 26] + label;
		value = Math.floor(value / 26) - 1;
	} while (value >= 0);
	return label;
}
var SemanticIdRegistry = class {
	constructor() {
		this.nextNodeIndex = 1;
		this.nextLabelIndex = 0;
		this.nodeIds = /* @__PURE__ */ new WeakMap();
		this.labels = /* @__PURE__ */ new WeakMap();
	}
	getNodeId(object) {
		let id = this.nodeIds.get(object);
		if (!id) {
			id = `ctx_${this.nextNodeIndex++}`;
			this.nodeIds.set(object, id);
		}
		return id;
	}
	getMarkLabel(object) {
		let label = this.labels.get(object);
		if (!label) {
			label = formatLabel(this.nextLabelIndex++);
			this.labels.set(object, label);
		}
		return label;
	}
};
//#endregion
//#region src/context/scene/som/SetOfMarkBuilder.ts
const tempCenter$1 = new THREE.Vector3();
const tempBoundsBox$1 = new THREE.Box3();
const tempProjection$1 = new THREE.Vector3();
async function createSetOfMarkContext({ tree, image, nodeObjects, registry, projectionMatrix, matrixWorldInverse }) {
	const marks = [];
	for (const node of Object.values(tree.nodes)) {
		if (!node.view?.inLineOfSight) continue;
		const object = nodeObjects.get(node.id);
		if (!object) continue;
		const screenPosition = projectObjectCenter(object, projectionMatrix, matrixWorldInverse);
		if (!screenPosition) continue;
		marks.push({
			label: registry.getMarkLabel(object),
			nodeId: node.id,
			role: node.role,
			name: node.name,
			x: screenPosition.x,
			y: screenPosition.y
		});
	}
	return {
		snapshotId: tree.snapshotId,
		capturedAt: tree.capturedAt,
		image: await renderSetOfMarkImage(image, marks),
		marks
	};
}
function projectObjectCenter(object, projectionMatrix, matrixWorldInverse) {
	const box = getObjectBounds(object, tempBoundsBox$1);
	if (box) box.getCenter(tempCenter$1);
	else object.getWorldPosition(tempCenter$1);
	const projected = tempProjection$1.copy(tempCenter$1).applyMatrix4(matrixWorldInverse).applyMatrix4(projectionMatrix);
	if (projected.x < -1 || projected.x > 1 || projected.y < -1 || projected.y > 1 || projected.z < -1 || projected.z > 1) return null;
	return {
		x: roundContextNumber((projected.x + 1) / 2),
		y: roundContextNumber((1 - projected.y) / 2)
	};
}
async function renderSetOfMarkImage(image, marks) {
	if (typeof document === "undefined" || !image || marks.length === 0) return image;
	const img = new Image();
	img.src = image;
	await new Promise((resolve, reject) => {
		img.onload = () => resolve();
		img.onerror = () => reject(/* @__PURE__ */ new Error("Failed to load SOM screenshot."));
	});
	const canvas = document.createElement("canvas");
	canvas.width = img.width;
	canvas.height = img.height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return image;
	ctx.drawImage(img, 0, 0);
	for (const mark of marks) {
		const x = mark.x * canvas.width;
		const y = mark.y * canvas.height;
		ctx.beginPath();
		ctx.arc(x, y, 14, 0, Math.PI * 2);
		ctx.fillStyle = "#ff005599";
		ctx.fill();
		ctx.lineWidth = 2;
		ctx.strokeStyle = "#ffffff";
		ctx.stroke();
		ctx.fillStyle = "#ffffff";
		ctx.font = "bold 14px Arial";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.fillText(mark.label, x, y);
	}
	return canvas.toDataURL("image/png");
}
//#endregion
//#region src/context/scene/visible-objects/VisibleObjectsBuilder.ts
const tempCenter = new THREE.Vector3();
const tempProjection = new THREE.Vector3();
const tempCameraPosition = new THREE.Vector3();
const tempDirection = new THREE.Vector3();
const tempBoundsBox = new THREE.Box3();
const raycaster = new THREE.Raycaster();
function createVisibleObjectsContext({ scene, camera, semanticTree, occlusionOpacityThreshold = 0 }) {
	scene.updateMatrixWorld(true);
	camera.updateMatrixWorld(true);
	camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
	const nodes = { ...semanticTree.tree.nodes };
	const raycastTargets = scene.children.filter((child) => child.visible && !isSemanticInternalObject(child));
	for (const nodeId of Object.keys(nodes)) {
		const node = nodes[nodeId];
		const object = semanticTree.nodeObjects.get(nodeId);
		nodes[nodeId] = {
			...node,
			view: object ? createSemanticViewData({
				camera,
				node,
				object,
				raycastTargets,
				occlusionOpacityThreshold
			}) : createNotRenderedViewData()
		};
	}
	return {
		...semanticTree.tree,
		nodes
	};
}
function createSemanticViewData({ camera, node, object, raycastTargets, occlusionOpacityThreshold }) {
	if (!node.visible || !isObjectVisible(object)) return createNotRenderedViewData();
	if (getUIPresentationBounds(object, tempBoundsBox) === null) return createNotRenderedViewData();
	const center = getObjectBounds(object, tempBoundsBox)?.getCenter(tempCenter) ?? object.getWorldPosition(tempCenter);
	const projected = projectWorldPoint(center, camera);
	if (!isProjectedInFrame(projected)) return {
		rendered: true,
		inFrame: false,
		inLineOfSight: false,
		...projectedToScreenCoordinates(projected)
	};
	return {
		rendered: true,
		inFrame: true,
		inLineOfSight: isObjectInLineOfSight({
			camera,
			object,
			targetPoint: center,
			raycastTargets,
			occlusionOpacityThreshold
		}),
		...projectedToScreenCoordinates(projected)
	};
}
function createNotRenderedViewData() {
	return {
		rendered: false,
		inFrame: false,
		inLineOfSight: false
	};
}
function projectWorldPoint(point, camera) {
	return tempProjection.copy(point).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
}
function isProjectedInFrame(projected) {
	return projected.x >= -1 && projected.x <= 1 && projected.y >= -1 && projected.y <= 1 && projected.z >= -1 && projected.z <= 1;
}
function projectedToScreenCoordinates(projected) {
	return {
		x: roundContextNumber((projected.x + 1) / 2),
		y: roundContextNumber((1 - projected.y) / 2)
	};
}
function isObjectInLineOfSight({ camera, object, targetPoint, raycastTargets, occlusionOpacityThreshold }) {
	camera.getWorldPosition(tempCameraPosition);
	tempDirection.copy(targetPoint).sub(tempCameraPosition);
	const targetDistance = tempDirection.length();
	if (targetDistance <= 0) return true;
	raycaster.camera = camera;
	raycaster.set(tempCameraPosition, tempDirection.normalize());
	raycaster.near = 0;
	raycaster.far = targetDistance;
	return raycaster.intersectObjects(raycastTargets, true).find((hit) => {
		if (hit.distance >= targetDistance - 1e-4) return false;
		if (isSemanticInternalObject(hit.object)) return false;
		if (isDescendantOf$3(hit.object, object) || isDescendantOf$3(object, hit.object)) return false;
		if (!isOpacityOccluding(hit.object, occlusionOpacityThreshold)) return false;
		return isObjectVisible(hit.object);
	}) === void 0;
}
function isOpacityOccluding(object, occlusionOpacityThreshold) {
	if (!(object instanceof THREE.Mesh)) return true;
	return getMaterialOpacity(object.material) > occlusionOpacityThreshold;
}
function getMaterialOpacity(material) {
	return Math.max(...(Array.isArray(material) ? material : [material]).map((item) => item.transparent ? item.opacity : 1));
}
//#endregion
//#region src/context/scene/SceneDetector.ts
var SceneDetector = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.registry = new SemanticIdRegistry();
		this.snapshot = null;
		this.snapshotPromise = null;
		this.activeClients = /* @__PURE__ */ new Set();
		this.currentDetectionPromise = null;
		this.currentVisibleObjectsPromise = null;
		this.currentSetOfMarkPromise = null;
		this.currentContextPromise = null;
		this.currentContextRequestKey = "";
		this.lastContinuousDetectionStartedAtMs = -Infinity;
		this.disposed = false;
		this.tree = null;
		this.visibleObjects = null;
		this.setOfMark = null;
	}
	static {
		this.dependencies = {
			options: ContextOptions,
			scene: THREE.Scene,
			camera: THREE.Camera,
			screenshotSynthesizer: ScreenshotSynthesizer,
			simulationTimer: SimulationTimer,
			interaction: Interaction
		};
	}
	init({ options, scene, camera, screenshotSynthesizer, simulationTimer, interaction, deviceCamera }) {
		this.options = options;
		this.scene = scene;
		this.camera = camera;
		this.screenshotSynthesizer = screenshotSynthesizer;
		this.simulationTimer = simulationTimer;
		this.interaction = interaction;
		this.deviceCamera = deviceCamera ?? this.deviceCamera;
		this.snapshot = null;
		this.disposed = false;
	}
	setDeviceCamera(deviceCamera) {
		this.deviceCamera = deviceCamera;
	}
	resolveNodeObject(nodeId) {
		return this.snapshot?.semanticInternal?.nodeObjects.get(nodeId);
	}
	start(client) {
		if (!this.options.enabled || !this.options.scene.enabled) {
			console.warn("Cannot start scene context detection: scene context is not enabled.");
			return;
		}
		if (this.activeClients.has(client)) return;
		this.activeClients.add(client);
		if (this.activeClients.size === 1) this.runContinuousDetection();
	}
	stop(client) {
		this.activeClients.delete(client);
	}
	update() {
		if (!this.shouldRunContinuous()) return;
		this.runContinuousDetection();
	}
	shouldRunContinuous(now = performance.now()) {
		if (this.activeClients.size === 0 || this.currentDetectionPromise) return;
		const pollingIntervalMs = this.options.scene.pollingIntervalMs;
		if (pollingIntervalMs > 0 && now - this.lastContinuousDetectionStartedAtMs < pollingIntervalMs) return;
		return true;
	}
	runDetection() {
		if (this.currentDetectionPromise) return this.currentDetectionPromise;
		if (this.activeClients.size > 0) {
			this.runContinuousDetection();
			return this.currentDetectionPromise;
		}
		this.currentDetectionPromise = this.runContextDetection({ semanticTree: true }).then((result) => result.semanticTree).finally(() => {
			this.currentDetectionPromise = null;
		});
		return this.currentDetectionPromise;
	}
	runVisibleObjectsDetection() {
		if (this.currentVisibleObjectsPromise) return this.currentVisibleObjectsPromise;
		this.currentVisibleObjectsPromise = this.runContextDetection({
			semanticTree: false,
			visibleObjects: true
		}).then((result) => result.visibleObjects).finally(() => {
			this.currentVisibleObjectsPromise = null;
		});
		return this.currentVisibleObjectsPromise;
	}
	runSetOfMarkDetection() {
		if (this.currentSetOfMarkPromise) return this.currentSetOfMarkPromise;
		this.currentSetOfMarkPromise = this.runContextDetection({
			semanticTree: false,
			visibleObjects: true,
			setOfMark: true
		}, { preserveVisibleObjects: true }).then((result) => result.setOfMark).finally(() => {
			this.currentSetOfMarkPromise = null;
		});
		return this.currentSetOfMarkPromise;
	}
	runContextDetection(options = {
		semanticTree: true,
		visibleObjects: true,
		setOfMark: true
	}, snapshotOptions = {}) {
		const request = {
			semanticTree: options.semanticTree !== false,
			visibleObjects: options.visibleObjects === true,
			setOfMark: options.setOfMark === true
		};
		const requestKey = JSON.stringify({
			...request,
			preserveVisibleObjects: snapshotOptions.preserveVisibleObjects === true
		});
		if (this.currentContextPromise && this.currentContextRequestKey === requestKey) return this.currentContextPromise;
		this.beginSnapshot(snapshotOptions);
		this.currentContextRequestKey = requestKey;
		this.currentContextPromise = this.detectSceneContext(request).finally(() => {
			this.currentContextPromise = null;
			this.currentContextRequestKey = "";
		});
		return this.currentContextPromise;
	}
	runContinuousDetection() {
		if (this.currentDetectionPromise) return this.currentDetectionPromise;
		this.lastContinuousDetectionStartedAtMs = performance.now();
		this.currentDetectionPromise = this.runContextDetection({
			semanticTree: true,
			visibleObjects: this.options.scene.visibleObjects.enabled,
			setOfMark: this.options.scene.som.enabled
		}).then((result) => result.semanticTree).then((result) => {
			this.tree = result;
			return result;
		}).finally(() => {
			this.currentDetectionPromise = null;
		});
		return this.currentDetectionPromise;
	}
	async detectSceneContext(options) {
		if (this.disposed) return {};
		const result = {};
		if (options.semanticTree) {
			result.semanticTree = await this.getSemanticTree();
			if (this.disposed) return {};
			this.tree = result.semanticTree;
		}
		if (options.visibleObjects || options.setOfMark) {
			result.visibleObjects = await this.getVisibleObjectsContext();
			if (this.disposed) return {};
		}
		if (options.setOfMark) {
			result.setOfMark = await this.getSetOfMarkContext();
			if (this.disposed) return {};
		}
		return this.disposed ? {} : result;
	}
	beginSnapshot(options = {}) {
		if (options.preserveVisibleObjects && this.snapshot?.visibleObjects) {
			this.snapshot.som = void 0;
			return;
		}
		this.snapshot = {};
	}
	async getSemanticTree() {
		return (await this.getSnapshot()).semanticInternal.tree;
	}
	async getVisibleObjectsContext(camera = this.camera) {
		const snapshot = await this.getSnapshot();
		if (!snapshot.visibleObjects) snapshot.visibleObjects = createVisibleObjectsContext({
			scene: this.scene,
			camera,
			semanticTree: snapshot.semanticInternal,
			occlusionOpacityThreshold: this.options.scene.visibleObjects.occlusionOpacityThreshold
		});
		if (!this.disposed) this.visibleObjects = snapshot.visibleObjects;
		return snapshot.visibleObjects;
	}
	async getSetOfMarkContext() {
		const snapshot = await this.getSnapshot();
		if (!snapshot.som) {
			const camera = this.camera;
			camera.updateMatrixWorld(true);
			camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
			const projectionMatrix = camera.projectionMatrix.clone();
			const matrixWorldInverse = camera.matrixWorldInverse.clone();
			const visibleObjects = await this.getVisibleObjectsContext(camera);
			const overlayOnCamera = this.deviceCamera?.loaded === true;
			snapshot.som = await createSetOfMarkContext({
				tree: visibleObjects,
				image: await this.screenshotSynthesizer.getScreenshot(overlayOnCamera),
				nodeObjects: snapshot.semanticInternal.nodeObjects,
				registry: this.registry,
				projectionMatrix,
				matrixWorldInverse
			});
		}
		if (!this.disposed) this.setOfMark = snapshot.som;
		return snapshot.som;
	}
	async getSnapshot() {
		if (this.snapshot?.semanticInternal) return this.snapshot;
		if (this.snapshotPromise) return this.snapshotPromise;
		this.snapshotPromise = Promise.resolve().then(() => {
			const snapshot = this.snapshot ?? {};
			snapshot.semanticInternal = buildSemanticTree({
				scene: this.scene,
				registry: this.registry,
				capturedAt: this.getCaptureTimeMs(),
				interaction: this.interaction
			});
			this.snapshot = snapshot;
			return snapshot;
		}).finally(() => {
			this.snapshotPromise = null;
		});
		return this.snapshotPromise;
	}
	dispose() {
		this.disposed = true;
		this.activeClients.clear();
		this.snapshot = null;
		this.snapshotPromise = null;
		this.currentDetectionPromise = null;
		this.currentVisibleObjectsPromise = null;
		this.currentSetOfMarkPromise = null;
		this.currentContextPromise = null;
		this.currentContextRequestKey = "";
		this.tree = null;
		this.visibleObjects = null;
		this.setOfMark = null;
	}
	getCaptureTimeMs() {
		return this.simulationTimer?.getElapsedMs() ?? performance.now();
	}
};
//#endregion
//#region src/context/Context.ts
var Context = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.editorIcon = "account_tree";
	}
	static {
		this.dependencies = {
			options: ContextOptions,
			scene: THREE.Scene,
			camera: THREE.Camera,
			screenshotSynthesizer: ScreenshotSynthesizer
		};
	}
	init({ options, deviceCamera }) {
		this.options = options;
		this.removeDetectors();
		this.deviceCamera = deviceCamera ?? this.deviceCamera;
		if (!options.enabled) return;
		if (options.scene.enabled) {
			this.scene = new SceneDetector();
			this.scene.setDeviceCamera(this.deviceCamera);
			this.add(this.scene);
		}
	}
	setDeviceCamera(deviceCamera) {
		this.deviceCamera = deviceCamera;
		this.scene?.setDeviceCamera(deviceCamera);
	}
	dispose() {
		this.removeDetectors();
	}
	removeDetectors() {
		if (this.scene) {
			this.scene.dispose();
			this.remove(this.scene);
		}
		this.scene = void 0;
	}
};
//#endregion
//#region src/core/components/Registry.ts
var Registry = class {
	constructor() {
		this.instances = /* @__PURE__ */ new Map();
	}
	/**
	* Registers an new instanceof a given type.
	* If an existing instance of the same type is already registered, it will be
	* overwritten.
	* @param instance - The instance to register.
	* @param type - Type to register the instance as. Will default to
	* `instance.constructor` if not defined.
	*/
	register(instance, type) {
		const registrationType = type ?? instance.constructor;
		if (instance instanceof registrationType) this.instances.set(registrationType, instance);
		else throw new Error(`Instance of type '${instance.constructor.name}' is not an instance of the registration type '${registrationType.name}'.`);
	}
	/**
	* Gets an existing instance of a registered type.
	* @param type - The constructor function of the type to retrieve.
	* @returns The instance of the requested type.
	*/
	get(type) {
		return this.instances.get(type);
	}
	/**
	* Gets an existing instance of a registered type, or creates a new one if it
	* doesn't exist.
	* @param type - The constructor function of the type to retrieve.
	* @param factory - A function that creates a new instance of the type if it
	* doesn't already exist.
	* @returns The instance of the requested type.
	*/
	getOrCreate(type, factory) {
		let instance = this.get(type);
		if (instance === void 0) {
			instance = factory();
			if (!(instance instanceof type)) throw new Error(`Factory for type ${type.name} returned an incompatible instance of type ${instance.constructor.name}.`);
			this.register(instance, type);
		}
		return instance;
	}
	/**
	* Unregisters an instance of a given type.
	* @param type - The type to unregister.
	*/
	unregister(type) {
		this.instances.delete(type);
	}
};
//#endregion
//#region src/core/components/ScriptsManager.ts
let ScriptsManagerEventType = /* @__PURE__ */ function(ScriptsManagerEventType) {
	ScriptsManagerEventType["EXCEPTION"] = "exception";
	return ScriptsManagerEventType;
}({});
const TARGET_DISPATCH = {
	onObjectSelectStart: (script, argument) => script.onObjectSelectStart(argument),
	onObjectSelectEnd: (script, argument) => script.onObjectSelectEnd(argument),
	onObjectLongSelect: (script, argument) => script.onObjectLongSelect(argument),
	onObjectTouchStart: (script, argument) => script.onObjectTouchStart(argument),
	onObjectTouching: (script, argument) => script.onObjectTouching(argument),
	onObjectTouchEnd: (script, argument) => script.onObjectTouchEnd(argument),
	onObjectGrabStart: (script, argument) => script.onObjectGrabStart(argument),
	onObjectGrabbing: (script, argument) => script.onObjectGrabbing(argument),
	onObjectGrabEnd: (script, argument) => script.onObjectGrabEnd(argument),
	onHoverEnter: (script, argument) => script.onHoverEnter(argument),
	onHovering: (script, argument) => script.onHovering(argument),
	onHoverExit: (script, argument) => script.onHoverExit(argument)
};
const TARGETED_HOOKS = Object.freeze(Object.keys(TARGET_DISPATCH));
const GLOBAL_HOOKS = Object.freeze([
	"update",
	"physicsStep",
	"onSelectStart",
	"onSelectEnd",
	"onSelect",
	"onSelecting",
	"onLongSelect",
	"onSqueezeStart",
	"onSqueezeEnd",
	"onSqueeze",
	"onSqueezing",
	"onKeyDown",
	"onKeyUp",
	"onXRSessionStarted",
	"onXRSessionEnded",
	"onSimulatorStarted"
]);
const GLOBAL_HOOK_SET = new Set(GLOBAL_HOOKS);
const INDEXED_HOOKS = Object.freeze([
	...TARGETED_HOOKS,
	...GLOBAL_HOOKS,
	"onObjectManipulate"
]);
const RAY_TARGET_HOOKS = Object.freeze([
	"onObjectSelectStart",
	"onObjectSelectEnd",
	"onObjectLongSelect",
	"onHoverEnter",
	"onHovering",
	"onHoverExit"
]);
const DIRECT_TOUCH_TARGET_HOOKS = Object.freeze([
	"onObjectSelectStart",
	"onObjectSelectEnd",
	"onObjectLongSelect",
	"onObjectTouchStart",
	"onObjectTouching",
	"onObjectTouchEnd",
	"onObjectGrabStart",
	"onObjectGrabbing",
	"onObjectGrabEnd"
]);
const SCRIPT_READY = Promise.resolve();
const NO_SCRIPT_CHANGES = Promise.resolve([]);
var ScriptsManager = class extends THREE.EventDispatcher {
	constructor(initScriptFunction) {
		super();
		this.initScriptFunction = initScriptFunction;
		this.activeScripts = /* @__PURE__ */ new Set();
		this.hookScripts = /* @__PURE__ */ new Map();
		this.orderedGlobalHooks = /* @__PURE__ */ new Map();
		this.dirtyGlobalHooks = /* @__PURE__ */ new Set();
		this.pendingInitializations = /* @__PURE__ */ new Map();
		this.seenScripts = /* @__PURE__ */ new Set();
		this.sceneOrderScripts = [];
		this.offSceneActiveScripts = /* @__PURE__ */ new Set();
		this.interactionCandidates = /* @__PURE__ */ new Set();
		this.failedScripts = /* @__PURE__ */ new Set();
		this.syncPromises = [];
		this.traversalStack = [];
		this.scriptsToStart = [];
		this.ancestorStack = [];
		this.disposed = false;
		this.catchExceptions = true;
		this.isScript = (object) => object.isXRScript === true;
		this.hasTargetHandler = (object, sourceType) => {
			if (!this.isScript(object)) return false;
			const script = object;
			return (sourceType === "direct-touch" ? DIRECT_TOUCH_TARGET_HOOKS : RAY_TARGET_HOOKS).some((hook) => this.hasIndexedHook(script, hook));
		};
		this.hasTargetHook = (object, hook) => this.isScript(object) && this.hasIndexedHook(object, hook);
		this.invokeTarget = (object, hook, argument) => {
			if (!this.isScript(object)) return;
			const script = object;
			if (!this.hasOverriddenHook(script, hook)) return;
			this.callTargeted([script], hook, (target) => TARGET_DISPATCH[hook](target, eventForTarget(argument, target)));
		};
		this.invokeGlobal = (hook, event) => {
			if (hook === "onSelectStart") this.callSelectStart(event);
			else if (hook === "onSelecting") this.callSelecting(event);
			else if (hook === "onSelect") this.callSelect(event);
			else if (hook === "onLongSelect") this.callLongSelect(event);
			else this.callSelectEnd(event);
		};
		this.invokeManipulation = (script, event) => {
			if (!this.hasOverriddenHook(script, "onObjectManipulate")) return;
			this.callTargeted([script], "onObjectManipulate", (target) => target.onObjectManipulate(event));
		};
		this.invokeSemantic = (object, callback) => {
			this.callTargeted([object], "semantic control callback", callback);
		};
		this.callSelecting = (event) => {
			this.callHook("onSelecting", (script) => script.onSelecting(event));
		};
		this.callSqueezing = (controller) => {
			const event = controllerSelectEvent(controller);
			this.callHook("onSqueezing", (script) => script.onSqueezing(event));
		};
		this.update = (time, frame) => {
			this.callHook("update", (script) => script.update(time, frame));
		};
		this.physicsStep = () => {
			this.callHook("physicsStep", (script) => script.physicsStep());
		};
		this.callSelectStart = (event) => {
			this.callHook("onSelectStart", (script) => script.onSelectStart(event));
		};
		this.callSelectEnd = (event) => {
			this.callHook("onSelectEnd", (script) => script.onSelectEnd(event));
		};
		this.callSelect = (event) => {
			this.callHook("onSelect", (script) => script.onSelect(event));
		};
		this.callLongSelect = (event) => {
			this.callHook("onLongSelect", (script) => script.onLongSelect(event));
		};
		this.callSqueezeStart = (raw) => {
			const event = controllerSelectEvent(raw.target);
			this.callHook("onSqueezeStart", (script) => script.onSqueezeStart(event));
		};
		this.callSqueezeEnd = (raw) => {
			const event = controllerSelectEvent(raw.target);
			this.callHook("onSqueezeEnd", (script) => script.onSqueezeEnd(event));
		};
		this.callSqueeze = (raw) => {
			const event = controllerSelectEvent(raw.target);
			this.callHook("onSqueeze", (script) => script.onSqueeze(event));
		};
		this.callKeyDown = (event) => {
			this.callHook("onKeyDown", (script) => script.onKeyDown(event));
		};
		this.callKeyUp = (event) => {
			this.callHook("onKeyUp", (script) => script.onKeyUp(event));
		};
		this.onXRSessionStarted = (session) => {
			this.callHook("onXRSessionStarted", (script) => script.onXRSessionStarted(session));
		};
		this.onXRSessionEnded = () => {
			this.callHook("onXRSessionEnded", (script) => script.onXRSessionEnded());
		};
		this.onSimulatorStarted = () => {
			this.callHook("onSimulatorStarted", (script) => script.onSimulatorStarted());
		};
	}
	/** Objects found during the lifecycle traversal that direct touch can use. */
	get directTouchCandidates() {
		return this.interactionCandidates;
	}
	handleException(error, script, context) {
		console.error(`An error occurred in script ${script.name || script.constructor.name} [${context}]:`, error);
		this.dispatchEvent({
			type: "exception",
			scriptName: script.name || script.constructor.name,
			context,
			error,
			timestamp: performance.now()
		});
	}
	handleScriptError(error, script, context) {
		const normalizedError = error instanceof Error ? error : new Error(String(error));
		if (!this.catchExceptions) throw normalizedError;
		this.handleException(normalizedError, script, context);
	}
	/** Reports an asynchronous subsystem error against its owning Script. */
	reportError(error, script, context) {
		this.handleScriptError(error, script, context);
	}
	/**
	* Calls one targeted hook along a captured Script path. Developer errors use
	* the same exception policy as global Script callbacks.
	*/
	callTargeted(path, context, callback) {
		for (const script of path) try {
			callback(script);
		} catch (error) {
			this.handleScriptError(error, script, context);
		}
	}
	/**
	* Initializes a script and adds it to the set of scripts which will receive
	* callbacks. By default, uninitialized descendant scripts in its subtree are
	* initialized bottom-up first. Concurrent calls share one initialization.
	* @param script - The script to initialize
	* @param options - Optional initialization behavior overrides.
	* @returns A promise which resolves when the script is initialized.
	*/
	initScript(script, options) {
		if (this.disposed) return Promise.reject(/* @__PURE__ */ new Error("ScriptsManager has been disposed."));
		if (this.activeScripts.has(script) || this.failedScripts.has(script)) return SCRIPT_READY;
		if (this.pendingInitializations.has(script)) return this.startScriptInit(script);
		const includeDescendants = options?.includeDescendants ?? true;
		if (includeDescendants && script.children.length > 0) this.initSubtreeDescendants(script);
		const prerequisites = includeDescendants && this.pendingInitializations.size > 0 && script.children.length > 0 ? this.collectPendingDescendantPromises(script) : void 0;
		return this.startScriptInit(script, prerequisites);
	}
	initSubtreeDescendants(root) {
		const stack = [];
		const postOrder = [];
		for (let index = 0; index < root.children.length; index++) stack.push(root.children[index]);
		while (stack.length > 0) {
			const object = stack.pop();
			if (object.userData.xrblocksPrivate === true) continue;
			postOrder.push(object);
			for (let index = 0; index < object.children.length; index++) stack.push(object.children[index]);
		}
		for (let index = postOrder.length - 1; index >= 0; index--) {
			const object = postOrder[index];
			if (!object.isXRScript) continue;
			const descendant = object;
			if (this.activeScripts.has(descendant) || this.failedScripts.has(descendant)) continue;
			const prerequisites = !this.pendingInitializations.has(descendant) && this.pendingInitializations.size > 0 && descendant.children.length > 0 ? this.collectPendingDescendantPromises(descendant) : void 0;
			this.startScriptInit(descendant, prerequisites);
		}
	}
	startScriptInit(script, prerequisites) {
		if (this.disposed) return Promise.reject(/* @__PURE__ */ new Error("ScriptsManager has been disposed."));
		if (this.activeScripts.has(script)) return SCRIPT_READY;
		if (this.failedScripts.has(script)) return SCRIPT_READY;
		const pending = this.pendingInitializations.get(script);
		if (pending) {
			if (pending.connection === "disconnected") pending.connection = "reconnected";
			return pending.promise;
		}
		const entry = {
			script,
			prerequisitesSettled: prerequisites && prerequisites.length > 0 ? Promise.allSettled(prerequisites) : void 0,
			promise: SCRIPT_READY,
			connection: "connected"
		};
		entry.promise = SCRIPT_READY.then(() => this.finishInitialization(entry));
		this.pendingInitializations.set(script, entry);
		return entry.promise;
	}
	async finishInitialization(entry) {
		let failed = false;
		let initializationError;
		try {
			if (entry.prerequisitesSettled) await entry.prerequisitesSettled;
			if (entry.connection === "connected") {
				try {
					await this.initScriptFunction(entry.script);
				} catch (error) {
					failed = true;
					initializationError = error;
					console.error(`An error occurred in script ${entry.script.name || entry.script.constructor.name} [init]:`, error);
					if (entry.connection === "connected") this.failedScripts.add(entry.script);
				}
				if (entry.connection !== "connected") this.disposeScript(entry.script);
				else if (!failed) {
					this.activeScripts.add(entry.script);
					this.failedScripts.delete(entry.script);
					this.indexScript(entry.script);
				}
			}
		} finally {
			if (this.pendingInitializations.get(entry.script) === entry) this.pendingInitializations.delete(entry.script);
		}
		if (entry.connection === "reconnected") {
			const prerequisites = this.pendingInitializations.size > 0 && entry.script.children.length > 0 ? this.collectPendingDescendantPromises(entry.script) : void 0;
			await this.startScriptInit(entry.script, prerequisites);
			return;
		}
		if (initializationError !== void 0) throw initializationError instanceof Error ? initializationError : new Error(String(initializationError));
	}
	/**
	* Uninitializes a script calling dispose and removes it from the set of
	* scripts which will receive callbacks. A pending initialization is disposed
	* after it finishes and is never activated.
	* @param script - The script to uninitialize.
	*/
	uninitScript(script) {
		const pending = this.pendingInitializations.get(script);
		if (pending) {
			pending.connection = "disconnected";
			return;
		}
		if (!this.activeScripts.delete(script)) return;
		this.unindexScript(script);
		this.disposeScript(script);
	}
	/** Disposes every Script generation and prevents further initialization. */
	dispose() {
		if (this.disposalPromise) return this.disposalPromise;
		this.disposed = true;
		for (const pending of this.pendingInitializations.values()) pending.connection = "disconnected";
		const scripts = /* @__PURE__ */ new Set([...this.activeScripts, ...this.failedScripts]);
		const pending = [...this.pendingInitializations.values()].map((entry) => entry.promise);
		this.activeScripts.clear();
		this.failedScripts.clear();
		this.hookScripts.clear();
		this.orderedGlobalHooks.clear();
		this.dirtyGlobalHooks.clear();
		this.seenScripts.clear();
		this.sceneOrderScripts.length = 0;
		this.offSceneActiveScripts.clear();
		this.interactionCandidates.clear();
		this.syncPromises.length = 0;
		this.scriptsToStart.length = 0;
		this.ancestorStack.length = 0;
		this.disposalPromise = Promise.resolve().then(() => this.finishDisposal(scripts, pending));
		return this.disposalPromise;
	}
	async finishDisposal(scripts, pending) {
		let firstError;
		for (const script of scripts) try {
			this.disposeScript(script);
		} catch (error) {
			firstError ??= error;
		}
		const pendingResults = await Promise.allSettled(pending);
		for (const result of pendingResults) if (result.status === "rejected") firstError ??= result.reason;
		this.pendingInitializations.clear();
		if (firstError !== void 0) throw firstError;
	}
	disposeScript(script) {
		let firstError;
		const run = (context, callback) => {
			try {
				callback();
			} catch (error) {
				const normalizedError = error instanceof Error ? error : new Error(String(error));
				if (this.catchExceptions) this.handleException(normalizedError, script, context);
				else firstError ??= normalizedError;
			}
		};
		run("beforeDispose", () => this.beforeDispose?.(script));
		run("dispose", () => script.dispose());
		run("afterDispose", () => this.afterDispose?.(script));
		if (firstError) throw firstError;
	}
	collectPendingDescendantPromises(root) {
		let prerequisites;
		for (const [candidate, pending] of this.pendingInitializations) if (candidate !== root && isDescendantOf$2(candidate, root)) {
			prerequisites ??= [];
			prerequisites.push(pending.promise);
		}
		return prerequisites;
	}
	/**
	* Scans the scene in left-to-right pre-order to collect direct-touch
	* candidates and detect changes in deterministic scene-graph execution order
	* for global hooks. Any newly discovered or disconnected-pending scripts are
	* started in exact left-to-right bottom-up post-order from the collected list
	* without a second scene traversal.
	*/
	scanScene(scene, hadOffSceneScripts) {
		const stack = this.traversalStack;
		const prevOrder = this.sceneOrderScripts;
		const prevLength = prevOrder.length;
		const scriptsToStart = this.scriptsToStart;
		const checkNonScriptSemantic = hasNonScriptSemanticControls();
		let sceneOrderIndex = 0;
		let sceneOrderChanged = hadOffSceneScripts;
		stack.length = 0;
		scriptsToStart.length = 0;
		stack.push(scene);
		while (stack.length > 0) {
			const object = stack.pop();
			if (object.userData.xrblocksPrivate === true) continue;
			const isScript = object.isXRScript === true;
			if (object.xb?.manipulation || (isScript ? isSemanticControl(object) || this.hasTargetHandler(object, "direct-touch") : checkNonScriptSemantic && isSemanticControl(object))) this.interactionCandidates.add(object);
			if (isScript) {
				const script = object;
				this.seenScripts.add(script);
				if (sceneOrderIndex >= prevLength || prevOrder[sceneOrderIndex] !== script) {
					prevOrder[sceneOrderIndex] = script;
					sceneOrderChanged = true;
				}
				sceneOrderIndex++;
				if (!this.activeScripts.has(script) && !this.failedScripts.has(script)) {
					const pending = this.pendingInitializations.get(script);
					if (pending && pending.connection !== "disconnected") this.syncPromises.push(pending.promise);
					else scriptsToStart.push(script);
				}
			}
			const children = object.children;
			for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
		}
		if (sceneOrderIndex !== prevLength) {
			prevOrder.length = sceneOrderIndex;
			sceneOrderChanged = true;
		}
		if (sceneOrderChanged) this.markActiveGlobalHooksDirty();
		if (scriptsToStart.length > 0) this.startPendingScriptsBottomUp();
	}
	startPendingScriptsBottomUp() {
		const scriptsToStart = this.scriptsToStart;
		const ancestorStack = this.ancestorStack;
		ancestorStack.length = 0;
		try {
			for (let index = 0; index < scriptsToStart.length; index++) {
				const script = scriptsToStart[index];
				while (ancestorStack.length > 0 && !isDescendantOf$2(script, ancestorStack[ancestorStack.length - 1])) this.startDiscoveredScript(ancestorStack.pop());
				ancestorStack.push(script);
			}
			while (ancestorStack.length > 0) this.startDiscoveredScript(ancestorStack.pop());
		} finally {
			ancestorStack.length = 0;
			scriptsToStart.length = 0;
		}
	}
	startDiscoveredScript(script) {
		const prerequisites = !this.pendingInitializations.get(script) && this.pendingInitializations.size > 0 && script.children.length > 0 ? this.collectPendingDescendantPromises(script) : void 0;
		this.syncPromises.push(this.startScriptInit(script, prerequisites));
	}
	/**
	* Uninitializes any active, pending, or failed scripts (and drops stale
	* direct-touch candidates) that are no longer connected to `scene` (or were
	* moved under an `xrblocksPrivate` subtree) without traversing the entire
	* scene graph.
	*/
	pruneDisconnectedScripts(scene) {
		if (this.disposed) return;
		for (const script of this.activeScripts) if (!isConnectedToScene(script, scene)) this.uninitScript(script);
		for (const script of this.pendingInitializations.keys()) if (!isConnectedToScene(script, scene)) this.uninitScript(script);
		if (this.failedScripts.size > 0) {
			for (const script of [...this.failedScripts]) if (!isConnectedToScene(script, scene)) {
				this.failedScripts.delete(script);
				this.disposeScript(script);
			}
		}
		for (const candidate of this.interactionCandidates) if (!isConnectedToScene(candidate, scene)) this.interactionCandidates.delete(candidate);
	}
	/**
	* Finds all scripts in the scene and initializes them or uninitializes them.
	* Returns a promise which resolves when all new scripts finish initializing.
	* @param scene - The main scene which is used to find scripts.
	*/
	syncScriptsWithScene(scene) {
		if (this.disposed) return Promise.reject(/* @__PURE__ */ new Error("ScriptsManager has been disposed."));
		this.seenScripts.clear();
		const hadOffSceneScripts = this.offSceneActiveScripts.size > 0;
		this.offSceneActiveScripts.clear();
		this.interactionCandidates.clear();
		this.syncPromises.length = 0;
		this.scanScene(scene, hadOffSceneScripts);
		for (const script of this.activeScripts) if (!this.seenScripts.has(script)) this.uninitScript(script);
		for (const script of this.pendingInitializations.keys()) {
			if (this.seenScripts.has(script)) continue;
			const pending = this.pendingInitializations.get(script);
			if (pending) this.syncPromises.push(pending.promise);
			this.uninitScript(script);
		}
		if (this.failedScripts.size > 0) {
			for (const script of [...this.failedScripts]) if (!this.seenScripts.has(script)) {
				this.failedScripts.delete(script);
				this.disposeScript(script);
			}
		}
		return this.syncPromises.length === 0 ? NO_SCRIPT_CHANGES : Promise.allSettled(this.syncPromises);
	}
	markActiveGlobalHooksDirty() {
		for (const hook of GLOBAL_HOOKS) {
			const scripts = this.hookScripts.get(hook);
			if (scripts && scripts.size > 0) this.dirtyGlobalHooks.add(hook);
		}
	}
	rebuildOrderedGlobalHook(hook, scripts) {
		this.dirtyGlobalHooks.delete(hook);
		const ordered = [];
		for (let index = 0; index < this.sceneOrderScripts.length; index++) {
			const script = this.sceneOrderScripts[index];
			if (scripts.has(script)) ordered.push(script);
		}
		if (this.offSceneActiveScripts.size > 0) {
			for (const script of this.offSceneActiveScripts) if (scripts.has(script)) ordered.push(script);
		}
		this.orderedGlobalHooks.set(hook, ordered);
		return ordered;
	}
	callHook(hook, callback) {
		const scripts = this.hookScripts.get(hook);
		if (!scripts || scripts.size === 0) return;
		if (this.sceneOrderScripts.length === 0) {
			this.callTargeted(scripts, hook, callback);
			return;
		}
		let ordered = this.orderedGlobalHooks.get(hook);
		if (!ordered || this.dirtyGlobalHooks.has(hook)) ordered = this.rebuildOrderedGlobalHook(hook, scripts);
		for (let index = 0; index < ordered.length; index++) {
			const script = ordered[index];
			if (!scripts.has(script)) continue;
			try {
				callback(script);
			} catch (error) {
				this.handleScriptError(error, script, hook);
			}
		}
	}
	hasOverriddenHook(script, hook) {
		return !isDefaultScriptMethod(Reflect.get(script, hook));
	}
	hasIndexedHook(script, hook) {
		return this.hookScripts.get(hook)?.has(script) ?? false;
	}
	getHookSet(hook) {
		let scripts = this.hookScripts.get(hook);
		if (!scripts) {
			scripts = /* @__PURE__ */ new Set();
			this.hookScripts.set(hook, scripts);
		}
		return scripts;
	}
	indexScript(script) {
		for (const hook of INDEXED_HOOKS) if (this.hasOverriddenHook(script, hook)) {
			this.getHookSet(hook).add(script);
			if (GLOBAL_HOOK_SET.has(hook)) this.dirtyGlobalHooks.add(hook);
		}
		if (this.seenScripts.has(script)) {
			if (this.hasTargetHandler(script, "direct-touch")) this.interactionCandidates.add(script);
		} else this.offSceneActiveScripts.add(script);
	}
	unindexScript(script) {
		for (const [hook, scripts] of this.hookScripts) if (scripts.delete(script) && GLOBAL_HOOK_SET.has(hook)) this.dirtyGlobalHooks.add(hook);
		if (!script.xb?.manipulation && !isSemanticControl(script)) this.interactionCandidates.delete(script);
		this.offSceneActiveScripts.delete(script);
	}
};
function isConnectedToScene(object, scene) {
	let current = object;
	while (current) {
		if (current.userData.xrblocksPrivate === true) return false;
		if (current === scene) return true;
		current = current.parent;
	}
	return false;
}
function isDescendantOf$2(object, ancestor) {
	if (object.userData.xrblocksPrivate === true) return false;
	let current = object.parent;
	while (current) {
		if (current.userData.xrblocksPrivate === true) return false;
		if (current === ancestor) return true;
		current = current.parent;
	}
	return false;
}
function controllerSelectEvent(controller) {
	return {
		source: getInteractionSource(controller, controller.inputSource?.hand ? "hand-ray" : controller.userData.isMouse ? "mouse" : "controller-ray"),
		stopPropagation() {},
		stopGlobalPropagation() {}
	};
}
function eventForTarget(argument, currentTarget) {
	if (!argument || typeof argument !== "object") return argument;
	if (Reflect.get(argument, "currentTarget") === currentTarget) return argument;
	const event = Object.create(Object.getPrototypeOf(argument));
	Object.defineProperties(event, Object.getOwnPropertyDescriptors(argument));
	Object.defineProperty(event, "currentTarget", {
		enumerable: true,
		configurable: true,
		value: currentTarget
	});
	return event;
}
//#endregion
//#region src/core/components/WaitFrame.ts
var WaitFrame = class {
	constructor() {
		this.callbacks = [];
	}
	/**
	* Executes all registered callbacks and clears the list.
	*/
	onFrame() {
		this.callbacks.forEach((callback) => {
			try {
				callback();
			} catch (e) {
				console.error(e);
			}
		});
		this.callbacks.length = 0;
	}
	/**
	* Wait for the next frame.
	*/
	async waitFrame() {
		return new Promise((resolve) => {
			this.callbacks.push(resolve);
		});
	}
};
//#endregion
//#region src/core/components/WebXRSessionManager.ts
let WebXRSessionEventType = /* @__PURE__ */ function(WebXRSessionEventType) {
	WebXRSessionEventType["UNSUPPORTED"] = "unsupported";
	WebXRSessionEventType["READY"] = "ready";
	WebXRSessionEventType["BEFORE_SESSION_START"] = "beforesessionstart";
	WebXRSessionEventType["SESSION_START"] = "sessionstart";
	WebXRSessionEventType["SESSION_END"] = "sessionend";
	WebXRSessionEventType["SESSION_ERROR"] = "sessionerror";
	return WebXRSessionEventType;
}({});
/**
* Manages the WebXR session lifecycle by extending THREE.EventDispatcher
* to broadcast its state to any listener.
*/
var WebXRSessionManager = class extends THREE.EventDispatcher {
	constructor(renderer, sessionInit, mode, fallbackToVR = true) {
		super();
		this.renderer = renderer;
		this.sessionInit = sessionInit;
		this.mode = mode;
		this.fallbackToVR = fallbackToVR;
		this.waitingForXRSession = false;
		this.disposed = false;
		this.onSessionStartedInternal = async (session) => {
			if (this.disposed) {
				await session.end();
				return;
			}
			session.addEventListener("end", this.onSessionEndedInternal);
			try {
				this.dispatchEvent({
					type: "beforesessionstart",
					session
				});
				if (this.disposed) {
					session.removeEventListener("end", this.onSessionEndedInternal);
					await session.end();
					return;
				}
				await this.renderer.xr.setSession(session);
			} catch (error) {
				const sessionWithFeatures = session;
				if (isWebGPUBackendActive(this.renderer) && !sessionWithFeatures.enabledFeatures?.includes("webgpu")) console.error("WebXR session did not grant the \"webgpu\" feature even though XRGPUBinding was present. In Chrome on Android XR, enable both chrome://flags/#webxr-webgpu-binding and chrome://flags/#webxr-projection-layers, or launch with ?forceWebGL=true to use the WebGL2 fallback.");
				session.removeEventListener("end", this.onSessionEndedInternal);
				try {
					await session.end();
				} catch (cleanupError) {
					throw new AggregateError([error, cleanupError], "XR renderer setup failed and the session could not be closed.");
				}
				throw error;
			}
			if (this.disposed) {
				session.removeEventListener("end", this.onSessionEndedInternal);
				await session.end();
				return;
			}
			this.currentSession = session;
			this.dispatchEvent({
				type: "sessionstart",
				session
			});
		};
		this.onSessionEndedInternal = () => {
			this.currentSession?.removeEventListener("end", this.onSessionEndedInternal);
			this.currentSession = void 0;
			if (!this.disposed) this.dispatchEvent({ type: "sessionend" });
		};
	}
	/**
	* Checks for WebXR support and availability of the requested session mode.
	* This should be called to initialize the manager and trigger the first
	* events.
	*/
	async initialize() {
		if (!("xr" in navigator)) {
			console.warn("WebXR not supported");
			this.xrModeSupported = false;
			this.dispatchEvent({ type: "unsupported" });
			return;
		}
		let modeSupported = false;
		try {
			modeSupported = await navigator.xr.isSessionSupported(this.mode) || false;
			if (!modeSupported && this.canFallBackToVR()) {
				modeSupported = await navigator.xr.isSessionSupported("immersive-vr") || false;
				if (modeSupported) {
					console.info("immersive-ar not supported; falling back to immersive-vr");
					this.mode = "immersive-vr";
				}
			}
		} catch (e) {
			if (this.disposed) return;
			console.error("Error getting isSessionSupported", e);
			this.xrModeSupported = false;
			this.dispatchEvent({ type: "unsupported" });
			return;
		}
		if (this.disposed) return;
		if (modeSupported) {
			this.xrModeSupported = true;
			this.sessionOptions = {
				...this.sessionInit,
				optionalFeatures: this.sessionInit.optionalFeatures || []
			};
			this.dispatchEvent({
				type: "ready",
				sessionOptions: this.sessionOptions
			});
			if (navigator.xr.offerSession !== void 0) navigator.xr.offerSession(this.mode, this.sessionOptions).then(this.onSessionStartedInternal).catch((err) => {
				console.warn(err);
			});
		} else {
			console.log(`${this.mode} not supported`);
			this.xrModeSupported = false;
			this.dispatchEvent({ type: "unsupported" });
		}
	}
	/**
	* Whether an unsupported immersive-ar request can use immersive-vr instead.
	* A VR session may not grant camera access or depth sensing, so apps that
	* require either keep the unsupported path.
	*/
	canFallBackToVR() {
		const required = this.sessionInit.requiredFeatures ?? [];
		return this.fallbackToVR && this.mode === "immersive-ar" && !required.includes("camera-access") && !required.includes("depth-sensing");
	}
	/**
	* Requests and initializes a WebXR session.
	*/
	startSession() {
		if (this.disposed) throw new Error("WebXRSessionManager has been disposed");
		else if (this.xrModeSupported === void 0) throw new Error("Initialize not yet complete");
		else if (!this.xrModeSupported) throw new Error("WebXR not supported");
		else if (this.currentSession) throw new Error("Session already started");
		else if (this.waitingForXRSession) throw new Error("Waiting for session to start");
		this.waitingForXRSession = true;
		navigator.xr.requestSession(this.mode, this.sessionOptions).then(this.onSessionStartedInternal).finally(() => {
			this.waitingForXRSession = false;
		}).catch((err) => {
			console.error("Error requesting session", err, "mode:", this.mode, "sesionOptions:", this.sessionOptions);
			if (!this.disposed) this.dispatchEvent({
				type: "sessionerror",
				error: err
			});
		});
	}
	/**
	* Ends the WebXR session.
	*/
	async endSession() {
		const session = this.currentSession;
		if (!session) throw new Error("No session to end");
		try {
			await session.end();
		} finally {
			session.removeEventListener("end", this.onSessionEndedInternal);
			if (this.currentSession === session) this.currentSession = void 0;
		}
	}
	/**
	* Returns whether XR is supported. Will be undefined until initialize is
	* complete.
	*/
	isXRSupported() {
		return this.xrModeSupported;
	}
	getSessionOptions() {
		return this.sessionOptions;
	}
	dispose() {
		if (this.disposalPromise) return this.disposalPromise;
		this.disposed = true;
		this.disposalPromise = this.currentSession ? this.endSession() : Promise.resolve();
		return this.disposalPromise;
	}
};
//#endregion
//#region src/core/components/XRButton.ts
const XRBUTTON_WRAPPER_ID = "XRButtonWrapper";
const XRBUTTON_CLASS = "XRButton";
var XRButton = class {
	constructor(sessionManager, permissionsManager, appTitle = "", appDescription = "", startText = "ENTER XR", endText = "END XR", invalidText = "XR NOT SUPPORTED", startSimulatorText = "START SIMULATOR", showEnterSimulatorButton = false, startSimulator = () => {}, permissions = {
		geolocation: false,
		camera: false,
		microphone: false
	}) {
		this.sessionManager = sessionManager;
		this.permissionsManager = permissionsManager;
		this.appTitle = appTitle;
		this.appDescription = appDescription;
		this.startText = startText;
		this.endText = endText;
		this.invalidText = invalidText;
		this.startSimulatorText = startSimulatorText;
		this.startSimulator = startSimulator;
		this.permissions = permissions;
		this.domElement = document.createElement("div");
		this.simulatorButtonElement = document.createElement("button");
		this.xrButtonElement = document.createElement("button");
		this.errorElement = document.createElement("p");
		this.disposed = false;
		this.startingSimulator = false;
		this.onUnsupported = () => this.showXRNotSupported();
		this.onReady = () => this.onSessionReady();
		this.onSessionStart = () => this.onSessionStarted();
		this.onSessionEnd = () => this.onSessionEnded();
		this.onSessionError = (event) => this.showError(event.error);
		this.domElement.id = XRBUTTON_WRAPPER_ID;
		this.createXRAppTitle();
		this.createXRAppDescription();
		this.createXRButtonElement();
		if (showEnterSimulatorButton) this.createSimulatorButton();
		this.createErrorElement();
		this.sessionManager.addEventListener("unsupported", this.onUnsupported);
		this.sessionManager.addEventListener("ready", this.onReady);
		this.sessionManager.addEventListener("sessionstart", this.onSessionStart);
		this.sessionManager.addEventListener("sessionend", this.onSessionEnd);
		this.sessionManager.addEventListener("sessionerror", this.onSessionError);
	}
	createErrorElement() {
		this.errorElement.className = "XRButtonError";
		this.errorElement.setAttribute("role", "alert");
		this.errorElement.style.maxWidth = "min(90vw, 40rem)";
		this.errorElement.hidden = true;
		this.domElement.appendChild(this.errorElement);
	}
	showError(error, mode = "XR") {
		if (this.disposed) return;
		const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
		this.errorElement.textContent = `${mode} could not start. ${detail}`;
		this.errorElement.hidden = false;
		if (mode === "Simulator") return;
		this.xrButtonElement.textContent = this.sessionManager.currentSession ? this.endText : this.startText;
		this.xrButtonElement.disabled = this.startingSimulator;
		this.simulatorButtonElement.disabled = this.startingSimulator || !!this.sessionManager.currentSession;
	}
	createSimulatorButton() {
		this.simulatorButtonElement.classList.add(XRBUTTON_CLASS);
		this.simulatorButtonElement.innerText = this.startSimulatorText;
		this.simulatorButtonElement.onclick = async () => {
			if (this.disposed || this.simulatorButtonElement.disabled) return;
			this.setSimulatorStarting(true);
			this.errorElement.textContent = "";
			this.errorElement.hidden = true;
			try {
				await this.startSimulator();
				if (!this.disposed) this.domElement.remove();
			} catch (error) {
				if (this.disposed) return;
				this.setSimulatorStarting(false);
				this.showError(error, "Simulator");
			}
		};
		this.domElement.appendChild(this.simulatorButtonElement);
	}
	createXRAppTitle() {
		if (!this.appTitle) return;
		const appTitle = document.createElement("h1");
		appTitle.textContent = this.appTitle;
		this.domElement.appendChild(appTitle);
	}
	createXRAppDescription() {
		if (!this.appDescription) return;
		const appDescription = document.createElement("h4");
		appDescription.textContent = this.appDescription;
		this.domElement.appendChild(appDescription);
	}
	createXRButtonElement() {
		this.xrButtonElement.classList.add(XRBUTTON_CLASS);
		this.xrButtonElement.disabled = true;
		this.xrButtonElement.textContent = "...";
		this.domElement.appendChild(this.xrButtonElement);
	}
	onSessionReady() {
		this.errorElement.textContent = "";
		this.errorElement.hidden = true;
		const button = this.xrButtonElement;
		button.style.display = "";
		button.innerHTML = this.startText;
		button.disabled = this.startingSimulator;
		this.simulatorButtonElement.disabled = this.startingSimulator;
		const allowsVideoFallback = this.sessionManager.getSessionOptions()?.optionalFeatures?.includes("camera-access");
		button.onclick = () => {
			if (this.disposed || button.disabled) return;
			this.errorElement.textContent = "";
			this.errorElement.hidden = true;
			button.textContent = "ENTERING XR...";
			button.disabled = true;
			this.simulatorButtonElement.disabled = true;
			this.permissionsManager.checkAndRequestPermissions(this.permissions, { allowVideoFallback: allowsVideoFallback }).then((result) => {
				if (this.disposed) return;
				if (result.granted) this.sessionManager.startSession();
				else this.showError(new Error(result.error || "Browser permission was not granted."));
			}).catch((error) => this.showError(error));
		};
	}
	showXRNotSupported() {
		this.xrButtonElement.textContent = this.invalidText;
		this.xrButtonElement.disabled = true;
	}
	async onSessionStarted() {
		this.errorElement.textContent = "";
		this.errorElement.hidden = true;
		this.xrButtonElement.innerHTML = this.endText;
		this.xrButtonElement.disabled = this.startingSimulator;
		this.simulatorButtonElement.disabled = true;
		this.xrButtonElement.onclick = () => {
			this.sessionManager.endSession();
		};
	}
	onSessionEnded() {
		this.onSessionReady();
	}
	setSimulatorStarting(starting) {
		if (this.disposed) return;
		this.startingSimulator = starting;
		this.simulatorButtonElement.disabled = starting || !!this.sessionManager.currentSession;
		this.xrButtonElement.disabled = starting || this.sessionManager.isXRSupported() !== true;
	}
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.sessionManager.removeEventListener("unsupported", this.onUnsupported);
		this.sessionManager.removeEventListener("ready", this.onReady);
		this.sessionManager.removeEventListener("sessionstart", this.onSessionStart);
		this.sessionManager.removeEventListener("sessionend", this.onSessionEnd);
		this.sessionManager.removeEventListener("sessionerror", this.onSessionError);
		this.simulatorButtonElement.onclick = null;
		this.xrButtonElement.onclick = null;
		this.domElement.remove();
	}
};
//#endregion
//#region src/core/components/XREffects.ts
var XRPass = class extends Pass {
	render(_renderer, _writeBuffer, _readBuffer, _deltaTime, _maskActive, _viewId = 0) {}
};
/**
* XREffects manages the XR rendering pipeline.
* Use core.effects
* It handles multiple passes and render targets for applying effects to XR
* scenes.
*/
var XREffects = class {
	constructor(renderer, scene, timer) {
		this.renderer = renderer;
		this.scene = scene;
		this.timer = timer;
		this.passes = [];
		this.renderTargets = [];
		this.dimensions = new THREE.Vector2();
	}
	setRenderTarget(target) {
		this.renderer.setRenderTarget(target);
	}
	/**
	* Adds a pass to the effect pipeline.
	*/
	addPass(pass) {
		pass.renderToScreen = false;
		this.passes.push(pass);
	}
	/**
	* Sets up render targets for the effect pipeline.
	*/
	setupRenderTargets(dimensions) {
		const defaultTarget = this.renderer.getRenderTarget();
		if (defaultTarget == null) return;
		const neededRenderTargets = this.renderer.xr.isPresenting ? 4 : 2;
		for (let i = 0; i < neededRenderTargets; i++) if (i >= this.renderTargets.length || this.renderTargets[i].width != dimensions.x || this.renderTargets[i].height != dimensions.y) {
			this.renderTargets[i]?.depthTexture?.dispose();
			this.renderTargets[i]?.dispose();
			this.renderTargets[i] = defaultTarget.clone();
			const hasStencil = this.renderTargets[i].stencilBuffer;
			this.renderTargets[i].depthTexture = new THREE.DepthTexture(dimensions.x, dimensions.y, hasStencil ? THREE.UnsignedInt248Type : THREE.UnsignedIntType, void 0, void 0, void 0, void 0, void 0, void 0, hasStencil ? THREE.DepthStencilFormat : THREE.DepthFormat);
		}
		for (let i = neededRenderTargets; i < this.renderTargets.length; i++) {
			this.renderTargets[i].depthTexture?.dispose();
			this.renderTargets[i].dispose();
		}
	}
	/**
	* Renders the XR effects.
	*/
	render(camera) {
		this.renderer.getDrawingBufferSize(this.dimensions);
		this.setupRenderTargets(this.dimensions);
		this.renderer.xr.cameraAutoUpdate = false;
		if (!this.renderer.getRenderTarget()) return;
		if (this.renderer.xr.isPresenting) this.renderXr();
		else this.renderSimulator(camera);
	}
	renderXr() {
		assertWebGLRenderer(this.renderer, "XREffects.renderXr");
		const defaultTarget = this.renderer.getRenderTarget();
		const renderer = this.renderer;
		const xrEnabled = renderer.xr.enabled;
		const xrIsPresenting = renderer.xr.isPresenting;
		const prevAutoClearColor = renderer.autoClearColor;
		const renderTargets = this.renderTargets;
		renderer.xr.cameraAutoUpdate = false;
		renderer.xr.enabled = false;
		const deltaTime = this.timer.getDelta();
		const numCameras = renderer.xr.getCamera().cameras.length;
		if (numCameras > 0) {
			const prevMatrixWorldAutoUpdate = this.scene.matrixWorldAutoUpdate;
			if (prevMatrixWorldAutoUpdate) this.scene.updateMatrixWorld();
			this.scene.matrixWorldAutoUpdate = false;
			try {
				for (let camIndex = 0; camIndex < numCameras; ++camIndex) {
					const cam = renderer.xr.getCamera().cameras[camIndex];
					renderer.setViewport(cam.viewport);
					this.setRenderTarget(renderTargets[camIndex]);
					renderer.clear();
					renderer.xr.isPresenting = true;
					renderer.render(this.scene, cam);
				}
			} finally {
				this.scene.matrixWorldAutoUpdate = prevMatrixWorldAutoUpdate;
			}
			this.setRenderTarget(defaultTarget);
			renderer.clear();
			renderer.xr.isPresenting = false;
			renderer.autoClearColor = false;
			for (let eye = 0; eye < numCameras; eye++) {
				for (let i = 0; i < this.passes.length - 1; ++i) {
					const lastRenderTargetIndex = i % 2;
					const nextRenderTargetIndex = (i + 1) % 2;
					defaultTarget.viewport.set(eye * this.dimensions.x / numCameras, 0, this.dimensions.x / numCameras, this.dimensions.y);
					this.passes[i].render(renderer, this.renderTargets[2 * nextRenderTargetIndex + eye], this.renderTargets[2 * lastRenderTargetIndex + eye], deltaTime, false, eye);
				}
				if (this.passes.length > 0) {
					const lastRenderTargetIndex = (this.passes.length - 1) % 2;
					defaultTarget.viewport.set(eye * this.dimensions.x / numCameras, 0, this.dimensions.x / numCameras, this.dimensions.y);
					this.passes[this.passes.length - 1].render(renderer, defaultTarget, this.renderTargets[2 * lastRenderTargetIndex + eye], deltaTime, false, eye);
				}
			}
			renderer.autoClearColor = prevAutoClearColor;
			renderer.xr.enabled = xrEnabled;
			renderer.xr.isPresenting = xrIsPresenting;
		}
	}
	renderSimulator(camera) {
		const defaultTarget = this.renderer.getRenderTarget();
		const renderer = this.renderer;
		const xrEnabled = renderer.xr.enabled;
		const prevAutoClearColor = renderer.autoClearColor;
		renderer.xr.cameraAutoUpdate = false;
		renderer.xr.enabled = false;
		const deltaTime = this.timer.getDelta();
		if (this.passes.length === 0) {
			this.setRenderTarget(defaultTarget);
			renderer.render(this.scene, camera);
			renderer.xr.enabled = xrEnabled;
			return;
		}
		this.setRenderTarget(this.renderTargets[0]);
		renderer.clear();
		renderer.render(this.scene, camera);
		this.setRenderTarget(defaultTarget);
		renderer.clear();
		renderer.autoClearColor = false;
		for (let i = 0; i < this.passes.length - 1; ++i) {
			const lastRenderTargetIndex = i % 2;
			const nextRenderTargetIndex = (i + 1) % 2;
			this.passes[i].render(renderer, this.renderTargets[nextRenderTargetIndex], this.renderTargets[lastRenderTargetIndex], deltaTime, false, 0);
		}
		if (this.passes.length > 0) {
			const lastRenderTargetIndex = (this.passes.length - 1) % 2;
			this.passes[this.passes.length - 1].render(renderer, defaultTarget, this.renderTargets[lastRenderTargetIndex], deltaTime, false, 0);
		}
		renderer.autoClearColor = prevAutoClearColor;
		renderer.xr.enabled = xrEnabled;
	}
	dispose() {
		let firstError;
		for (const target of this.renderTargets) for (const dispose of [() => target.depthTexture?.dispose(), () => target.dispose()]) try {
			dispose();
		} catch (error) {
			firstError ??= error;
		}
		this.renderTargets.length = 0;
		for (const pass of this.passes) try {
			pass.dispose();
		} catch (error) {
			firstError ??= error;
		}
		this.passes.length = 0;
		if (firstError !== void 0) throw firstError;
	}
};
//#endregion
//#region src/core/components/XRReferenceSpaceCache.ts
const REFERENCE_SPACE_TYPES = [
	"viewer",
	"local",
	"local-floor",
	"bounded-floor",
	"unbounded"
];
const tempMatRel = new THREE.Matrix4();
const tempMatPose = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempOrientation = new THREE.Quaternion();
const tempScale = new THREE.Vector3(1, 1, 1);
/**
* Manages and caches WebXR reference spaces for the active XR session.
*/
var XRReferenceSpaceCache = class {
	constructor() {
		this.spaces = /* @__PURE__ */ new Map();
		this.session = null;
	}
	/**
	* Called when an XR session starts to reset the cache and request all reference spaces.
	* @param session - The newly started WebXR session.
	*/
	onXRSessionStart(session) {
		this.spaces.clear();
		this.session = session;
		session.addEventListener("end", () => {
			if (this.session === session) this.session = null;
			this.spaces.clear();
		}, { once: true });
		for (const type of REFERENCE_SPACE_TYPES) session.requestReferenceSpace(type).then((space) => {
			if (this.session !== session) return;
			this.spaces.set(type, space);
			console.debug(`[XRReferenceSpaceCache] Cached reference space "${type}"`);
		}).catch((error) => {
			console.debug(`[XRReferenceSpaceCache] Reference space "${type}" not available`, error);
		});
	}
	/**
	* Synchronously returns a reference space if it has already been cached.
	* @param type - The reference space type to check.
	*/
	getCached(type) {
		return this.spaces.get(type);
	}
	/**
	* Converts a pose from a source reference space to a target reference space using the active XRFrame.
	* @param pose - The pose in the source reference space.
	* @param from - The source reference space type or XRSpace instance.
	* @param to - The target reference space type or XRSpace instance.
	* @param frame - The active XR frame.
	* @returns The converted pose in the target reference space, or null if reference spaces or relative pose cannot be resolved.
	*/
	convertPose(pose, from, to, frame) {
		const fromSpace = typeof from === "string" ? this.getCached(from) : from;
		const toSpace = typeof to === "string" ? this.getCached(to) : to;
		if (!fromSpace || !toSpace || !frame) return null;
		const relativePose = frame.getPose(fromSpace, toSpace);
		if (!relativePose) return null;
		tempMatRel.fromArray(relativePose.transform.matrix);
		tempMatPose.fromArray(pose.matrix);
		tempMatRel.multiply(tempMatPose);
		tempMatRel.decompose(tempPosition, tempOrientation, tempScale);
		return new XRRigidTransform(tempPosition, tempOrientation);
	}
};
//#endregion
//#region src/debug/DebugGlobals.ts
let lifecycle;
function registerDebugGlobals(sdk) {
	if (!debugRequestedByUrl() || typeof window === "undefined") return;
	const debugWindow = window;
	if ("xb" in debugWindow || "xbReady" in debugWindow) {
		console.warn("XR Blocks debug globals were not installed because window.xb or window.xbReady is already defined.");
		return;
	}
	let resolveReady;
	let rejectReady;
	const ready = new Promise((resolve, reject) => {
		resolveReady = resolve;
		rejectReady = reject;
	});
	ready.catch(() => void 0);
	debugWindow.xb = sdk;
	debugWindow.xbReady = ready;
	lifecycle = {
		core: sdk.core,
		resolve: resolveReady,
		reject: rejectReady
	};
}
function markDebugReady(core) {
	if (lifecycle?.core === core) lifecycle.resolve();
}
function markDebugFailed(core, error) {
	if (lifecycle?.core === core) lifecycle.reject(error);
}
function debugRequestedByUrl() {
	if (typeof window === "undefined") return false;
	const value = new URLSearchParams(window.location.search).get("debug")?.toLowerCase();
	return value === "1" || value === "true";
}
//#endregion
//#region src/depth/DepthTextures.ts
var DepthTextures = class {
	constructor(options) {
		this.options = options;
		this.float32Arrays = [];
		this.uint8Arrays = [];
		this.dataTextures = [];
		this.nativeTextures = [];
		this.depthData = [];
	}
	createDataDepthTextures(depthData, viewId, depthDataFormat) {
		if (this.dataTextures[viewId]) this.dataTextures[viewId].dispose();
		if (depthDataFormat === "float32") {
			const typedArray = new Float32Array(depthData.data);
			const format = THREE.RedFormat;
			const type = THREE.FloatType;
			this.float32Arrays[viewId] = typedArray;
			this.dataTextures[viewId] = new THREE.DataTexture(typedArray, depthData.width, depthData.height, format, type);
		} else {
			const typedArray = new Uint8Array(depthData.data);
			const format = THREE.RGFormat;
			const type = THREE.UnsignedByteType;
			this.uint8Arrays[viewId] = typedArray;
			this.dataTextures[viewId] = new THREE.DataTexture(typedArray, depthData.width, depthData.height, format, type);
		}
	}
	updateData(depthData, viewId, depthDataFormat) {
		if (this.dataTextures.length < viewId + 1 || this.dataTextures[viewId].image.width !== depthData.width || this.dataTextures[viewId].image.height !== depthData.height) this.createDataDepthTextures(depthData, viewId, depthDataFormat);
		else if (depthDataFormat === "float32") {
			const view = new Float32Array(depthData.data);
			this.float32Arrays[viewId] = view;
			this.dataTextures[viewId].image.data = view;
		} else {
			const view = new Uint8Array(depthData.data);
			this.uint8Arrays[viewId] = view;
			this.dataTextures[viewId].image.data = view;
		}
		this.dataTextures[viewId].needsUpdate = true;
		this.depthData[viewId] = depthData;
	}
	updateNativeTexture(depthData, renderer, viewId) {
		assertWebGLRenderer(renderer, "DepthTextures.updateNativeTexture");
		this.renderer = renderer;
		if (this.nativeTextures.length < viewId + 1) this.nativeTextures[viewId] = new THREE.ExternalTexture(depthData.texture);
		else this.nativeTextures[viewId].sourceTexture = depthData.texture;
		const textureProperties = renderer.properties.get(this.nativeTextures[viewId]);
		textureProperties.__webglTexture = depthData.texture;
		textureProperties.__version = 1;
	}
	get(viewId) {
		if (this.dataTextures.length > 0) return this.dataTextures[viewId];
		return this.nativeTextures[viewId];
	}
	dispose() {
		let firstError;
		for (const texture of this.dataTextures.splice(0)) try {
			texture.dispose();
		} catch (error) {
			firstError ??= error;
		}
		for (const texture of this.nativeTextures.splice(0)) {
			texture.sourceTexture = null;
			this.renderer?.properties.remove(texture);
		}
		this.renderer = void 0;
		this.float32Arrays.length = 0;
		this.uint8Arrays.length = 0;
		this.depthData.length = 0;
		if (firstError !== void 0) throw firstError;
	}
};
//#endregion
//#region src/depth/GPUDepthConverter.ts
var GPUDepthConverter = class {
	constructor(renderer) {
		this.renderer = renderer;
		this.savedViewport = new THREE.Vector4();
		this.savedScissor = new THREE.Vector4();
		this.logicalViewport = new THREE.Vector4();
		this.restoredViewport = new THREE.Vector4();
	}
	/**
	* Converts unsigned short GPU depth from Quest 3 to float32 CPU depth.
	* Restores renderer-managed target and raster state, not arbitrary raw-GL
	* bindings. An independently overridden canvas viewport is restored in GL,
	* but its renderer cache cannot be restored without changing logical defaults.
	*/
	convertGPUToCPU(depthData) {
		if (!this.depthTarget) {
			this.depthTarget = new THREE.WebGLRenderTarget(depthData.width, depthData.height, {
				format: THREE.RedFormat,
				type: THREE.FloatType,
				internalFormat: "R32F",
				minFilter: THREE.NearestFilter,
				magFilter: THREE.NearestFilter,
				depthBuffer: false
			});
			this.depthTexture = new THREE.ExternalTexture(depthData.texture);
			this.gpuPixels = new Float32Array(depthData.width * depthData.height);
			const depthShader = new THREE.ShaderMaterial({
				vertexShader: `
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    vUv.y = 1.0-vUv.y;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
            `,
				fragmentShader: `
                precision highp float;
                precision highp sampler2DArray;

                uniform sampler2DArray uTexture;
                uniform float uCameraNear;
                uniform int uImageIndex;
                varying vec2 vUv;

                void main() {
                  float z = texture(uTexture, vec3(vUv, float(uImageIndex))).r;
                  z = uCameraNear / (1.0 - z);
                  z = clamp(z, 0.0, 20.0);
                  gl_FragColor = vec4(z, 0, 0, 1.0);
                }
            `,
				uniforms: {
					uTexture: { value: this.depthTexture },
					uCameraNear: { value: depthData.depthNear },
					uImageIndex: { value: depthData.imageIndex ?? 0 }
				},
				blending: THREE.NoBlending,
				depthTest: false,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			this.depthMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), depthShader);
			this.depthScene = new THREE.Scene();
			this.depthScene.add(this.depthMesh);
			this.depthCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		} else if (this.depthTarget.width !== depthData.width || this.depthTarget.height !== depthData.height) {
			this.depthTarget.setSize(depthData.width, depthData.height);
			this.gpuPixels = new Float32Array(depthData.width * depthData.height);
		}
		this.depthTexture.sourceTexture = depthData.texture;
		this.depthMesh.material.uniforms.uCameraNear.value = depthData.depthNear;
		this.depthMesh.material.uniforms.uImageIndex.value = depthData.imageIndex ?? 0;
		const originalRenderTarget = this.renderer.getRenderTarget();
		const activeCubeFace = this.renderer.getActiveCubeFace();
		const activeMipmapLevel = this.renderer.getActiveMipmapLevel();
		this.renderer.getCurrentViewport(this.savedViewport);
		this.renderer.getViewport(this.logicalViewport);
		const gl = this.renderer.getContext();
		this.savedScissor.fromArray(gl.getParameter(gl.SCISSOR_BOX));
		const scissorTest = gl.isEnabled(gl.SCISSOR_TEST);
		const xrEnabled = this.renderer.xr.enabled;
		try {
			this.renderer.xr.enabled = false;
			this.renderer.setRenderTarget(this.depthTarget);
			this.renderer.render(this.depthScene, this.depthCamera);
			this.renderer.readRenderTargetPixels(this.depthTarget, 0, 0, depthData.width, depthData.height, this.gpuPixels, 0);
		} finally {
			this.renderer.xr.enabled = xrEnabled;
			if (originalRenderTarget) {
				const { viewport, scissor, scissorTest: targetScissorTest } = originalRenderTarget;
				originalRenderTarget.viewport = this.savedViewport;
				originalRenderTarget.scissor = this.savedScissor;
				originalRenderTarget.scissorTest = scissorTest;
				try {
					this.renderer.setRenderTarget(originalRenderTarget, activeCubeFace, activeMipmapLevel);
				} finally {
					originalRenderTarget.viewport = viewport;
					originalRenderTarget.scissor = scissor;
					originalRenderTarget.scissorTest = targetScissorTest;
				}
			} else {
				this.renderer.setRenderTarget(null, activeCubeFace, activeMipmapLevel);
				this.renderer.getCurrentViewport(this.restoredViewport);
				if (!this.restoredViewport.equals(this.savedViewport)) this.renderer.setViewport(this.logicalViewport);
				this.renderer.state.viewport(this.savedViewport);
				this.renderer.state.scissor(this.savedScissor);
				this.renderer.state.setScissorTest(scissorTest);
			}
		}
		return {
			width: depthData.width,
			height: depthData.height,
			data: this.gpuPixels.slice().buffer,
			rawValueToMeters: depthData.rawValueToMeters
		};
	}
	/**
	* Releases conversion resources without deleting the UA-owned depth texture.
	* The first cleanup error is rethrown after all releases are attempted.
	* A later conversion lazily recreates the resources.
	*/
	dispose() {
		const { depthTarget, depthMesh, depthTexture, depthScene } = this;
		if (!depthTarget) return;
		this.depthTarget = void 0;
		this.gpuPixels = /* @__PURE__ */ new Float32Array(0);
		depthTexture.sourceTexture = null;
		let firstError;
		const cleanups = [
			() => depthTarget.dispose(),
			() => depthMesh.geometry.dispose(),
			() => depthMesh.material.dispose(),
			() => this.renderer.properties.remove(depthTexture),
			() => depthTexture.dispose(),
			() => depthScene.clear()
		];
		for (const cleanup of cleanups) try {
			cleanup();
		} catch (error) {
			firstError ??= error;
		}
		if (firstError !== void 0) throw firstError;
	}
};
//#endregion
//#region src/depth/occlusion/kawaseblur.glsl.ts
const KawaseBlurShader = {
	name: "KawaseBlurShader",
	defines: { MODE: "0" },
	vertexShader: `
    uniform float uBlurSize;
    uniform vec2 uTexelSize;
    varying vec2 vTexCoord;
    varying vec4 uv1;
    varying vec4 uv2;
    varying vec4 uv3;
    varying vec4 uv4;

    void vertCopy(vec2 uv) {}

    void vertUpsample(vec2 uv) {
        vec2 halfPixel = uTexelSize * 0.5;
        vec2 offset = vec2(uBlurSize);
        uv1.xy = uv + vec2(-halfPixel.x * 2.0, 0.0) * offset;
        uv1.zw = uv + vec2(-halfPixel.x, halfPixel.y) * offset;
        uv2.xy = uv + vec2(0.0, halfPixel.y * 2.0) * offset;
        uv2.zw = uv + halfPixel * offset;
        uv3.xy = uv + vec2(halfPixel.x * 2.0, 0.0) * offset;
        uv3.zw = uv + vec2(halfPixel.x, -halfPixel.y) * offset;
        uv4.xy = uv + vec2(0.0, -halfPixel.y * 2.0) * offset;
        uv4.zw = uv - halfPixel * offset;
    }

    void vertDownsample(vec2 uv) {
        vec2 halfPixel = uTexelSize * 0.5;
        vec2 offset = vec2(uBlurSize);
        uv1.xy = uv - halfPixel * offset;
        uv1.zw = uv + halfPixel * offset;
        uv2.xy = uv - vec2(halfPixel.x, -halfPixel.y) * offset;
        uv2.zw = uv + vec2(halfPixel.x, -halfPixel.y) * offset;
    }

    void main() {
        vTexCoord = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        if (MODE == 0) {
            vertCopy(uv);
        } else if (MODE == 1) {
            vertDownsample(uv);
        } else {
            vertUpsample(uv);
        }
    }
`,
	fragmentShader: `
    uniform sampler2D tDiffuse;
    varying vec2 vTexCoord;
    varying vec4 uv1;
    varying vec4 uv2;
    varying vec4 uv3;
    varying vec4 uv4;

    vec2 getUV0() {
        return vTexCoord;
    }

    vec4 fragCopy() {
        return texture2D(tDiffuse, getUV0());
    }

    vec4 fragDownsample() {
        vec4 sum = texture2D(tDiffuse, getUV0()) * 4.0;
        sum += texture2D(tDiffuse, uv1.xy);
        sum += texture2D(tDiffuse, uv1.zw);
        sum += texture2D(tDiffuse, uv2.xy);
        sum += texture2D(tDiffuse, uv2.zw);
        return sum * 0.125;
    }

    vec4 fragUpsample() {
        vec4 sum = texture2D(tDiffuse, uv1.xy);
        sum += texture2D(tDiffuse, uv1.zw) * 2.0;
        sum += texture2D(tDiffuse, uv2.xy);
        sum += texture2D(tDiffuse, uv2.zw) * 2.0;
        sum += texture2D(tDiffuse, uv3.xy);
        sum += texture2D(tDiffuse, uv3.zw) * 2.0;
        sum += texture2D(tDiffuse, uv4.xy);
        sum += texture2D(tDiffuse, uv4.zw) * 2.0;
        return sum * 0.0833;
    }

    void main(void) {
        if (MODE == 0) {
            gl_FragColor = fragCopy();
        } else if (MODE == 1) {
            gl_FragColor = fragDownsample();
        } else {
            gl_FragColor = fragUpsample();
        }
    }
`
};
//#endregion
//#region src/depth/occlusion/occlusion.glsl.ts
const OcclusionShader = {
	name: "OcclusionShader",
	defines: {},
	vertexShader: `
varying vec2 vTexCoord;

void main() {
    vTexCoord = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
    `,
	fragmentShader: `
precision mediump float;

uniform sampler2D tDiffuse;
uniform sampler2D tOcclusionMap;

varying vec2 vTexCoord;

void main(void) {
  vec4 diffuse = texture2D(tDiffuse, vTexCoord);
  vec4 occlusion = texture2D(tOcclusionMap, vTexCoord);
  float occlusionValue = occlusion.r / max(0.0001, occlusion.g);
  occlusionValue = clamp(occlusionValue, 0.0, 1.0);
  gl_FragColor = occlusionValue * diffuse;

  gl_FragColor = sRGBTransferOETF( gl_FragColor );
}
`
};
//#endregion
//#region src/depth/occlusion/occlusion_map.glsl.ts
const OcclusionMapShader = {
	name: "OcclusionMapShader",
	defines: {},
	vertexShader: `
varying vec2 vTexCoord;

void main() {
    vTexCoord = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
  `,
	fragmentShader: `
#include <packing>

precision mediump float;

uniform sampler2D uDepthTexture;
uniform mat4 uUvTransform;
uniform float uRawValueToMeters;
uniform float uAlpha;
uniform float uViewId;
uniform bool uFloatDepth;

uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform float cameraNear;
uniform float cameraFar;

varying vec2 vTexCoord;

float DepthGetMeters(in sampler2D depth_texture, in vec2 depth_uv) {
  // Depth is packed into the luminance and alpha components of its texture.
  // The texture is in a normalized format, storing raw values that need to be
  // converted to meters.
  vec2 packedDepthAndVisibility = texture2D(depth_texture, depth_uv).rg;
  if (uFloatDepth) {
    return packedDepthAndVisibility.r * uRawValueToMeters;
  }
  return dot(packedDepthAndVisibility, vec2(255.0, 256.0 * 255.0)) * uRawValueToMeters;
}

float readOrthographicDepth( sampler2D depthSampler, vec2 coord ) {
  float fragCoordZ = texture2D( depthSampler, coord ).x;
  // See https://github.com/mrdoob/three.js/issues/23072.
  #ifdef USE_LOGDEPTHBUF
    float viewZ = 1.0 - exp2(fragCoordZ * log(cameraFar + 1.0) / log(2.0));
  #else
    float viewZ = perspectiveDepthToViewZ(fragCoordZ, cameraNear, cameraFar);
  #endif
  return viewZToOrthographicDepth( viewZ, cameraNear, cameraFar );
}

void main(void) {
  vec4 texCoord = vec4(vTexCoord, 0, 1);
  vec2 uv = texCoord.xy;
  uv.y = 1.0 - uv.y;

  vec4 diffuse = texture2D( tDiffuse, texCoord.xy );
  highp float real_depth = DepthGetMeters(uDepthTexture, uv);
  highp float virtual_depth =
    (readOrthographicDepth(tDepth, texCoord.xy ) *
    (cameraFar - cameraNear) + cameraNear);
  gl_FragColor = vec4(step(virtual_depth, real_depth), step(0.001, diffuse.a), 0.0, 0.0);
}
`
};
//#endregion
//#region src/depth/occlusion/OcclusionMapMeshMaterial.ts
var OcclusionMapMeshMaterial = class extends THREE.MeshBasicMaterial {
	constructor(camera, useFloatDepth) {
		super();
		this.uniforms = {
			uDepthTexture: { value: null },
			uDepthTextureArray: { value: null },
			uViewId: { value: 0 },
			uIsTextureArray: { value: 0 },
			uRawValueToMeters: { value: 8 / 65536 },
			cameraFar: { value: camera.far },
			cameraNear: { value: camera.near },
			uFloatDepth: { value: useFloatDepth },
			uDepthViewMatrix: { value: camera.matrixWorldInverse.clone() },
			uDepthProjectionMatrix: { value: camera.projectionMatrix.clone() },
			uDepthNear: { value: 0 }
		};
		this.onBeforeCompile = (shader) => {
			Object.assign(shader.uniforms, this.uniforms);
			this.uniforms = shader.uniforms;
			shader.vertexShader = shader.vertexShader.replace("#include <common>", [
				"uniform mat4 uDepthProjectionMatrix;",
				"uniform mat4 uDepthViewMatrix;",
				"varying vec2 vTexCoord;",
				"varying float vVirtualDepth;",
				"#include <common>"
			].join("\n")).replace("#include <fog_vertex>", [
				"#include <fog_vertex>",
				"vec4 world_position = modelMatrix * vec4( transformed, 1.0 );",
				"vec4 depth_view_position = uDepthViewMatrix * world_position;",
				"vVirtualDepth = -depth_view_position.z;",
				"vec4 depth_clip_position = uDepthProjectionMatrix * depth_view_position;",
				"vec2 depth_ndc = depth_clip_position.xy / max(0.00001, depth_clip_position.w);",
				"vTexCoord = 0.5 + 0.5 * depth_ndc;"
			].join("\n"));
			shader.fragmentShader = shader.fragmentShader.replace("uniform vec3 diffuse;", [
				"uniform vec3 diffuse;",
				"uniform sampler2D uDepthTexture;",
				"uniform sampler2DArray uDepthTextureArray;",
				"uniform float uRawValueToMeters;",
				"uniform float cameraNear;",
				"uniform float cameraFar;",
				"uniform bool uFloatDepth;",
				"uniform bool uIsTextureArray;",
				"uniform float uDepthNear;",
				"uniform int uViewId;",
				"varying vec2 vTexCoord;",
				"varying float vVirtualDepth;"
			].join("\n")).replace("#include <clipping_planes_pars_fragment>", ["#include <clipping_planes_pars_fragment>", `
  float DepthGetMeters(in sampler2D depth_texture, in vec2 depth_uv) {
    // Depth is packed into the luminance and alpha components of its texture.
    // The texture is in a normalized format, storing raw values that need to be
    // converted to meters.
    vec2 packedDepthAndVisibility = texture2D(depth_texture, depth_uv).rg;
    if (uFloatDepth) {
      return packedDepthAndVisibility.r * uRawValueToMeters;
    }
    return dot(packedDepthAndVisibility, vec2(255.0, 256.0 * 255.0)) * uRawValueToMeters;
  }
  float DepthArrayGetMeters(in sampler2DArray depth_texture, in vec2 depth_uv) {
    float textureValue = texture(depth_texture, vec3(depth_uv.x, depth_uv.y, uViewId)).r;
    return uRawValueToMeters * uDepthNear / (1.0 - textureValue);
  }
`].join("\n")).replace("#include <dithering_fragment>", [
				"#include <dithering_fragment>",
				"vec4 texCoord = vec4(vTexCoord, 0, 1);",
				"vec2 uv = vec2(texCoord.x, uIsTextureArray?texCoord.y:(1.0 - texCoord.y));",
				"highp float real_depth = uIsTextureArray ? DepthArrayGetMeters(uDepthTextureArray, uv) : DepthGetMeters(uDepthTexture, uv);",
				"bool outOfBounds = uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || vVirtualDepth <= 0.0;",
				"float isNotOccluded = outOfBounds ? 1.0 : step(vVirtualDepth, real_depth);",
				"gl_FragColor = vec4(isNotOccluded, 1.0, 0.0, 1.0);"
			].join("\n"));
		};
	}
};
//#endregion
//#region src/depth/occlusion/OcclusionPass.ts
/**
* Occlusion postprocessing shader pass.
* This is used to generate an occlusion map.
* There are two modes:
* Mode A: Generate an occlusion map for individual materials to use.
* Mode B: Given a rendered frame, run as a postprocessing pass, occluding all
* items in the frame. The steps are
* 1. Compute an occlusion map between the real and virtual depth.
* 2. Blur the occlusion map using Kawase blur.
* 3. (Mode B only) Apply the occlusion map to the rendered frame.
*/
var OcclusionPass = class extends Pass {
	constructor(scene, camera, useFloatDepth = true, renderToScreen = false, occludableItemsLayer = 3, resolutionScale = .5) {
		super();
		this.scene = scene;
		this.camera = camera;
		this.renderToScreen = renderToScreen;
		this.occludableItemsLayer = occludableItemsLayer;
		this.resolutionScale = resolutionScale;
		this.depthTextures = [];
		this.depthNear = [];
		this.depthViewMatrices = [];
		this.depthProjectionMatrices = [];
		this.lastOcclusionMapSize = new THREE.Vector2(0, 0);
		this.lastKawaseBlurSize = new THREE.Vector2(0, 0);
		this.renderDimensions = new THREE.Vector2();
		this.disposed = false;
		this.occlusionMeshMaterial = new OcclusionMapMeshMaterial(camera, useFloatDepth);
		this.occlusionMapUniforms = {
			uDepthTexture: { value: null },
			uDepthTextureArray: { value: null },
			uViewId: { value: 0 },
			uIsTextureArray: { value: 0 },
			uUvTransform: { value: new THREE.Matrix4() },
			uRawValueToMeters: { value: 8 / 65536 },
			uAlpha: { value: .75 },
			tDiffuse: { value: null },
			tDepth: { value: null },
			uFloatDepth: { value: useFloatDepth },
			cameraFar: { value: camera.far },
			cameraNear: { value: camera.near }
		};
		this.occlusionMapQuad = new FullScreenQuad(new THREE.ShaderMaterial({
			name: "OcclusionMapShader",
			uniforms: this.occlusionMapUniforms,
			vertexShader: OcclusionMapShader.vertexShader,
			fragmentShader: OcclusionMapShader.fragmentShader
		}));
		this.occlusionMapTexture = new THREE.WebGLRenderTarget();
		this.kawaseBlurTargets = [
			new THREE.WebGLRenderTarget(),
			new THREE.WebGLRenderTarget(),
			new THREE.WebGLRenderTarget()
		];
		this.kawaseBlurQuads = [
			this.setupKawaseBlur(1, this.occlusionMapTexture.texture),
			this.setupKawaseBlur(1, this.kawaseBlurTargets[0].texture),
			this.setupKawaseBlur(1, this.kawaseBlurTargets[1].texture),
			this.setupKawaseBlur(2, this.kawaseBlurTargets[2].texture),
			this.setupKawaseBlur(2, this.kawaseBlurTargets[1].texture),
			this.setupKawaseBlur(2, this.kawaseBlurTargets[0].texture)
		];
		this.occlusionUniforms = {
			tDiffuse: { value: null },
			tOcclusionMap: { value: this.occlusionMapTexture.texture }
		};
		this.occlusionQuad = new FullScreenQuad(new THREE.ShaderMaterial({
			name: "OcclusionShader",
			uniforms: this.occlusionUniforms,
			vertexShader: OcclusionShader.vertexShader,
			fragmentShader: OcclusionShader.fragmentShader
		}));
		this.occludableItemsLayer = occludableItemsLayer;
	}
	setupKawaseBlur(mode, inputTexture) {
		const uniforms = {
			uBlurSize: { value: 7 },
			uTexelSize: { value: new THREE.Vector2() },
			tDiffuse: { value: inputTexture }
		};
		const kawase1Material = new THREE.ShaderMaterial({
			name: "Kawase",
			uniforms,
			vertexShader: KawaseBlurShader.vertexShader,
			fragmentShader: KawaseBlurShader.fragmentShader,
			defines: { MODE: mode }
		});
		return new FullScreenQuad(kawase1Material);
	}
	setDepthTexture(depthTexture, rawValueToMeters, viewId, depthNear, depthViewMatrix, depthProjectionMatrix) {
		this.depthTextures[viewId] = depthTexture;
		this.occlusionMapUniforms.uRawValueToMeters.value = rawValueToMeters;
		this.occlusionMeshMaterial.uniforms.uRawValueToMeters.value = rawValueToMeters;
		this.depthNear[viewId] = depthNear;
		if (depthViewMatrix) this.depthViewMatrices[viewId] = depthViewMatrix;
		if (depthProjectionMatrix) this.depthProjectionMatrices[viewId] = depthProjectionMatrix;
		if (!(depthTexture instanceof THREE.ExternalTexture)) depthTexture.needsUpdate = true;
	}
	/**
	* Render the occlusion map.
	* @param renderer - The three.js renderer.
	* @param writeBuffer - The buffer to write the final result.
	* @param readBuffer - The buffer for the current of virtual depth.
	* @param viewId - The view to render.
	*/
	render(renderer, writeBuffer, readBuffer, viewId = 0) {
		assertWebGLRenderer(renderer, "OcclusionPass");
		const originalRenderTarget = renderer.getRenderTarget();
		const dimensions = this.renderDimensions;
		if (readBuffer == null) this.renderOcclusionMapFromScene(renderer, dimensions, viewId);
		else this.renderOcclusionMapFromReadBuffer(renderer, readBuffer, dimensions, viewId);
		this.blurOcclusionMap(renderer, dimensions);
		this.applyOcclusionMapToRenderedImage(renderer, readBuffer, writeBuffer);
		renderer.setRenderTarget(originalRenderTarget);
	}
	renderOcclusionMapFromScene(renderer, dimensions, viewId) {
		const texture = this.depthTextures[viewId];
		const isTextureArray = texture instanceof THREE.ExternalTexture;
		this.occlusionMeshMaterial.uniforms.uIsTextureArray.value = isTextureArray ? 1 : 0;
		this.occlusionMeshMaterial.uniforms.uViewId.value = viewId;
		if (isTextureArray) {
			this.occlusionMeshMaterial.uniforms.uDepthTextureArray.value = texture;
			this.occlusionMeshMaterial.uniforms.uDepthNear.value = this.depthNear[viewId];
		} else this.occlusionMeshMaterial.uniforms.uDepthTexture.value = texture;
		const camera = renderer.xr.getCamera().cameras[viewId] || this.camera;
		this.occlusionMeshMaterial.uniforms.uDepthViewMatrix.value = this.depthViewMatrices[viewId] || camera.matrixWorldInverse;
		this.occlusionMeshMaterial.uniforms.uDepthProjectionMatrix.value = this.depthProjectionMatrices[viewId] || camera.projectionMatrix;
		this.scene.overrideMaterial = this.occlusionMeshMaterial;
		this.getScaledDimensions(renderer, dimensions);
		this.resizeOcclusionMap(dimensions);
		const renderTarget = this.occlusionMapTexture;
		renderer.setRenderTarget(renderTarget);
		const originalCameraLayerMask = camera.layers.mask;
		camera.layers.set(this.occludableItemsLayer);
		renderer.render(this.scene, camera);
		camera.layers.mask = originalCameraLayerMask;
		this.scene.overrideMaterial = null;
	}
	renderOcclusionMapFromReadBuffer(renderer, readBuffer, dimensions, viewId) {
		this.occlusionMapUniforms.tDiffuse.value = readBuffer.texture;
		this.occlusionMapUniforms.tDepth.value = readBuffer.depthTexture;
		const texture = this.depthTextures[viewId];
		const isTextureArray = texture instanceof THREE.ExternalTexture;
		this.occlusionMapUniforms.uIsTextureArray.value = isTextureArray ? 1 : 0;
		this.occlusionMapUniforms.uViewId.value = viewId;
		if (isTextureArray) this.occlusionMapUniforms.uDepthTextureArray.value = texture;
		else this.occlusionMapUniforms.uDepthTexture.value = texture;
		this.getScaledDimensions(renderer, dimensions);
		this.resizeOcclusionMap(dimensions);
		renderer.setRenderTarget(this.occlusionMapTexture);
		this.occlusionMapQuad.render(renderer);
	}
	blurOcclusionMap(renderer, dimensions) {
		this.resizeKawaseBlur(dimensions);
		const scale = this.resolutionScale;
		for (let i = 0; i < 3; i++) {
			this.kawaseBlurQuads[i].material.uniforms.uTexelSize.value.set(scale / (dimensions.x / 2 ** i), scale / (dimensions.y / 2 ** i));
			this.kawaseBlurQuads[this.kawaseBlurQuads.length - 1 - i].material.uniforms.uTexelSize.value.set(scale / (dimensions.x / 2 ** (i - 1)), scale / (dimensions.y / 2 ** (i - 1)));
		}
		renderer.setRenderTarget(this.kawaseBlurTargets[0]);
		this.kawaseBlurQuads[0].render(renderer);
		renderer.setRenderTarget(this.kawaseBlurTargets[1]);
		this.kawaseBlurQuads[1].render(renderer);
		renderer.setRenderTarget(this.kawaseBlurTargets[2]);
		this.kawaseBlurQuads[2].render(renderer);
		renderer.setRenderTarget(this.kawaseBlurTargets[1]);
		this.kawaseBlurQuads[3].render(renderer);
		renderer.setRenderTarget(this.kawaseBlurTargets[0]);
		this.kawaseBlurQuads[4].render(renderer);
		renderer.setRenderTarget(this.occlusionMapTexture);
		this.kawaseBlurQuads[5].render(renderer);
	}
	getScaledDimensions(renderer, dimensions) {
		renderer.getDrawingBufferSize(dimensions);
		dimensions.set(Math.max(1, Math.floor(dimensions.x * this.resolutionScale)), Math.max(1, Math.floor(dimensions.y * this.resolutionScale)));
	}
	resizeOcclusionMap(dimensions) {
		if (this.lastOcclusionMapSize.x === dimensions.x && this.lastOcclusionMapSize.y === dimensions.y) return;
		this.lastOcclusionMapSize.copy(dimensions);
		this.occlusionMapTexture.setSize(dimensions.x, dimensions.y);
	}
	resizeKawaseBlur(dimensions) {
		if (this.lastKawaseBlurSize.x === dimensions.x && this.lastKawaseBlurSize.y === dimensions.y) return;
		this.lastKawaseBlurSize.copy(dimensions);
		for (let i = 0; i < 3; i++) this.kawaseBlurTargets[i].setSize(Math.max(1, Math.floor(dimensions.x / 2 ** (i + 1))), Math.max(1, Math.floor(dimensions.y / 2 ** (i + 1))));
	}
	applyOcclusionMapToRenderedImage(renderer, readBuffer, writeBuffer) {
		if (readBuffer && (this.renderToScreen || writeBuffer)) {
			this.occlusionUniforms.tDiffuse.value = readBuffer.texture;
			renderer.setRenderTarget(writeBuffer && !this.renderToScreen ? writeBuffer : null);
			this.occlusionQuad.render(renderer);
		}
	}
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		const quads = [
			this.occlusionMapQuad,
			...this.kawaseBlurQuads,
			this.occlusionQuad
		];
		const resources = [
			this.occlusionMeshMaterial,
			this.occlusionMapTexture,
			...this.kawaseBlurTargets,
			...quads.flatMap((quad) => [quad.material, quad])
		];
		let firstError;
		for (const resource of resources) try {
			resource.dispose();
		} catch (error) {
			firstError ??= error;
		}
		this.kawaseBlurTargets.length = 0;
		this.kawaseBlurQuads.length = 0;
		this.depthTextures.length = 0;
		this.depthNear.length = 0;
		this.depthViewMatrices.length = 0;
		this.depthProjectionMatrices.length = 0;
		for (const uniforms of [this.occlusionMeshMaterial.uniforms, this.occlusionMapUniforms]) {
			uniforms.uDepthTexture.value = null;
			uniforms.uDepthTextureArray.value = null;
		}
		this.occlusionMapUniforms.tDiffuse.value = null;
		this.occlusionMapUniforms.tDepth.value = null;
		this.occlusionUniforms.tDiffuse.value = null;
		if (firstError !== void 0) throw firstError;
	}
	updateOcclusionMapUniforms(uniforms, renderer) {
		const camera = renderer.xr.getCamera().cameras[0] || this.camera;
		uniforms.tOcclusionMap.value = this.occlusionMapTexture.texture;
		uniforms.uOcclusionClipFromWorld.value.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
	}
};
//#endregion
//#region src/depth/occlusion/OcclusionUtils.ts
var OcclusionUtils = class OcclusionUtils {
	static {
		this.pendingMaterials = [];
	}
	/**
	* Registers or clears the WebGPU TSL material occlusion handler.
	* Called internally by `Depth.init()` when `WebGPURenderer` is active.
	*/
	static setWebGPUMaterialHandler(handler) {
		this.webgpuMaterialHandler = handler;
		if (handler && this.pendingMaterials.length > 0) {
			const pending = this.pendingMaterials.splice(0);
			for (const { material, onShaderReady } of pending) {
				const shader = handler(material);
				onShaderReady?.(shader);
			}
		} else if (!handler) this.pendingMaterials.length = 0;
	}
	/**
	* Configures a material for depth occlusion across both `WebGLRenderer` and
	* `WebGPURenderer`, invoking `onShaderReady` with the uniform handle to
	* register in `Depth.occludableShaders`.
	*/
	static addOcclusionToMaterial(material, onShaderReady) {
		material.transparent = true;
		if (this.webgpuMaterialHandler) {
			const shader = this.webgpuMaterialHandler(material);
			onShaderReady?.(shader);
			return;
		}
		this.pendingMaterials.push({
			material,
			onShaderReady
		});
		const previous = material.onBeforeCompile;
		material.onBeforeCompile = (shader, renderer) => {
			previous.call(material, shader, renderer);
			OcclusionUtils.addOcclusionToShader(shader);
			onShaderReady?.(shader);
		};
		material.needsUpdate = true;
	}
	/**
	* Creates a simple material used for rendering objects into the occlusion
	* map. This material is intended to be used with `renderer.overrideMaterial`.
	* @returns A new instance of THREE.MeshBasicMaterial.
	*/
	static createOcclusionMapOverrideMaterial() {
		return new THREE.MeshBasicMaterial();
	}
	/**
	* Modifies a material's shader in-place to incorporate distance-based
	* alpha occlusion. This is designed to be used with a material's
	* `onBeforeCompile` property. This only works with built-in three.js
	* materials.
	* @param shader - The shader object provided by onBeforeCompile.
	*/
	static addOcclusionToShader(shader) {
		shader.uniforms.occlusionEnabled = { value: true };
		shader.uniforms.tOcclusionMap = { value: null };
		shader.uniforms.uOcclusionClipFromWorld = { value: new THREE.Matrix4() };
		shader.defines = {
			USE_UV: true,
			DISTANCE: true
		};
		shader.vertexShader = shader.vertexShader.replace("#include <common>", [
			"uniform mat4 uOcclusionClipFromWorld;",
			"varying vec4 vOcclusionScreenCoord;",
			"#include <common>"
		].join("\n")).replace("#include <fog_vertex>", ["#include <fog_vertex>", "vOcclusionScreenCoord = uOcclusionClipFromWorld * worldPosition;"].join("\n"));
		shader.fragmentShader = shader.fragmentShader.replace("uniform vec3 diffuse;", [
			"uniform vec3 diffuse;",
			"uniform bool occlusionEnabled;",
			"uniform sampler2D tOcclusionMap;",
			"varying vec4 vOcclusionScreenCoord;"
		].join("\n")).replace("vec4 diffuseColor = vec4( diffuse, opacity );", [
			"vec4 diffuseColor = vec4( diffuse, opacity );",
			"vec2 occlusion_coordinates = 0.5 + 0.5 * vOcclusionScreenCoord.xy / vOcclusionScreenCoord.w;",
			"vec2 occlusion_sample = texture2D(tOcclusionMap, occlusion_coordinates.xy).rg;",
			"occlusion_sample = occlusion_sample / max(0.0001, occlusion_sample.g);",
			"float occlusion_value = clamp(occlusion_sample.r, 0.0, 1.0);",
			"diffuseColor.a *= occlusionEnabled ? occlusion_value : 1.0;"
		].join("\n"));
	}
};
//#endregion
//#region src/depth/Depth.ts
const DEFAULT_DEPTH_WIDTH = 160;
const DEFAULT_DEPTH_HEIGHT = DEFAULT_DEPTH_WIDTH;
const clipSpacePosition = new THREE.Vector3();
const normViewCoord = new THREE.Vector3();
var Depth = class Depth {
	get rawValueToMeters() {
		if (this.cpuDepthData.length) return this.cpuDepthData[0].rawValueToMeters;
		else if (this.gpuDepthData.length) return this.gpuDepthData[0].rawValueToMeters;
		return 0;
	}
	/**
	* Resolves the buffer and metadata for a query, falling back to view 0 only
	* when the requested view has not produced CPU depth yet.
	*/
	getDepthBuffer(viewId) {
		const resolvedViewId = this.depthArray[viewId] ? viewId : 0;
		const depthData = this.cpuDepthData[resolvedViewId] ?? this.gpuDepthData[resolvedViewId];
		return {
			depthArray: this.depthArray[resolvedViewId],
			width: depthData?.width ?? this.width,
			height: depthData?.height ?? this.height,
			rawValueToMeters: depthData?.rawValueToMeters ?? this.rawValueToMeters
		};
	}
	/**
	* Depth is a lightweight manager based on three.js to simply prototyping
	* with Depth in WebXR.
	*/
	constructor() {
		this.disposed = false;
		this.enabled = false;
		this.view = [];
		this.cpuDepthData = [];
		this.gpuDepthData = [];
		this.depthArray = [];
		this.options = new DepthOptions();
		this.width = DEFAULT_DEPTH_WIDTH;
		this.height = DEFAULT_DEPTH_HEIGHT;
		this.occludableShaders = /* @__PURE__ */ new Set();
		this.depthClientsInitialized = false;
		this.depthClients = /* @__PURE__ */ new Set();
		this.depthProjectionMatrices = [];
		this.depthProjectionInverseMatrices = [];
		this.depthViewMatrices = [];
		this.depthViewProjectionMatrices = [];
		this.depthCameraPositions = [];
		this.depthCameraRotations = [];
		this.normDepthBufferFromNormViewMatrices = [];
		this.lastDepthMeshUpdateTime = 0;
		this.requestedSecondaryViews = false;
		this.requestedDepth = false;
		this.warnedGPUDepthWithWebGPU = false;
		if (Depth.instance) return Depth.instance;
		Depth.instance = this;
	}
	/**
	* Initialize Depth manager.
	*/
	init(camera, options, renderer, registry, scene) {
		if (this.disposed) throw new Error("Depth cannot initialize after disposal.");
		this.camera = camera;
		this.options = options;
		this.renderer = renderer;
		this.registry = registry;
		this.enabled = options.enabled;
		const isWebGPU = isWebGPURenderer(renderer);
		const isSerializer = isSerializerRenderer(renderer);
		this.gpuDepthConverter = isWebGPU || isSerializer ? void 0 : new GPUDepthConverter(renderer);
		if (this.options.depthTexture.enabled) {
			this.depthTextures = new DepthTextures(options);
			registry.register(this.depthTextures);
		}
		const asyncTasks = [];
		if (this.options.occlusion.enabled) {
			const resolutionScale = this.options.occlusion.resolutionScale ?? .5;
			if (isWebGPU) asyncTasks.push(Promise.all([import("./WebGPUOcclusionPass.js"), import("./WebGPUOcclusionUtils.js")]).then(([{ WebGPUOcclusionPass }, { addWebGPUOcclusionToMaterial }]) => {
				if (!this.disposed) {
					OcclusionUtils.setWebGPUMaterialHandler(addWebGPUOcclusionToMaterial);
					const pass = new WebGPUOcclusionPass(scene, camera);
					pass.resolutionScale = resolutionScale;
					this.occlusionPass = pass;
				}
			}));
			else if (!isSerializer) {
				OcclusionUtils.setWebGPUMaterialHandler(void 0);
				const pass = new OcclusionPass(scene, camera);
				pass.resolutionScale = resolutionScale;
				this.occlusionPass = pass;
			}
		}
		if (this.options.depthMesh.enabled) {
			this.depthMesh = new DepthMesh(options, this.width, this.height, this.depthTextures);
			registry.register(this.depthMesh);
			if (this.options.depthMesh.renderShadow && this.renderer.shadowMap) {
				this.renderer.shadowMap.enabled = true;
				this.renderer.shadowMap.type = THREE.PCFShadowMap;
			}
			if (isWebGPU && (this.options.depthMesh.useDepthTexture || this.options.depthMesh.showDebugTexture)) asyncTasks.push(import("./DepthMeshWebGPUMaterial.js").then(({ applyWebGPUDepthMeshMaterial }) => {
				if (!this.disposed && this.depthMesh) {
					applyWebGPUDepthMeshMaterial(this.depthMesh);
					scene.add(this.depthMesh);
				}
			}));
			else scene.add(this.depthMesh);
		}
		if (asyncTasks.length > 0) return Promise.all(asyncTasks).then(() => {});
	}
	/**
	* Converts bottom-origin view UVs into normalized depth buffer coordinates.
	*
	* {@link https://immersive-web.github.io/depth-sensing/#obtain-depth-at-coordinates | The WebXR algorithm}
	* takes top-origin normalized view coordinates, applies
	* `normDepthBufferFromNormView`, then scales the result straight into the
	* buffer. Flipping V after the transform instead samples a different pixel
	* for any transform that does not commute with that flip, and disagrees
	* with {@link DepthMesh}, which flips first.
	* @param u - Normalized horizontal coordinate, origin at bottom left.
	* @param v - Normalized vertical coordinate, origin at bottom left.
	* @param target - Vector that receives the result.
	* @param viewId - View index (default 0).
	* @returns The normalized depth buffer coordinates.
	*/
	normDepthBufferCoords(u, v, target, viewId = 0) {
		target.set(u, 1 - v, 0);
		const matrix = this.normDepthBufferFromNormViewMatrices[viewId] ?? this.normDepthBufferFromNormViewMatrices[0];
		if (matrix) target.applyMatrix4(matrix);
		return target;
	}
	/**
	* Retrieves the depth at normalized coordinates (u, v).
	* Note: The UV coordinates are with respect to the user's view, not the depth camera view.
	* @param u - Normalized horizontal coordinate, origin at the bottom left of
	* the view, growing right.
	* @param v - Normalized vertical coordinate, origin at the bottom left of
	* the view, growing up.
	* @param viewId - View index to query (default 0). Requesting viewId > 0 enables secondary view updates.
	* @returns Depth value at the specified coordinates.
	*/
	getDepth(u, v, viewId = 0) {
		this.requestDepth(viewId);
		const { depthArray, width, height, rawValueToMeters } = this.getDepthBuffer(viewId);
		if (!depthArray) return 0;
		const coords = this.normDepthBufferCoords(u, v, normViewCoord, viewId);
		const depthX = Math.round(clamp$1(coords.x * width, 0, width - 1));
		return rawValueToMeters * depthArray[Math.round(clamp$1(coords.y * height, 0, height - 1)) * width + depthX];
	}
	/**
	* Projects the given world position to depth camera's clip space and then
	* to the depth camera's view space using the depth.
	* @param position - The world position to project.
	* @param target - Optional target vector.
	* @param viewId - View index to query (default 0).
	* @returns The depth camera view space position.
	*/
	getProjectedDepthViewPositionFromWorldPosition(position, target = new THREE.Vector3(), viewId = 0) {
		this.requestDepth(viewId);
		const viewMatrix = this.depthViewMatrices[viewId] ?? this.depthViewMatrices[0];
		const projMatrix = this.depthProjectionMatrices[viewId] ?? this.depthProjectionMatrices[0];
		const projInvMatrix = this.depthProjectionInverseMatrices[viewId] ?? this.depthProjectionInverseMatrices[0];
		clipSpacePosition.copy(position).applyMatrix4(viewMatrix).applyMatrix4(projMatrix);
		const u = .5 * (clipSpacePosition.x + 1);
		const v = .5 * (clipSpacePosition.y + 1);
		let depth = 0;
		const { depthArray, width, height, rawValueToMeters } = this.getDepthBuffer(viewId);
		if (depthArray) {
			const depthX = Math.round(clamp$1(u * width, 0, width - 1));
			depth = rawValueToMeters * depthArray[Math.round(clamp$1((1 - v) * height, 0, height - 1)) * width + depthX];
		}
		target.set(2 * (u - .5), 2 * (v - .5), -1);
		target.applyMatrix4(projInvMatrix);
		target.multiplyScalar(-depth / target.z);
		return target;
	}
	/**
	* Retrieves the depth at normalized coordinates (u, v).
	* Note: The UV coordinates are with respect to the user's view, not the depth camera view.
	* @param u - Normalized horizontal coordinate, origin at the bottom left of
	* the view, growing right.
	* @param v - Normalized vertical coordinate, origin at the bottom left of
	* the view, growing up.
	* @param viewId - View index to query (default 0). Requesting viewId > 0 enables secondary view updates.
	* @returns Vertex at (u, v)
	*/
	getVertex(u, v, viewId = 0) {
		this.requestDepth(viewId);
		const { depthArray, width, height, rawValueToMeters } = this.getDepthBuffer(viewId);
		if (!depthArray) return null;
		const coords = this.normDepthBufferCoords(u, v, normViewCoord, viewId);
		const depthX = Math.round(clamp$1(coords.x * width, 0, width - 1));
		const depth = rawValueToMeters * depthArray[Math.round(clamp$1(coords.y * height, 0, height - 1)) * width + depthX];
		const vertexPosition = new THREE.Vector3(2 * (coords.x - .5), 2 * (.5 - coords.y), -1);
		const projInvMatrix = this.depthProjectionInverseMatrices[viewId] ?? this.depthProjectionInverseMatrices[0];
		vertexPosition.applyMatrix4(projInvMatrix);
		vertexPosition.multiplyScalar(-depth / vertexPosition.z);
		return vertexPosition;
	}
	updateDepthMatrices(depthData, viewId) {
		while (viewId >= this.depthViewMatrices.length) {
			this.depthViewMatrices.push(new THREE.Matrix4());
			this.depthViewProjectionMatrices.push(new THREE.Matrix4());
			this.depthProjectionMatrices.push(new THREE.Matrix4());
			this.depthProjectionInverseMatrices.push(new THREE.Matrix4());
			this.depthCameraPositions.push(new THREE.Vector3());
			this.depthCameraRotations.push(new THREE.Quaternion());
			this.normDepthBufferFromNormViewMatrices.push(new THREE.Matrix4());
		}
		if (depthData.normDepthBufferFromNormView) this.normDepthBufferFromNormViewMatrices[viewId].fromArray(depthData.normDepthBufferFromNormView.matrix);
		else this.normDepthBufferFromNormViewMatrices[viewId].identity();
		if (depthData.projectionMatrix && depthData.transform) {
			this.depthProjectionMatrices[viewId].fromArray(depthData.projectionMatrix);
			this.depthViewMatrices[viewId].fromArray(depthData.transform.inverse.matrix);
			this.depthCameraPositions[viewId].set(depthData.transform.position.x, depthData.transform.position.y, depthData.transform.position.z);
			this.depthCameraRotations[viewId].set(depthData.transform.orientation.x, depthData.transform.orientation.y, depthData.transform.orientation.z, depthData.transform.orientation.w);
		} else {
			const camera = this.renderer.xr?.getCamera()?.cameras?.[viewId] ?? this.camera;
			this.depthProjectionMatrices[viewId].copy(camera.projectionMatrix);
			this.depthViewMatrices[viewId].copy(camera.matrixWorldInverse);
			this.depthCameraPositions[viewId].copy(camera.position);
			this.depthCameraRotations[viewId].copy(camera.quaternion);
		}
		this.depthProjectionInverseMatrices[viewId].copy(this.depthProjectionMatrices[viewId]).invert();
		this.depthViewProjectionMatrices[viewId].multiplyMatrices(this.depthProjectionMatrices[viewId], this.depthViewMatrices[viewId]);
	}
	/** Records demand for CPU depth so GPU depth is read back on the next frame. */
	requestDepth(viewId) {
		this.requestedDepth = true;
		if (viewId > 0) this.requestedSecondaryViews = true;
	}
	updateCPUDepthData(depthData, viewId, depthDataFormat) {
		this.cpuDepthData[viewId] = depthData;
		this.depthDataFormat = depthDataFormat;
		this.updateDepthMatrices(depthData, viewId);
		this.depthArray[viewId] = depthDataFormat === "float32" ? new Float32Array(depthData.data) : new Uint16Array(depthData.data);
		this.width = depthData.width;
		this.height = depthData.height;
		if (this.options.depthTexture.enabled && this.depthTextures) this.depthTextures.updateData(depthData, viewId, depthDataFormat);
		if (this.options.depthMesh.enabled && this.depthMesh && viewId == 0) {
			if (this.shouldUpdateDepthMesh()) this.depthMesh.updateDepth(depthData, this.depthProjectionInverseMatrices[0], depthDataFormat);
			this.depthMesh.updatePose(this.depthCameraPositions[0], this.depthCameraRotations[0]);
		}
	}
	updateGPUDepthData(depthData, viewId) {
		assertWebGLRenderer(this.renderer, "WebXR GPU depth");
		this.gpuDepthData[viewId] = depthData;
		this.updateDepthMatrices(depthData, viewId);
		const cpuDepth = (this.options.depthMesh.enabled || Boolean(this.options.updateAllViews) || this.requestedDepth) && this.shouldUpdateView(viewId) && this.gpuDepthConverter ? this.gpuDepthConverter.convertGPUToCPU(depthData) : null;
		if (cpuDepth) {
			this.cpuDepthData[viewId] = cpuDepth;
			this.depthDataFormat = "float32";
			if (this.depthArray[viewId] instanceof Float32Array && this.depthArray[viewId].byteLength === cpuDepth.data.byteLength) this.depthArray[viewId].set(new Float32Array(cpuDepth.data));
			else this.depthArray[viewId] = new Float32Array(cpuDepth.data);
			this.width = cpuDepth.width;
			this.height = cpuDepth.height;
		}
		if (this.options.depthTexture.enabled && this.depthTextures) this.depthTextures.updateNativeTexture(depthData, this.renderer, viewId);
		if (this.options.depthMesh.enabled && this.depthMesh && viewId == 0) {
			if (this.shouldUpdateDepthMesh()) {
				if (cpuDepth) this.depthMesh.updateDepth(cpuDepth, this.depthProjectionInverseMatrices[0], "float32");
			}
			this.depthMesh.updatePose(this.depthCameraPositions[0], this.depthCameraRotations[0]);
		}
	}
	/**
	* Checks whether the depth mesh geometry should be updated this frame,
	* based on the configured depthMeshUpdateFps. The pose is always updated
	* every frame so the mesh tracks the depth camera smoothly, but the
	* expensive geometry rebuild can be throttled.
	*/
	shouldUpdateDepthMesh() {
		const fps = this.options.depthMesh.depthMeshUpdateFps;
		if (fps <= 0) return true;
		const now = performance.now();
		if (now - this.lastDepthMeshUpdateTime < 1e3 / fps) return false;
		this.lastDepthMeshUpdateTime = now;
		return true;
	}
	/**
	* Returns whether CPU depth data and textures should be extracted for the
	* given view index. By default only view 0 is processed since DepthMesh and
	* OcclusionPass only consume view 0, unless `options.updateAllViews`,
	* `options.matchDepthView`, or a runtime `viewId > 0` request is active.
	*/
	shouldUpdateView(viewId) {
		return viewId === 0 || Boolean(this.options.updateAllViews) || Boolean(this.options.matchDepthView) || this.requestedSecondaryViews;
	}
	getTexture(viewId) {
		if (!this.options.depthTexture.enabled) return void 0;
		if (viewId > 0) this.requestedSecondaryViews = true;
		return this.depthTextures?.get(viewId) ?? this.depthTextures?.get(0);
	}
	/**
	* Updates the shadow opacity on the depth mesh material when active.
	*/
	setShadowOpacity(opacity) {
		if (this.options.enabled && this.options.depthMesh.enabled && this.depthMesh?.material instanceof THREE.ShadowMaterial) this.depthMesh.material.opacity = opacity;
	}
	update(frame) {
		if (this.disposed || !this.options.enabled) return;
		if (frame) this.updateLocalDepth(frame);
		if (this.options.occlusion.enabled) this.renderOcclusionPass();
	}
	updateLocalDepth(frame) {
		const session = frame.session;
		if (session.depthActive !== void 0 && this.depthClientsInitialized) {
			const needsDepth = this.depthClients.size > 0;
			if (session.depthActive && !needsDepth) session.pauseDepthSensing?.();
			else if (!session.depthActive && needsDepth) session.resumeDepthSensing?.();
			if (this.depthClients.size === 0) return;
		}
		const xrRefSpace = this.renderer.xr.getReferenceSpace?.() ?? null;
		if (xrRefSpace) {
			const pose = frame.getViewerPose(xrRefSpace);
			if (pose) for (let viewId = 0; viewId < pose.views.length; ++viewId) {
				const view = pose.views[viewId];
				this.view[viewId] = view;
				if (session.depthUsage === "gpu-optimized") {
					if (isWebGPURenderer(this.renderer)) {
						if (!this.warnedGPUDepthWithWebGPU) {
							this.warnedGPUDepthWithWebGPU = true;
							console.warn("WebXR GPU depth requires THREE.WebGLRenderer, so depth is off for this session.");
						}
						return;
					}
					const depthData = this.renderer.xr.getBinding?.()?.getDepthInformation(view);
					if (!depthData) return;
					this.updateGPUDepthData(depthData, viewId);
				} else if (this.shouldUpdateView(viewId)) {
					const depthData = frame.getDepthInformation(view);
					if (!depthData) return;
					this.updateCPUDepthData(depthData, viewId, session.depthDataFormat ?? "luminance-alpha");
				}
			}
			else console.error("Pose unavailable in the current frame.");
		}
	}
	renderOcclusionPass() {
		if (!this.occlusionPass || isSerializerRenderer(this.renderer)) return;
		const leftDepthTexture = this.getTexture(0);
		if (leftDepthTexture) this.occlusionPass.setDepthTexture(leftDepthTexture, this.rawValueToMeters, 0, this.gpuDepthData[0]?.depthNear, this.depthViewMatrices[0], this.depthProjectionMatrices[0]);
		const currentXREnabled = this.renderer.xr.enabled;
		this.renderer.xr.enabled = false;
		this.occlusionPass.render(this.renderer, void 0, void 0, 0);
		this.renderer.xr.enabled = currentXREnabled;
		for (const shader of this.occludableShaders) this.occlusionPass.updateOcclusionMapUniforms(shader.uniforms, this.renderer);
	}
	debugLog() {
		const arrayBuffer = this.cpuDepthData[0].data;
		const uint8Array = new Uint8Array(arrayBuffer);
		const binaryString = Array.from(uint8Array, (byte) => String.fromCharCode(byte)).join("");
		const data_str = btoa(binaryString);
		console.log(data_str);
	}
	resumeDepth(client) {
		this.depthClientsInitialized = true;
		this.depthClients.add(client);
	}
	pauseDepth(client) {
		this.depthClientsInitialized = true;
		this.depthClients.delete(client);
	}
	/**
	* Manually updates the depth mesh geometry using the cached depth.
	*/
	updateFullResolutionDepthMesh() {
		if (this.depthMesh && this.cpuDepthData.length > 0 && this.depthDataFormat) this.depthMesh.updateFullResolutionGeometry(this.cpuDepthData[0], this.depthDataFormat);
	}
	/** Releases depth resources at terminal Core teardown, not on XR exit. */
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.enabled = false;
		if (Depth.instance === this) Depth.instance = void 0;
		const mesh = this.depthMesh;
		const textures = this.depthTextures;
		const pass = this.occlusionPass;
		this.depthMesh = void 0;
		this.depthTextures = void 0;
		this.occlusionPass = void 0;
		let firstError;
		const cleanups = [
			() => this.gpuDepthConverter?.dispose(),
			() => {
				if (mesh && this.registry?.get(DepthMesh) === mesh) this.registry.unregister(DepthMesh);
			},
			() => mesh?.removeFromParent(),
			() => mesh?.disposeResources(),
			() => {
				if (textures && this.registry?.get(DepthTextures) === textures) this.registry.unregister(DepthTextures);
			},
			() => textures?.dispose(),
			() => pass?.dispose()
		];
		for (const cleanup of cleanups) try {
			cleanup();
		} catch (error) {
			firstError ??= error;
		}
		this.gpuDepthConverter = void 0;
		this.registry = void 0;
		this.requestedSecondaryViews = false;
		this.requestedDepth = false;
		this.view.length = 0;
		this.cpuDepthData.length = 0;
		this.gpuDepthData.length = 0;
		this.depthArray.length = 0;
		this.depthDataFormat = void 0;
		this.depthProjectionMatrices.length = 0;
		this.depthProjectionInverseMatrices.length = 0;
		this.depthViewMatrices.length = 0;
		this.depthViewProjectionMatrices.length = 0;
		this.depthCameraPositions.length = 0;
		this.depthCameraRotations.length = 0;
		this.normDepthBufferFromNormViewMatrices.length = 0;
		this.depthClients.clear();
		this.occludableShaders.clear();
		OcclusionUtils.setWebGPUMaterialHandler(void 0);
		if (firstError !== void 0) throw firstError;
	}
};
//#endregion
//#region src/interaction/reticle/ReticleShader.ts
/**
* Shader for the Reticle UI component.
*
* This shader renders a dynamic, anti-aliased circle with a dark outer border
* that provides visual feedback for user interaction. Its translucent inner
* fill smoothly turns opaque in the pressed state while the ring keeps its
* proportions.
* The anti-aliasing is achieved using screen-space derivatives (fwidth) to
* ensure crisp edges at any resolution or distance.
*/
const ReticleShader = {
	name: "ReticleShader",
	uniforms: {
		uColor: { value: new THREE.Color().setHex(16777215) },
		uPressed: { value: 0 }
	},
	vertexShader: `
  varying vec2 vTexCoord;

  void main() {
    vTexCoord = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    // Makes the position slightly closer to avoid z fighting.
    gl_Position.z -= 0.1;
  }
`,
	fragmentShader: `
  precision mediump float;

  uniform sampler2D uDepthTexture;
  uniform vec3 uColor;
  uniform float uPressed;

  varying vec2 vTexCoord;

  const float RETICLE_GRADIENT_START_RATIO = ${glslFloat(RETICLE_GRADIENT_START_RATIO)};

  void main(void) {
    // Distance from center of quad.
    highp float dist = distance(vTexCoord, vec2(0.5f, 0.5f));

    // Get the rate of change of dist on x and y.
    highp vec2 dist_grad = vec2(dFdx(dist), dFdy(dist));
    highp float grad_magnitude = length(dist_grad);
    highp float antialias_dist = max(grad_magnitude, 0.001f);

    // Outer radius is 0.5, but we want to bring it in a few pixels so we have room
    // for a gradient outward to anti-alias the circle.
    // These "few pixels" are determined by our derivative calculation above.
    highp float outerradius = 0.5f - antialias_dist;
    highp float delta_to_outer = dist - outerradius;
    highp float clamped_outer_delta = clamp(delta_to_outer, 0.0f, antialias_dist);
    highp float outer_alpha = 1.0f - (clamped_outer_delta / antialias_dist);

    // #FFFFFF = (1,1,1)
    // #FFFFFF with 0.5 alpha = (((1,1,1) * 0.5), 0.5)
    vec4 inner_base_color = vec4(0.5 * uColor, 0.5);
    vec4 pressed_inner_color = vec4(uColor, 1.0);
    // #505050 = (0.077,0.077,0.077)
    // #505050 with 0.7 alpha = (((0.077,0.077,0.077)*0.7), 0.7)
    const vec4 inner_gradient_color = vec4(0.054, 0.054, 0.054, 1.0);
    const vec4 outer_ring_color = vec4(0.077, 0.077, 0.077, 1.0);
    // 0.5 - stoke_width (0.75dp = 0.04 approx)
    const float gradient_end = 0.46;
    const float gradient_start = gradient_end * RETICLE_GRADIENT_START_RATIO;

    vec4 inner_color = mix(inner_base_color, pressed_inner_color, uPressed);
    vec4 gradient_color =
            mix(inner_color, inner_gradient_color,
                    smoothstep(gradient_start, gradient_end, dist));
    vec4 final_color =
            mix(gradient_color, outer_ring_color, step(gradient_end, dist));
    gl_FragColor = final_color * outer_alpha;
    // Converts to straight alpha.
    gl_FragColor.rgb = gl_FragColor.rgb / max(gl_FragColor.a, 0.001);
  }
`
};
//#endregion
//#region src/interaction/reticle/Reticle.ts
const HOVER_RING_BRIGHTNESS = .4;
const HOVER_RING_OPACITY = .7;
const RETICLE_RENDER_ORDER = 2e9;
/** Scale of a fully pressed reticle relative to its unpressed size. */
const PRESSED_SCALE = .7;
/**
* Change in distance scale per meter from REFERENCE_DISTANCE.
*/
const DISTANCE_SCALE_RATE = .5;
/** Distance from the viewer, in meters, where the distance scale is 1. */
const REFERENCE_DISTANCE = 1;
/**
* Default outer radius of the reticle in meters at REFERENCE_DISTANCE, before
* it scales with distance.
*/
const DEFAULT_RETICLE_OUTER_RADIUS = .012;
/**
* A 3D visual marker used to indicate a user's aim or interaction
* point in an XR scene. It orients itself to surfaces it intersects with and
* provides visual feedback for states like "pressed".
*/
var Reticle = class extends THREE.Mesh {
	/**
	* Creates an instance of Reticle.
	* @param innerRadius - Inner radius of the reticle ring geometry.
	* @param outerRadius - Outer radius of the reticle ring geometry.
	* @param depthTest - Determines if the reticle should be occluded by other
	* objects. Defaults to `false` to ensure it is always visible.
	*/
	constructor(innerRadius = 0, outerRadius = DEFAULT_RETICLE_OUTER_RADIUS, depthTest = false) {
		const uniforms = {
			uColor: { value: new THREE.Color(16777215) },
			uPressed: { value: 0 }
		};
		super(new THREE.RingGeometry(innerRadius, outerRadius, 32), new THREE.ShaderMaterial({
			uniforms,
			vertexShader: ReticleShader.vertexShader,
			fragmentShader: ReticleShader.fragmentShader,
			transparent: true,
			depthTest,
			depthWrite: false
		}));
		this.name = "Reticle";
		this.editorIcon = "target";
		this.direction = new THREE.Vector3();
		this.renderOrder = RETICLE_RENDER_ORDER;
		this.originalNormal = new THREE.Vector3(0, 0, 1);
		this.newRotation = new THREE.Quaternion();
		this.objectRotation = new THREE.Quaternion();
		this.normalVector = new THREE.Vector3();
		this.worldPosition = new THREE.Vector3();
		this.pressedScale = 1;
		this.distanceScale = 1;
		this.uniforms = uniforms;
		this.depthTestEnabled = depthTest;
		this.rotationSmoothing = .8;
		this.offset = .001;
		this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(outerRadius, outerRadius * 1.15, 32), new THREE.MeshBasicMaterial({
			color: getHoverRingColor(this.getColor()),
			depthTest,
			depthWrite: false,
			transparent: true,
			opacity: HOVER_RING_OPACITY
		}));
		this.hoverRing.position.z = this.offset;
		this.hoverRing.renderOrder = this.renderOrder;
		this.hoverRing.visible = false;
		this.hoverRing.raycast = () => {};
		this.add(this.hoverRing);
	}
	/**
	* Replaces the reticle's primary material (e.g. with a WebGPU NodeMaterial)
	* and registers a callback to synchronize uniform changes.
	*/
	setCustomMaterial(material, syncUniforms) {
		this.material.dispose();
		this.material = material;
		this.syncUniforms = syncUniforms;
		this.syncUniforms?.();
	}
	/**
	* Orients the reticle to be flush with a surface, based on the surface
	* normal. It smoothly interpolates the rotation for a polished visual effect.
	* @param normal - The world-space normal of the surface.
	*/
	setRotationFromNormalVector(normal) {
		this.normalVector.copy(normal).normalize();
		this.newRotation.setFromUnitVectors(this.originalNormal, this.normalVector);
		this.quaternion.slerp(this.newRotation, 1 - this.rotationSmoothing);
	}
	/**
	* Updates the reticle's complete pose (position and rotation) from a
	* raycaster intersection object.
	* @param intersection - The intersection data from a raycast.
	*/
	setPoseFromIntersection(intersection) {
		if (!intersection || !intersection.normal) return;
		this.intersection = intersection;
		this.position.copy(intersection.point);
		intersection.object.getWorldQuaternion(this.objectRotation);
		this.normalVector.copy(intersection.normal).applyQuaternion(this.objectRotation);
		this.setRotationFromNormalVector(this.normalVector);
	}
	/**
	* Sets the color of the reticle via its shader uniform.
	* @param color - The color to apply.
	*/
	setColor(color) {
		this.uniforms.uColor.value.set(color);
		this.hoverRing.material.color.copy(getHoverRingColor(this.uniforms.uColor.value));
		this.syncUniforms?.();
	}
	/**
	* Gets the current color of the reticle.
	* @returns The current color from the shader uniform.
	*/
	getColor() {
		return this.uniforms.uColor.value;
	}
	/**
	* Sets the visual state of the reticle to "pressed" or "unpressed".
	* This provides visual feedback to the user during interaction.
	* @param pressed - True to show the pressed state, false otherwise.
	*/
	setPressed(pressed) {
		this.uniforms.uPressed.value = pressed ? 1 : 0;
		this.syncUniforms?.();
		this.pressedScale = pressed ? PRESSED_SCALE : 1;
		this.updateScale();
	}
	/**
	* Sets the pressed state as a continuous value for smooth animations.
	* @param pressedAmount - A value from 0.0 (unpressed) to 1.0 (fully
	* pressed).
	*/
	setPressedAmount(pressedAmount) {
		this.uniforms.uPressed.value = pressedAmount;
		this.syncUniforms?.();
		this.pressedScale = lerp(1, PRESSED_SCALE, pressedAmount);
		this.updateScale();
	}
	/**
	* Scales the reticle with its distance from the viewer so it stays legible
	* far away without covering nearby UI. The scale is 1 at 1 meter and
	* changes by 0.5 per meter, multiplied by the pressed scale.
	* @param cameraWorldPosition - The viewer's world-space position.
	*/
	updateDistanceScale(cameraWorldPosition) {
		this.worldPosition.copy(this.position);
		if (this.parent) this.worldPosition.applyMatrix4(this.parent.matrixWorld);
		const distance = this.worldPosition.distanceTo(cameraWorldPosition);
		this.distanceScale = 1 + DISTANCE_SCALE_RATE * (distance - REFERENCE_DISTANCE);
		this.updateScale();
	}
	/** Returns the reticle to its base size, keeping the pressed scale. */
	resetDistanceScale() {
		this.distanceScale = 1;
		this.updateScale();
	}
	/**
	* Shows a ring around the reticle while it hovers over an interactable
	* object.
	*/
	setHovering(hovering) {
		this.hoverRing.visible = hovering;
	}
	/** Releases the GPU resources owned by this Reticle. */
	dispose() {
		this.removeFromParent();
		this.geometry.dispose();
		this.material.dispose();
		this.hoverRing.geometry.dispose();
		this.hoverRing.material.dispose();
		this.intersection = void 0;
		this.targetObject = void 0;
		super.dispose();
	}
	updateScale() {
		this.scale.setScalar(this.distanceScale * this.pressedScale);
	}
	/**
	* Overrides the default raycast method to make the reticle ignored by
	* raycasters.
	*/
	raycast() {}
};
function getHoverRingColor(color) {
	return color.clone().multiplyScalar(HOVER_RING_BRIGHTNESS);
}
//#endregion
//#region src/input/components/ControllerRayVisual.ts
var ControllerRayVisual = class extends THREE.Line {
	constructor() {
		const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
		super(geometry);
		this.scale.z = 5;
	}
	raycast() {}
};
//#endregion
//#region src/input/GamepadBindings.ts
const STORAGE_KEY = "xrblocks:simulator:gamepad-bindings:v1";
const DEFAULT_BINDINGS = {
	select: 0,
	cycleHandPoseLeft: 14,
	cycleHandPoseRight: 15,
	cycleSimulatorMode: 3,
	toggleUI: 5,
	toggleHand: 4,
	moveUp: 6,
	moveDown: 7,
	openSettings: 9
};
/**
* Manages gamepad button-to-action mappings with localStorage persistence.
* One button per action — assigning a button removes it from any previous action.
*/
var GamepadBindings = class {
	constructor() {
		this.bindings = { ...DEFAULT_BINDINGS };
		this.load();
	}
	getBinding(action) {
		return this.bindings[action];
	}
	getAllBindings() {
		return { ...this.bindings };
	}
	setBinding(action, buttonIndex) {
		if (action === "openSettings") return;
		if (buttonIndex === this.bindings.openSettings) return;
		for (const key of Object.keys(this.bindings)) if (key !== action && key !== "openSettings" && this.bindings[key] === buttonIndex) this.bindings[key] = -1;
		this.bindings[action] = buttonIndex;
		this.save();
	}
	resetDefaults() {
		this.bindings = { ...DEFAULT_BINDINGS };
		this.save();
	}
	load() {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			if (!raw) return;
			const parsed = JSON.parse(raw);
			if (parsed?.version !== 1 || typeof parsed.bindings !== "object") return;
			for (const key of Object.keys(DEFAULT_BINDINGS)) if (typeof parsed.bindings[key] === "number") this.bindings[key] = parsed.bindings[key];
		} catch {}
	}
	save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({
				version: 1,
				bindings: this.bindings
			}));
		} catch {}
	}
};
//#endregion
//#region src/input/GamepadController.ts
const DEADZONE = .15;
/**
* Simulates an XR controller using a connected gamepad (Xbox/PS).
* The controller ray always points forward from the camera center,
* similar to GazeController but with button-driven selection.
*/
var GamepadController = class GamepadController extends Script {
	static {
		this.dependencies = { camera: THREE.Camera };
	}
	constructor() {
		super();
		this.type = "GamepadController";
		this.name = "Gamepad Controller";
		this.userData = {
			id: 4,
			connected: false,
			selected: false
		};
		this.bindings = new GamepadBindings();
		this.hasShownToast = false;
		this.menuActive = false;
		this._prevButtons = [];
		this._risingEdges = [];
		this._captureCallback = null;
	}
	init({ camera }) {
		this.camera = camera;
	}
	/**
	* Enters capture mode — the next button press will invoke the callback
	* instead of triggering normal actions, then exit capture mode.
	*/
	captureNextButtonPress(callback) {
		this._captureCallback = callback;
	}
	cancelCapture() {
		this._captureCallback = null;
	}
	get captureActive() {
		return this._captureCallback !== null;
	}
	updatePose() {
		if (this.camera) {
			this.position.copy(this.camera.position);
			this.quaternion.copy(this.camera.quaternion);
			this.updateMatrixWorld();
		}
	}
	update() {
		super.update();
		const gp = this._pollGamepad();
		if (gp && !this.userData.connected) {
			this.activeGamepad = gp;
			this.gamepad = gp;
			this.dispatchEvent({
				type: "connected",
				target: this
			});
		} else if (!gp && this.userData.connected) {
			this._onDisconnect();
			return;
		}
		if (!gp || !this.userData.connected) return;
		this.activeGamepad = gp;
		for (let i = 0; i < gp.buttons.length; i++) {
			const down = gp.buttons[i]?.pressed ?? false;
			const wasDown = this._prevButtons[i] ?? false;
			this._risingEdges[i] = down && !wasDown;
		}
		this.updatePose();
		if (this._captureCallback) {
			for (let i = 0; i < gp.buttons.length; i++) if (this._risingEdges[i]) {
				const cb = this._captureCallback;
				this._captureCallback = null;
				cb(i);
				this._updatePrevButtons(gp);
				return;
			}
		}
		if (!this.menuActive) {
			const selectBtn = this.bindings.getBinding("select");
			const selectDown = gp.buttons[selectBtn]?.pressed ?? false;
			const selectWas = this._prevButtons[selectBtn] ?? false;
			if (selectDown && !selectWas) this.callSelectStart();
			if (!selectDown && selectWas) this.callSelectEnd();
		}
		this._updatePrevButtons(gp);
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
	/**
	* Returns the axes of the active gamepad with deadzone applied.
	* [leftX, leftY, rightX, rightY]
	*/
	getAxes() {
		const gp = this.activeGamepad;
		if (!gp) return [
			0,
			0,
			0,
			0
		];
		return [
			GamepadController.applyDeadzone(gp.axes[0] ?? 0),
			GamepadController.applyDeadzone(gp.axes[1] ?? 0),
			GamepadController.applyDeadzone(gp.axes[2] ?? 0),
			GamepadController.applyDeadzone(gp.axes[3] ?? 0)
		];
	}
	static applyDeadzone(value) {
		if (!Number.isFinite(value)) return 0;
		if (Math.abs(value) < DEADZONE) return 0;
		return Math.sign(value) * ((Math.abs(value) - DEADZONE) / .85);
	}
	/**
	* Returns the analog value (0..1) of the given button index, or 0 if
	* unbound or no gamepad. Useful for triggers (which expose .value).
	*/
	getButtonValue(index) {
		if (index < 0) return 0;
		return this.activeGamepad?.buttons[index]?.value ?? 0;
	}
	/**
	* Returns the analog values of the left and right triggers (LT, RT) on a
	* standard-mapped gamepad, in [0, 1]. Returns [0, 0] when no gamepad.
	*/
	getTriggers() {
		const gp = this.activeGamepad;
		if (!gp) return [0, 0];
		return [gp.buttons[6]?.value ?? 0, gp.buttons[7]?.value ?? 0];
	}
	/**
	* Returns true if the given button index had a rising edge this frame.
	* Safe to call from any update order — uses pre-computed edges.
	*/
	isButtonJustPressed(buttonIndex) {
		return this._risingEdges[buttonIndex] ?? false;
	}
	_updatePrevButtons(gp) {
		for (let i = 0; i < gp.buttons.length; i++) this._prevButtons[i] = gp.buttons[i]?.pressed ?? false;
	}
	_pollGamepad() {
		const gamepads = navigator.getGamepads?.();
		if (!gamepads) return null;
		for (const pad of gamepads) if (pad && pad.connected && pad.mapping === "standard") return pad;
		return null;
	}
	_onDisconnect() {
		if (this.userData.selected) this.callSelectEnd();
		this._prevButtons = [];
		this._captureCallback = null;
		this.activeGamepad = null;
		this.dispatchEvent({
			type: "disconnected",
			target: this
		});
	}
};
//#endregion
//#region src/input/GazeController.ts
/**
* Supplies a camera-aligned gaze ray for XR interactions. Interaction owns
* target resolution and dwell selection.
* WebXR Eye Tracking is not yet available. This API simulates a reticle
* at the center of the field of view for simulating gaze-based interaction.
*/
var GazeController = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.userData = {
			connected: false,
			id: 2,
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
	/**
	* Syncs the controller with the camera before Input samples its ray.
	*/
	updatePose() {
		this.position.copy(this.camera.position);
		this.quaternion.copy(this.camera.quaternion);
		this.updateMatrixWorld();
	}
	/**
	* Connects the gaze controller to the input system.
	*/
	connect() {
		this.dispatchEvent({
			type: "connected",
			target: this
		});
	}
	/**
	* Disconnects the gaze controller from the input system.
	*/
	disconnect() {
		this.dispatchEvent({
			type: "disconnected",
			target: this
		});
	}
};
//#endregion
//#region src/input/headGestures/HeadGestureRecognition.ts
var HeadGestureRecognition = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.samples = [];
		this.latchedGestures = /* @__PURE__ */ new Set();
		this.lastEvaluation = -Infinity;
		this.latestTimestamp = -Infinity;
		this.pendingRecognition = false;
		this.generation = 0;
	}
	static {
		this.dependencies = {
			camera: THREE.Camera,
			options: HeadGestureRecognitionOptions
		};
	}
	async init({ camera, options }) {
		this.camera = camera;
		this.options = options;
		await this.options.gestureRecognizer.init?.();
	}
	update(time = performance.now()) {
		if (!this.options.enabled) return;
		const timestamp = Number.isFinite(time) ? time : performance.now();
		this.latestTimestamp = timestamp;
		const sample = this.captureSample(timestamp);
		const previous = this.samples.at(-1);
		if (previous && this.isDiscontinuity(previous, sample)) this.resetRecognitionState();
		this.samples.push(sample);
		this.pruneSamples(timestamp);
		if (timestamp - (this.samples[0]?.timestamp ?? timestamp) < this.options.warmupDurationMs) return;
		if (timestamp - this.lastEvaluation < this.options.updateIntervalMs || this.pendingRecognition) return;
		this.lastEvaluation = timestamp;
		this.evaluate({ samples: this.samples.slice() }, timestamp);
	}
	captureSample(timestamp) {
		return {
			timestamp,
			position: this.camera.getWorldPosition(new THREE.Vector3()),
			orientation: this.camera.getWorldQuaternion(new THREE.Quaternion())
		};
	}
	isDiscontinuity(previous, next) {
		return next.timestamp - previous.timestamp > this.options.maximumSampleGapMs || previous.orientation.angleTo(next.orientation) > this.options.maximumSampleAngleRadians;
	}
	pruneSamples(timestamp) {
		const oldestTimestamp = timestamp - this.options.historyDurationMs;
		let firstRetained = 0;
		while (firstRetained < this.samples.length && this.samples[firstRetained].timestamp < oldestTimestamp) firstRetained++;
		if (firstRetained > 0) this.samples.splice(0, firstRetained);
	}
	evaluate(context, requestedAt) {
		const generation = this.generation;
		let result;
		try {
			result = this.options.gestureRecognizer.recognize(context);
		} catch (error) {
			console.error("HeadGestureRecognition recognizer failed:", error);
			return;
		}
		if (result instanceof Promise) {
			this.pendingRecognition = true;
			result.then((scores) => {
				if (generation === this.generation && this.latestTimestamp - requestedAt <= this.options.historyDurationMs) this.emitFromScores(scores);
			}).catch((error) => {
				console.error("HeadGestureRecognition recognizer failed:", error);
			}).finally(() => {
				if (generation === this.generation) this.pendingRecognition = false;
			});
			return;
		}
		this.emitFromScores(result);
	}
	emitFromScores(scores) {
		for (const [name, config] of Object.entries(this.options.gestures)) {
			if (!config.enabled) {
				this.latchedGestures.delete(name);
				continue;
			}
			const result = scores[name];
			const confidence = THREE.MathUtils.clamp(result?.confidence ?? 0, 0, 1);
			if (this.latchedGestures.has(name)) {
				if (confidence <= this.options.releaseConfidence) this.latchedGestures.delete(name);
				continue;
			}
			if (result && confidence >= this.options.minimumConfidence) {
				this.latchedGestures.add(name);
				this.emitGesture({
					name,
					confidence,
					data: result.data
				});
			}
		}
	}
	emitGesture(detail) {
		this.dispatchEvent({
			type: "gesture",
			detail,
			target: this
		});
	}
	resetRecognitionState() {
		this.samples.length = 0;
		this.latchedGestures.clear();
		this.lastEvaluation = -Infinity;
		this.generation++;
		this.pendingRecognition = false;
	}
	dispose() {
		this.resetRecognitionState();
		this.options.gestureRecognizer.dispose?.();
	}
};
//#endregion
//#region src/input/MouseController.ts
/**
* Simulates an XR controller using the mouse for desktop
* environments. This class translates 2D mouse movements on the screen into a
* 3D ray in the scene, allowing for point-and-click interactions in a
* non-immersive context. It functions as a virtual controller that is always
* aligned with the user's pointer.
*/
var MouseController = class extends Script {
	static {
		this.dependencies = { camera: THREE.Camera };
	}
	constructor() {
		super();
		this.type = "MouseController";
		this.name = "Mouse Controller";
		this.editorIcon = "mouse";
		this.userData = {
			id: 3,
			connected: false,
			selected: false
		};
		this.raycaster = new THREE.Raycaster();
		this.forwardVector = new THREE.Vector3(0, 0, -1);
		this.lastNormalizedMouse = new THREE.Vector2(0, 0);
	}
	/**
	* Initialize the MouseController
	*/
	init({ camera }) {
		this.camera = camera;
	}
	/** Updates the mouse position/rotation using camera state. */
	updatePose() {
		if (this.camera === void 0) return;
		this.position.copy(this.camera.position);
		this.raycaster.setFromCamera(this.lastNormalizedMouse, this.camera);
		const rayDirection = this.raycaster.ray.direction;
		this.quaternion.setFromUnitVectors(this.forwardVector, rayDirection);
		this.updateMatrixWorld();
	}
	/**
	* The main update loop, called every frame.
	* If connected, it syncs the controller's origin point with the camera's
	* position.
	*/
	update() {
		super.update();
		if (!this.userData.connected) return;
		this.updatePose();
	}
	/**
	* Updates the controller's transform based on the mouse's position on the
	* screen. This method sets both the position and rotation, ensuring the
	* object has a valid world matrix for raycasting.
	* @param event - The mouse event containing clientX and clientY coordinates.
	*/
	updateMousePositionFromEvent(event) {
		if (this.camera === void 0) return;
		this.lastNormalizedMouse.x = event.clientX / window.innerWidth * 2 - 1;
		this.lastNormalizedMouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
		this.updatePose();
	}
	/**
	* Dispatches a 'selectstart' event, simulating the start of a controller
	* press (e.g., mouse down).
	*/
	callSelectStart() {
		this.dispatchEvent({
			type: "selectstart",
			target: this
		});
	}
	/**
	* Dispatches a 'selectend' event, simulating the end of a controller press
	* (e.g., mouse up).
	*/
	callSelectEnd() {
		this.dispatchEvent({
			type: "selectend",
			target: this
		});
	}
	/**
	* "Connects" the virtual controller, notifying the input system that it is
	* active.
	*/
	connect() {
		this.dispatchEvent({
			type: "connected",
			target: this
		});
	}
	/**
	* "Disconnects" the virtual controller.
	*/
	disconnect() {
		this.dispatchEvent({
			type: "disconnected",
			target: this
		});
	}
};
//#endregion
//#region src/input/PinchFilter.ts
var PinchFilter = class {
	constructor(handleEventFn) {
		this.handleEventFn = handleEventFn;
		this.forwardingListeners = /* @__PURE__ */ new Map();
	}
	getOrCreateForwardingListener(type) {
		let listener = this.forwardingListeners.get(type);
		if (!listener) {
			listener = (event) => {
				this.handleEventFn(event);
			};
			this.forwardingListeners.set(type, listener);
		}
		return listener;
	}
	setupController(controller, activeEventTypes) {
		for (const type of activeEventTypes) {
			const forwarder = this.getOrCreateForwardingListener(type);
			controller.addEventListener(type, forwarder);
		}
	}
	setupControllerForType(controller, type) {
		const forwarder = this.getOrCreateForwardingListener(type);
		controller.addEventListener(type, forwarder);
	}
	removeControllerForType(controller, type) {
		const forwarder = this.forwardingListeners.get(type);
		if (forwarder) controller.removeEventListener(type, forwarder);
	}
	dispose(controllers) {
		for (const [type, forwarder] of this.forwardingListeners.entries()) for (const controller of controllers) controller.removeEventListener(type, forwarder);
		this.forwardingListeners.clear();
	}
	isHandInputSource(controller) {
		const inputSource = controller.inputSource;
		return inputSource?.targetRayMode === "tracked-pointer" && (inputSource.hand != null || inputSource.profiles?.includes("generic-hand-select") === true);
	}
	shouldFilterEvent(event) {
		const controller = event.target;
		if (event.type === "selectstart" || event.type === "selectend" || event.type === "select") {
			if (controller.gamepad?.buttons[0] !== void 0 && this.isHandInputSource(controller) && !event.isCustom) return true;
		}
		return false;
	}
	updateController(controller) {
		if (controller.gamepad && controller.gamepad.buttons[0] !== void 0 && this.isHandInputSource(controller)) {
			const isPinching = controller.gamepad.buttons[0].value >= 1;
			const wasPinching = controller.userData.selected === true;
			if (isPinching && !wasPinching) {
				controller.userData.selected = true;
				this.handleEventFn({
					type: "selectstart",
					target: controller,
					data: controller.inputSource,
					isCustom: true
				});
			} else if (!isPinching && wasPinching) {
				controller.userData.selected = false;
				this.handleEventFn({
					type: "select",
					target: controller,
					data: controller.inputSource,
					isCustom: true
				});
				this.handleEventFn({
					type: "selectend",
					target: controller,
					data: controller.inputSource,
					isCustom: true
				});
			}
		}
	}
};
//#endregion
//#region src/input/Input.ts
const NUM_CONTROLLER_SLOTS = 4;
var ActiveControllers = class extends THREE.Group {
	constructor(..._args) {
		super(..._args);
		this.type = "ActiveControllers";
		this.name = "Active Controllers";
	}
};
var Reticles = class extends THREE.Group {
	constructor(..._args2) {
		super(..._args2);
		this.type = "Reticles";
		this.name = "Reticles";
	}
};
/**
* Holds physical input sources and samples their current state each frame.
*/
var Input = class {
	constructor() {
		this.controllers = [];
		this.controllerGrips = [];
		this.hands = [];
		this.controllerHands = [];
		this.placeholderHands = [];
		this.pivotsEnabled = false;
		this.gazeController = new GazeController();
		this.mouseController = new MouseController();
		this.gamepadController = new GamepadController();
		this.builtInControllers = /* @__PURE__ */ new Set([
			this.gazeController,
			this.mouseController,
			this.gamepadController
		]);
		this.addonControllers = /* @__PURE__ */ new Set();
		this.removingControllers = /* @__PURE__ */ new Map();
		this.nextControllerId = 0;
		this.controllersEnabled = true;
		this.listeners = /* @__PURE__ */ new Map();
		this.dispatchControllerEvent = (event) => this.dispatchEvent(event);
		this.pinchFilter = new PinchFilter(this.dispatchControllerEvent);
		this.releasedControllers = /* @__PURE__ */ new Set();
		this.nativeSelectControllers = /* @__PURE__ */ new Set();
		this.disconnectedTransientPointerControllers = /* @__PURE__ */ new Map();
		this.keyDownListeners = /* @__PURE__ */ new Set();
		this.keyUpListeners = /* @__PURE__ */ new Set();
		this.activeControllers = new ActiveControllers();
		this.reticles = new Reticles();
		this.ownedReticles = new Set(this.gazeController.reticle ? [this.gazeController.reticle] : []);
		this.handMeshVisualHandles = /* @__PURE__ */ new Set();
		this.handModelCleanups = [];
		this.raySourceInputs = [];
		this.raySourceSlots = /* @__PURE__ */ new Map();
		this.directTouchInputs = [];
		this.directTouchSlots = [];
		this.interactionFrame = {
			raySources: this.raySourceInputs,
			directTouches: this.directTouchInputs
		};
		this.captureNativeSelectEvent = (event) => {
			if (event.type === "selectstart") this.nativeSelectControllers.delete(event.target);
			else if (event.type === "select" && !event.isCustom) this.nativeSelectControllers.add(event.target);
		};
	}
	/**
	* Initializes physical input sources. Only called by Core.
	*/
	init({ systemsGroup, options, renderer }) {
		systemsGroup.add(this.activeControllers, this.reticles);
		this.controllersEnabled = options.controllers.enabled;
		this.options = options;
		if (options.headGestures.enabled) {
			this.headGestures = new HeadGestureRecognition();
			systemsGroup.add(this.headGestures);
		}
		if (!options.controllers.enabled) return;
		const controllers = this.controllers;
		const controllerGrips = this.controllerGrips;
		for (let i = 0; i < NUM_CONTROLLER_SLOTS; ++i) {
			controllers.push(renderer.xr.getController(i));
			controllers[i].userData.id = i;
			this.builtInControllers.add(controllers[i]);
			this.activeControllers.add(this.controllers[i]);
		}
		this.gazeController.userData.id = controllers.length;
		controllers.push(this.gazeController);
		this.mouseController.userData.id = controllers.length;
		controllers.push(this.mouseController);
		this.activeControllers.add(this.mouseController);
		this.gamepadController.userData.id = controllers.length;
		controllers.push(this.gamepadController);
		this.activeControllers.add(this.gamepadController);
		if (options.controllers.enabled) {
			if (options.controllers.visualization) {
				const controllerModelFactory = new XRControllerModelFactory();
				for (let i = 0; i < NUM_CONTROLLER_SLOTS; ++i) {
					controllerGrips.push(renderer.xr.getControllerGrip(i));
					controllerGrips[i].add(controllerModelFactory.createControllerModel(controllerGrips[i]));
					this.activeControllers.add(controllerGrips[i]);
				}
			}
			if (options.hands.enabled) {
				for (let i = 0; i < 2; ++i) {
					const placeholder = Object.assign(new THREE.Group(), {
						joints: {},
						inputState: { pinching: false }
					});
					placeholder.visible = false;
					this.placeholderHands.push(placeholder);
					this.hands.push(placeholder);
				}
				for (let i = 0; i < NUM_CONTROLLER_SLOTS; ++i) {
					const hand = renderer.xr.getHand(i);
					this.controllerHands.push(hand);
					this.activeControllers.add(hand);
				}
				if (options.hands.visualization && options.hands.visualizeMeshes) {
					console.log("Visualize hand meshes.");
					const meshOptions = options.hands.mesh;
					const useStylizedMesh = meshOptions.style === "outline";
					let handVisualsDisposed = false;
					const handVisualByModel = /* @__PURE__ */ new Map();
					const handSpaceByModel = /* @__PURE__ */ new Map();
					const connectedSpaces = /* @__PURE__ */ new Set();
					const handModelFactory = new XRHandModelFactory(null, (object) => {
						const handModel = object.parent;
						const expectedSpace = handModel ? handSpaceByModel.get(handModel) : void 0;
						if (handVisualsDisposed || !handModel || !expectedSpace || handModel.parent !== expectedSpace || !connectedSpaces.has(expectedSpace)) {
							object.removeFromParent();
							return;
						}
						for (const child of [...handModel.children]) if (child !== object) child.removeFromParent();
						if (!useStylizedMesh) return;
						const existing = handVisualByModel.get(handModel);
						if (existing) {
							existing.dispose();
							this.handMeshVisualHandles.delete(existing);
						}
						const handle = applyStylizedHandAppearance(object, meshOptions, this.handMaterialFactory);
						if (handle) {
							handVisualByModel.set(handModel, handle);
							this.handMeshVisualHandles.add(handle);
						}
					});
					if (meshOptions.profilePath) handModelFactory.setPath(meshOptions.profilePath);
					this.handModelCleanups.push(() => {
						handVisualsDisposed = true;
					});
					const visualHandSpaces = [...this.controllerHands];
					if (useStylizedMesh) for (const placeholder of this.placeholderHands) {
						this.activeControllers.add(placeholder);
						visualHandSpaces.push(placeholder);
					}
					for (const handSpace of visualHandSpaces) {
						const onConnected = (event) => {
							if (event.data?.hand) connectedSpaces.add(handSpace);
						};
						handSpace.addEventListener("connected", onConnected);
						const handModel = handModelFactory.createHandModel(handSpace, "mesh");
						handModel.xb = {
							...handModel.xb,
							pointerEvents: "none"
						};
						handSpaceByModel.set(handModel, handSpace);
						handSpace.add(handModel);
						const onDisconnected = () => {
							connectedSpaces.delete(handSpace);
							const handle = handVisualByModel.get(handModel);
							if (handle) {
								handle.dispose();
								this.handMeshVisualHandles.delete(handle);
								handVisualByModel.delete(handModel);
							}
						};
						handSpace.addEventListener("disconnected", onDisconnected);
						this.handModelCleanups.push(() => {
							handSpace.removeEventListener("connected", onConnected);
							handSpace.removeEventListener("disconnected", onDisconnected);
							onDisconnected();
							handModel.motionController = null;
							handModel.clear();
							handModel.removeFromParent();
							handSpaceByModel.delete(handModel);
						});
					}
				}
			}
		}
		if (options.controllers.visualizeRays) for (let i = 0; i < NUM_CONTROLLER_SLOTS; ++i) controllers[i].add(new ControllerRayVisual());
		for (const controller of controllers) this.setupNativeSelectTracking(controller);
		this.bindSelectStart(this.defaultOnSelectStart.bind(this));
		this.bindSelectEnd(this.defaultOnSelectEnd.bind(this));
		this.bindSqueezeStart(this.defaultOnSqueezeStart.bind(this));
		this.bindSqueezeEnd(this.defaultOnSqueezeEnd.bind(this));
		this.bindListener("connected", this.defaultOnConnected.bind(this));
		this.bindListener("disconnected", this.defaultOnDisconnected.bind(this));
	}
	/**
	* Retrieves the controller object by its ID.
	* @param id - The ID of the controller.
	* @returns The controller with the specified ID, or undefined after removal.
	*/
	get(id) {
		return this.controllers.find((controller) => controller.userData.id === id);
	}
	/**
	* Adds an object to both controllers by creating a new group and cloning it.
	* @param obj - The object to add to each controller.
	*/
	addObject(obj) {
		const group = new THREE.Group();
		group.add(obj);
		for (let i = 0; i < this.controllers.length; ++i) this.controllers[i].add(group.clone());
	}
	/**
	* Creates a pivot point for each hand, primarily used as a reference
	* point.
	*/
	enablePivots() {
		if (this.pivotsEnabled) return;
		this.pivotsEnabled = true;
		const pivot = new THREE.Mesh(new THREE.IcosahedronGeometry(.01, 3));
		pivot.name = "pivot";
		pivot.position.z = -.05;
		this.addObject(pivot);
	}
	/**
	* Adds reticles to the controllers and scene, with initial visibility set to
	* false.
	*/
	addReticles() {
		let id = 0;
		for (const controller of this.controllers) {
			if (controller.reticle == null) {
				controller.reticle = new Reticle();
				this.ownedReticles.add(controller.reticle);
				controller.reticle.name = "Reticle " + id;
				++id;
			}
			controller.reticle.visible = false;
			this.reticles.add(controller.reticle);
			if (this.reticleConfigurer && controller.reticle) this.reticleConfigurer(controller.reticle);
		}
	}
	/**
	* Sets a configuration callback for reticles (such as upgrading to WebGPU materials)
	* and immediately applies it to all existing reticles.
	*/
	setReticleConfigurer(configurer) {
		this.reticleConfigurer = configurer;
		const configured = /* @__PURE__ */ new Set();
		for (const reticle of this.ownedReticles) {
			configurer(reticle);
			configured.add(reticle);
		}
		for (const controller of this.controllers) if (controller.reticle && !configured.has(controller.reticle)) {
			configurer(controller.reticle);
			configured.add(controller.reticle);
		}
	}
	/**
	* Sets a material factory for stylized hand meshes (such as WebGPU TSL
	* `NodeMaterial`s). Must be registered before `Input.init()` creates hand
	* models, or before hand spaces connect.
	*/
	setHandMaterialFactory(factory) {
		this.handMaterialFactory = factory;
	}
	/**
	* Default action to handle the start of a selection, setting the selecting
	* state to true.
	*/
	defaultOnSelectStart(event) {
		const controller = event.target;
		controller.userData.selected = true;
	}
	/**
	* Default action to handle the end of a selection, setting the selecting
	* state to false.
	*/
	defaultOnSelectEnd(event) {
		const controller = event.target;
		controller.userData.selected = false;
		this.releasedControllers.add(controller);
	}
	defaultOnSqueezeStart(event) {
		const controller = event.target;
		controller.userData.squeezing = true;
		this.defaultOnSelectStart(event);
	}
	defaultOnSqueezeEnd(event) {
		const controller = event.target;
		controller.userData.squeezing = false;
		this.defaultOnSelectEnd(event);
	}
	defaultOnConnected(event) {
		const controller = event.target;
		controller.userData.connected = true;
		controller.gamepad = event.data?.gamepad;
		controller.inputSource = event.data;
		const handIndex = this.getHandIndex(event.data?.handedness);
		const hand = this.controllerHands[controller.userData.id];
		if (event.data?.hand && handIndex !== void 0 && hand) this.setHandAlias(handIndex, hand);
		if (event.data?.handedness !== "left" && this.leftController === controller) this.leftController = this.findConnectedController("left", controller);
		if (event.data?.handedness !== "right" && this.rightController === controller) this.rightController = this.findConnectedController("right", controller);
		switch (event.data?.handedness) {
			case "left":
				this.leftController = controller;
				break;
			case "right": this.rightController = controller;
		}
	}
	defaultOnDisconnected(event) {
		const controller = event.target;
		const inputSource = event.data ?? controller.inputSource;
		const wasSelected = controller.userData.selected === true;
		const shouldKeepTransientPointer = this.nativeSelectControllers.delete(controller) && (wasSelected || this.releasedControllers.has(controller)) && (event.data?.targetRayMode ?? controller.inputSource?.targetRayMode) === "transient-pointer";
		if (shouldKeepTransientPointer) {
			const lastIntersection = controller.userData.lastIntersection;
			this.disconnectedTransientPointerControllers.set(controller, {
				position: controller.getWorldPosition(new THREE.Vector3()),
				orientation: controller.getWorldQuaternion(new THREE.Quaternion()),
				sourceType: this.getRaySourceType(controller),
				sampled: false,
				...lastIntersection?.object && lastIntersection.point ? { intersection: {
					...lastIntersection,
					point: lastIntersection.point.clone(),
					...lastIntersection.uv ? { uv: lastIntersection.uv.clone() } : {},
					...lastIntersection.uv1 ? { uv1: lastIntersection.uv1.clone() } : {},
					...lastIntersection.normal ? { normal: lastIntersection.normal.clone() } : {},
					...lastIntersection.barycoord ? { barycoord: lastIntersection.barycoord.clone() } : {},
					...lastIntersection.pointOnLine ? { pointOnLine: lastIntersection.pointOnLine.clone() } : {}
				} } : {}
			});
		}
		controller.userData.connected = false;
		if (controller.userData.selected) {
			controller.userData.selected = false;
			this.dispatchEvent({
				type: "selectend",
				target: controller,
				data: event.data,
				isCustom: true
			});
		}
		if (controller.reticle) controller.reticle.visible = false;
		if (!shouldKeepTransientPointer) this.releasedControllers.delete(controller);
		delete controller?.gamepad;
		if (this.leftController === controller) this.leftController = this.findConnectedController("left", controller);
		if (this.rightController === controller) this.rightController = this.findConnectedController("right", controller);
		const handIndex = this.getHandIndex(inputSource?.handedness);
		const hand = this.controllerHands[controller.userData.id];
		if (inputSource?.hand && hand) {
			this.clearHandAliases(hand);
			if (handIndex !== void 0) {
				const replacement = this.findConnectedHand(handIndex, controller);
				if (replacement) this.setHandAlias(handIndex, replacement);
			}
		}
	}
	setupNativeSelectTracking(controller) {
		controller.addEventListener("selectstart", this.captureNativeSelectEvent);
		controller.addEventListener("select", this.captureNativeSelectEvent);
	}
	removeNativeSelectTracking(controller) {
		controller.removeEventListener("selectstart", this.captureNativeSelectEvent);
		controller.removeEventListener("select", this.captureNativeSelectEvent);
	}
	/**
	* Binds a listener to both controllers.
	* @param listenerName - Event name
	* @param listener - Function to call
	*/
	bindListener(listenerName, listener) {
		for (const controller of this.controllers) {
			this.setupNativeSelectTracking(controller);
			this.pinchFilter.setupControllerForType(controller, listenerName);
		}
		if (!this.listeners.has(listenerName)) this.listeners.set(listenerName, []);
		this.listeners.get(listenerName).push(listener);
	}
	unbindListener(listenerName, listener) {
		if (this.listeners.has(listenerName)) {
			const list = this.listeners.get(listenerName);
			const index = list.indexOf(listener);
			if (index !== -1) list.splice(index, 1);
			if (list.length === 0) for (const controller of this.controllers) this.pinchFilter.removeControllerForType(controller, listenerName);
		}
	}
	dispatchEvent(event) {
		const removal = this.removingControllers.get(event.target);
		if (removal && (event.type === "selectend" || event.type === "disconnected")) {
			if (removal.has(event.type)) return;
			removal.add(event.type);
		} else if (this.pinchFilter.shouldFilterEvent(event)) return;
		if (this.listeners.has(event.type)) for (const listener of this.listeners.get(event.type)) listener(event);
	}
	/**
	* Binds an event listener to handle 'selectstart' events for both
	* controllers.
	* @param event - The event listener function.
	*/
	bindSelectStart(event) {
		this.bindListener("selectstart", event);
	}
	/**
	* Binds an event listener to handle 'selectend' events for both controllers.
	* @param event - The event listener function.
	*/
	bindSelectEnd(event) {
		this.bindListener("selectend", event);
	}
	/**
	* Binds an event listener to handle 'select' events for both controllers.
	* @param event - The event listener function.
	*/
	bindSelect(event) {
		this.bindListener("select", event);
	}
	/**
	* Binds an event listener to handle 'squeezestart' events for both
	* controllers.
	* @param event - The event listener function.
	*/
	bindSqueezeStart(event) {
		this.bindListener("squeezestart", event);
	}
	/**
	* Binds an event listener to handle 'squeezeend' events for both controllers.
	* @param event - The event listener function.
	*/
	bindSqueezeEnd(event) {
		this.bindListener("squeezeend", event);
	}
	bindSqueeze(event) {
		this.bindListener("squeeze", event);
	}
	bindKeyDown(event) {
		if (this.keyDownListeners.has(event)) return;
		this.keyDownListeners.add(event);
		if (typeof window !== "undefined") window.addEventListener("keydown", event);
	}
	bindKeyUp(event) {
		if (this.keyUpListeners.has(event)) return;
		this.keyUpListeners.add(event);
		if (typeof window !== "undefined") window.addEventListener("keyup", event);
	}
	unbindKeyDown(event) {
		this.keyDownListeners.delete(event);
		if (typeof window !== "undefined") window.removeEventListener("keydown", event);
	}
	unbindKeyUp(event) {
		this.keyUpListeners.delete(event);
		if (typeof window !== "undefined") window.removeEventListener("keyup", event);
	}
	/** Samples current controller, button, and direct-touch state. */
	sampleSources() {
		for (const [controller, graceFrame] of this.disconnectedTransientPointerControllers) if (graceFrame.sampled) {
			this.disconnectedTransientPointerControllers.delete(controller);
			this.releasedControllers.delete(controller);
		} else graceFrame.sampled = true;
		if (this.controllersEnabled) for (const controller of this.controllers) {
			if (controller.userData.connected !== true) continue;
			controller.updatePose?.();
			this.pinchFilter.updateController(controller);
		}
		this.updateDirectTouchInputs();
	}
	/** Returns the complete physical source state sampled this frame. */
	getFrame() {
		this.raySourceInputs.length = 0;
		if (this.controllersEnabled) for (const controller of this.controllers) {
			const transientPointerGraceFrame = this.disconnectedTransientPointerControllers.get(controller);
			if (controller.userData.connected !== true && !transientPointerGraceFrame) continue;
			let input = this.raySourceSlots.get(controller);
			if (!input) {
				input = {
					controller,
					sourceType: this.getRaySourceType(controller),
					ray: new THREE.Ray(),
					selected: false,
					position: new THREE.Vector3(),
					orientation: new THREE.Quaternion()
				};
				this.raySourceSlots.set(controller, input);
			}
			const position = input.position;
			const orientation = input.orientation;
			if (transientPointerGraceFrame) {
				position.copy(transientPointerGraceFrame.position);
				orientation.copy(transientPointerGraceFrame.orientation);
			} else {
				controller.getWorldPosition(position);
				controller.getWorldQuaternion(orientation);
			}
			input.sourceType = transientPointerGraceFrame?.sourceType ?? this.getRaySourceType(controller);
			input.ray.origin.copy(position);
			input.ray.direction.set(0, 0, -1).applyQuaternion(orientation).normalize();
			if (transientPointerGraceFrame) input.intersections = transientPointerGraceFrame.intersection ? [transientPointerGraceFrame.intersection] : void 0;
			else {
				const lastIntersection = controller.userData.lastIntersection;
				input.intersections = lastIntersection && lastIntersection.object && lastIntersection.point ? [lastIntersection] : void 0;
			}
			input.selected = !transientPointerGraceFrame && controller.userData.selected === true;
			input.released = transientPointerGraceFrame ? this.releasedControllers.has(controller) : this.releasedControllers.delete(controller);
			this.raySourceInputs.push(input);
		}
		return this.interactionFrame;
	}
	getRaySourceType(controller) {
		if (controller === this.mouseController) return "mouse";
		if (controller === this.gazeController) return "gaze";
		if (controller.inputSource?.hand) return "hand-ray";
		return "controller-ray";
	}
	updateDirectTouchInputs() {
		this.directTouchInputs.length = 0;
		for (let handIndex = 0; handIndex < 2; handIndex++) {
			const hand = this.hands[handIndex];
			if (!hand) continue;
			const placeholderSlot = hand === this.placeholderHands[handIndex] ? handIndex : -1;
			const physicalSlot = this.controllerHands.indexOf(hand);
			const controllerSlot = placeholderSlot >= 0 ? placeholderSlot : physicalSlot >= 0 ? physicalSlot : handIndex;
			const controller = this.controllers[controllerSlot];
			const indexTip = hand?.joints?.["index-finger-tip"];
			if (!controller || !hand?.visible || !indexTip?.visible) continue;
			let input = this.directTouchSlots[controllerSlot];
			if (!input) {
				input = {
					controller,
					handIndex,
					point: new THREE.Vector3(),
					orientation: new THREE.Quaternion(),
					selected: false
				};
				this.directTouchSlots[controllerSlot] = input;
			}
			input.controller = controller;
			input.handIndex = handIndex;
			input.hand = hand.joints?.wrist;
			indexTip.getWorldPosition(input.point);
			controller.getWorldQuaternion(input.orientation);
			input.selected = controller.userData.selected === true;
			this.directTouchInputs.push(input);
		}
	}
	enableGazeController() {
		this.activeControllers.add(this.gazeController);
		this.gazeController.connect();
	}
	disableGazeController() {
		this.gazeController.disconnect();
		this.activeControllers.remove(this.gazeController);
	}
	registerController(controller) {
		if (this.controllers.includes(controller)) return;
		for (const existing of [...this.builtInControllers, ...this.controllers]) {
			const id = existing.userData.id;
			if (Number.isSafeInteger(id) && id >= 0) this.nextControllerId = Math.max(this.nextControllerId, id + 1);
		}
		controller.userData.id = this.nextControllerId++;
		this.controllers.push(controller);
		if (!this.builtInControllers.has(controller)) this.addonControllers.add(controller);
		if (!controller.reticle && this.options?.reticles.enabled) {
			controller.reticle = new Reticle();
			this.ownedReticles.add(controller.reticle);
		}
		if (controller.reticle) {
			controller.reticle.visible = false;
			this.reticles.add(controller.reticle);
			if (this.reticleConfigurer) this.reticleConfigurer(controller.reticle);
		}
		this.setupNativeSelectTracking(controller);
		this.pinchFilter.setupController(controller, this.listeners.keys());
	}
	getHandIndex(handedness) {
		switch (handedness) {
			case "left": return 0;
			case "right": return 1;
			default: return;
		}
	}
	setHandAlias(handIndex, hand) {
		this.clearHandAliases(hand);
		this.hands[handIndex] = hand;
	}
	clearHandAliases(hand) {
		for (let handIndex = 0; handIndex < 2; handIndex++) if (this.hands[handIndex] === hand) this.hands[handIndex] = this.placeholderHands[handIndex];
	}
	findConnectedController(handedness, exclude) {
		return this.controllers.find((controller) => controller !== exclude && controller.userData.connected === true && controller.inputSource?.handedness === handedness);
	}
	findConnectedHand(handIndex, exclude) {
		const handedness = handIndex === 0 ? "left" : "right";
		const controller = this.controllers.find((candidate) => candidate !== exclude && candidate.userData.connected === true && Boolean(candidate.inputSource?.hand) && candidate.inputSource?.handedness === handedness);
		return controller ? this.controllerHands[controller.userData.id] : void 0;
	}
	enableController(controller) {
		if (this.removingControllers.has(controller)) return;
		this.registerController(controller);
		this.activeControllers.add(controller);
		controller.connect?.();
	}
	disableController(controller) {
		controller.disconnect?.();
		this.activeControllers.remove(controller);
	}
	/**
	* Permanently unregisters a source added through enableController. Built-ins
	* and already-removed sources are ignored. Capture is cancelled as source-lost
	* next frame; terminal selectend/disconnected notifications are sent once.
	*/
	removeController(controller) {
		if (this.builtInControllers.has(controller) || !this.addonControllers.delete(controller)) return;
		const index = this.controllers.indexOf(controller);
		if (index !== -1) this.controllers.splice(index, 1);
		this.removeNativeSelectTracking(controller);
		this.nativeSelectControllers.delete(controller);
		this.disconnectedTransientPointerControllers.delete(controller);
		this.removingControllers.set(controller, /* @__PURE__ */ new Set());
		const seen = /* @__PURE__ */ new Set();
		const observeEnd = () => {
			seen.add("selectend");
		};
		const observeDisconnect = () => {
			seen.add("disconnected");
		};
		controller.addEventListener("selectend", observeEnd);
		controller.addEventListener("disconnected", observeDisconnect);
		this.pinchFilter.setupController(controller, ["selectend", "disconnected"]);
		try {
			controller.disconnect?.();
		} finally {
			try {
				try {
					if (!seen.has("selectend")) controller.dispatchEvent({
						type: "selectend",
						target: controller
					});
				} finally {
					if (!seen.has("disconnected")) controller.dispatchEvent({
						type: "disconnected",
						target: controller
					});
				}
			} finally {
				controller.removeEventListener("selectend", observeEnd);
				controller.removeEventListener("disconnected", observeDisconnect);
				for (const type of /* @__PURE__ */ new Set([
					...this.listeners.keys(),
					"selectend",
					"disconnected"
				])) this.pinchFilter.removeControllerForType(controller, type);
				this.removingControllers.delete(controller);
				this.activeControllers.remove(controller);
				controller.userData.connected = false;
				controller.userData.selected = false;
				controller.userData.squeezing = false;
				delete controller.gamepad;
				if (this.leftController === controller) this.leftController = void 0;
				if (this.rightController === controller) this.rightController = void 0;
				this.releasedControllers.delete(controller);
				this.nativeSelectControllers.delete(controller);
				this.disconnectedTransientPointerControllers.delete(controller);
				this.raySourceSlots.delete(controller);
				if (controller.reticle) {
					controller.reticle.visible = false;
					controller.reticle.targetObject = void 0;
					controller.reticle.removeFromParent();
					if (this.ownedReticles.delete(controller.reticle)) {
						controller.reticle.dispose();
						controller.reticle = void 0;
					}
				}
			}
		}
	}
	disableControllers() {
		this.controllersEnabled = false;
		this.nativeSelectControllers.clear();
		this.disconnectedTransientPointerControllers.clear();
		for (const controller of this.controllers) {
			controller.userData.selected = false;
			this.releasedControllers.delete(controller);
			if (controller.reticle) {
				controller.reticle.visible = false;
				controller.reticle.targetObject = void 0;
			}
		}
	}
	enableControllers() {
		this.controllersEnabled = true;
	}
	dispose() {
		if (typeof window !== "undefined") {
			for (const listener of this.keyDownListeners) window.removeEventListener("keydown", listener);
			for (const listener of this.keyUpListeners) window.removeEventListener("keyup", listener);
		}
		this.keyDownListeners.clear();
		this.keyUpListeners.clear();
		this.pinchFilter.dispose(this.controllers);
		this.addonControllers.clear();
		this.removingControllers.clear();
		for (const controller of this.controllers) this.removeNativeSelectTracking(controller);
		this.listeners.clear();
		for (const controller of /* @__PURE__ */ new Set([...this.controllers, this.gazeController])) if (controller.reticle && this.ownedReticles.has(controller.reticle)) controller.reticle = void 0;
		for (const cleanup of this.handModelCleanups.splice(0)) cleanup();
		for (const handle of this.handMeshVisualHandles) handle.dispose();
		this.handMeshVisualHandles.clear();
		this.handMaterialFactory = void 0;
		for (const reticle of this.ownedReticles) reticle.dispose();
		this.ownedReticles.clear();
		this.reticles.clear();
		this.raySourceInputs.length = 0;
		this.raySourceSlots.clear();
		this.nativeSelectControllers.clear();
		this.disconnectedTransientPointerControllers.clear();
		this.directTouchInputs.length = 0;
		this.directTouchSlots.length = 0;
	}
};
//#endregion
//#region src/core/User.ts
/**
* User is an embodied instance to manage hands, controllers, speech, and
* avatars. It extends Script to update human-world interaction.
*
* In the long run, User is to manages avatars, hands, and everything of Human
* I/O. In third-person view simulation, it should come with an low-poly avatar.
* To support multi-user social XR planned for future iterations.
*/
var User = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.local = true;
		this.numHands = 2;
		this.height = 1.6;
		this.panelDistance = 1.75;
		this.handedness = 1;
		this.safeSpaceRadius = .2;
		this.objectDistance = 1.5;
		this.objectAngle = -18 / 180 * Math.PI;
		this.pivots = [];
	}
	static {
		this.dependencies = {
			input: Input,
			interaction: Interaction
		};
	}
	/**
	* Initializes the User.
	*/
	init({ input, interaction }) {
		this.input = input;
		this.interaction = interaction;
		this.controllers = input.controllers;
	}
	/**
	* Sets the user's height on the first frame.
	* @param camera -
	*/
	setHeight(camera) {
		this.height = camera.position.y;
	}
	/**
	* Adds pivots at the starting tip of user's hand / controller / mouse rays.
	*/
	enablePivots() {
		this.input.enablePivots();
	}
	/**
	* Gets the pivot object for a given controller id.
	* @param id - The controller id.
	* @returns The pivot object.
	*/
	getPivot(id) {
		return this.controllers[id].getObjectByName("pivot");
	}
	/**
	* Gets the world position of the pivot for a given controller id.
	* @param id - The controller id.
	* @returns The world position of the pivot.
	*/
	getPivotPosition(id) {
		return this.getPivot(id)?.getWorldPosition(new THREE.Vector3());
	}
	getRay(controllerId, target = new THREE.Ray()) {
		const ray = this.interaction.getSourceSnapshot(this.controllers[controllerId])?.ray;
		return ray ? target.copy(ray) : target;
	}
	getRayIntersection(controllerId) {
		const controller = this.controllers[controllerId];
		const resolved = this.interaction.getResolvedRay(controller);
		return resolved ? this.interaction.getIntersectionAt(resolved.surface, controller) : null;
	}
	/**
	* Checks if any controller is pointing at the given object or its children.
	* @param obj - The object to check against.
	* @returns True if a controller is pointing at the object.
	*/
	isPointingAt(obj) {
		return this.interaction.isPointingAt(obj);
	}
	/**
	* Checks if any controller is selecting the given object or its children.
	* @param obj - The object to check against.
	* @returns True if a controller is selecting the object.
	*/
	isSelectingAt(obj) {
		return this.interaction.isSelectingAt(obj);
	}
	isManipulating(obj) {
		return this.interaction.isManipulating(obj);
	}
	/**
	* Gets the intersection point on a specific object.
	* @param obj - The object to check for intersection.
	* @param id - The controller ID, or -1 for any controller.
	* @returns The intersection details, or null if no intersection.
	*/
	getIntersectionAt(obj, id = -1) {
		return this.interaction.getIntersectionAt(obj, id < 0 ? void 0 : this.controllers[id]);
	}
	/**
	* Gets the world position of a controller.
	* @param id - The controller id.
	* @param target - The target vector to
	* store the result.
	* @returns The world position of the controller.
	*/
	getControllerPosition(id, target = new THREE.Vector3()) {
		this.controllers[id].getWorldPosition(target);
		return target;
	}
	/**
	* Calculates the distance between a controller and an object.
	* @param id - The controller id.
	* @param object - The object to measure the distance to.
	* @returns The distance between the controller and the object.
	*/
	getControllerObjectDistance(id, object) {
		const controllerPos = this.getControllerPosition(id);
		const objPos = new THREE.Vector3();
		object.getWorldPosition(objPos);
		return controllerPos.distanceTo(objPos);
	}
	/**
	* Checks if either controller is selecting.
	* @param id - The controller id. If -1, check both controllers.
	* @returns True if selecting, false otherwise.
	*/
	isSelecting(id = -1) {
		if (id == -1) return this.input.controllers.some((controller) => {
			return controller.userData.selected;
		});
		return this.input.controllers[id].userData.selected;
	}
	/**
	* Checks if either controller is squeezing.
	* @param id - The controller id. If -1, check both controllers.
	* @returns True if squeezing, false otherwise.
	*/
	isSqueezing(id = -1) {
		if (id == -1) return this.input.controllers.some((controller) => {
			return controller.userData.squeezing;
		});
		return this.input.controllers[id].userData.squeezing;
	}
};
//#endregion
//#region src/input/gestures/GestureRecognition.ts
var GestureRecognition = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.activeGestures = {
			left: /* @__PURE__ */ new Map(),
			right: /* @__PURE__ */ new Map()
		};
		this.latestScores = {
			left: null,
			right: null
		};
		this.pendingRecognition = {
			left: false,
			right: false
		};
		this.lastEvaluation = 0;
	}
	static {
		this.dependencies = {
			user: User,
			options: GestureRecognitionOptions
		};
	}
	async init({ options, user }) {
		this.options = options;
		await this.options.poseEstimator.init?.({ user });
		await this.options.gestureRecognizer.init?.();
		if (!this.options.enabled) console.info("GestureRecognition initialized but disabled. Call options.enableGestures() to activate.");
	}
	update() {
		if (!this.options.enabled) return;
		const now = performance.now();
		const interval = this.options.updateIntervalMs;
		if (interval > 0 && now - this.lastEvaluation < interval) return;
		this.lastEvaluation = now;
		this.evaluateHand(0);
		this.evaluateHand(1);
	}
	evaluateHand(handedness) {
		const handLabel = HAND_INDEX_TO_LABEL[handedness];
		if (!handLabel) return;
		const activeMap = this.activeGestures[handLabel];
		const context = this.options.poseEstimator.getHandContext(handedness);
		if (!context) {
			for (const [name] of activeMap.entries()) this.emitGesture("gestureend", {
				name,
				hand: handLabel,
				confidence: 0
			});
			activeMap.clear();
			return;
		}
		this.recognizeHand(context);
		const scores = this.latestScores[handLabel];
		if (!scores) return;
		this.emitFromScores(handLabel, scores);
	}
	recognizeHand(context) {
		const handLabel = context.handLabel;
		if (this.pendingRecognition[handLabel]) return;
		const result = this.options.gestureRecognizer.recognize(context);
		if (result instanceof Promise) {
			this.pendingRecognition[handLabel] = true;
			result.then((scores) => {
				this.latestScores[handLabel] = scores;
			}).catch((error) => {
				console.error("GestureRecognition recognizer failed:", error);
			}).finally(() => {
				this.pendingRecognition[handLabel] = false;
			});
			return;
		}
		this.latestScores[handLabel] = result;
	}
	emitFromScores(handLabel, scores) {
		const activeMap = this.activeGestures[handLabel];
		const processed = /* @__PURE__ */ new Set();
		for (const [name, config] of Object.entries(this.options.gestures)) {
			const gestureName = name;
			if (!config?.enabled) continue;
			const result = scores[gestureName];
			const isActive = result && result.confidence >= this.options.minimumConfidence;
			processed.add(gestureName);
			const previousState = activeMap.get(gestureName);
			if (isActive) {
				const detail = {
					name: gestureName,
					hand: handLabel,
					confidence: THREE.MathUtils.clamp(result.confidence, 0, 1),
					data: result.data
				};
				if (!previousState) {
					activeMap.set(gestureName, {
						confidence: detail.confidence,
						data: detail.data
					});
					this.emitGesture("gesturestart", detail);
				} else {
					previousState.confidence = detail.confidence;
					previousState.data = detail.data;
					this.emitGesture("gestureupdate", detail);
				}
			} else if (previousState) {
				activeMap.delete(gestureName);
				this.emitGesture("gestureend", {
					name: gestureName,
					hand: handLabel,
					confidence: 0
				});
			}
		}
		for (const name of Array.from(activeMap.keys())) if (!processed.has(name)) {
			activeMap.delete(name);
			this.emitGesture("gestureend", {
				name,
				hand: handLabel,
				confidence: 0
			});
		}
	}
	emitGesture(type, detail) {
		const event = {
			type,
			detail,
			target: this
		};
		this.dispatchEvent(event);
	}
	dispose() {
		this.options.poseEstimator.dispose?.();
		this.options.gestureRecognizer.dispose?.();
	}
};
//#endregion
//#region src/ui/UITheme.ts
const COLOR_PROPERTIES = [
	"surface",
	"raisedSurface",
	"primary",
	"primaryText",
	"text",
	"secondaryText",
	"outline",
	"disabledSurface",
	"disabledText"
];
const OPTIONAL_COLOR_PROPERTIES = ["sliderTrack"];
const COLOR_PROPERTY_SET = /* @__PURE__ */ new Set([...COLOR_PROPERTIES, ...OPTIONAL_COLOR_PROPERTIES]);
const THEME_PROPERTIES = /* @__PURE__ */ new Set([
	"colors",
	"borderRadius",
	"styles"
]);
const UI_THEME_STYLE_ROLES = /* @__PURE__ */ new Set([
	"surface",
	"panel",
	"text",
	"button",
	"slider",
	"toggle",
	"progress",
	"dropdown",
	"dropdownOption",
	"scroll",
	"input",
	"image",
	"icon"
]);
const grayGlassTheme = createThemeSnapshot({
	colors: {
		surface: "rgba(25, 25, 25, 0.88)",
		raisedSurface: "rgba(225, 226, 232, 0.04)",
		primary: "#e1e2e8",
		primaryText: "#111318",
		text: "#e1e2e8",
		secondaryText: "#c4c6cc",
		outline: "rgba(255, 255, 255, 0.14)",
		disabledSurface: "rgba(255, 255, 255, 0.05)",
		disabledText: "#8e9099"
	},
	borderRadius: 36,
	styles: {
		surface: {
			backgroundColor: "rgba(25, 25, 25, 0.88)",
			borderWidth: 0,
			borderRadius: 36,
			padding: 24,
			gap: 36
		},
		button: {
			height: 56,
			flexDirection: "row",
			justifyContent: "center",
			alignItems: "center",
			gap: 8,
			paddingLeft: 16,
			paddingRight: 16,
			backgroundColor: "#e1e2e8",
			color: "#3f4753",
			borderWidth: 0,
			borderRadius: 36,
			fontSize: 16,
			":hover": { backgroundColor: "#f0f1f5" },
			":active": { backgroundColor: "#d0d2da" },
			":disabled": {
				backgroundColor: "rgba(255, 255, 255, 0.05)",
				color: "#8e9099"
			}
		},
		text: {
			color: "#e1e2e8",
			fontSize: 16
		}
	}
});
const colorfulTheme = createThemeSnapshot({
	colors: {
		surface: "rgba(10, 17, 31, 0.96)",
		raisedSurface: "rgba(22, 35, 58, 0.96)",
		primary: "#22d3ee",
		primaryText: "#111827",
		text: "#f8fafc",
		secondaryText: "#cbd5e1",
		outline: "#8ff0df",
		sliderTrack: "#4f8f89",
		disabledSurface: "rgba(71, 85, 105, 0.45)",
		disabledText: "#94a3b8"
	},
	borderRadius: 32,
	styles: {
		surface: {
			backgroundColor: "rgba(10, 17, 31, 0.96)",
			borderColor: "#8ff0df",
			borderWidth: 3,
			borderRadius: 32,
			padding: 24,
			gap: 16
		},
		button: {
			height: 46,
			flexDirection: "row",
			justifyContent: "center",
			alignItems: "center",
			gap: 10,
			paddingLeft: 20,
			paddingRight: 20,
			backgroundColor: "#233653",
			color: "#f8fafc",
			borderColor: "#8ff0df",
			borderWidth: 2,
			borderRadius: 22,
			":hover": { backgroundColor: "#315274" },
			":active": { backgroundColor: "#7c3aed" },
			":disabled": {
				backgroundColor: "rgba(71, 85, 105, 0.45)",
				color: "#94a3b8"
			}
		},
		text: { color: "#f8fafc" }
	}
});
const glimmerTheme = createGlimmerTheme({
	surface: "rgba(5, 5, 5, 0.65)",
	raisedSurface: "rgba(255, 255, 255, 0.08)",
	primary: "#3b82f6",
	secondaryText: "rgba(255, 255, 255, 0.85)",
	outline: "rgba(255, 255, 255, 0.35)",
	disabledSurface: "rgba(255, 255, 255, 0.04)",
	disabledText: "rgba(255, 255, 255, 0.4)",
	borderStops: [
		"rgba(255, 255, 255, 0.5)",
		"rgba(255, 255, 255, 0.25)",
		"rgba(255, 255, 255, 0.35)"
	],
	buttonHover: "#2563eb",
	buttonActive: "#1d4ed8",
	buttonDisabledSurface: "rgba(255, 255, 255, 0.08)"
});
const glimmerOpaqueTheme = createGlimmerTheme({
	surface: "rgba(15, 23, 42, 0.96)",
	raisedSurface: "rgba(30, 41, 59, 0.96)",
	primary: "#3b82f6",
	secondaryText: "#cbd5e1",
	outline: "rgba(255, 255, 255, 0.35)",
	sliderTrack: "#64748b",
	disabledSurface: "rgba(51, 65, 85, 0.5)",
	disabledText: "#94a3b8",
	borderStops: [
		"rgba(255, 255, 255, 0.5)",
		"rgba(255, 255, 255, 0.25)",
		"rgba(255, 255, 255, 0.35)"
	],
	buttonHover: "#2563eb",
	buttonActive: "#1d4ed8"
});
const glimmerAmberTheme = createGlimmerTheme({
	surface: "rgba(25, 18, 5, 0.75)",
	raisedSurface: "rgba(255, 193, 7, 0.12)",
	primary: "#f59e0b",
	secondaryText: "rgba(255, 255, 255, 0.85)",
	outline: "rgba(251, 191, 36, 0.45)",
	disabledSurface: "rgba(255, 255, 255, 0.04)",
	disabledText: "rgba(255, 255, 255, 0.4)",
	borderStops: [
		"rgba(251, 191, 36, 0.55)",
		"rgba(251, 191, 36, 0.25)",
		"rgba(251, 191, 36, 0.35)"
	],
	buttonHover: "#d97706",
	buttonActive: "#b45309",
	buttonDisabledSurface: "rgba(255, 255, 255, 0.08)"
});
const glimmerGreenTheme = createGlimmerTheme({
	surface: "rgba(5, 20, 10, 0.75)",
	raisedSurface: "rgba(16, 185, 129, 0.12)",
	primary: "#10b981",
	secondaryText: "rgba(255, 255, 255, 0.85)",
	outline: "rgba(52, 211, 153, 0.45)",
	disabledSurface: "rgba(255, 255, 255, 0.04)",
	disabledText: "rgba(255, 255, 255, 0.4)",
	borderStops: [
		"rgba(52, 211, 153, 0.55)",
		"rgba(52, 211, 153, 0.25)",
		"rgba(52, 211, 153, 0.35)"
	],
	buttonHover: "#059669",
	buttonActive: "#047857",
	buttonDisabledSurface: "rgba(255, 255, 255, 0.08)"
});
const HIGH_CONTRAST_THEME_COLORS = Object.freeze({
	surface: "#173a3a",
	raisedSurface: "#245252",
	accent: "#7ffff0",
	sliderTrack: "#4f8f89",
	buttonSurface: "#006b62",
	buttonHover: "#007b70",
	buttonActive: "#008579",
	text: "#ffffff",
	secondaryText: "#d5ffff",
	disabledSurface: "#315858",
	disabledText: "#c2d7d7",
	buttonOutline: "#a2fff4"
});
const HIGH_CONTRAST_THEME_LAYOUT = Object.freeze({
	borderRadius: 20,
	surfaceBorderWidth: 2,
	surfacePadding: 24,
	surfaceGap: 16,
	buttonHeight: 48,
	buttonGap: 10,
	buttonHorizontalPadding: 20,
	buttonBorderWidth: 2,
	buttonBorderRadius: 16
});
/** High-contrast surfaces for optical see-through displays. */
const highContrastTheme = createThemeSnapshot({
	colors: {
		surface: HIGH_CONTRAST_THEME_COLORS.surface,
		raisedSurface: HIGH_CONTRAST_THEME_COLORS.raisedSurface,
		primary: HIGH_CONTRAST_THEME_COLORS.accent,
		primaryText: HIGH_CONTRAST_THEME_COLORS.text,
		text: HIGH_CONTRAST_THEME_COLORS.text,
		secondaryText: HIGH_CONTRAST_THEME_COLORS.secondaryText,
		outline: HIGH_CONTRAST_THEME_COLORS.accent,
		sliderTrack: HIGH_CONTRAST_THEME_COLORS.sliderTrack,
		disabledSurface: HIGH_CONTRAST_THEME_COLORS.disabledSurface,
		disabledText: HIGH_CONTRAST_THEME_COLORS.disabledText
	},
	borderRadius: HIGH_CONTRAST_THEME_LAYOUT.borderRadius,
	styles: {
		surface: {
			backgroundColor: HIGH_CONTRAST_THEME_COLORS.surface,
			borderColor: HIGH_CONTRAST_THEME_COLORS.accent,
			borderWidth: HIGH_CONTRAST_THEME_LAYOUT.surfaceBorderWidth,
			borderRadius: HIGH_CONTRAST_THEME_LAYOUT.borderRadius,
			padding: HIGH_CONTRAST_THEME_LAYOUT.surfacePadding,
			gap: HIGH_CONTRAST_THEME_LAYOUT.surfaceGap
		},
		button: {
			height: HIGH_CONTRAST_THEME_LAYOUT.buttonHeight,
			flexDirection: "row",
			justifyContent: "center",
			alignItems: "center",
			gap: HIGH_CONTRAST_THEME_LAYOUT.buttonGap,
			paddingLeft: HIGH_CONTRAST_THEME_LAYOUT.buttonHorizontalPadding,
			paddingRight: HIGH_CONTRAST_THEME_LAYOUT.buttonHorizontalPadding,
			backgroundColor: HIGH_CONTRAST_THEME_COLORS.buttonSurface,
			color: HIGH_CONTRAST_THEME_COLORS.text,
			borderColor: HIGH_CONTRAST_THEME_COLORS.buttonOutline,
			borderWidth: HIGH_CONTRAST_THEME_LAYOUT.buttonBorderWidth,
			borderRadius: HIGH_CONTRAST_THEME_LAYOUT.buttonBorderRadius,
			":hover": { backgroundColor: HIGH_CONTRAST_THEME_COLORS.buttonHover },
			":active": { backgroundColor: HIGH_CONTRAST_THEME_COLORS.buttonActive },
			":disabled": {
				backgroundColor: HIGH_CONTRAST_THEME_COLORS.disabledSurface,
				color: HIGH_CONTRAST_THEME_COLORS.disabledText
			}
		},
		text: { color: HIGH_CONTRAST_THEME_COLORS.text }
	}
});
const uiThemePresets = Object.freeze({
	grayGlass: grayGlassTheme,
	colorful: colorfulTheme,
	glimmer: glimmerTheme,
	glimmerOpaque: glimmerOpaqueTheme,
	glimmerAmber: glimmerAmberTheme,
	glimmerGreen: glimmerGreenTheme,
	highContrast: highContrastTheme
});
const defaultTheme = grayGlassTheme;
/** Creates a detached, deeply frozen theme snapshot. */
function createThemeSnapshot(value) {
	validateRecord(value, "UI theme");
	validateThemeProperties(value);
	const colors = cloneColors(value.colors, false);
	const borderRadius = validateBorderRadius(value.borderRadius);
	const styles = value.styles === void 0 ? void 0 : cloneThemeStyles(value.styles);
	return deepFreeze({
		colors,
		borderRadius,
		...styles ? { styles } : void 0
	});
}
/** Applies a partial update and returns one new immutable snapshot. */
function updateThemeSnapshot(theme, update) {
	validateRecord(update, "UI theme update");
	validateThemeProperties(update);
	return createThemeSnapshot({
		colors: update.colors === void 0 ? theme.colors : {
			...theme.colors,
			...cloneColors(update.colors, true)
		},
		borderRadius: update.borderRadius === void 0 ? theme.borderRadius : update.borderRadius,
		styles: update.styles === void 0 ? theme.styles : update.styles
	});
}
function createGlimmerTheme(options) {
	return createThemeSnapshot({
		colors: {
			surface: options.surface,
			raisedSurface: options.raisedSurface,
			primary: options.primary,
			primaryText: "#ffffff",
			text: "#ffffff",
			secondaryText: options.secondaryText,
			outline: options.outline,
			...options.sliderTrack === void 0 ? {} : { sliderTrack: options.sliderTrack },
			disabledSurface: options.disabledSurface,
			disabledText: options.disabledText
		},
		borderRadius: 32,
		styles: {
			surface: {
				backgroundColor: options.surface,
				borderColor: {
					gradientType: "linear",
					rotation: 90,
					stops: [
						{
							position: 0,
							color: options.borderStops[0]
						},
						{
							position: .5,
							color: options.borderStops[1]
						},
						{
							position: 1,
							color: options.borderStops[2]
						}
					]
				},
				borderWidth: 2,
				borderRadius: 32,
				padding: 22,
				gap: 12,
				innerShadowColor: "rgba(150, 150, 150, 0.05)",
				innerShadowBlur: 32
			},
			button: {
				height: 44,
				flexDirection: "row",
				alignItems: "center",
				justifyContent: "center",
				gap: 8,
				paddingLeft: 16,
				paddingRight: 16,
				backgroundColor: options.primary,
				color: "#ffffff",
				borderWidth: 0,
				borderRadius: 16,
				":hover": { backgroundColor: options.buttonHover },
				":active": { backgroundColor: options.buttonActive },
				":disabled": {
					backgroundColor: options.buttonDisabledSurface ?? options.disabledSurface,
					color: options.disabledText
				}
			},
			text: { color: "#ffffff" }
		}
	});
}
function cloneColors(value, partial) {
	validateRecord(value, "UI theme colors");
	const colors = value;
	for (const [property, color] of Object.entries(colors)) if (!COLOR_PROPERTY_SET.has(property) || typeof color !== "string") throw new Error(`Invalid UI theme color "${property}".`);
	if (!partial) {
		for (const property of COLOR_PROPERTIES) if (typeof colors[property] !== "string") throw new Error(`Invalid UI theme color "${property}".`);
	}
	return { ...colors };
}
function cloneThemeStyles(value) {
	validateRecord(value, "UI theme styles");
	const styles = {};
	for (const [kind, style] of Object.entries(value)) {
		if (!UI_THEME_STYLE_ROLES.has(kind)) throw new Error(`Invalid UI theme style kind "${kind}".`);
		styles[kind] = cloneUIStyle(style);
	}
	return styles;
}
function validateThemeProperties(value) {
	for (const property of Object.keys(value)) if (!THEME_PROPERTIES.has(property)) throw new Error(`Invalid UI theme property "${property}".`);
}
function validateBorderRadius(value) {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Invalid UI theme property \"borderRadius\".");
	return value;
}
function validateRecord(value, name) {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be an object.`);
}
function deepFreeze(value) {
	if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
	for (const nested of Object.values(value)) deepFreeze(nested);
	return Object.freeze(value);
}
//#endregion
//#region src/ui/UIValidation.ts
function createUIValidationReport(ready, issues) {
	return {
		ready,
		ok: ready && issues.every((issue) => issue.severity !== "error"),
		issues: Object.freeze([...issues])
	};
}
//#endregion
//#region src/ui/UI.ts
let activeValidator;
/** Lightweight global UI settings. It does not load the rendering backend. */
var UI = class {
	constructor() {
		this.themeSnapshot = defaultTheme;
		this.themeRevision = 0;
	}
	get theme() {
		return this.themeSnapshot;
	}
	set theme(value) {
		const snapshot = typeof value === "string" ? uiThemePresets[value] : createThemeSnapshot(value);
		if (!snapshot) throw new Error(`Unknown UI theme preset "${value}".`);
		this.themeSnapshot = snapshot;
		this.themeRevision++;
	}
	setTheme(update) {
		this.themeSnapshot = updateThemeSnapshot(this.themeSnapshot, update);
		this.themeRevision++;
	}
	/** Validates the latest completed layout for one UI root or all UI roots. */
	validate(root) {
		return activeValidator?.(root) ?? createUIValidationReport(false, [{
			code: "not-ready",
			severity: "error",
			element: root,
			message: "The UI renderer has not completed a layout."
		}]);
	}
	/** Internal revision used by the private renderer. */
	get revision() {
		return this.themeRevision;
	}
};
const ui = new UI();
/** Installs the active renderer's mounted-layout validator. */
function setUIValidator(validator) {
	activeValidator = validator;
}
//#endregion
//#region src/ui/internal/UIRenderer.ts
const WARNED_OVERLAY_TRANSFORMS = /* @__PURE__ */ new WeakSet();
const IDENTITY_MATRIX$1 = new THREE.Matrix4();
const OVERLAY_FORWARD = new THREE.Vector3();
const STALE_UI_LOAD = /* @__PURE__ */ new Error("Stale UI backend load.");
/** Owns all private UI rendering state for one Core lifecycle. */
var UIRenderer = class {
	constructor(interaction, loader = defaultLoader, reportError) {
		this.interaction = interaction;
		this.loader = loader;
		this.reportError = reportError;
		this.privateRoot = new THREE.Group();
		this.mounts = /* @__PURE__ */ new Map();
		this.roots = [];
		this.connectedRoots = /* @__PURE__ */ new Set();
		this.viewport = {
			width: 0,
			height: 0
		};
		this.backendState = { kind: "idle" };
		this.cursorPresent = [false, false];
		this.cursorSelecting = [false, false];
		this.presentationState = {
			hovered: false,
			active: false,
			disabled: false,
			cursorPresent: this.cursorPresent,
			cursorSelecting: this.cursorSelecting
		};
		this.presentationStateFor = (element, cursorPoints) => {
			const state = this.presentationState;
			state.hovered = this.interaction.isPointingAt(element);
			state.active = this.interaction.isSelectingAt(element);
			state.disabled = getSemanticControl(element)?.isDisabled() ?? false;
			state.cursorPresent.fill(false);
			state.cursorSelecting.fill(false);
			if (cursorPoints) this.interaction.writeCursorPointsAt(element, cursorPoints[0], cursorPoints[1], state.cursorPresent, state.cursorSelecting);
			return state;
		};
		this.validate = (root) => {
			if (this.backendState.kind !== "ready") return createUIValidationReport(false, [{
				code: "not-ready",
				severity: "error",
				element: root,
				message: "The UI renderer has not completed a layout."
			}]);
			const records = root ? [this.mounts.get(root)].filter((record) => record?.connected === true) : [...this.mounts.values()].filter((record) => record.connected);
			if (root && records.length === 0) return createUIValidationReport(true, [{
				code: "not-mounted",
				severity: "error",
				element: root,
				message: `${root.name} is not a mounted UI root.`
			}]);
			const issues = [];
			for (const record of records) issues.push(...record.mount.validate());
			return createUIValidationReport(true, issues);
		};
		this.privateRoot.name = "XR Blocks private UI";
		this.privateRoot.userData.xrblocksPrivate = true;
		this.interaction.setSelectionFocusHandler((target) => {
			closeDropdownsOutside(target);
			if (this.backendState.kind === "ready") this.backendState.backend.handlePointerTarget?.(target);
		});
	}
	/** Mounts UI roots already connected when Core initializes. */
	async initialize(scene, renderer) {
		this.publicScene = scene;
		this.renderer = renderer;
		setUIValidator(this.validate);
		scene.add(this.privateRoot);
		if (this.collectConnectedRoots().length === 0) return;
		let backend;
		try {
			backend = await this.loadBackend();
		} catch (cause) {
			if (cause === STALE_UI_LOAD || this.backendState.kind === "disposed") return;
			setUIValidator(void 0);
			this.privateRoot.removeFromParent();
			this.publicScene = void 0;
			this.renderer = void 0;
			throw new Error("XR Blocks could not load the UI renderer during initialization.", { cause });
		}
		const currentRoots = this.collectConnectedRoots();
		for (let order = 0; order < currentRoots.length; order++) this.mount(currentRoots[order], backend, order);
	}
	/** Reconciles public UI and updates current hit geometry. */
	reconcile(deltaSeconds, camera) {
		if (!this.publicScene || !this.renderer) return;
		const roots = this.collectConnectedRoots();
		this.connectedRoots.clear();
		for (const root of roots) this.connectedRoots.add(root);
		for (const root of this.mounts.keys()) if (!this.connectedRoots.has(root)) this.disconnect(root);
		for (let order = 0; order < roots.length; order++) {
			const root = roots[order];
			const record = this.mounts.get(root);
			if (record && !record.connected) record.connected = true;
			if (record && record.order !== order) record.order = order;
		}
		if (roots.length === 0) return;
		if (this.backendState.kind === "idle") {
			const loadingRoots = [...roots];
			this.loadBackend().catch((error) => {
				if (error === STALE_UI_LOAD || this.backendState.kind === "disposed") return;
				if (this.reportError) for (const root of loadingRoots) this.reportError(error, root);
				else console.error("XR Blocks UI backend failed to load.", error);
			});
			return;
		}
		if (this.backendState.kind !== "ready") return;
		const backend = this.backendState.backend;
		for (let order = 0; order < roots.length; order++) {
			const root = roots[order];
			if (!this.mounts.has(root)) this.mount(root, backend, order);
		}
		this.reconcileMounts(deltaSeconds, camera);
	}
	/** Presents Interaction state resolved from the current hit geometry. */
	present() {
		for (const record of this.mounts.values()) {
			if (!record.connected) continue;
			record.mount.present(this.presentationStateFor);
		}
	}
	/** Cancels hit mappings and releases one disconnected public root. */
	release(root) {
		this.unmount(root);
	}
	dispose() {
		this.interaction.setSelectionFocusHandler();
		const backendState = this.backendState;
		this.backendState = { kind: "disposed" };
		for (const root of [...this.mounts.keys()]) this.unmount(root);
		if (backendState.kind === "ready") backendState.backend.dispose();
		this.roots.length = 0;
		this.connectedRoots.clear();
		this.viewport.width = 0;
		this.viewport.height = 0;
		setUIValidator(void 0);
		this.privateRoot.removeFromParent();
		this.publicScene = void 0;
		this.renderer = void 0;
	}
	async loadBackend() {
		const state = this.backendState;
		if (state.kind === "ready") return state.backend;
		if (state.kind === "loading") return state.promise;
		if (state.kind === "failed") throw state.error;
		if (state.kind === "disposed") throw STALE_UI_LOAD;
		const promise = Promise.resolve().then(() => this.createBackend());
		this.backendState = {
			kind: "loading",
			promise
		};
		return promise;
	}
	async createBackend() {
		try {
			const backend = (await this.loader()).createUIBackend();
			if (this.backendState.kind !== "loading" || !this.renderer) {
				backend.dispose();
				throw STALE_UI_LOAD;
			}
			try {
				if (this.renderer instanceof THREE.WebGLRenderer || isWebGPURenderer(this.renderer)) backend.configureRenderer?.(this.renderer);
			} catch (error) {
				backend.dispose();
				throw error;
			}
			this.backendState = {
				kind: "ready",
				backend
			};
			return backend;
		} catch (error) {
			if (error !== STALE_UI_LOAD && this.backendState.kind === "loading") this.backendState = {
				kind: "failed",
				error
			};
			throw error;
		}
	}
	mount(root, backend, order) {
		const mount = backend.createMount(root);
		this.privateRoot.add(mount.object);
		this.mounts.set(root, {
			root,
			mount,
			unregisterHits: [],
			visible: effectiveVisible(root),
			connected: true,
			order
		});
	}
	disconnect(root) {
		const record = this.mounts.get(root);
		if (!record || !record.connected) return;
		record.connected = false;
		record.mount.object.visible = false;
		record.mount.setActive?.(false);
		this.interaction.cancelObject(root, "removed");
		for (const unregister of record.unregisterHits) unregister();
		record.unregisterHits = [];
	}
	unmount(root) {
		const record = this.mounts.get(root);
		if (!record) return;
		for (const unregister of record.unregisterHits) unregister();
		record.mount.object.removeFromParent();
		record.mount.dispose();
		this.mounts.delete(root);
	}
	reconcileMounts(deltaSeconds, camera) {
		this.viewport.width = window.innerWidth;
		this.viewport.height = window.innerHeight;
		for (const record of this.mounts.values()) record.mount.prepareCommit?.();
		for (const record of this.mounts.values()) {
			if (!record.connected) continue;
			const visible = effectiveVisible(record.root);
			if (record.visible && !visible) this.interaction.cancelObject(record.root, "hidden");
			record.visible = visible;
			record.mount.object.visible = visible;
			record.mount.setActive?.(visible);
			syncRootTransform(record.root, record.mount.object, camera);
			const mappings = record.mount.commit(ui.theme, this.viewport, record.order);
			if (mappings) {
				for (const unregister of record.unregisterHits) unregister();
				record.unregisterHits.length = 0;
				const overlay = getUIElementKind(record.root) === "overlay";
				for (const mapping of mappings) record.unregisterHits.push(this.registerHit(mapping, overlay));
			}
			record.mount.update(deltaSeconds);
			updatePanelBackfaceVisibility(record.mount.object, camera);
		}
	}
	registerHit(mapping, overlay) {
		mapping.physical.userData.xrblocksHitOrder = mapping.physical.renderOrder;
		mapping.physical.userData.xrblocksOverlay = overlay;
		return this.interaction.registerHitSurface(mapping.physical, mapping.logical, mapping.options);
	}
	collectConnectedRoots() {
		collectUIRoots(this.roots);
		const scene = this.publicScene;
		if (!scene) {
			this.roots.length = 0;
			return this.roots;
		}
		let connectedCount = 0;
		for (const root of this.roots) if (isDescendantOf$1(root, scene)) this.roots[connectedCount++] = root;
		this.roots.length = connectedCount;
		return this.roots;
	}
};
function effectiveVisible(object) {
	let current = object;
	while (current) {
		if (!current.visible) return false;
		current = current.parent;
	}
	return true;
}
function isDescendantOf$1(object, ancestor) {
	let current = object;
	while (current) {
		if (current === ancestor) return true;
		current = current.parent;
	}
	return false;
}
function syncRootTransform(root, renderRoot, camera) {
	if (getUIElementKind(root) === "overlay") {
		root.updateWorldMatrix(true, false);
		if (!root.matrixWorld.equals(IDENTITY_MATRIX$1)) {
			if (!WARNED_OVERLAY_TRANSFORMS.has(root)) {
				WARNED_OVERLAY_TRANSFORMS.add(root);
				console.warn("UIOverlay ignores Object3D transforms.");
			}
		}
		if (camera) {
			camera.getWorldPosition(renderRoot.position);
			camera.getWorldQuaternion(renderRoot.quaternion);
			renderRoot.position.add(OVERLAY_FORWARD.set(0, 0, -1).applyQuaternion(renderRoot.quaternion));
		}
		renderRoot.scale.setScalar(.001);
		return;
	}
	root.updateWorldMatrix(true, false);
	renderRoot.matrix.copy(root.matrixWorld);
	renderRoot.matrixAutoUpdate = false;
	renderRoot.matrixWorldNeedsUpdate = true;
}
async function defaultLoader() {
	await ensureWebGPUUIMaterials();
	return import("./UIKitBackend.js");
}
//#endregion
//#region src/lighting/Lighting.ts
const DEBUGGING = false;
/**
* Lighting provides XR lighting capabilities within the XR Blocks framework.
* It uses webXR to propvide estimated lighting that matches the environment
* and supports casting shadows from the estimated light.
*/
var Lighting = class Lighting {
	/**
	* Lighting is a lightweight manager based on three.js to simply prototyping
	* with Lighting features within the XR Blocks framework.
	*/
	constructor() {
		this.dirLight = new THREE.DirectionalLight();
		this.ambientProbe = new THREE.LightProbe();
		this.ambientLight = new THREE.Vector3();
		this.shadowOpacity = 0;
		this.lightGroup = new THREE.Group();
		this.simulatorRunning = false;
		if (Lighting.instance) return Lighting.instance;
		Lighting.instance = this;
	}
	/**
	* Initializes the lighting module with the given options. Sets up lights and
	* shadows and adds necessary components to the scene.
	* @param lightingOptions - Lighting options.
	* @param renderer - Main renderer.
	* @param scene - Main scene.
	* @param depth - Depth manager.
	*/
	init(lightingOptions, renderer, scene, depth) {
		this.options = lightingOptions;
		this.depth = depth;
		if (this.options.enabled) {
			this.xrLight = new XREstimatedLight(renderer, false);
			if (this.options.castDirectionalLightShadow && renderer.shadowMap) {
				renderer.shadowMap.enabled = true;
				renderer.shadowMap.type = THREE.PCFShadowMap;
			}
			if (this.options.castDirectionalLightShadow) {
				const dirLight = this.dirLight;
				dirLight.castShadow = true;
				dirLight.shadow.mapSize.width = 2048;
				dirLight.shadow.mapSize.height = 2048;
				dirLight.shadow.camera.near = .3;
				dirLight.shadow.camera.far = 50;
				const cameraFrustrumRadius = 4;
				dirLight.shadow.camera.left = -4;
				dirLight.shadow.camera.right = cameraFrustrumRadius;
				dirLight.shadow.camera.top = cameraFrustrumRadius;
				dirLight.shadow.camera.bottom = -4;
				dirLight.shadow.blurSamples = 25;
				dirLight.shadow.radius = 5;
				dirLight.shadow.bias = 0;
				this.lightGroup.add(dirLight.target);
				if (this.options.debugging || DEBUGGING) scene.add(new THREE.CameraHelper(dirLight.shadow.camera));
			}
			if (this.options.useAmbientSH) this.lightGroup.add(this.ambientProbe);
			if (this.options.useDirectionalLight) this.lightGroup.add(this.dirLight);
			scene.add(this.lightGroup);
			this.xrLight.addEventListener("estimationend", () => {
				scene.remove(this.xrLight);
			});
		}
	}
	/**
	* Updates the lighting and shadow setup used to render. Called every frame
	* in the render loop.
	*/
	update() {
		if (this.options.enabled) {
			this.dirLight.position.copy(this.xrLight.directionalLight.position).multiplyScalar(20);
			this.dirLight.target.position.setScalar(0);
			this.dirLight.color = this.xrLight.directionalLight.color;
			this.dirLight.intensity = this.xrLight.directionalLight.intensity;
			this.ambientProbe.sh.copy(this.xrLight.lightProbe.sh);
			this.ambientProbe.intensity = this.xrLight.lightProbe.intensity;
			this.ambientLight.copy(this.xrLight.lightProbe.sh.coefficients[0]);
			if (this.simulatorRunning) {
				this.dirLight.position.set(-10, 10, -2);
				this.dirLight.target.position.set(0, 0, -.5);
				this.dirLight.color.setHex(16777215);
				this.dirLight.intensity = 3.8;
				this.ambientProbe.sh.fromArray([
					.22636516392230988,
					.2994415760040283,
					.2827182114124298,
					.03430574759840965,
					.029604531824588776,
					-.002050594426691532,
					.016114741563796997,
					.004344218410551548,
					.07621686905622482,
					.024204734712839127,
					-.02397896535694599,
					-.07645703107118607,
					.15790101885795593,
					.16706973314285278,
					.18418270349502563,
					-.13088643550872803,
					-.1461198776960373,
					-.1411236822605133,
					.04788218438625336,
					.08909443765878677,
					.10185115039348602,
					.020251473411917686,
					-.002100071171298623,
					-.06455840915441513,
					-.12393051385879517,
					-.05158703774213791,
					-.00532124936580658
				]);
				this.ambientProbe.intensity = 1;
				this.ambientLight.copy(this.ambientProbe.sh.coefficients[0]);
			}
			if (this.options.castDirectionalLightShadow && this.options.useDynamicSoftShadow) {
				const ambientLightIntensity = this.ambientLight;
				const ambientMonoIntensity = .21 * ambientLightIntensity.x + .72 * ambientLightIntensity.y + .07 * ambientLightIntensity.z;
				const mainLightIntensity = new THREE.Vector3(this.dirLight.color.r, this.dirLight.color.g, this.dirLight.color.b).multiplyScalar(this.dirLight.intensity);
				const mainMonoIntensity = .21 * mainLightIntensity.x + .72 * mainLightIntensity.y + .07 * mainLightIntensity.z;
				const ambientToMain = mainMonoIntensity > 1e-6 ? ambientMonoIntensity / mainMonoIntensity : 1;
				this.dirLight.shadow.radius = Math.min(Math.max(1, ambientToMain * 30), 10);
				this.shadowOpacity = Math.max(Math.min((10 - ambientToMain * 30) * .7, .7), .3);
				this.depth?.setShadowOpacity(this.shadowOpacity);
			}
		}
		if (this.options.debugging || DEBUGGING) this.debugLog();
	}
	/**
	* Releases lighting resources and resets the singleton instance.
	*/
	dispose() {
		this.lightGroup.removeFromParent();
		this.lightGroup.clear();
		if (this.xrLight) {
			this.xrLight.removeFromParent?.();
			this.xrLight.dispose?.();
			this.xrLight = void 0;
		}
		if (Lighting.instance === this) Lighting.instance = void 0;
	}
	/**
	* Logs current estimate light parameters for debugging.
	*/
	debugLog() {
		console.log("Lighting.dirLight", this.dirLight);
		console.log("Lighting.ambientProbe", this.ambientProbe);
		console.log("Lighting.ambientLight", this.ambientLight);
	}
};
//#endregion
//#region src/physics/Physics.ts
/**
* Integrates the RAPIER physics engine into the XRCore lifecycle.
* It sets up the physics in a blended world that combines virtual and physical
* objects, steps the simulation forward in sync with the application's
* framerate, and manages the lifecycle of physics-related objects.
*/
var Physics = class {
	constructor() {
		this.initialized = false;
		this.fps = 0;
	}
	get timestep() {
		return 1 / this.fps;
	}
	/**
	* Asynchronously initializes the RAPIER physics engine and creates the
	* blendedWorld. This is called in Core before the physics simulation starts.
	*/
	async init({ physicsOptions }) {
		this.options = physicsOptions;
		this.RAPIER = this.options.RAPIER;
		this.fps = this.options.fps;
		if (this.RAPIER.init) await this.RAPIER.init();
		this.blendedWorld = new this.RAPIER.World(this.options.gravity);
		this.blendedWorld.timestep = this.timestep;
		if (this.options.useEventQueue) this.eventQueue = new this.RAPIER.EventQueue(true);
		this.initialized = true;
	}
	/**
	* Advances the physics simulation by one step.
	*/
	physicsStep() {
		if (this.options?.worldStep && this.blendedWorld) this.blendedWorld.step(this.eventQueue);
	}
	/**
	* Frees the memory allocated by the RAPIER physics blendedWorld and event
	* queue. This is crucial for preventing memory leaks when the XR session
	* ends.
	*/
	dispose() {
		let firstError;
		for (const free of [() => this.eventQueue?.free(), () => this.blendedWorld?.free()]) try {
			free();
		} catch (error) {
			firstError ??= error;
		}
		this.initialized = false;
		if (firstError !== void 0) throw firstError;
	}
};
//#endregion
//#region src/sound/AudioListener.ts
function arrayBufferToBase64(buffer) {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
	return btoa(binary);
}
var AudioListener = class extends Script {
	static {
		this.dependencies = { registry: Registry };
	}
	constructor(options = {}) {
		super();
		this.isCapturing = false;
		this.latestAudioBuffer = null;
		this.accumulatedChunks = [];
		this.isAccumulating = false;
		this.options = {
			sampleRate: 16e3,
			channelCount: 1,
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true,
			...options
		};
	}
	/**
	* Init the AudioListener.
	*/
	init({ registry }) {
		this.registry = registry;
	}
	async startCapture(callbacks = {}) {
		if (this.isCapturing) return;
		this.onAudioData = callbacks.onAudioData;
		this.onError = callbacks.onError;
		this.isAccumulating = callbacks.accumulate || false;
		if (this.isAccumulating) this.accumulatedChunks = [];
		try {
			await this.setupAudioCapture();
			this.isCapturing = true;
		} catch (error) {
			console.error("Failed to start audio capture:", error);
			this.onError?.(error);
			this.cleanup();
		}
	}
	stopCapture() {
		if (!this.isCapturing) return;
		this.cleanup();
		this.isCapturing = false;
	}
	async setupAudioCapture() {
		this.audioStream = await navigator.mediaDevices.getUserMedia({
			audio: {
				echoCancellation: this.options.echoCancellation,
				noiseSuppression: this.options.noiseSuppression,
				autoGainControl: this.options.autoGainControl
			},
			video: false
		});
		const actualSampleRate = this.audioStream.getAudioTracks()[0].getSettings().sampleRate;
		this.audioContext = new AudioContext({ sampleRate: actualSampleRate });
		await this.setupAudioWorklet();
		this.sourceNode = this.audioContext.createMediaStreamSource(this.audioStream);
		this.processorNode = new AudioWorkletNode(this.audioContext, "audio-capture-processor");
		this.processorNode.port.onmessage = (event) => {
			if (event.data.type === "audioData") {
				this.latestAudioBuffer = event.data.data;
				if (this.isAccumulating) this.accumulatedChunks.push(event.data.data);
				this.onAudioData?.(event.data.data);
				this.streamToAI(event.data.data);
			}
		};
		if (this.audioContext.state === "suspended") await this.audioContext.resume();
		this.sourceNode.connect(this.processorNode);
	}
	async setupAudioWorklet() {
		const blob = new Blob([`
      class AudioCaptureProcessor extends AudioWorkletProcessor {
        process(inputs, outputs, parameters) {
          const input = inputs[0];
          if (input && input[0]) {
            const inputData = input[0];
            const pcmData = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) {
              pcmData[i] = Math.max(-32768, Math.min(32767, inputData[i] * 32768));
            }
            this.port.postMessage({type: 'audioData', data: pcmData.buffer});
          }
          return true;
        }
      }
      registerProcessor('audio-capture-processor', AudioCaptureProcessor);
    `], { type: "application/javascript" });
		const processorURL = URL.createObjectURL(blob);
		await this.audioContext.audioWorklet.addModule(processorURL);
		URL.revokeObjectURL(processorURL);
	}
	streamToAI(audioBuffer) {
		if (!this.aiService?.sendRealtimeInput) return;
		const base64Audio = arrayBufferToBase64(audioBuffer);
		const actualSampleRate = this.audioContext?.sampleRate || this.options.sampleRate;
		this.aiService.sendRealtimeInput({ audio: {
			data: base64Audio,
			mimeType: `audio/pcm;rate=${actualSampleRate}`
		} });
	}
	setAIStreaming(enabled) {
		this.aiService = enabled ? this.registry.get(AI) : void 0;
	}
	cleanup() {
		this.processorNode?.disconnect();
		this.sourceNode?.disconnect();
		if (this.audioContext && this.audioContext.state !== "closed") this.audioContext.close();
		this.audioStream?.getTracks().forEach((track) => track.stop());
		this.processorNode = void 0;
		this.sourceNode = void 0;
		this.audioContext = void 0;
		this.audioStream = void 0;
		this.onAudioData = void 0;
		this.onError = void 0;
		this.latestAudioBuffer = null;
		this.accumulatedChunks = [];
		this.isAccumulating = false;
		this.aiService = void 0;
	}
	static isSupported() {
		return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
	}
	getIsCapturing() {
		return this.isCapturing;
	}
	getLatestAudioBuffer() {
		return this.latestAudioBuffer;
	}
	clearLatestAudioBuffer() {
		this.latestAudioBuffer = null;
	}
	/**
	* Gets all accumulated audio chunks as a single combined buffer
	*/
	getAccumulatedBuffer() {
		if (this.accumulatedChunks.length === 0) return null;
		const totalLength = this.accumulatedChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
		const combined = new ArrayBuffer(totalLength);
		const combinedArray = new Uint8Array(combined);
		let offset = 0;
		for (const chunk of this.accumulatedChunks) {
			combinedArray.set(new Uint8Array(chunk), offset);
			offset += chunk.byteLength;
		}
		return combined;
	}
	/**
	* Clears accumulated chunks
	*/
	clearAccumulatedBuffer() {
		this.accumulatedChunks = [];
	}
	/**
	* Gets the number of accumulated chunks
	*/
	getAccumulatedChunkCount() {
		return this.accumulatedChunks.length;
	}
	dispose() {
		this.stopCapture();
		super.dispose();
	}
};
//#endregion
//#region src/sound/AudioPlayer.ts
const DEFAULT_SCHEDULE_AHEAD_TIME = 1;
var AudioPlayer = class extends Script {
	constructor(options = {}) {
		super();
		this.options = {};
		this.audioQueue = [];
		this.nextStartTime = 0;
		this.volume = 1;
		this.category = "speech";
		this.scheduleAheadTime = DEFAULT_SCHEDULE_AHEAD_TIME;
		this.options = {
			sampleRate: 24e3,
			channelCount: 1,
			...options
		};
		if (options.category) this.category = options.category;
	}
	/**
	* Sets the CategoryVolumes instance for this player to respect
	* master/category volumes
	*/
	setCategoryVolumes(categoryVolumes) {
		this.categoryVolumes = categoryVolumes;
		this.updateGainNodeVolume();
	}
	/**
	* Sets the specific volume for this player (0.0 to 1.0)
	*/
	setVolume(level) {
		this.volume = Math.max(0, Math.min(1, level));
		this.updateGainNodeVolume();
	}
	/**
	* Updates the gain node volume based on category volumes
	* Public so CoreSound can update it when master volume changes
	*/
	updateGainNodeVolume() {
		if (this.gainNode && this.categoryVolumes) {
			const effectiveVolume = this.categoryVolumes.getEffectiveVolume(this.category, this.volume);
			this.gainNode.gain.value = effectiveVolume;
		} else if (this.gainNode) this.gainNode.gain.value = this.volume;
	}
	async initializeAudioContext() {
		if (!this.audioContext) {
			this.audioContext = new AudioContext({ sampleRate: this.options.sampleRate });
			this.nextStartTime = this.audioContext.currentTime;
			this.gainNode = this.audioContext.createGain();
			this.gainNode.connect(this.audioContext.destination);
			this.updateGainNodeVolume();
		}
		if (this.audioContext.state === "suspended") await this.audioContext.resume();
	}
	async playAudioChunk(base64AudioData) {
		if (!base64AudioData) return;
		await this.initializeAudioContext();
		const arrayBuffer = this.base64ToArrayBuffer(base64AudioData);
		const audioBuffer = this.audioContext.createBuffer(this.options.channelCount, arrayBuffer.byteLength / 2, this.options.sampleRate);
		const channelData = audioBuffer.getChannelData(0);
		const int16View = new Int16Array(arrayBuffer);
		for (let i = 0; i < int16View.length; i++) channelData[i] = int16View[i] / 32768;
		this.audioQueue.push(audioBuffer);
		this.scheduleAudioBuffers();
	}
	scheduleAudioBuffers() {
		while (this.audioQueue.length > 0 && this.nextStartTime <= this.audioContext.currentTime + this.scheduleAheadTime) {
			const audioBuffer = this.audioQueue.shift();
			const currentTime = this.audioContext.currentTime;
			const startTime = Math.max(this.nextStartTime, currentTime);
			const source = this.audioContext.createBufferSource();
			source.buffer = audioBuffer;
			source.connect(this.gainNode || this.audioContext.destination);
			source.onended = () => this.scheduleAudioBuffers();
			source.start(startTime);
			this.nextStartTime = startTime + audioBuffer.duration;
		}
	}
	clearQueue() {
		this.audioQueue = [];
	}
	getIsPlaying() {
		return this.nextStartTime > this.audioContext.currentTime;
	}
	getQueueLength() {
		return this.audioQueue.length;
	}
	base64ToArrayBuffer(base64) {
		const binaryString = atob(base64);
		const bytes = new Uint8Array(binaryString.length);
		for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
		return bytes.buffer;
	}
	stop() {
		this.clearQueue();
		if (this.audioContext) {
			this.audioContext.close();
			this.audioContext = void 0;
			this.gainNode = void 0;
			this.nextStartTime = 0;
		}
	}
	static isSupported() {
		return !!("AudioContext" in window);
	}
	dispose() {
		this.stop();
		super.dispose();
	}
};
//#endregion
//#region src/sound/BackgroundMusic.ts
const MUSIC_LIBRARY_PATH = XR_BLOCKS_ASSETS_PATH + "musicLibrary/";
const musicLibrary = {
	ambient: MUSIC_LIBRARY_PATH + "AmbientLoop.opus",
	background: MUSIC_LIBRARY_PATH + "BackgroundMusic4.mp3",
	buttonHover: MUSIC_LIBRARY_PATH + "ButtonHover.opus",
	buttonPress: MUSIC_LIBRARY_PATH + "ButtonPress.opus",
	menuDismiss: MUSIC_LIBRARY_PATH + "MenuDismiss.opus"
};
var BackgroundMusic = class extends Script {
	constructor(listener, categoryVolumes) {
		super();
		this.listener = listener;
		this.categoryVolumes = categoryVolumes;
		this.audioLoader = new THREE.AudioLoader();
		this.currentAudio = null;
		this.isPlaying = false;
		this.musicLibrary = musicLibrary;
		this.specificVolume = .5;
		this.musicCategory = "music";
	}
	setVolume(level) {
		this.specificVolume = THREE.MathUtils.clamp(level, 0, 1);
		if (this.currentAudio && this.isPlaying && this.categoryVolumes) {
			const effectiveVolume = this.categoryVolumes.getEffectiveVolume(this.musicCategory, this.specificVolume);
			this.currentAudio.setVolume(effectiveVolume);
			console.log(`BackgroundMusic volume updated to: ${effectiveVolume} (specific: ${this.specificVolume})`);
		}
	}
	playMusic(musicKey, category = "music") {
		if (!this.categoryVolumes || !this.listener || !this.audioLoader) {
			console.error("BackgroundMusic not properly initialized.");
			return;
		}
		const soundPath = this.musicLibrary[musicKey];
		if (!soundPath) {
			console.error(`BackgroundMusic: Music key "${musicKey}" not found.`);
			return;
		}
		this.stopMusic();
		console.log(`BackgroundMusic: Loading sound: ${soundPath}`);
		this.musicCategory = category;
		const listener = this.listener;
		this.audioLoader.load(soundPath, (buffer) => {
			console.log(`BackgroundMusic: Successfully loaded ${soundPath}`);
			const audio = new THREE.Audio(listener);
			audio.setBuffer(buffer);
			audio.setLoop(this.musicCategory === "music" || this.musicCategory === "ambient");
			const effectiveVolume = this.categoryVolumes.getEffectiveVolume(this.musicCategory, this.specificVolume);
			audio.setVolume(effectiveVolume);
			console.log(`BackgroundMusic: Setting volume for "${musicKey}" to ${effectiveVolume}`);
			audio.play();
			this.currentAudio = audio;
			this.isPlaying = true;
			console.log(`BackgroundMusic: Playing "${musicKey}" in category "${this.musicCategory}"`);
		}, (xhr) => {
			console.log(`BackgroundMusic: Loading ${soundPath} - ${(xhr.loaded / xhr.total * 100).toFixed(0)}% loaded`);
		}, (error) => {
			console.error(`BackgroundMusic: Error loading sound ${soundPath}:`, error);
			this.currentAudio = null;
			this.isPlaying = false;
		});
	}
	stopMusic() {
		if (this.currentAudio && this.isPlaying) {
			console.log("BackgroundMusic: Stopping current audio.");
			this.currentAudio.stop();
		}
		this.currentAudio = null;
		this.isPlaying = false;
	}
	destroy() {
		console.log("BackgroundMusic Destroying...");
		this.stopMusic();
	}
};
//#endregion
//#region src/sound/CategoryVolumes.ts
let VolumeCategory = /* @__PURE__ */ function(VolumeCategory) {
	VolumeCategory["music"] = "music";
	VolumeCategory["sfx"] = "sfx";
	VolumeCategory["speech"] = "speech";
	VolumeCategory["ui"] = "ui";
	return VolumeCategory;
}({});
var CategoryVolumes = class {
	constructor() {
		this.isMuted = false;
		this.masterVolume = 1;
		this.volumes = Object.fromEntries(Object.values(VolumeCategory).map((cat) => [cat, 1]));
	}
	getCategoryVolume(category) {
		return this.volumes[category] ?? 1;
	}
	getEffectiveVolume(category, specificVolume = 1) {
		if (this.isMuted) return 0;
		const categoryVol = this.getCategoryVolume(category);
		const clampedSpecificVolume = THREE.MathUtils.clamp(specificVolume, 0, 1);
		return this.masterVolume * categoryVol * clampedSpecificVolume;
	}
};
//#endregion
//#region src/sound/SoundSynthesizer.ts
/**
* Defines common UI sound presets with their default parameters.
* Each preset specifies frequency, duration, and waveform type.
*/
const SOUND_PRESETS = {
	BEEP: {
		frequency: 1e3,
		duration: .07,
		waveformType: "sine"
	},
	CLICK: [{
		frequency: 1500,
		duration: .02,
		waveformType: "triangle",
		delay: 0
	}],
	ACTIVATE: [{
		frequency: 800,
		duration: .05,
		waveformType: "sine",
		delay: 0
	}, {
		frequency: 1200,
		duration: .07,
		waveformType: "sine",
		delay: 50
	}],
	DEACTIVATE: [{
		frequency: 1200,
		duration: .05,
		waveformType: "sine",
		delay: 0
	}, {
		frequency: 800,
		duration: .07,
		waveformType: "sine",
		delay: 50
	}]
};
const MIN_FADE_OUT_GAIN = 1e-5;
var SoundSynthesizer = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.isInitialized = false;
		this.debug = false;
	}
	/**
	* Initializes the AudioContext.
	*/
	_initAudioContext() {
		if (!this.isInitialized) {
			this.audioContext = new AudioContext();
			this.isInitialized = true;
			if (this.debug) console.log("SoundSynthesizer: AudioContext initialized.");
		}
	}
	/**
	* Plays a single tone with specified parameters.
	* @param frequency - The frequency of the tone in Hz.
	* @param duration - The duration of the tone in seconds.
	* @param volume - The volume of the tone (0.0 to 1.0).
	* @param waveformType - The type of waveform ('sine', 'square', 'sawtooth',
	*     'triangle').
	*/
	playTone(frequency, duration, volume, waveformType) {
		this._initAudioContext();
		if (!this.audioContext) {
			console.error("SoundSynthesizer: AudioContext not available. Cannot play tone.");
			return;
		}
		if (!Number.isFinite(frequency) || !Number.isFinite(duration) || !Number.isFinite(volume) || duration <= 0) return;
		const now = Math.max(0, this.audioContext.currentTime);
		const stopTime = now + duration;
		const safeVolume = Math.max(0, volume);
		const oscillator = this.audioContext.createOscillator();
		oscillator.type = waveformType;
		oscillator.frequency.setValueAtTime(frequency, now);
		const gainNode = this.audioContext.createGain();
		gainNode.gain.setValueAtTime(safeVolume, now);
		oscillator.connect(gainNode);
		gainNode.connect(this.audioContext.destination);
		oscillator.start(now);
		const fadeOutTime = Math.min(duration * .5, Math.max(.01, duration * .1));
		const fadeOutEndTime = Math.max(now, now + (duration - fadeOutTime));
		if (safeVolume > 0 && fadeOutEndTime > now) gainNode.gain.exponentialRampToValueAtTime(Math.min(safeVolume, MIN_FADE_OUT_GAIN), fadeOutEndTime);
		oscillator.stop(stopTime);
	}
	/**
	* Plays a predefined sound preset.
	* @param presetName - The name of the preset (e.g., 'BEEP', 'CLICK',
	*     'ACTIVATE', 'DEACTIVATE').
	* @param volume - The volume for the preset (overrides default
	*     if present, otherwise uses this).
	*/
	playPresetTone(presetName, volume = .5) {
		const preset = SOUND_PRESETS[presetName];
		if (!preset) {
			console.warn(`SoundSynthesizer: Preset '${presetName}' not found.`);
			return;
		}
		if (!Array.isArray(preset)) {
			const tone = preset;
			this.playTone(tone.frequency, tone.duration, volume, tone.waveformType);
		} else preset.forEach((toneConfig) => {
			setTimeout(() => {
				this.playTone(toneConfig.frequency, toneConfig.duration, volume, toneConfig.waveformType);
			}, toneConfig.delay || 0);
		});
	}
};
//#endregion
//#region src/sound/SpatialAudio.ts
const spatialSoundLibrary = {
	ambient: "musicLibrary/AmbientLoop.opus",
	buttonHover: "musicLibrary/ButtonHover.opus",
	paintOneShot1: "musicLibrary/PaintOneShot1.opus"
};
let soundIdCounter = 0;
var SpatialAudio = class extends Script {
	constructor(listener, categoryVolumes) {
		super();
		this.listener = listener;
		this.categoryVolumes = categoryVolumes;
		this.audioLoader = new THREE.AudioLoader();
		this.soundLibrary = spatialSoundLibrary;
		this.activeSounds = /* @__PURE__ */ new Map();
		this.specificVolume = 1;
		this.category = "sfx";
		this.defaultRefDistance = 1;
		this.defaultRolloffFactor = 1;
	}
	/**
	* Plays a sound attached to a specific 3D object.
	* @param soundKey - Key from the soundLibrary.
	* @param targetObject - The object the sound should emanate
	*     from.
	* @param options - Optional settings \{ loop: boolean, volume:
	*     number, refDistance: number, rolloffFactor: number, onEnded: function
	*     \}.
	* @returns A unique ID for the playing sound instance, or null
	*     if failed.
	*/
	playSoundAtObject(soundKey, targetObject, options = {}) {
		if (!this.listener || !this.audioLoader || !targetObject) {
			console.error("SpatialAudio not properly initialized or targetObject missing.");
			return null;
		}
		const soundPath = this.soundLibrary[soundKey];
		if (!soundPath) {
			console.error(`SpatialAudio: Sound key "${soundKey}" not found.`);
			return null;
		}
		const soundId = ++soundIdCounter;
		const specificVolume = options.volume !== void 0 ? options.volume : this.specificVolume;
		const loop = options.loop || false;
		const refDistance = options.refDistance !== void 0 ? options.refDistance : this.defaultRefDistance;
		const rolloffFactor = options.rolloffFactor !== void 0 ? options.rolloffFactor : this.defaultRolloffFactor;
		console.log(`SpatialAudio: Loading sound "${soundKey}" (${soundPath})`);
		this.audioLoader.load(soundPath, (buffer) => {
			console.log(`SpatialAudio: Successfully loaded "${soundKey}"`);
			if (!this.listener) {
				console.error("SpatialAudio: Listener lost during load.");
				return;
			}
			const audio = new THREE.PositionalAudio(this.listener);
			audio.setBuffer(buffer);
			audio.setLoop(loop);
			audio.setRefDistance(refDistance);
			audio.setRolloffFactor(rolloffFactor);
			const effectiveVolume = this.categoryVolumes.getEffectiveVolume(this.category, specificVolume);
			audio.setVolume(effectiveVolume);
			targetObject.add(audio);
			this.activeSounds.set(soundId, {
				audio,
				target: targetObject,
				options
			});
			if (!loop) audio.onEnded = () => {
				console.log(`SpatialAudio: Sound "${soundKey}" (ID: ${soundId}) ended.`);
				this._cleanupSound(soundId);
				if (options.onEnded && typeof options.onEnded === "function") options.onEnded();
				audio.onEnded = () => {};
			};
			audio.play();
			console.log(`SpatialAudio: Playing "${soundKey}" (ID: ${soundId}) at object ${targetObject.name || targetObject.uuid}, Volume: ${effectiveVolume}`);
		}, (xhr) => {
			console.log(`SpatialAudio: Loading "${soundKey}" - ${(xhr.loaded / xhr.total * 100).toFixed(0)}% loaded`);
		}, (error) => {
			console.error(`SpatialAudio: Error loading sound "${soundKey}":`, error);
			this.activeSounds.delete(soundId);
		});
		return soundId;
	}
	/**
	* Stops a specific sound instance by its ID.
	* @param soundId - The ID returned by playSoundAtObject.
	*/
	stopSound(soundId) {
		const soundData = this.activeSounds.get(soundId);
		if (soundData) {
			console.log(`SpatialAudio: Stopping sound ID: ${soundId}`);
			if (soundData.audio.isPlaying) soundData.audio.stop();
			this._cleanupSound(soundId);
		} else console.warn(`SpatialAudio: Sound ID ${soundId} not found for stopping.`);
	}
	/**
	* Internal method to remove sound from object and map.
	* @param soundId - id
	*/
	_cleanupSound(soundId) {
		const soundData = this.activeSounds.get(soundId);
		if (soundData) {
			if (soundData.audio.isPlaying) try {
				soundData.audio.stop();
			} catch {}
			if (soundData.target && soundData.audio.parent === soundData.target) soundData.target.remove(soundData.audio);
			this.activeSounds.delete(soundId);
			console.log(`SpatialAudio: Cleaned up sound ID: ${soundId}`);
		}
	}
	/**
	* Sets the base specific volume for subsequently played spatial sounds.
	* Does NOT affect currently playing sounds (use updateAllVolumes for that).
	* @param level - Volume level (0.0 to 1.0).
	*/
	setVolume(level) {
		this.specificVolume = THREE.MathUtils.clamp(level, 0, 1);
		console.log(`SpatialAudio default specific volume set to: ${this.specificVolume}`);
	}
	/**
	* Updates the volume of all currently playing spatial sounds managed by this
	* instance.
	*/
	updateAllVolumes() {
		if (!this.categoryVolumes) return;
		console.log(`SpatialAudio: Updating volumes for ${this.activeSounds.size} active sounds.`);
		this.activeSounds.forEach((soundData) => {
			const specificVolume = soundData.options.volume !== void 0 ? soundData.options.volume : this.specificVolume;
			const effectiveVolume = this.categoryVolumes.getEffectiveVolume(this.category, specificVolume);
			soundData.audio.setVolume(effectiveVolume);
		});
	}
	destroy() {
		console.log("SpatialAudio Destroying...");
		Array.from(this.activeSounds.keys()).forEach((id) => this.stopSound(id));
		this.activeSounds.clear();
		console.log("SpatialAudio Destroyed.");
	}
};
//#endregion
//#region src/sound/SpeechRecognizer.ts
var SpeechRecognizer = class extends Script {
	static {
		this.dependencies = { soundOptions: SoundOptions };
	}
	constructor(soundSynthesizer) {
		super();
		this.soundSynthesizer = soundSynthesizer;
		this.isListening = false;
		this.lastTranscript = "";
		this.lastConfidence = 0;
		this.playActivationSounds = false;
		this._handleStart = () => {
			console.debug("SpeechRecognizer: Listening started.");
			this.dispatchEvent({ type: "start" });
			if (this.playActivationSounds) this.soundSynthesizer.playPresetTone("ACTIVATE");
		};
		this._handleResult = (event) => {
			let interimTranscript = "";
			let finalTranscript = "";
			let currentConfidence = 0;
			for (let i = event.resultIndex; i < event.results.length; ++i) {
				const result = event.results[i];
				const transcript = result[0].transcript;
				if (result.isFinal) {
					finalTranscript += transcript;
					currentConfidence = result[0].confidence;
				} else interimTranscript += transcript;
			}
			this.lastTranscript = finalTranscript.trim() || interimTranscript.trim();
			this.lastConfidence = currentConfidence;
			this.lastCommand = void 0;
			if (finalTranscript && this.options.commands.length > 0) {
				const upperTranscript = finalTranscript.trim().toUpperCase();
				for (const command of this.options.commands) if (upperTranscript.includes(command.toUpperCase()) && this.lastConfidence >= this.options.commandConfidenceThreshold) {
					this.lastCommand = command;
					console.debug(`SpeechRecognizer Detected Command: ${this.lastCommand}`);
					break;
				}
			}
			this.dispatchEvent({
				type: "result",
				originalEvent: event,
				transcript: this.lastTranscript,
				confidence: this.lastConfidence,
				command: this.lastCommand,
				isFinal: !!finalTranscript
			});
		};
		this._handleEnd = () => {
			this.isListening = false;
			this.dispatchEvent({ type: "end" });
			if (this.options.continuous && this.error !== "aborted" && this.error !== "no-speech") {
				console.debug("SpeechRecognizer: Restarting continuous listening...");
				setTimeout(() => this.start(), 100);
			} else if (this.playActivationSounds) this.soundSynthesizer.playPresetTone("DEACTIVATE");
		};
		this._handleError = (event) => {
			console.error("SpeechRecognizer: Error:", event.error);
			this.error = event.error;
			this.isListening = false;
			this.dispatchEvent({
				type: "error",
				error: event.error
			});
		};
	}
	init({ soundOptions }) {
		this.options = soundOptions.speechRecognizer;
		const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
		if (!SpeechRecognitionAPI) {
			console.warn("SpeechRecognizer: Speech Recognition API not supported in this browser.");
			this.error = "API not supported";
			return;
		}
		this.recognition = new SpeechRecognitionAPI();
		this.recognition.lang = this.options.lang;
		this.recognition.continuous = this.options.continuous;
		this.recognition.interimResults = this.options.interimResults;
		this.recognition.onstart = this._handleStart;
		this.recognition.onresult = this._handleResult;
		this.recognition.onend = this._handleEnd;
		this.recognition.onerror = this._handleError;
	}
	onSimulatorStarted() {
		this.playActivationSounds = this.options.playSimulatorActivationSounds;
	}
	start() {
		if (!this.recognition) {
			console.error("SpeechRecognizer: Not initialized.");
			return;
		}
		if (this.isListening) {
			console.warn("SpeechRecognizer: Already listening.");
			return;
		}
		try {
			this.lastTranscript = "";
			this.lastCommand = void 0;
			this.lastConfidence = 0;
			this.error = void 0;
			this.recognition.start();
			this.isListening = true;
			console.debug("SpeechRecognizer: Listening started.");
		} catch (e) {
			console.error("SpeechRecognizer: Error starting recognition:", e);
			this.error = e.message || "Start failed";
			this.isListening = false;
			this.dispatchEvent({
				type: "error",
				error: this.error
			});
		}
	}
	stop() {
		if (!this.recognition || !this.isListening) return;
		try {
			this.recognition.stop();
			console.debug("SpeechRecognizer: Stop requested.");
		} catch (e) {
			console.error("SpeechRecognizer: Error stopping recognition:", e);
			this.error = e.message || "Stop failed";
			this.isListening = false;
		}
	}
	getLastTranscript() {
		return this.lastTranscript;
	}
	getLastCommand() {
		return this.lastCommand;
	}
	getLastConfidence() {
		return this.lastConfidence;
	}
	destroy() {
		this.stop();
		if (this.recognition) {
			this.recognition.onstart = null;
			this.recognition.onresult = null;
			this.recognition.onend = null;
			this.recognition.onerror = null;
			this.recognition = void 0;
		}
	}
};
//#endregion
//#region src/sound/SpeechSynthesizer.ts
var SpeechSynthesizer = class extends Script {
	static {
		this.dependencies = { soundOptions: SoundOptions };
	}
	constructor(categoryVolumes, onStartCallback = () => {}, onEndCallback = () => {}, onErrorCallback = (_) => {}) {
		super();
		this.categoryVolumes = categoryVolumes;
		this.onStartCallback = onStartCallback;
		this.onEndCallback = onEndCallback;
		this.onErrorCallback = onErrorCallback;
		this.synth = typeof window !== "undefined" ? window.speechSynthesis : void 0;
		this.voices = [];
		this.isSpeaking = false;
		this.debug = false;
		this.specificVolume = 1;
		this.speechCategory = "speech";
		this.loadVoices = () => {
			if (!this.synth) return;
			this.voices = this.synth.getVoices();
			if (this.debug) console.log("SpeechSynthesizer: Voices loaded:", this.voices.length);
			this.selectedVoice = this.voices.find((voice) => voice.name.includes("Google") && voice.lang.startsWith("en")) || this.voices.find((voice) => voice.lang.startsWith("en"));
			if (this.selectedVoice) {
				if (this.debug) console.log("SpeechSynthesizer: Selected voice:", this.selectedVoice.name);
			} else console.warn("SpeechSynthesizer: No suitable default voice found.");
		};
		if (!this.synth) console.warn("SpeechSynthesizer: Speech Synthesis API not supported.");
		else {
			this.loadVoices();
			if (this.synth.onvoiceschanged !== void 0) this.synth.onvoiceschanged = this.loadVoices;
		}
		if (!this.categoryVolumes && this.synth) console.warn("SpeechSynthesizer: CategoryVolumes not found. Volume control will use specificVolume only.");
	}
	init({ soundOptions }) {
		this.options = soundOptions.speechSynthesizer;
		if (this.debug) console.log("SpeechSynthesizer initialized.");
	}
	setVolume(level) {
		this.specificVolume = THREE.MathUtils.clamp(level, 0, 1);
		console.log(`SpeechSynthesizer specific volume set to: ${this.specificVolume}`);
	}
	speak(text, lang = "en-US", pitch = 1, rate = 1) {
		return new Promise((resolve, reject) => {
			if (!this.synth) {
				console.warn("SpeechSynthesizer: Cannot speak. API not supported.");
				return reject(/* @__PURE__ */ new Error("Speech Synthesis API not supported."));
			}
			if (this.isSpeaking) {
				if (this.options.allowInterruptions) {
					console.warn("SpeechSynthesizer: Already speaking. Interrupting current speech.");
					this.cancel();
				} else {
					const errorMsg = "Already speaking and interruptions are not allowed.";
					console.warn(`SpeechSynthesizer: ${errorMsg}`);
					return reject(/* @__PURE__ */ new Error(errorMsg));
				}
			}
			const utterance = new SpeechSynthesisUtterance(text);
			utterance.onstart = () => {
				this.isSpeaking = true;
				console.log("SpeechSynthesizer: Speaking started.");
				if (this.onStartCallback) this.onStartCallback();
			};
			utterance.onend = () => {
				this.isSpeaking = false;
				console.log("SpeechSynthesizer: Speaking ended.");
				if (this.onEndCallback) this.onEndCallback();
				resolve();
			};
			utterance.onerror = (event) => {
				if (this.options.allowInterruptions && (event.error === "interrupted" || event.error === "canceled")) {
					console.warn(`SpeechSynthesizer: Speech utterance interrupted: ${event.error}`);
					return;
				}
				console.error("SpeechSynthesizer: Error occurred:", event.error);
				this.isSpeaking = false;
				this.onErrorCallback(/* @__PURE__ */ new Error(`Speech synthesis error code ${event.error}`));
				reject(event.error);
			};
			let voice = this.selectedVoice;
			if (!voice || !voice.lang.startsWith(lang.substring(0, 2))) voice = this.voices.find((v) => v.lang === lang && v.name.includes("Google")) || this.voices.find((v) => v.lang.startsWith(lang.substring(0, 2)) && v.name.includes("Google")) || this.voices.find((v) => v.lang === lang) || this.voices.find((v) => v.lang.startsWith(lang.substring(0, 2)));
			if (voice) {
				utterance.voice = voice;
				console.log(`SpeechSynthesizer: Using voice: ${voice.name} for lang ${lang}`);
			} else {
				utterance.lang = lang;
				console.warn(`SpeechSynthesizer: No specific voice found for lang ${lang}. Using browser default.`);
			}
			utterance.pitch = THREE.MathUtils.clamp(pitch, 0, 2);
			utterance.rate = THREE.MathUtils.clamp(rate, .1, 10);
			let effectiveVolume = this.specificVolume;
			if (this.categoryVolumes) effectiveVolume = this.categoryVolumes.getEffectiveVolume(this.speechCategory, this.specificVolume);
			else effectiveVolume = THREE.MathUtils.clamp(this.specificVolume, 0, 1);
			utterance.volume = effectiveVolume;
			console.log(`SpeechSynthesizer: Setting utterance volume to ${effectiveVolume}`);
			if (this.onBoundaryCallback) utterance.onboundary = (event) => this.onBoundaryCallback?.(event.charIndex);
			this.synth.speak(utterance);
		});
	}
	tts(text, lang, pitch, rate) {
		this.speak(text, lang, pitch, rate);
	}
	cancel() {
		if (this.synth && this.synth.speaking) {
			this.synth.cancel();
			this.isSpeaking = false;
			console.log("SpeechSynthesizer: Speech cancelled.");
		}
	}
	destroy() {
		this.cancel();
		if (this.synth && this.synth.onvoiceschanged !== void 0) this.synth.onvoiceschanged = null;
		this.voices = [];
		console.log("SpeechSynthesizer destroyed.");
	}
};
//#endregion
//#region src/sound/CoreSound.ts
var CoreSound = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.type = "CoreSound";
		this.name = "Core Sound";
		this.categoryVolumes = new CategoryVolumes();
		this.soundSynthesizer = new SoundSynthesizer();
		this.listener = new THREE.AudioListener();
	}
	static {
		this.dependencies = {
			camera: THREE.Camera,
			soundOptions: SoundOptions
		};
	}
	init({ camera, soundOptions }) {
		this.options = soundOptions;
		this.backgroundMusic = new BackgroundMusic(this.listener, this.categoryVolumes);
		this.spatialAudio = new SpatialAudio(this.listener, this.categoryVolumes);
		this.audioListener = new AudioListener();
		this.audioPlayer = new AudioPlayer({ sampleRate: 48e3 });
		this.audioPlayer.setCategoryVolumes(this.categoryVolumes);
		camera.add(this.listener);
		this.add(this.backgroundMusic);
		this.add(this.spatialAudio);
		this.add(this.audioListener);
		this.add(this.audioPlayer);
		this.add(this.soundSynthesizer);
		if (this.options.speechRecognizer.enabled) {
			this.speechRecognizer = new SpeechRecognizer(this.soundSynthesizer);
			this.add(this.speechRecognizer);
		}
		if (this.options.speechSynthesizer.enabled) {
			this.speechSynthesizer = new SpeechSynthesizer(this.categoryVolumes);
			this.add(this.speechSynthesizer);
		}
	}
	getAudioListener() {
		return this.listener;
	}
	setMasterVolume(level) {
		this.categoryVolumes.masterVolume = THREE.MathUtils.clamp(level, 0, 1);
		this.audioPlayer?.updateGainNodeVolume();
	}
	getMasterVolume() {
		return this.categoryVolumes.isMuted ? 0 : this.categoryVolumes.masterVolume;
	}
	setCategoryVolume(category, level) {
		if (category in this.categoryVolumes.volumes) this.categoryVolumes.volumes[category] = THREE.MathUtils.clamp(level, 0, 1);
	}
	getCategoryVolume(category) {
		return category in this.categoryVolumes.volumes ? this.categoryVolumes.volumes[category] : 1;
	}
	async enableAudio(options = {}) {
		const { streamToAI = true, accumulate = false } = options;
		if (streamToAI && this.speechRecognizer?.isListening) {
			console.log("Disabling SpeechRecognizer while streaming audio.");
			this.speechRecognizer.stop();
		}
		this.audioListener.setAIStreaming(streamToAI);
		await this.audioListener.startCapture({ accumulate });
	}
	disableAudio() {
		this.audioListener?.stopCapture();
	}
	/**
	* Starts recording audio with chunk accumulation
	*/
	async startRecording() {
		await this.audioListener.startCapture({ accumulate: true });
	}
	/**
	* Stops recording and returns the accumulated audio buffer
	*/
	stopRecording() {
		const buffer = this.audioListener.getAccumulatedBuffer();
		this.audioListener.stopCapture();
		return buffer;
	}
	/**
	* Gets the accumulated recording buffer without stopping
	*/
	getRecordedBuffer() {
		return this.audioListener.getAccumulatedBuffer();
	}
	/**
	* Clears the accumulated recording buffer
	*/
	clearRecordedBuffer() {
		this.audioListener.clearAccumulatedBuffer();
	}
	/**
	* Gets the sample rate being used for recording
	*/
	getRecordingSampleRate() {
		return this.audioListener.audioContext?.sampleRate || 48e3;
	}
	setAIStreaming(enabled) {
		this.audioListener?.setAIStreaming(enabled);
	}
	isAIStreamingEnabled() {
		return this.audioListener?.aiService !== null;
	}
	async playAIAudio(base64AudioData) {
		if (this.audioPlayer["options"].sampleRate !== 24e3) {
			this.audioPlayer["options"].sampleRate = 24e3;
			if (this.audioPlayer["audioContext"]) this.audioPlayer.stop();
		}
		await this.audioPlayer.playAudioChunk(base64AudioData);
	}
	stopAIAudio() {
		this.audioPlayer?.clearQueue();
	}
	isAIAudioPlaying() {
		return this.audioPlayer?.getIsPlaying();
	}
	/**
	* Plays a raw audio buffer (Int16 PCM data) with proper sample rate
	*/
	async playRecordedAudio(audioBuffer, sampleRate) {
		if (!audioBuffer) return;
		if (sampleRate && sampleRate !== this.audioPlayer["options"].sampleRate) {
			this.audioPlayer["options"].sampleRate = sampleRate;
			this.audioPlayer.stop();
		}
		const bytes = new Uint8Array(audioBuffer);
		let binary = "";
		for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
		const base64Audio = btoa(binary);
		await this.audioPlayer.playAudioChunk(base64Audio);
	}
	isAudioEnabled() {
		return this.audioListener?.getIsCapturing();
	}
	getLatestAudioBuffer() {
		return this.audioListener?.getLatestAudioBuffer();
	}
	clearLatestAudioBuffer() {
		this.audioListener?.clearLatestAudioBuffer();
	}
	getEffectiveVolume(category, specificVolume = 1) {
		return this.categoryVolumes.getEffectiveVolume(category, specificVolume);
	}
	muteAll() {
		this.categoryVolumes.isMuted = true;
	}
	unmuteAll() {
		this.categoryVolumes.isMuted = false;
	}
	destroy() {
		this.backgroundMusic?.destroy();
		this.spatialAudio?.destroy();
		this.speechRecognizer?.destroy();
		this.speechSynthesizer?.destroy();
		this.audioListener?.dispose();
		this.audioPlayer?.dispose();
		this.listener?.parent?.remove(this.listener);
	}
};
//#endregion
//#region src/splats/RadixSplatObject.ts
const splatObjectHooks = /* @__PURE__ */ new WeakMap();
function attachSplatManager(object, manager) {
	splatObjectHooks.get(object)?.attachManager(manager);
}
function detachSplatManager(object, manager) {
	splatObjectHooks.get(object)?.detachManager(manager);
}
function getSplatCollectionEntry(object) {
	const hooks = splatObjectHooks.get(object);
	if (!hooks) throw new Error("Invalid RadixSplatObject instance.");
	return hooks.getCollectionEntry();
}
function markSplatEntryLive(object, entry) {
	splatObjectHooks.get(object)?.markEntryLive(entry);
}
/**
* Computes the local axis-aligned bounding box of decoded Radix splats.
* When `centersOnly` is `false` (default), includes each visible splat's 1-sigma
* rotated covariance extent along X/Y/Z, matching Spark's `getBoundingBox(false)`.
*/
function computeRadixSplatBounds(data, radix, { centersOnly = false } = {}) {
	const box = new THREE.Box3();
	if (data.count <= 0) return box;
	const found = radix.Splats.find(data);
	if (!found) return box;
	if (centersOnly) {
		const center = {
			x: 0,
			y: 0,
			z: 0
		};
		for (let i = 0; i < data.count; i++) {
			radix.Splats.loadCenter(found.bundle, i, center);
			if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(center.z)) continue;
			box.min.x = Math.min(box.min.x, center.x);
			box.min.y = Math.min(box.min.y, center.y);
			box.min.z = Math.min(box.min.z, center.z);
			box.max.x = Math.max(box.max.x, center.x);
			box.max.y = Math.max(box.max.y, center.y);
			box.max.z = Math.max(box.max.z, center.z);
		}
		return box;
	}
	const splat = radix.Splats.makeSplat();
	const cov = {
		xx: 0,
		yy: 0,
		zz: 0,
		xy: 0,
		xz: 0,
		yz: 0
	};
	for (let i = 0; i < data.count; i++) {
		radix.Splats.load(found.bundle, i, splat);
		if (!(splat.opacity > 0)) continue;
		const { x, y, z } = splat.center;
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
		radix.SplatMath.covFromScaleQuat(splat.scales, splat.quaternion, cov);
		const ex = Math.sqrt(Math.max(0, cov.xx));
		const ey = Math.sqrt(Math.max(0, cov.yy));
		const ez = Math.sqrt(Math.max(0, cov.zz));
		box.min.x = Math.min(box.min.x, x - ex);
		box.min.y = Math.min(box.min.y, y - ey);
		box.min.z = Math.min(box.min.z, z - ez);
		box.max.x = Math.max(box.max.x, x + ex);
		box.max.y = Math.max(box.max.y, y + ey);
		box.max.z = Math.max(box.max.z, z + ez);
	}
	return box;
}
/**
* Scene-graph representation of a `@sparkjsdev/radix` 3D Gaussian Splat model.
*
* Unlike `@sparkjsdev/spark`'s `SplatMesh`, Radix separates GPU splat tables
* (`GpuArrays`) from a scene-wide `SplatRenderer` that globally sorts and draws
* an immutable `SplatCollection` in a single draw call. `RadixSplatObject`
* bridges that architecture to `THREE.Object3D` so transforms, `.visible`,
* `.opacity`, scene add/remove, bounding boxes, and `dispose()` work identically
* across XR Blocks scripts and `ModelViewer`.
*/
var RadixSplatObject = class extends THREE.Object3D {
	constructor({ gpuSplats, gpuShPalette, boundingBox, radix, options = {} }) {
		super();
		this.liveEntries = /* @__PURE__ */ new Set();
		this._opacity = 1;
		this.entryDirty = true;
		this.disposed = false;
		this.gpuResourcesDisposed = false;
		this.name = "RadixSplatObject";
		this.gpuSplats = gpuSplats;
		this.gpuShPalette = gpuShPalette;
		this.boundingBox = boundingBox.clone();
		this.count = gpuSplats.count;
		this.radix = radix;
		this.sh = options.sh;
		this._params = options.params ? { ...options.params } : void 0;
		const initialOpacity = options.opacity === void 0 ? 1 : Math.max(0, Math.min(1, options.opacity));
		this._opacity = initialOpacity;
		if (options.dynamicOpacity || initialOpacity < 1) this.ensureOpacityModifier();
		splatObjectHooks.set(this, {
			attachManager: (manager) => {
				this.manager = manager;
			},
			detachManager: (manager) => {
				if (this.manager === manager) this.manager = void 0;
			},
			getCollectionEntry: () => this.buildOrReuseCollectionEntry(),
			markEntryLive: (entry) => {
				if (!this.disposed) this.liveEntries.add(entry);
			}
		});
	}
	/** Whether `dispose()` has been called on this splat object. */
	get isDisposed() {
		return this.disposed;
	}
	/** Per-object Radix rendering parameter overrides. */
	get params() {
		return this._params;
	}
	set params(value) {
		this._params = value ? { ...value } : void 0;
		this.invalidateEntry();
		this.manager?.notifyChanged({
			collectionChanged: true,
			needsSort: true
		});
	}
	/** Per-object opacity multiplier in `[0, 1]`. */
	get opacity() {
		return this._opacity;
	}
	set opacity(value) {
		const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
		if (clamped === this._opacity) return;
		const wasPositive = this._opacity > 0;
		this._opacity = clamped;
		let entryInvalidated = false;
		if (clamped < 1 && !this.opacityUniform) {
			this.ensureOpacityModifier();
			this.invalidateEntry();
			entryInvalidated = true;
		} else if (this.opacityUniform) this.opacityUniform.value = clamped;
		const isPositive = clamped > 0;
		this.manager?.notifyChanged({
			collectionChanged: entryInvalidated || wasPositive !== isPositive,
			needsSort: wasPositive !== isPositive || isPositive
		});
	}
	/**
	* Releases GPU splat textures and unregisters from the scene's
	* `RadixSplatManager`. If an asynchronous WebGL2 CPU sort is currently in
	* flight for a collection referencing this object, GPU texture destruction is
	* deferred until Radix sweeps that retired collection.
	*/
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.activeEntry = void 0;
		const manager = this.manager;
		this.manager = void 0;
		manager?.unregister(this);
		if (this.liveEntries.size === 0) this.disposeGpuResources();
	}
	buildOrReuseCollectionEntry() {
		if (this.disposed) throw new Error("Cannot build a SplatCollection entry from a disposed RadixSplatObject.");
		if (!this.activeEntry || this.entryDirty) {
			this.entryDirty = false;
			const entryRef = {};
			const release = () => {
				if (entryRef.current) this.liveEntries.delete(entryRef.current);
				if (this.disposed && this.liveEntries.size === 0) this.disposeGpuResources();
			};
			const entry = this.customGenerator ? this.radix.SplatCollection.object({
				count: this.gpuSplats.count,
				generator: this.customGenerator,
				data: {
					splats: this.gpuSplats,
					shPalette: this.gpuShPalette
				},
				matrixWorld: () => this.matrixWorld,
				params: this._params,
				release
			}) : this.radix.SplatCollection.arrays(this.gpuSplats, {
				sh: this.sh,
				shPalette: this.gpuShPalette,
				matrixWorld: () => this.matrixWorld,
				params: this._params,
				release
			});
			entryRef.current = entry;
			this.activeEntry = entry;
		}
		return this.activeEntry;
	}
	invalidateEntry() {
		this.entryDirty = true;
		this.activeEntry = void 0;
	}
	ensureOpacityModifier() {
		if (this.opacityUniform) return;
		const uniformNode = this.radix.TSL.uniform(this._opacity);
		this.opacityUniform = uniformNode;
		this.customGenerator = this.radix.SplatGenerator.forArrays(this.gpuSplats, {
			sh: this.sh,
			shPalette: this.gpuShPalette,
			modifiers: [(splat) => {
				const modified = splat.toVar();
				modified.get("opacity").mulAssign(uniformNode);
				return modified;
			}]
		});
	}
	disposeGpuResources() {
		if (this.gpuResourcesDisposed) return;
		this.gpuResourcesDisposed = true;
		if (this.customGenerator) {
			this.radix.SplatProjector.dispose(this.customGenerator);
			this.customGenerator = void 0;
		}
		this.gpuSplats.dispose();
		this.gpuShPalette?.dispose();
	}
};
//#endregion
//#region src/splats/RadixSplatManager.ts
const XR_STEREO_VIEW_KEY = Symbol("xr-stereo-splat-view");
const managerModuleLoaders = /* @__PURE__ */ new WeakMap();
function defaultRadixLoader() {
	return import("@sparkjsdev/radix");
}
function loadManagerRadixModule(manager) {
	const load = managerModuleLoaders.get(manager);
	return load ? load() : defaultRadixLoader();
}
function isMountedAndVisibleInScene(object, scene) {
	let current = object;
	while (current !== null) {
		if (!current.visible) return false;
		if (current === scene) return true;
		current = current.parent;
	}
	return false;
}
/**
* Manages the shared `@sparkjsdev/radix` `SplatRenderer` for a `Core` scene.
*
* All registered and currently visible `RadixSplatObject` instances in the
* scene are coalesced into a single `SplatCollection` so Radix sorts and draws
* multiple 3DGS objects together in one global pass—using WebGPU compute
* shaders when `WebGPURenderer` runs on `WebGPUBackend`, or Radix's built-in
* WebGL2 + Web Worker CPU-sort fallback when `WebGPURenderer` runs with
* `forceWebGL: true` (for example on Android XR without WebXR-WebGPU flags).
*
* This manager is completely inert and performs zero dynamic imports until the
* first `RadixSplatObject` is registered.
*/
var RadixSplatManager = class {
	constructor(scene, getRenderer, getOptions, radixLoader = defaultRadixLoader) {
		this.scene = scene;
		this.getRenderer = getRenderer;
		this.getOptions = getOptions;
		this.objects = /* @__PURE__ */ new Set();
		this.lastEntries = [];
		this.collectionDirty = false;
		this.sortDirty = false;
		this.disposed = false;
		this.radixLoader = radixLoader;
		this.managerHandle = {
			unregister: (object) => this.unregister(object),
			notifyChanged: ({ collectionChanged = true, needsSort = false } = {}) => {
				if (collectionChanged) this.collectionDirty = true;
				if (needsSort) this.sortDirty = true;
			}
		};
		managerModuleLoaders.set(this, async () => {
			this.radixModule ??= await this.radixLoader();
			return this.radixModule;
		});
	}
	/** Whether `dispose()` has been called on this manager. */
	get isDisposed() {
		return this.disposed;
	}
	/** The active Radix `SplatRenderer`, once created on first splat registration. */
	get renderer() {
		return this.splatRenderer;
	}
	/**
	* Registers a `RadixSplatObject` with the scene's shared `SplatRenderer`,
	* lazily loading `@sparkjsdev/radix` and creating the renderer if needed.
	*/
	async register(object) {
		if (this.disposed) throw new Error("RadixSplatManager has been disposed.");
		if (object.isDisposed) throw new Error("Cannot register a disposed RadixSplatObject.");
		await this.ensureSplatRenderer();
		if (this.disposed) throw new Error("RadixSplatManager has been disposed.");
		if (object.isDisposed) return;
		if (!this.objects.has(object)) {
			this.objects.add(object);
			attachSplatManager(object, this.managerHandle);
			this.collectionDirty = true;
		}
		this.sync();
	}
	/** Removes a `RadixSplatObject` from tracking and updates the active collection. */
	unregister(object) {
		if (!this.objects.delete(object)) return;
		detachSplatManager(object, this.managerHandle);
		this.collectionDirty = true;
		this.sync();
	}
	/**
	* Reconciles the shared `SplatRenderer.collection` with all registered
	* `RadixSplatObject` instances that are currently mounted and visible in the
	* scene. Fast no-op when no Radix splats have been registered.
	*/
	sync() {
		if (this.disposed || !this.splatRenderer || !this.radixModule) return;
		const nextPairs = [];
		for (const object of this.objects) {
			if (object.isDisposed) {
				this.objects.delete(object);
				continue;
			}
			if (object.opacity <= 0) continue;
			if (!isMountedAndVisibleInScene(object, this.scene)) continue;
			nextPairs.push({
				object,
				entry: getSplatCollectionEntry(object)
			});
		}
		const nextEntries = nextPairs.map((pair) => pair.entry);
		if (this.collectionDirty || nextEntries.length !== this.lastEntries.length || nextEntries.some((entry, index) => entry !== this.lastEntries[index])) {
			this.collectionDirty = false;
			this.lastEntries = nextEntries;
			if (nextEntries.length === 0) {
				this.splatRenderer.collection = this.radixModule.SplatCollection.EMPTY;
				this.splatRenderer.visible = false;
				if (this.splatRenderer.sortMode === "cpu") for (const view of [...this.splatRenderer.views?.values() ?? []]) view.dispose();
			} else {
				for (const { object, entry } of nextPairs) markSplatEntryLive(object, entry);
				this.splatRenderer.visible = true;
				this.splatRenderer.collection = new this.radixModule.SplatCollection(nextEntries);
			}
		}
		if (this.sortDirty) {
			this.sortDirty = false;
			if (this.splatRenderer.sortMode === "cpu") this.splatRenderer.requestSort();
		}
	}
	/** Disposes the shared `SplatRenderer` and releases all tracked splat objects. */
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		const tracked = [...this.objects];
		this.objects.clear();
		this.lastEntries = [];
		if (this.splatRenderer) {
			this.splatRenderer.removeFromParent();
			this.splatRenderer.dispose();
			this.splatRenderer = void 0;
		}
		for (const object of tracked) {
			detachSplatManager(object, this.managerHandle);
			object.dispose();
		}
	}
	ensureSplatRenderer() {
		if (this.splatRenderer) return Promise.resolve(this.splatRenderer);
		if (this.initPromise) return this.initPromise;
		const activeRenderer = this.getRenderer();
		if (!isWebGPURenderer(activeRenderer)) return Promise.reject(/* @__PURE__ */ new Error("RadixSplatManager requires THREE.WebGPURenderer (enable via options.enableSplats() or options.enableWebGPU())."));
		this.initPromise = this.createSplatRenderer(activeRenderer).finally(() => {
			this.initPromise = void 0;
		});
		return this.initPromise;
	}
	async createSplatRenderer(webgpuRenderer) {
		const radix = await loadManagerRadixModule(this);
		if (this.disposed) throw new Error("RadixSplatManager was disposed during initialization.");
		const options = this.getOptions();
		if (options.sortWorkers !== void 0 && Number.isInteger(options.sortWorkers) && options.sortWorkers > 0) radix.SplatRenderer.sortWorkers = options.sortWorkers;
		const viewParams = {};
		if (options.maxStdDev !== void 0) viewParams.maxStdDev = options.maxStdDev;
		if (options.minAlpha !== void 0) viewParams.minAlpha = options.minAlpha;
		const objectParams = {};
		if (options.minContribution !== void 0) objectParams.minContribution = options.minContribution;
		if (options.minPixelRadius !== void 0) objectParams.minPixelRadius = options.minPixelRadius;
		if (options.maxPixelRadius !== void 0) objectParams.maxPixelRadius = options.maxPixelRadius;
		if (options.maxShDegree !== void 0) objectParams.maxShDegree = options.maxShDegree;
		const splatRenderer = new radix.SplatRenderer({
			renderer: webgpuRenderer,
			collection: radix.SplatCollection.EMPTY,
			method: options.method,
			sortBits: options.sortBits,
			params: Object.keys(viewParams).length > 0 ? viewParams : void 0,
			objectParams: Object.keys(objectParams).length > 0 ? objectParams : void 0,
			viewKey: (camera) => camera.isArrayCamera ? XR_STEREO_VIEW_KEY : camera
		});
		splatRenderer.name = "RadixSplatRenderer";
		splatRenderer.renderOrder = options.renderOrder;
		splatRenderer.visible = false;
		splatRenderer.raycast = () => {};
		splatRenderer.xb = { pointerEvents: "none" };
		this.scene.add(splatRenderer);
		this.splatRenderer = splatRenderer;
		return splatRenderer;
	}
};
//#endregion
//#region src/utils/DependencyInjection.ts
/**
* Call init on a script or subsystem with dependency injection.
*/
async function callInitWithDependencyInjection(script, registry, fallback) {
	const dependencies = script.constructor.dependencies;
	const optionalDependencies = script.constructor.optionalDependencies;
	if (dependencies == null && optionalDependencies == null) {
		await script.init(fallback);
		return;
	}
	const resolvedDependencies = Object.fromEntries(Object.entries(dependencies ?? {}).map(([key, value]) => {
		const dependency = registry.get(value);
		if (!dependency) throw new Error(`Dependency not found for key: ${value.name}`);
		return [key, dependency];
	}));
	for (const [key, value] of Object.entries(optionalDependencies ?? {})) resolvedDependencies[key] = registry.get(value);
	await script.init(resolvedDependencies);
}
//#endregion
//#region src/utils/CreateLoadingSpinner.ts
const BaseHTMLElement = typeof HTMLElement !== "undefined" ? HTMLElement : class {};
var LoadingSpinner = class LoadingSpinner extends BaseHTMLElement {
	static {
		this.style = `
    /* Styles for the wrapper that covers the screen */
    .wrapper {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background-color: rgba(0, 0, 0, 0.1);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 9999;
      transition: visibility 0s, opacity 0.2s linear;
    }

    /* The spinning circle */
    .spinner {
      border: 8px solid rgba(255, 255, 255, 0.3);
      border-left-color: #ffffff;
      border-radius: 50%;
      width: 60px;
      height: 60px;
      animation: spin 1s linear infinite;
    }

    /* The animation is safely scoped inside the shadow DOM */
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }`;
	}
	static {
		this.innerHTML = `
    <style>
      ${LoadingSpinner.style}
    </style>
    <div class="wrapper">
      <div class="spinner"></div>
    </div>
  `;
	}
	connectedCallback() {
		const shadowRoot = this.attachShadow({ mode: "open" });
		shadowRoot.innerHTML = LoadingSpinner.innerHTML;
	}
};
if (typeof HTMLElement !== "undefined" && typeof customElements !== "undefined" && !customElements.get("xb-blocks-loading-spinner")) customElements.define("xb-blocks-loading-spinner", LoadingSpinner);
function createLoadingSpinner() {
	if (typeof document === "undefined" || !document.body) return;
	return document.body.appendChild(document.createElement("xb-blocks-loading-spinner"));
}
//#endregion
//#region src/utils/LoadingSpinnerManager.ts
/**
* Manages the global THREE.DefaultLoadingManager instance for
* XRBlocks and handles communication of loading progress to the parent iframe.
* This module controls the visibility of a loading spinner
* in the DOM based on loading events.
*
* Import the single instance
* `loadingSpinnerManager` to use it throughout the application.
*/
var LoadingSpinnerManager = class {
	constructor() {
		this.isLoading = false;
		this.setupCallbacks();
	}
	showSpinner() {
		if (!this.spinnerElement) this.spinnerElement = createLoadingSpinner();
	}
	hideSpinner() {
		if (this.spinnerElement) {
			this.spinnerElement.remove();
			this.spinnerElement = void 0;
		}
	}
	setupCallbacks() {
		/**
		* Callback function for when the first loading item starts.
		* It sends an initial 'XR_LOADING_PROGRESS' message to the parent window.
		* Note: The spinner is now shown via a manual call to showSpinner()
		* @param _url - The URL of the item being loaded.
		* @param itemsLoaded - The number of items loaded so far.
		* @param itemsTotal - The total number of items to load.
		*/
		THREE.DefaultLoadingManager.onStart = (_url, itemsLoaded, itemsTotal) => {
			this.isLoading = true;
			if (typeof window !== "undefined") window.parent?.postMessage({
				type: "XR_LOADING_PROGRESS",
				payload: {
					progress: itemsLoaded / itemsTotal,
					message: "Loading assets..."
				}
			}, "*");
		};
		/**
		* Callback function for when a loading item progresses.
		* It sends a 'XR_LOADING_PROGRESS' message to the parent window with
		* updated progress.
		* @param _url - The URL of the item currently in progress.
		* @param itemsLoaded - The number of items loaded so far.
		* @param itemsTotal - The total number of items to load.
		*/
		THREE.DefaultLoadingManager.onProgress = (_url, itemsLoaded, itemsTotal) => {
			if (typeof window !== "undefined") window.parent?.postMessage({
				type: "XR_LOADING_PROGRESS",
				payload: {
					progress: itemsLoaded / itemsTotal,
					message: `Loading ${Math.round(itemsLoaded / itemsTotal * 100)}%`
				}
			}, "*");
		};
		/**
		* Callback function for when all loading items are complete.
		* It removes the loading spinner from the DOM and sends an
		* 'XR_LOADING_COMPLETE' message to the parent window.
		*/
		THREE.DefaultLoadingManager.onLoad = () => {
			this.isLoading = false;
			this.hideSpinner();
			if (typeof window !== "undefined") window.parent?.postMessage({ type: "XR_LOADING_COMPLETE" }, "*");
		};
		/**
		* Callback function for when a loading item encounters an error.
		* It removes the loading spinner from the DOM and sends an
		* 'XR_LOADING_ERROR' message to the parent window.
		* @param url - The URL of the item that failed to load.
		*/
		THREE.DefaultLoadingManager.onError = (url) => {
			this.isLoading = false;
			console.warn("XRBlocks: Error loading: " + url);
			this.hideSpinner();
			if (typeof window !== "undefined") window.parent?.postMessage({
				type: "XR_LOADING_ERROR",
				payload: {
					url,
					message: "Failed to load assets."
				}
			}, "*");
		};
	}
};
const loadingSpinnerManager = new LoadingSpinnerManager();
//#endregion
//#region src/utils/ObjectPlacement.ts
/**
* Utility functions for positioning and orienting objects in 3D
* space.
*/
const vector3 = new THREE.Vector3();
const vector3a = new THREE.Vector3();
const vector3b = new THREE.Vector3();
const matrix4 = new THREE.Matrix4();
/**
* Places and orients an object at a specific intersection point on another
* object's surface. The placed object's 'up' direction will align with the
* surface normal at the intersection, and its 'forward' direction will point
* towards a specified target object (e.g., the camera), but constrained to the
* surface plane.
*
* This is useful for placing objects on walls or floors so they sit flat
* against the surface but still turn to face the user.
*
* @param obj - The object to be placed and oriented.
* @param intersection - The intersection data from a
*     raycast,
* containing the point and normal of the surface. The normal is assumed to be
* in local space.
* @param target - The object that `obj` should face (e.g., the
*     camera).
* @returns The modified `obj`.
*/
function placeObjectAtIntersectionFacingTarget(obj, intersection, target) {
	obj.position.copy(intersection.point);
	intersection.object.updateWorldMatrix(true, false);
	const worldNormal = vector3b.copy(intersection.normal).transformDirection(intersection.object.matrixWorld);
	const forwardVector = target.getWorldPosition(vector3).sub(obj.position).cross(worldNormal).cross(worldNormal).multiplyScalar(-1).normalize();
	const rightVector = vector3a.crossVectors(worldNormal, forwardVector);
	matrix4.makeBasis(rightVector, worldNormal, forwardVector);
	obj.quaternion.setFromRotationMatrix(matrix4);
	return obj;
}
//#endregion
//#region src/world/objects/DetectedObject.ts
/**
* Represents a single detected object in the XR environment and holds metadata
* about the object's properties. Note: 3D object position is stored in the
* position property of `Three.Object3D`.
*/
var DetectedObject = class extends THREE.Object3D {
	/**
	* @param label - The semantic label of the object.
	* @param image - The base64 encoded cropped image of the object.
	* @param detection2DBoundingBox - The 2D bounding box of the detected object in normalized screen
	* coordinates. Values are between 0 and 1. Centerpoint of this bounding is
	* used for backproject to obtain 3D object position (i.e., this.position).
	* @param data - Additional properties from the detector.
	* This includes any object proparties that is requested through the
	* schema but is not assigned a class property by default (e.g., color, size).
	*/
	constructor(label, image, detection2DBoundingBox, data) {
		super();
		this.label = label;
		this.image = image;
		this.detection2DBoundingBox = detection2DBoundingBox;
		this.data = data;
	}
};
//#endregion
//#region src/world/objects/ObjectDetectorBackend.ts
const DEBUG_FONT_URL = "https://cdn.jsdelivr.net/npm/three@0.186.0/examples/fonts/helvetiker_regular.typeface.json";
let cachedFontPromise = null;
function loadDebugFont() {
	if (!cachedFontPromise) cachedFontPromise = new FontLoader().loadAsync(DEBUG_FONT_URL);
	return cachedFontPromise;
}
/**
* Base class for object detector backends.
* Handles the orchestration of capturing snapshots, running detection,
* and creating visual representations.
*
* T - The type of additional data associated with the detected object.
*/
var BaseDetectorBackend$1 = class {
	constructor(context) {
		this.context = context;
	}
	async run(depthMeshSnapshot, cameraParametersSnapshot, snapshotOverride) {
		if (!await this.isAvailable()) return [];
		const snapshot = snapshotOverride ?? await this.getSnapshot();
		if (!snapshot) return [];
		let normalizedDetections = [];
		try {
			normalizedDetections = await this.detect(snapshot);
		} catch (error) {
			console.error("Object detection backend failed:", error);
			return [];
		}
		if (this.context.options.objects.showDebugVisualizations) this.visualize(snapshot, normalizedDetections);
		const detectionPromises = normalizedDetections.map(async (item) => {
			const boundingBox = new THREE.Box2(new THREE.Vector2(item.xmin, item.ymin), new THREE.Vector2(item.xmax, item.ymax));
			const center = new THREE.Vector2();
			boundingBox.getCenter(center);
			const worldCoordinates = transformRgbUvToWorld(center, depthMeshSnapshot, cameraParametersSnapshot);
			if (worldCoordinates) {
				const { worldPosition } = worldCoordinates;
				const margin = this.context.options.objects.objectImageMargin;
				const cropBox = boundingBox.clone();
				cropBox.min.subScalar(margin);
				cropBox.max.addScalar(margin);
				const imageSource = snapshot.imageData || snapshot.base64;
				if (!imageSource) throw new Error("No valid snapshot data for cropping");
				const objectImage = await cropImage(imageSource, cropBox);
				const object = new DetectedObject(item.objectName, objectImage, boundingBox, item.additionalData);
				object.position.copy(worldPosition);
				if (this.context.debugVisualsGroup) this.createDebugVisual(object);
				return object;
			}
			return null;
		});
		return (await Promise.all(detectionPromises)).filter((obj) => obj !== null && obj !== void 0);
	}
	dispose() {}
	/**
	* Creates a debug visual representation for a detected object in the 3D scene.
	*
	* @param object - The detected object to visualize.
	*/
	async createDebugVisual(object) {
		const sphere = new THREE.Mesh(new THREE.SphereGeometry(.03, 16, 16), new THREE.MeshBasicMaterial({ color: 4282549748 }));
		sphere.position.copy(object.position);
		try {
			const font = await loadDebugFont();
			const geometry = new TextGeometry(object.label, {
				font,
				size: .05,
				depth: .005
			});
			geometry.computeBoundingBox();
			if (geometry.boundingBox) {
				const xOffset = -(geometry.boundingBox.max.x - geometry.boundingBox.min.x) / 2;
				geometry.translate(xOffset, 0, 0);
			}
			const textMaterial = new THREE.MeshBasicMaterial({ color: 16777215 });
			const textLabel = new THREE.Mesh(geometry, textMaterial);
			textLabel.position.copy(sphere.position);
			textLabel.position.y += .04;
			this.context.debugVisualsGroup.add(sphere, textLabel);
		} catch (error) {
			console.warn("Failed to load debug font for object detection label:", error);
			this.context.debugVisualsGroup.add(sphere);
		}
	}
	/**
	* Visualizes the detections by drawing bounding boxes on a canvas and downloading the image.
	* This is used for debugging detection results.
	*
	* @param snapshot - The camera snapshot used for detection.
	* @param detections - The array of normalized detections to draw.
	*/
	visualize(snapshot, detections) {
		const canvas = document.createElement("canvas");
		const ctx = canvas.getContext("2d");
		const drawDetectionsAndDownload = () => {
			detections.forEach((item) => {
				const rectX = item.xmin * canvas.width;
				const rectY = item.ymin * canvas.height;
				const rectWidth = (item.xmax - item.xmin) * canvas.width;
				const rectHeight = (item.ymax - item.ymin) * canvas.height;
				ctx.strokeStyle = "#FF0000";
				ctx.lineWidth = Math.max(2, canvas.width / 400);
				ctx.strokeRect(rectX, rectY, rectWidth, rectHeight);
				const text = item.objectName;
				const fontSize = Math.max(16, canvas.width / 80);
				ctx.font = `bold ${fontSize}px sans-serif`;
				ctx.textBaseline = "bottom";
				const textMetrics = ctx.measureText(text);
				ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
				ctx.fillRect(rectX, rectY - fontSize, textMetrics.width + 8, fontSize + 4);
				ctx.fillStyle = "#FFFFFF";
				ctx.fillText(text, rectX + 4, rectY + 2);
			});
			const timestamp = (/* @__PURE__ */ new Date()).toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "-");
			const link = document.createElement("a");
			link.download = `detection_debug_${timestamp}.png`;
			link.href = canvas.toDataURL("image/png");
			link.click();
		};
		if (snapshot.imageData) {
			canvas.width = snapshot.imageData.width;
			canvas.height = snapshot.imageData.height;
			ctx.putImageData(snapshot.imageData, 0, 0);
			drawDetectionsAndDownload();
		} else if (snapshot.base64) {
			const img = new Image();
			img.onload = () => {
				canvas.width = img.naturalWidth;
				canvas.height = img.naturalHeight;
				ctx.drawImage(img, 0, 0);
				drawDetectionsAndDownload();
			};
			img.src = snapshot.base64;
		}
	}
};
//#endregion
//#region src/world/objects/backends/GeminiDetectorBackend.ts
/**
* Object detector backend implementation using Gemini via the AI service.
* Sends image data to a remote model for detection.
*
* T - The type of additional data associated with the detected object.
*/
var GeminiDetectorBackend = class extends BaseDetectorBackend$1 {
	constructor(..._args) {
		super(..._args);
		this.hasWarnedUnavailable = false;
	}
	async isAvailable() {
		if (!this.context.ai) {
			if (!this.hasWarnedUnavailable) {
				this.hasWarnedUnavailable = true;
				console.warn("GeminiDetectorBackend is not available: AI dependency is missing. Call options.enableAI() to use the Gemini backend, or configure options.world.objects.backendConfig.activeBackend for an on-device backend.");
			}
			return false;
		}
		return !!this.context.ai.isAvailable();
	}
	async getSnapshot() {
		const base64Image = await this.context.deviceCamera.getSnapshot({ outputFormat: "base64" });
		if (!base64Image) return null;
		return { base64: base64Image };
	}
	buildGeminiConfig() {
		const geminiOptions = this.context.options.objects.backendConfig.gemini;
		return {
			generation_config: {
				thinking_level: "low",
				...geminiOptions.generationConfig ?? {}
			},
			system_instruction: geminiOptions.systemInstruction,
			response_format: [{
				type: "text",
				mime_type: "application/json",
				schema: geminiOptions.responseSchema
			}]
		};
	}
	async detect(snapshot) {
		const geminiOptions = this.context.aiOptions?.gemini ?? this.context.ai?.options?.gemini;
		if (!geminiOptions) return [];
		const { mimeType, strippedBase64 } = parseBase64DataURL(snapshot.base64);
		const config = this.buildGeminiConfig();
		const originalGeminiConfig = geminiOptions.config;
		geminiOptions.config = config;
		const textPrompt = "What do you see in this image?";
		let backendResponse = null;
		try {
			backendResponse = await this.context.ai.model.query({
				type: "multiPart",
				parts: [{ inlineData: {
					mimeType: mimeType || void 0,
					data: strippedBase64
				} }, { text: textPrompt }]
			});
		} catch (e) {
			console.error("Gemini detection failed", e);
			return [];
		} finally {
			geminiOptions.config = originalGeminiConfig ?? {};
		}
		return this.normalizeDetections(backendResponse);
	}
	normalizeDetections(backendResponse) {
		let parsedResponse;
		try {
			if (backendResponse && backendResponse.text) parsedResponse = JSON.parse(backendResponse.text);
			else return [];
		} catch (e) {
			console.warn("Error while normalizing detections in Gemini Response", e);
			return [];
		}
		if (!Array.isArray(parsedResponse)) return [];
		return parsedResponse.reduce((acc, item) => {
			const { ymin, xmin, ymax, xmax, objectName, ...additionalData } = item || {};
			if ([
				ymin,
				xmin,
				ymax,
				xmax
			].every((coord) => typeof coord === "number")) acc.push({
				ymin: ymin / 1e3,
				xmin: xmin / 1e3,
				ymax: ymax / 1e3,
				xmax: xmax / 1e3,
				objectName: objectName || "unknown",
				additionalData
			});
			return acc;
		}, []);
	}
};
//#endregion
//#region src/world/objects/backends/MediaPipeDetectorBackend.ts
let FilesetResolver$3;
let ObjectDetector$1;
async function loadMediaPipeModule$3() {
	if (FilesetResolver$3 && ObjectDetector$1) return;
	try {
		const mediapipeModule = await import("@mediapipe/tasks-vision");
		FilesetResolver$3 = mediapipeModule.FilesetResolver;
		ObjectDetector$1 = mediapipeModule.ObjectDetector;
		console.log("'@mediapipe/tasks-vision' module loaded successfully.");
	} catch (error) {
		console.error("Failed to load MediaPipe module:", error);
		throw error;
	}
}
/**
* Object detector backend implementation using MediaPipe's Object Detector.
* Runs locally on the device.
*
* T - The type of additional data associated with the detected object (not used currently).
*/
var MediaPipeDetectorBackend$1 = class extends BaseDetectorBackend$1 {
	constructor(context) {
		super(context);
		this.objectDetector = null;
		this.initializationPromise = this.tryInitializeObjectDetector();
	}
	async isAvailable() {
		try {
			await this.initializationPromise;
			return true;
		} catch (e) {
			console.error("MediaPipe Object Detector is not available:", e);
			return false;
		}
	}
	async getSnapshot() {
		const imageData = await this.context.deviceCamera.getSnapshot({ outputFormat: "imageData" });
		if (!imageData) return null;
		return { imageData };
	}
	async detect(snapshot) {
		await this.initializationPromise;
		if (!this.objectDetector) return [];
		const backendResponse = this.objectDetector.detect(snapshot.imageData);
		if (!backendResponse) return [];
		const width = snapshot.imageData.width;
		const height = snapshot.imageData.height;
		return this.normalizeDetections(backendResponse, width, height);
	}
	normalizeDetections(backendResponse, width, height) {
		return backendResponse.detections.reduce((acc, detection) => {
			const box = detection.boundingBox;
			if (box) {
				const category = detection.categories?.[0];
				const objectName = category?.categoryName || category?.displayName || "unknown";
				acc.push({
					ymin: box.originY / height,
					xmin: box.originX / width,
					ymax: (box.originY + box.height) / height,
					xmax: (box.originX + box.width) / width,
					objectName
				});
			}
			return acc;
		}, []);
	}
	/**
	* Initializes the MediaPipe Object Detector if it has not already been initialized.
	* Loads the fileset resolver for vision tasks and creates the detector instance
	* with the configured model asset path and score threshold.
	*/
	async tryInitializeObjectDetector() {
		if (this.objectDetector) return;
		await loadMediaPipeModule$3();
		const mediapipeOptions = this.context.options.objects.backendConfig.mediapipe;
		const vision = await FilesetResolver$3.forVisionTasks(mediapipeOptions.wasmFilesUrl);
		this.objectDetector = await ObjectDetector$1.createFromOptions(vision, {
			baseOptions: { modelAssetPath: mediapipeOptions.modelAssetPath },
			scoreThreshold: mediapipeOptions.scoreThreshold
		});
	}
};
//#endregion
//#region src/world/objects/ObjectDetector.ts
/**
* Detects objects in the user's environment using a specified backend.
* It queries an AI model with the device camera feed and returns located
* objects with 2D and 3D positioning data.
*/
var ObjectDetector = class extends Script {
	constructor(..._args) {
		super(..._args);
		this._detectedObjects = /* @__PURE__ */ new Map();
		this._detectorBackends = /* @__PURE__ */ new Map();
		this.activeClients = /* @__PURE__ */ new Set();
		this.currentDetectionPromise = null;
		this.pendingDetectionPromise = null;
		this.lastContinuousDetectionStartedAtMs = -Infinity;
		this.initialized = false;
		this.disposed = false;
		this.detectedObjects = [];
	}
	static {
		this.dependencies = {
			options: WorldOptions,
			deviceCamera: XRDeviceCamera,
			depth: Depth,
			camera: THREE.Camera,
			rendererHolder: RendererHolder
		};
	}
	static {
		this.optionalDependencies = {
			ai: AI,
			aiOptions: AIOptions
		};
	}
	/**
	* Target device profile used to look up RGB camera intrinsics and pose
	* for converting detection bounding boxes into world space. Follows the
	* device camera's `targetDevice` unless assigned here. Assign `undefined` to
	* follow it again; unknown profile keys throw.
	*/
	get targetDevice() {
		return this.targetDeviceOverride ?? this.deviceCamera?.targetDevice ?? resolveDeviceCameraTarget();
	}
	set targetDevice(targetDevice) {
		if (targetDevice !== void 0) assertDeviceCameraTarget(targetDevice);
		this.targetDeviceOverride = targetDevice;
	}
	/**
	* Initializes the ObjectDetector.
	* @override
	*/
	init({ options, ai, aiOptions, deviceCamera, depth, camera, rendererHolder }) {
		this.options = options;
		this.ai = ai;
		this.aiOptions = aiOptions;
		this.deviceCamera = deviceCamera;
		this.depth = depth;
		this.camera = camera;
		this.renderer = rendererHolder.renderer;
		this.initialized = true;
		this.disposed = false;
		if (this.options.objects.showDebugVisualizations) {
			this._debugVisualsGroup = new THREE.Group();
			this._debugVisualsGroup.raycast = () => {};
			this.add(this._debugVisualsGroup);
		}
	}
	/**
	* Starts continuous object detection for the given client.
	* Detection starts on the next update after initialization.
	* @param client - The client object requesting object detection.
	*/
	start(client) {
		if (this.activeClients.has(client)) return;
		this.activeClients.add(client);
	}
	/**
	* Stops continuous object detection for the given client.
	* If this was the last client, stops the background detection loop.
	* @param client - The client object that no longer needs object detection.
	*/
	stop(client) {
		this.activeClients.delete(client);
	}
	/**
	* Called per frame by the engine. If there are active clients,
	* ensures the continuous object detection is running.
	*/
	update() {
		if (!this.initialized || this.activeClients.size === 0 || this.currentDetectionPromise || this.pendingDetectionPromise) return;
		const pollingIntervalMs = this.options.objects.pollingIntervalMs;
		if (pollingIntervalMs > 0 && performance.now() - this.lastContinuousDetectionStartedAtMs < pollingIntervalMs) return;
		this.runContinuousDetection();
	}
	runContinuousDetection() {
		if (this.currentDetectionPromise || this.pendingDetectionPromise) return;
		this.lastContinuousDetectionStartedAtMs = performance.now();
		this.currentDetectionPromise = this.runDetectionInternal().then((results) => {
			if (!this.disposed) this.detectedObjects = results;
			return results;
		}).finally(() => {
			this.currentDetectionPromise = null;
		});
	}
	/**
	* Runs object detection or returns the ongoing detection promise.
	*
	* - If continuous detection is started (has active clients), returns the
	*   promise for the next detection result.
	* - If continuous detection is not started, performs a one-off detection and
	*   returns the result. If a one-off detection is already in progress, returns
	*   the promise for that ongoing detection.
	* - Supplying a snapshot or backend queues a separate one-off run after
	*   pending detections, without changing the continuous detector's options.
	*   Supplied snapshots retain the camera pose and depth at submission time.
	*   Simulator ground truth, when installed, still takes precedence.
	*
	* @param options - Optional inputs for this run only.
	* @returns A promise that resolves with an
	* array of detected `DetectedObject` instances.
	* @throws If an explicit backend or snapshot is invalid, or the detector
	* is disposed before a queued request starts.
	*/
	runDetection(options = {}) {
		if (this.disposed) return Promise.reject(/* @__PURE__ */ new Error("ObjectDetector has been disposed."));
		if (!this.initialized) return Promise.reject(/* @__PURE__ */ new Error("ObjectDetector is not initialized."));
		if (options.backend !== void 0 || options.snapshot !== void 0) return this.runDetectionWithOverrides(options);
		if (this.currentDetectionPromise) return this.currentDetectionPromise;
		if (this.pendingDetectionPromise) return this.pendingDetectionPromise;
		if (this.activeClients.size > 0) {
			this.runContinuousDetection();
			return this.currentDetectionPromise;
		}
		return this.runOneOffDetection();
	}
	async runDetectionWithOverrides(options) {
		const backend = options.backend ?? this.options.objects.backendConfig.activeBackend;
		if (backend !== "gemini" && backend !== "mediapipe") throw new Error(`ObjectDetector backend '${backend}' is not supported.`);
		const snapshot = options.snapshot === void 0 ? void 0 : { ...options.snapshot };
		const requiredField = backend === "gemini" ? "base64" : "imageData";
		if (snapshot && !snapshot[requiredField]) throw new Error(`ObjectDetector snapshot for '${backend}' must include ${requiredField}.`);
		const frame = snapshot && !this.simulatorSource ? this.captureDetectionFrame() : void 0;
		const run = () => this.runOneOffDetection({
			backend,
			snapshot
		}, frame);
		const previous = this.pendingDetectionPromise ?? this.currentDetectionPromise;
		const pending = (previous ? previous.then(run, run) : run()).finally(() => {
			if (this.pendingDetectionPromise === pending) this.pendingDetectionPromise = null;
		});
		this.pendingDetectionPromise = pending;
		return pending;
	}
	runOneOffDetection(options = {}, frame) {
		const current = this.runDetectionInternal(options, frame).finally(() => {
			if (this.currentDetectionPromise === current) this.currentDetectionPromise = null;
		});
		this.currentDetectionPromise = current;
		return current;
	}
	/** Installs or removes the desktop simulator's ground-truth detector. */
	setSimulatorSource(source) {
		this.simulatorSource = source;
		return this;
	}
	async runDetectionInternal(options = {}, frame) {
		let detectionFrame = frame;
		try {
			if (this.disposed) throw new Error("ObjectDetector has been disposed.");
			this.clearDetectedObjects();
			if (this.simulatorSource) {
				const detectedObjects = this.simulatorSource.detect().map((input) => {
					const object = new DetectedObject(input.label, null, input.boundingBox, input.data ?? {});
					object.position.copy(input.position);
					return object;
				});
				for (const object of detectedObjects) {
					this._detectedObjects.set(object.uuid, object);
					this.add(object);
				}
				return detectedObjects;
			}
			if (detectionFrame === void 0) detectionFrame = this.captureDetectionFrame();
			if (!detectionFrame) return [];
			const context = this.getDetectorContext();
			const activeBackend = options.backend ?? this.options.objects.backendConfig.activeBackend;
			const detectorBackendPromise = this.getOrCreateDetectorBackend(activeBackend, context);
			let detectorBackend;
			try {
				detectorBackend = await detectorBackendPromise;
			} catch (error) {
				console.warn(`Failed to load or initialize ObjectDetector backend '${activeBackend}':`, error);
				return [];
			}
			if (this.disposed) return [];
			const detectedObjects = await detectorBackend.run(detectionFrame.depthMeshSnapshot, detectionFrame.cameraParametersSnapshot, options.snapshot);
			if (this.disposed) return [];
			for (const obj of detectedObjects) {
				this._detectedObjects.set(obj.uuid, obj);
				this.add(obj);
			}
			return detectedObjects;
		} finally {
			if (detectionFrame) this.disposeDepthMeshSnapshot(detectionFrame.depthMeshSnapshot);
		}
	}
	captureDetectionFrame() {
		const cameraParametersSnapshot = getCameraParametersSnapshot(this.camera, this.renderer.xr.getCamera(), this.deviceCamera, this.targetDevice);
		return cameraParametersSnapshot ? {
			cameraParametersSnapshot,
			depthMeshSnapshot: this.getDepthMeshSnapshot()
		} : null;
	}
	getDetectorContext() {
		return {
			options: this.options,
			ai: this.ai,
			aiOptions: this.aiOptions,
			deviceCamera: this.deviceCamera,
			debugVisualsGroup: this._debugVisualsGroup
		};
	}
	getOrCreateDetectorBackend(activeBackend, context) {
		let detectorBackendPromise = this._detectorBackends.get(activeBackend);
		if (!detectorBackendPromise) {
			detectorBackendPromise = (async () => {
				switch (activeBackend) {
					case "gemini": return new GeminiDetectorBackend(context);
					case "mediapipe": return new MediaPipeDetectorBackend$1(context);
					default: throw new Error(`ObjectDetector backend '${activeBackend}' is not supported.`);
				}
			})();
			this._detectorBackends.set(activeBackend, detectorBackendPromise);
		}
		return detectorBackendPromise;
	}
	getDepthMeshSnapshot() {
		const depthMesh = this.depth.depthMesh;
		const clonedGeometry = (this.depth.options.depthMesh.updateFullResolutionGeometry ? depthMesh.geometry : depthMesh.downsampledGeometry || depthMesh.geometry).clone();
		clonedGeometry.computeBoundingSphere();
		clonedGeometry.computeBoundingBox();
		const depthMeshSnapshot = new THREE.Mesh(clonedGeometry, new THREE.MeshBasicMaterial());
		depthMesh.getWorldPosition(depthMeshSnapshot.position);
		depthMesh.getWorldQuaternion(depthMeshSnapshot.quaternion);
		depthMesh.getWorldScale(depthMeshSnapshot.scale);
		depthMeshSnapshot.updateMatrixWorld(true);
		return depthMeshSnapshot;
	}
	/**
	* Retrieves a list of currently detected objects.
	*
	* @param label - The semantic label to filter by (e.g., 'chair'). If null,
	* all objects are returned.
	* @returns An array of `Object` instances.
	*/
	get(label = null) {
		const allObjects = Array.from(this._detectedObjects.values());
		if (!label) return allObjects;
		return allObjects.filter((obj) => obj.label === label);
	}
	/**
	* Removes all currently detected objects from the scene and internal
	* tracking.
	*/
	clear() {
		this.clearDetectedObjects();
		this.detectedObjects = [];
		return this;
	}
	clearDetectedObjects() {
		for (const obj of this._detectedObjects.values()) {
			disposeObjectTree(obj);
			this.remove(obj);
		}
		this._detectedObjects.clear();
		if (this._debugVisualsGroup) disposeObjectChildren(this._debugVisualsGroup);
	}
	disposeDepthMeshSnapshot(depthMeshSnapshot) {
		depthMeshSnapshot.geometry.dispose();
		disposeMaterial(depthMeshSnapshot.material);
	}
	/**
	* Toggles the visibility of all debug visualizations for detected objects.
	* @param visible - Whether the visualizations should be visible.
	*/
	showDebugVisualizations(visible = true) {
		if (this._debugVisualsGroup) this._debugVisualsGroup.visible = visible;
	}
	dispose() {
		this.initialized = false;
		this.disposed = true;
		this.activeClients.clear();
		disposeObjectChildren(this);
		this.clear();
		for (const backendPromise of this._detectorBackends.values()) backendPromise.then((backend) => backend.dispose?.()).catch(() => {});
		this._detectorBackends.clear();
		this.simulatorSource = void 0;
	}
};
//#endregion
//#region src/world/planes/PlaneGeometry.ts
/**
* Builds an XZ-plane ShapeGeometry whose front-face normal points along +Y,
* matching WebXR `XRPlane.planeSpace` and `SimulatorPlane` conventions while
* preserving local `(x, 0, z)` polygon coordinates.
*/
function createPlaneGeometryFromXZ(polygon) {
	const shape = new THREE.Shape(polygon.map((point) => new THREE.Vector2(point.x, -point.z)));
	const geometry = new THREE.ShapeGeometry(shape);
	geometry.rotateX(-Math.PI / 2);
	return geometry;
}
/**
* Builds an XZ-plane ShapeGeometry from 2D `(x, z)` simulator polygon points
* with a `+Y` front-face normal.
*/
function createPlaneGeometryFromVector2(polygon) {
	const shape = new THREE.Shape(polygon.map((point) => new THREE.Vector2(point.x, -point.y)));
	const geometry = new THREE.ShapeGeometry(shape);
	geometry.rotateX(-Math.PI / 2);
	return geometry;
}
//#endregion
//#region src/world/planes/DetectedPlane.ts
/**
* Represents a single detected plane in the XR environment. It's a THREE.Mesh
* that also holds metadata about the plane's properties.
* Note: This requires chrome://flags/#openxr-spatial-entities to be enabled.
*/
var DetectedPlane = class extends THREE.Mesh {
	/**
	* @param xrPlane - The plane object from the WebXR API.
	* @param material - The material for the mesh.
	*/
	constructor(xrPlane, material, simulatorPlane) {
		let geometry;
		if (xrPlane) geometry = createPlaneGeometryFromXZ(xrPlane.polygon);
		else if (simulatorPlane) geometry = createPlaneGeometryFromVector2(simulatorPlane.polygon);
		super(geometry, material);
		this.xrPlane = xrPlane;
		this.simulatorPlane = simulatorPlane;
		if (xrPlane) {
			this.label = xrPlane.semanticLabel;
			this.orientation = xrPlane.orientation;
		} else if (simulatorPlane) {
			this.label = simulatorPlane.label || simulatorPlane.type;
			this.orientation = simulatorPlane.type;
			this.position.copy(simulatorPlane.position);
			this.quaternion.copy(simulatorPlane.quaternion);
		}
	}
};
//#endregion
//#region src/world/planes/PlaneDetector.ts
/**
* Detects and manages real-world planes provided by the WebXR Plane Detection
* API. It creates, updates, and removes `Plane` mesh objects in the scene.
*/
var PlaneDetector = class extends Script {
	static {
		this.dependencies = {
			options: WorldOptions,
			rendererHolder: RendererHolder
		};
	}
	constructor() {
		super();
		this._detectedPlanes = /* @__PURE__ */ new Map();
		this._lastChangedTimes = /* @__PURE__ */ new WeakMap();
		this.usingSimulatorPlanes = false;
		this.xb = { pointerEvents: "none" };
	}
	/**
	* Initializes the PlaneDetector.
	*/
	init({ options, rendererHolder }) {
		this.renderer = rendererHolder.renderer;
		if (options.planes.showDebugVisualizations) {
			this.xb = {
				...this.xb,
				pointerEvents: "auto"
			};
			this._debugMaterial = new THREE.MeshBasicMaterial({
				color: 16776960,
				wireframe: true,
				side: THREE.DoubleSide
			});
		}
	}
	/**
	* Processes the XRFrame to update plane information.
	*/
	update(_, frame) {
		if (!frame || !frame.detectedPlanes || this.usingSimulatorPlanes) return;
		this._xrRefSpace = this._xrRefSpace || this.renderer.xr.getReferenceSpace() || void 0;
		if (!this._xrRefSpace) return;
		const detectedPlanesInFrame = frame.detectedPlanes;
		const planesToRemove = new Set(this._detectedPlanes.keys());
		for (const xrPlane of detectedPlanesInFrame) {
			planesToRemove.delete(xrPlane);
			const existingPlaneMesh = this._detectedPlanes.get(xrPlane);
			if (existingPlaneMesh) {
				if (xrPlane.lastChangedTime > (this._lastChangedTimes.get(existingPlaneMesh) ?? 0)) this._updatePlaneMesh(existingPlaneMesh, xrPlane);
				this._updatePlanePose(frame, existingPlaneMesh, xrPlane);
			} else this._addPlaneMesh(frame, xrPlane);
		}
		for (const xrPlane of planesToRemove) this._removePlaneMesh(xrPlane);
	}
	/**
	* Creates and adds a new `Plane` mesh to the scene.
	* @param frame - WebXR frame.
	* @param xrPlane - The new WebXR plane object.
	*/
	_addPlaneMesh(frame, xrPlane) {
		const planeMesh = new DetectedPlane(xrPlane, this._debugMaterial || new THREE.MeshBasicMaterial({
			visible: false,
			side: THREE.DoubleSide
		}));
		this._lastChangedTimes.set(planeMesh, xrPlane.lastChangedTime);
		this._updatePlanePose(frame, planeMesh, xrPlane);
		this._detectedPlanes.set(xrPlane, planeMesh);
		this.add(planeMesh);
		return planeMesh;
	}
	/**
	* Updates an existing `DetectedPlane` mesh's geometry.
	* @param planeMesh - The mesh to update.
	* @param xrPlane - The updated plane data.
	*/
	_updatePlaneMesh(planeMesh, xrPlane) {
		const newGeometry = createPlaneGeometryFromXZ(xrPlane.polygon);
		planeMesh.geometry.dispose();
		planeMesh.geometry = newGeometry;
		this._lastChangedTimes.set(planeMesh, xrPlane.lastChangedTime);
	}
	/**
	* Removes a `Plane` mesh from the scene and disposes of its resources.
	* @param xrPlane - The WebXR or simulator plane object to remove.
	*/
	_removePlaneMesh(xrPlane) {
		const planeMesh = this._detectedPlanes.get(xrPlane);
		if (planeMesh) {
			this.disposePlaneMesh(planeMesh);
			this.remove(planeMesh);
			this._detectedPlanes.delete(xrPlane);
		}
	}
	disposePlaneMesh(planeMesh) {
		planeMesh.geometry.dispose();
		disposeMaterial(planeMesh.material, this._debugMaterial ? /* @__PURE__ */ new Set([this._debugMaterial]) : void 0);
	}
	/**
	* Updates the position and orientation of a `DetectedPlane` mesh from its XR
	* pose.
	* @param frame - The current XRFrame.
	* @param planeMesh - The mesh to update.
	* @param xrPlane - The plane data with the pose.
	*/
	_updatePlanePose(frame, planeMesh, xrPlane) {
		const pose = frame.getPose(xrPlane.planeSpace, this._xrRefSpace);
		if (pose) {
			planeMesh.position.copy(pose.transform.position);
			planeMesh.quaternion.copy(pose.transform.orientation);
		}
	}
	/**
	* Retrieves a list of detected planes, optionally filtered by a semantic
	* label.
	*
	* @param label - The semantic label to filter by (e.g.,
	*     'floor', 'wall').
	* If null or undefined, all detected planes are returned.
	* @returns An array of `DetectedPlane` objects
	*     matching the criteria.
	*/
	get(label) {
		const allPlanes = Array.from(this._detectedPlanes.values());
		if (!label) return allPlanes;
		return allPlanes.filter((plane) => plane.label === label);
	}
	/**
	* Toggles the visibility of the debug meshes for all planes.
	* Requires `showDebugVisualizations` to be true in the options.
	* @param visible - Whether to show or hide the planes.
	*/
	showDebugVisualizations(visible = true) {
		if (this._debugMaterial) this.visible = visible;
	}
	_addSimulatorPlaneMesh(plane) {
		const planeMesh = new DetectedPlane(null, this._debugMaterial || new THREE.MeshBasicMaterial({
			visible: false,
			side: THREE.DoubleSide
		}), plane);
		if (plane.lastChangedTime !== void 0) this._lastChangedTimes.set(planeMesh, plane.lastChangedTime);
		this._detectedPlanes.set(plane, planeMesh);
		this.add(planeMesh);
		return planeMesh;
	}
	_updateSimulatorPlaneMesh(planeMesh, plane) {
		planeMesh.simulatorPlane = plane;
		planeMesh.label = plane.label || plane.type;
		planeMesh.orientation = plane.type;
		planeMesh.position.copy(plane.position);
		planeMesh.quaternion.copy(plane.quaternion);
		const prevChangedTime = this._lastChangedTimes.get(planeMesh);
		if (plane.lastChangedTime === void 0 || prevChangedTime === void 0 || plane.lastChangedTime !== prevChangedTime) {
			const newGeometry = createPlaneGeometryFromVector2(plane.polygon);
			planeMesh.geometry.dispose();
			planeMesh.geometry = newGeometry;
			if (plane.lastChangedTime !== void 0) this._lastChangedTimes.set(planeMesh, plane.lastChangedTime);
			else this._lastChangedTimes.delete(planeMesh);
		}
	}
	setSimulatorPlanes(planes) {
		this.usingSimulatorPlanes = true;
		const planesToRemove = new Set(this._detectedPlanes.keys());
		for (const plane of planes) {
			planesToRemove.delete(plane);
			const existing = this._detectedPlanes.get(plane);
			if (existing) this._updateSimulatorPlaneMesh(existing, plane);
			else this._addSimulatorPlaneMesh(plane);
		}
		for (const plane of planesToRemove) this._removePlaneMesh(plane);
	}
	clearSimulatorPlanes() {
		if (!this.usingSimulatorPlanes) return;
		for (const plane of Array.from(this._detectedPlanes.keys())) this._removePlaneMesh(plane);
		this.usingSimulatorPlanes = false;
	}
	dispose() {
		for (const plane of Array.from(this._detectedPlanes.keys())) this._removePlaneMesh(plane);
		this._debugMaterial?.dispose();
		this.usingSimulatorPlanes = false;
		this._xrRefSpace = void 0;
	}
};
//#endregion
//#region src/world/anchors/AnchorCapability.ts
/**
* Determines what the running platform can do with anchors.
*
* The anchor APIs are optional in three independent places: a frame may not be
* able to create anchors, a session may not be able to restore them, and an
* individual anchor may not be able to hand back a persistent handle. Presence
* of an XR session says nothing about any of them, so each is probed directly
* rather than inferred.
*
* `persistent` is therefore a statement about the session, not a promise about
* any particular anchor: whether an anchor can hand back a handle is only
* knowable once that anchor exists. {@link AnchorManager.persist} reports that
* per anchor, so treat this as "saving is worth offering" rather than
* "saving will work".
*
* @param session - The active XR session, if any.
* @param frame - The current XR frame, if any.
* @returns What the platform supports.
*/
function anchorCapability(session, frame) {
	if (!frame || !session) return "unsupported";
	if (typeof frame.createAnchor !== "function") return "unsupported";
	return typeof session.restorePersistentAnchor === "function" ? "persistent" : "session-only";
}
//#endregion
//#region src/world/anchors/LocalStorageAnchorStore.ts
/**
* Resolves the default backing storage.
*
* `localStorage` throws on access in some privacy modes rather than merely
* being absent, so this never lets that reach the caller.
*
* @returns Browser local storage, or undefined when it cannot be used.
*/
function defaultStorage() {
	try {
		return typeof localStorage === "undefined" ? void 0 : localStorage;
	} catch {
		return;
	}
}
/**
* Persists anchor handles in browser local storage.
*
* Every operation degrades to a no-op rather than throwing: a missing or full
* store should cost the caller its persistence, not its session.
*/
var LocalStorageAnchorStore = class {
	/**
	* @param key - Storage key to read and write.
	* @param maxRecords - Cap on saved records; oldest are evicted first.
	* @param storage - Backing storage. Omit to use `localStorage`; pass `null`
	*     to disable persistence entirely. `null` is distinct from omission so
	*     callers can opt out explicitly instead of relying on a default.
	*/
	constructor(key, maxRecords, storage) {
		this.key = key;
		this.maxRecords = maxRecords;
		this.storage = storage === void 0 ? defaultStorage() : storage ?? void 0;
	}
	/**
	* Reads every saved record.
	* @returns Saved records, oldest first, or an empty array.
	*/
	load() {
		if (!this.storage) return [];
		let raw = null;
		try {
			raw = this.storage.getItem(this.key);
		} catch (error) {
			console.warn("[anchors] could not read stored anchors", error);
			return [];
		}
		if (!raw) return [];
		try {
			const parsed = JSON.parse(raw);
			if (!Array.isArray(parsed)) {
				console.warn("[anchors] stored anchors were not a list; ignoring");
				return [];
			}
			return parsed.filter(isAnchorRecord);
		} catch (error) {
			console.warn("[anchors] stored anchors were unreadable", error);
			return [];
		}
	}
	/**
	* Saves a record, replacing any existing entry with the same uuid.
	* @param record - The record to save.
	* @returns Whether the record was committed.
	*/
	save(record) {
		const records = this.load();
		const index = records.findIndex((r) => r.uuid === record.uuid);
		if (index >= 0) records[index] = record;
		else records.push(record);
		if (index < 0 && records.length > this.maxRecords) {
			records.sort((a, b) => a.createdAt - b.createdAt);
			records.splice(0, records.length - this.maxRecords);
		}
		return this.write(records);
	}
	/**
	* Removes a single record.
	* @param uuid - Handle of the record to remove.
	*/
	remove(uuid) {
		this.write(this.load().filter((r) => r.uuid !== uuid));
	}
	/** Removes every saved record. */
	clear() {
		if (!this.storage) return;
		try {
			this.storage.removeItem(this.key);
		} catch (error) {
			console.warn("[anchors] could not clear stored anchors", error);
		}
	}
	write(records) {
		if (!this.storage) {
			console.warn("[anchors] no storage available; anchors will not persist");
			return false;
		}
		try {
			this.storage.setItem(this.key, JSON.stringify(records));
			return true;
		} catch (error) {
			console.warn("[anchors] could not save anchors", error);
			return false;
		}
	}
};
/**
* Narrows an unknown parsed value to a usable record.
* @param value - Candidate parsed from storage.
* @returns Whether the value is a usable record.
*/
function isAnchorRecord(value) {
	if (!value || typeof value !== "object") return false;
	const candidate = value;
	if (typeof candidate.uuid !== "string" || candidate.uuid.length === 0 || typeof candidate.label !== "string") return false;
	return candidate.pose === void 0 || isStorablePose(candidate.pose);
}
/**
* Checks a stored pose has the arrays a restore will index into.
* @param value - Candidate pose parsed from storage.
* @returns Whether the pose is usable.
*/
function isStorablePose(value) {
	if (!value || typeof value !== "object") return false;
	const pose = value;
	const numbers = (v, length) => Array.isArray(v) && v.length === length && v.every(Number.isFinite);
	return numbers(pose.position, 3) && numbers(pose.orientation, 4);
}
//#endregion
//#region src/world/anchors/SimulatorAnchor.ts
/**
* A stand-in anchor for environments with no WebXR anchor support.
*
* The desktop simulator has no tracking system to anchor against, so this
* holds the pose itself. It is deliberately a separate type rather than a
* silent substitute: anchoring here proves the app's own wiring, not that the
* platform can re-localise anything, and callers can tell the difference via
* {@link SimulatorAnchor.isSimulatorAnchor}.
*/
var SimulatorAnchor = class SimulatorAnchor {
	/**
	* @param handle - Identifier used as this anchor's persistent handle.
	* @param pose - Pose to hold.
	*/
	constructor(handle, pose) {
		this.handle = handle;
		this.isSimulatorAnchor = true;
		this.anchorSpace = {};
		this.requestPersistentHandle = async () => this.handle;
		this.pose = {
			position: {
				x: pose.position?.x ?? 0,
				y: pose.position?.y ?? 0,
				z: pose.position?.z ?? 0
			},
			orientation: {
				x: pose.orientation?.x ?? 0,
				y: pose.orientation?.y ?? 0,
				z: pose.orientation?.z ?? 0,
				w: pose.orientation?.w ?? 1
			}
		};
	}
	/** Matches the `XRAnchor.delete` shape; nothing to release. */
	delete() {}
	/**
	* The held pose in storable form.
	* @returns The pose as plain arrays.
	*/
	toStorablePose() {
		return {
			position: [
				this.pose.position.x,
				this.pose.position.y,
				this.pose.position.z
			],
			orientation: [
				this.pose.orientation.x,
				this.pose.orientation.y,
				this.pose.orientation.z,
				this.pose.orientation.w
			]
		};
	}
	/**
	* Rebuilds an anchor from a stored pose.
	* @param handle - Handle to restore under.
	* @param pose - Previously stored pose.
	* @returns The rebuilt anchor.
	*/
	static fromStorablePose(handle, pose) {
		return new SimulatorAnchor(handle, {
			position: {
				x: pose.position[0],
				y: pose.position[1],
				z: pose.position[2]
			},
			orientation: {
				x: pose.orientation[0],
				y: pose.orientation[1],
				z: pose.orientation[2],
				w: pose.orientation[3]
			}
		});
	}
	/**
	* Whether an anchor is simulated rather than platform-provided.
	* @param anchor - Anchor to test.
	* @returns True when the anchor is a {@link SimulatorAnchor}.
	*/
	static isSimulatorAnchor(anchor) {
		return !!anchor && anchor.isSimulatorAnchor === true;
	}
};
//#endregion
//#region src/world/anchors/AnchorManager.ts
let nextAnchorId = 0;
/**
* Mints a handle for a simulated anchor.
*
* Deliberately not the anchor's id: that counter restarts whenever the page
* loads, so a fresh anchor would eventually be handed an id a stored record
* already used, and saving it would overwrite that record.
*
* @returns A handle that will not collide with an existing one.
*/
function simulatedHandle() {
	const uuid = globalThis.crypto?.randomUUID?.();
	if (uuid) return `sim-${uuid}`;
	return `sim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
/**
* Creates and tracks spatial anchors, and restores previously saved ones.
*
* Anchors let content stay attached to a real place as the platform refines
* its understanding of the room. With persistence enabled, handles are saved
* so the same content can be recovered in a later session.
*
* Every anchor API this uses is optional in WebXR, so the manager degrades
* quietly: on a platform without anchors, creation returns `null` and nothing
* throws.
*/
var AnchorManager = class extends Script {
	static {
		this.dependencies = {
			options: WorldOptions,
			rendererHolder: RendererHolder,
			xrReferenceSpaceCache: XRReferenceSpaceCache
		};
	}
	/**
	* @param store - Storage for persistent handles. Defaults to local storage,
	*     configured from options during {@link AnchorManager.init}.
	*/
	constructor(injectedStore) {
		super();
		this.injectedStore = injectedStore;
		this.capability = "unsupported";
		this.lastError = null;
		this.anchors = /* @__PURE__ */ new Map();
		this.warnedUnsupported = false;
		this.warnedSpaceDowngrade = false;
		this.pendingCreates = [];
	}
	/**
	* Initializes the manager.
	* @param dependencies - Resolved dependencies: the world options carrying
	*     the anchor settings, and the renderer supplying the reference space
	*     that anchor poses are expressed against.
	*/
	init({ options, rendererHolder, xrReferenceSpaceCache }) {
		this.options = options;
		this.renderer = rendererHolder?.renderer;
		this.referenceSpaceCache = xrReferenceSpaceCache;
		this.store = this.injectedStore ?? new LocalStorageAnchorStore(options.anchors.storageKey, options.anchors.maxStoredAnchors);
	}
	/**
	* Refreshes platform capability and drops anchors the platform has released.
	* @param _time - Frame timestamp, unused.
	* @param frame - The current XR frame.
	*/
	update(_time, frame) {
		if (!frame) {
			if (this.options?.anchors.simulatorFallback) this.capability = "simulated";
			return;
		}
		const probed = anchorCapability(frame.session, frame);
		this.capability = probed === "unsupported" && this.options?.anchors.simulatorFallback ? "simulated" : probed;
		if (this.capability === "unsupported") {
			if (!this.warnedUnsupported) {
				this.warnedUnsupported = true;
				console.warn("[anchors] this platform does not support anchors; content will not stay pinned across sessions");
			}
			return;
		}
		this.pruneUntracked(frame);
		this.flushPendingCreates(frame);
	}
	/**
	* Releases everything belonging to a session that has ended.
	*
	* Anchors do not survive their session, so keeping them would leave dead
	* handles that later restores would treat as already restored. Saved records
	* are untouched, since restoring them is the entire point.
	*/
	onSessionEnded() {
		for (const tracked of this.anchors.values()) try {
			tracked.anchor.delete?.();
		} catch {}
		this.anchors.clear();
		this.capability = this.options?.anchors.simulatorFallback ? "simulated" : "unsupported";
		this.warnedSpaceDowngrade = false;
		for (const pending of this.pendingCreates.splice(0)) pending.resolve(null);
	}
	/**
	* Creates an anchor at a pose.
	*
	* @param pose - Pose for the new anchor.
	* @param label - Label carried through persistence.
	* @param poseSpace - Space the pose is expressed in. Defaults to the frame's reference space.
	* @param anchorSpace - Space to anchor against. Defaults to 'bounded-floor'.
	* @returns The tracked anchor, or null when it could not be created.
	*/
	async create(pose, label, poseSpace = null, anchorSpace = "bounded-floor") {
		if (this.capability === "simulated") return this.createSimulated(pose, label);
		if (this.capability === "unsupported") return null;
		const frame = this.renderer?.xr.getFrame();
		if (!frame) return this.queueCreate(pose, label, poseSpace, anchorSpace, false);
		if (typeof frame.createAnchor !== "function") return null;
		return this.createResolved(frame, pose, label, poseSpace, anchorSpace, false);
	}
	/**
	* Holds a creation request until a frame is live.
	*
	* @param pose - Pose for the new anchor.
	* @param label - Label carried through persistence.
	* @param poseSpace - Space the pose is expressed in.
	* @param anchorSpace - Space to anchor against.
	* @param retried - Whether this request has already been requeued once.
	* @returns The tracked anchor once a frame arrives, or null.
	*/
	queueCreate(pose, label, poseSpace, anchorSpace, retried) {
		return new Promise((resolve) => {
			this.pendingCreates.push({
				pose,
				label,
				poseSpace,
				anchorSpace,
				resolve,
				retried
			});
		});
	}
	/**
	* Resolves spaces against a live frame and creates the anchor.
	*
	* @param frame - A frame known to be active.
	* @param pose - Pose for the new anchor.
	* @param label - Label carried through persistence.
	* @param poseSpace - Space the pose is expressed in.
	* @param anchorSpace - Space to anchor against.
	* @param retried - Whether this request has already been requeued once.
	* @returns The tracked anchor, or null when it could not be created.
	*/
	async createResolved(frame, pose, label, poseSpace, anchorSpace, retried) {
		let targetSpace = this.resolveSpace(anchorSpace);
		if (!targetSpace) {
			targetSpace = this.referenceSpace();
			this.warnSpaceDowngrade(anchorSpace);
		}
		if (!targetSpace) {
			console.warn("[anchors] no reference space available; cannot anchor");
			return null;
		}
		const sourceSpace = this.resolveSpace(poseSpace);
		if (!sourceSpace) {
			console.warn("[anchors] source poseSpace could not be resolved:", poseSpace);
			return null;
		}
		let targetPose = pose;
		if (sourceSpace !== targetSpace) {
			if (!this.referenceSpaceCache) {
				console.warn("[anchors] no reference space cache; cannot convert pose");
				return null;
			}
			targetPose = this.referenceSpaceCache.convertPose(pose, sourceSpace, targetSpace, frame);
		}
		if (!targetPose) {
			console.warn("[anchors] could not convert pose to anchor space", pose, sourceSpace, targetSpace);
			return null;
		}
		const immediate = await this.createOnFrame(frame, targetPose, label, targetSpace);
		if (immediate || retried) return immediate;
		return this.queueCreate(targetPose, label, targetSpace, targetSpace, true);
	}
	/**
	* Resolves a space request to a live XRSpace.
	*
	* @param request - A space, a reference space name, or null for the space
	*     the scene is currently drawn in.
	* @returns The space, or undefined when the platform has no such space.
	*/
	resolveSpace(request) {
		if (request === null) return this.referenceSpace();
		if (typeof request !== "string") return request;
		return this.referenceSpaceCache?.getCached(request);
	}
	/**
	* Says once per session that a requested anchor space was unavailable.
	*
	* @param requested - The space that could not be resolved.
	*/
	warnSpaceDowngrade(requested) {
		if (this.warnedSpaceDowngrade) return;
		this.warnedSpaceDowngrade = true;
		console.warn(`[anchors] ${String(requested)} is unavailable; anchoring against the scene reference space instead`);
	}
	/**
	* Runs queued creations against a live frame.
	* @param frame - The frame currently being rendered.
	*/
	async flushPendingCreates(frame) {
		if (this.pendingCreates.length === 0) return;
		if (typeof frame.createAnchor !== "function") {
			for (const pending of this.pendingCreates.splice(0)) pending.resolve(null);
			return;
		}
		for (const pending of this.pendingCreates.splice(0)) pending.resolve(await this.createResolved(frame, pending.pose, pending.label, pending.poseSpace, pending.anchorSpace, pending.retried));
	}
	/**
	* Creates an anchor on a frame known to be active.
	* @param frame - The frame currently being rendered.
	* @param pose - Pose for the new anchor.
	* @param label - Label carried through persistence.
	* @param space - Space the pose is expressed in.
	* @returns The tracked anchor, or null when it could not be created.
	*/
	async createOnFrame(frame, pose, label, space) {
		if (typeof frame.createAnchor !== "function") return null;
		try {
			const anchor = await frame.createAnchor(pose, space);
			if (!anchor) return null;
			const tracked = {
				id: `anchor-${nextAnchorId++}`,
				label,
				anchor
			};
			this.anchors.set(tracked.id, tracked);
			this.debug(`created ${tracked.id} (${label})`);
			return tracked;
		} catch (error) {
			this.lastError = error;
			console.warn("[anchors] could not create anchor", error);
			return null;
		}
	}
	/**
	* Saves an anchor's handle so it can be restored in a later session.
	*
	* @param id - Id of a tracked anchor.
	* @returns Whether a handle was saved.
	*/
	async persist(id) {
		if (!this.store) return false;
		const tracked = this.anchors.get(id);
		if (!tracked) return false;
		if (this.capability === "simulated") {
			const anchor = tracked.anchor;
			tracked.uuid ??= simulatedHandle();
			return this.store.save({
				uuid: tracked.uuid,
				label: tracked.label,
				createdAt: Date.now(),
				pose: anchor.toStorablePose()
			});
		}
		if (this.capability !== "persistent") {
			this.debug(`cannot persist ${id}: platform is ${this.capability}`);
			return false;
		}
		const request = tracked.anchor.requestPersistentHandle;
		if (typeof request !== "function") {
			this.debug(`cannot persist ${id}: anchor has no persistent handle`);
			return false;
		}
		try {
			const uuid = await request.call(tracked.anchor);
			tracked.uuid = uuid;
			const before = this.store.load();
			const saved = this.store.save({
				uuid,
				label: tracked.label,
				createdAt: Date.now()
			});
			if (saved) this.releaseEvicted(before, uuid);
			this.debug(`persisted ${id} as ${uuid} (stored: ${saved})`);
			return saved;
		} catch (error) {
			this.lastError = error;
			console.warn("[anchors] could not persist anchor", error);
			return false;
		}
	}
	/**
	* Restores every saved anchor.
	*
	* Re-localisation is probabilistic, so a handle that cannot be resolved here
	* is reported as `not-found` rather than treated as an error, and one
	* failure never stops the rest of the batch.
	*
	* @returns One result per saved record, in stored order.
	*/
	async restoreAll(session) {
		if (!this.store) return [];
		const records = this.store.load();
		if (records.length === 0) return [];
		if (this.capability === "simulated") return records.map((record) => this.restoreSimulated(record));
		const activeSession = session ?? this.currentSession();
		const restore = activeSession?.restorePersistentAnchor;
		if (this.capability !== "persistent" || typeof restore !== "function") return records.map((record) => ({
			record,
			status: "unsupported"
		}));
		return Promise.all(records.map((record) => this.restoreOne(record, activeSession)));
	}
	/**
	* Restores a single record.
	* @param record - The saved record to restore.
	* @param session - Session able to restore handles.
	* @returns The outcome for this record.
	*/
	async restoreOne(record, session) {
		const existing = this.findByUuid(record.uuid);
		if (existing) return {
			record,
			status: "restored",
			anchor: existing
		};
		try {
			const anchor = await session.restorePersistentAnchor(record.uuid);
			if (!anchor) return {
				record,
				status: "not-found"
			};
			const tracked = {
				id: `anchor-${nextAnchorId++}`,
				label: record.label,
				anchor,
				uuid: record.uuid
			};
			this.anchors.set(tracked.id, tracked);
			return {
				record,
				status: "restored",
				anchor: tracked
			};
		} catch (error) {
			this.debug(`could not restore ${record.uuid}: ${error}`);
			return {
				record,
				status: "not-found"
			};
		}
	}
	/**
	* Reads an anchor's current pose.
	*
	* @param id - Id of a tracked anchor.
	* @param referenceSpace - Space to express the pose in. Not needed for
	*     simulated anchors, which hold their own pose.
	* @returns The pose, or null when the anchor is not currently tracked.
	*/
	getPose(id, referenceSpace) {
		const tracked = this.anchors.get(id);
		if (!tracked) {
			console.debug(`Anchor ${id} not tracked`);
			return null;
		}
		if (SimulatorAnchor.isSimulatorAnchor(tracked.anchor)) {
			const { position, orientation } = tracked.anchor.pose;
			return { transform: {
				position,
				orientation
			} };
		}
		const space = referenceSpace ?? this.referenceSpace();
		const frame = this.renderer?.xr.getFrame();
		if (!frame || !space) return null;
		try {
			return frame.getPose(tracked.anchor.anchorSpace, space) ?? null;
		} catch (error) {
			this.lastError = error;
			console.debug("[anchors] could not read pose for", id, error);
			return null;
		}
	}
	/**
	* Stops tracking an anchor and forgets any saved handle for it.
	* @param id - Id of a tracked anchor.
	*/
	delete(id) {
		const tracked = this.anchors.get(id);
		if (!tracked) return;
		this.anchors.delete(id);
		if (tracked.uuid && this.store) {
			this.store.remove(tracked.uuid);
			this.releasePersistentHandle(tracked.uuid);
		}
		try {
			tracked.anchor.delete?.();
		} catch (error) {
			this.debug(`anchor ${id} could not be released: ${error}`);
		}
	}
	/**
	* Every anchor currently tracked.
	* @returns The tracked anchors.
	*/
	getAll() {
		return [...this.anchors.values()];
	}
	/**
	* Every persistent handle the platform is currently holding for this origin.
	*
	* Only the headset runtimes implement this; Chrome ships the anchors module
	* without persistence, where the attribute is absent rather than empty. An
	* empty result therefore means "nothing to report", not "the platform holds
	* none".
	*
	* Scoped to the origin, not to this store. Two pages on one origin see each
	* other's handles here, so a handle missing from your own records is not
	* evidence of a leak and must not be deleted on that basis.
	*
	* @returns The handles, or an empty array when unavailable.
	*/
	platformHandles() {
		const handles = this.currentSession()?.persistentAnchors;
		return handles ? [...handles].filter((uuid) => !!uuid) : [];
	}
	/**
	* Releases every persistent handle the platform is holding for this origin.
	*
	* A recovery path, not routine cleanup. Platforms cap how many persistent
	* anchors may exist, and once local records are gone nothing names the
	* handles any more, so {@link AnchorManager.forgetAll} cannot reach them and
	* the cap stays full forever. This reads the platform's own list instead.
	*
	* Origin wide and destructive: another page on the same origin loses its
	* anchors too. Offer it as an explicit choice, never as automatic cleanup.
	*
	* The platform's list is not guaranteed to shrink as handles are released,
	* so do not read it back afterwards to judge whether this worked. The
	* returned count is what the platform actually accepted.
	*
	* @returns How many handles the platform accepted a release for.
	*/
	async releaseAllPlatformHandles() {
		const session = this.currentSession();
		const remove = session?.deletePersistentAnchor;
		if (!session || typeof remove !== "function") {
			this.debug("cannot release: platform has no deletePersistentAnchor");
			return 0;
		}
		const handles = this.platformHandles();
		let released = 0;
		for (const uuid of handles) try {
			await remove.call(session, uuid);
			released++;
			this.debug(`released handle ${uuid}`);
		} catch (error) {
			this.lastError = error;
			this.debug(`could not release handle ${uuid}: ${error}`);
		}
		this.store?.clear();
		this.debug(`released ${released} of ${handles.length} platform handles`);
		return released;
	}
	/** Forgets every saved handle, leaving live anchors alone. */
	forgetAll() {
		if (!this.store) return;
		for (const record of this.store.load()) this.releasePersistentHandle(record.uuid);
		this.store.clear();
	}
	/**
	* The session to ask about anchors.
	*
	* Prefers the frame's own session, falling back to the renderer so calls
	* made outside the frame loop still reach the platform.
	*
	* @returns The session, or undefined.
	*/
	currentSession() {
		return this.renderer?.xr.getSession?.() ?? void 0;
	}
	/**
	* Releases handles the store dropped to stay under its cap.
	*
	* The store evicts silently, so without this the oldest handles stay
	* allocated on the platform with no record left able to name them.
	*
	* @param before - Records present immediately before the save.
	* @param saved - Handle just written, which is never evicted.
	*/
	releaseEvicted(before, saved) {
		if (!this.store) return;
		const kept = new Set(this.store.load().map((r) => r.uuid));
		for (const record of before) if (record.uuid !== saved && !kept.has(record.uuid)) {
			this.debug(`store evicted ${record.uuid}`);
			this.releasePersistentHandle(record.uuid);
		}
	}
	/**
	* Asks the platform to drop a persistent handle.
	*
	* Platforms cap how many handles an origin may hold, so forgetting a record
	* on our side without this slowly fills that quota with anchors no app can
	* name any more.
	*
	* @param uuid - The persistent handle to release.
	*/
	releasePersistentHandle(uuid) {
		if (uuid.startsWith("sim-")) return;
		const session = this.currentSession();
		const remove = session?.deletePersistentAnchor;
		if (!session) {
			this.debug(`cannot release ${uuid}: no session`);
			return;
		}
		if (typeof remove !== "function") {
			this.debug(`cannot release ${uuid}: platform has no deletePersistentAnchor`);
			return;
		}
		try {
			Promise.resolve(remove.call(session, uuid)).then(() => this.debug(`released handle ${uuid}`), (error) => this.debug(`could not release handle ${uuid}: ${error}`));
		} catch (error) {
			this.debug(`could not release handle ${uuid}: ${error}`);
		}
	}
	/** Releases every tracked anchor. Saved handles are left in storage. */
	dispose() {
		for (const tracked of this.anchors.values()) try {
			tracked.anchor.delete?.();
		} catch {}
		this.anchors.clear();
	}
	/**
	* Drops anchors the platform no longer reports as tracked.
	* @param frame - The current XR frame.
	*/
	pruneUntracked(frame) {
		if (this.capability === "simulated") return;
		const tracked = frame.trackedAnchors;
		if (!tracked) return;
		for (const [id, entry] of [...this.anchors]) if (!tracked.has(entry.anchor)) {
			this.anchors.delete(id);
			this.debug(`platform released ${id}`);
		}
	}
	/**
	* Creates a locally held anchor for environments without platform support.
	* @param pose - Pose to hold.
	* @param label - Label carried through persistence.
	* @returns The tracked anchor.
	*/
	createSimulated(pose, label) {
		const id = `anchor-${nextAnchorId++}`;
		const tracked = {
			id,
			label,
			anchor: new SimulatorAnchor(id, pose)
		};
		this.anchors.set(id, tracked);
		this.debug(`created simulated ${id} (${label})`);
		return tracked;
	}
	/**
	* Rebuilds a simulated anchor from its stored pose.
	* @param record - The saved record.
	* @returns The outcome for this record.
	*/
	restoreSimulated(record) {
		const existing = this.findByUuid(record.uuid);
		if (existing) return {
			record,
			status: "restored",
			anchor: existing
		};
		if (!record.pose) return {
			record,
			status: "not-found"
		};
		const tracked = {
			id: `anchor-${nextAnchorId++}`,
			label: record.label,
			uuid: record.uuid,
			anchor: SimulatorAnchor.fromStorablePose(record.uuid, record.pose)
		};
		this.anchors.set(tracked.id, tracked);
		return {
			record,
			status: "restored",
			anchor: tracked
		};
	}
	/**
	* The reference space anchor poses are expressed against.
	* @returns The reference space, or undefined when none is available yet.
	*/
	referenceSpace() {
		return this.renderer?.xr?.getReferenceSpace() ?? void 0;
	}
	/**
	* Finds a tracked anchor by its persistent handle.
	* @param uuid - Persistent handle to look for.
	* @returns The tracked anchor, or undefined.
	*/
	findByUuid(uuid) {
		for (const tracked of this.anchors.values()) if (tracked.uuid === uuid) return tracked;
	}
	/**
	* Logs when anchor debugging is enabled.
	* @param message - Message to log.
	*/
	debug(message) {
		if (this.options?.anchors.debugging) console.log(`[anchors] ${message}`);
	}
};
//#endregion
//#region src/world/mesh/DetectedMesh.ts
var DetectedMesh = class extends THREE.Mesh {
	get getRigidBody() {
		return this.rigidBody;
	}
	constructor(mesh, material) {
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", new THREE.BufferAttribute(mesh.vertices, 3));
		geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
		geometry.computeVertexNormals();
		super(geometry, material);
		this.lastChangedTime = 0;
		this.lastChangedTime = "lastChangedTime" in mesh ? mesh.lastChangedTime : 0;
		this.semanticLabel = mesh.semanticLabel;
	}
	initRapierPhysics(rapier, blendedWorld) {
		this.RAPIER = rapier;
		this.blendedWorld = blendedWorld;
		const desc = rapier.RigidBodyDesc.fixed().setTranslation(this.position.x, this.position.y, this.position.z).setRotation(this.quaternion);
		this.rigidBody = blendedWorld.createRigidBody(desc);
		const vertices = this.geometry.attributes.position.array;
		const indices = this.geometry.getIndex().array;
		const colliderDesc = rapier.ColliderDesc.trimesh(vertices, indices);
		this.collider = blendedWorld.createCollider(colliderDesc, this.rigidBody);
	}
	updateVertices(mesh) {
		if (mesh.lastChangedTime === this.lastChangedTime) return;
		this.lastChangedTime = mesh.lastChangedTime;
		const positionAttribute = this.geometry.attributes.position;
		const indexAttribute = this.geometry.getIndex();
		const newVertexCount = mesh.vertices.length / 3;
		const newIndexCount = mesh.indices.length;
		if (positionAttribute.count !== newVertexCount || indexAttribute && indexAttribute.count !== newIndexCount) {
			const geometry = new THREE.BufferGeometry();
			geometry.setAttribute("position", new THREE.BufferAttribute(mesh.vertices, 3));
			geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
			geometry.computeVertexNormals();
			this.geometry.dispose();
			this.geometry = geometry;
		} else {
			const positions = positionAttribute.array;
			if (positions.length === mesh.vertices.length) {
				positions.set(mesh.vertices);
				positionAttribute.needsUpdate = true;
			}
			if (indexAttribute) {
				const indices = indexAttribute.array;
				if (indices.length === mesh.indices.length) {
					indices.set(mesh.indices);
					indexAttribute.needsUpdate = true;
				}
			}
			this.geometry.computeVertexNormals();
		}
		if (this.RAPIER && this.collider) {
			const RAPIER = this.RAPIER;
			this.blendedWorld.removeCollider(this.collider, false);
			const colliderDesc = RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices);
			this.collider = this.blendedWorld.createCollider(colliderDesc, this.rigidBody);
		}
	}
	dispose() {
		if (this.blendedWorld && this.collider) {
			this.blendedWorld.removeCollider(this.collider, false);
			this.collider = void 0;
		}
		if (this.blendedWorld && this.rigidBody) this.blendedWorld.removeRigidBody(this.rigidBody);
		this.rigidBody = void 0;
		this.geometry.dispose();
		super.dispose();
	}
};
//#endregion
//#region src/world/mesh/MeshDetector.ts
const SEMANTIC_LABELS = [
	"floor",
	"ceiling",
	"wall"
];
const SEMANTIC_COLORS = [
	65280,
	16776960,
	255
];
var MeshDetector = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.debugMaterials = /* @__PURE__ */ new Map();
		this.fallbackDebugMaterial = null;
		this.xrMeshToThreeMesh = /* @__PURE__ */ new Map();
		this.threeMeshToXrMesh = /* @__PURE__ */ new Map();
		this.usingSimulatorMeshes = false;
		this.defaultMaterial = new THREE.MeshBasicMaterial({ visible: false });
		this.meshTimedata = /* @__PURE__ */ new Map();
		this.MESH_UPDATE_INTERVAL_MS = 1e3;
		this.lastMeshUpdateTime = 0;
		this.MESH_STALE_TIME_MS = 3e3;
		this.CLEANUP_INTERVAL_MS = this.MESH_STALE_TIME_MS + 1e3;
		this.kMaxViewDistance = 3;
		this.kFOVCosThreshold = .25;
		this.lastCleanupTime = 0;
		this.frameCount = 0;
	}
	static {
		this.dependencies = {
			options: MeshDetectionOptions,
			rendererHolder: RendererHolder
		};
	}
	init({ options, rendererHolder }) {
		this.renderer = rendererHolder.renderer;
		if (options.showDebugVisualizations) {
			this.fallbackDebugMaterial = new THREE.MeshBasicMaterial({
				color: 0,
				wireframe: true,
				side: THREE.DoubleSide
			});
			for (let i = 0; i < SEMANTIC_LABELS.length; i++) this.debugMaterials.set(SEMANTIC_LABELS[i], new THREE.MeshBasicMaterial({
				color: SEMANTIC_COLORS[i],
				wireframe: true,
				side: THREE.DoubleSide
			}));
		}
	}
	initPhysics(physics) {
		this.physics = physics;
		for (const mesh of this.xrMeshToThreeMesh.values()) mesh.initRapierPhysics(physics.RAPIER, physics.blendedWorld);
	}
	updateMeshes(_timestamp, frame) {
		if (this.usingSimulatorMeshes) return;
		this.frameCount++;
		const t0 = performance.now();
		const meshes = frame?.detectedMeshes;
		performance.now() - t0;
		if (!meshes || !frame) return;
		const now = performance.now();
		if (now - this.lastMeshUpdateTime < this.MESH_UPDATE_INTERVAL_MS) return;
		this.lastMeshUpdateTime = now;
		const referenceSpace = this.renderer.xr.getReferenceSpace();
		if (!referenceSpace) return;
		const { position: cameraPosition, forward: cameraForward } = this.getCameraInfo(frame, referenceSpace);
		for (const xrMesh of meshes) {
			if (!this.shouldShowMeshInViewWithDistance(xrMesh, cameraPosition, cameraForward, frame, referenceSpace)) continue;
			const cachedChangedTime = this.meshTimedata.get(xrMesh)?.lastChangedTime;
			const currentChangedTime = xrMesh.lastChangedTime;
			const isNewMesh = cachedChangedTime === void 0;
			const isUpdated = cachedChangedTime !== void 0 && cachedChangedTime !== currentChangedTime;
			const isUnchanged = cachedChangedTime !== void 0 && cachedChangedTime === currentChangedTime;
			if (isNewMesh) {
				const threeMesh = this.createMesh(frame, xrMesh);
				this.xrMeshToThreeMesh.set(xrMesh, threeMesh);
				this.threeMeshToXrMesh.set(threeMesh, xrMesh);
				this.meshTimedata.set(xrMesh, {
					lastChangedTime: currentChangedTime,
					lastSeenTime: now
				});
				this.add(threeMesh);
				if (this.physics) threeMesh.initRapierPhysics(this.physics.RAPIER, this.physics.blendedWorld);
			} else if (isUpdated) {
				const threeMesh = this.xrMeshToThreeMesh.get(xrMesh);
				threeMesh.updateVertices(xrMesh);
				this.updateMeshPose(frame, xrMesh, threeMesh);
				this.meshTimedata.set(xrMesh, {
					lastChangedTime: currentChangedTime,
					lastSeenTime: now
				});
			} else if (isUnchanged) this.meshTimedata.set(xrMesh, {
				lastChangedTime: currentChangedTime,
				lastSeenTime: now
			});
		}
		if (now - this.lastCleanupTime >= this.CLEANUP_INTERVAL_MS) {
			this.cleanupStaleMeshes(now);
			this.lastCleanupTime = now;
		}
	}
	removeMesh(xrMesh, threeMesh) {
		this.xrMeshToThreeMesh.delete(xrMesh);
		this.threeMeshToXrMesh.delete(threeMesh);
		this.meshTimedata.delete(xrMesh);
		threeMesh.dispose();
		this.remove(threeMesh);
	}
	cleanupStaleMeshes(now) {
		const meshesToRemove = [];
		for (const [xrMesh] of this.xrMeshToThreeMesh.entries()) if (now - (this.meshTimedata.get(xrMesh)?.lastSeenTime || 0) >= this.MESH_STALE_TIME_MS) meshesToRemove.push(xrMesh);
		for (const xrMesh of meshesToRemove) {
			const threeMesh = this.xrMeshToThreeMesh.get(xrMesh);
			if (threeMesh) this.removeMesh(xrMesh, threeMesh);
		}
	}
	/**
	* Injects a set of meshes from the desktop simulator, bypassing the WebXR
	* `frame.detectedMeshes` path. Mirrors `PlaneDetector.setSimulatorPlanes`.
	*/
	setSimulatorMeshes(meshes) {
		this.usingSimulatorMeshes = true;
		for (const [xrMesh, threeMesh] of this.xrMeshToThreeMesh) this.removeMesh(xrMesh, threeMesh);
		for (const simMesh of meshes) {
			const threeMesh = new DetectedMesh(simMesh, simMesh.semanticLabel && this.debugMaterials.get(simMesh.semanticLabel) || this.fallbackDebugMaterial || this.defaultMaterial);
			if (simMesh.position) threeMesh.position.copy(simMesh.position);
			if (simMesh.quaternion) threeMesh.quaternion.copy(simMesh.quaternion);
			this.xrMeshToThreeMesh.set(simMesh, threeMesh);
			this.threeMeshToXrMesh.set(threeMesh, simMesh);
			this.add(threeMesh);
			if (this.physics) threeMesh.initRapierPhysics(this.physics.RAPIER, this.physics.blendedWorld);
		}
		return meshes.map((mesh) => this.xrMeshToThreeMesh.get(mesh));
	}
	clearSimulatorMeshes() {
		if (!this.usingSimulatorMeshes) return;
		for (const [source, mesh] of Array.from(this.xrMeshToThreeMesh.entries())) this.removeMesh(source, mesh);
		this.usingSimulatorMeshes = false;
	}
	dispose() {
		for (const [xrMesh, threeMesh] of Array.from(this.xrMeshToThreeMesh.entries())) this.removeMesh(xrMesh, threeMesh);
		this.defaultMaterial.dispose();
		this.fallbackDebugMaterial?.dispose();
		this.fallbackDebugMaterial = null;
		for (const material of this.debugMaterials.values()) material.dispose();
		this.debugMaterials.clear();
		this.usingSimulatorMeshes = false;
		this.physics = void 0;
	}
	createMesh(frame, xrMesh) {
		const semanticLabel = xrMesh.semanticLabel;
		const mesh = new DetectedMesh(xrMesh, semanticLabel && this.debugMaterials.get(semanticLabel) || this.fallbackDebugMaterial || this.defaultMaterial);
		this.updateMeshPose(frame, xrMesh, mesh);
		return mesh;
	}
	updateMeshPose(frame, xrMesh, mesh) {
		const pose = frame.getPose(xrMesh.meshSpace, this.renderer.xr.getReferenceSpace());
		if (pose) {
			mesh.position.copy(pose.transform.position);
			mesh.quaternion.copy(pose.transform.orientation);
			if (mesh instanceof DetectedMesh) {
				const rigidBody = mesh.getRigidBody;
				rigidBody?.setTranslation(mesh.position, false);
				rigidBody?.setRotation(mesh.quaternion, false);
			}
		}
	}
	getCameraInfo(frame, referenceSpace) {
		const viewerPose = frame.getViewerPose(referenceSpace);
		const cameraPosition = new THREE.Vector3(0, 0, 0);
		let cameraForward = new THREE.Vector3(0, 0, -1);
		if (viewerPose && viewerPose.views && viewerPose.views.length > 0) {
			const viewTransform = viewerPose.views[0].transform;
			const viewMatrix = new THREE.Matrix4().fromArray(viewTransform.matrix);
			cameraPosition.setFromMatrixPosition(viewMatrix);
			const forward = new THREE.Vector3(0, 0, -1);
			forward.applyMatrix4(viewMatrix);
			forward.sub(cameraPosition).normalize();
			cameraForward = forward;
		}
		return {
			position: cameraPosition,
			forward: cameraForward
		};
	}
	computeMeshBoundingBox(xrMesh) {
		const vertices = xrMesh.vertices;
		if (vertices.length < 3) return null;
		return new THREE.Box3().setFromArray(vertices);
	}
	/** Six clip planes from the view-projection matrix (left, right, bottom, top, near, far). */
	buildFrustumPlanes(viewMatrix, projectionMatrix) {
		const viewProjectionMatrix = new THREE.Matrix4();
		viewProjectionMatrix.multiplyMatrices(projectionMatrix, viewMatrix);
		const e = viewProjectionMatrix.elements;
		const planes = [
			new THREE.Plane().setComponents(e[3] + e[0], e[7] + e[4], e[11] + e[8], e[15] + e[12]),
			new THREE.Plane().setComponents(e[3] - e[0], e[7] - e[4], e[11] - e[8], e[15] - e[12]),
			new THREE.Plane().setComponents(e[3] + e[1], e[7] + e[5], e[11] + e[9], e[15] + e[13]),
			new THREE.Plane().setComponents(e[3] - e[1], e[7] - e[5], e[11] - e[9], e[15] - e[13]),
			new THREE.Plane().setComponents(e[3] + e[2], e[7] + e[6], e[11] + e[10], e[15] + e[14]),
			new THREE.Plane().setComponents(e[3] - e[2], e[7] - e[6], e[11] - e[10], e[15] - e[14])
		];
		for (const plane of planes) if (plane.normal.length() > 1e-4) plane.normalize();
		return planes;
	}
	frustumIntersectsBox(planes, box) {
		const boxMin = box.min;
		const boxMax = box.max;
		const axisVert = new THREE.Vector3();
		for (const plane of planes) {
			const n = plane.normal;
			axisVert.x = n.x < 0 ? boxMin.x : boxMax.x;
			axisVert.y = n.y < 0 ? boxMin.y : boxMax.y;
			axisVert.z = n.z < 0 ? boxMin.z : boxMax.z;
			if (plane.distanceToPoint(axisVert) < 0) return false;
		}
		return true;
	}
	shouldShowMeshInViewWithFrustum(mesh, frame, referenceSpace) {
		const meshPose = frame.getPose(mesh.meshSpace, referenceSpace);
		if (!meshPose) return true;
		const viewerPose = frame.getViewerPose(referenceSpace);
		if (!viewerPose || !viewerPose.views || viewerPose.views.length === 0) return true;
		const view = viewerPose.views[0];
		if (!view.projectionMatrix) return true;
		const localBoundingBox = this.computeMeshBoundingBox(mesh);
		if (!localBoundingBox) return true;
		const meshTransform = new THREE.Matrix4().fromArray(meshPose.transform.matrix);
		const meshPosition = new THREE.Vector3();
		const meshQuaternion = new THREE.Quaternion();
		const meshScale = new THREE.Vector3();
		meshTransform.decompose(meshPosition, meshQuaternion, meshScale);
		const corners = [
			new THREE.Vector3(localBoundingBox.min.x, localBoundingBox.min.y, localBoundingBox.min.z),
			new THREE.Vector3(localBoundingBox.max.x, localBoundingBox.min.y, localBoundingBox.min.z),
			new THREE.Vector3(localBoundingBox.min.x, localBoundingBox.max.y, localBoundingBox.min.z),
			new THREE.Vector3(localBoundingBox.max.x, localBoundingBox.max.y, localBoundingBox.min.z),
			new THREE.Vector3(localBoundingBox.min.x, localBoundingBox.min.y, localBoundingBox.max.z),
			new THREE.Vector3(localBoundingBox.max.x, localBoundingBox.min.y, localBoundingBox.max.z),
			new THREE.Vector3(localBoundingBox.min.x, localBoundingBox.max.y, localBoundingBox.max.z),
			new THREE.Vector3(localBoundingBox.max.x, localBoundingBox.max.y, localBoundingBox.max.z)
		];
		for (const corner of corners) {
			corner.multiply(meshScale);
			corner.applyQuaternion(meshQuaternion);
			corner.add(meshPosition);
		}
		const worldBox = new THREE.Box3().setFromPoints(corners);
		const viewTransform = view.transform;
		const viewMatrix = new THREE.Matrix4().fromArray(viewTransform.matrix).invert();
		const projectionMatrix = new THREE.Matrix4().fromArray(view.projectionMatrix);
		const frustumPlanes = this.buildFrustumPlanes(viewMatrix, projectionMatrix);
		return this.frustumIntersectsBox(frustumPlanes, worldBox);
	}
	shouldShowMeshInViewWithDistance(mesh, cameraPosition, cameraForward, frame, referenceSpace) {
		const meshPose = frame.getPose(mesh.meshSpace, referenceSpace);
		if (!meshPose) return true;
		const meshPosition = new THREE.Vector3();
		meshPosition.setFromMatrixPosition(new THREE.Matrix4().fromArray(meshPose.transform.matrix));
		const dx = meshPosition.x - cameraPosition.x;
		const dy = meshPosition.y - cameraPosition.y;
		const dz = meshPosition.z - cameraPosition.z;
		const distanceSq = dx * dx + dy * dy + dz * dz;
		const distance = Math.sqrt(distanceSq);
		if (distance > this.kMaxViewDistance) return false;
		if (distance > .001) {
			const invDistance = 1 / distance;
			if (dx * invDistance * cameraForward.x + dy * invDistance * cameraForward.y + dz * invDistance * cameraForward.z < this.kFOVCosThreshold) return false;
		}
		return true;
	}
};
//#endregion
//#region src/world/sounds/SoundDetectorBackend.ts
/**
* Base class for sound detector backends.
* Handles the orchestration of normalizing audio, running classifiers and creating results.
*/
var BaseDetectorBackend = class {
	constructor(context) {
		this.context = context;
	}
	/**
	* Calculates debug information for the given audio data.
	* @param audio - The normalized audio data.
	* @returns An object containing RMS, buffer size, and sample rate.
	*/
	populateDebugData(audio) {
		let sumSquares = 0;
		const audioData = audio.data;
		for (let i = 0; i < audioData.length; i++) sumSquares += audioData[i] * audioData[i];
		return {
			rms: Math.sqrt(sumSquares / audioData.length),
			bufferSize: audioData.length,
			sampleRate: this.context.sampleRate
		};
	}
	dispose() {}
};
//#endregion
//#region src/world/sounds/backends/MediaPipeDetectorBackend.ts
let FilesetResolver$2;
let AudioClassifier;
async function loadMediaPipeModule$2() {
	if (FilesetResolver$2 && AudioClassifier) return;
	try {
		const mediapipeModule = await import("@mediapipe/tasks-audio");
		FilesetResolver$2 = mediapipeModule.FilesetResolver;
		AudioClassifier = mediapipeModule.AudioClassifier;
		console.log("'@mediapipe/tasks-audio' module loaded successfully.");
	} catch (error) {
		console.error("Failed to load MediaPipe module:", error);
		throw error;
	}
}
var MediaPipeDetectorBackend = class extends BaseDetectorBackend {
	constructor(context) {
		super(context);
		this.chunkSamples = 16e3;
		this.accumulatedAudio = [];
		this.audioClassifier = null;
		const mediapipeConfig = this.context.options.sounds.backendConfig.mediapipe;
		this.chunkSamples = mediapipeConfig.chunkSamples;
		this.tryInitializeAudioClassifier();
	}
	async tryInitializeAudioClassifier() {
		if (this.audioClassifier) return;
		await loadMediaPipeModule$2();
		const mediapipeConfig = this.context.options.sounds.backendConfig.mediapipe;
		const audioTasks = await FilesetResolver$2.forAudioTasks(mediapipeConfig.wasmFilesUrl);
		this.audioClassifier = await AudioClassifier.createFromOptions(audioTasks, { baseOptions: { modelAssetPath: mediapipeConfig.modelAssetPath } });
	}
	/**
	* Normalizes audio data received as an ArrayBuffer (containing Int16 samples)
	* into a Float32Array with values in the range [-1.0, 1.0] that the MediaPipe
	* classifier can understand.
	* @param arrayBuffer - The raw audio data buffer.
	* @returns The normalized audio data.
	*/
	normalizeAudio(arrayBuffer) {
		const int16Data = new Int16Array(arrayBuffer);
		const normalizedAudio = new Float32Array(int16Data.length);
		for (let i = 0; i < int16Data.length; i++) normalizedAudio[i] = int16Data[i] / 32768;
		return { data: normalizedAudio };
	}
	classify(audio) {
		if (!this.audioClassifier) return null;
		const audioData = audio.data;
		for (let i = 0; i < audioData.length; i++) this.accumulatedAudio.push(audioData[i]);
		if (this.accumulatedAudio.length >= this.chunkSamples) {
			const chunk = new Float32Array(this.accumulatedAudio.slice(0, this.chunkSamples));
			this.accumulatedAudio = this.accumulatedAudio.slice(this.chunkSamples);
			return {
				items: this.audioClassifier.classify(chunk, this.context.sampleRate),
				debug: this.context.options.sounds.showDebugInfo ? this.populateDebugData({ data: chunk }) : void 0
			};
		}
		return null;
	}
	dispose() {
		this.audioClassifier?.close();
		this.audioClassifier = null;
		this.accumulatedAudio = [];
	}
};
//#endregion
//#region src/world/sounds/SoundDetector.ts
const DEFAULT_SAMPLE_RATE = 44e3;
/**
* Detects and classifies sounds in the user's environment using a specified backend.
* It queries an audio classifier model with the device mic input stream and returns
* classifications over specific time intervals along with confidence scores.
*/
var SoundDetector = class extends Script {
	constructor(..._args) {
		super(..._args);
		this._detectorBackends = /* @__PURE__ */ new Map();
		this._isListening = false;
	}
	static {
		this.dependencies = { options: WorldOptions };
	}
	get isListening() {
		return this._isListening;
	}
	/**
	* Initializes the SoundDetector.
	*/
	async init({ options }) {
		this.options = options;
	}
	/**
	* Starts listening to the default mic input stream.
	*/
	async startListening() {
		if (this._isListening) return;
		if (!this.audioListener) this.audioListener = new AudioListener({
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true
		});
		const sampleRate = this.audioListener?.audioContext?.sampleRate || DEFAULT_SAMPLE_RATE;
		const backend = await this.getOrCreateDetectorBackend(sampleRate);
		try {
			this._isListening = true;
			await this.audioListener.startCapture({ onAudioData: async (buffer) => {
				if (!backend) return;
				const normalizedAudio = backend.normalizeAudio(buffer);
				const audioClassifierResult = backend.classify(normalizedAudio);
				if (audioClassifierResult) this.dispatchEvent({
					type: "soundDetected",
					audioClassifierResult
				});
			} });
			console.log("SoundDetector: Started listening using AudioListener.");
		} catch (error) {
			console.error("SoundDetector: Failed to start audio classification:", error);
			this._isListening = false;
		}
	}
	/**
	* Stops listening and releases resources.
	*/
	stopListening() {
		if (!this._isListening) return;
		this.audioListener?.stopCapture();
		this._isListening = false;
		console.log("SoundDetector: Stopped listening.");
	}
	update(_timestamp, _frame) {}
	dispose() {
		this.stopListening();
		for (const backendPromise of this._detectorBackends.values()) backendPromise.then((backend) => backend.dispose()).catch(() => {});
		this._detectorBackends.clear();
		this.audioListener = void 0;
	}
	getOrCreateDetectorBackend(sampleRate) {
		if (!this.options) throw new Error("SoundDetector: Options not initialized. Call init first.");
		const activeBackend = this.options.sounds.backendConfig.activeBackend;
		let detectorBackendPromise = this._detectorBackends.get(activeBackend);
		if (!detectorBackendPromise) {
			detectorBackendPromise = (async () => {
				switch (activeBackend) {
					case "mediapipe": return new MediaPipeDetectorBackend({
						options: this.options,
						sampleRate
					});
					default: throw new Error(`SoundDetector backend '${activeBackend}' is not supported.`);
				}
			})();
			this._detectorBackends.set(activeBackend, detectorBackendPromise);
		}
		return detectorBackendPromise;
	}
};
//#endregion
//#region src/utils/TemporalPolyfill.ts
/**
* Temporary polyfill until Chrome 148 is rolled out more widely.
* Converts a Temporal.Duration or Temporal.DurationLike to milliseconds.
*/
function durationToMs(duration) {
	if (typeof Temporal !== "undefined") return Temporal.Duration.from(duration).total({ unit: "millisecond" });
	if (typeof duration === "string") return 0;
	let ms = 0;
	if (duration.milliseconds) ms += duration.milliseconds;
	if (duration.seconds) ms += duration.seconds * 1e3;
	if (duration.minutes) ms += duration.minutes * 60 * 1e3;
	if (duration.hours) ms += duration.hours * 60 * 60 * 1e3;
	if (duration.days) ms += duration.days * 24 * 60 * 60 * 1e3;
	if (duration.weeks) ms += duration.weeks * 7 * 24 * 60 * 60 * 1e3;
	if (duration.months) ms += duration.months * 30 * 24 * 60 * 60 * 1e3;
	if (duration.years) ms += duration.years * 365 * 24 * 60 * 60 * 1e3;
	if (duration.microseconds) ms += duration.microseconds / 1e3;
	if (duration.nanoseconds) ms += duration.nanoseconds / 1e6;
	return ms;
}
//#endregion
//#region src/world/HorizontalPlacement.ts
const ORTHOGONALITY_TOLERANCE = 1e-6;
const MIN_DISTANCE_METERS = .75;
const MAX_DISTANCE_METERS = 3;
const PREFERRED_DISTANCE_METERS = 1.5;
const MIN_COMFORT_DISTANCE_METERS = 1.1;
const TABLE_SCORE = 100;
const OTHER_SURFACE_SCORE = 50;
const HEIGHT_WEIGHT = 20;
const ABOVE_CAMERA_PENALTY = 100;
const ALIGNMENT_WEIGHT = 50;
const DISTANCE_WEIGHT = 10;
const TOO_CLOSE_PENALTY = 60;
/**
* Places an object onto a suitable horizontal plane in the environment.
* It prioritizes planes in front of the user, prefers tables/elevated surfaces over floors,
* and ensures the object does not intersect other existing objects or other planes in the scene.
* If placement fails in the current frame, it continues retrying frame-by-frame until the timeout is reached.
*
* ### Algorithm Details:
* 1. **Filter Horizontal Surfaces**: Fetches all planes and filters for horizontal surfaces, completely skipping
*    any upside-down planes (whose normal y-component points downwards).
* 2. **Obstacle Gathering**: Traverses the active Three.js scene to identify visible collidable meshes, including
*    all other detected plane meshes (excluding the placement plane itself) and excluding user rigs/helpers.
* 3. **User-Centric Grid Sampling**: For each horizontal plane, projects the user's position onto the plane, restricts
*    the sampling range to a 3.0-meter radius bounding box centered around this projection, and grid-samples coordinates
*    strictly within the plane's polygon boundaries.
* 4. **Priority Scoring**: Assigns scores to sampled candidates, prioritizing elevated surfaces (tables over floors)
*    located comfortably in front of the user (0.75m to 3.0m range, pointing in camera look direction).
* 5. **Validation & Collision Check**: Evaluates candidate poses in descending score order without moving the object.
*    Validates placement against the bounds of collidable obstacles.
* 6. **Frame Yielding & Retry**: If no candidates succeed in the current frame, yields to the next frame via `waitFrame`
*    and repeats the process until a clean spot is found or the timeout is reached.
*
* @param objectToPlace - The Three.js Object3D to place.
* @param camera - The current active camera (to evaluate user position and look direction).
* @param scene - The active scene containing all collidable obstacles.
* @param planes - The PlaneDetector instance providing detected real-world planes.
* @param meshes - The MeshDetector instance providing environmental mesh obstacles.
* @param waitFrame - The WaitFrame component to yield execution between frames.
* @param timeout - Timeout duration as a Temporal.Duration or Temporal.DurationLike object (defaults to 500ms).
* @param gridSteps - Number of steps along each axis for grid sampling candidate positions.
* @returns A promise resolving to true if successfully placed, false otherwise.
*/
async function placeOnHorizontalSurface(objectToPlace, camera, scene, planes, meshes, waitFrame, timer, timeout, gridSteps) {
	const timeoutSeconds = durationToMs(timeout) / 1e3;
	const startElapsed = timer.getElapsed();
	let lastAttemptElapsed;
	let lastEvaluatedPlanes;
	let lastPlaneChangedTimes;
	while (true) {
		const elapsed = timer.getElapsed() - startElapsed;
		if (elapsed >= timeoutSeconds) return false;
		const horizontalPlanes = getHorizontalPlanes(planes);
		if (horizontalPlanes.length === 0) {
			await waitFrame.waitFrame();
			continue;
		}
		if (lastAttemptElapsed !== void 0 && elapsed > lastAttemptElapsed && elapsed - lastAttemptElapsed < .249999 && !havePlanesChanged(horizontalPlanes, lastEvaluatedPlanes, lastPlaneChangedTimes)) {
			await waitFrame.waitFrame();
			continue;
		}
		lastAttemptElapsed = elapsed;
		lastEvaluatedPlanes = horizontalPlanes;
		lastPlaneChangedTimes = horizontalPlanes.map((plane) => plane.xrPlane?.lastChangedTime ?? plane.simulatorPlane?.lastChangedTime ?? 0);
		const localSubtreeBoxes = collectSubtreeLocalBoxes(objectToPlace);
		objectToPlace.parent?.updateWorldMatrix(true, false);
		const parentWorldMatrix = objectToPlace.parent?.matrixWorld ?? IDENTITY_MATRIX;
		const determinant = parentWorldMatrix.determinant();
		const { scale } = objectToPlace;
		if (!localSubtreeBoxes.length || !Number.isFinite(determinant) || determinant === 0 || scale.x === 0 || scale.y === 0 || scale.z === 0) {
			await waitFrame.waitFrame();
			continue;
		}
		const parentInverse = parentWorldMatrix.clone().invert();
		const collidableObjects = [];
		const collectObstacles = (child) => {
			if (!child.visible || child.userData.xrblocksPrivate === true) return;
			if (child === objectToPlace || child === meshes || child === camera) return;
			if (child.name && (child.name.includes("controller") || child.name.includes("reticle") || child.name.includes("helper"))) return;
			if ("isMesh" in child && child.isMesh) collidableObjects.push(child);
			for (const descendant of child.children) collectObstacles(descendant);
		};
		collectObstacles(scene);
		const candidates = [];
		const cameraPos = camera.getWorldPosition(new THREE.Vector3());
		const cameraForward = camera.getWorldDirection(new THREE.Vector3());
		const localCameraScratch = new THREE.Vector3();
		const worldPtScratch = new THREE.Vector3();
		const toPointScratch = new THREE.Vector3();
		for (const plane of horizontalPlanes) {
			const polygon = getLocalPolygon(plane);
			if (polygon.length < 3 || plane.matrixWorld.determinant() === 0) continue;
			const planeInverse = plane.matrixWorld.clone().invert();
			const normal = new THREE.Vector3(0, 1, 0).transformDirection(plane.matrixWorld);
			const localCameraPos = localCameraScratch.copy(cameraPos).applyMatrix4(planeInverse);
			const localProjected = new THREE.Vector2(localCameraPos.x, localCameraPos.z);
			let polygonMinX = Infinity;
			let polygonMaxX = -Infinity;
			let polygonMinY = Infinity;
			let polygonMaxY = -Infinity;
			for (const p of polygon) {
				if (p.x < polygonMinX) polygonMinX = p.x;
				if (p.x > polygonMaxX) polygonMaxX = p.x;
				if (p.y < polygonMinY) polygonMinY = p.y;
				if (p.y > polygonMaxY) polygonMaxY = p.y;
			}
			const planeScale = worldPtScratch.setFromMatrixScale(plane.matrixWorld);
			const xRadius = MAX_DISTANCE_METERS / planeScale.x;
			const zRadius = MAX_DISTANCE_METERS / planeScale.z;
			const minX = Math.max(polygonMinX, localProjected.x - xRadius);
			const maxX = Math.min(polygonMaxX, localProjected.x + xRadius);
			const minY = Math.max(polygonMinY, localProjected.y - zRadius);
			const maxY = Math.min(polygonMaxY, localProjected.y + zRadius);
			if (minX >= maxX || minY >= maxY) continue;
			const localPoints = [];
			if (isPointInPolygon(localProjected, polygon)) localPoints.push(localProjected);
			const center = new THREE.Vector2((polygonMinX + polygonMaxX) / 2, (polygonMinY + polygonMaxY) / 2);
			if (center.x >= minX && center.x <= maxX && center.y >= minY && center.y <= maxY) {
				if (isPointInPolygon(center, polygon)) localPoints.push(center);
			}
			for (let i = 0; i < gridSteps; i++) {
				const x = minX + i / (gridSteps - 1) * (maxX - minX);
				for (let j = 0; j < gridSteps; j++) {
					const z = minY + j / (gridSteps - 1) * (maxY - minY);
					const candidatePt = new THREE.Vector2(x, z);
					if (isPointInPolygon(candidatePt, polygon)) localPoints.push(candidatePt);
				}
			}
			const label = (plane.label || "").toLowerCase();
			let semanticScore = OTHER_SURFACE_SCORE;
			if (label === "table" || label === "desk" || label === "counter") semanticScore = TABLE_SCORE;
			else if (label === "floor") semanticScore = 0;
			for (const localPt of localPoints) {
				const worldPt = worldPtScratch.set(localPt.x, 0, localPt.y).applyMatrix4(plane.matrixWorld);
				const heightDiff = worldPt.y - cameraPos.y;
				const heightScore = worldPt.y * HEIGHT_WEIGHT - Math.max(0, heightDiff) * ABOVE_CAMERA_PENALTY;
				const toPoint = toPointScratch.copy(worldPt).sub(cameraPos);
				const distance = toPoint.length();
				if (distance < MIN_DISTANCE_METERS || distance > MAX_DISTANCE_METERS) continue;
				const alignment = toPoint.multiplyScalar(1 / distance).dot(cameraForward);
				const alignmentScore = alignment >= 0 ? alignment * ALIGNMENT_WEIGHT : -1e3;
				const distancePenalty = Math.max(0, MIN_COMFORT_DISTANCE_METERS - distance) * TOO_CLOSE_PENALTY + Math.abs(distance - PREFERRED_DISTANCE_METERS) * DISTANCE_WEIGHT;
				const score = semanticScore + heightScore + alignmentScore - distancePenalty;
				candidates.push({
					plane,
					planeInverse,
					normal,
					point: worldPt.clone(),
					score
				});
			}
		}
		if (!candidates.length) {
			await waitFrame.waitFrame();
			continue;
		}
		candidates.sort((a, b) => b.score - a.score);
		if (collidableObjects.some((obstacle) => isDescendantOf(objectToPlace, obstacle))) {
			await waitFrame.waitFrame();
			continue;
		}
		const obstacleBox = new THREE.Box3();
		let obstacleBounds;
		const position = new THREE.Vector3();
		const quaternion = new THREE.Quaternion();
		const upVector = new THREE.Vector3();
		const forwardVector = new THREE.Vector3();
		const rightVector = new THREE.Vector3();
		const rotationMatrix = new THREE.Matrix4();
		const rootMatrix = new THREE.Matrix4();
		const nodeMatrix = new THREE.Matrix4();
		const transformedNodeBox = new THREE.Box3();
		const collisionBox = new THREE.Box3();
		const planeBounds = new THREE.Box3();
		function measureBounds(bounds) {
			bounds.makeEmpty();
			for (const entry of localSubtreeBoxes) {
				nodeMatrix.multiplyMatrices(rootMatrix, entry.relMatrix);
				transformedNodeBox.copy(entry.box).applyMatrix4(nodeMatrix);
				bounds.union(transformedNodeBox);
			}
		}
		for (const cand of candidates) {
			if (timer.getElapsed() - startElapsed >= timeoutSeconds) break;
			upVector.copy(cand.normal).transformDirection(parentInverse);
			forwardVector.copy(cameraPos).sub(cand.point).projectOnPlane(cand.normal);
			if (forwardVector.lengthSq() < Number.EPSILON) forwardVector.setFromMatrixColumn(cand.plane.matrixWorld, 2);
			forwardVector.transformDirection(parentInverse);
			if (Math.abs(upVector.dot(forwardVector)) > ORTHOGONALITY_TOLERANCE) continue;
			rightVector.crossVectors(upVector, forwardVector).normalize();
			rotationMatrix.makeBasis(rightVector, upVector, forwardVector);
			quaternion.setFromRotationMatrix(rotationMatrix).normalize();
			rootMatrix.compose(ZERO_VECTOR, quaternion, objectToPlace.scale).premultiply(parentWorldMatrix).setPosition(ZERO_VECTOR);
			measureBounds(collisionBox);
			if (!hasFiniteBounds(collisionBox)) continue;
			if (cand.normal.y !== 1) {
				rootMatrix.setPosition(cand.point).premultiply(cand.planeInverse);
				measureBounds(planeBounds);
				position.setFromMatrixColumn(cand.plane.matrixWorld, 1).multiplyScalar(-planeBounds.min.y).add(cand.point);
			} else {
				position.copy(cand.point);
				position.y -= collisionBox.min.y;
			}
			collisionBox.translate(position);
			let collision = false;
			for (const obstacle of collidableObjects) {
				if (obstacle === cand.plane) continue;
				let bounds = obstacleBounds?.get(obstacle);
				if (!bounds) {
					obstacle.updateWorldMatrix(true, false);
					bounds = obstacleBox.setFromObject(obstacle);
					if (obstacleBounds) {
						bounds = bounds.clone();
						obstacleBounds.set(obstacle, bounds);
					}
				}
				if (collisionBox.intersectsBox(bounds)) {
					collision = true;
					break;
				}
			}
			if (!collision) {
				position.applyMatrix4(parentInverse);
				if (!Number.isFinite(position.lengthSq())) continue;
				objectToPlace.position.copy(position);
				objectToPlace.quaternion.copy(quaternion);
				if (!objectToPlace.matrixAutoUpdate) objectToPlace.updateMatrix();
				objectToPlace.updateMatrixWorld(true);
				return true;
			}
			obstacleBounds ??= /* @__PURE__ */ new Map();
		}
		await waitFrame.waitFrame();
	}
}
function getHorizontalPlanes(planes) {
	if (!planes) return [];
	return planes.get().filter((plane) => {
		const orientation = plane.orientation?.toLowerCase();
		const label = plane.label?.toLowerCase();
		if (orientation === "vertical" || label === "ceiling") return false;
		plane.updateWorldMatrix(true, false);
		if (planeUp.setFromMatrixColumn(plane.matrixWorld, 1).y <= 0) return false;
		return orientation === "horizontal" || label === "floor" || label === "table" || label === "desk" || label === "counter" || label === "horizontal";
	});
}
const IDENTITY_MATRIX = new THREE.Matrix4();
const planeUp = new THREE.Vector3();
const ZERO_VECTOR = new THREE.Vector3();
const xrPlanePolygonCache = /* @__PURE__ */ new WeakMap();
function havePlanesChanged(current, prevPlanes, prevChangedTimes) {
	if (!prevPlanes || !prevChangedTimes || current.length !== prevPlanes.length) return true;
	for (let i = 0; i < current.length; i++) if (current[i] !== prevPlanes[i] || (current[i].xrPlane?.lastChangedTime ?? current[i].simulatorPlane?.lastChangedTime ?? 0) !== prevChangedTimes[i]) return true;
	return false;
}
function getLocalPolygon(plane) {
	if (plane.simulatorPlane) return plane.simulatorPlane.polygon;
	else if (plane.xrPlane) {
		const xrPlane = plane.xrPlane;
		const cached = xrPlanePolygonCache.get(xrPlane);
		if (cached && cached.lastChangedTime === xrPlane.lastChangedTime) return cached.polygon;
		const polygon = xrPlane.polygon.map((p) => new THREE.Vector2(p.x, p.z));
		xrPlanePolygonCache.set(xrPlane, {
			lastChangedTime: xrPlane.lastChangedTime,
			polygon
		});
		return polygon;
	}
	return [];
}
function isPointInPolygon(point, polygon) {
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const xi = polygon[i].x, yi = polygon[i].y;
		const xj = polygon[j].x, yj = polygon[j].y;
		if (yi > point.y !== yj > point.y && point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}
function isDescendantOf(child, parent) {
	let current = child.parent;
	while (current) {
		if (current === parent) return true;
		current = current.parent;
	}
	return false;
}
function collectSubtreeLocalBoxes(root) {
	const entries = [];
	function traverse(node, relMatrix) {
		if (node !== root && !node.visible || node.userData.xrblocksPrivate === true) return;
		const boundedObject = node;
		if (boundedObject.boundingBox === null) boundedObject.computeBoundingBox?.();
		if (node instanceof UICard) {
			const size = getResolvedUICardSize(node);
			if (size) {
				const x = -CARD_ANCHORS[node.anchorX] * size.width;
				const y = -CARD_ANCHORS[node.anchorY] * size.height;
				entries.push({
					box: new THREE.Box3(new THREE.Vector3(x, y, 0), new THREE.Vector3(x + size.width, y + size.height, 0)),
					relMatrix
				});
			}
		} else if (boundedObject.boundingBox?.isBox3) {
			if (!boundedObject.boundingBox.isEmpty()) entries.push({
				box: boundedObject.boundingBox,
				relMatrix: relMatrix.clone()
			});
		} else {
			const mesh = node;
			if (mesh.geometry) {
				if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
				if (mesh.geometry.boundingBox && !mesh.geometry.boundingBox.isEmpty()) entries.push({
					box: mesh.geometry.boundingBox,
					relMatrix: relMatrix.clone()
				});
			}
		}
		for (const child of node.children) {
			const childMatrix = new THREE.Matrix4();
			if (child.matrixAutoUpdate) childMatrix.compose(child.position, child.quaternion, child.scale);
			else childMatrix.copy(child.matrix);
			traverse(child, childMatrix.premultiply(relMatrix));
		}
	}
	traverse(root, IDENTITY_MATRIX);
	return entries;
}
function hasFiniteBounds(box) {
	return !box.isEmpty() && Number.isFinite(box.min.x) && Number.isFinite(box.min.y) && Number.isFinite(box.min.z) && Number.isFinite(box.max.x) && Number.isFinite(box.max.y) && Number.isFinite(box.max.z);
}
//#endregion
//#region src/world/humans/DetectedBodyPose.ts
/**
* Names of key human body joints and anatomical landmarks.
* Includes standard MediaPipe pose landmarks and composite landmarks for
* skeletal animation compatibility (e.g., Hips, Spine, Chest, Neck, Head).
*/
let PoseJointName = /* @__PURE__ */ function(PoseJointName) {
	PoseJointName["Nose"] = "nose";
	PoseJointName["LeftEye"] = "leftEye";
	PoseJointName["RightEye"] = "rightEye";
	PoseJointName["LeftEar"] = "leftEar";
	PoseJointName["RightEar"] = "rightEar";
	PoseJointName["LeftShoulder"] = "leftShoulder";
	PoseJointName["RightShoulder"] = "rightShoulder";
	PoseJointName["LeftElbow"] = "leftElbow";
	PoseJointName["RightElbow"] = "rightElbow";
	PoseJointName["LeftWrist"] = "leftWrist";
	PoseJointName["RightWrist"] = "rightWrist";
	PoseJointName["LeftHip"] = "leftHip";
	PoseJointName["RightHip"] = "rightHip";
	PoseJointName["LeftKnee"] = "leftKnee";
	PoseJointName["RightKnee"] = "rightKnee";
	PoseJointName["LeftAnkle"] = "leftAnkle";
	PoseJointName["RightAnkle"] = "rightAnkle";
	PoseJointName["LeftFoot"] = "leftFoot";
	PoseJointName["RightFoot"] = "rightFoot";
	PoseJointName["Hips"] = "hips";
	PoseJointName["Spine"] = "spine";
	PoseJointName["Chest"] = "chest";
	PoseJointName["Neck"] = "neck";
	PoseJointName["Head"] = "head";
	return PoseJointName;
}({});
/**
* Represents a single human body pose detected in physical space.
* Inherits from `THREE.Object3D` to fit naturally into the Three.js scene graph,
* positioning itself at the estimated hips/center of the tracked human.
*/
var DetectedBodyPose = class extends THREE.Object3D {
	/**
	* Creates an instance of DetectedBodyPose.
	*
	* @param poseId - A unique tracking identifier for this body pose.
	* @param landmarks - The list of raw and 3D-projected anatomical landmarks.
	* @param detection2DBoundingBox - The 2D bounding box of the person in normalized screen space.
	*/
	constructor(poseId, landmarks, detection2DBoundingBox) {
		super();
		this.poseId = poseId;
		this.landmarks = landmarks;
		this.detection2DBoundingBox = detection2DBoundingBox;
		const hipsPos = this.getJointPosition("hips");
		if (hipsPos) this.position.copy(hipsPos);
	}
	/**
	* Returns the 3D world space position of a specific joint/landmark in meters.
	* Exposes both standard MediaPipe landmark mappings and composite VRM/humanoid landmarks.
	*
	* The pose model always returns all landmarks, including ones it could not
	* actually see, so a body that is only half in frame still reports legs. Pass
	* `minVisibility` to drop those guesses instead of drawing them.
	*
	* @param name - The name of the joint (standard or composite).
	* @param options - Set `minVisibility` to reject landmarks the model is not
	*   confident about. Defaults to 0, which keeps every landmark.
	* @returns A clone of the 3D world space position vector, or `null` if the joint is undetected, unprojected, or below `minVisibility`.
	*/
	getJointPosition(name, { minVisibility = 0 } = {}) {
		const getMPWorldPos = (index) => {
			const lm = this.landmarks[index];
			if (!lm || !lm.worldPosition) return null;
			if (minVisibility > 0 && (lm.visibility ?? 0) < minVisibility) return null;
			return lm.worldPosition.clone();
		};
		switch (name) {
			case "nose": return getMPWorldPos(0);
			case "leftEye": return getMPWorldPos(2);
			case "rightEye": return getMPWorldPos(5);
			case "leftEar": return getMPWorldPos(7);
			case "rightEar": return getMPWorldPos(8);
			case "leftShoulder": return getMPWorldPos(11);
			case "rightShoulder": return getMPWorldPos(12);
			case "leftElbow": return getMPWorldPos(13);
			case "rightElbow": return getMPWorldPos(14);
			case "leftWrist": return getMPWorldPos(15);
			case "rightWrist": return getMPWorldPos(16);
			case "leftHip": return getMPWorldPos(23);
			case "rightHip": return getMPWorldPos(24);
			case "leftKnee": return getMPWorldPos(25);
			case "rightKnee": return getMPWorldPos(26);
			case "leftAnkle": return getMPWorldPos(27);
			case "rightAnkle": return getMPWorldPos(28);
			case "leftFoot": return getMPWorldPos(31);
			case "rightFoot": return getMPWorldPos(32);
			case "hips": {
				const lHip = getMPWorldPos(23);
				const rHip = getMPWorldPos(24);
				if (lHip && rHip) return new THREE.Vector3().addVectors(lHip, rHip).multiplyScalar(.5);
				return lHip || rHip || null;
			}
			case "spine": {
				const hips = this.getJointPosition("hips", { minVisibility });
				const chest = this.getJointPosition("chest", { minVisibility });
				if (hips && chest) return new THREE.Vector3().addVectors(hips, chest).multiplyScalar(.5);
				return hips || chest || null;
			}
			case "chest": {
				const lShoulder = getMPWorldPos(11);
				const rShoulder = getMPWorldPos(12);
				if (lShoulder && rShoulder) return new THREE.Vector3().addVectors(lShoulder, rShoulder).multiplyScalar(.5);
				return lShoulder || rShoulder || null;
			}
			case "neck": {
				const chest = this.getJointPosition("chest", { minVisibility });
				const nose = getMPWorldPos(0);
				if (chest && nose) return new THREE.Vector3().addVectors(chest, nose).multiplyScalar(.5);
				return chest || nose || null;
			}
			case "head": {
				const nose = getMPWorldPos(0);
				const lEar = getMPWorldPos(7);
				const rEar = getMPWorldPos(8);
				if (nose && lEar && rEar) {
					const midEar = new THREE.Vector3().addVectors(lEar, rEar).multiplyScalar(.5);
					return new THREE.Vector3().addVectors(nose, midEar).multiplyScalar(.5);
				}
				return nose || lEar || rEar || null;
			}
		}
		return null;
	}
};
//#endregion
//#region src/world/humans/HumanDetectorBackend.ts
/**
* Abstract base class for all human pose detection backends (e.g., MediaPipe).
*
* Implements a Template Method pattern via `run()`, which orchestrates the
* detection pipeline by checking availability, acquiring a camera snapshot,
* and calling the abstract `detect()` hook implemented by specific backends.
*/
var BaseHumanBackend = class {
	/**
	* Creates an instance of BaseHumanBackend.
	* @param context - The shared dependency and configuration context.
	*/
	constructor(context) {
		this.context = context;
	}
	/**
	* The orchestration pipeline (Template Method) for running human detection.
	* Checks backend availability and obtains a camera snapshot before running the concrete detection model.
	*
	* @param depthMeshSnapshot - The current 3D depth mesh snapshot of the physical environment.
	* @param cameraParametersSnapshot - The current camera parameters and matrix transforms.
	* @returns A promise that resolves to an array of detected body poses.
	*/
	async run(depthMeshSnapshot, cameraParametersSnapshot) {
		if (!await this.isAvailable()) return [];
		const snapshot = await this.getSnapshot();
		if (!snapshot) return [];
		return this.detect(snapshot, depthMeshSnapshot, cameraParametersSnapshot);
	}
	dispose() {}
};
//#endregion
//#region src/world/shared/MediaPipeVisionWorker.ts
/**
* CDN module the worker dynamic-imports for MediaPipe. Workers cannot see the
* host page's importmap, so they need an absolute URL. Bump this in lockstep
* with the importmap entries in the demos that use MediaPipe.
*/
const MEDIAPIPE_MODULE_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34/vision_bundle.mjs";
const MEDIA_PIPE_VISION_WORKER_SOURCE = `
let task = null;

async function init(config) {
  const mod = await import(config.mediapipeModuleUrl);
  const { FilesetResolver } = mod;
  const TaskClass = mod[config.taskName];
  if (!TaskClass) {
    throw new Error('unknown MediaPipe task: ' + config.taskName);
  }
  const vision = await FilesetResolver.forVisionTasks(config.wasmFilesUrl);
  task = await TaskClass.createFromOptions(vision, config.taskOptions);
}

self.onmessage = async (event) => {
  const { id, type } = event.data;
  try {
    if (type === 'init') {
      await init(event.data.config);
      self.postMessage({ id, ok: true });
    } else if (type === 'detect') {
      if (!task) throw new Error('worker not initialized');
      const bitmap = event.data.imageBitmap;
      const result = task.detect(bitmap);
      bitmap.close();
      self.postMessage({ id, ok: true, result });
    } else {
      throw new Error('unknown message type: ' + type);
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: (err && err.message) || String(err),
    });
  }
};
`;
/**
* Runs a single MediaPipe vision task in a dedicated web worker.
*
* Results are whatever the task's `detect()` returns, as a structured-clonable
* object. Callers cast to the matching MediaPipe result type and do their own
* post-processing on the main thread, since that work usually needs the live
* depth mesh and camera matrices.
*/
var MediaPipeVisionWorkerClient = class MediaPipeVisionWorkerClient {
	/**
	* @param label - Name used in error messages, e.g. `MediaPipeFaceBackend`.
	*/
	constructor(label) {
		this.label = label;
		this.worker = null;
		this.workerUrl = null;
		this.nextRequestId = 0;
		this.pendingRequests = /* @__PURE__ */ new Map();
	}
	/** Whether this environment can host the worker at all. */
	static isSupported() {
		return typeof Worker !== "undefined" && typeof Blob !== "undefined";
	}
	/**
	* Spawns the worker and loads the model. Resolves once the task is ready.
	*
	* @param config - Module URLs and task options for the worker.
	*/
	async init(config) {
		if (this.worker) return;
		if (!MediaPipeVisionWorkerClient.isSupported()) throw new Error("Web Workers are not available in this environment");
		const blob = new Blob([MEDIA_PIPE_VISION_WORKER_SOURCE], { type: "text/javascript" });
		this.workerUrl = URL.createObjectURL(blob);
		this.worker = new Worker(this.workerUrl);
		this.worker.onmessage = (event) => {
			const { id } = event.data;
			const pending = this.pendingRequests.get(id);
			if (!pending) return;
			this.pendingRequests.delete(id);
			if (event.data.ok) pending.resolve(event.data);
			else pending.reject(new Error(event.data.error || "worker error"));
		};
		this.worker.onerror = (event) => {
			console.error(`${this.label} worker errored:`, event.message);
		};
		await this.send({
			type: "init",
			config
		});
	}
	/**
	* Runs one detection pass.
	*
	* The snapshot is converted to an `ImageBitmap` so its pixel buffer can be
	* transferred rather than copied; `ImageData` is structured-clonable but
	* that means a full copy on every frame.
	*
	* @param imageData - Camera snapshot to run the task over.
	* @returns The raw task result, or null when the pass could not run.
	*/
	async detect(imageData) {
		if (!this.worker) return null;
		let bitmap;
		try {
			bitmap = await createImageBitmap(imageData);
		} catch (error) {
			console.error(`${this.label}: failed to create ImageBitmap:`, error);
			return null;
		}
		try {
			return (await this.send({
				type: "detect",
				imageBitmap: bitmap
			}, [bitmap])).result ?? null;
		} catch (error) {
			console.error(`${this.label}: worker detection failed:`, error);
			return null;
		}
	}
	/**
	* Terminates the worker and revokes its Blob URL. Safe to call repeatedly.
	*/
	dispose() {
		if (this.worker) {
			this.worker.terminate();
			this.worker = null;
		}
		if (this.workerUrl) {
			URL.revokeObjectURL(this.workerUrl);
			this.workerUrl = null;
		}
		for (const { reject } of this.pendingRequests.values()) reject(/* @__PURE__ */ new Error(`${this.label} disposed`));
		this.pendingRequests.clear();
	}
	/**
	* Promise-wraps one request/response round trip. The worker echoes the
	* request id back so overlapping calls stay correlated.
	*/
	send(payload, transfer = []) {
		const worker = this.worker;
		if (!worker) return Promise.reject(/* @__PURE__ */ new Error("worker not spawned"));
		const id = this.nextRequestId++;
		return new Promise((resolve, reject) => {
			this.pendingRequests.set(id, {
				resolve,
				reject
			});
			worker.postMessage({
				id,
				...payload
			}, transfer);
		});
	}
};
//#endregion
//#region src/world/humans/backends/MediaPipeHumanBackend.ts
let FilesetResolver$1;
let PoseLandmarker;
async function loadMediaPipeModule$1() {
	if (FilesetResolver$1 && PoseLandmarker) return;
	try {
		const mediapipeModule = await import("@mediapipe/tasks-vision");
		FilesetResolver$1 = mediapipeModule.FilesetResolver;
		PoseLandmarker = mediapipeModule.PoseLandmarker;
		console.log("'@mediapipe/tasks-vision' MediaPipe Pose Module loaded successfully.");
	} catch (error) {
		console.error("Failed to load MediaPipe Tasks Vision module:", error);
		throw error;
	}
}
/** Where the metric skeleton is placed when depth projection is off. */
const METRIC_SKELETON_DISTANCE_METRES = 2;
const cameraPosition = new THREE.Vector3();
const cameraRight = new THREE.Vector3();
const cameraUp = new THREE.Vector3();
const cameraForward = new THREE.Vector3();
/**
* Places a MediaPipe world landmark in front of the viewer, preserving the
* body's real proportions.
*
* World landmarks are metres from the centre of the hips, with x toward the
* person's right, y downward and z toward the camera. Screen landmarks cannot
* be used for this: they depend on camera intrinsics, and joints outside the
* frame are extrapolated, so a half-visible body produces legs that shoot off
* into the distance.
*
* x is deliberately not negated, which makes the skeleton behave like a mirror:
* raise your right hand and the skeleton's hand rises on the same side of the
* screen.
*
* @param metric - Metric landmark from MediaPipe, in metres.
* @param worldFromView - Camera pose.
* @param target - Vector to write the result into.
* @returns The world position for the landmark.
*/
function placeMetricLandmark(metric, worldFromView, target) {
	cameraPosition.setFromMatrixPosition(worldFromView);
	cameraRight.setFromMatrixColumn(worldFromView, 0).normalize();
	cameraUp.setFromMatrixColumn(worldFromView, 1).normalize();
	cameraForward.setFromMatrixColumn(worldFromView, 2).normalize().negate();
	return target.copy(cameraPosition).addScaledVector(cameraForward, METRIC_SKELETON_DISTANCE_METRES + (metric.z || 0)).addScaledVector(cameraRight, metric.x || 0).addScaledVector(cameraUp, -(metric.y || 0));
}
/**
* Convert a raw MediaPipe `PoseLandmarkerResult` into `DetectedBodyPose`
* objects with world-space joint positions.
*
* Extracted as a free function so unit tests can drive it directly without
* standing up the full backend lifecycle, and because this work has to stay on
* the render thread: it reads the live depth mesh and camera matrices.
*
* For each landmark a depth-mesh raycast (`transformRgbUvToWorld`) is tried
* first; when the ray misses, the point is back-projected through the camera
* frustum and placed ~1.5 m out, modulated by the landmark's relative z.
*
* Pass `useDepthProjection: false` when the detected person is not part of the
* depth scene, such as a webcam feed on the desktop simulator. Every ray would
* otherwise hit the surrounding geometry and stretch the skeleton across it.
*
* @param result - Raw result from the MediaPipe pose task.
* @param depthMeshSnapshot - Depth mesh to raycast against.
* @param cameraParametersSnapshot - Camera matrices for back-projection.
* @param options - Projection behaviour.
* @returns One `DetectedBodyPose` per person in the result.
*/
function processPoseLandmarkerResult(result, depthMeshSnapshot, cameraParametersSnapshot, { useDepthProjection = true } = {}) {
	const detectedPoses = [];
	for (let i = 0; i < result.landmarks.length; i++) {
		const mpLandmarks = result.landmarks[i];
		const mpWorldLandmarks = result.worldLandmarks?.[i] || [];
		const landmarks = [];
		let xmin = 1;
		let ymin = 1;
		let xmax = 0;
		let ymax = 0;
		for (let j = 0; j < mpLandmarks.length; j++) {
			const lm = mpLandmarks[j];
			const wLm = mpWorldLandmarks[j];
			xmin = Math.min(xmin, lm.x);
			ymin = Math.min(ymin, lm.y);
			xmax = Math.max(xmax, lm.x);
			ymax = Math.max(ymax, lm.y);
			const uv = new THREE.Vector2(lm.x, lm.y);
			const worldCoords = useDepthProjection ? transformRgbUvToWorld(uv, depthMeshSnapshot, cameraParametersSnapshot) : null;
			let wp;
			if (worldCoords) wp = worldCoords.worldPosition;
			else if (!useDepthProjection && wLm) wp = placeMetricLandmark(wLm, cameraParametersSnapshot.worldFromView, new THREE.Vector3());
			else {
				const origin = new THREE.Vector3().applyMatrix4(cameraParametersSnapshot.worldFromView);
				const direction = new THREE.Vector3(2 * lm.x - 1, 2 * (1 - lm.y) - 1, -1).applyMatrix4(cameraParametersSnapshot.worldFromClip).sub(origin).normalize();
				wp = origin.addScaledVector(direction, 1.5 + (lm.z || 0));
			}
			landmarks.push({
				x: lm.x,
				y: lm.y,
				z: wLm ? wLm.z : lm.z,
				visibility: lm.visibility,
				worldPosition: wp,
				metricPosition: wLm ? new THREE.Vector3(wLm.x, wLm.y, wLm.z) : void 0
			});
		}
		const boundingBox = new THREE.Box2(new THREE.Vector2(xmin, ymin), new THREE.Vector2(xmax, ymax));
		const bodyPose = new DetectedBodyPose(i, landmarks, boundingBox);
		detectedPoses.push(bodyPose);
	}
	return detectedPoses;
}
/**
* Human Pose detector backend implementation using MediaPipe's Pose Landmark
* Detector. Runs locally on the device.
*
* Inference is offloaded to a web worker by default so a detection pass does
* not stall the render loop. The worker has to use the CPU delegate, because
* MediaPipe's wasm pipeline only creates a GPU surface when it finds a real
* DOM canvas. Apps that would rather have GPU inference and can absorb the
* main-thread stall can set `useWorker: false`; that is also the automatic
* fallback when the environment has no `Worker` or the worker fails to start.
*/
var MediaPipeHumanBackend = class extends BaseHumanBackend {
	constructor(context) {
		super(context);
		this.client = null;
		this.poseLandmarker = null;
		this.initializationPromise = this.tryInitializePoseLandmarker();
	}
	async isAvailable() {
		try {
			await this.initializationPromise;
			return true;
		} catch (e) {
			console.error("MediaPipe Pose Landmarker is not available:", e);
			return false;
		}
	}
	async getSnapshot() {
		const imageData = await this.context.deviceCamera.getSnapshot({ outputFormat: "imageData" });
		if (!imageData) return null;
		return { imageData };
	}
	async detect(snapshot, depthMeshSnapshot, cameraParametersSnapshot) {
		await this.initializationPromise;
		const result = this.client ? await this.client.detect(snapshot.imageData) : this.detectOnMainThread(snapshot.imageData);
		if (!result || !result.landmarks || result.landmarks.length === 0) return [];
		return processPoseLandmarkerResult(result, depthMeshSnapshot, cameraParametersSnapshot, { useDepthProjection: this.context.options.humans.useDepthProjection !== false });
	}
	detectOnMainThread(imageData) {
		if (!this.poseLandmarker) return null;
		try {
			return this.poseLandmarker.detect(imageData);
		} catch (error) {
			console.error("MediaPipe Pose detection run failed:", error);
			return null;
		}
	}
	async tryInitializePoseLandmarker() {
		if (this.context.options.humans.backendConfig.mediapipe.useWorker && MediaPipeVisionWorkerClient.isSupported() && await this.tryInitializeWorker()) return;
		await this.initializeOnMainThread();
	}
	/**
	* @returns True when the worker is up and ready to serve detections.
	*/
	async tryInitializeWorker() {
		const humansOptions = this.context.options.humans.backendConfig.mediapipe;
		const client = new MediaPipeVisionWorkerClient("MediaPipeHumanBackend");
		try {
			await client.init({
				mediapipeModuleUrl: MEDIAPIPE_MODULE_URL,
				wasmFilesUrl: humansOptions.wasmFilesUrl,
				taskName: "PoseLandmarker",
				taskOptions: {
					baseOptions: {
						modelAssetPath: humansOptions.modelAssetPath,
						delegate: "CPU"
					},
					runningMode: "IMAGE",
					numPoses: humansOptions.numPoses,
					minPoseDetectionConfidence: humansOptions.minPoseDetectionConfidence,
					minPosePresenceConfidence: humansOptions.minPosePresenceConfidence,
					minTrackingConfidence: humansOptions.minTrackingConfidence
				}
			});
			this.client = client;
			return true;
		} catch (error) {
			console.warn("MediaPipe pose worker failed to start, falling back to main-thread inference:", error);
			client.dispose();
			return false;
		}
	}
	async initializeOnMainThread() {
		if (this.poseLandmarker) return;
		await loadMediaPipeModule$1();
		const humansOptions = this.context.options.humans.backendConfig.mediapipe;
		const vision = await FilesetResolver$1.forVisionTasks(humansOptions.wasmFilesUrl);
		this.poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
			baseOptions: {
				modelAssetPath: humansOptions.modelAssetPath,
				delegate: "GPU"
			},
			runningMode: "IMAGE",
			numPoses: humansOptions.numPoses,
			minPoseDetectionConfidence: humansOptions.minPoseDetectionConfidence,
			minPosePresenceConfidence: humansOptions.minPosePresenceConfidence,
			minTrackingConfidence: humansOptions.minTrackingConfidence
		});
	}
	dispose() {
		this.client?.dispose();
		this.client = null;
		this.poseLandmarker?.close();
		this.poseLandmarker = null;
	}
};
//#endregion
//#region src/world/humans/HumanRecognizer.ts
/**
* A detector script that orchestrates human body pose estimation.
* Manages the backend pose detector lifecycle (e.g., MediaPipe) and exposes the detected
* poses, including 3D joint landmarks, in the world coordinate space.
*/
var HumanRecognizer = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.detectorBackends = /* @__PURE__ */ new Map();
		this.activeClients = /* @__PURE__ */ new Set();
		this.currentDetectionPromise = null;
		this.lastContinuousDetectionStartedAtMs = -Infinity;
		this.disposed = false;
		this.poses = [];
	}
	static {
		this.dependencies = {
			options: WorldOptions,
			deviceCamera: XRDeviceCamera,
			depth: Depth,
			camera: THREE.Camera,
			rendererHolder: RendererHolder
		};
	}
	/**
	* Device camera profile used to place detected poses in world space.
	* Follows the device camera's `targetDevice` unless assigned here. Assign
	* `undefined` to follow it again; unknown profile keys throw.
	*/
	get targetDevice() {
		return this.targetDeviceOverride ?? this.deviceCamera?.targetDevice ?? resolveDeviceCameraTarget();
	}
	set targetDevice(targetDevice) {
		if (targetDevice !== void 0) assertDeviceCameraTarget(targetDevice);
		this.targetDeviceOverride = targetDevice;
	}
	init({ options, deviceCamera, depth, camera, rendererHolder }) {
		this.options = options;
		this.deviceCamera = deviceCamera;
		this.depth = depth;
		this.camera = camera;
		this.renderer = rendererHolder.renderer;
		this.disposed = false;
	}
	/**
	* Starts continuous pose detection for the given client.
	* If this is the first client, starts the background detection loop.
	* @param client - The client object requesting pose detection.
	*/
	start(client) {
		if (this.activeClients.has(client)) return;
		this.activeClients.add(client);
		if (this.activeClients.size === 1) this.runContinuousDetection();
	}
	/**
	* Stops continuous pose detection for the given client.
	* If this was the last client, stops the background detection loop.
	* @param client - The client object that no longer needs pose detection.
	*/
	stop(client) {
		this.activeClients.delete(client);
	}
	/**
	* Called per frame by the engine. If there are active clients,
	* ensures the continuous pose detection is running.
	*/
	update() {
		if (this.activeClients.size === 0 || this.currentDetectionPromise) return;
		const pollingIntervalMs = this.options.humans.pollingIntervalMs;
		if (pollingIntervalMs > 0 && performance.now() - this.lastContinuousDetectionStartedAtMs < pollingIntervalMs) return;
		this.runContinuousDetection();
	}
	runContinuousDetection() {
		if (this.currentDetectionPromise) return;
		this.lastContinuousDetectionStartedAtMs = performance.now();
		this.currentDetectionPromise = this.runDetectionInternal().then((results) => {
			if (!this.disposed) this.poses = results;
			return results;
		}).finally(() => {
			this.currentDetectionPromise = null;
		});
	}
	/**
	* Runs a pose detection or returns the ongoing detection promise.
	*
	* - If continuous detection is started (has active clients), returns the promise
	*   for the next detection result.
	* - If continuous detection is not started, performs a one-off detection and
	*   returns the result. If a one-off detection is already in progress, returns
	*   the promise for that ongoing detection.
	*
	* @returns A promise resolving to the next body pose detection result.
	*/
	runDetection() {
		if (this.currentDetectionPromise) return this.currentDetectionPromise;
		if (this.activeClients.size > 0) {
			this.runContinuousDetection();
			return this.currentDetectionPromise;
		}
		this.currentDetectionPromise = this.runDetectionInternal().finally(() => {
			this.currentDetectionPromise = null;
		});
		return this.currentDetectionPromise;
	}
	async runDetectionInternal() {
		this.clear();
		if (!this.depth || !this.depth.depthMesh) {
			console.warn("Cannot run Human Detection: Depth module / depthMesh is not enabled or initialized.");
			return [];
		}
		const cameraParametersSnapshot = getCameraParametersSnapshot(this.camera, this.renderer.xr.getCamera(), this.deviceCamera, this.targetDevice);
		if (!cameraParametersSnapshot) return [];
		const context = this.getBackendContext();
		const activeBackend = this.options.humans.backendConfig.activeBackend;
		const backendPromise = this.getOrCreateBackend(activeBackend, context);
		let backend;
		try {
			backend = await backendPromise;
		} catch (error) {
			console.warn(`Failed to load or initialize HumanRecognizer backend '${activeBackend}':`, error);
			return [];
		}
		if (this.disposed) return [];
		const depthMeshSnapshot = this.getDepthMeshSnapshot();
		try {
			const bodyPoses = await backend.run(depthMeshSnapshot, cameraParametersSnapshot);
			return this.disposed ? [] : bodyPoses;
		} finally {
			this.disposeDepthMeshSnapshot(depthMeshSnapshot);
		}
	}
	getBackendContext() {
		return {
			options: this.options,
			deviceCamera: this.deviceCamera
		};
	}
	getOrCreateBackend(activeBackend, context) {
		let backendPromise = this.detectorBackends.get(activeBackend);
		if (!backendPromise) {
			backendPromise = (async () => {
				switch (activeBackend) {
					case "mediapipe": return new MediaPipeHumanBackend(context);
					default: throw new Error(`HumanRecognizer backend '${activeBackend}' is not supported.`);
				}
			})();
			this.detectorBackends.set(activeBackend, backendPromise);
		}
		return backendPromise;
	}
	getDepthMeshSnapshot() {
		const depthMesh = this.depth.depthMesh;
		const clonedGeometry = (this.depth.options.depthMesh.updateFullResolutionGeometry ? depthMesh.geometry : depthMesh.downsampledGeometry || depthMesh.geometry).clone();
		clonedGeometry.computeBoundingSphere();
		clonedGeometry.computeBoundingBox();
		const depthMeshSnapshot = new THREE.Mesh(clonedGeometry, new THREE.MeshBasicMaterial());
		depthMesh.getWorldPosition(depthMeshSnapshot.position);
		depthMesh.getWorldQuaternion(depthMeshSnapshot.quaternion);
		depthMesh.getWorldScale(depthMeshSnapshot.scale);
		depthMeshSnapshot.updateMatrixWorld(true);
		return depthMeshSnapshot;
	}
	disposeDepthMeshSnapshot(depthMeshSnapshot) {
		depthMeshSnapshot.geometry.dispose();
		disposeMaterial(depthMeshSnapshot.material);
	}
	dispose() {
		this.disposed = true;
		this.activeClients.clear();
		this.clear();
		this.poses = [];
		for (const backendPromise of this.detectorBackends.values()) backendPromise.then((backend) => backend.dispose?.()).catch(() => {});
		this.detectorBackends.clear();
	}
};
//#endregion
//#region src/utils/BVHRaycast.ts
let acceleratedRaycast;
let computeBoundsTree;
let disposeBoundsTree;
let bvhImportStatus = 0;
let bvhImportError;
let bvhImportPromise = null;
let bvhProtoPatched = false;
function importBVH() {
	if (bvhImportPromise) return bvhImportPromise;
	bvhImportPromise = (async () => {
		try {
			const mod = await import("three-mesh-bvh");
			acceleratedRaycast = mod.acceleratedRaycast;
			computeBoundsTree = mod.computeBoundsTree;
			disposeBoundsTree = mod.disposeBoundsTree;
			bvhImportStatus = 1;
			return true;
		} catch (error) {
			if (error instanceof Error) bvhImportError = error;
			bvhImportStatus = 2;
			console.warn("[xrblocks] three-mesh-bvh not available; raycasts will use the stock three.js walker. Install three-mesh-bvh or add it to your importmap to enable BVH-accelerated raycasts.", error);
			return false;
		}
	})();
	return bvhImportPromise;
}
/**
* Whether the BVH module has been loaded AND the THREE prototypes have
* been patched. Sync check; returns false until `enableAcceleratedRaycast()`
* (or `applyBVH()`) has resolved at least once.
*/
function isBVHReady() {
	return bvhProtoPatched;
}
/**
* Dynamically import three-mesh-bvh and install the prototype patches
* that route `THREE.Mesh.raycast` through the accelerated path when
* the target mesh has a computed bounds tree. Adds
* `computeBoundsTree` / `disposeBoundsTree` helpers to
* `THREE.BufferGeometry`.
*
* Async because the BVH module is loaded on demand. Resolves to `true`
* if the module loaded and patches were applied, `false` if the module
* isn't available — in which case meshes continue to use the stock raycaster.
*
* Safe to call multiple times. The first call kicks off the import,
* subsequent calls share the same promise.
*/
async function enableAcceleratedRaycast() {
	if (!await importBVH() || bvhProtoPatched) return bvhProtoPatched;
	THREE.Mesh.prototype.raycast = acceleratedRaycast;
	THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
	THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
	bvhProtoPatched = true;
	return true;
}
/**
* Walk the given object3D (recursively) and build a bounds tree on
* every standard `THREE.Mesh` whose geometry doesn't already have one.
* Subsequent `raycaster.intersectObject(root, true)` calls then go
* through the BVH-accelerated path.
*
* Use on dense, static environmental meshes only (loaded immersive
* scenes, photogrammetry scans, baked levels). The tree has a one-time
* build + memory cost and assumes static vertices, so it's a net loss
* for low-poly / UI / dynamic meshes. Don't apply globally to
* `xb.core.scene`.
*
* Skips `THREE.SkinnedMesh`: skinned meshes deform vertices on the GPU
* each frame, so a bounds tree built on the bind-pose geometry is wrong
* the moment the mesh animates. Three's `SkinnedMesh.raycast()` also
* overrides the patched `Mesh.prototype.raycast` and does its own CPU
* skinning, so the BVH would never be consulted anyway.
*
* Skips `THREE.BatchedMesh`: three-mesh-bvh ships a dedicated
* `computeBatchedBoundsTree` / `disposeBatchedBoundsTree` pair that
* builds per-draw-range BVHs on `this.boundsTrees` (plural), and
* `acceleratedRaycast` has a separate `isBatchedMesh` branch that
* consults those. The standard `computeBoundsTree` would index the
* combined batched buffer and produce wrong hits. Conservative skip
* until the batched helpers are wired up.
*
* `THREE.InstancedMesh` is NOT skipped: its `.raycast()` calls a
* shared internal `Mesh` per instance, which does route through the
* patched `Mesh.prototype.raycast`, so a BVH on the shared geometry
* accelerates every per-instance test.
*
* Async because it awaits the dynamic import of three-mesh-bvh. If the
* module isn't available, this is a no-op. Idempotent across calls.
*/
async function applyBVH(root, { recursive = true } = {}) {
	if (!await enableAcceleratedRaycast()) return;
	const visit = (obj) => {
		if (obj instanceof THREE.Mesh && !(obj instanceof THREE.SkinnedMesh) && !(obj instanceof THREE.BatchedMesh) && obj.geometry) {
			const geom = obj.geometry;
			if (!geom.boundsTree && typeof geom.computeBoundsTree === "function") geom.computeBoundsTree();
		}
		if (recursive) for (const child of obj.children) visit(child);
	};
	visit(root);
}
/**
* Walk the given object3D (recursively) and dispose any bounds trees
* previously built by `applyBVH`. Sync; no-op if three-mesh-bvh
* wasn't loaded.
*/
function disposeBVH(root, { recursive = true } = {}) {
	if (!bvhProtoPatched) return;
	const visit = (obj) => {
		if (obj instanceof THREE.Mesh && obj.geometry) {
			const geom = obj.geometry;
			if (geom.boundsTree && typeof geom.disposeBoundsTree === "function") geom.disposeBoundsTree();
		}
		if (recursive) for (const child of obj.children) visit(child);
	};
	visit(root);
}
function _getBvhImportStatus() {
	return {
		status: bvhImportStatus,
		error: bvhImportError
	};
}
//#endregion
//#region src/world/faces/DetectedFace.ts
/**
* Common facial landmark anchor names. These map to specific indices
* in the 478-point MediaPipe FaceLandmarker mesh and are exposed for
* convenience so callers can read e.g. the nose tip without memorising
* the index 1.
*/
let FaceLandmarkName = /* @__PURE__ */ function(FaceLandmarkName) {
	FaceLandmarkName["NoseTip"] = "noseTip";
	FaceLandmarkName["Chin"] = "chin";
	FaceLandmarkName["LeftEyeOuterCorner"] = "leftEyeOuterCorner";
	FaceLandmarkName["LeftEyeInnerCorner"] = "leftEyeInnerCorner";
	FaceLandmarkName["RightEyeOuterCorner"] = "rightEyeOuterCorner";
	FaceLandmarkName["RightEyeInnerCorner"] = "rightEyeInnerCorner";
	FaceLandmarkName["LeftPupil"] = "leftPupil";
	FaceLandmarkName["RightPupil"] = "rightPupil";
	FaceLandmarkName["MouthLeftCorner"] = "mouthLeftCorner";
	FaceLandmarkName["MouthRightCorner"] = "mouthRightCorner";
	FaceLandmarkName["UpperLipCenter"] = "upperLipCenter";
	FaceLandmarkName["LowerLipCenter"] = "lowerLipCenter";
	FaceLandmarkName["ForeheadCenter"] = "foreheadCenter";
	return FaceLandmarkName;
}({});
/**
* Maps the named anchors above to FaceLandmarker mesh indices. Source:
* MediaPipe FaceLandmarker canonical face mesh topology, plus the iris
* sub-model (indices 468..477) for pupil centres.
*/
const LANDMARK_INDEX = {
	["noseTip"]: 1,
	["chin"]: 152,
	["leftEyeOuterCorner"]: 263,
	["leftEyeInnerCorner"]: 362,
	["rightEyeOuterCorner"]: 33,
	["rightEyeInnerCorner"]: 133,
	["leftPupil"]: 473,
	["rightPupil"]: 468,
	["mouthLeftCorner"]: 291,
	["mouthRightCorner"]: 61,
	["upperLipCenter"]: 13,
	["lowerLipCenter"]: 14,
	["foreheadCenter"]: 10
};
/**
* Represents a single human face detected in physical space.
* Inherits from `THREE.Object3D` to fit naturally into the Three.js
* scene graph, positioning itself at the estimated nose tip of the
* tracked face. When a facial transformation matrix is emitted by the
* backend it is decomposed onto `position`, `quaternion`, and `scale`
* so the Object3D directly represents the rigid head pose.
*/
var DetectedFace = class extends THREE.Object3D {
	/**
	* Creates an instance of DetectedFace.
	*
	* @param faceId - A unique tracking identifier for this face.
	* @param landmarks - The 478 raw + 3D-projected facial landmarks.
	* @param detection2DBoundingBox - The 2D bounding box of the face in
	*     normalized screen space.
	* @param blendshapes - Optional 52 ARKit-style blendshape weights.
	*     Empty when the backend was configured with
	*     `outputFaceBlendshapes: false`.
	* @param facialTransformationMatrix - Optional 4x4 rigid head pose
	*     matrix in world space. Null when the backend was configured
	*     with `outputFacialTransformationMatrixes: false`.
	*/
	constructor(faceId, landmarks, detection2DBoundingBox, blendshapes = [], facialTransformationMatrix = null) {
		super();
		this.faceId = faceId;
		this.landmarks = landmarks;
		this.detection2DBoundingBox = detection2DBoundingBox;
		this.blendshapes = blendshapes;
		this.facialTransformationMatrix = facialTransformationMatrix;
		const nose = this.getLandmarkPosition("noseTip");
		if (nose) this.position.copy(nose);
		if (this.facialTransformationMatrix) this.facialTransformationMatrix.decompose(this.position, this.quaternion, this.scale);
	}
	/**
	* Returns the 3D world-space position of a named facial landmark.
	*
	* @param name - The landmark name to look up.
	* @returns A clone of the landmark's world position, or `null` if the
	*     index is out of range or depth back-projection was unsuccessful.
	*/
	getLandmarkPosition(name) {
		const index = LANDMARK_INDEX[name];
		if (index === void 0) return null;
		const lm = this.landmarks[index];
		return lm && lm.worldPosition ? lm.worldPosition.clone() : null;
	}
	/**
	* Returns the score for a blendshape category, or `0` if the category
	* isn't present in the current detection.
	*
	* @param categoryName - The ARKit category name, e.g. `jawOpen`.
	*/
	getBlendshape(categoryName) {
		const bs = this.blendshapes.find((b) => b.categoryName === categoryName);
		return bs ? bs.score : 0;
	}
};
//#endregion
//#region src/world/faces/FaceDetectorBackend.ts
/**
* Abstract base class for all face landmark detection backends (e.g.
* MediaPipe).
*
* Implements a Template Method pattern via `run()`, which orchestrates
* the detection pipeline by checking availability, acquiring a camera
* snapshot, and calling the abstract `detect()` hook implemented by
* specific backends.
*/
var BaseFaceBackend = class {
	/**
	* Creates an instance of BaseFaceBackend.
	* @param context - The shared dependency and configuration context.
	*/
	constructor(context) {
		this.context = context;
	}
	/**
	* The orchestration pipeline (Template Method) for running face
	* detection. Checks backend availability and obtains a camera
	* snapshot before running the concrete detection model.
	*
	* @param depthMeshSnapshot - The current 3D depth mesh snapshot of
	*     the physical environment.
	* @param cameraParametersSnapshot - The current camera parameters
	*     and matrix transforms.
	* @returns A promise that resolves to an array of detected faces.
	*/
	async run(depthMeshSnapshot, cameraParametersSnapshot) {
		if (!await this.isAvailable()) return [];
		const snapshot = await this.getSnapshot();
		if (!snapshot) return [];
		return this.detect(snapshot, depthMeshSnapshot, cameraParametersSnapshot);
	}
	dispose() {}
};
//#endregion
//#region src/world/faces/backends/MediaPipeFaceBackend.ts
/**
* Convert a raw MediaPipe `FaceLandmarkerResult` into an array of
* `DetectedFace` objects with world-space positions, blendshape
* weights, and rigid head transforms.
*
* Extracted as a free function so unit tests can drive it directly
* without standing up the full backend lifecycle.
*
* For each landmark we try a depth-mesh raycast (`transformRgbUvToWorld`)
* first; when the ray misses the mesh we fall back to back-projecting
* through the camera frustum, placing the point ~0.5 m from the camera
* modulated by the landmark's relative z. The 0.5 m default is tuned
* for selfie / desktop sim use; passthrough Quest views typically hit
* the depth mesh path so the fallback rarely runs there.
*/
function processFaceLandmarkerResult(result, depthMeshSnapshot, cameraParametersSnapshot) {
	const detectedFaces = [];
	for (let i = 0; i < result.faceLandmarks.length; i++) {
		const mpLandmarks = result.faceLandmarks[i];
		const landmarks = [];
		let xmin = 1;
		let ymin = 1;
		let xmax = 0;
		let ymax = 0;
		for (let j = 0; j < mpLandmarks.length; j++) {
			const lm = mpLandmarks[j];
			xmin = Math.min(xmin, lm.x);
			ymin = Math.min(ymin, lm.y);
			xmax = Math.max(xmax, lm.x);
			ymax = Math.max(ymax, lm.y);
			const worldCoords = transformRgbUvToWorld(new THREE.Vector2(lm.x, lm.y), depthMeshSnapshot, cameraParametersSnapshot);
			let wp;
			if (worldCoords) wp = worldCoords.worldPosition;
			else {
				const origin = new THREE.Vector3().applyMatrix4(cameraParametersSnapshot.worldFromView);
				const direction = new THREE.Vector3(2 * lm.x - 1, 2 * (1 - lm.y) - 1, -1).applyMatrix4(cameraParametersSnapshot.worldFromClip).sub(origin).normalize();
				wp = origin.addScaledVector(direction, .5 + (lm.z || 0));
			}
			landmarks.push({
				x: lm.x,
				y: lm.y,
				z: lm.z,
				worldPosition: wp
			});
		}
		const boundingBox = new THREE.Box2(new THREE.Vector2(xmin, ymin), new THREE.Vector2(xmax, ymax));
		const blendshapes = [];
		const mpBlendshapes = result.faceBlendshapes?.[i];
		if (mpBlendshapes && mpBlendshapes.categories) for (const c of mpBlendshapes.categories) blendshapes.push({
			categoryName: c.categoryName,
			score: c.score
		});
		let facialTransform = null;
		const mpMatrix = result.facialTransformationMatrixes?.[i];
		if (mpMatrix && mpMatrix.data) facialTransform = new THREE.Matrix4().fromArray(mpMatrix.data);
		const face = new DetectedFace(i, landmarks, boundingBox, blendshapes, facialTransform);
		detectedFaces.push(face);
	}
	return detectedFaces;
}
/**
* Face Landmark detector backend implementation using MediaPipe's
* FaceLandmarker. Runs locally on the device, but offloads the
* inference to a Web Worker so heavy detection passes (~30 ms on a
* modern laptop, much more on mobile) don't stall the render loop.
*
* Pipeline per detect():
*   1. Main thread captures an `ImageData` snapshot from the device
*      camera (already async).
*   2. Convert to `ImageBitmap` once and transfer it (zero-copy) to
*      the worker.
*   3. Worker runs `landmarker.detect()` and posts back the structured-
*      clonable result.
*   4. Main thread runs `processFaceLandmarkerResult` (depth-mesh
*      raycasts + camera-frustum back-projection) which has to live on
*      the render thread because it touches the live depth mesh and
*      camera matrices.
*
* Emits 478 facial landmarks per face plus optional 52 ARKit-style
* blendshape weights and an optional rigid 4x4 facial transformation
* matrix.
*/
var MediaPipeFaceBackend = class extends BaseFaceBackend {
	constructor(context) {
		super(context);
		this.client = new MediaPipeVisionWorkerClient("MediaPipeFaceBackend");
		this.initializationPromise = this.tryInitializeFaceLandmarker();
	}
	async isAvailable() {
		try {
			await this.initializationPromise;
			return true;
		} catch (e) {
			console.error("MediaPipe Face Landmarker is not available:", e);
			return false;
		}
	}
	async getSnapshot() {
		const imageData = await this.context.deviceCamera.getSnapshot({ outputFormat: "imageData" });
		if (!imageData) return null;
		return { imageData };
	}
	async detect(snapshot, depthMeshSnapshot, cameraParametersSnapshot) {
		await this.initializationPromise;
		const workerResult = await this.client.detect(snapshot.imageData);
		if (!workerResult || !workerResult.faceLandmarks || workerResult.faceLandmarks.length === 0) return [];
		return processFaceLandmarkerResult(workerResult, depthMeshSnapshot, cameraParametersSnapshot);
	}
	/**
	* Tear down the worker. Safe to call multiple times.
	*/
	dispose() {
		this.client.dispose();
	}
	async tryInitializeFaceLandmarker() {
		const facesOptions = this.context.options.faces.backendConfig.mediapipe;
		await this.client.init({
			mediapipeModuleUrl: MEDIAPIPE_MODULE_URL,
			wasmFilesUrl: facesOptions.wasmFilesUrl,
			taskName: "FaceLandmarker",
			taskOptions: {
				baseOptions: {
					modelAssetPath: facesOptions.modelAssetPath,
					delegate: "CPU"
				},
				runningMode: "IMAGE",
				numFaces: facesOptions.numFaces,
				minFaceDetectionConfidence: facesOptions.minFaceDetectionConfidence,
				minFacePresenceConfidence: facesOptions.minFacePresenceConfidence,
				minTrackingConfidence: facesOptions.minTrackingConfidence,
				outputFaceBlendshapes: facesOptions.outputFaceBlendshapes,
				outputFacialTransformationMatrixes: facesOptions.outputFacialTransformationMatrixes
			}
		});
	}
};
//#endregion
//#region src/world/faces/FaceRecognizer.ts
/**
* A detector script that orchestrates face landmark estimation. Manages
* the backend face detector lifecycle (e.g. MediaPipe) and exposes the
* detected faces, including 3D landmark positions, blendshape weights,
* and rigid head transforms, in the world coordinate space.
*/
var FaceRecognizer = class extends Script {
	constructor(..._args) {
		super(..._args);
		this._detectorBackends = /* @__PURE__ */ new Map();
		this.activeClients = /* @__PURE__ */ new Set();
		this.currentDetectionPromise = null;
		this.lastContinuousDetectionStartedAtMs = -Infinity;
		this.disposed = false;
		this.detectedFaces = [];
		this.cachedDepthMeshSnapshot = null;
		this.cachedDepthMeshSource = null;
		this.cachedDepthMeshVersion = -1;
	}
	static {
		this.dependencies = {
			options: WorldOptions,
			deviceCamera: XRDeviceCamera,
			depth: Depth,
			camera: THREE.Camera,
			rendererHolder: RendererHolder
		};
	}
	/**
	* Device camera profile used to place detected faces in world space.
	* Follows the device camera's `targetDevice` unless assigned here. Assign
	* `undefined` to follow it again; unknown profile keys throw.
	*/
	get targetDevice() {
		return this.targetDeviceOverride ?? this.deviceCamera?.targetDevice ?? resolveDeviceCameraTarget();
	}
	set targetDevice(targetDevice) {
		if (targetDevice !== void 0) assertDeviceCameraTarget(targetDevice);
		this.targetDeviceOverride = targetDevice;
	}
	init({ options, deviceCamera, depth, camera, rendererHolder }) {
		this.options = options;
		this.deviceCamera = deviceCamera;
		this.depth = depth;
		this.camera = camera;
		this.renderer = rendererHolder.renderer;
		this.disposed = false;
		enableAcceleratedRaycast();
	}
	/**
	* Starts continuous face detection for the given client.
	* If this is the first client, starts the background detection loop.
	* @param client - The client object requesting face detection.
	*/
	start(client) {
		if (this.activeClients.has(client)) return;
		this.activeClients.add(client);
		if (this.activeClients.size === 1) this.runContinuousDetection();
	}
	/**
	* Stops continuous face detection for the given client.
	* If this was the last client, stops the background detection loop.
	* @param client - The client object that no longer needs face detection.
	*/
	stop(client) {
		this.activeClients.delete(client);
	}
	/**
	* Called per frame by the engine. If there are active clients,
	* ensures the continuous face detection is running.
	*/
	update() {
		if (this.activeClients.size === 0 || this.currentDetectionPromise) return;
		const pollingIntervalMs = this.options.faces.pollingIntervalMs;
		if (pollingIntervalMs > 0 && performance.now() - this.lastContinuousDetectionStartedAtMs < pollingIntervalMs) return;
		this.runContinuousDetection();
	}
	runContinuousDetection() {
		if (this.currentDetectionPromise) return;
		this.lastContinuousDetectionStartedAtMs = performance.now();
		this.currentDetectionPromise = this.runDetectionInternal().then((results) => {
			if (!this.disposed) this.detectedFaces = results;
			return results;
		}).finally(() => {
			this.currentDetectionPromise = null;
		});
	}
	/**
	* Runs face landmark detection or returns the ongoing detection promise.
	*
	* - If continuous detection is started (has active clients), returns the
	*   promise for the next detection result.
	* - If continuous detection is not started, performs a one-off detection and
	*   returns the result. If a one-off detection is already in progress, returns
	*   the promise for that ongoing detection.
	*/
	runDetection() {
		if (this.currentDetectionPromise) return this.currentDetectionPromise;
		if (this.activeClients.size > 0) {
			this.runContinuousDetection();
			return this.currentDetectionPromise;
		}
		this.currentDetectionPromise = this.runDetectionInternal().finally(() => {
			this.currentDetectionPromise = null;
		});
		return this.currentDetectionPromise;
	}
	async runDetectionInternal() {
		this.clear();
		if (!this.depth || !this.depth.depthMesh) {
			console.warn("Cannot run Face Detection: Depth module / depthMesh is not enabled or initialized.");
			return [];
		}
		const cameraParametersSnapshot = getCameraParametersSnapshot(this.camera, this.renderer.xr.getCamera(), this.deviceCamera, this.targetDevice);
		if (!cameraParametersSnapshot) return [];
		const context = this.getBackendContext();
		const activeBackend = this.options.faces.backendConfig.activeBackend;
		const backendPromise = this.getOrCreateBackend(activeBackend, context);
		let backend;
		try {
			backend = await backendPromise;
		} catch (error) {
			console.warn(`Failed to load or initialize FaceRecognizer backend '${activeBackend}':`, error);
			return [];
		}
		if (this.disposed) return [];
		const depthMeshSnapshot = this.getDepthMeshSnapshot();
		const faces = await backend.run(depthMeshSnapshot, cameraParametersSnapshot);
		return this.disposed ? [] : faces;
	}
	getBackendContext() {
		return {
			options: this.options,
			deviceCamera: this.deviceCamera
		};
	}
	getOrCreateBackend(activeBackend, context) {
		let backendPromise = this._detectorBackends.get(activeBackend);
		if (!backendPromise) {
			backendPromise = (async () => {
				switch (activeBackend) {
					case "mediapipe": return new MediaPipeFaceBackend(context);
					default: throw new Error(`FaceRecognizer backend '${activeBackend}' is not supported.`);
				}
			})();
			this._detectorBackends.set(activeBackend, backendPromise);
		}
		return backendPromise;
	}
	getDepthMeshSnapshot() {
		const depthMesh = this.depth.depthMesh;
		const geometry = this.depth.options.depthMesh.updateFullResolutionGeometry ? depthMesh.geometry : depthMesh.downsampledGeometry || depthMesh.geometry;
		const version = geometry.attributes.position.version;
		if (this.cachedDepthMeshSnapshot && this.cachedDepthMeshSource === geometry && this.cachedDepthMeshVersion === version) {
			depthMesh.getWorldPosition(this.cachedDepthMeshSnapshot.position);
			depthMesh.getWorldQuaternion(this.cachedDepthMeshSnapshot.quaternion);
			depthMesh.getWorldScale(this.cachedDepthMeshSnapshot.scale);
			this.cachedDepthMeshSnapshot.updateMatrixWorld(true);
			return this.cachedDepthMeshSnapshot;
		}
		if (this.cachedDepthMeshSnapshot) this.disposeCachedDepthMeshSnapshot();
		const clonedGeometry = geometry.clone();
		clonedGeometry.computeBoundingSphere();
		clonedGeometry.computeBoundingBox();
		if (isBVHReady()) clonedGeometry.computeBoundsTree();
		const depthMeshSnapshot = new THREE.Mesh(clonedGeometry, new THREE.MeshBasicMaterial());
		depthMesh.getWorldPosition(depthMeshSnapshot.position);
		depthMesh.getWorldQuaternion(depthMeshSnapshot.quaternion);
		depthMesh.getWorldScale(depthMeshSnapshot.scale);
		depthMeshSnapshot.updateMatrixWorld(true);
		this.cachedDepthMeshSnapshot = depthMeshSnapshot;
		this.cachedDepthMeshSource = geometry;
		this.cachedDepthMeshVersion = version;
		return depthMeshSnapshot;
	}
	disposeCachedDepthMeshSnapshot() {
		if (!this.cachedDepthMeshSnapshot) return;
		this.cachedDepthMeshSnapshot.geometry.disposeBoundsTree?.();
		this.cachedDepthMeshSnapshot.geometry.dispose();
		disposeMaterial(this.cachedDepthMeshSnapshot.material);
		this.cachedDepthMeshSnapshot = null;
		this.cachedDepthMeshSource = null;
		this.cachedDepthMeshVersion = -1;
	}
	dispose() {
		this.disposed = true;
		this.activeClients.clear();
		this.clear();
		this.detectedFaces = [];
		const pendingDetection = this.currentDetectionPromise;
		if (pendingDetection) pendingDetection.finally(() => {
			this.disposeCachedDepthMeshSnapshot();
		}).catch(() => {});
		else this.disposeCachedDepthMeshSnapshot();
		for (const backendPromise of this._detectorBackends.values()) backendPromise.then((backend) => backend.dispose?.()).catch(() => {});
		this._detectorBackends.clear();
	}
};
//#endregion
//#region src/world/segmentation/SegmenterBackend.ts
/**
* Abstract base for segmentation backends (e.g. MediaPipe).
*
* `run()` is a Template Method: it checks availability, grabs a camera frame,
* then defers to the concrete `segment()` hook. Unlike pose/object detection
* there is no depth or world-space step, the result is a 2D mask.
*/
var BaseSegmenterBackend = class {
	constructor(context) {
		this.context = context;
	}
	/**
	* Runs one segmentation pass. Returns `null` when the backend is not ready
	* or no camera frame is available.
	*/
	async run() {
		if (!await this.isAvailable()) return null;
		const snapshot = await this.getSnapshot();
		if (!snapshot) return null;
		return this.segment(snapshot);
	}
	dispose() {}
};
//#endregion
//#region src/world/segmentation/backends/MediaPipeSegmenterBackend.ts
let FilesetResolver;
let ImageSegmenter;
async function loadMediaPipeModule() {
	if (FilesetResolver && ImageSegmenter) return;
	try {
		const mediapipeModule = await import("@mediapipe/tasks-vision");
		FilesetResolver = mediapipeModule.FilesetResolver;
		ImageSegmenter = mediapipeModule.ImageSegmenter;
		console.log("'@mediapipe/tasks-vision' MediaPipe Segmenter Module loaded successfully.");
	} catch (error) {
		console.error("Failed to load MediaPipe Tasks Vision module:", error);
		throw error;
	}
}
/**
* Maps a MediaPipe category mask into a {@link SegmentationMask}. Copies the
* buffer out before `close()` frees the underlying memory. Exported for tests.
* @param mask - The MediaPipe category mask, or null/undefined if absent.
* @returns The segmentation mask, or `null` when no mask was provided.
*/
function categoryMaskToSegmentationMask(mask) {
	if (!mask) return null;
	const result = {
		data: new Uint8Array(mask.getAsUint8Array()),
		width: mask.width,
		height: mask.height
	};
	mask.close();
	return result;
}
/**
* Segmentation backend backed by MediaPipe's `ImageSegmenter`. Runs locally on
* the device using the configured selfie multiclass model.
*/
var MediaPipeSegmenterBackend = class extends BaseSegmenterBackend {
	constructor(context) {
		super(context);
		this.imageSegmenter = null;
		this.initializationPromise = this.tryInitializeSegmenter();
	}
	async tryInitializeSegmenter() {
		await loadMediaPipeModule();
		const mediapipe = this.context.options.segmentation.backendConfig.mediapipe;
		const vision = await FilesetResolver.forVisionTasks(mediapipe.wasmFilesUrl);
		this.imageSegmenter = await ImageSegmenter.createFromOptions(vision, {
			baseOptions: {
				modelAssetPath: mediapipe.modelAssetPath,
				delegate: "GPU"
			},
			runningMode: "IMAGE",
			outputCategoryMask: mediapipe.outputCategoryMask,
			outputConfidenceMasks: false
		});
	}
	async isAvailable() {
		try {
			await this.initializationPromise;
			return this.imageSegmenter !== null;
		} catch (e) {
			console.error("MediaPipe Image Segmenter is not available:", e);
			return false;
		}
	}
	async getSnapshot() {
		const imageData = await this.context.deviceCamera.getSnapshot({ outputFormat: "imageData" });
		if (!imageData) return null;
		return { imageData };
	}
	async segment(snapshot) {
		await this.initializationPromise;
		if (!this.imageSegmenter) return null;
		let out = null;
		this.imageSegmenter.segment(snapshot.imageData, (result) => {
			out = categoryMaskToSegmentationMask(result.categoryMask);
		});
		return out;
	}
	dispose() {
		this.imageSegmenter?.close();
		this.imageSegmenter = null;
	}
};
//#endregion
//#region src/world/segmentation/Segmenter.ts
/**
* A Script that runs semantic segmentation on the device camera feed and
* returns a per-pixel category mask ({@link SegmentationMask}).
*
* Mirrors `HumanRecognizer` / `ObjectDetector`, but without any depth or
* world-space step, segmentation is a pure 2D camera-to-mask operation, so it
* does not depend on the depth mesh or camera intrinsics.
*
* Multiple concurrent calls to {@link runSegmentation} within the same async
* cycle are coalesced: only one MediaPipe inference is dispatched per cycle
* and its result is shared with all callers. The latest completed mask is also
* available synchronously via {@link latestMask}.
*/
var Segmenter = class extends Script {
	constructor(..._args) {
		super(..._args);
		this._backends = /* @__PURE__ */ new Map();
		this._latestMask = null;
		this._inferenceInFlight = null;
		this._lastRunMs = Number.NEGATIVE_INFINITY;
		this._disposed = false;
	}
	static {
		this.dependencies = {
			options: WorldOptions,
			deviceCamera: XRDeviceCamera
		};
	}
	init({ options, deviceCamera }) {
		this.options = options;
		this.deviceCamera = deviceCamera;
		this._disposed = false;
	}
	/**
	* The latest cached segmentation mask from the most recently completed
	* inference pass. Returns `null` until the first inference finishes.
	*/
	get latestMask() {
		return this._latestMask;
	}
	/**
	* Continuous throttled loop driven by the engine frame tick.
	*
	* Called every frame by `ScriptsManager` (via `Core.update → scriptsManager.update`).
	* Kicks off a fresh inference pass at most once per
	* `options.segmentation.pollingIntervalMs` milliseconds. The in-flight guard
	* prevents stacking: if a previous inference is still running the tick is
	* silently skipped rather than launching a second one.
	*
	* After each completed inference {@link latestMask} is updated so all
	* consumers in the same frame read the same cached result without each
	* triggering their own MediaPipe run.
	*
	* @param time - Current timestamp in milliseconds, forwarded from the
	*   engine frame loop.
	*/
	update(time) {
		if (this._disposed) return;
		if (this._inferenceInFlight) return;
		if (time - this._lastRunMs < this.options.segmentation.pollingIntervalMs) return;
		this._lastRunMs = time;
		this.runSegmentation();
	}
	/**
	* Runs one segmentation pass over the current camera frame, or returns the
	* result of the in-flight pass when one is already running. Multiple callers
	* in the same async cycle share a single MediaPipe inference rather than
	* each triggering their own.
	*
	* Under normal usage consumers should poll {@link latestMask} (kept fresh
	* by the automatic loop) rather than calling this directly.
	*
	* @returns The mask, or `null` if the backend or camera frame is not ready.
	*/
	async runSegmentation() {
		if (this._disposed) return null;
		if (this._inferenceInFlight) return this._inferenceInFlight;
		this._inferenceInFlight = this._runInference().then((mask) => {
			if (!this._disposed) this._latestMask = mask;
			this._inferenceInFlight = null;
			return mask;
		});
		return this._inferenceInFlight;
	}
	async _runInference() {
		const activeBackend = this.options.segmentation.backendConfig.activeBackend;
		const backendPromise = this.getOrCreateBackend(activeBackend);
		let backend;
		try {
			backend = await backendPromise;
		} catch (error) {
			console.warn(`Failed to load or initialize Segmenter backend '${activeBackend}':`, error);
			return null;
		}
		return backend.run();
	}
	getBackendContext() {
		return {
			options: this.options,
			deviceCamera: this.deviceCamera
		};
	}
	getOrCreateBackend(activeBackend) {
		let backendPromise = this._backends.get(activeBackend);
		if (!backendPromise) {
			const context = this.getBackendContext();
			backendPromise = (async () => {
				switch (activeBackend) {
					case "mediapipe": return new MediaPipeSegmenterBackend(context);
					default: throw new Error(`Segmenter backend '${activeBackend}' is not supported.`);
				}
			})();
			this._backends.set(activeBackend, backendPromise);
		}
		return backendPromise;
	}
	dispose() {
		this._disposed = true;
		this._latestMask = null;
		this._inferenceInFlight = null;
		for (const backendPromise of this._backends.values()) backendPromise.then((backend) => backend.dispose?.()).catch(() => {});
		this._backends.clear();
	}
};
//#endregion
//#region src/world/World.ts
/**
* Manages all interactions with the real-world environment perceived by the XR
* device. This class abstracts the complexity of various perception APIs
* (Depth, Planes, Meshes, etc.) and provides a simple, event-driven interface
* for developers to use `this.world.planes` and `this.world.meshes`.
*/
var World = class extends Script {
	constructor(..._args) {
		super(..._args);
		this.editorIcon = "sensors";
		this.raycaster = new THREE.Raycaster();
		this.needsRoomCapture = false;
		this.initializedPromise = new Promise((resolve) => {
			this.resolveInitialized = resolve;
		});
	}
	static {
		this.dependencies = {
			options: WorldOptions,
			camera: THREE.Camera,
			waitFrame: WaitFrame,
			timer: THREE.Timer
		};
	}
	/**
	* Initializes the world-sensing modules based on the provided configuration.
	* This method is called automatically by the XRCore.
	*/
	async init({ options, camera, waitFrame, timer }) {
		this.options = options;
		this.camera = camera;
		this.waitFrame = waitFrame;
		this.timer = timer;
		if (!this.options || !this.options.enabled) {
			this.resolveInitialized();
			return;
		}
		this.needsRoomCapture = this.options.initiateRoomCapture;
		if (this.options.planes.enabled) {
			this.planes = new PlaneDetector();
			this.add(this.planes);
		}
		if (this.options.objects.enabled) {
			this.objects = new ObjectDetector();
			this.add(this.objects);
		}
		if (this.options.meshes.enabled) {
			this.meshes = new MeshDetector();
			this.add(this.meshes);
		}
		if (this.options.anchors.enabled) {
			this.anchors = new AnchorManager();
			this.add(this.anchors);
		}
		if (this.options.sounds.enabled) {
			this.sounds = new SoundDetector();
			this.add(this.sounds);
		}
		if (this.options.humans.enabled) {
			this.humans = new HumanRecognizer();
			this.add(this.humans);
		}
		if (this.options.faces.enabled) {
			this.faces = new FaceRecognizer();
			this.add(this.faces);
		}
		if (this.options.segmentation.enabled) {
			this.segmentation = new Segmenter();
			this.add(this.segmentation);
		}
		this.resolveInitialized();
	}
	/**
	* Unimplemented placeholder. Does not place or anchor the object.
	*
	* @throws Always throws an error because this method is not implemented.
	*/
	anchorObjectAtReticle(_object, _reticle) {
		throw new Error("Method not implemented");
	}
	/**
	* Updates all active world-sensing modules with the latest XRFrame data.
	* This method is called automatically by the XRCore on each frame.
	* @param _timestamp - The timestamp for the current frame.
	* @param frame - The current XRFrame, containing environmental
	* data.
	* @override
	*/
	update(_timestamp, frame) {
		if (!this.options?.enabled || !frame) return;
		if (this.needsRoomCapture && frame.session.initiateRoomCapture) {
			this.needsRoomCapture = false;
			frame.session.initiateRoomCapture();
		}
		this.meshes?.updateMeshes(_timestamp, frame);
	}
	/**
	* Performs a raycast from a controller against detected real-world surfaces
	* (currently planes) and places a 3D object at the intersection point,
	* oriented to face the user.
	*
	* See /templates/03_spatial_placement/ for a complete placement example.
	*
	* @param objectToPlace - The object to position in the
	* world.
	* @param controller - The controller to use for raycasting.
	* @returns True if the object was successfully placed, false
	* otherwise.
	*/
	placeOnSurface(objectToPlace, controller) {
		if (!this.planes) {
			console.warn("Cannot placeOnSurface: PlaneDetector is not enabled.");
			return false;
		}
		const allPlanes = this.planes.get();
		if (allPlanes.length === 0) return false;
		this.raycaster.setFromXRController(controller);
		const intersections = this.raycaster.intersectObjects(allPlanes);
		if (intersections.length > 0) {
			const intersection = intersections[0];
			placeObjectAtIntersectionFacingTarget(objectToPlace, intersection, this.camera);
			return true;
		}
		return false;
	}
	/**
	* Places an object onto a suitable horizontal plane in the environment.
	* It prioritizes planes in front of the user, prefers tables/elevated surfaces over floors,
	* and ensures the object does not intersect other existing objects or other planes in the scene.
	* If placement fails in the current frame, it continues retrying frame-by-frame until the timeout is reached.
	*
	* @param objectToPlace - The Three.js Object3D to place.
	* @param timeout - Optional timeout duration as a Temporal.Duration or Temporal.DurationLike object (defaults to 500ms).
	* @param gridSteps - Optional number of steps along each axis for grid sampling candidate positions (defaults to 5).
	* @returns A promise resolving to true if successfully placed, false otherwise.
	*/
	async placeOnHorizontalSurface(objectToPlace, timeout = { milliseconds: 500 }, gridSteps = 9) {
		await this.initializedPromise;
		let sceneObj = this.parent;
		while (sceneObj && !(sceneObj instanceof THREE.Scene)) sceneObj = sceneObj.parent;
		const rootScene = sceneObj || this;
		return placeOnHorizontalSurface(objectToPlace, this.camera, rootScene, this.planes, this.meshes, this.waitFrame, this.timer, timeout, gridSteps);
	}
	/**
	* Toggles the visibility of all debug visualizations for world features.
	* @param visible - Whether the visualizations should be visible.
	*/
	showDebugVisualizations(visible = true) {
		this.planes?.showDebugVisualizations(visible);
		this.objects?.showDebugVisualizations(visible);
	}
	dispose() {
		const detectors = [
			this.planes,
			this.objects,
			this.meshes,
			this.sounds,
			this.humans,
			this.faces,
			this.segmentation
		];
		for (const detector of detectors) {
			if (!detector) continue;
			detector.dispose();
			this.remove(detector);
		}
		this.planes = void 0;
		this.objects = void 0;
		this.meshes = void 0;
		this.sounds = void 0;
		this.humans = void 0;
		this.faces = void 0;
		this.segmentation = void 0;
	}
};
//#endregion
//#region src/core/components/AdditiveDisplaySimulation.ts
const NAME = "XR Blocks additive display simulation";
const RADIUS = 1;
const WIDTH_SEGMENTS = 8;
const HEIGHT_SEGMENTS = 4;
const RENDER_ORDER = Number.MAX_SAFE_INTEGER;
const MIN_DIMMING = 0;
const MAX_DIMMING = 1;
function isValidDimming(dimming) {
	return Number.isFinite(dimming) && dimming >= MIN_DIMMING && dimming <= MAX_DIMMING;
}
/** Simulates additive output while an alpha-blend XR session is presenting. */
var AdditiveDisplaySimulation = class extends THREE.Mesh {
	constructor(scene, camera, options) {
		const initialDimming = options.simulatedDimming;
		if (options.simulateAdditiveDisplay && !isValidDimming(initialDimming)) throw new RangeError(`Options.simulatedDimming must be between ${MIN_DIMMING} and ${MAX_DIMMING}.`);
		super(new THREE.SphereGeometry(RADIUS, WIDTH_SEGMENTS, HEIGHT_SEGMENTS), new THREE.MeshBasicMaterial({
			transparent: true,
			premultipliedAlpha: true,
			blending: THREE.CustomBlending,
			blendEquation: THREE.AddEquation,
			blendSrc: THREE.ZeroFactor,
			blendDst: THREE.OneFactor,
			blendEquationAlpha: THREE.AddEquation,
			blendSrcAlpha: THREE.OneFactor,
			blendDstAlpha: THREE.ZeroFactor,
			depthTest: false,
			depthWrite: false,
			side: THREE.BackSide,
			toneMapped: false
		}));
		this.scene = scene;
		this.camera = camera;
		this.options = options;
		this.lastValidDimming = MIN_DIMMING;
		this.warnedInvalidDimming = false;
		this.name = NAME;
		this.renderOrder = RENDER_ORDER;
		this.frustumCulled = false;
		this.userData.xrblocksPrivate = true;
		this.userData.xrblocksAdditiveDisplaySimulation = true;
		this.raycast = () => {};
		this.lastValidDimming = isValidDimming(initialDimming) ? initialDimming : MIN_DIMMING;
	}
	onXRSessionStarted(session) {
		this.onXRSessionEnded();
		if (!this.options.simulateAdditiveDisplay || session.environmentBlendMode !== "alpha-blend") return;
		this.material.opacity = this.readDimming();
		this.position.setFromMatrixPosition(this.camera.matrixWorld);
		this.scene.add(this);
	}
	onXRSessionEnded() {
		this.removeFromParent();
	}
	update() {
		if (!this.parent) return;
		this.material.opacity = this.readDimming();
		this.position.setFromMatrixPosition(this.camera.matrixWorld);
	}
	readDimming() {
		const dimming = this.options.simulatedDimming;
		if (!isValidDimming(dimming)) {
			if (!this.warnedInvalidDimming) {
				this.warnedInvalidDimming = true;
				console.warn(`Options.simulatedDimming must be between ${MIN_DIMMING} and ${MAX_DIMMING}; keeping the last valid value.`);
			}
			return this.lastValidDimming;
		}
		this.lastValidDimming = dimming;
		return dimming;
	}
	dispose() {
		this.onXRSessionEnded();
		this.geometry.dispose();
		this.material.dispose();
	}
};
//#endregion
//#region src/core/components/XRTransition.ts
/**
* Manages smooth transitions between AR (transparent) and VR (colored)
* backgrounds within an active XR session.
*/
var XRTransition = class extends MeshScript {
	static {
		this.dependencies = {
			rendererHolder: RendererHolder,
			camera: THREE.Camera,
			timer: THREE.Timer,
			scene: THREE.Scene,
			options: Options
		};
	}
	constructor() {
		const geometry = new THREE.SphereGeometry(1, 64, 32);
		const material = new THREE.MeshBasicMaterial({
			color: 16777215,
			transparent: true,
			opacity: 0,
			depthTest: false,
			depthWrite: false,
			side: THREE.BackSide
		});
		super(geometry, material);
		this.xb = { pointerEvents: "none" };
		this.currentMode = "AR";
		this.transitionTime = 1.5;
		this.targetAlpha = 0;
		this.defaultBackgroundColor = new THREE.Color(16777215);
		this.renderOrder = -Infinity;
	}
	init({ rendererHolder, camera, timer, scene, options }) {
		this.renderer = rendererHolder.renderer;
		this.sceneCamera = camera;
		this.timer = timer;
		this.scene = scene;
		this.transitionTime = options.transition.transitionTime;
		this.defaultBackgroundColor.set(options.transition.defaultBackgroundColor);
		this.material.color.copy(this.defaultBackgroundColor);
		this.scene.add(this);
	}
	/**
	* Starts the transition to a VR background.
	* @param options - Optional parameters.
	*/
	toVR({ targetAlpha = 1, color } = {}) {
		this.targetAlpha = THREE.MathUtils.clamp(targetAlpha, 0, 1);
		this.material.color.set(color ?? this.defaultBackgroundColor);
		this.currentMode = "VR";
	}
	/**
	* Starts the transition to a transparent AR background.
	*/
	toAR() {
		this.targetAlpha = 0;
		this.currentMode = "AR";
	}
	update() {
		if (this.renderer.xr.isPresenting) this.renderer.xr.getCamera().getWorldPosition(this.position);
		else this.sceneCamera.getWorldPosition(this.position);
		const currentOpacity = this.material.opacity;
		if (currentOpacity !== this.targetAlpha) {
			const lerpFactor = this.timer.getDelta() / this.transitionTime;
			this.material.opacity = THREE.MathUtils.lerp(currentOpacity, this.targetAlpha, lerpFactor);
			if (Math.abs(this.material.opacity - this.targetAlpha) < .01) this.material.opacity = this.targetAlpha;
		}
	}
	dispose() {
		if (this.parent) this.parent.remove(this);
		this.material.dispose();
		this.geometry.dispose();
	}
};
//#endregion
//#region src/core/components/PermissionsManager.ts
/**
* A utility class to manage and request browser permissions for
* Location, Camera, and Microphone.
*/
var PermissionsManager = class {
	/**
	* Requests permission to access the user's geolocation.
	* Note: This actually attempts to fetch the position to trigger the prompt.
	*/
	async requestLocationPermission() {
		if (!("geolocation" in navigator)) return {
			granted: false,
			status: "error",
			error: "Geolocation is not supported by this browser."
		};
		return new Promise((resolve) => {
			navigator.geolocation.getCurrentPosition(() => {
				resolve({
					granted: true,
					status: "granted"
				});
			}, (error) => {
				let errorMsg = "Unknown error";
				switch (error.code) {
					case error.PERMISSION_DENIED:
						errorMsg = "User denied the request.";
						break;
					case error.POSITION_UNAVAILABLE:
						errorMsg = "Location information is unavailable.";
						break;
					case error.TIMEOUT: errorMsg = "The request to get user location timed out.";
				}
				resolve({
					granted: false,
					status: "denied",
					error: errorMsg
				});
			}, { timeout: 1e4 });
		});
	}
	/**
	* Requests permission to access the microphone.
	* Opens a stream to trigger the prompt, then immediately closes it.
	*/
	async requestMicrophonePermission() {
		return this.requestMediaPermission({ audio: true });
	}
	/**
	* Requests permission to access the camera.
	* Opens a stream to trigger the prompt, then immediately closes it.
	*/
	async requestCameraPermission(options) {
		return this.requestMediaPermission({ video: true }, options);
	}
	/**
	* Requests permission for both camera and microphone simultaneously.
	*/
	async requestAVPermission() {
		return this.requestMediaPermission({
			video: true,
			audio: true
		});
	}
	/**
	* Internal helper to handle getUserMedia requests.
	* Crucially, this stops the tracks immediately after permission is granted
	* so the hardware doesn't remain active.
	*/
	async requestMediaPermission(constraints, options) {
		if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return {
			granted: false,
			status: "error",
			error: "Media Devices API is not supported by this browser."
		};
		try {
			(await navigator.mediaDevices.getUserMedia(constraints)).getTracks().forEach((track) => track.stop());
			return {
				granted: true,
				status: "granted"
			};
		} catch (err) {
			if (this.shouldAllowVideoFallback(err, constraints, options)) return {
				granted: true,
				status: "granted"
			};
			const status = "denied";
			let errorMessage = "Permission denied";
			if (err instanceof Error) {
				if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") return {
					granted: false,
					status: "error",
					error: "Hardware not found."
				};
				errorMessage = err.message || errorMessage;
			}
			return {
				granted: false,
				status,
				error: errorMessage
			};
		}
	}
	shouldAllowVideoFallback(err, constraints, options) {
		if (!options?.allowVideoFallback || !this.isVideoOnlyRequest(constraints)) return false;
		return err instanceof Error && (err.name === "NotFoundError" || err.name === "DevicesNotFoundError");
	}
	isVideoOnlyRequest(constraints) {
		const requestsVideo = constraints.video !== void 0 && constraints.video !== false;
		const requestsAudio = constraints.audio !== void 0 && constraints.audio !== false;
		return requestsVideo && !requestsAudio;
	}
	/**
	* Requests multiple permissions sequentially.
	* Returns a single result: granted is true only if ALL requested permissions are granted.
	*/
	async checkAndRequestPermissions({ geolocation = false, camera = false, microphone = false }, options) {
		const results = [];
		if (geolocation) {
			if (await this.checkPermissionStatus("geolocation") === "granted") results.push({
				granted: true,
				status: "granted"
			});
			else results.push(await this.requestLocationPermission());
		}
		if (camera && microphone) {
			const camStatus = await this.checkPermissionStatus("camera");
			const micStatus = await this.checkPermissionStatus("microphone");
			if (camStatus === "granted" && micStatus === "granted") results.push({
				granted: true,
				status: "granted"
			});
			else if (camStatus === "granted") results.push(await this.requestMicrophonePermission());
			else if (micStatus === "granted") results.push(await this.requestCameraPermission(options));
			else results.push(await this.requestAVPermission());
		} else if (camera) {
			if (await this.checkPermissionStatus("camera") === "granted") results.push({
				granted: true,
				status: "granted"
			});
			else results.push(await this.requestCameraPermission(options));
		} else if (microphone) {
			if (await this.checkPermissionStatus("microphone") === "granted") results.push({
				granted: true,
				status: "granted"
			});
			else results.push(await this.requestMicrophonePermission());
		}
		if (results.length === 0) return {
			granted: true,
			status: "granted"
		};
		const allGranted = results.every((r) => r.granted);
		const anyDenied = results.find((r) => r.status === "denied");
		const anyError = results.find((r) => r.status === "error");
		const errors = results.filter((r) => r.error).map((r) => r.error).join(" | ");
		let finalStatus = "granted";
		if (anyError) finalStatus = "error";
		else if (anyDenied) finalStatus = "denied";
		return {
			granted: allGranted,
			status: finalStatus,
			error: errors || void 0
		};
	}
	/**
	* Checks the current status of a permission without triggering a prompt.
	* Useful for UI state (e.g., disabling buttons if already denied).
	* * @param permissionName - 'geolocation', 'camera', or 'microphone'
	*/
	async checkPermissionStatus(permissionName) {
		if (!navigator.permissions || !navigator.permissions.query) return "unknown";
		try {
			let queryName;
			if (permissionName === "geolocation") queryName = "geolocation";
			else if (permissionName === "camera" || permissionName === "microphone") {
				const descriptor = { name: permissionName };
				return (await navigator.permissions.query(descriptor)).state;
			} else return "unknown";
			return (await navigator.permissions.query({ name: queryName })).state;
		} catch (error) {
			console.warn(`Error checking permission status for ${permissionName}`, error);
			return "unknown";
		}
	}
};
//#endregion
//#region src/core/components/WebGPUXRSupport.ts
/**
* Elevated WebGPU device limits requested by default (clamped to what the
* hardware adapter supports) so compute-heavy subsystems such as
* `@sparkjsdev/radix` 3DGS projection, compaction, and radix sorting are not
* artificially capped at the WebGPU specification minimums (e.g., 256 texture
* array layers, 128 MiB storage buffer binding, 16 KiB workgroup storage, and
* 8 storage buffers per shader stage).
*/
const WEBGPU_RADIX_BASELINE_LIMITS = {
	maxTextureDimension1D: 16384,
	maxTextureDimension2D: 16384,
	maxTextureArrayLayers: 2048,
	maxBufferSize: 1 << 30,
	maxStorageBufferBindingSize: 256 << 20,
	maxComputeWorkgroupStorageSize: 32768,
	maxColorAttachmentBytesPerSample: 64,
	maxStorageBuffersPerShaderStage: 10,
	maxStorageBuffersInVertexStage: 10,
	maxStorageBuffersInFragmentStage: 10
};
const WEBGPU_SPEC_DEFAULT_LIMITS = {
	maxTextureDimension1D: 8192,
	maxTextureDimension2D: 8192,
	maxTextureArrayLayers: 256,
	maxBufferSize: 256 << 20,
	maxStorageBufferBindingSize: 128 << 20,
	maxComputeWorkgroupStorageSize: 16384,
	maxColorAttachmentBytesPerSample: 32,
	maxStorageBuffersPerShaderStage: 8,
	maxStorageBuffersInVertexStage: 8,
	maxStorageBuffersInFragmentStage: 8
};
async function isImmersiveXRSupported() {
	if (typeof navigator === "undefined" || !navigator.xr) return false;
	for (const mode of ["immersive-ar", "immersive-vr"]) try {
		if (await navigator.xr.isSessionSupported(mode)) return true;
	} catch {}
	return false;
}
async function requestWebGPUAdapter(xrCompatible) {
	if (typeof navigator === "undefined") return "missing";
	const navWithGpu = navigator;
	if (typeof navWithGpu.gpu?.requestAdapter !== "function") return "missing";
	try {
		return await navWithGpu.gpu.requestAdapter({
			featureLevel: "compatibility",
			xrCompatible
		});
	} catch {
		return null;
	}
}
function clampLimitsToAdapter(adapterLimits, requested) {
	if (!adapterLimits || Object.keys(requested).length === 0) return void 0;
	const supported = adapterLimits;
	const limits = {};
	for (const [name, request] of Object.entries(requested)) {
		const available = supported[name];
		if (typeof available !== "number") continue;
		const lowerIsBetter = name.startsWith("min");
		const value = request === "adapter" ? available : lowerIsBetter ? Math.max(request, available) : Math.min(request, available);
		const specDefault = WEBGPU_SPEC_DEFAULT_LIMITS[name];
		if (specDefault === void 0 || (lowerIsBetter ? value < specDefault : value > specDefault)) limits[name] = value;
	}
	return Object.keys(limits).length > 0 ? limits : void 0;
}
/**
* Resolves `forceWebGL` and adapter-clamped `requiredLimits` for `Core.init()`
* in a single `navigator.gpu.requestAdapter()` round-trip, requesting an
* `xrCompatible` adapter only when immersive WebXR is supported on the device.
*/
async function resolveWebGPURendererSetup(options) {
	if (options?.forceWebGL === true) return { forceWebGL: true };
	const immersiveSupported = await isImmersiveXRSupported();
	if (options?.forceWebGL === void 0 && immersiveSupported && typeof globalThis.XRGPUBinding === "undefined") return { forceWebGL: true };
	const adapter = await requestWebGPUAdapter(immersiveSupported);
	if (options?.forceWebGL === void 0 && immersiveSupported && adapter === null) return { forceWebGL: true };
	return {
		forceWebGL: false,
		requiredLimits: adapter && adapter !== "missing" ? clampLimitsToAdapter(adapter.limits, {
			...WEBGPU_RADIX_BASELINE_LIMITS,
			...options?.requiredLimits
		}) : void 0
	};
}
/**
* Forwards `xrManager.getFramebufferScaleFactor()` and `xrManager.getFoveation()`
* into `XRGPUBinding.createProjectionLayer({ scaleFactor })` on a Three.js WebGPU
* `XRManager` instance without mutating `globalThis.XRGPUBinding.prototype`.
*
* Three.js `0.186.0` passes `scaleFactor: this._framebufferScaleFactor` and
* calls `this.setFoveation(this.getFoveation())` on its WebGL `XRProjectionLayer`
* path, but omits both inside `XRManager._initWebGPUSession()`. Forwarding them
* here ensures `options.setFramebufferScaleFactor(...)` and `foveationLevel`
* configure the WebGPU XR projection layer consistently.
*/
function forwardWebGPUXRFramebufferScaleFactor(xrManager) {
	const manager = xrManager;
	if (typeof manager.getWebGPUBinding !== "function") return;
	const originalGetWebGPUBinding = manager.getWebGPUBinding.bind(manager);
	const patchedBindings = /* @__PURE__ */ new WeakSet();
	manager.getWebGPUBinding = () => {
		const binding = originalGetWebGPUBinding();
		if (binding && typeof binding === "object" && typeof binding.createProjectionLayer === "function" && !patchedBindings.has(binding)) {
			patchedBindings.add(binding);
			const originalCreateProjectionLayer = binding.createProjectionLayer.bind(binding);
			binding.createProjectionLayer = (init) => {
				const scaleFactor = manager.getFramebufferScaleFactor?.();
				const resolvedInit = typeof scaleFactor === "number" && Number.isFinite(scaleFactor) && scaleFactor > 0 && scaleFactor !== 1 && init?.scaleFactor === void 0 ? {
					...init,
					scaleFactor
				} : init;
				const layer = originalCreateProjectionLayer(resolvedInit);
				const foveation = manager.getFoveation?.();
				if (layer && typeof layer === "object" && typeof foveation === "number" && Number.isFinite(foveation) && layer.fixedFoveation == null) try {
					layer.fixedFoveation = Math.min(1, Math.max(0, foveation));
				} catch {}
				return layer;
			};
		}
		return binding;
	};
}
//#endregion
//#region src/core/Core.ts
const EPSILON = 1e-9;
const MAX_SCRIPT_INIT_PASSES = 16;
function loadSimulatorModule() {
	return import("./Simulator.js");
}
/**
* Core is the central engine of the XR Blocks framework, acting as a
* singleton manager for all XR subsystems. Its primary goal is to abstract
* low-level WebXR and THREE.js details, providing a simplified and powerful API
* for developers and AI agents to build interactive XR applications.
*/
var Core = class Core {
	get currentFrame() {
		return this._renderer?.xr.getFrame?.();
	}
	/**
	* The WebGL, WebGPU, or Serializer renderer, created during {@link Core.init}.
	* Reading it before `init()` has run returns `undefined` and logs a one-time warning.
	*/
	get renderer() {
		if (!this._renderer) console.warn("xb.core.renderer is not available until xb.init() creates it. Access it in or after your Script's init() method.");
		return this._renderer;
	}
	set renderer(renderer) {
		this._renderer = renderer;
	}
	get isPaused() {
		return this._isPaused;
	}
	get elapsedTime() {
		return this.simulationTimer.getElapsedMs() / 1e3;
	}
	/** The active XR session's environment blend mode, or undefined outside XR. */
	get environmentBlendMode() {
		return this._environmentBlendMode;
	}
	/** Current state of this terminal Core lifetime. */
	get lifecycle() {
		return this.lifecycleState;
	}
	pause() {
		this._isPaused = true;
		this.simulationTimer.pause();
	}
	resume() {
		this._isPaused = false;
	}
	stepFrame(dtMs = 16.67) {
		if (this.isSteppingFrame) throw new Error("Core.stepFrame() cannot be called while already stepping.");
		this.isSteppingFrame = true;
		try {
			const scaledDtMs = dtMs * this.timer.getTimescale();
			this.simulationTimer.step(dtMs, this.timer.getTimescale());
			this.manualStepTime += dtMs;
			this.update(this.manualStepTime, void 0);
			if (this.physics) {
				this.manualPhysicsAccumulatorMs += scaledDtMs;
				const physicsStepMs = this.physics.timestep * 1e3;
				while (this.manualPhysicsAccumulatorMs >= physicsStepMs - EPSILON) {
					this.physicsStep();
					this.manualPhysicsAccumulatorMs = Math.max(0, this.manualPhysicsAccumulatorMs - physicsStepMs);
				}
			}
		} finally {
			this.isSteppingFrame = false;
		}
	}
	/**
	* Core is a singleton manager that manages all XR "blocks".
	* It initializes core components and abstractions like the scene, camera,
	* user, UI, AI, and input managers.
	*/
	constructor(simulatorLoader = loadSimulatorModule) {
		this.screenshotSynthesizer = new ScreenshotSynthesizer();
		this.waitFrame = new WaitFrame();
		this.xrReferenceSpaceCache = new XRReferenceSpaceCache();
		this.registry = new Registry();
		this.timer = new THREE.Timer();
		this.simulationTimer = new SimulationTimer();
		this.input = new Input();
		this.camera = new THREE.PerspectiveCamera();
		this.scene = new THREE.Scene();
		this.user = new User();
		this.sound = new CoreSound();
		this.xrSystemsGroup = new XRSystems();
		this.renderSceneCallback = (cameraOverride) => this.renderScene(cameraOverride);
		this.reticleOptions = new ReticleOptions();
		this.reticlePresenter = new ReticlePresenter(this.reticleOptions, this.camera);
		this.manualPhysicsAccumulatorMs = 0;
		this.lifecycleState = "new";
		this.world = new World();
		this.context = new Context();
		this.textureLoader = new THREE.TextureLoader();
		this.webXRSettings = {};
		this.shouldAutostartSimulator = false;
		this.hasWarnedAboutInvalidFoveationLevel = false;
		this.simulatorRunning = false;
		this.onBeforeWebXRSessionStart = (event) => {
			if (this.options?.framebufferScaleFactor === "native") {
				const gpuBindingCtor = globalThis.XRGPUBinding;
				if (isWebGPUBackendActive(this._renderer) && typeof gpuBindingCtor?.getNativeFramebufferScaleFactor === "function") this.renderer.xr.setFramebufferScaleFactor(gpuBindingCtor.getNativeFramebufferScaleFactor(event.session));
				else if (typeof XRWebGLLayer !== "undefined") {
					const maxScale = XRWebGLLayer.getNativeFramebufferScaleFactor(event.session);
					this.renderer.xr.setFramebufferScaleFactor(maxScale);
				}
			}
		};
		this.onWebXRSessionStarted = (event) => {
			this.onXRSessionStarted(event.session);
		};
		this.onWebXRUnsupported = () => {
			if (!this.options.enableSimulator) return;
			this.xrButton?.domElement.remove();
			this.shouldAutostartSimulator = true;
		};
		this._isPaused = false;
		this.isSteppingFrame = false;
		this.manualStepTime = 0;
		this.depth = new Depth();
		this.ai = new AI();
		this.scriptsManager = new ScriptsManager(async (script) => {
			await callInitWithDependencyInjection(script, this.registry, this);
			if (this.physics) await script.initPhysics(this.physics);
		});
		this.permissionsManager = new PermissionsManager();
		this.update = (time, frame) => {
			if (this._isPaused && !this.isSteppingFrame) return;
			this.manualStepTime = Math.max(this.manualStepTime, time);
			if (!this.isSteppingFrame) this.simulationTimer.update(time, this.timer.getTimescale());
			this.timer.update(time);
			const deltaSeconds = this.timer.getDelta();
			if (this.simulatorRunning) this.simulator?.simulatorUpdate();
			this.depth.update(frame);
			if (this.deviceCamera?.isUsingXRCameraAccess) this.deviceCamera.updateXRCamera(frame);
			if (this.lighting) this.lighting.update();
			if (this.renderer.xr.isPresenting) this.renderer.xr.updateCamera(this.camera);
			this.additiveDisplaySimulation?.update();
			this.input.sampleSources();
			this.scriptsManager.pruneDisconnectedScripts(this.scene);
			this.waitFrame.onFrame();
			this.scriptsManager.update(time, frame);
			for (const controller of this.input.controllers) if (controller.userData.squeezing) this.scriptsManager.callSqueezing(controller);
			this.scriptsManager.pruneDisconnectedScripts(this.scene);
			const frameCamera = this.getFrameCamera();
			this.uiRenderer.reconcile(deltaSeconds, frameCamera);
			this.interaction.syncTouchCandidates(this.scriptsManager.directTouchCandidates);
			this.scene.updateMatrixWorld();
			this.interaction.update(this.input.getFrame(), deltaSeconds);
			this.scriptsManager.syncScriptsWithScene(this.scene);
			this.uiRenderer.present();
			this.splats.sync();
			this.renderSimulatorAndScene();
			if (!isSerializerRenderer(this.renderer)) this.screenshotSynthesizer.onAfterRender(this.renderer, this.renderSceneCallback, this.deviceCamera);
		};
		this.physicsStep = () => {
			if (this._isPaused && !this.isSteppingFrame) return;
			this.physics.physicsStep();
			this.scriptsManager.physicsStep();
		};
		this.startSimulator = async () => {
			this.assertLifecycleActive("start the simulator");
			if (this.simulatorRunning && this.simulator) return this.simulator;
			if (this.startingSimulator) return this.startingSimulator;
			this.xrButton?.setSimulatorStarting(true);
			this.startingSimulator = (async () => {
				const { Simulator } = await this.simulatorLoader();
				this.assertLifecycleActive("load the simulator runtime");
				const simulator = new Simulator(this.renderSceneCallback, this.renderer);
				try {
					this.xrSystemsGroup.add(simulator);
					await this.scriptsManager.initScript(simulator);
					this.assertLifecycleActive("finish simulator startup");
					this.simulator = simulator;
					this.registry.register(simulator);
					this.onSimulatorStarted();
					this.xrButton?.dispose();
					this.xrButton = void 0;
					return simulator;
				} catch (error) {
					simulator.removeFromParent();
					try {
						simulator.dispose();
					} catch (cleanupError) {
						console.error("Simulator cleanup failed after startup failed.", cleanupError);
					}
					throw error;
				}
			})();
			try {
				return await this.startingSimulator;
			} finally {
				this.startingSimulator = void 0;
				this.xrButton?.setSimulatorStarting(false);
			}
		};
		this.onXRSessionEnded = () => {
			this.additiveDisplaySimulation?.onXRSessionEnded();
			this._environmentBlendMode = void 0;
			if (!this.isLifecycleActive()) return;
			this.deviceCamera?.onXRSessionEnded();
			this.scriptsManager.onXRSessionEnded();
		};
		this.onWindowResize = () => {
			this.camera.aspect = window.innerWidth / window.innerHeight;
			this.camera.updateProjectionMatrix();
			this.renderer.setSize(window.innerWidth, window.innerHeight);
		};
		if (Core.instance) return Core.instance;
		Core.instance = this;
		this.simulatorLoader = simulatorLoader;
		this.interaction = new Interaction({
			callbacks: this.scriptsManager,
			scene: this.scene,
			camera: this.camera,
			timer: this.timer,
			reticle: this.reticlePresenter,
			reticleOptions: this.reticleOptions
		});
		this.uiRenderer = new UIRenderer(this.interaction, void 0, (error, root) => this.scriptsManager.reportError(error, root, "UI renderer load"));
		this.splats = new RadixSplatManager(this.scene, () => this._renderer, () => this.options?.splats ?? new SplatsOptions());
		this.scriptsManager.beforeDispose = (script) => this.interaction.cancelObject(script, "removed");
		this.scriptsManager.afterDispose = (script) => {
			if (isUIElement(script)) this.uiRenderer.release(script);
		};
		this.scene.name = "XR Blocks Scene";
		this.scene.add(this.xrSystemsGroup);
		this.xrSystemsGroup.add(this.user, this.sound, this.world, this.context);
		this.registry.register(this.registry);
		this.registry.register(this);
		this.registry.register(this.waitFrame);
		this.registry.register(this.screenshotSynthesizer);
		this.registry.register(this.xrReferenceSpaceCache);
		this.registry.register(this.simulationTimer);
		this.registry.register(this.scene);
		this.registry.register(this.timer);
		this.registry.register(this.input);
		this.registry.register(this.user);
		this.registry.register(this.interaction);
		this.registry.register(this.sound);
		this.registry.register(this.splats);
		this.registry.register(this.scriptsManager);
		this.registry.register(this.depth);
		this.registry.register(this.world);
		this.registry.register(this.context);
		this.registry.register(this.xrSystemsGroup);
	}
	dispose() {
		if (this.disposalPromise) return this.disposalPromise;
		if (this.lifecycleState === "disposed") return Promise.resolve();
		this.lifecycleState = "disposing";
		this.disposalPromise = this.finishDisposal();
		return this.disposalPromise;
	}
	async finishDisposal() {
		let firstError;
		const cleanups = [
			() => {
				this._environmentBlendMode = void 0;
				this.additiveDisplaySimulation?.dispose();
				this.additiveDisplaySimulation = void 0;
			},
			() => {
				if (this.physicsInterval === void 0) return;
				clearInterval(this.physicsInterval);
				this.physicsInterval = void 0;
			},
			() => {
				if (typeof this._renderer?.setAnimationLoop === "function") this._renderer.setAnimationLoop(null);
			},
			() => {
				if (typeof window !== "undefined") window.removeEventListener("resize", this.onWindowResize);
			},
			() => {
				const button = this.xrButton;
				this.xrButton = void 0;
				button?.dispose();
			},
			() => this.disposeWebXRSessionManager(),
			async () => {
				try {
					await this.startingSimulator;
				} catch {}
			},
			() => this.scriptsManager.dispose(),
			() => {
				this.simulatorRunning = false;
			},
			() => this.interaction.clear(),
			() => this.uiRenderer.dispose(),
			() => this.splats.dispose(),
			() => this.input.dispose(),
			() => this.depth.dispose(),
			() => {
				const lighting = this.lighting;
				this.lighting = void 0;
				lighting?.dispose();
			},
			() => {
				const camera = this.deviceCamera;
				this.deviceCamera = void 0;
				camera?.dispose();
			},
			() => {
				const effects = this.effects;
				this.effects = void 0;
				effects?.dispose();
			},
			() => {
				const physics = this.physics;
				this.physics = void 0;
				physics?.dispose();
			},
			() => {
				const renderer = this._renderer;
				this._renderer = void 0;
				if (typeof renderer?.dispose === "function") renderer.dispose();
			},
			() => {
				this.rendererContainer?.remove();
				this.rendererContainer = void 0;
			}
		];
		for (const cleanup of cleanups) try {
			await cleanup();
		} catch (error) {
			firstError ??= error;
		}
		this.lifecycleState = "disposed";
		if (firstError !== void 0) throw firstError;
	}
	async disposeWebXRSessionManager() {
		const manager = this.webXRSessionManager;
		if (!manager) return;
		this.webXRSessionManager = void 0;
		this.registry.unregister(WebXRSessionManager);
		manager.removeEventListener("beforesessionstart", this.onBeforeWebXRSessionStart);
		manager.removeEventListener("sessionstart", this.onWebXRSessionStarted);
		manager.removeEventListener("sessionend", this.onXRSessionEnded);
		manager.removeEventListener("unsupported", this.onWebXRUnsupported);
		await manager.dispose();
	}
	/**
	* Initializes the Core system with a given set of options. This includes
	* setting up the renderer, enabling features like controllers, depth
	* sensing, and physics, and starting the render loop.
	* @param options - Configuration options for the
	* session.
	*/
	init(options = new Options()) {
		if (this.lifecycleState === "initializing" || this.lifecycleState === "running") return this.initializationPromise;
		if (this.lifecycleState === "disposing" || this.lifecycleState === "disposed") return Promise.reject(/* @__PURE__ */ new Error(`Core cannot initialize after disposal has ${this.lifecycleState === "disposing" ? "started" : "completed"}.`));
		this.lifecycleState = "initializing";
		this.initializationPromise = Promise.resolve().then(() => this.runInitialization(options));
		return this.initializationPromise;
	}
	async runInitialization(options) {
		try {
			await this.initialize(options);
		} catch (error) {
			markDebugFailed(this, error);
			if (this.lifecycleState === "initializing") try {
				await this.dispose();
			} catch (cleanupError) {
				console.error("Core cleanup failed after initialization failed.", cleanupError);
			}
			throw error;
		}
		this.assertInitializing();
		this.lifecycleState = "running";
		markDebugReady(this);
	}
	async initialize(options) {
		loadingSpinnerManager.showSpinner();
		this.registry.register(options, Options);
		this.registry.register(options.depth, DepthOptions);
		this.registry.register(options.simulator, SimulatorOptions);
		this.registry.register(options.world, WorldOptions);
		this.registry.register(options.context, ContextOptions);
		this.registry.register(options.context.scene, SceneOptions);
		this.registry.register(options.world.meshes, MeshDetectionOptions);
		this.registry.register(options.ai, AIOptions);
		this.registry.register(options.sound, SoundOptions);
		this.registry.register(options.splats, SplatsOptions);
		this.registry.register(options.gestures, GestureRecognitionOptions);
		this.registry.register(options.headGestures, HeadGestureRecognitionOptions);
		this.registry.register(options.strokes, StrokeRecognitionOptions);
		if (options.transition.enabled) {
			this.transition = new XRTransition();
			this.xrSystemsGroup.add(this.transition);
			this.registry.register(this.transition);
		}
		const aspect = typeof window !== "undefined" && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 1;
		this.camera.copy(new THREE.PerspectiveCamera(options.camera.fov, aspect, options.camera.near, options.camera.far));
		this.registry.register(this.camera, THREE.Camera);
		this.registry.register(this.camera, THREE.PerspectiveCamera);
		if (options.rendererBackend === "serializer" || isSplitEngineEnvironment()) {
			this.renderer = await resolveSerializerRenderer(options.serializer);
			this.assertInitializing();
			this.renderer.xr.enabled = true;
		} else if (options.rendererBackend === "webgpu") {
			const { WebGPURenderer } = await import("three/webgpu");
			this.assertInitializing();
			const { forceWebGL, requiredLimits } = await resolveWebGPURendererSetup(options.webgpuOptions);
			this.assertInitializing();
			if (forceWebGL && options.webgpuOptions?.forceWebGL === void 0) console.info("WebXR with WebGPU is unavailable; WebGPURenderer will use its WebGL backend.");
			this.renderer = new WebGPURenderer({
				canvas: options.canvas,
				antialias: options.antialias,
				stencil: options.stencil,
				alpha: true,
				logarithmicDepthBuffer: options.logarithmicDepthBuffer,
				forceWebGL,
				...requiredLimits ? { requiredLimits } : {}
			});
			this.renderer.xr.enabled = true;
			forwardWebGPUXRFramebufferScaleFactor(this.renderer.xr);
			await this.renderer.init();
			this.assertInitializing();
		} else {
			this.renderer = new THREE.WebGLRenderer({
				canvas: options.canvas,
				antialias: options.antialias,
				stencil: options.stencil,
				alpha: true,
				logarithmicDepthBuffer: options.logarithmicDepthBuffer
			});
			this.renderer.xr.enabled = true;
		}
		if (isWebGPURenderer(this.renderer) || isSerializerRenderer(this.renderer)) {
			const { applyWebGPUReticleMaterial } = await import("./ReticleWebGPUMaterial.js");
			this.assertInitializing();
			this.input.setReticleConfigurer(applyWebGPUReticleMaterial);
			const { setWebGPUUIMaterialLoader } = await import("./PanelMaterialFactory2.js");
			this.assertInitializing();
			setWebGPUUIMaterialLoader(() => import("./WebGPUUIMaterials.js"));
			if (options.hands.enabled && options.hands.visualization && options.hands.visualizeMeshes && options.hands.mesh.style === "outline") {
				const { createWebGPUHandMeshMaterials } = await import("./HandMeshWebGPUMaterials.js");
				this.assertInitializing();
				this.input.setHandMaterialFactory(createWebGPUHandMeshMaterials);
			}
		}
		if (typeof window !== "undefined") {
			this.renderer.setPixelRatio(window.devicePixelRatio);
			this.renderer.setSize(window.innerWidth, window.innerHeight);
		}
		if ("getDepthSensingMesh" in this.renderer.xr) this.renderer.xr.getDepthSensingMesh = function() {
			return null;
		};
		this.registry.register(this.renderer);
		this.registry.register(new RendererHolder(this.renderer));
		this.renderer.xr.setReferenceSpaceType(options.referenceSpaceType);
		if (typeof options.framebufferScaleFactor === "number") this.renderer.xr.setFramebufferScaleFactor?.(options.framebufferScaleFactor);
		if (typeof window !== "undefined") window.addEventListener("resize", this.onWindowResize);
		if (!options.canvas && this.renderer.domElement && typeof document !== "undefined") {
			this.rendererContainer = document.createElement("div");
			document.body.appendChild(this.rendererContainer);
			this.rendererContainer.appendChild(this.renderer.domElement);
		}
		this.options = options;
		this.additiveDisplaySimulation = new AdditiveDisplaySimulation(this.scene, this.camera, options);
		this.applyReticleOptions(options);
		this.scriptsManager.catchExceptions = options.catchScriptExceptions;
		this.interaction.setLongSelectDuration(options.interaction.longSelectDuration);
		this.interaction.setRaycastMode(options.interaction.raycastMode);
		this.input.init({
			systemsGroup: this.xrSystemsGroup,
			options,
			renderer: this.renderer
		});
		if (options.controllers.enabled) {
			this.input.bindSqueezeStart(this.scriptsManager.callSqueezeStart);
			this.input.bindSqueezeEnd(this.scriptsManager.callSqueezeEnd);
			this.input.bindSqueeze(this.scriptsManager.callSqueeze);
			this.input.bindKeyDown(this.scriptsManager.callKeyDown);
			this.input.bindKeyUp(this.scriptsManager.callKeyUp);
		}
		if (options.deviceCamera?.enabled) {
			this.deviceCamera = new XRDeviceCamera(options.deviceCamera);
			if (!isSerializerRenderer(this.renderer)) this.deviceCamera.setRenderer(this.renderer);
			this.registry.register(this.deviceCamera);
			this.context.setDeviceCamera(this.deviceCamera);
		}
		const webXRRequiredFeatures = options.webxrRequiredFeatures;
		const webXROptionalFeatures = options.webxrOptionalFeatures;
		if (!webXROptionalFeatures.includes(options.referenceSpaceType)) webXROptionalFeatures.push(options.referenceSpaceType);
		if (isWebGPUBackendActive(this.renderer) && !webXROptionalFeatures.includes("webgpu")) webXROptionalFeatures.push("webgpu");
		if (options.deviceCamera?.enabled) webXROptionalFeatures.push("camera-access");
		this.webXRSettings.requiredFeatures = webXRRequiredFeatures;
		this.webXRSettings.optionalFeatures = webXROptionalFeatures;
		if (options.depth.enabled) {
			webXRRequiredFeatures.push("depth-sensing");
			webXRRequiredFeatures.push("local-floor");
			this.webXRSettings.depthSensing = {
				usagePreference: options.depth.usagePreference,
				dataFormatPreference: options.depth.dataFormatPreference,
				depthTypeRequest: options.depth.depthTypeRequest,
				matchDepthView: options.depth.matchDepthView
			};
			await this.depth.init(this.camera, options.depth, this.renderer, this.registry, this.scene);
			this.assertInitializing();
			if (this.depth.depthMesh) this.depth.depthMesh.xb = {
				...this.depth.depthMesh.xb,
				pointerEvents: options.reticles.projectOnDepthMesh ? "auto" : "none",
				reticleMode: "surface"
			};
		}
		if (options.hands.enabled) {
			webXROptionalFeatures.push("hand-tracking");
			this.user.hands = new Hands(this.input.hands);
			if (options.gestures.enabled) {
				this.poseEstimation = options.gestures.poseEstimator;
				this.gestureRecognition = new GestureRecognition();
				this.xrSystemsGroup.add(this.gestureRecognition);
				this.registry.register(this.poseEstimation);
				this.registry.register(this.gestureRecognition);
			}
		}
		if (options.world.planes.enabled) webXROptionalFeatures.push("plane-detection");
		if (options.world.meshes.enabled) webXROptionalFeatures.push("mesh-detection");
		if (options.layers.enabled) webXROptionalFeatures.push("layers");
		if (options.world.anchors.enabled) webXROptionalFeatures.push("anchors");
		if (options.lighting.enabled) {
			webXROptionalFeatures.push("light-estimation");
			this.lighting = new Lighting();
			this.lighting.init(options.lighting, this.renderer, this.scene, this.depth);
		}
		if (options.physics && options.physics.RAPIER) {
			this.physics = new Physics();
			this.registry.register(this.physics);
			await this.physics.init({ physicsOptions: options.physics });
			this.assertInitializing();
			if (options.depth.enabled) this.depth.depthMesh?.initRapierPhysics(this.physics.RAPIER, this.physics.blendedWorld);
		}
		this.shouldAutostartSimulator = this.options.xrButton.alwaysAutostartSimulator;
		if (!isSerializerRenderer(this.renderer)) {
			this.webXRSessionManager = new WebXRSessionManager(this.renderer, this.webXRSettings, options.xrSessionMode, options.fallbackToVR);
			this.registry.register(this.webXRSessionManager, WebXRSessionManager);
			this.webXRSessionManager.addEventListener("beforesessionstart", this.onBeforeWebXRSessionStart);
			this.webXRSessionManager.addEventListener("sessionstart", this.onWebXRSessionStarted);
			this.webXRSessionManager.addEventListener("sessionend", this.onXRSessionEnded);
			if (!this.shouldAutostartSimulator && options.xrButton.enabled) {
				this.xrButton = new XRButton(this.webXRSessionManager, this.permissionsManager, options.xrButton?.appTitle, options.xrButton?.appDescription, options.xrButton?.startText, options.xrButton?.endText, options.xrButton?.invalidText, options.xrButton?.startSimulatorText, options.xrButton?.showEnterSimulatorButton, this.startSimulator, options.permissions);
				document.body.appendChild(this.xrButton.domElement);
			}
			this.webXRSessionManager.addEventListener("unsupported", this.onWebXRUnsupported);
			await this.webXRSessionManager.initialize();
			this.assertInitializing();
		}
		if (options.usePostprocessing && !isSerializerRenderer(this.renderer)) this.effects = new XREffects(this.renderer, this.scene, this.timer);
		if (options.ai.enabled) {
			this.registry.register(this.ai);
			this.xrSystemsGroup.add(this.ai);
			await this.scriptsManager.initScript(this.ai, { includeDescendants: false });
			this.assertInitializing();
		}
		await Promise.all([this.uiRenderer.initialize(this.scene, this.renderer), this.initializeInitialScripts()]);
		this.assertInitializing();
		if (isSerializerRenderer(this.renderer) && this.renderer.xr.isPresenting) await this.onXRSessionStarted(this.renderer.xr.getSession?.() ?? void 0);
		this.uiRenderer.reconcile(0, this.camera);
		this.uiRenderer.present();
		this.renderer.setAnimationLoop(this.update);
		if (this.physics) this.physicsInterval = setInterval(this.physicsStep, 1e3 * this.physics.timestep);
		if (this.options.reticles.enabled) this.input.addReticles();
		if (this.shouldAutostartSimulator) {
			await this.startSimulator();
			this.assertInitializing();
		}
		if (!loadingSpinnerManager.isLoading) loadingSpinnerManager.hideSpinner();
	}
	/**
	* Initializes core engine system scripts before application scripts, then
	* synchronizes the scene until scripts added during `init()` also settle
	* before the first update frame runs.
	*/
	async initializeInitialScripts() {
		await this.initializeCoreScripts();
		await this.syncInitialScripts();
	}
	async initializeCoreScripts() {
		const coreScripts = [
			this.user,
			this.sound,
			this.world,
			this.context
		];
		if (this.transition) coreScripts.push(this.transition);
		if (this.input.headGestures) coreScripts.push(this.input.headGestures);
		await Promise.allSettled(coreScripts.map((script) => this.scriptsManager.initScript(script, { includeDescendants: false })));
		this.assertInitializing();
		if (this.gestureRecognition) {
			await Promise.allSettled([this.scriptsManager.initScript(this.gestureRecognition, { includeDescendants: false })]);
			this.assertInitializing();
		}
	}
	/**
	* Synchronizes and initializes scripts until no additional scripts are
	* discovered, so children added during a parent's `init()` are ready before
	* the first update frame runs.
	*/
	async syncInitialScripts() {
		for (let pass = 0; pass < MAX_SCRIPT_INIT_PASSES; pass++) {
			const settled = await this.scriptsManager.syncScriptsWithScene(this.scene);
			this.assertInitializing();
			if (settled.length === 0) return;
		}
		console.warn(`Script initialization did not settle after ${MAX_SCRIPT_INIT_PASSES} passes; continuing startup.`);
	}
	/**
	* Shares one reticle options object between the app and the reticle
	* presenter, so options set before init and changed later both apply.
	*/
	applyReticleOptions(options) {
		Object.assign(this.reticleOptions, options.reticles);
		options.reticles = this.reticleOptions;
	}
	/**
	* Lifecycle callback executed when an XR session starts. Notifies all active
	* scripts.
	* @param session - The newly started WebXR session.
	*/
	async onXRSessionStarted(session) {
		if (!this.isLifecycleActive()) return;
		this._environmentBlendMode = session?.environmentBlendMode;
		if (session) this.applyXRSessionRenderingOptions(session);
		if (session?.enabledFeatures?.includes("webgpu")) console.debug("WebXR session is using WebGPU");
		if (session) this.xrReferenceSpaceCache.onXRSessionStart(session);
		if (this.options.deviceCamera?.enabled) {
			await this.deviceCamera.init();
			if (!this.isLifecycleActive()) return;
		}
		this.scriptsManager.onXRSessionStarted(session);
		if (session) this.additiveDisplaySimulation?.onXRSessionStarted(session);
	}
	applyXRSessionRenderingOptions(session) {
		const { foveationLevel, targetFrameRate } = this.options;
		if (foveationLevel !== void 0 && Number.isFinite(foveationLevel)) {
			if ("setFoveation" in this.renderer.xr) this.renderer.xr.setFoveation(Math.max(0, Math.min(1, foveationLevel)));
		} else if (foveationLevel !== void 0 && !this.hasWarnedAboutInvalidFoveationLevel) {
			this.hasWarnedAboutInvalidFoveationLevel = true;
			console.warn("Ignoring non-finite WebXR foveation level.");
		}
		if (targetFrameRate === void 0) return;
		const { supportedFrameRates } = session;
		if (!supportedFrameRates) return;
		const normalizedFrameRate = Math.fround(targetFrameRate);
		if (!supportedFrameRates.includes(normalizedFrameRate)) {
			console.warn(`Requested WebXR target frame rate ${targetFrameRate} is not supported. Supported frame rates: ${supportedFrameRates.join(", ")}.`);
			return;
		}
		if (typeof session.updateTargetFrameRate !== "function") return;
		const warnOnFrameRateError = (error) => {
			console.warn("Unable to set the WebXR session target frame rate.", error);
		};
		try {
			session.updateTargetFrameRate(normalizedFrameRate).catch(warnOnFrameRateError);
		} catch (error) {
			warnOnFrameRateError(error);
		}
	}
	isLifecycleActive() {
		return this.lifecycleState === "initializing" || this.lifecycleState === "running";
	}
	assertInitializing() {
		if (this.lifecycleState === "initializing") return;
		throw new Error(`Core initialization stopped because Core is ${this.lifecycleState}.`);
	}
	assertLifecycleActive(operation) {
		if (this.isLifecycleActive()) return;
		throw new Error(`Core cannot ${operation} while it is ${this.lifecycleState}.`);
	}
	/**
	* Lifecycle callback executed when the desktop simulator starts. Notifies
	* all active scripts.
	*/
	onSimulatorStarted() {
		this.simulatorRunning = true;
		this.scriptsManager.onSimulatorStarted();
		if (this.lighting) this.lighting.simulatorRunning = true;
	}
	renderSimulatorAndScene() {
		if (this.simulatorRunning && this.simulator) this.simulator.renderFrame();
		else this.renderScene();
	}
	getFrameCamera() {
		if (!this.simulatorRunning || !this.simulator) return this.camera;
		return this.simulator.getRenderCamera() ?? this.camera;
	}
	renderScene(cameraOverride) {
		const camera = cameraOverride ?? this.camera;
		if (this.renderSceneOverride) this.renderSceneOverride(this.renderer, this.scene, camera);
		else if (this.effects) this.effects.render(camera);
		else this.renderer.render(this.scene, camera);
	}
};
//#endregion
//#region src/simulator/handPoses/HandPoseJoints.ts
const SIMULATOR_HAND_COMMON_BIOMECHANICAL_CONSTRAINTS_DEGREES = {
	"thumb-metacarpal": [
		[-10, 55],
		[-15, 45],
		[-20, 45]
	],
	"thumb-phalanx-proximal": [
		[-10, 70],
		[-15, 15],
		[0, 0]
	],
	"thumb-phalanx-distal": [
		[-15, 80],
		[0, 0],
		[0, 0]
	],
	"index-finger-metacarpal": [
		[0, 0],
		[0, 0],
		[0, 0]
	],
	"index-finger-phalanx-proximal": [
		[-30, 90],
		[-20, 20],
		[-10, 10]
	],
	"index-finger-phalanx-intermediate": [
		[0, 110],
		[0, 0],
		[0, 0]
	],
	"index-finger-phalanx-distal": [
		[0, 80],
		[0, 0],
		[0, 0]
	],
	"middle-finger-metacarpal": [
		[0, 0],
		[0, 0],
		[0, 0]
	],
	"middle-finger-phalanx-proximal": [
		[-30, 90],
		[-10, 10],
		[-10, 10]
	],
	"middle-finger-phalanx-intermediate": [
		[0, 110],
		[0, 0],
		[0, 0]
	],
	"middle-finger-phalanx-distal": [
		[0, 80],
		[0, 0],
		[0, 0]
	],
	"ring-finger-metacarpal": [
		[0, 0],
		[0, 0],
		[0, 0]
	],
	"ring-finger-phalanx-proximal": [
		[-30, 90],
		[-15, 15],
		[-10, 10]
	],
	"ring-finger-phalanx-intermediate": [
		[0, 110],
		[0, 0],
		[0, 0]
	],
	"ring-finger-phalanx-distal": [
		[0, 80],
		[0, 0],
		[0, 0]
	],
	"pinky-finger-metacarpal": [
		[0, 0],
		[0, 0],
		[0, 0]
	],
	"pinky-finger-phalanx-proximal": [
		[-30, 90],
		[-20, 20],
		[-10, 10]
	],
	"pinky-finger-phalanx-intermediate": [
		[0, 110],
		[0, 0],
		[0, 0]
	],
	"pinky-finger-phalanx-distal": [
		[0, 80],
		[0, 0],
		[0, 0]
	]
};
const HAND_JOINT_NAME_SET = new Set(HAND_JOINT_NAMES);
function parseSimulatorHandPoseRotations(json) {
	if (!json || typeof json !== "object" || Array.isArray(json)) return {};
	const rotations = {};
	for (const [jointName, value] of Object.entries(json)) {
		if (!HAND_JOINT_NAME_SET.has(jointName)) continue;
		if (!Array.isArray(value) || value.length !== 3 || !value.every((axisValue) => typeof axisValue === "number")) continue;
		rotations[jointName] = [
			value[0],
			value[1],
			value[2]
		];
	}
	return rotations;
}
//#endregion
//#region src/simulator/handPoses/NeutralHandPose.ts
const LEFT_HAND_NEUTRAL = [
	{
		t: [
			-.05,
			-.08,
			-.1
		],
		r: [
			.53411,
			.018204,
			-.222429,
			.815436
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.027338,
			-.067039,
			-.122241
		],
		r: [
			.394372,
			-.415858,
			-.220458,
			.789271
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.017754,
			-.043135,
			-.143554
		],
		r: [
			.514492,
			-.382382,
			-.392596,
			.659546
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.043077,
			-.032545,
			-.149159
		],
		r: [
			.56159,
			-.206804,
			-.487,
			.636248
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.067278,
			-.017229,
			-.159647
		],
		r: [
			.56161,
			-.206811,
			-.487017,
			.636271
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.032269,
			-.059371,
			-.115777
		],
		r: [
			.567561,
			-.097691,
			-.203196,
			.791889
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.005609,
			.002735,
			-.153999
		],
		r: [
			.507186,
			-.063324,
			-.203911,
			.83502
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.007245,
			.035597,
			-.172199
		],
		r: [
			.458663,
			-.049313,
			-.205676,
			.86312
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.013177,
			.052938,
			-.185024
		],
		r: [
			.397899,
			-.002456,
			-.189554,
			.897684
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.016515,
			.069224,
			-.201788
		],
		r: [
			.397916,
			-.002456,
			-.189562,
			.897722
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.043623,
			-.053662,
			-.112719
		],
		r: [
			.553746,
			-.007309,
			-.191796,
			.810263
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.028562,
			.010251,
			-.145199
		],
		r: [
			.472064,
			.017109,
			-.111029,
			.874356
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.02549,
			.045618,
			-.168513
		],
		r: [
			.441765,
			-.01643,
			-.133573,
			.886956
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.021146,
			.069622,
			-.187059
		],
		r: [
			.310755,
			-.005124,
			-.143074,
			.939638
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.019044,
			.083146,
			-.207534
		],
		r: [
			.310762,
			-.005124,
			-.143078,
			.939662
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.055288,
			-.052779,
			-.110872
		],
		r: [
			.521068,
			.080546,
			-.193884,
			.827277
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.051159,
			.007143,
			-.141754
		],
		r: [
			.461693,
			.031862,
			-.045643,
			.885256
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.051676,
			.039517,
			-.165253
		],
		r: [
			.378491,
			.011831,
			-.061086,
			.923512
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.051113,
			.062013,
			-.187766
		],
		r: [
			.260819,
			.021358,
			-.083438,
			.961583
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.051187,
			.072388,
			-.207475
		],
		r: [
			.260827,
			.021359,
			-.083441,
			.961614
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.066037,
			-.054584,
			-.108849
		],
		r: [
			.488069,
			.176432,
			-.171185,
			.837447
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.074056,
			-635e-6,
			-.137437
		],
		r: [
			.440891,
			.100924,
			.027575,
			.891356
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.080655,
			.025614,
			-.159345
		],
		r: [
			.437071,
			.097627,
			.021249,
			.893713
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.085037,
			.043556,
			-.172445
		],
		r: [
			.3904,
			.08214,
			-.029839,
			.916297
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.08881,
			.056942,
			-.18567
		],
		r: [
			.390393,
			.082139,
			-.029838,
			.916279
		],
		s: [
			1,
			1,
			1
		]
	}
];
const RIGHT_HAND_NEUTRAL = [
	{
		t: [
			.05,
			-.08,
			-.1
		],
		r: [
			.53411,
			-.018204,
			.222429,
			.815436
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.027338,
			-.067039,
			-.122241
		],
		r: [
			.394372,
			.415858,
			.220458,
			.789271
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.017754,
			-.043135,
			-.143554
		],
		r: [
			.514492,
			.382382,
			.392596,
			.659546
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.043077,
			-.032545,
			-.149159
		],
		r: [
			.56159,
			.206804,
			.487,
			.636248
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.067278,
			-.017229,
			-.159647
		],
		r: [
			.56161,
			.206811,
			.487017,
			.636271
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.032269,
			-.059371,
			-.115777
		],
		r: [
			.567561,
			.097691,
			.203196,
			.791889
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.005609,
			.002735,
			-.153999
		],
		r: [
			.507186,
			.063324,
			.203911,
			.83502
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.007245,
			.035597,
			-.172199
		],
		r: [
			.458663,
			.049313,
			.205676,
			.86312
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.013177,
			.052938,
			-.185024
		],
		r: [
			.397899,
			.002456,
			.189554,
			.897684
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			-.016515,
			.069224,
			-.201788
		],
		r: [
			.397916,
			.002456,
			.189562,
			.897722
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.043623,
			-.053662,
			-.112719
		],
		r: [
			.553746,
			.007309,
			.191796,
			.810263
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.028562,
			.010251,
			-.145199
		],
		r: [
			.472064,
			-.017109,
			.111029,
			.874356
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.02549,
			.045618,
			-.168513
		],
		r: [
			.441765,
			.01643,
			.133573,
			.886956
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.021146,
			.069622,
			-.187059
		],
		r: [
			.310755,
			.005124,
			.143074,
			.939638
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.019044,
			.083146,
			-.207534
		],
		r: [
			.310762,
			.005124,
			.143078,
			.939662
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.055288,
			-.052779,
			-.110872
		],
		r: [
			.521068,
			-.080546,
			.193884,
			.827277
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.051159,
			.007143,
			-.141754
		],
		r: [
			.461693,
			-.031862,
			.045643,
			.885256
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.051676,
			.039517,
			-.165253
		],
		r: [
			.378491,
			-.011831,
			.061086,
			.923512
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.051113,
			.062013,
			-.187766
		],
		r: [
			.260819,
			-.021358,
			.083438,
			.961583
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.051187,
			.072388,
			-.207475
		],
		r: [
			.260827,
			-.021359,
			.083441,
			.961614
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.066037,
			-.054584,
			-.108849
		],
		r: [
			.488069,
			-.176432,
			.171185,
			.837447
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.074056,
			-635e-6,
			-.137437
		],
		r: [
			.440891,
			-.100924,
			-.027575,
			.891356
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.080655,
			.025614,
			-.159345
		],
		r: [
			.437071,
			-.097627,
			-.021249,
			.893713
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.085037,
			.043556,
			-.172445
		],
		r: [
			.3904,
			-.08214,
			.029839,
			.916297
		],
		s: [
			1,
			1,
			1
		]
	},
	{
		t: [
			.08881,
			.056942,
			-.18567
		],
		r: [
			.390393,
			-.082139,
			.029838,
			.916279
		],
		s: [
			1,
			1,
			1
		]
	}
];
//#endregion
//#region src/simulator/handPoses/HandPoseFK.ts
const HAND_JOINT_PARENT = {
	"thumb-metacarpal": "wrist",
	"thumb-phalanx-proximal": "thumb-metacarpal",
	"thumb-phalanx-distal": "thumb-phalanx-proximal",
	"thumb-tip": "thumb-phalanx-distal",
	"index-finger-metacarpal": "wrist",
	"index-finger-phalanx-proximal": "index-finger-metacarpal",
	"index-finger-phalanx-intermediate": "index-finger-phalanx-proximal",
	"index-finger-phalanx-distal": "index-finger-phalanx-intermediate",
	"index-finger-tip": "index-finger-phalanx-distal",
	"middle-finger-metacarpal": "wrist",
	"middle-finger-phalanx-proximal": "middle-finger-metacarpal",
	"middle-finger-phalanx-intermediate": "middle-finger-phalanx-proximal",
	"middle-finger-phalanx-distal": "middle-finger-phalanx-intermediate",
	"middle-finger-tip": "middle-finger-phalanx-distal",
	"ring-finger-metacarpal": "wrist",
	"ring-finger-phalanx-proximal": "ring-finger-metacarpal",
	"ring-finger-phalanx-intermediate": "ring-finger-phalanx-proximal",
	"ring-finger-phalanx-distal": "ring-finger-phalanx-intermediate",
	"ring-finger-tip": "ring-finger-phalanx-distal",
	"pinky-finger-metacarpal": "wrist",
	"pinky-finger-phalanx-proximal": "pinky-finger-metacarpal",
	"pinky-finger-phalanx-intermediate": "pinky-finger-phalanx-proximal",
	"pinky-finger-phalanx-distal": "pinky-finger-phalanx-intermediate",
	"pinky-finger-tip": "pinky-finger-phalanx-distal"
};
const HAND_JOINT_CHILD = {};
for (const [child, parent] of Object.entries(HAND_JOINT_PARENT)) if (parent !== "wrist") HAND_JOINT_CHILD[parent] = child;
function createRestJoints(joints) {
	const restJoints = /* @__PURE__ */ new Map();
	HAND_JOINT_NAMES.forEach((jointName, index) => {
		const joint = joints[index];
		const position = new THREE.Vector3(joint.t[0], joint.t[1], joint.t[2]);
		const rotation = new THREE.Quaternion(joint.r[0], joint.r[1], joint.r[2], joint.r[3]);
		const parentName = HAND_JOINT_PARENT[jointName];
		if (!parentName) {
			restJoints.set(jointName, {
				position,
				rotation,
				controlToBone: new THREE.Quaternion(),
				localOffset: position.clone(),
				localRotation: rotation.clone()
			});
			return;
		}
		const parentRestJoint = restJoints.get(parentName);
		const inverseParentRotation = parentRestJoint.rotation.clone().invert();
		const localOffset = position.clone().sub(parentRestJoint.position).applyQuaternion(inverseParentRotation);
		const localRotation = parentRestJoint.rotation.clone().invert().multiply(rotation);
		restJoints.set(jointName, {
			position,
			rotation,
			controlToBone: new THREE.Quaternion(),
			localOffset,
			localRotation
		});
	});
	const wrist = restJoints.get("wrist").position;
	const middle = restJoints.get("middle-finger-phalanx-proximal").position;
	const index = restJoints.get("index-finger-phalanx-proximal").position;
	const pinky = restJoints.get("pinky-finger-phalanx-proximal").position;
	const forward = middle.clone().sub(wrist).normalize();
	const radial = index.clone().sub(pinky).normalize();
	const palmarNormal = new THREE.Vector3().crossVectors(forward, radial).normalize();
	if (joints === RIGHT_HAND_NEUTRAL) palmarNormal.negate();
	for (const [jointName, joint] of restJoints) {
		const childName = HAND_JOINT_CHILD[jointName];
		const boneInverse = joint.rotation.clone().normalize().invert();
		const direction = childName ? restJoints.get(childName).localOffset.clone().normalize() : (jointName === "wrist" ? forward.clone() : joint.position.clone().sub(restJoints.get(HAND_JOINT_PARENT[jointName]).position)).applyQuaternion(boneInverse).normalize();
		const isThumb = jointName.startsWith("thumb-");
		const bendToward = (jointName === "thumb-metacarpal" ? middle.clone().sub(joint.position) : isThumb ? new THREE.Vector3(0, -1, 0).applyQuaternion(joint.rotation.clone().normalize()) : palmarNormal.clone()).applyQuaternion(boneInverse);
		const x = new THREE.Vector3().crossVectors(direction, bendToward).normalize();
		const z = direction.clone().negate();
		const y = new THREE.Vector3().crossVectors(z, x).normalize();
		joint.controlToBone.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
	}
	return restJoints;
}
const LEFT_REST_JOINTS = createRestJoints(LEFT_HAND_NEUTRAL);
const RIGHT_REST_JOINTS = createRestJoints(RIGHT_HAND_NEUTRAL);
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}
function applySimulatorHandPoseRotationConstraints(rotations) {
	const constrainedRotations = {};
	for (const [jointName, rotation] of Object.entries(rotations)) {
		const jointConstraints = SIMULATOR_HAND_COMMON_BIOMECHANICAL_CONSTRAINTS_DEGREES[jointName];
		constrainedRotations[jointName] = rotation.map((axisValue, axisIndex) => {
			const axisConstraints = jointConstraints?.[axisIndex];
			if (!axisConstraints) return axisValue;
			const [minDegrees, maxDegrees] = axisConstraints;
			return clamp(axisValue * RAD_TO_DEG, minDegrees, maxDegrees) * DEG_TO_RAD;
		});
	}
	return constrainedRotations;
}
function getControlAngles(handedness, jointName, rotation) {
	const mirror = handedness === 1 ? -1 : 1;
	const spread = jointName.startsWith("ring-") || jointName.startsWith("pinky-") ? -1 : 1;
	const axial = jointName.startsWith("thumb-") ? -1 : 1;
	return [
		rotation[0],
		rotation[1] * mirror * spread,
		rotation[2] * mirror * axial
	];
}
function getOffsetRotation(handedness, jointName, restJoint, rotation = [
	0,
	0,
	0
]) {
	const [x, y, z] = getControlAngles(handedness, jointName, rotation);
	return restJoint.controlToBone.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "XYZ"))).multiply(restJoint.controlToBone.clone().invert());
}
function getControlRotation(handedness, jointName, restJoint, offset) {
	const rotation = restJoint.controlToBone.clone().invert().multiply(offset.clone().normalize()).multiply(restJoint.controlToBone);
	const euler = new THREE.Euler().setFromQuaternion(rotation, "XYZ");
	return getControlAngles(handedness, jointName, [
		euler.x,
		euler.y,
		euler.z
	]);
}
function resolveHandPoseRotations(handedness, restJoints, rotations, applyConstraints = false) {
	const finalPositions = /* @__PURE__ */ new Map();
	const finalRotations = /* @__PURE__ */ new Map();
	const resolvedJoints = [];
	const resolvedRotations = applyConstraints ? applySimulatorHandPoseRotationConstraints(rotations) : rotations;
	for (const jointName of HAND_JOINT_NAMES) {
		const restJoint = restJoints.get(jointName);
		const offsetRotation = getOffsetRotation(handedness, jointName, restJoint, resolvedRotations[jointName]);
		const parentName = HAND_JOINT_PARENT[jointName];
		if (!parentName) {
			const finalPosition = restJoint.position.clone();
			const finalRotation = restJoint.rotation.clone().multiply(offsetRotation);
			finalPositions.set(jointName, finalPosition);
			finalRotations.set(jointName, finalRotation);
			resolvedJoints.push({
				t: finalPosition.toArray(),
				r: finalRotation.toArray(),
				s: [
					1,
					1,
					1
				]
			});
			continue;
		}
		const parentPosition = finalPositions.get(parentName);
		const parentRotation = finalRotations.get(parentName);
		const finalPosition = restJoint.localOffset.clone().applyQuaternion(parentRotation).add(parentPosition);
		const finalRotation = parentRotation.clone().multiply(restJoint.localRotation).multiply(offsetRotation);
		finalPositions.set(jointName, finalPosition);
		finalRotations.set(jointName, finalRotation);
		resolvedJoints.push({
			t: finalPosition.toArray(),
			r: finalRotation.toArray(),
			s: [
				1,
				1,
				1
			]
		});
	}
	return resolvedJoints;
}
function resolveSimulatorHandPoseRotations(handedness, rotations, applyConstraints = false) {
	return resolveHandPoseRotations(handedness, handedness === 0 ? LEFT_REST_JOINTS : RIGHT_REST_JOINTS, rotations, applyConstraints);
}
function resolveSimulatorRotationsFromKeypoints(handedness, joints, applyConstraints = false) {
	const positions = /* @__PURE__ */ new Map();
	HAND_JOINT_NAMES.forEach((name, index) => {
		const t = joints[index].t;
		positions.set(name, new THREE.Vector3(t[0], t[1], t[2]));
	});
	const restJoints = handedness === 0 ? LEFT_REST_JOINTS : RIGHT_REST_JOINTS;
	const computedRotations = {};
	const finalRotations = /* @__PURE__ */ new Map();
	function getPalmBasis(wristPos, indexMcpPos, middleMcpPos) {
		const yAxis = new THREE.Vector3().subVectors(middleMcpPos, wristPos).normalize();
		const temp = new THREE.Vector3().subVectors(indexMcpPos, wristPos).normalize();
		if (yAxis.lengthSq() < 1e-8 || temp.lengthSq() < 1e-8) return new THREE.Quaternion();
		const zAxis = new THREE.Vector3().crossVectors(yAxis, temp);
		if (zAxis.lengthSq() < 1e-8) return new THREE.Quaternion();
		zAxis.normalize();
		const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
		const matrix = new THREE.Matrix4();
		matrix.makeBasis(xAxis, yAxis, zAxis);
		return new THREE.Quaternion().setFromRotationMatrix(matrix);
	}
	const restWrist = restJoints.get("wrist");
	const restIndexMcp = restJoints.get("index-finger-metacarpal");
	const restMiddleMcp = restJoints.get("middle-finger-metacarpal");
	const Q_rest = getPalmBasis(restWrist.position, restIndexMcp.position, restMiddleMcp.position);
	const offsetRotationWristBasis = getPalmBasis(positions.get("wrist"), positions.get("index-finger-metacarpal"), positions.get("middle-finger-metacarpal")).clone().multiply(Q_rest.clone().invert());
	const Q_wrist = offsetRotationWristBasis.clone().multiply(restWrist.rotation);
	finalRotations.set("wrist", Q_wrist);
	computedRotations.wrist = getControlRotation(handedness, "wrist", restWrist, restWrist.rotation.clone().invert().multiply(offsetRotationWristBasis).multiply(restWrist.rotation));
	for (const jointName of HAND_JOINT_NAMES) {
		if (jointName === "wrist" || jointName.endsWith("-tip")) continue;
		const parentName = HAND_JOINT_PARENT[jointName];
		const parentRotation = finalRotations.get(parentName);
		const restJoint = restJoints.get(jointName);
		const R_base = parentRotation.clone().multiply(restJoint.localRotation);
		const childName = HAND_JOINT_CHILD[jointName];
		if (!childName) continue;
		const v_rest = restJoints.get(childName).localOffset;
		const pos_joint = positions.get(jointName);
		const v_actual = positions.get(childName).clone().sub(pos_joint);
		const v_target = v_actual.clone().applyQuaternion(R_base.clone().invert());
		const lenSq = v_actual.lengthSq();
		const offsetRotation = new THREE.Quaternion();
		if (lenSq > 1e-8) offsetRotation.setFromUnitVectors(v_rest.clone().normalize(), v_target.clone().normalize());
		const biomechanical = getControlRotation(handedness, jointName, restJoint, offsetRotation);
		const finalBiomechanical = (applyConstraints ? applySimulatorHandPoseRotationConstraints({ [jointName]: biomechanical }) : { [jointName]: biomechanical })[jointName];
		computedRotations[jointName] = finalBiomechanical;
		const finalOffsetRotation = getOffsetRotation(handedness, jointName, restJoint, finalBiomechanical);
		finalRotations.set(jointName, R_base.clone().multiply(finalOffsetRotation));
	}
	return computedRotations;
}
//#endregion
//#region src/simulator/handPoses/HandPoseRotations.ts
const SIMULATOR_HAND_POSE_ROTATIONS = Object.freeze({
	["neutral"]: {
		wrist: [
			0,
			0,
			0
		],
		"thumb-metacarpal": [
			0,
			0,
			0
		],
		"thumb-phalanx-proximal": [
			0,
			0,
			0
		],
		"thumb-phalanx-distal": [
			0,
			0,
			0
		],
		"index-finger-metacarpal": [
			0,
			0,
			0
		],
		"index-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"index-finger-phalanx-intermediate": [
			0,
			0,
			0
		],
		"index-finger-phalanx-distal": [
			0,
			0,
			0
		],
		"middle-finger-metacarpal": [
			0,
			0,
			0
		],
		"middle-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"middle-finger-phalanx-intermediate": [
			0,
			0,
			0
		],
		"middle-finger-phalanx-distal": [
			0,
			0,
			0
		],
		"ring-finger-metacarpal": [
			0,
			0,
			0
		],
		"ring-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"ring-finger-phalanx-intermediate": [
			0,
			0,
			0
		],
		"ring-finger-phalanx-distal": [
			0,
			0,
			0
		],
		"pinky-finger-metacarpal": [
			0,
			0,
			0
		],
		"pinky-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"pinky-finger-phalanx-intermediate": [
			0,
			0,
			0
		],
		"pinky-finger-phalanx-distal": [
			0,
			0,
			0
		]
	},
	["relaxed"]: {
		wrist: [
			.023435826,
			-.204898022,
			.40402807
		],
		"thumb-metacarpal": [
			.13733044,
			.482369041,
			.666948209
		],
		"thumb-phalanx-proximal": [
			.314156824,
			-203608e-9,
			.001124556
		],
		"thumb-phalanx-distal": [
			0,
			0,
			0
		],
		"index-finger-metacarpal": [
			0,
			0,
			0
		],
		"index-finger-phalanx-proximal": [
			.435308005,
			-.03076167,
			.009261668
		],
		"index-finger-phalanx-intermediate": [
			.57449658,
			-.043157011,
			.007135506
		],
		"index-finger-phalanx-distal": [
			.225975483,
			-.020537012,
			.002124784
		],
		"middle-finger-metacarpal": [
			0,
			0,
			0
		],
		"middle-finger-phalanx-proximal": [
			.157077798,
			-1692e-7,
			-578189e-9
		],
		"middle-finger-phalanx-intermediate": [
			.610844111,
			.003405925,
			-.005216088
		],
		"middle-finger-phalanx-distal": [
			.261790146,
			.002257152,
			-72474e-8
		],
		"ring-finger-metacarpal": [
			0,
			0,
			0
		],
		"ring-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"ring-finger-phalanx-intermediate": [
			.608790003,
			-.05360313,
			-.021698524
		],
		"ring-finger-phalanx-distal": [
			.261095698,
			-.01939209,
			-.002011452
		],
		"pinky-finger-metacarpal": [
			0,
			0,
			0
		],
		"pinky-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"pinky-finger-phalanx-intermediate": [
			.503801536,
			-.050880754,
			-.013994452
		],
		"pinky-finger-phalanx-distal": [
			.261192779,
			-.002384658,
			-.018012793
		]
	},
	["pinching"]: {
		wrist: [
			.023435826,
			-.204898022,
			.40402807
		],
		"thumb-metacarpal": [
			.56067049,
			.663265762,
			.84602435
		],
		"thumb-phalanx-proximal": [
			.428738117,
			-.042526352,
			-.001706367
		],
		"thumb-phalanx-distal": [
			-.185148452,
			-.006728212,
			-579251e-9
		],
		"index-finger-metacarpal": [
			.005844894,
			-394149e-9,
			674753e-9
		],
		"index-finger-phalanx-proximal": [
			.963714458,
			.061869242,
			-.052973163
		],
		"index-finger-phalanx-intermediate": [
			.691131713,
			-.050339332,
			.011154137
		],
		"index-finger-phalanx-distal": [
			.033402892,
			-.003170754,
			-17807e-8
		],
		"middle-finger-metacarpal": [
			.004111504,
			-685064e-9,
			-.002769309
		],
		"middle-finger-phalanx-proximal": [
			.151972029,
			.088506665,
			.00238241
		],
		"middle-finger-phalanx-intermediate": [
			.715062764,
			.003934076,
			-.005959683
		],
		"middle-finger-phalanx-distal": [
			.173071946,
			.001403754,
			-541463e-9
		],
		"ring-finger-metacarpal": [
			.001045574,
			658582e-9,
			-.007010233
		],
		"ring-finger-phalanx-proximal": [
			-.047900114,
			-.112344941,
			.031508799
		],
		"ring-finger-phalanx-intermediate": [
			.687842526,
			-.059379785,
			-.026561091
		],
		"ring-finger-phalanx-distal": [
			.234169824,
			-.01756171,
			-.001500687
		],
		"pinky-finger-metacarpal": [
			-.002468556,
			174945e-9,
			-.011243819
		],
		"pinky-finger-phalanx-proximal": [
			-.004412946,
			-.109303894,
			.026827199
		],
		"pinky-finger-phalanx-intermediate": [
			.524675098,
			-.052895947,
			-.014898303
		],
		"pinky-finger-phalanx-distal": [
			.278847655,
			-.002249864,
			-.019214582
		]
	},
	["fist"]: {
		wrist: [
			.770839634,
			.289364003,
			.549294547
		],
		"thumb-metacarpal": [
			.399637183,
			.434887979,
			.71090872
		],
		"thumb-phalanx-proximal": [
			.455175732,
			-.184082474,
			.297568925
		],
		"thumb-phalanx-distal": [
			.039442012,
			.081713207,
			-.362366612
		],
		"index-finger-metacarpal": [
			.168519465,
			-.006271119,
			68114e-9
		],
		"index-finger-phalanx-proximal": [
			1.465800736,
			-.068700786,
			.071828899
		],
		"index-finger-phalanx-intermediate": [
			1.413027696,
			-.084665283,
			.055255142
		],
		"index-finger-phalanx-distal": [
			1.255378831,
			-.087824375,
			.062178657
		],
		"middle-finger-metacarpal": [
			.061113163,
			-416617e-9,
			-159717e-9
		],
		"middle-finger-phalanx-proximal": [
			1.18681256,
			-.003078795,
			-.002992825
		],
		"middle-finger-phalanx-intermediate": [
			1.375770151,
			.001319295,
			-.012849865
		],
		"middle-finger-phalanx-distal": [
			1.169359246,
			.006581893,
			-.007068241
		],
		"ring-finger-metacarpal": [
			0,
			0,
			0
		],
		"ring-finger-phalanx-proximal": [
			1.167847752,
			-.084357005,
			-.051177954
		],
		"ring-finger-phalanx-intermediate": [
			1.329968787,
			-.086264659,
			-.08100281
		],
		"ring-finger-phalanx-distal": [
			1.343265941,
			-.074111603,
			-.056058378
		],
		"pinky-finger-metacarpal": [
			-.00221115,
			-665055e-9,
			799e-9
		],
		"pinky-finger-phalanx-proximal": [
			1.253880635,
			-.124911834,
			-.066313124
		],
		"pinky-finger-phalanx-intermediate": [
			1.388330276,
			-.102164657,
			-.088632089
		],
		"pinky-finger-phalanx-distal": [
			1.287978528,
			.031543394,
			-.077750825
		]
	},
	["thumbs_up"]: {
		wrist: [
			.710709856,
			.077030199,
			1.840797408
		],
		"thumb-metacarpal": [
			.073861708,
			.213755699,
			.782993999
		],
		"thumb-phalanx-proximal": [
			-.128304869,
			-.037240352,
			.356431758
		],
		"thumb-phalanx-distal": [
			-.092699469,
			.031133958,
			-.367238509
		],
		"index-finger-metacarpal": [
			.157694988,
			.020598736,
			.100599427
		],
		"index-finger-phalanx-proximal": [
			1.390444253,
			-.200071509,
			.227268033
		],
		"index-finger-phalanx-intermediate": [
			1.584568752,
			-.087335986,
			.068413955
		],
		"index-finger-phalanx-distal": [
			.534167147,
			-.047169134,
			.011891237
		],
		"middle-finger-metacarpal": [
			.056558564,
			.010644404,
			.101341121
		],
		"middle-finger-phalanx-proximal": [
			1.326833134,
			-.142883998,
			.123097308
		],
		"middle-finger-phalanx-intermediate": [
			1.541343364,
			404612e-9,
			-.014177769
		],
		"middle-finger-phalanx-distal": [
			.707574824,
			.004719588,
			-.00323618
		],
		"ring-finger-metacarpal": [
			.025565691,
			-.012379335,
			.137307253
		],
		"ring-finger-phalanx-proximal": [
			1.290764734,
			.133366839,
			.120372711
		],
		"ring-finger-phalanx-intermediate": [
			1.56218419,
			-.087256828,
			-.10311096
		],
		"ring-finger-phalanx-distal": [
			.621249439,
			-.043548604,
			-.012657675
		],
		"pinky-finger-metacarpal": [
			-729375e-9,
			-.025016771,
			.193962535
		],
		"pinky-finger-phalanx-proximal": [
			1.231930328,
			.138371735,
			.06084299
		],
		"pinky-finger-phalanx-intermediate": [
			1.792083743,
			-.100715983,
			-.130979047
		],
		"pinky-finger-phalanx-distal": [
			.600409021,
			.001879467,
			-.040921745
		]
	},
	["pointing"]: {
		wrist: [
			.649664705,
			.304947296,
			1.071354376
		],
		"thumb-metacarpal": [
			.519076157,
			.621822324,
			.788852784
		],
		"thumb-phalanx-proximal": [
			.757523835,
			-.182521792,
			.268048476
		],
		"thumb-phalanx-distal": [
			.070717363,
			.093431639,
			-.360328657
		],
		"index-finger-metacarpal": [
			236008e-9,
			.003595586,
			-613004e-9
		],
		"index-finger-phalanx-proximal": [
			-92558e-9,
			-85361e-9,
			-2535e-9
		],
		"index-finger-phalanx-intermediate": [
			-38661e-9,
			-361042e-9,
			-.001155974
		],
		"index-finger-phalanx-distal": [
			527e-9,
			9317e-9,
			-357618e-9
		],
		"middle-finger-metacarpal": [
			983362e-9,
			.007773125,
			-503575e-9
		],
		"middle-finger-phalanx-proximal": [
			.944278242,
			-.161063343,
			.035229801
		],
		"middle-finger-phalanx-intermediate": [
			1.301204663,
			.001768978,
			-.012295611
		],
		"middle-finger-phalanx-distal": [
			.429899292,
			.002747482,
			-.001717049
		],
		"ring-finger-metacarpal": [
			.019099757,
			-.01822357,
			.15778003
		],
		"ring-finger-phalanx-proximal": [
			1.101016372,
			.112880007,
			-.020555091
		],
		"ring-finger-phalanx-intermediate": [
			1.297405781,
			-.085641548,
			-.0780434
		],
		"ring-finger-phalanx-distal": [
			.509575667,
			-.036603563,
			-.008542122
		],
		"pinky-finger-metacarpal": [
			432518e-9,
			-.03076642,
			.217737092
		],
		"pinky-finger-phalanx-proximal": [
			.98312791,
			-.023559004,
			-.237843407
		],
		"pinky-finger-phalanx-intermediate": [
			1.33782225,
			-.101213755,
			-.083470461
		],
		"pinky-finger-phalanx-distal": [
			.584420413,
			.001514747,
			-.040139184
		]
	},
	["rock"]: {
		wrist: [
			.023657526,
			.06489024,
			.296105699
		],
		"thumb-metacarpal": [
			.735217294,
			.798038143,
			1.222248327
		],
		"thumb-phalanx-proximal": [
			.792731304,
			-.15972049,
			.26741852
		],
		"thumb-phalanx-distal": [
			-.138711946,
			.01330441,
			-.367172247
		],
		"index-finger-metacarpal": [
			8111e-9,
			1447e-9,
			-344e-9
		],
		"index-finger-phalanx-proximal": [
			0,
			0,
			0
		],
		"index-finger-phalanx-intermediate": [
			-37598e-9,
			-366146e-9,
			-.001002981
		],
		"index-finger-phalanx-distal": [
			-5476e-9,
			-55655e-9,
			-415165e-9
		],
		"middle-finger-metacarpal": [
			11906e-9,
			-1502e-9,
			14e-9
		],
		"middle-finger-phalanx-proximal": [
			.8548602,
			-.086872551,
			-.012819614
		],
		"middle-finger-phalanx-intermediate": [
			1.064617956,
			.002441046,
			-.010144329
		],
		"middle-finger-phalanx-distal": [
			1.500977727,
			.007380136,
			-.010467068
		],
		"ring-finger-metacarpal": [
			.006651238,
			.001466545,
			-246e-8
		],
		"ring-finger-phalanx-proximal": [
			.591511874,
			-.050517593,
			-.013278913
		],
		"ring-finger-phalanx-intermediate": [
			1.325459173,
			-.086321203,
			-.081040025
		],
		"ring-finger-phalanx-distal": [
			.976056819,
			-.062634171,
			-.03150539
		],
		"pinky-finger-metacarpal": [
			-.003522899,
			-.00106377,
			1953e-9
		],
		"pinky-finger-phalanx-proximal": [
			973301e-9,
			.008271145,
			386925e-9
		],
		"pinky-finger-phalanx-intermediate": [
			-30829e-9,
			-289999e-9,
			-60611e-9
		],
		"pinky-finger-phalanx-distal": [
			-5641e-9,
			292057e-9,
			-162115e-9
		]
	},
	["thumbs_down"]: {
		wrist: [
			.900145954,
			.979981009,
			-.965014109
		],
		"thumb-metacarpal": [
			.031030137,
			.309820122,
			.729816007
		],
		"thumb-phalanx-proximal": [
			-.22164017,
			.077906796,
			.342202601
		],
		"thumb-phalanx-distal": [
			-.193852973,
			-.008063921,
			-.366273074
		],
		"index-finger-metacarpal": [
			.178945404,
			-.011087418,
			-.081604973
		],
		"index-finger-phalanx-proximal": [
			1.092443987,
			-.077423703,
			.255209804
		],
		"index-finger-phalanx-intermediate": [
			1.408859487,
			-.084666896,
			.054997866
		],
		"index-finger-phalanx-distal": [
			.410038274,
			-.036710134,
			.006870282
		],
		"middle-finger-metacarpal": [
			.068744084,
			.007520558,
			.042263792
		],
		"middle-finger-phalanx-proximal": [
			1.170714597,
			-.080212469,
			.074091507
		],
		"middle-finger-phalanx-intermediate": [
			1.48262939,
			82709e-8,
			-.01371844
		],
		"middle-finger-phalanx-distal": [
			.57846223,
			.003926166,
			-.002480506
		],
		"ring-finger-metacarpal": [
			.020381481,
			-.007963193,
			.185985848
		],
		"ring-finger-phalanx-proximal": [
			1.1506355,
			.179660692,
			.040107865
		],
		"ring-finger-phalanx-intermediate": [
			1.504276742,
			-.087392069,
			-.097297385
		],
		"ring-finger-phalanx-distal": [
			.528166666,
			-.037488428,
			-.009304742
		],
		"pinky-finger-metacarpal": [
			.010263875,
			-.020040999,
			.291112681
		],
		"pinky-finger-phalanx-proximal": [
			.932444025,
			.220022954,
			-.084808793
		],
		"pinky-finger-phalanx-intermediate": [
			1.694060305,
			-.102501365,
			-.120761817
		],
		"pinky-finger-phalanx-distal": [
			.579060381,
			.001342507,
			-.039691384
		]
	},
	["victory"]: {
		wrist: [
			.061929993,
			-.231254209,
			.363288342
		],
		"thumb-metacarpal": [
			.861348859,
			.674987384,
			1.009256088
		],
		"thumb-phalanx-proximal": [
			.929378438,
			-.195904487,
			.242341539
		],
		"thumb-phalanx-distal": [
			.33804396,
			.021841423,
			-.37241827
		],
		"index-finger-metacarpal": [
			0,
			0,
			0
		],
		"index-finger-phalanx-proximal": [
			443e-9,
			5982e-9,
			134e-9
		],
		"index-finger-phalanx-intermediate": [
			-34792e-9,
			-332263e-9,
			-980979e-9
		],
		"index-finger-phalanx-distal": [
			-13578e-9,
			-143553e-9,
			-472831e-9
		],
		"middle-finger-metacarpal": [
			2976e-9,
			-376e-9,
			3e-9
		],
		"middle-finger-phalanx-proximal": [
			-18e-9,
			-22e-6,
			-115e-9
		],
		"middle-finger-phalanx-intermediate": [
			-498e-8,
			-303276e-9,
			-.00112827
		],
		"middle-finger-phalanx-distal": [
			1917e-9,
			-371541e-9,
			-855658e-9
		],
		"ring-finger-metacarpal": [
			.148117441,
			-.023608503,
			.158139575
		],
		"ring-finger-phalanx-proximal": [
			.27818099,
			-.024749015,
			-.002490304
		],
		"ring-finger-phalanx-intermediate": [
			2.008344982,
			-.075264309,
			-.14430332
		],
		"ring-finger-phalanx-distal": [
			.661864142,
			-.04606098,
			-.014745039
		],
		"pinky-finger-metacarpal": [
			.175526813,
			-.039307752,
			.195116386
		],
		"pinky-finger-phalanx-proximal": [
			.131512313,
			-.226630436,
			-.00549689
		],
		"pinky-finger-phalanx-intermediate": [
			2.061688756,
			-.09088414,
			-.157228992
		],
		"pinky-finger-phalanx-distal": [
			.974893875,
			.015022626,
			-.063624847
		]
	}
});
//#endregion
//#region src/utils/ModelUtils.ts
const GLTF_EXTENSIONS = /* @__PURE__ */ new Set(["gltf", "glb"]);
const RADIX_SPLAT_EXTENSIONS = /* @__PURE__ */ new Set([
	"ply",
	"spz",
	"rad",
	"rdx"
]);
const SPARK_SPLAT_EXTENSIONS = /* @__PURE__ */ new Set([
	"ply",
	"spz",
	"splat",
	"ksplat"
]);
const SPLAT_EXTENSIONS = /* @__PURE__ */ new Set([...RADIX_SPLAT_EXTENSIONS, ...SPARK_SPLAT_EXTENSIONS]);
/**
* Extracts the lowercase file extension from a model URL, stripping any query
* string or hash fragment.
*/
function getModelFileExtension(url) {
	const cleanUrl = url.split(/[?#]/, 1)[0];
	const dot = cleanUrl.lastIndexOf(".");
	return dot > cleanUrl.lastIndexOf("/") ? cleanUrl.slice(dot + 1).toLowerCase() : "";
}
/**
* Calculates the bounding box for a group of THREE.Object3D instances.
*
* @param objects - An array of THREE.Object3D instances.
* @returns The computed THREE.Box3.
*/
function getGroupBoundingBox(objects) {
	const bbox = new THREE.Box3();
	if (objects.length === 0) return bbox;
	const parentReferences = /* @__PURE__ */ new Map();
	for (const child of objects) {
		if (child.parent) {
			parentReferences.set(child, child.parent);
			child.removeFromParent();
		}
		bbox.expandByObject(child, true);
	}
	for (const [child, parent] of parentReferences.entries()) parent.add(child);
	return bbox;
}
//#endregion
//#region src/utils/SparkRendererHolder.ts
var SparkRendererHolder = class {
	constructor(renderer) {
		this.renderer = renderer;
	}
};
//#endregion
//#region src/utils/ModelLoader.ts
/**
* The base URL for Three.js JSM examples, used for DRACO and KTX2 decoders.
*/
const jsmUrl = `https://cdn.jsdelivr.net/npm/three@0.${THREE.REVISION}.0/examples/jsm/`;
function createGLTFLoader(manager) {
	const dracoLoader = new DRACOLoader(manager);
	dracoLoader.setDecoderPath(jsmUrl + "libs/draco/");
	const ktx2Loader = new KTX2Loader(manager);
	ktx2Loader.setTranscoderPath(jsmUrl + "libs/basis/");
	const gltfLoader = new GLTFLoader(manager);
	gltfLoader.setDRACOLoader(dracoLoader);
	gltfLoader.setKTX2Loader(ktx2Loader);
	return {
		gltfLoader,
		ktx2Loader
	};
}
/**
* Manages the loading of 3D models, automatically handling dependencies
* like DRACO and KTX2 loaders as well as dual-backend 3D Gaussian Splatting.
*/
var ModelLoader = class {
	/**
	* Creates an instance of ModelLoader.
	* @param manager - The
	*     loading manager to use,
	* required for KTX2 texture support.
	*/
	constructor(manager = THREE.DefaultLoadingManager) {
		this.manager = manager;
	}
	getGLTFLoader(renderer) {
		if (!this.gltfLoader) {
			const { gltfLoader, ktx2Loader } = createGLTFLoader(this.manager);
			this.gltfLoader = gltfLoader;
			this.ktx2Loader = ktx2Loader;
		}
		if (renderer && !isSerializerRenderer(renderer) && renderer !== this.ktxRenderer) {
			this.ktx2Loader.detectSupport(renderer);
			this.ktxRenderer = renderer;
		}
		return this.gltfLoader;
	}
	/**
	* Loads a model based on its file extension. Supports `.gltf`, `.glb`,
	* `.ply`, `.spz`, `.rad`, `.rdx`, `.splat`, and `.ksplat`.
	* @returns A promise that resolves with the loaded model data (e.g., a glTF
	*     object, a `RadixSplatObject`, or a Spark `SplatMesh`).
	*/
	async load({ path, url = "", renderer = void 0, onProgress = void 0 }) {
		if (onProgress) console.warn("ModelLoader: An onProgress callback was provided to load(), but a LoadingManager is in use. Progress will be reported via the LoadingManager's onProgress callback. The provided callback will be ignored.");
		const extension = getModelFileExtension(url);
		if (GLTF_EXTENSIONS.has(extension)) return await this.loadGLTF({
			path,
			url,
			renderer
		});
		else if (SPLAT_EXTENSIONS.has(extension)) return await this.loadSplat({
			url,
			renderer
		});
		console.error("Unsupported file type: " + extension);
		return null;
	}
	/**
	* Loads a 3D Gaussian Splatting model.
	*
	* `@sparkjsdev/radix` is built on TSL (`NodeMaterial`), so it handles all
	* `THREE.WebGPURenderer` sessions—both native WebGPU compute and
	* `WebGPURenderer`'s WebGL2 + worker-sort fallback (`forceWebGL: true`).
	* `@sparkjsdev/spark` is retained for classic `THREE.WebGLRenderer` (which
	* cannot compile TSL) and legacy `.splat` / `.ksplat` assets.
	*/
	async loadSplat({ url = "", renderer = void 0, coordinateSystem = void 0, sh = void 0, dynamicOpacity = false } = {}) {
		const extension = getModelFileExtension(url);
		const activeCore = Core.instance;
		const coreRenderer = activeCore?.registry.get(RendererHolder)?.renderer;
		const resolvedRenderer = renderer ?? coreRenderer;
		if (isWebGPURenderer(resolvedRenderer)) {
			if (extension && !RADIX_SPLAT_EXTENSIONS.has(extension)) throw new Error(`Radix (WebGPURenderer) supports .ply, .spz, .rad, and .rdx splat files; got .${extension}. Convert the asset to .spz/.ply/.rad/.rdx or use THREE.WebGLRenderer with @sparkjsdev/spark.`);
			const targetManager = activeCore && coreRenderer === resolvedRenderer ? activeCore.registry.get(RadixSplatManager) ?? activeCore.splats : void 0;
			const radix = targetManager ? await loadManagerRadixModule(targetManager) : await import("@sparkjsdev/radix");
			const loaded = await radix.loadSplatFile(url, {
				coordinateSystem,
				sh: sh === false || sh === 0 ? false : void 0
			});
			if (targetManager?.isDisposed) throw new Error("RadixSplatManager has been disposed.");
			const boundingBox = computeRadixSplatBounds(loaded.splats, radix);
			const splatObject = new RadixSplatObject({
				gpuSplats: radix.GpuArrays.fromData(resolvedRenderer, loaded.splats),
				gpuShPalette: loaded.shPalette ? radix.GpuShPalette.upload(resolvedRenderer, loaded.shPalette) : void 0,
				boundingBox,
				radix,
				options: {
					sh,
					dynamicOpacity
				}
			});
			if (targetManager) try {
				await targetManager.register(splatObject);
			} catch (error) {
				splatObject.dispose();
				throw error;
			}
			return splatObject;
		}
		if (isSerializerRenderer(resolvedRenderer)) throw new Error("Gaussian splat loading is not supported with SerializerRenderer.");
		if (extension && !SPARK_SPLAT_EXTENSIONS.has(extension)) throw new Error(`Format .${extension} requires @sparkjsdev/radix with THREE.WebGPURenderer (enable via options.enableSplats() or options.enableWebGPU()).`);
		const { SplatMesh } = await import("@sparkjsdev/spark");
		const splatMesh = new SplatMesh({ url });
		await splatMesh.initialized;
		if (activeCore && coreRenderer === resolvedRenderer && resolvedRenderer instanceof THREE.WebGLRenderer && activeCore.lifecycle !== "disposing" && activeCore.lifecycle !== "disposed") {
			const splatsOpts = activeCore.options?.splats;
			await ensureSceneSparkRenderer({
				scene: activeCore.scene,
				renderer: resolvedRenderer,
				registry: activeCore.registry,
				maxStdDev: splatsOpts?.maxStdDev,
				renderOrder: splatsOpts?.enabled ? splatsOpts.renderOrder : void 0
			});
		}
		return Object.assign(splatMesh, { boundingBox: splatMesh.getBoundingBox(false) });
	}
	/**
	* Loads a GLTF or GLB model.
	* @param options - The loading options.
	* @returns A promise that resolves with the loaded glTF object.
	*/
	async loadGLTF({ path, url = "", renderer = void 0 }) {
		const loader = this.getGLTFLoader(renderer);
		loader.setPath(path ?? "");
		return new Promise((resolve, reject) => {
			loader.load(url, (gltf) => resolve(gltf), void 0, (error) => reject(error));
		});
	}
};
/**
* Ensures a shared `@sparkjsdev/spark` `SparkRenderer` exists in `scene` and is
* registered under `SparkRendererHolder` when running on `THREE.WebGLRenderer`.
*/
async function ensureSceneSparkRenderer({ scene, renderer, registry, maxStdDev, renderOrder }) {
	const { SparkRenderer } = await import("@sparkjsdev/spark");
	let sparkRenderer = registry?.get(SparkRendererHolder)?.renderer;
	if (!sparkRenderer) scene.traverse((object) => {
		if (object instanceof SparkRenderer) sparkRenderer = object;
	});
	if (!sparkRenderer) {
		sparkRenderer = new SparkRenderer({
			renderer,
			maxStdDev: maxStdDev ?? Math.sqrt(4)
		});
		if (renderOrder !== void 0) sparkRenderer.renderOrder = renderOrder;
		scene.add(sparkRenderer);
	}
	if (registry && !registry.get(SparkRendererHolder)) registry.register(new SparkRendererHolder(sparkRenderer));
}
//#endregion
export { AudioPlayer as $, xrDepthMeshOptions as $n, defaultAnchorStorageKey as $t, AnchorManager as A, getFingerJoint as An, OpenAI as Ar, Context as At, loadingSpinnerManager as B, getPalmWidth as Bn, getUrlParamBool as Br, FORWARD as Bt, enableAcceleratedRaycast as C, clamp01 as Cn, DEFAULT_RGB_TO_DEPTH_PARAMS as Cr, XRButton as Ct, PoseJointName as D, getFingerBendAngles as Dn, xrDeviceCameraUserContinuousOptions as Dr, ScriptsManager as Dt, DetectedBodyPose as E, getBoneVectors as En, xrDeviceCameraEnvironmentOptions as Er, WaitFrame as Et, DetectedPlane as F, getFingertipPalmDistance as Fn, GEMINI_DEFAULT_LIVE_MODEL as Fr, DEFAULT_FACE_CAMERA_SMOOTHING as Ft, SpeechSynthesizer as G, getThumbOpposition as Gn, lerp as Gr, InputOptions as Gt, RadixSplatManager as H, getThumbBendAngles as Hn, getUrlParamInt as Hr, RIGHT as Ht, ObjectDetector as I, getPalmNormal as In, GeminiOptions as Ir, faceCameraQuaternion as It, SOUND_PRESETS as J, LayersOptions as Jn, urlParams as Jr, RENDERER_BACKENDS as Jt, SpeechRecognizer as K, getThumbStraightness as Kn, parseBase64DataURL as Kr, InteractionOptions as Kt, DetectedObject as L, getPalmPose as Ln, OpenAIOptions as Lr, faceCameraSlerpAlpha as Lt, LocalStorageAnchorStore as M, getFingerSpread as Mn, AIOptions as Mr, DepthMesh as Mt, anchorCapability as N, getFingerStraightness as Nn, GEMINI_DEFAULT_FLASH_MODEL as Nr, Interaction as Nt, MeshDetector as O, getFingerCurl as On, xrDeviceCameraUserOptions as Or, ScriptsManagerEventType as Ot, PlaneDetector as P, getFingertipDistance as Pn, GEMINI_DEFAULT_IMAGE_MODEL as Pr, DEFAULT_FACE_CAMERA_CAPSULE_HALF_HEIGHT as Pt, BackgroundMusic as Q, DepthOptions as Qn, AnchorsOptions as Qt, placeObjectAtIntersectionFacingTarget as R, getPalmRight as Rn, clamp$1 as Rr, BACK as Rt, disposeBVH as S, average as Sn, intrinsicsToProjectionMatrix as Sr, XRPass as St, HumanRecognizer as T, getAdjacentFingerSpreads as Tn, xrDeviceCameraEnvironmentContinuousOptions as Tr, WebXRSessionManager as Tt, RadixSplatObject as U, getThumbCurl as Un, getUrlParameter as Ur, UP as Ut, callInitWithDependencyInjection as V, getRelativeBoneAngles as Vn, getUrlParamFloat as Vr, LEFT as Vt, CoreSound as W, getThumbDirection as Wn, getVec4ByColorString as Wr, ZERO_VECTOR3 as Wt, CategoryVolumes as X, HandsOptions as Xn, XRTransitionOptions as Xt, SoundSynthesizer as Y, HandMeshVisualizationOptions as Yn, ReticleOptions as Yt, VolumeCategory as Z, DepthMeshOptions as Zn, WorldOptions as Zt, FaceRecognizer as _, WebXRHandContext as _n, getDeviceCameraWorldFromClip as _r, OcclusionPass as _t, SPLAT_EXTENSIONS as a, MeshDetectionOptions as an, SceneSetOfMarkOptions as ar, User as at, _getBvhImportStatus as b, HeuristicGestureRecognizer as bn, resolveDeviceCameraTarget as br, XRReferenceSpaceCache as bt, SIMULATOR_HAND_POSE_ROTATIONS as c, SpeechRecognizerOptions as cn, XRDeviceCamera as cr, Reticles as ct, resolveSimulatorRotationsFromKeypoints as d, LightingOptions as dn, DEVICE_CAMERA_PARAMETERS as dr, GazeController as dt, SegmentationOptions as en, xrDepthMeshPhysicsOptions as er, AudioListener as et, SIMULATOR_HAND_COMMON_BIOMECHANICAL_CONSTRAINTS_DEGREES as f, StrokeRecognitionOptions as fn, assertDeviceCameraTarget as fr, GamepadController as ft, Segmenter as g, GestureRecognitionOptions as gn, getDeviceCameraClipFromView as gr, OcclusionUtils as gt, World as h, HeuristicHeadGestureRecognizer as hn, getCameraParametersSnapshot as hr, Depth as ht, GLTF_EXTENSIONS as i, ObjectsOptions as in, SceneOptions as ir, GestureRecognition as it, SimulatorAnchor as j, getFingerPalmAlignment as jn, Gemini as jr, SceneDetector as jt, DetectedMesh as k, getFingerDirection as kn, AI as kr, Registry as kt, applySimulatorHandPoseRotationConstraints as l, SpeechSynthesizerOptions as ln, StreamState as lr, MouseController as lt, Core as m, HeadGestureRecognitionOptions as mn, detectDeviceCameraTarget as mr, Reticle as mt, ensureSceneSparkRenderer as n, HumansOptions as nn, resolveSerializerRenderer as nr, Lighting as nt, getGroupBoundingBox as o, SplatsOptions as on, SceneVisibilityOptions as or, ActiveControllers as ot, parseSimulatorHandPoseRotations as p, OneDollarUnistrokeRecognizer as pn, cropImage as pr, GamepadBindings as pt, SpatialAudio as q, getThumbVerticalDirection as qn, print as qr, Options as qt, SparkRendererHolder as r, PlanesOptions as rn, ContextOptions as rr, ui as rt, getModelFileExtension as s, SoundOptions as sn, ScreenshotSynthesizer as sr, Input as st, ModelLoader as t, FacesOptions as tn, xrDepthMeshVisualizationOptions as tr, Physics as tt, resolveSimulatorHandPoseRotations as u, PhysicsOptions as un, VideoStream as ur, HeadGestureRecognition as ut, DetectedFace as v, WebXRHandPoseEstimator as vn, getDeviceCameraWorldFromView as vr, DepthTextures as vt, isBVHReady as w, estimateHandScale as wn, DeviceCameraOptions as wr, WebXRSessionEventType as wt, applyBVH as x, FINGER_ORDER as xn, transformRgbUvToWorld as xr, XREffects as xt, FaceLandmarkName as y, HAND_INDEX_TO_LABEL as yn, isDeviceCameraPoseAvailable as yr, registerDebugGlobals as yt, LoadingSpinnerManager as z, getPalmUp as zn, getColorHex as zr, DOWN as zt };

//# sourceMappingURL=ModelLoader.js.map