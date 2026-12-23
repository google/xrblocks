# Generative 3D Addon (`xrblocks/addons/generative3d`)

Generates, iteratively edits, and **auto-rigs & animates** watertight, UV-baked Three.js 3D meshes 100% client-side in TypeScript/JavaScript using **Gemini Nano Banana 3** (`gemini-nano-banana-3`) and **Gemini Vision** (`gemini-4-neon`), running CPU mesh fusion and texture baking off the main thread in a zero-dependency Web Worker.

## Pipeline

1. **Multi-view map generation (Nano Banana 3)**:
   - **`two-pass` (default)**: Step 1 requests a `4:1` 2K transparent RGBA PNG albedo turnaround strip (`4096×1024`, i.e., `1024×1024` per angle across Front, Right, Back, Left). Step 2 generates pixel-locked `4:1` 2K linear depth and camera-space OpenGL normal strips in parallel.
   - **`single-pass`**: Requests all 4 angles × 3 maps in one `4:3` 2K PNG (`2336×1752`).
   - **Iterative editing (`generator.edit()`)**: Conditions Nano Banana 3 on the current turnaround strip to apply color, material, or geometry changes across all 4 views while locking pose and scale.
2. **Slicing & per-row depth calibration (`MultiViewSlicer`, `NormalDepthFusion`)**: Uses native alpha silhouettes (or depth + border flood-fill consensus), cross-registers tile bounds, anchors every horizontal depth slice to its orthogonal silhouette envelope, and refines surface detail with screened-Poisson normal integration.
3. **Off-main-thread volumetric fusion & UV atlas baking (`ReconstructionWorker`, `SurfaceNets`, `AtlasBaker`)**: Fuses 2D visual-hull distance transforms and depth carving into a 3D SDF, extracts a watertight Surface Nets mesh with small-island pruning and Taubin smoothing, and bakes a seamless 2×2 UV atlas (`map` + `ObjectSpaceNormalMap`) onto a standard `THREE.MeshStandardMaterial` (compatible with WebGL, WebGPU, depth occlusion, and glTF export).
4. **Online Auto-Rigging & Procedural Animation (`AutoRigPipeline`, `MultiViewCalibration`, `SkeletonTriangulation`, `AutoSkinner`, `ProceduralAnimator`)**:
   - **Multi-view calibration**: Captures calibrated offscreen `THREE.WebGLRenderer` perspective views (including elevated 3/4 views for winged/quadruped creatures) OR reuses `NanoBanana3DGenerator`'s 4 orthographic turnaround tiles directly with zero GPU re-render.
   - **2D→3D skeleton estimation & BVH refinement**: Discovers creature topology dynamically (or uses canonical `HUMANOID_TOPOLOGY`, `DRAGON_TOPOLOGY`, `QUADRUPED_TOPOLOGY` presets), regresses 2D keypoints across views via `gemini-4-neon` (or optional Nano Banana 3 X-ray overlay + RGBA color-blob CV via `NanoBananaSkeletonOverlay`), triangulates with pairwise parallax consensus + Huber LM + automatic L/R swap & symmetry checks, and snaps every joint inside the mesh volume using a pure-TS AABB BVH.
   - **Pure-TS geodesic-Laplacian auto-skinning (`autoSkinMesh`)**: Welds UV-split seam vertices so seams never tear, computes capsule-radius Voronoi seeds + CSR surface-graph Dijkstra geodesic distances + harmonic Laplacian diffusion, locks humanoid heads/glasses rigidly onto `head`, isolates creature wings and legs by semantic chain, normalizes top-4 WebGL/glTF skin weights, and automatically adapts `THREE.ObjectSpaceNormalMap` materials for skeletal deformation.
   - **Procedural animation clips & X-Ray overlay**: Generates seamless looping `THREE.AnimationClip`s (`Walk`, `Idle`, `Wave` for humanoids; `Fly`, `Walk`, `Idle` for winged/quadruped creatures) driven by `THREE.AnimationMixer`, plus a toggleable live 3D X-Ray skeleton overlay.
5. **Prompt-Driven Gemini 4 Neon Animations (`NeonAnimator`, `generateNeonAnimation`, `rigged.generateMotion`)**:
   - Synthesizes arbitrary looping `THREE.AnimationClip`s from natural-language motion prompts (e.g., _"dramatic dragon roar rearing up with spread wings"_, _"stealthy quadruped prowl"_, _"playful bouncy bow"_, _"jumping celebration dance"_) conditioned on the live rig descriptor and up to 2 cached reference views.
   - **Automatic representation routing (`representation: 'auto'`)**: Routes asymmetric, staged, or theatrical actions to **Sparse Keyframes + cyclic Shoemake SQUAD** (`'keyframes'`), and routes continuous cyclic locomotion/flight/ambient loops to **Parametric Harmonic & Traveling Waves** (`'harmonic'`, ~3× smaller output, exact $C^\infty$ periodicity).
   - **Anatomical & LBS safety guardrails**: Drops unknown bones, enforces per-chain physiological limits and cumulative serial-chain bend budgets, preserves exact `phase=0 === phase=1` loop closure with zero quaternion hemisphere flips, and supports pure-TS LBS edge-stretch auditing (`auditClipDeformation`) with optional `autoDampOnStretch`.

## Usage

```js
import * as xb from 'xrblocks';
import {
  AutoRigPipeline,
  NanoBanana3DGenerator,
} from 'xrblocks/addons/generative3d/index.js';

const generator = new NanoBanana3DGenerator();
const obj = await generator.generate(xb.ai, 'a red ceramic dragon figurine', {
  onProgress: ({progress, message}) => console.log(progress, message),
});
viewer.setContent(obj.mesh);

// Iteratively edit the same object while keeping pose & alignment locked:
const edited = await generator.edit(
  xb.ai,
  obj,
  'turn it emerald green with gold wings and add a tiny golden crown'
);
obj.dispose();
viewer.setContent(edited.mesh);

// Online 100% client-side auto-rigging & animation:
const rigger = new AutoRigPipeline();
const rigged = await rigger.rig(xb.ai, edited.mesh, {
  renderer: xb.core.renderer.isWebGLRenderer ? xb.core.renderer : null,
  generatedResult: edited,
  topology: 'auto',
});
rigged.playClip();
viewer.setContent(rigged.rig.rootGroup);
// Inside your Script.update(): rigged.update(dt);

// Generate a custom looping animation from a text prompt with Gemini 4 Neon:
const motion = await rigged.generateMotion(
  'dramatic dragon roar rearing up with spread wings',
  {representation: 'auto', autoDampOnStretch: true}
);
if (motion.ok) {
  console.log(motion.clip.name, motion.representation, motion.metrics.audit);
}
```

## Demo

See [`demos/nano_banana_3d/`](../../../demos/nano_banana_3d/) for a voice-driven generation, iterative editing, and live auto-rigging demo using XR Blocks UI.
