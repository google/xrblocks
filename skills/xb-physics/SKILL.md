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

Use XR Blocks' engine-managed physics world (`options.physics.RAPIER`) so
virtual rigid bodies, real-world depth/scene colliders, and lifecycle disposal
share one `xb.core.physics.blendedWorld`.

Read [`../../docs/docs/manual/Physics.md`](../../docs/docs/manual/Physics.md)
and start from
[`../../templates/10_environment_physics/`](../../templates/10_environment_physics/)
for a minimal runnable setup.

## 1. Configure the engine-managed blended world

Supply one Rapier package (`@dimforge/rapier3d-simd-compat`) to
`options.physics.RAPIER` before `xb.init(options)`. There is no
`options.enablePhysics()` method.

```ts
import RAPIER from '@dimforge/rapier3d-simd-compat';
import * as xb from 'xrblocks';

const options = new xb.Options();
options.physics.RAPIER = RAPIER;
options.physics.fps = 60; // Defaults to 45.
// options.physics.useEventQueue = true; // Enable when draining collision events.
// options.physics.worldStep = false;    // Set false only if stepping manually in update().

// Optional: collide with reconstructed room depth geometry.
// options.depth = new xb.DepthOptions(xb.xrDepthMeshPhysicsOptions);

xb.add(new PhysicsGame());
await xb.init(options);
```

- **One Rapier world only:** Let XR Blocks run `RAPIER.init()`, create
  `xb.core.physics.blendedWorld`, and free it on shutdown. Do not call
  `RAPIER.init()` or `new RAPIER.World(...)` in application scripts.
- **One dependency graph:** Map `@dimforge/rapier3d-simd-compat` to the same
  version in JavaScript/TypeScript and in the browser import map or bundler
  config. Never mix two Rapier variants.
- **Concrete TypeScript types:** `physics.blendedWorld` is typed with the SDK's
  narrow `xb.RapierWorld` interface. Keep your concrete
  `import type RAPIER from '@dimforge/rapier3d-simd-compat'` when using
  package-specific methods such as `setLinvel`, `setAngvel`, `applyImpulse`,
  `setNextKinematicTranslation`, or `ActiveEvents`.

## 2. Initialize bodies in `initPhysics()` and guard stepping

Create static colliders (floor, table, target walls) and dynamic rigid bodies
inside `override initPhysics(physics: xb.Physics)`. Never assume physics is
ready before `initPhysics()` runs—scripts added dynamically initialize
asynchronously, and callbacks can fire before setup completes or after
`dispose()`.

### Default engine stepping (`options.physics.worldStep = true`)

XR Blocks steps `blendedWorld` on its fixed `1 / options.physics.fps` interval
and invokes `override physicsStep()` on every script to sync visuals:

```ts
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import * as THREE from 'three';
import * as xb from 'xrblocks';

export class PhysicsGame extends xb.Script {
  private physics: xb.Physics | null = null;
  private rapier: typeof RAPIER | null = null;
  private world: RAPIER.World | null = null;
  private bodies: Array<{body: RAPIER.RigidBody; mesh: THREE.Object3D}> = [];

  override initPhysics(physics: xb.Physics) {
    this.physics = physics;
    this.rapier = physics.RAPIER as unknown as typeof RAPIER;
    this.world = physics.blendedWorld as unknown as RAPIER.World;

    // Build static ground/table colliders and initial rigid bodies here.
  }

  override physicsStep() {
    if (!this.world) return;
    for (const item of this.bodies) {
      item.mesh.position.copy(item.body.translation());
      item.mesh.quaternion.copy(item.body.rotation());
    }
  }
}
```

### Frame-locked fixed stepping (`options.physics.worldStep = false`)

When a game needs stepping synchronized tightly to the render loop (for
projectiles, darts, pins, or stacking without timer drift), keep using the
engine-managed `blendedWorld` with `options.physics.worldStep = false` and step
it inside `override update()` with a bounded accumulator:

