import * as THREE from 'three';
import {describe, expect, it} from 'vitest';

import {RendererHolder} from '../../core/RendererTypes';
import {HitRegistry} from '../../interaction/HitRegistry';
import {WorldOptions} from '../WorldOptions';
import {PlaneDetector} from './PlaneDetector';
import type {SimulatorPlane} from './SimulatorPlane';

function createDetector(showDebugVisualizations = false): PlaneDetector {
  const detector = new PlaneDetector();
  const options = new WorldOptions().enablePlaneDetection();
  options.planes.showDebugVisualizations = showDebugVisualizations;
  detector.init({
    options,
    rendererHolder: new RendererHolder({
      xr: {getReferenceSpace: () => ({}) as XRReferenceSpace},
    } as never),
  });
  return detector;
}

function createWallFrame(
  xrPlane: XRPlane,
  position: THREE.Vector3,
  quaternion: THREE.Quaternion
): XRFrame {
  return {
    detectedPlanes: new Set([xrPlane]),
    getPose: () =>
      ({
        transform: {
          position,
          orientation: quaternion,
        },
      }) as unknown as XRPose,
  } as unknown as XRFrame;
}

describe('PlaneDetector raycasting and surface orientation', () => {
  it('raycasts WebXR wall planes from the +Y room-facing side without debug visualization and preserves polygon coordinates', () => {
    const detector = createDetector();
    try {
      // Wall at z = -2 whose planeSpace +Y normal faces +Z (into the room).
      // Asymmetric polygon in local (x, z) verifies z is not mirrored.
      const wallPosition = new THREE.Vector3(0, 1.5, -2);
      const wallQuaternion = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        Math.PI / 2
      );
      const xrPlane = {
        planeSpace: {} as XRSpace,
        orientation: 'vertical',
        semanticLabel: 'wall',
        lastChangedTime: 100,
        polygon: [
          {x: -1, y: 0, z: -0.2, w: 1},
          {x: 1, y: 0, z: -0.2, w: 1},
          {x: 1, y: 0, z: 1.0, w: 1},
          {x: -1, y: 0, z: 1.0, w: 1},
        ],
      } as unknown as XRPlane;

      detector.update(
        0,
        createWallFrame(xrPlane, wallPosition, wallQuaternion)
      );
      detector.updateMatrixWorld(true);

      const planes = detector.get('wall');
      expect(planes).toHaveLength(1);
      const wall = planes[0];

      // Local z = +0.8 maps to world y = 1.5 - 0.8 = 0.7 under +90deg X rotation.
      const frontRay = new THREE.Raycaster(
        new THREE.Vector3(0, 0.7, 0),
        new THREE.Vector3(0, 0, -1)
      );
      const frontHits = frontRay.intersectObject(wall, false);
      expect(frontHits).toHaveLength(1);
      expect(frontHits[0].point.z).toBeCloseTo(-2, 4);
      expect(frontHits[0].face?.normal.y).toBeCloseTo(1, 4);
      expect(frontHits[0].normal?.y).toBeCloseTo(1, 4);

      // Local z = -0.8 is outside the asymmetric polygon [-0.2, 1.0] (world y = 2.3).
      const outsideRay = new THREE.Raycaster(
        new THREE.Vector3(0, 2.3, 0),
        new THREE.Vector3(0, 0, -1)
      );
      expect(outsideRay.intersectObject(wall, false)).toHaveLength(0);

      // Back-side rays still hit (DoubleSide) for runtimes with inverted plane normals.
      const backRay = new THREE.Raycaster(
        new THREE.Vector3(0, 0.7, -4),
        new THREE.Vector3(0, 0, 1)
      );
      expect(backRay.intersectObject(wall, false)).toHaveLength(1);

      // Updating the plane polygon preserves +Y front normal and exact coordinates.
      (
        xrPlane as {lastChangedTime: number; polygon: DOMPointReadOnly[]}
      ).lastChangedTime = 200;
      (xrPlane as {polygon: unknown[]}).polygon = [
        {x: -1, y: 0, z: -1.0, w: 1},
        {x: 1, y: 0, z: -1.0, w: 1},
        {x: 1, y: 0, z: 0.2, w: 1},
        {x: -1, y: 0, z: 0.2, w: 1},
      ];
      detector.update(
        1,
        createWallFrame(xrPlane, wallPosition, wallQuaternion)
      );
      detector.updateMatrixWorld(true);

      const updatedHits = outsideRay.intersectObject(wall, false);
      expect(updatedHits).toHaveLength(1);
      expect(updatedHits[0].face?.normal.y).toBeCloseTo(1, 4);
    } finally {
      detector.dispose();
    }
  });

  it('raycasts simulator planes from the +Y normal side without debug visualization', () => {
    const detector = createDetector();
    try {
      const plane: SimulatorPlane = {
        type: 'horizontal',
        label: 'floor',
        area: 2,
        position: new THREE.Vector3(0, 0, 0),
        quaternion: new THREE.Quaternion(),
        polygon: [
          new THREE.Vector2(-1, 0),
          new THREE.Vector2(1, 0),
          new THREE.Vector2(1, 2),
          new THREE.Vector2(-1, 2),
        ],
        lastChangedTime: 1,
      };

      detector.setSimulatorPlanes([plane]);
      detector.updateMatrixWorld(true);

      const floor = detector.get('floor')[0];
      const hitRay = new THREE.Raycaster(
        new THREE.Vector3(0, 2, 1.5),
        new THREE.Vector3(0, -1, 0)
      );
      const hits = hitRay.intersectObject(floor, false);
      expect(hits).toHaveLength(1);
      expect(hits[0].face?.normal.y).toBeCloseTo(1, 4);
      expect(hits[0].normal?.y).toBeCloseTo(1, 4);

      const missRay = new THREE.Raycaster(
        new THREE.Vector3(0, 2, -1.5),
        new THREE.Vector3(0, -1, 0)
      );
      expect(missRay.intersectObject(floor, false)).toHaveLength(0);

      // Rebuilding simulator plane geometry keeps +Y front normal.
      plane.polygon = [
        new THREE.Vector2(-1, -2),
        new THREE.Vector2(1, -2),
        new THREE.Vector2(1, 0),
        new THREE.Vector2(-1, 0),
      ];
      plane.lastChangedTime = 2;
      detector.setSimulatorPlanes([plane]);
      detector.updateMatrixWorld(true);

      const rebuiltHits = missRay.intersectObject(floor, false);
      expect(rebuiltHits).toHaveLength(1);
      expect(rebuiltHits[0].face?.normal.y).toBeCloseTo(1, 4);
    } finally {
      detector.dispose();
    }
  });

  it('excludes non-debug planes from HitRegistry rays so they do not block virtual content', () => {
    const scene = new THREE.Scene();
    const detector = createDetector(false);
    const virtualTarget = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial()
    );
    virtualTarget.position.set(0, 1.5, -2.5);
    scene.add(detector, virtualTarget);

    try {
      const wallPosition = new THREE.Vector3(0, 1.5, -2);
      const wallQuaternion = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        Math.PI / 2
      );
      const xrPlane = {
        planeSpace: {} as XRSpace,
        orientation: 'vertical',
        semanticLabel: 'wall',
        lastChangedTime: 100,
        polygon: [
          {x: -1, y: 0, z: -1, w: 1},
          {x: 1, y: 0, z: -1, w: 1},
          {x: 1, y: 0, z: 1, w: 1},
          {x: -1, y: 0, z: 1, w: 1},
        ],
      } as unknown as XRPlane;

      detector.update(
        0,
        createWallFrame(xrPlane, wallPosition, wallQuaternion)
      );
      scene.updateMatrixWorld(true);

      const registry = new HitRegistry();
      const ray = new THREE.Ray(
        new THREE.Vector3(0.25, 1.5, 0),
        new THREE.Vector3(0, 0, -1)
      );
      const hits: THREE.Intersection[] = [];

      registry.raycast(scene, ray, hits);
      expect(hits).toHaveLength(1);
      expect(hits[0].object).toBe(virtualTarget);

      // Opting in via xb.pointerEvents = 'auto' allows HitRegistry to hit planes.
      detector.xb = {pointerEvents: 'auto'};
      registry.raycast(scene, ray, hits);
      expect(hits).toHaveLength(2);
      expect(hits[0].object).toBe(detector.get('wall')[0]);
      expect(hits[1].object).toBe(virtualTarget);
    } finally {
      virtualTarget.geometry.dispose();
      (virtualTarget.material as THREE.Material).dispose();
      detector.dispose();
    }
  });

  it('keeps debug-visualized planes hittable in HitRegistry', () => {
    const scene = new THREE.Scene();
    const detector = createDetector(true);
    scene.add(detector);

    try {
      const wallPosition = new THREE.Vector3(0, 1.5, -2);
      const wallQuaternion = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        Math.PI / 2
      );
      const xrPlane = {
        planeSpace: {} as XRSpace,
        orientation: 'vertical',
        semanticLabel: 'wall',
        lastChangedTime: 100,
        polygon: [
          {x: -1, y: 0, z: -1, w: 1},
          {x: 1, y: 0, z: -1, w: 1},
          {x: 1, y: 0, z: 1, w: 1},
          {x: -1, y: 0, z: 1, w: 1},
        ],
      } as unknown as XRPlane;

      detector.update(
        0,
        createWallFrame(xrPlane, wallPosition, wallQuaternion)
      );
      scene.updateMatrixWorld(true);

      const registry = new HitRegistry();
      const hits: THREE.Intersection[] = [];
      registry.raycast(
        scene,
        new THREE.Ray(
          new THREE.Vector3(0.25, 1.5, 0),
          new THREE.Vector3(0, 0, -1)
        ),
        hits
      );
      expect(hits).toHaveLength(1);
      expect(hits[0].object).toBe(detector.get('wall')[0]);
    } finally {
      detector.dispose();
    }
  });
});
