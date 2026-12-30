import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';

import {
  DEPTH_SIZE,
  buildCloud,
  disposeCloud,
  inferDepth,
  letterboxParams,
  resolveOutputs,
} from './depth.js';

const PLANE = DEPTH_SIZE * DEPTH_SIZE;

describe('letterboxParams', () => {
  it('contain-fits landscape, portrait and square photos into 518x518', () => {
    expect(letterboxParams(1280, 720)).toMatchObject({
      drawW: 518,
      drawH: 291,
      offX: 0,
      offY: 113,
    });
    expect(letterboxParams(720, 1280)).toMatchObject({
      drawW: 291,
      drawH: 518,
      offX: 113,
      offY: 0,
    });
    expect(letterboxParams(512, 512)).toMatchObject({
      drawW: 518,
      drawH: 518,
      offX: 0,
      offY: 0,
    });
  });
});

describe('resolveOutputs', () => {
  it('accepts a single 518x518 metric depth map', () => {
    const depth = new Float32Array(PLANE).fill(2);
    expect(resolveOutputs([depth]).depth).toBe(depth);
  });

  it('throws when the outputs do not match Depth Anything V2 Metric', () => {
    expect(() => resolveOutputs([])).toThrow('unexpected model outputs');
    expect(() => resolveOutputs([new Float32Array(10)])).toThrow(
      'unexpected model outputs'
    );
    expect(() =>
      resolveOutputs([new Float32Array(PLANE), new Float32Array(PLANE)])
    ).toThrow('unexpected model outputs');
  });
});

describe('inferDepth', () => {
  it('runs the model with the NCHW shape and reports latency', async () => {
    const depth = new Float32Array(PLANE).fill(1.5);
    const runModel = vi.fn().mockResolvedValue([depth]);
    const nchw = new Float32Array(3 * PLANE);
    const model = {};

    const result = await inferDepth(model, nchw, runModel);

    expect(runModel).toHaveBeenCalledWith(model, [
      {data: nchw, shape: [1, 3, DEPTH_SIZE, DEPTH_SIZE]},
    ]);
    expect(result.depth).toBe(depth);
    expect(result.elapsed).toBeGreaterThanOrEqual(0);
  });
});

describe('buildCloud', () => {
  /** A flat wall at `depth` metres filling the whole input. */
  function wall({depthValue = 2} = {}) {
    const depth = new Float32Array(PLANE).fill(depthValue);
    const rgba = new Uint8ClampedArray(PLANE * 4);
    const valid = new Uint8Array(PLANE).fill(1);
    for (let i = 0; i < PLANE; i++) {
      rgba[i * 4] = 255;
      rgba[i * 4 + 3] = 255;
    }
    return {depth, rgba, valid};
  }

  it('unprojects depth into three.js axes and scales extent to targetSize', () => {
    const {depth, rgba, valid} = wall({depthValue: 2});
    const cloud = buildCloud(depth, rgba, valid, {targetSize: 0.5});

    expect(cloud).toBeInstanceOf(THREE.Points);
    const box = cloud.geometry.boundingBox!;
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(0.5, 1);
    expect(size.y).toBeCloseTo(0.5, 1);
    // The wall sits in front of the capture camera: negative z.
    expect(box.max.z).toBeLessThan(0);
    const color = cloud.geometry.getAttribute('color');
    expect(color.getX(0)).toBe(1);
    expect(color.getY(0)).toBe(0);
    expect(cloud.userData.count).toBe(color.count);
    expect(cloud.material.size).toBeCloseTo(2.5 * (0.5 / DEPTH_SIZE));
  });

  it('drops non-positive, padded, rim and non-finite pixels', () => {
    const {depth, rgba, valid} = wall();
    const full = buildCloud(depth, rgba, valid).userData.count;

    // Zero out the left half; pad the bottom quarter; poison one pixel.
    for (let i = 0; i < PLANE; i++) {
      if (i % DEPTH_SIZE < DEPTH_SIZE / 2) depth[i] = 0;
      if (i >= (PLANE * 3) / 4) valid[i] = 0;
    }
    depth[DEPTH_SIZE * 100 + 300] = NaN;
    const trimmed = buildCloud(depth, rgba, valid).userData.count;

    expect(trimmed).toBeLessThan(full * 0.4);
    expect(trimmed).toBeGreaterThan(0);
  });

  it('does not take part in raycasts and throws when nothing is valid', () => {
    const {depth, rgba, valid} = wall();
    const cloud = buildCloud(depth, rgba, valid);
    const hits: THREE.Intersection[] = [];
    cloud.raycast(new THREE.Raycaster(), hits);
    expect(hits).toHaveLength(0);

    depth.fill(0);
    expect(() => buildCloud(depth, rgba, valid)).toThrow(
      'no valid depth points'
    );
  });

  it('trims the far background tail relative to the median depth', () => {
    const {depth, rgba, valid} = wall({depthValue: 2});
    // Push the top 10% of rows far away (a sky shell).
    for (let i = 0; i < PLANE * 0.1; i++) depth[i] = 50;
    const cloud = buildCloud(depth, rgba, valid, {targetSize: 1});
    const box = cloud.geometry.boundingBox!;
    const spanZ = box.max.z - box.min.z;
    // A flat wall: near-zero depth once the far shell is trimmed.
    expect(spanZ).toBeLessThan(0.01);
    expect(cloud.userData.medianDepth).toBeCloseTo(2);
  });

  it('disposeCloud releases geometry and material', () => {
    const {depth, rgba, valid} = wall();
    const cloud = buildCloud(depth, rgba, valid);
    const geometry = vi.spyOn(cloud.geometry, 'dispose');
    const material = vi.spyOn(cloud.material, 'dispose');
    disposeCloud(cloud);
    disposeCloud(null);
    expect(geometry).toHaveBeenCalled();
    expect(material).toHaveBeenCalled();
  });
});
