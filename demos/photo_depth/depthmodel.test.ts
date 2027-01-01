import {describe, expect, it, vi} from 'vitest';

import {
  DEPTH_SIZE,
  inferDepth,
  letterboxParams,
  resolveOutputs,
} from './depthmodel.js';

const PLANE = DEPTH_SIZE * DEPTH_SIZE;

describe('letterboxParams', () => {
  it('contain-fits 16:9, portrait and square frames into 518x518', () => {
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
  it('returns the single 518x518 metric depth map', () => {
    const depth = new Float32Array(PLANE).fill(2);
    expect(resolveOutputs([depth]).depth).toBe(depth);
  });

  it('rejects unexpected output tensors', () => {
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
  it('runs the model with [1, 3, 518, 518] input and reports latency', async () => {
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