```ts
const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;
const MAX_SUBSTEPS = 4;

// Inside xb.Script:
private stepAccumulator = 0;

override update() {
  if (!this.world || !this.physics) return;

  // Script.update(_time?, _frame?) does not pass delta time; always use xb.getDeltaTime().
  const clampedDt = Math.min(Math.max(xb.getDeltaTime(), 0), MAX_FRAME_DT);
  this.stepAccumulator = Math.min(
    this.stepAccumulator + clampedDt,
    MAX_SUBSTEPS * FIXED_DT
  );

  while (this.stepAccumulator >= FIXED_DT) {
    this.world.timestep = FIXED_DT;
    this.world.step(
      this.physics.eventQueue as unknown as RAPIER.EventQueue | undefined
    );
    this.stepAccumulator -= FIXED_DT;
  }

  for (const item of this.bodies) {
    item.mesh.position.copy(item.body.translation());
    item.mesh.quaternion.copy(item.body.rotation());
  }
}
```

- **Guard `update()` and input callbacks:** Always check `if (!this.world) return;`
  at the top of `override update()`, `override physicsStep()`, and selection
  handlers.
- **Never treat `update()`'s first parameter as `dt`:** `Script.update`
  receives optional `(time, frame)` where `time` is a timestamp, not frame
  delta. Always read delta seconds with `xb.getDeltaTime()` and clamp spikes
  (`Math.min(dt, 0.05)`) so frame hitches or tab refocuses do not tunnel bodies
  through colliders.
- **Half-extents and CCD:** Rapier `ColliderDesc.cuboid(hx, hy, hz)` takes
  half-extents—`BoxGeometry(0.2, 0.2, 0.2)` matches `cuboid(0.1, 0.1, 0.1)`.
  Enable `.setCcdEnabled(true)` on fast projectiles (balls, darts) so they do
  not tunnel through thin walls, boards, or tabletops.
- **Zero per-frame allocations:** Pre-allocate scratch `THREE.Vector3` and
  `THREE.Quaternion` fields on the script instead of calling
  `new THREE.Vector3()` inside `update()`, `physicsStep()`, or `onSelecting()`.

## 3. Tactile throwing & impulse velocity

Track held objects **per interaction source** (`Map` keyed by `event.source` or
`event.source.controller`) so left and right hands hold and throw independently.

### Distinguish tracked hands from camera-anchored controllers

In desktop simulator **User mode**, `event.source.controller` is
`xb.core.input.mouseController` (`event.source.type === 'mouse'`), whose world
position is locked to `camera.position`—only its orientation changes to follow
the cursor ray. The same holds for `xb.core.input.gazeController` (`'gaze'`)
and `xb.core.input.gamepadController`.

Because a camera-anchored controller does not translate in 3D when the user
clicks or aims, sampling its world position into a throw velocity buffer yields
near-zero speed and drops projectiles at the user's feet. Branch explicitly on
whether the source is camera-anchored:

```ts
const SAMPLE_CAPACITY = 6;
const MAX_THROW_SPEED = 14;
const CAMERA_LAUNCH_SPEED = 7.5;
const CAMERA_LAUNCH_LIFT = 1.2;
const CAMERA_SPAWN_OFFSET = 0.32;

interface PoseSample {
  pos: THREE.Vector3;
  time: number;
}

interface HeldSlot {
  body: RAPIER.RigidBody;
  samples: PoseSample[];
  head: number;
  count: number;
  cameraAnchored: boolean;
}

private isCameraAnchoredSource(event: xb.SelectEvent): boolean {
  const {type, controller} = event.source;
  return (
    type === 'mouse' ||
    type === 'gaze' ||
    controller === xb.core.input.mouseController ||
    controller === xb.core.input.gazeController ||
    controller === xb.core.input.gamepadController
  );
}
```

- **Tracked hands & 6DoF controllers** (`!cameraAnchored` — XR hands, tracked
  controllers, Simulator **Hands** mode):
  1. Pre-allocate a ring buffer of 4–6 `{pos: new THREE.Vector3(), time: 0}`
     slots per held item.
  2. During `onSelectStart(event)` and `onSelecting(event)`, sample
     `event.source.controller.getWorldPosition(sample.pos)` and
     `xb.getElapsedTime()` into the ring buffer, and move a held rigid body
     kinematically (`setNextKinematicTranslation` / `setNextKinematicRotation`)
     so the dynamic solver does not fight the hand.
  3. On `onSelectEnd(event)`, compute release velocity from recent ring-buffer
     samples (spanning ~40–80 ms and skipping a stationary final frame caused
     by pinch-open jitter if needed), clamp length to `MAX_THROW_SPEED`, switch
     the body back to dynamic (or spawn a dynamic projectile body), and apply
     `body.setLinvel({x, y, z}, true)` (and optional `body.setAngvel(..., true)`).
