import * as THREE from 'three';
import {describe, expect, it} from 'vitest';

import {
  acquireStylizedHandGeometries,
  computeSmoothNormals,
  computeWristFadeAttribute,
  getStylizedHandGeometries,
} from './HandMeshGeometry';

function createSplitSeamGeometry(): THREE.BufferGeometry {
  // Two coincident vertices at (0, 0, 0) with orthogonal normals (UV seam).
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, -0.05], 3)
  );
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, -1], 3)
  );
  return geometry;
}

function createWristSkeleton(): THREE.Skeleton {
  const wrist = new THREE.Bone();
  wrist.name = 'wrist';
  wrist.position.set(0, 0, 0);

  const metacarpal = new THREE.Bone();
  metacarpal.name = 'middle-finger-metacarpal';
  metacarpal.position.set(0, 0, -0.08);
  wrist.add(metacarpal);
  wrist.updateMatrixWorld(true);

  const boneInverses = [
    wrist.matrixWorld.clone().invert(),
    metacarpal.matrixWorld.clone().invert(),
  ];
  return new THREE.Skeleton([wrist, metacarpal], boneInverses);
}

describe('HandMeshGeometry', () => {
  it('welds normals for coincident seam vertices without mutating source geometry', () => {
    const source = createSplitSeamGeometry();
    const smooth = computeSmoothNormals(source);

    const invSqrt2 = Math.SQRT1_2;
    expect(smooth.getX(0)).toBeCloseTo(invSqrt2, 5);
    expect(smooth.getY(0)).toBeCloseTo(invSqrt2, 5);
    expect(smooth.getZ(0)).toBeCloseTo(0, 5);
    expect(smooth.getX(1)).toBeCloseTo(invSqrt2, 5);
    expect(smooth.getY(1)).toBeCloseTo(invSqrt2, 5);

    // Original source normals remain untouched.
    const originalNormal = source.getAttribute('normal');
    expect(originalNormal.getX(0)).toBe(1);
    expect(originalNormal.getY(1)).toBe(1);

    source.dispose();
  });

  it('computes a smooth [0, 1] wrist fade from the cuff edge toward the palm', () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          0,
          0,
          0.02, // Rear wrist cuff edge (minProj = -0.02)
          0,
          0,
          0.005, // Halfway through 0.03m fade
          0,
          0,
          -0.05, // Palm (well past fade distance)
        ],
        3
      )
    );
    const skeleton = createWristSkeleton();
    const fade = computeWristFadeAttribute(
      geometry,
      skeleton,
      new THREE.Matrix4(),
      0.03
    );

    expect(fade.getX(0)).toBeCloseTo(0, 5);
    expect(fade.getX(1)).toBeCloseTo(0.5, 5);
    expect(fade.getX(2)).toBeCloseTo(1, 5);

    geometry.dispose();
  });

  it('shares vertex buffers across cached stylized geometry views', () => {
    const source = createSplitSeamGeometry();
    const skeleton = createWristSkeleton();

    const first = getStylizedHandGeometries(
      source,
      skeleton,
      new THREE.Matrix4(),
      0.03
    );
    const second = getStylizedHandGeometries(
      source,
      skeleton,
      new THREE.Matrix4(),
      0.03
    );

    expect(second).toBe(first);
    expect(first.infillGeometry.getAttribute('position')).toBe(
      source.getAttribute('position')
    );
    expect(first.outlineGeometry.getAttribute('position')).toBe(
      source.getAttribute('position')
    );
    expect(first.outlineGeometry.getAttribute('normal')).not.toBe(
      source.getAttribute('normal')
    );
    expect(first.infillGeometry.getAttribute('aWristFade')).toBeDefined();
    expect(first.outlineGeometry.getAttribute('aWristFade')).toBe(
      first.infillGeometry.getAttribute('aWristFade')
    );

    let infillDisposed = false;
    let outlineDisposed = false;
    first.infillGeometry.addEventListener('dispose', () => {
      infillDisposed = true;
    });
    first.outlineGeometry.addEventListener('dispose', () => {
      outlineDisposed = true;
    });

    source.dispose();
    expect(infillDisposed).toBe(true);
    expect(outlineDisposed).toBe(true);
  });

  it('ref-counts acquired views and strips source-owned attributes before disposing derived buffers', () => {
    const source = createSplitSeamGeometry();
    source.setIndex([0, 1, 2]);
    const skeleton = createWristSkeleton();

    const first = acquireStylizedHandGeometries(
      source,
      skeleton,
      new THREE.Matrix4(),
      0.03
    );
    const second = acquireStylizedHandGeometries(
      source,
      skeleton,
      new THREE.Matrix4(),
      0.03
    );
    expect(second.infillGeometry).toBe(first.infillGeometry);
    expect(second.outlineGeometry).toBe(first.outlineGeometry);

    const disposedInfillAttrs: string[][] = [];
    const disposedOutlineAttrs: string[][] = [];
    first.infillGeometry.addEventListener('dispose', () => {
      disposedInfillAttrs.push(Object.keys(first.infillGeometry.attributes));
      expect(first.infillGeometry.getIndex()).toBeNull();
    });
    first.outlineGeometry.addEventListener('dispose', () => {
      disposedOutlineAttrs.push(Object.keys(first.outlineGeometry.attributes));
      expect(first.outlineGeometry.getIndex()).toBeNull();
    });

    // Releasing one of two holders keeps the shared views alive.
    first.release();
    expect(disposedInfillAttrs).toHaveLength(0);
    expect(disposedOutlineAttrs).toHaveLength(0);

    // Releasing the final holder disposes only derived views and newly
    // allocated attributes without detaching/deleting source-owned buffers.
    second.release();
    expect(disposedInfillAttrs).toEqual([['aWristFade']]);
    expect(disposedOutlineAttrs).toEqual([['normal']]);
    expect(source.getAttribute('position')).toBeDefined();
    expect(source.getIndex()).not.toBeNull();

    source.dispose();
  });
});
