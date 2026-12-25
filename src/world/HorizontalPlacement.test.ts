import * as THREE from 'three';
import {expect, it, onTestFinished} from 'vitest';
import {WaitFrame} from '../core/components/WaitFrame';
import {UICard} from '../ui/components/UICard';
import {PlaneDetector} from './planes/PlaneDetector';
import {placeOnHorizontalSurface} from './HorizontalPlacement';

import {World} from './World';
import {WorldOptions} from './WorldOptions';

async function placementScene(width = 3, depth = 3) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.6;
  const world = new World();
  const timer = new THREE.Timer();
  const waitFrame = new WaitFrame();
  timer.update(0);
  await world.init({
    options: new WorldOptions().enablePlaneDetection(),
    camera,
    waitFrame,
    timer,
  });
  world.planes!.setSimulatorPlanes([
    {
      type: 'horizontal',
      label: 'table',
      area: width * depth,
      position: new THREE.Vector3(0, 0.7, -1.5),
      quaternion: new THREE.Quaternion(),
      polygon: [
        new THREE.Vector2(-width / 2, -depth / 2),
        new THREE.Vector2(width / 2, -depth / 2),
        new THREE.Vector2(width / 2, depth / 2),
        new THREE.Vector2(-width / 2, depth / 2),
      ],
    },
  ]);
  const parent = new THREE.Group();
  parent.position.set(4, 2, -3);
  parent.rotation.set(0.3, 0.7, 0);
  parent.scale.setScalar(2);
  scene.add(camera, world, parent);
  onTestFinished(() => {
    world.dispose();
    timer.dispose();
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) node.geometry.dispose();
    });
  });
  return {scene, world, camera, parent, plane: world.planes!.get()[0]};
}

it('places a hidden group in world space facing a parented camera without revealing it', async () => {
  const {scene, world, camera, parent, plane} = await placementScene();
  const rig = new THREE.Group();
  rig.rotation.y = Math.PI;
  rig.add(camera);
  scene.add(rig);
  plane.position.z = 0;
  const object = new THREE.Group();
  object.visible = false;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
  hidden.visible = false;
  const helper = hidden.clone();
  helper.visible = true;
  helper.userData.xrblocksPrivate = true;
  object.add(base, hidden, helper);
  parent.add(object);

  expect(await world.placeOnHorizontalSurface(object)).toBe(true);
  expect(object.visible).toBe(false);
  const position = object.getWorldPosition(new THREE.Vector3());
  expect(position.z).toBeGreaterThan(0);
  expect(Math.abs(position.z)).toBeLessThanOrEqual(1.5);
  expect(new THREE.Box3().setFromObject(base).min.y).toBeCloseTo(0.7);
  expect(object.getWorldDirection(new THREE.Vector3()).z).toBeCloseTo(-1);
});

it('rests the base flush on a slightly tilted tabletop', async () => {
  const {scene, world, plane} = await placementScene(0.4, 0.4);
  plane.rotation.x = 0.05;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  scene.add(box);
  expect(await world.placeOnHorizontalSurface(box)).toBe(true);
  const bottom = box.localToWorld(new THREE.Vector3(0, -0.1, 0));
  expect(plane.worldToLocal(bottom).y).toBeCloseTo(0, 6);
});

it('previews a copyable parent-local pose on a narrow rotated plane without moving the mesh', async () => {
  const width = 1.1;
  const depth = 0.25;
  const {world, parent, plane} = await placementScene(width, depth);
  world.rotation.y = Math.PI / 4;
  const object = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.2, 0.1));
  object.visible = false;
  object.position.set(1, 2, 3);
  object.rotation.y = 0.6;
  object.scale.set(2, 1, 1);
  parent.add(object);
  const original = object.quaternion.toArray();
  const result = world.findHorizontalPlacement(object);

  expect(object.position.toArray()).toEqual([1, 2, 3]);
  expect(object.quaternion.toArray()).toEqual(original);
  expect(object.scale.toArray()).toEqual([2, 1, 1]);
  expect(object.visible).toBe(false);
  if (!result.ok) throw new Error(result.reason);
  expect(result.plane).toBe(plane);
  object.position.copy(result.position);
  object.quaternion.copy(result.quaternion);
  object.updateWorldMatrix(true, false);
  const local = plane.matrixWorld.clone().invert().multiply(object.matrixWorld);
  object.geometry.computeBoundingBox();
  const bounds = object.geometry.boundingBox!.clone().applyMatrix4(local);
  expect(bounds.min.y).toBeCloseTo(0);
  expect(bounds.min.x).toBeGreaterThanOrEqual(-width / 2);
  expect(bounds.max.x).toBeLessThanOrEqual(width / 2);
  expect(bounds.min.z).toBeGreaterThanOrEqual(-depth / 2);
  expect(bounds.max.z).toBeLessThanOrEqual(depth / 2);
});

