# Simulator modes, hands, navigation, optics, and UI

Read this reference when configuring interaction modes, simulated hands, navmesh constraints, glasses display optics, Lit UI panels, or automation flags.

## Control modes and mode toggling

`xb.SimulatorMode` provides five modes (all five are instantiated by the runtime; there is no `allowedModes` filter):

- `SimulatorMode.USER` (`'User'`): WASD/QE movement, left-click select, right-drag camera look.
- `SimulatorMode.POSE` (`'Navigation'`): camera navigation plus visible hands for pose/gesture inspection.
- `SimulatorMode.CONTROLLER` (`'Hands'`): WASD/QE moves the active hand; `Shift + WASD/QE` moves the camera (unless `LeftShift` is claimed by `modeToggle`), `T` swaps hands, `Space` toggles pinch.
- `SimulatorMode.POINTER_LOCK` (`'PointerLock'`): first-person pointer lock on canvas click.
- `SimulatorMode.EDITOR` (`'Editor'`): scene editing mode used by editor addons.

Configure startup mode and cycling before `xb.init(options)`:

- `options.simulator.defaultMode` and `options.simulator.defaultHand` (`xb.Handedness.LEFT | RIGHT`).
- `options.simulator.modeToggle = {enabled: true, toggleKey, toggleOrder}` — restrict hotkey/gamepad mode cycling by customizing `toggleOrder`.
- Switch modes at runtime with `xb.core.simulator?.controls.setSimulatorMode(mode)`.

## Hands, poses, reach, and hand physics

- **Built-in poses**: `xb.SimulatorHandPose` (`NEUTRAL`, `RELAXED`, `PINCHING`, `FIST`, `THUMBS_UP`, `POINTING`, `ROCK`, `THUMBS_DOWN`, `VICTORY`), `xb.SIMULATOR_HAND_POSE_ROTATIONS`, and runtime `simulator.hands.setLeftHandLerpPose()` / `setRightHandLerpPose()`. Entering `PINCHING` dispatches `selectstart`; leaving dispatches `selectend`.
- **Custom rotations**: `setLeftHandRotations()` / `setRightHandRotations()` take XYZ Euler radians in anatomical joint conventions (see `Simulator.mdx`).
- **Reach and physical hands**: `leftHandOrigin`, `rightHandOrigin`, `reachDistance` (`{enabled, radius}`), `reachAngle` (`{enabled, angle}`), and `handPhysics` (`{enabled, radius, mass, contactOffset, friction, restitution}`).
- **Gotcha**: `handPhysics.enabled = true` requires both `options.physics.RAPIER` and `options.simulator.physics.enabled = true`.

## Navmesh navigation

- Enable with `options.simulator.navMesh.enabled = true` and optional `showDebugVisualizations = true`.
- `options.simulator.navMesh.eyeHeight` tracks initial camera height until explicitly assigned; navmesh movement clamps `(x, y, z)` to `manifest.navMeshPath` (no public procedural navmesh API exists).
- Runtime helpers: `xb.core.simulator.moveUser(position)`, `xb.core.simulator.findRandomUserPath()`, and `xb.core.simulator.userMovementConstrained`.
- CDN apps enabling navmeshes must map `three-pathfinding` in their import map (see `templates/14_simulator_setup/index.html`).

## Camera optics, stereo, and render targets

- **`displayDiagonalFov`**: numeric diagonal FOV in degrees (for example `51` or `70`), paired with `blendingMode: 'screen'` to approximate bright-on-dark optical see-through compositing.
- **`stereo.enabled`**: simulates left/right eye cameras (`1` and `2` keys toggle eye) for `showOnlyInLeftEye` / `showOnlyInRightEye`.
- **`renderToRenderTexture`**: defaults to `true` (composits through an offscreen render target; `false` renders directly after the simulator pass). Regardless of `renderToRenderTexture`, the simulator disables `renderer.autoClearColor` while active—save, enable, and restore `renderer.autoClearColor` around any custom app `renderer.render(...)` to an offscreen `WebGLRenderTarget`.
- **`deviceCamera.enabled`**: defaults to `true` (synthetic 512x512 simulator camera feed). Set `false` to pass through the host webcam.

## Lit UI panels, automation, and URL flags

- Lit panels register automatically when `lit` is available (no simulator add-on import needed): `simulatorSettingsPanel`, `instructions` (`enabled`, `showAutomatically`, `overlayEnabled`, `fadeInDelayMs`, `customInstructions`), `handPosePanel`, and `touchJoystick`. `twoFingerWalk` is a touch-gesture flag (`{enabled: true}`, toggled from `SimulatorSettingsPanel` and read by `SimulatorUserMode`), not a Lit panel.
- **Simulator events**: the root package exports 10 DOM events, none of which attach to `document` or `window`:
  - **Settings panel element**: `SetSimulatorEnvironmentEvent`, `SetSimulatorModeEvent`, `ShowSimulatorInstructionsEvent`, `SetSimulatorHandPhysicsEvent`, `SetSimulatorPlaneTrackingModeEvent`, `SetSimulatorDayNightEvent`, `SetSimulatorTimeOfDayEvent`, `SetSimulatorTouchJoystickEvent`, and `SetSimulatorTwoFingerWalkEvent`.
  - **Hand-pose panel element** (`SimulatorHands.setHandPosePanelElement()`): `SimulatorHandPoseChangeRequestEvent`.
  - Prefer `xb.core.simulator.*` methods whenever `simulatorSettingsPanel.enabled` or `handPosePanel.enabled` may be `false`.
- **Automation preset**: `options.enableAutomationMode()` defaults to `{hideSimulatorUi: true, defaultMode: SimulatorMode.POSE, defaultHand: Handedness.RIGHT, enableHands: true, enableCamera: true}` and sets `formFactor = 'desktop'`.
- **URL flags**: `?formFactor=desktop` (autostart simulator with UI), `?xrAutomation=1` (automation preset, starts in `POSE` mode), `?debug=1` (exposes `window.xb` and `window.xbReady`), `?simulatorPlaneTracking=auto|hardcoded|realistic`.
