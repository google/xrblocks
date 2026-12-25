# 3D Object Generation with Nano Banana

Voice-driven 3D object generation, iterative editing, and **online client-side auto-rigging & animation** for XR Blocks powered by **Gemini Nano Banana 3** (`gemini-nano-banana-3`), **Gemini Vision** (`gemini-4-neon`), and [`xrblocks/addons/generative3d`](../../src/addons/generative3d/README.md).

## How it works

1. Tap **Speak** (or **Sample**) on the XR Blocks spatial UI card and describe an object.
2. **Two-pass 2K generation (default)**:
   - **Step 1**: Nano Banana 3 generates a `4:1` 2K transparent RGBA PNG turnaround strip (`4096×1024`, i.e., `1024×1024` per angle across Front, Right, Back, Left).
   - **Step 2**: Nano Banana 3 generates pixel-locked `4:1` 2K depth and camera-space OpenGL normal strips in parallel from that exact albedo strip.
3. **Off-main-thread Web Worker meshing & UV baking**: `xrblocks/addons/generative3d` runs volumetric visual-hull + depth/normal fusion, Surface Nets extraction, small-island pruning, and 1024×1024 2×2 UV atlas baking (`map` + `ObjectSpaceNormalMap`) inside a zero-dependency Web Worker.
4. **Iterative voice editing**: Tap **Edit** on any generated object to modify its colors, materials, or accessories by voice (e.g., _"turn it emerald green with gold wings and add a tiny golden crown"_) while locking pose and scale across all four views.
5. **Online Auto-Rigging & X-Ray Skeleton**: Tap **Auto-Rig** on any generated character or creature (humanoids, winged dragons, sharks, spiders, octopuses, etc.) to run 100% client-side multi-view calibration, Gemini dynamic topology discovery + 2D keypoint regression, Huber-LM 3D triangulation + pure-TS BVH interior snapping, and geodesic-Laplacian UV-seam-preserving skinning (`THREE.SkinnedMesh`) with a toggleable live 3D **X-Ray** skeleton overlay.
6. **Prompt-Driven Gemini 4 Neon Motions & Helium Idea Generator**: Once rigged, type any natural-language motion prompt — or tap **Idea** (`lightbulb`) to generate a fresh, creature-specific motion idea in ~2s via **Gemini 4 Helium** (`gemini-4-helium`, `MINIMAL` thinking, with offline topology-preset fallback) — and tap **Animate** to synthesize a custom seamless looping `THREE.AnimationClip` via `gemini-4-neon` with multi-contact ground-plane alignment, cross-fading smoothly directly onto the rigged `THREE.AnimationMixer` (with **Clip** switcher and **Play/Pause** controls).
7. The reconstructed (or rigged & animated) 3D mesh mounts on `xb.ModelViewer` so you can grab, move, rotate, and scale it.

## Running locally

```bash
npm run build
npm run serve
```

Open `http://127.0.0.1:8080/demos/nano_banana_3d/` in Chrome and enter a prototype Gemini API key (kept in page memory only — never ship API keys in production clients).

### Useful URL parameters

- `?mode=single-pass`: switch from the default two-pass workflow to a single `4:3` 2K image call.
- `?demo=vase` (or `torus`, `sphere`): run the full Web Worker reconstruction and UV baking pipeline offline without an API key.
- `?debug=1`: automatically expand the 4×3 sheet inspector inside the spatial UI card.
- `?formFactor=desktop`: launch straight into the desktop XR simulator.