it('allows an exact fit with the model origin on the front edge', async () => {
  const {scene, world, plane} = await placementScene(1, 1);
  const geometry = new THREE.BoxGeometry(1, 0.2, 1);
  geometry.translate(0, 0, -0.5);
  const box = new THREE.Mesh(geometry);
  scene.add(box);
  const result = world.findHorizontalPlacement(box);
  if (!result.ok) throw new Error(result.reason);
  expect(result.position.z).toBeCloseTo(plane.position.z + 0.5);
});

it('requires full support for a preview but still allows overhang when placing', async () => {
  const {world, parent} = await placementScene(1, 1);
  const object = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.2, 0.7));
  parent.add(object);
  expect(world.findHorizontalPlacement(object)).toEqual({
    ok: false,
    reason: 'no-fit',
  });
  expect(await world.placeOnHorizontalSurface(object)).toBe(true);
});

it('rejects a tabletop notch that crosses an otherwise supported footprint', async () => {
  const {scene, world, plane} = await placementScene(1, 1);
  plane.simulatorPlane!.polygon.splice(
    3,
    0,
    new THREE.Vector2(0.3, 0.5),
    new THREE.Vector2(0.3, 0.3),
    new THREE.Vector2(0.2, 0.3),
    new THREE.Vector2(0.2, 0.5)
  );
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1));
  scene.add(box);
  expect(world.findHorizontalPlacement(box)).toEqual({
    ok: false,
    reason: 'no-fit',
  });
  plane.simulatorPlane!.polygon.splice(3, 4);
  expect(world.findHorizontalPlacement(box).ok).toBe(true);

  // Directly below the camera, the center is still the only exact fit.
  plane.position.z = 0;
  expect(world.findHorizontalPlacement(box).ok).toBe(true);
});

it('does not treat a vertical face of a table as a tabletop', async () => {
  const {scene, world, plane} = await placementScene();
  plane.orientation = 'vertical';
  plane.rotation.x = Math.PI / 2;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  scene.add(box);
  expect(world.findHorizontalPlacement(box)).toEqual({
    ok: false,
    reason: 'no-plane',
  });
});

it('checks clearance only at fitting poses and keeps searching past blocked ones', async () => {
  const {scene, world, parent} = await placementScene(2, 0.3);
  const object = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  parent.rotation.x = 0;
  parent.scale.set(1, 1.5, 1);
  parent.add(object);
  const obstacle = new THREE.Group();
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.04));
  obstacle.add(blocker);
  scene.add(obstacle);
  obstacle.position.set(0, 0.8, -1.5);
  const before = object.position.clone();
  expect(world.findHorizontalPlacement(object)).toEqual({
    ok: false,
    reason: 'blocked',
  });
  expect(object.position).toEqual(before);
  obstacle.position.x = 0.75;
  const result = world.findHorizontalPlacement(object);
  if (!result.ok) throw new Error(result.reason);
  object.position.copy(result.position);
  object.quaternion.copy(result.quaternion);
  const bounds = new THREE.Box3().setFromObject(object);
  expect(bounds.min.y).toBeCloseTo(0.7);
  expect(bounds.intersectsBox(new THREE.Box3().setFromObject(blocker))).toBe(
    false
  );
});

