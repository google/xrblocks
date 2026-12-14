# Generative 3D Addon (`xrblocks/addons/generative3d`)

Generates and iteratively edits watertight, UV-baked Three.js 3D meshes from 4-angle orthographic texture, depth, and normal maps produced by **Gemini Nano Banana 3** (`gemini-nano-banana-3`), running CPU mesh fusion and texture baking off the main thread in a zero-dependency Web Worker.

## Pipeline

1. **Multi-view map generation (Nano Banana 3)**:
   - **`two-pass` (default)**: Step 1 requests a `4:1` 2K transparent RGBA PNG albedo turnaround strip (`4096×1024`, i.e., `1024×1024` per angle across Front, Right, Back, Left). Step 2 generates pixel-locked `4:1` 2K linear depth and camera-space OpenGL normal strips in parallel.
   - **`single-pass`**: Requests all 4 angles × 3 maps in one `4:3` 2K PNG (`2336×1752`).
   - **Iterative editing (`generator.edit()`)**: Conditions Nano Banana 3 on the current turnaround strip to apply color, material, or geometry changes across all 4 views while locking pose and scale.
2. **Slicing & per-row depth calibration (`MultiViewSlicer`, `NormalDepthFusion`)**: Uses native alpha silhouettes (or depth + border flood-fill consensus), cross-registers tile bounds, anchors every horizontal depth slice to its orthogonal silhouette envelope, and refines surface detail with screened-Poisson normal integration.
3. **Off-main-thread volumetric fusion & UV atlas baking (`ReconstructionWorker`, `SurfaceNets`, `AtlasBaker`)**: Fuses 2D visual-hull distance transforms and depth carving into a 3D SDF, extracts a watertight Surface Nets mesh with small-island pruning and Taubin smoothing, and bakes a seamless 2×2 UV atlas (`map` + `ObjectSpaceNormalMap`) onto a standard `THREE.MeshStandardMaterial` (compatible with WebGL, WebGPU, depth occlusion, and glTF export).

## Usage

```js
import * as xb from 'xrblocks';
import {NanoBanana3DGenerator} from 'xrblocks/addons/generative3d/index.js';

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
```

## Demo

See [`demos/nano_banana_3d/`](../../../demos/nano_banana_3d/) for a simple voice-driven generation and editing demo using XR Blocks UI.