- **Camera-anchored controllers** (`cameraAnchored` — Simulator **User** mode
  mouse, gaze, gamepad):
  1. Do **not** compute throw speed by differentiating `controller.position`.
  2. Read the aim direction from the controller's world quaternion into a
     pre-allocated vector (`tempDir.set(0, 0, -1).applyQuaternion(tempQuat)`),
     place/spawn the body at `controllerPos + tempDir * CAMERA_SPAWN_OFFSET` so
     it clears the camera near plane, and apply an explicit **initial launch
     velocity** along `tempDir` scaled by `CAMERA_LAUNCH_SPEED` (plus optional
     upward arc `CAMERA_LAUNCH_LIFT` for gravity, or hold-duration charge
     scaling) via `body.setLinvel(..., true)`.
- **Handle cancellation cleanly:** Inspect `event.reason` in `onSelectEnd`.
  Throw on `'released'` or `'released-outside'`. On `'source-lost'` or
  `'pointer-cancel'`, release without an erratic impulse (drop gently or reset).

```ts
// Pre-allocated scratch math objects on the Script:
private readonly tempPos = new THREE.Vector3();
private readonly tempQuat = new THREE.Quaternion();
private readonly tempDir = new THREE.Vector3();
private readonly tempVel = new THREE.Vector3();

private launchFromCameraController(
  controller: THREE.Object3D,
  body: RAPIER.RigidBody
) {
  controller.updateWorldMatrix(true, false);
  controller.getWorldPosition(this.tempPos);
  controller.getWorldQuaternion(this.tempQuat);
  this.tempDir.set(0, 0, -1).applyQuaternion(this.tempQuat).normalize();

  this.tempPos.addScaledVector(this.tempDir, CAMERA_SPAWN_OFFSET);
  this.tempVel
    .copy(this.tempDir)
    .multiplyScalar(CAMERA_LAUNCH_SPEED);
  this.tempVel.y += CAMERA_LAUNCH_LIFT;

  body.setTranslation(this.tempPos, true);
  body.setLinvel(this.tempVel, true);
}
```

## 4. Ownership, collision events, and cleanup

- **Do not mix `object.xb.manipulation` with a dynamic rigid body:** Automatic
  manipulation writes Three.js transforms directly and competes with Rapier.
  Either switch the body to kinematic while manipulated and restore dynamic on
  end, or disable `object.xb.manipulation` and drive grabs/throws through
  `onSelectStart` / `onSelecting` / `onSelectEnd`.
- **Collision events:** Set `options.physics.useEventQueue = true` before
  `xb.init(options)`, enable
  `.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)` on colliders that
  need notifications, and call
  `physics.eventQueue.drainCollisionEvents((h1, h2, started) => ...)` inside
  `physicsStep()` (or right after `world.step(eventQueue)`).
- **World surfaces:** Combine `options.physics.RAPIER = RAPIER` with
  `options.depth = new xb.DepthOptions(xb.xrDepthMeshPhysicsOptions)` for
  depth-mesh collisions, or add fixed colliders to `blendedWorld` from detected
  `xb.world.planes` surfaces.
- **Cap projectiles and clean up in `dispose()`:** Despawn out-of-bounds or
  excess projectiles by calling `blendedWorld.removeRigidBody(body)` and
  disposing their Three.js geometry/materials. In `override dispose()`, remove
  every rigid body and collider your script created, and clear references—never
  call `blendedWorld.free()` or `eventQueue.free()`, because XR Blocks owns and
  disposes the engine-managed world.

## 5. Verify in simulator and on device

1. Confirm `@dimforge/rapier3d-simd-compat` loads cleanly with zero import-map
   or WASM errors and only one Rapier world exists (`xb.core.physics.blendedWorld`).
2. Test **Simulator User mode** (`?formFactor=desktop`): clicking/releasing
   launches projectiles forward along the cursor ray with an explicit initial
   velocity rather than dropping at the camera.
3. Test **Simulator Hands mode** and a real XR headset: sweeping with either
   left or right hand samples release velocity smoothly, fast projectiles do
   not tunnel through thin surfaces, tab refocuses do not explode the
   simulation, and removing/disposing the script cleans up all owned bodies.
