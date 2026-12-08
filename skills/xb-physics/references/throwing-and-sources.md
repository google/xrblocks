# Throwing and input sources

Read this reference when implementing grab-and-throw projectiles, darts, balls,
or other impulse-driven interactions across XR hands, controllers, and the
desktop simulator.

## Tracked hands vs. camera-anchored controllers

In desktop simulator **User mode**, `event.source.controller` is
`xb.core.input.mouseController` (`event.source.type === 'mouse'`), whose world
position stays pinned to `camera.position` while only its quaternion rotates to
aim along the cursor ray. `xb.core.input.gazeController` (`'gaze'`) and
`xb.core.input.gamepadController` behave the same way.

Sampling `controller.getWorldPosition()` on a camera-anchored controller yields
near-zero velocity and drops projectiles at the user's feet. Branch explicitly
on whether the source is camera-anchored:

```ts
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

## Pre-allocated ring buffer for tracked hands & 6DoF controllers

Keep held state in a `Map` keyed by `event.source` (or
`event.source.controller`) so left and right hands hold and throw independently,
with zero `new THREE.Vector3()` allocations in `onSelecting()` or `update()`.

```ts
const SAMPLE_CAPACITY = 6;
const MAX_THROW_SPEED = 14;

interface PoseSample {
  pos: THREE.Vector3;
  time: number;
}

interface HeldSlot {
  body: RAPIER.RigidBody;
  samples: PoseSample[]; // Pre-allocate SAMPLE_CAPACITY entries once.
  head: number;
  count: number;
  cameraAnchored: boolean;
}
```

1. **On `onSelectStart(event)`:** Guard `if (!this.world) return;`, acquire or
   spawn the body, set it kinematic while held, reset the slot's ring buffer,
   and record the initial sample.
2. **On `onSelecting(event)`:** For tracked hands/controllers
   (`!slot.cameraAnchored`), write `controller.getWorldPosition(sample.pos)`
   and `xb.getElapsedTime()` into the next ring-buffer slot and drive the held
   body via `setNextKinematicTranslation` / `setNextKinematicRotation`.
3. **On `onSelectEnd(event)`:** Check `event.reason`:
   - On `'source-lost'` or `'pointer-cancel'`, release without a throw impulse
     (drop gently or reset).
   - On `'released'` or `'released-outside'`, compute velocity across recent
     ring-buffer samples (~40–80 ms window, skipping a stationary final sample
     if pinch-open jitter stalls the last frame), clamp speed to
     `MAX_THROW_SPEED`, switch the body back to dynamic (or spawn a dynamic
     projectile), and apply `body.setLinvel(this.tempVel, true)` plus optional
     `body.setAngvel(..., true)`.

## Initial launch velocity for camera-anchored controllers

For Simulator **User mode** (`mouseController`), gaze, or gamepad sources, skip
position-velocity sampling and launch along the controller's forward ray from a
short spawn offset (optionally scaling speed by hold duration):

```ts
const CAMERA_LAUNCH_SPEED = 7.5;
const CAMERA_LAUNCH_LIFT = 1.2;
const CAMERA_SPAWN_OFFSET = 0.32;

// Pre-allocated scratch objects on the Script:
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
  this.tempVel.copy(this.tempDir).multiplyScalar(CAMERA_LAUNCH_SPEED);
  this.tempVel.y += CAMERA_LAUNCH_LIFT;

  body.setTranslation(this.tempPos, true);
  body.setLinvel(this.tempVel, true);
}
```

## Ownership with automatic manipulation

Never let `object.xb.manipulation` and a dynamic Rapier rigid body write the
same Three.js mesh transform simultaneously. Either switch the body to
kinematic during manipulation and back to dynamic on end, or disable
`object.xb.manipulation` on throwable objects and handle grabs/throws directly
in `onSelectStart` / `onSelecting` / `onSelectEnd`.