it('distinguishes missing planes, missing bounds and singular parents', async () => {
  const {world, parent} = await placementScene();
  const object = new THREE.Group();
  parent.add(object);
  expect(world.findHorizontalPlacement(object)).toEqual({
    ok: false,
    reason: 'no-bounds',
  });
  object.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1)));
  parent.scale.y = 0;
  expect(world.findHorizontalPlacement(object)).toEqual({
    ok: false,
    reason: 'no-fit',
  });
  world.planes!.setSimulatorPlanes([]);
  expect(world.findHorizontalPlacement(object)).toEqual({
    ok: false,
    reason: 'no-plane',
  });
});

it('retries changing obstacles and preserves the pose when placement times out', async () => {
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.6;
  const planes = new PlaneDetector();
  planes.setSimulatorPlanes([
    {
      type: 'horizontal',
      label: 'table',
      area: 9,
      position: new THREE.Vector3(0, 0.7, -1.5),
      quaternion: new THREE.Quaternion(),
      polygon: [
        new THREE.Vector2(-1.5, -1.5),
        new THREE.Vector2(1.5, -1.5),
        new THREE.Vector2(1.5, 1.5),
        new THREE.Vector2(-1.5, 1.5),
      ],
    },
  ]);
  const object = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  object.position.set(0, 2, 1);
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(8, 4, 8));
  blocker.position.set(0, 1, -1.5);
  scene.add(camera, planes, object, blocker);
  scene.updateMatrixWorld(true);
  const timer = new THREE.Timer(),
    frames = new WaitFrame();
  timer.update(0);
  const place = () =>
    placeOnHorizontalSurface(
      object,
      camera,
      scene,
      planes,
      undefined,
      frames,
      timer,
      {milliseconds: 500},
      9
    );
  let ancestor: THREE.Mesh | undefined;
  try {
    const original = object.position.clone();
    const failed = place();
    timer.update(600);
    frames.onFrame();
    expect(await failed).toBe(false);
    expect(object.position).toEqual(original);
    const retry = place();
    blocker.position.x = 10;
    blocker.updateMatrixWorld(true);
    frames.onFrame();
    expect(await retry).toBe(true);
    expect(
      new THREE.Box3()
        .setFromObject(object)
        .intersectsBox(new THREE.Box3().setFromObject(blocker))
    ).toBe(false);
    expect(object.position.y).toBeCloseTo(0.8);
    ancestor = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1));
    ancestor.add(object);
    scene.add(ancestor);
    scene.updateMatrixWorld(true);
    const beforeAncestorAttempt = object.position.clone();
    const blockedByParent = place();
    timer.update(1200);
    frames.onFrame();
    expect(await blockedByParent).toBe(false);
    expect(object.position).toEqual(beforeAncestorAttempt);
  } finally {
    ancestor?.geometry.dispose();
    planes.dispose();
    object.geometry.dispose();
    blocker.geometry.dispose();
    timer.dispose();
  }
});

it('places a scaled multi-mesh and custom-bounds hierarchy flush on the surface without obstacle overlap', async () => {
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.6;
  const planes = new PlaneDetector();
  planes.setSimulatorPlanes([
    {
      type: 'horizontal',
      label: 'table',
      area: 9,
      position: new THREE.Vector3(0, 0.7, -1.5),
      quaternion: new THREE.Quaternion(),
      polygon: [
        new THREE.Vector2(-1.5, -1.5),
        new THREE.Vector2(1.5, -1.5),
        new THREE.Vector2(1.5, 1.5),
        new THREE.Vector2(-1.5, 1.5),
      ],
    },
  ]);

  const blocker = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2, 0.8));
  blocker.position.set(0, 0.7, -1.5);

  const group = new THREE.Group();
  group.scale.set(1.2, 0.8, 1.5);
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  base.position.set(0, -0.25, 0);
  const customBounded = Object.assign(new THREE.Object3D(), {
    boundingBox: new THREE.Box3(
      new THREE.Vector3(-0.15, -0.05, -0.05),
      new THREE.Vector3(0.15, 0.3, 0.05)
    ),
  });
  group.add(base, customBounded);
  scene.add(camera, planes, blocker, group);
  scene.updateMatrixWorld(true);

  const timer = new THREE.Timer(),
    frames = new WaitFrame();
  timer.update(0);
  try {
    expect(
      await placeOnHorizontalSurface(
        group,
        camera,
        scene,
        planes,
        undefined,
        frames,
        timer,
        {milliseconds: 500},
        9
      )
    ).toBe(true);

    const placedBounds = new THREE.Box3().setFromObject(group);
    const blockerBounds = new THREE.Box3().setFromObject(blocker);
    // Base mesh min local y is -0.35; scaled by group.scale.y (0.8) -> -0.28 below group.position.y
    expect(placedBounds.min.y).toBeCloseTo(0.7, 5);
    expect(placedBounds.intersectsBox(blockerBounds)).toBe(false);
  } finally {
    planes.dispose();
    base.geometry.dispose();
    blocker.geometry.dispose();
    timer.dispose();
  }
});

