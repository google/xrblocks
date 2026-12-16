# Simulator environments, objects, and world alignment

Read the branch table, then inspect [`../../../docs/docs/manual/Simulator.mdx`](../../../docs/docs/manual/Simulator.mdx)
and [`../../../src/xrblocks.ts`](../../../src/xrblocks.ts) before changing environment or scene code.

## Environment branches

| Need                              | Configuration                                                                                | Notes                                                                                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prebuilt room                     | Keep `options.simulator.environments` and set `activeEnvironmentIndex`                       | Built-in manifests align floors to `y = 0` and set `initialCameraPose` to `[0,1.2,0]`                                                                                           |
| Custom GLB room                   | Point `options.simulator.environments` to a manifest JSON or `data:application/json,...` URL | Supports `scenePath`, `position`, `quaternion`, `scale`, `scenePlanesPath`, `navMeshPath`, `locations`, `objects`, `lighting`                                                   |
| Empty or procedural room (no GLB) | Omit both `scenePath` and `videoPath` (e.g. `{"objects": []}` or inline `data:` manifest)    | Skips default CDN GLB downloads and built-in room/floor physics; add a procedural floor via `simulator.objects` with `physics: 'fixed'` for dynamic props or `handPhysics`      |
| VR mode (`enableVR()`)            | Call `options.enableVR()` before custom `environments` overrides                             | Sets `xrSessionMode = 'immersive-vr'` and replaces default `simulator.environments` (resetting `activeEnvironmentIndex = 0`) unless custom environments were already configured |
| Video background                  | Set `manifest.videoPath` instead of `scenePath`                                              | `scenePath` and `videoPath` are mutually exclusive; unknown manifest keys throw                                                                                                 |
| Runtime environment switch        | `await xb.core.simulator.setEnvironment(name, path, {resetCameraPose: true})`                | Default `resetCameraPose` is `false` (preserves current camera pose)                                                                                                            |

When embedding an inline `data:application/json,...` manifest URL, resolve relative asset URLs with `new URL('./asset.glb', document.baseURI).href`.

## `core.scene` vs `simulator.simulatorScene` vs `simulator.objects`

XR Blocks maintains two separate Three.js scenes in the simulator:

- **`xb.core.scene` (`xb.add(...)`)**: virtual application objects, UI, and scripts.
- **`xb.core.simulator.simulatorScene`**: the simulated physical environment.

Register simulated physical props or procedural room meshes through `xb.core.simulator.objects`:

- Accepts `assetPath` or runtime `object: THREE.Object3D` in `addObjects()`, plus `position`, `quaternion`, `scale`, `visible`, `detectObject`, `label`, `data`, and `physics` (`false | 'fixed' | 'dynamic'`).
- Mutate existing objects with `updateObjects()` (including `visible` and `data`), inspect with `get()`, and remove with `removeObjects()` / `clear()`.
- **Subsystem wiring and prerequisites for `simulator.objects`**:
  1. Synthetic depth and occlusion (`SimulatorDepth`, when `options.enableDepth()` or depth-based plane tracking is enabled).
  2. `xb.world.meshes` (`DetectedMesh`, with fixed Rapier colliders in `blendedWorld` when `options.physics.RAPIER` is also configured) when `options.world.enableMeshDetection()` is enabled.
  3. `SimulatorPhysics` bodies/colliders (requires **both** `options.physics.RAPIER` and `options.simulator.physics.enabled = true`, else `physics: 'fixed' | 'dynamic'` throws).
  4. Synthetic object detection when **both** `options.enableObjectDetection()` (`options.world.objects.enabled = true`) and `options.world.objects.simulatorOverride = true` are set.

**Gotchas**:

- Calling `simulatorScene.add(...)` directly only renders visuals and synthetic depth—it skips `SimulatorPhysics`, `world.meshes`, and `simulatorOverride` object detection.
- Without a `scenePath` GLB, `createRoomPhysics` is a no-op, so a procedural room has no floor collider unless you add a floor mesh via `simulator.objects` with `physics: 'fixed'`.
- `simulator.objects.addObjects()` throws before the initial environment commits; run it in `onSimulatorStarted()` or after `await xb.core.startSimulator()`.
- If `SimulatorPhysics` is enabled and a manifest supplies a `scenePath` GLB containing zero meshes, `Simulator.init()` throws.

## `LOCAL_FLOOR` (`y = 0`) alignment and camera height precedence

- WebXR defaults to `referenceSpaceType = 'local-floor'` (`y = 0` at the floor). XR Blocks performs **no** automatic bounding-box floor alignment on custom GLBs.
- For custom GLBs whose floor sits at `y_floor`, set `manifest.position = [0, -y_floor * scaleY, 0]`. For procedural rooms, place the floor top surface at `y = 0`.
- Startup (and `{resetCameraPose: true}`) camera position precedence:
  1. Explicit `options.simulator.initialCameraPosition` assignment or mutation.
  2. `manifest.initialCameraPose.position`.
  3. Default `{x: 0, y: 1.5, z: 0}`.
- Orientation uses `manifest.initialCameraPose.quaternion` (if set) or identity.
- Preserve override tracking when cloning options via `new xb.Options({simulator: existing})` or `new xb.SimulatorOptions(existing)`—never spread `{...options.simulator}`. Because `deepMerge` merges arrays by index, reassign `options.simulator.environments = existing.environments.map((env) => ({...env}))` afterward when `existing.environments` is shorter than `DEFAULT_ENVIRONMENTS` so trailing default entries are not retained.

## Plane tracking and day/night lighting

- **Plane tracking**: call `options.enablePlaneDetection()` and set `options.simulator.planeTracking` (`mode: 'auto' | 'hardcoded' | 'realistic'`, `updateIntervalMs`, `maxDepthMeters`, `maxTrackedPlanes`), `?simulatorPlaneTracking=<mode>`, or `await xb.core.simulator.setPlaneTrackingMode(mode)`. Note: `'realistic'` runs depth-based WebWorker tracking lazily without populating `xb.depth` unless `options.enableDepth()` is also enabled.
- **Day/night lighting**: declare `manifest.lighting: {kind: 'dayNight', nightScenePath, pairing: 'bake-crossfade-v1'}` alongside a GLB `scenePath`, and control at runtime via `preloadDayNight()`, `setDayNightEnabled(enabled)`, and `setTimeOfDay(t)` (`0` = day, `1` = night).
