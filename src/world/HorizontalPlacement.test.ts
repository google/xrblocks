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

it('places a parented object at the point where a controller hits a surface', async () => {
  const {scene, world, parent} = await placementScene();
  parent.scale.set(1, 2, 3);
  const object = new THREE.Group();
  parent.add(object);
  const controller = new THREE.Group();
  controller.position.y = 1.6;
  controller.rotation.x = -Math.PI / 4;
  scene.add(controller);
  scene.updateMatrixWorld();

  expect(world.placeOnSurface(object, controller)).toBe(true);
  const position = object.getWorldPosition(new THREE.Vector3());
  expect(position.distanceTo(new THREE.Vector3(0, 0.7, -0.9))).toBeCloseTo(0);
  const up = object.localToWorld(new THREE.Vector3(0, 1, 0)).sub(position);
  expect(up.normalize().y).toBeCloseTo(1);
  const forward = object.getWorldDirection(new THREE.Vector3()).setY(0);
  expect(forward.normalize().z).toBeCloseTo(1);
});

it('keeps a finite position when the parent is scaled to zero', async () => {
  const {scene, world, parent} = await placementScene();
  parent.scale.setScalar(0);
  const object = new THREE.Group();
  parent.add(object);
  const controller = new THREE.Group();
  controller.position.y = 1.6;
  controller.rotation.x = -Math.PI / 4;
  scene.add(controller);
  scene.updateMatrixWorld();

  expect(world.placeOnSurface(object, controller)).toBe(true);
  expect(Number.isFinite(object.position.lengthSq())).toBe(true);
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
  expect(await world.placeOnHorizontalSurface(card)).toBe(true);
  expect(card.position.y).toBeCloseTo(plane.position.y + height);
  expect(card.visible).toBe(false);
});
