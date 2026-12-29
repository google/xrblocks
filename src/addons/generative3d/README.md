# Generative 3D Addon (`xrblocks/addons/generative3d`)

Generates, iteratively edits, and **auto-rigs & animates** watertight, UV-baked Three.js 3D meshes 100% client-side in TypeScript/JavaScript using **Gemini Nano Banana 3** (`gemini-nano-banana-3`) and **Gemini Vision** (`gemini-4-neon`), running CPU mesh fusion and texture baking off the main thread in a zero-dependency Web Worker.

## Pipeline

1. **Multi-view map generation (Nano Banana 3)**:
   - **`two-pass` (default)**: Step 1 requests a `4:1` 2K transparent RGBA PNG albedo turnaround strip (`4096×1024`, i.e., `1024×1024` per angle across Front, Right, Back, Left). Step 2 generates pixel-locked `4:1` 2K linear depth and camera-space OpenGL normal strips in parallel.
   - **`single-pass`**: Requests all 4 angles × 3 maps in one `4:3` 2K PNG (`2336×1752`).
   - **Iterative editing (`generator.edit()`)**: Conditions Nano Banana 3 on the current turnaround strip to apply color, material, or geometry changes across all 4 views while locking pose and scale.
2. **Slicing & per-row depth calibration (`MultiViewSlicer`, `NormalDepthFusion`)**: Uses native alpha silhouettes (or depth + border flood-fill consensus), cross-registers tile bounds, anchors every horizontal depth slice to its orthogonal silhouette envelope, and refines surface detail with screened-Poisson normal integration.
3. **Off-main-thread volumetric fusion & UV atlas baking (`ReconstructionWorker`, `SurfaceNets`, `AtlasBaker`)**: Fuses 2D visual-hull distance transforms and depth carving into a 3D SDF, extracts a watertight Surface Nets mesh with small-island pruning and Taubin smoothing, and bakes a seamless 2×2 UV atlas (`map` + `ObjectSpaceNormalMap`) onto a standard `THREE.MeshStandardMaterial` (compatible with WebGL, WebGPU, depth occlusion, and glTF export).
4. **Online Auto-Rigging & X-Ray Skeleton (`AutoRigPipeline`, `MultiViewCalibration`, `SkeletonTriangulation`, `AutoSkinner`, `GroundContact`, `SkeletonOverlay`)**:
   - **Multi-view calibration**: Captures calibrated offscreen `THREE.WebGLRenderer` perspective views (including elevated 3/4 views for winged/quadruped/radial creatures) OR reuses `NanoBanana3DGenerator`'s 4 orthographic turnaround tiles directly with zero GPU re-render.
   - **2D→3D arbitrary-topology skeleton estimation & BVH refinement**: Discovers arbitrary creature topologies dynamically (humanoids, winged quadrupeds, limbless axial swimmers with fins, 6-legged radial arthropods, radial soft-tentacle cephalopods) or accepts canonical presets, regresses 2D keypoints across views via `gemini-4-neon`, triangulates with pairwise parallax consensus + Huber LM + automatic L/R swap & symmetry checks, and snaps every joint inside the mesh volume using a pure-TS AABB BVH.
   - **Unified Cleft-Dirichlet geodesic-Laplacian auto-skinning (`autoSkinMesh`)**: Welds UV-split seam vertices so seams never tear, discovers radiating appendage branches and detached shells automatically, runs one unified Branch-Safe Cleft-Dirichlet Harmonic Laplacian solver (`computeUnifiedSkinWeights`) eliminating both cross-branch bleed and webbed-valley L1 cliffs across humanoids and arbitrary creatures, optionally locks humanoid heads/glasses rigidly onto `head` (`applyRigidHeadCap`), normalizes top-4 WebGL/glTF skin weights, and automatically adapts `THREE.ObjectSpaceNormalMap` materials for skeletal deformation.
   - **Live X-Ray overlay & multi-contact ground solver**: Provides a toggleable 3D X-Ray skeleton overlay (`createXRaySkeletonOverlay`) locked in local bone space plus a pure-TS bind-space LBS multi-contact ground solver (`enforceClipGroundContact`) preventing both floor clipping and floating back legs.
5. **Prompt-Driven Motion Synthesis & Helium Motion Ideas (`MotionDescriptor`, `MotionCompiler`, `MotionGenerator`, `generateMotion`, `suggestMotionIdea`, `rigged.generateMotion`)**:
   - Synthesizes arbitrary looping `THREE.AnimationClip`s from natural-language motion prompts across any discovered bone structure (e.g., _"cheerful walk"_, _"dramatic dragon roar rearing up with spread wings"_, _"stealthy quadruped prowl"_, _"smooth underwater S-wave swim"_, _"alternating tripod spider skitter"_, _"undulating radial tentacle swim"_) conditioned on the immutable bind-pose rig descriptor and up to 2 cached reference views — routing through `xb.AI` (`@google/genai` Interactions API with `store: false`) with zero hardcoded animation generators.
   - **Low-latency Gemini Helium idea suggestions (`suggestMotionIdea` / `rigged.suggestMotionIdea`)**: Uses `gemini-helium` with `thinkingLevel: 'minimal'` to suggest fresh, anatomy-specific motion prompts while avoiding `previousIdeas`, with graceful topology-preset fallback offline or on timeout.
   - **Automatic representation routing (`representation: 'auto'`)**: Routes asymmetric, staged, or theatrical actions to **Sparse Keyframes + cyclic Shoemake SQUAD** (`'keyframes'`), and routes continuous cyclic locomotion/flight/swimming/ambient loops to **Parametric Harmonic & Traveling Waves** (`'harmonic'`, ~3× smaller output, exact $C^\infty$ periodicity).
   - **Anatomical, LBS & multi-contact ground guardrails**: Drops unknown bones, enforces per-chain physiological limits and cumulative serial-chain bend budgets, preserves exact `phase=0 === phase=1` loop closure with zero quaternion hemisphere flips, levels front-vs-back stance paws and lifts dipping tails via `enforceClipGroundContact` (`groundContact: 'auto' | 'plant' | 'clamp' | 'none'`), and supports optional XR-scale-invariant LBS edge-stretch auditing (`auditClipDeformation`) with `autoDampOnStretch`.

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
