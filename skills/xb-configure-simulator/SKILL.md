---
name: xb-configure-simulator
description: Configure and customize the XR Blocks desktop simulator environment, objects, interaction modes, camera optics, and UI. Use when setting up custom or procedural simulator rooms, aligning rooms to local-floor (`y = 0`), adding simulated physical props, configuring simulator hands/navmesh/FOV/stereo/planes/day-night lighting, or preserving XR parity.
---

# Configure the desktop simulator

Build a **faithful simulator setup**: the right room geometry, floor alignment,
input mode, synthetic sensors, and clean XR parity without simulator-only leaks.

## 1. Define the simulator target and XR parity

State the required room geometry, virtual versus physical props, camera height
and optics, control mode, synthetic sensors, and UI visibility. Keep normal app
startup on `formFactor: 'auto'` unless desktop-only is requested, so the same
app still enters WebXR cleanly.

Read [`../../docs/docs/manual/Simulator.mdx`](../../docs/docs/manual/Simulator.mdx)
and start from
[`../../templates/14_simulator_setup/`](../../templates/14_simulator_setup/)
for an executable baseline.

Complete this step when every simulator requirement maps to an explicit option
or post-startup hook and no simulator-only assumption blocks real XR.

## 2. Select the room environment and object ownership

Read
[`references/environments-and-objects.md`](references/environments-and-objects.md).
Pick the narrowest environment branch before `xb.init(options)`:

- **Prebuilt room**: keep `options.simulator.environments` and choose
  `activeEnvironmentIndex`.
- **Custom GLB or video room**: point `options.simulator.environments` at a
  manifest JSON or inline `data:application/json,...` URL with resolved asset
  URLs.
- **Empty or procedural room**: omit both `scenePath` and `videoPath` (for
  example `{"objects": []}`) to skip default CDN GLB downloads; because no
  room collider is created without a GLB, add a procedural floor with
  `physics: 'fixed'` via `simulator.objects` when using dynamic props or
  `handPhysics`. Call `options.enableVR()` before custom environment overrides
  since it replaces default `simulator.environments` with an empty virtual room.

Keep application content in `xb.core.scene` (`xb.add()`). Add simulated physical
props and procedural room meshes through `xb.core.simulator.objects` rather than
`simulatorScene.add()`, so enabled depth, `world.meshes` (with
`options.world.enableMeshDetection()`), `SimulatorPhysics`, and synthetic
object detection (with `options.enableObjectDetection()` and
`simulatorOverride`) stay wired. Align custom GLB floors via
`manifest.position = [0, -y_floor * scaleY, 0]` and procedural floor tops at
`y = 0`, respecting `initialCameraPosition > manifest.initialCameraPose > 1.5`.

Complete this step when the room loads without unwanted assets, the floor sits
at `y = 0`, and virtual vs simulated physical objects have clear owners.

## 3. Configure modes, hands, navigation, and optics

Read [`references/modes-and-camera.md`](references/modes-and-camera.md). Select
the startup `defaultMode`, `defaultHand`, and `modeToggle.toggleOrder`, and
configure simulated hands (`SimulatorHandPose`, `reachDistance`, `reachAngle`,
`handPhysics`), `navMesh` (`enabled`, `eyeHeight`, `three-pathfinding` import
map), optics (`displayDiagonalFov`, `blendingMode: 'screen'`, `stereo.enabled`),
and UI visibility (`simulatorSettingsPanel`, `instructions`, `handPosePanel`,
`touchJoystick`, `twoFingerWalk`, or `enableAutomationMode()`).

Complete this step when the chosen interaction mode, hand constraints, optics,
and HUD visibility work together without fighting text inputs or custom render
targets.

## 4. Wire synthetic sensing and runtime updates cleanly

Configure `options.simulator.planeTracking` (`'auto' | 'hardcoded' | 'realistic'`),
`options.world.objects.simulatorOverride`, `options.enableDepth()`, and
`manifest.lighting` (`dayNight`) as needed before `xb.init(options)`.

Defer all `xb.core.simulator` runtime calls—`objects.addObjects()`,
`setEnvironment(..., {resetCameraPose})`, `setPlaneTrackingMode()`,
`setDayNightEnabled()`, `setTimeOfDay()`, `moveUser()`, and `hands.set*HandLerpPose()`—until
`onSimulatorStarted()` or after `await xb.core.startSimulator()`. Prefer
`xb.core.simulator.*` methods over dispatching `SimulatorEvents` when the
settings panel may be hidden. Use `new xb.PlaceInFront()` for user-facing app
content so initial pose adapts across simulator camera heights and headsets.

Complete this step when runtime mutations wait for simulator readiness, synthetic
sensors match the room, and user-facing app UI frames cleanly at any eye height.

## 5. Verify startup, interactions, and XR handoff

Start the app with exact simulator URLs (`?formFactor=desktop`,
`?xrAutomation=1`, `?debug=1`, `?simulatorPlaneTracking=realistic`), confirm
imports against [`../../src/xrblocks.ts`](../../src/xrblocks.ts), and check
console output, floor height, mode switching, physics/object wiring, and
`formFactor: 'auto'` behavior.

Finish when the configured room, controls, synthetic sensors, and cleanup run
cleanly in the simulator and preserve a working WebXR entry path.
