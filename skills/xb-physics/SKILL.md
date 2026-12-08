---
name: xb-physics
description: >-
  Add Rapier3D physics to an XR Blocks app using the engine-managed blended
  world (`options.physics.RAPIER`). Use for projectiles, throwing, stacking
  blocks, pins, tabletop balls, or real-world depth/surface collisions. Covers
  `initPhysics()`, `physicsStep()`, fixed-step `update()` guards with
  `xb.getDeltaTime()`, CCD, ring-buffer hand throw velocity, camera-controller
  initial launch velocity for desktop simulator User mode, and cleanup.
---

# Add Rapier3D physics

Build **engine-managed physics behavior**: one shared Rapier3D blended world,
deterministic stepping, tactile throwing across hands and desktop simulator,
and leak-free body cleanup.

## 1. Write the physics contract

Name the dynamic bodies, static or real-world colliders, stepping mode, throw
or launch behavior for tracked hands versus desktop simulator, projectile cap,
and reset or disposal rules.

Read [`../../docs/docs/manual/Physics.md`](../../docs/docs/manual/Physics.md)
and start from
[`../../templates/10_environment_physics/`](../../templates/10_environment_physics/)
for a minimal runnable setup.

Complete this step when every simulated object has one transform owner,
collider dimensions, launch or force rule, and despawn path.

## 2. Configure one engine-managed blended world

Assign `@dimforge/rapier3d-simd-compat` to `options.physics.RAPIER` before
`xb.init(options)`. There is no `options.enablePhysics()`.

- Use only the engine-managed `xb.core.physics.blendedWorld`. Do not call
  `RAPIER.init()` or construct a second `new RAPIER.World(...)` in application
  scripts.
- Map `@dimforge/rapier3d-simd-compat` to one version across JavaScript,
  TypeScript, and the import map or bundler graph.
- Configure `options.physics.fps`, `options.physics.useEventQueue`,
  `options.physics.worldStep`, and optional room depth colliders
  (`xb.xrDepthMeshPhysicsOptions`) before `xb.init(options)`.

Complete this step when one Rapier package initializes through `xb.init()` and
every bare import resolves cleanly.

## 3. Select one stepping owner and build bodies

Read [`references/stepping-and-bodies.md`](references/stepping-and-bodies.md).
Create static colliders and dynamic bodies inside `override initPhysics(physics)`
and guard `update()`, `physicsStep()`, and input callbacks with
`if (!this.world) return;`.

- Default to `options.physics.worldStep = true` and copy `body.translation()`
  and `body.rotation()` onto Three.js meshes in `override physicsStep()`.
- Use `options.physics.worldStep = false` only when render-locked fixed
  substeps are required in `override update()` via `xb.getDeltaTime()` and a
  clamped accumulator (`clampedDt = Math.min(Math.max(dt, 0), 0.05)`).
  **Exactly one script** may call `world.step()`; if two scripts step it, the
  shared `blendedWorld` (including depth-mesh and simulator colliders) advances
  twice per frame. Note that `options.physics.fps` still sets the
  `physicsStep()` hook interval and initial `blendedWorld.timestep`.
- Use half-extents for `ColliderDesc.cuboid(hx, hy, hz)`, enable
  `.setCcdEnabled(true)` on fast projectiles, and pre-allocate scratch vectors
  instead of allocating inside `update()`, `physicsStep()`, or `onSelecting()`.

Complete this step when one stepping owner advances the simulation without
tunneling on frame hitches or tab refocuses.

## 4. Handle tactile throwing across hands and simulator

Read [`references/throwing-and-sources.md`](references/throwing-and-sources.md).
Track held objects per interaction source so left and right hands operate
independently, and never let `object.xb.manipulation` and a dynamic rigid body
write the same mesh transform simultaneously.

- **Tracked hands & 6DoF controllers** (XR hands, tracked controllers,
  Simulator **Hands** mode): sample controller world positions into a
  pre-allocated 4–6 sample ring buffer during `onSelecting(event)`, hold
  kinematically, and on `onSelectEnd(event)` clamp release velocity and apply
  `body.setLinvel(..., true)` (plus optional angular spin).
- **Camera-anchored controllers** (`mouse`, `gaze`, `mouseController`,
  `gazeController`, `gamepadController` — including Simulator **User** mode):
  the controller stays pinned to `camera.position`, so position sampling yields
  near-zero speed. Apply an explicit initial forward launch velocity along the
  controller aim ray from a short camera offset instead.
- Check `event.reason` on `onSelectEnd(event)` so `'source-lost'` and
  `'pointer-cancel'` release cleanly without erratic flings.

Complete this step when throwing works naturally in Simulator User mode,
Simulator Hands mode, and on a tracked XR headset.

## 5. Drain events, clean up, and verify

Drain `physics.eventQueue.drainCollisionEvents(...)` when `useEventQueue` is
enabled, and cap or despawn excess and out-of-bounds projectiles.

In `override dispose()`, remove every rigid body your script created with
`blendedWorld.removeRigidBody(body)` (Rapier removes attached colliders
automatically) plus any parentless colliders with
`blendedWorld.removeCollider(collider, true)`. Never call
`blendedWorld.free()` or `eventQueue.free()`, because XR Blocks owns the
engine-managed world.

Finish when WASM loads without console errors, Simulator User mode launches
projectiles forward cleanly, dual-hand XR throws sample release velocity
without tunneling, and disposal leaves no leaked bodies or handles.
