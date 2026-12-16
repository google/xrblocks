# Simulator and XR handoff

Read this reference when the app must run in the desktop simulator, on an XR
device, or on both.

## Shared startup

Use `new xb.Options()` to keep `formFactor: 'auto'`. The simulator settings,
instructions, and hand-pose panels register automatically when Lit is available;
no simulator add-on import is required. Use `?formFactor=desktop` for an exact
simulator handoff URL. For custom simulator rooms, objects, `local-floor`
alignment, modes, or display optics, use `xb-configure-simulator`.

Put shared scene construction and state ownership in `init()` or a shared
application method. Position initial user-facing `UICard` roots, objects, or a
`THREE.Group` stage in eye-relative coordinates and attach
`new xb.PlaceInFront()` instead of hardcoding world heights (`y = 1.4` or `1.5`)
or static `xb.user.height`. `PlaceInFront` handles desktop fallback,
`onSimulatorStarted()`, and the first tracked `XRViewerPose` after
`onXRSessionStarted()` automatically. Keep `onSimulatorStarted()` and
`onXRSessionStarted()` for custom surface-specific transitions. See
[`../../../docs/docs/manual/Placement.md`](../../../docs/docs/manual/Placement.md)
and [`../../../templates/01_spatial_ui/`](../../../templates/01_spatial_ui/) for
the placement contract and executable pattern.

## Simulator evidence

State:

- exact URL and simulator mode;
- mouse, keyboard, controller, or simulated-hand action;
- visible affordance before the action;
- expected result and release state;
- which sensor values are synthetic.

Use `?xrAutomation=1` only when the automation preset and agent context are
required. Use `?debug=1` only when an in-page driver needs `window.xb` and
`window.xbReady`.

## XR evidence

Declare camera, microphone, geolocation, depth, and other permissions before
initialization. Preserve the normal Enter XR flow. Use `enableVR()` only for an
immersive VR application; the default immersive mode is AR.

Name the target browser and device, physical input, required room signal,
permission prompts, expected result, and device-only checks. A simulator pass
does not prove comfort, tracking quality, passthrough alignment, device
performance, or extended-session behavior.