it('throttles unchanged retries until the retry interval elapses unless an XRPlane updates', async () => {
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera();
  camera.position.y = 1.6;
  const planes = new PlaneDetector();
  planes.setSimulatorPlanes([
    {
      type: 'horizontal',
      label: 'table',
      area: 9,
      position: new THREE.Vector3(0, 0.7, -1.5),
      quaternion: new THREE.Quaternion(),
      polygon: [
        new THREE.Vector2(-1.5, -1.5),
        new THREE.Vector2(1.5, -1.5),
        new THREE.Vector2(1.5, 1.5),
        new THREE.Vector2(-1.5, 1.5),
      ],
    },
  ]);

  const object = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2));
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(8, 4, 8));
  blocker.position.set(0, 1, -1.5);
  scene.add(camera, planes, object, blocker);
  scene.updateMatrixWorld(true);

  const timer = new THREE.Timer(),
    frames = new WaitFrame();
  timer.update(0);
  try {
    let resolved = false;
    const throttled = placeOnHorizontalSurface(
      object,
      camera,
      scene,
      planes,
      undefined,
      frames,
      timer,
      {milliseconds: 1000},
      9
    ).then((ok) => {
      resolved = true;
      return ok;
    });

    blocker.position.x = 10;
    blocker.updateMatrixWorld(true);

    for (const ms of [50, 100, 150, 200]) {
      timer.update(ms);
      frames.onFrame();
      await Promise.resolve();
      await Promise.resolve();
      expect(resolved).toBe(false);
    }

    timer.update(250);
    frames.onFrame();
    expect(await throttled).toBe(true);

    // Block again and verify an XRPlane lastChangedTime update wakes on the very next 14ms frame.
    blocker.position.x = 0;
    blocker.updateMatrixWorld(true);
    const detectedPlane = planes.get()[0];
    const xrPlane = {
      lastChangedTime: 100,
      polygon: [
        {x: -1.5, y: 0, z: -1.5},
        {x: 1.5, y: 0, z: -1.5},
        {x: 1.5, y: 0, z: 1.5},
        {x: -1.5, y: 0, z: 1.5},
      ],
    };
    detectedPlane.xrPlane = xrPlane as unknown as XRPlane;
    detectedPlane.simulatorPlane = undefined;

    const planeWake = placeOnHorizontalSurface(
      object,
      camera,
      scene,
      planes,
      undefined,
      frames,
      timer,
      {milliseconds: 1000},
      9
    );
    blocker.position.x = 10;
    blocker.updateMatrixWorld(true);
    xrPlane.lastChangedTime = 114;
    timer.update(264);
    frames.onFrame();
    expect(await planeWake).toBe(true);
  } finally {
    planes.dispose();
    object.geometry.dispose();
    blocker.geometry.dispose();
    timer.dispose();
  }
});

it('measures a hidden card from its physical size and anchor before rendering', async () => {
  const {scene, world, plane} = await placementScene(0.4, 0.4);
  const height = 0.12;
  const card = new UICard({
    size: {width: 0.3, height},
    anchorY: 'top',
  });
  card.visible = false;
  scene.add(card);
  const preview = world.findHorizontalPlacement(card);
  if (!preview.ok) throw new Error(preview.reason);
  expect(preview.position.y).toBeCloseTo(plane.position.y + height);
  expect(await world.placeOnHorizontalSurface(card)).toBe(true);
  expect(card.position.y).toBeCloseTo(plane.position.y + height);
  expect(card.visible).toBe(false);
});
