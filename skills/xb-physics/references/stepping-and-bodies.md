# Stepping, bodies, and cleanup

Read this reference when configuring `options.physics`, implementing
`initPhysics()` / `physicsStep()`, adding manual render-locked fixed stepping,
or handling collision events and disposal. Source contracts live in
[`../../../src/physics/Physics.ts`](../../../src/physics/Physics.ts),
[`../../../src/physics/PhysicsOptions.ts`](../../../src/physics/PhysicsOptions.ts),
and [`../../../src/physics/RapierTypes.ts`](../../../src/physics/RapierTypes.ts).

## Configure one engine-managed world

```ts
import RAPIER from '@dimforge/rapier3d-simd-compat';
import * as xb from 'xrblocks';

const options = new xb.Options();
options.physics.RAPIER = RAPIER;
options.physics.fps = 60; // Defaults to 45.
// options.physics.useEventQueue = true; // Enable for collision callbacks.
// options.physics.worldStep = false;    // Only for one manual stepping owner.
// options.depth = new xb.DepthOptions(xb.xrDepthMeshPhysicsOptions);

xb.add(new PhysicsGame());
await xb.init(options);
```

`physics.blendedWorld` is typed with the SDK's narrower `xb.RapierWorld`
interface. Keep `import type RAPIER from '@dimforge/rapier3d-simd-compat'` when
calling package-specific APIs such as `setLinvel`, `setAngvel`, `applyImpulse`,
`setNextKinematicTranslation`, or `ActiveEvents`.

## Default stepping (`options.physics.worldStep = true`)

XR Blocks steps `blendedWorld` at `1 / options.physics.fps` and calls
`override physicsStep()` on every script to sync visuals:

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
    // Build static floor/table/plane colliders and dynamic bodies here.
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

## Manual render-locked fixed stepping (`options.physics.worldStep = false`)

When a game needs stepping synchronized to `update()` (for example, fast
projectiles or tight stacking without timer drift), designate **exactly one
script** as the stepping owner. If two scripts copy this pattern, the shared
`blendedWorld` (including depth-mesh and simulator colliders) is stepped twice
per frame.

`options.physics.fps` still sets the `physicsStep()` hook interval and the
initial `blendedWorld.timestep` (`1 / fps`) that manual stepping overrides, so
set `options.physics.fps = 60` to match `FIXED_DT` when practical.

```ts
const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;
const MAX_SUBSTEPS = 4;

// Inside the single stepping-owner xb.Script:
private stepAccumulator = 0;

override update() {
  if (!this.world || !this.physics) return;

  // Script.update(_time?, _frame?) does not pass delta time; use xb.getDeltaTime().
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

## Colliders, events, and disposal

- **Half-extents:** `ColliderDesc.cuboid(hx, hy, hz)` uses half-extents—a
  `BoxGeometry(0.2, 0.2, 0.2)` matches `cuboid(0.1, 0.1, 0.1)`.
- **Fast projectiles:** Call `.setCcdEnabled(true)` on `RigidBodyDesc.dynamic()`
  so darts and balls do not tunnel through thin walls, boards, or tabletops.
- **Collision events:** Enable `options.physics.useEventQueue = true`, mark
  colliders with `.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)`, and
  call `physics.eventQueue.drainCollisionEvents((h1, h2, started) => ...)` in
  `physicsStep()` or right after `world.step(eventQueue)`.
- **Real-world surfaces:** Pair `options.physics.RAPIER = RAPIER` with
  `xb.xrDepthMeshPhysicsOptions` for depth collisions, or add fixed colliders
  to `blendedWorld` from detected `xb.world.planes`.
- **Disposal:** In `override dispose()`, remove each rigid body your script
  created (`blendedWorld.removeRigidBody(body)`—Rapier automatically removes
  its attached colliders, so do not call `removeCollider` on those handles
  afterward) plus any parentless colliders created without a body
  (`blendedWorld.removeCollider(collider, true)`). Dispose owned Three.js
  geometries and materials, clear references, and never call
  `blendedWorld.free()` or `eventQueue.free()`.
