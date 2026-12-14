import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect: () => {}}), destination: {}};
  });
});

import {GEMINI_DEFAULT_IMAGE_MODEL, type AI} from 'xrblocks';

import {
  NanoBanana3DGenerator,
  createSyntheticMultiViewSheet,
  disposeReconstructionWorker,
  reconstructMultiViewMesh,
  reconstructMultiViewMeshAsync,
  type RgbaBuffer,
} from './index.js';

function splitSheetToTransparentStrips(sheet: RgbaBuffer) {
  const rowH = sheet.height / 3;
  const rowBytes = sheet.width * rowH * 4;
  const albedo = new Uint8ClampedArray(sheet.data.subarray(0, rowBytes));
  const depth = new Uint8ClampedArray(
    sheet.data.subarray(rowBytes, rowBytes * 2)
  );
  const normal = new Uint8ClampedArray(
    sheet.data.subarray(rowBytes * 2, rowBytes * 3)
  );
  for (let i = 0; i < sheet.width * rowH; i++) {
    if (depth[i * 4] < 8) albedo[i * 4 + 3] = 0;
  }
  return {
    albedo: {data: albedo, width: sheet.width, height: rowH},
    depth: {data: depth, width: sheet.width, height: rowH},
    normal: {data: normal, width: sheet.width, height: rowH},
  };
}

describe('generative3d', () => {
  it('reconstructs a UV-baked 3D mesh with accurate scale and clean disposal', () => {
    const sheet = createSyntheticMultiViewSheet({
      shape: 'sphere',
      tileSize: 96,
    });
    const result = reconstructMultiViewMesh(sheet, {
      voxelResolution: 40,
      workingSize: 80,
      textureSize: 96,
      atlasTileSize: 128,
      targetSize: 0.5,
    });

    expect(result.stats.triangles).toBeGreaterThan(800);
    expect(result.stats.atlasSize).toBe(256);
    expect(result.geometry.getAttribute('uv')).toBeDefined();
    expect(result.material.map).toBe(result.textures[0]);
    expect(result.material.normalMap).toBe(result.textures[1]);
    expect(result.material.normalMapType).toBe(THREE.ObjectSpaceNormalMap);

    const size = result.geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(Math.max(size.x, size.y, size.z)).toBeCloseTo(0.5, 2);

    const geoDispose = vi.spyOn(result.geometry, 'dispose');
    result.dispose();
    result.dispose();
    expect(geoDispose).toHaveBeenCalledOnce();
  });

  it('runs the default two-pass workflow and pose-locked iterative edit()', async () => {
    const strips = splitSheetToTransparentStrips(
      createSyntheticMultiViewSheet({shape: 'ceramic-vase', tileSize: 96})
    );
    const urls = [
      'data:image/png;base64,A1',
      'data:image/png;base64,D1',
      'data:image/png;base64,N1',
      'data:image/png;base64,A2',
      'data:image/png;base64,D2',
      'data:image/png;base64,N2',
    ];
    const generateSpy = vi.fn();
    for (const url of urls) generateSpy.mockResolvedValueOnce(url);
    const fakeAi = {
      isAvailable: () => true,
      generate: generateSpy,
    } as unknown as AI;

    const generator = new NanoBanana3DGenerator({
      decodeImage: async (url) =>
        url.includes('A')
          ? strips.albedo
          : url.includes('D')
            ? strips.depth
            : strips.normal,
    });

    const opts = {
      voxelResolution: 36,
      workingSize: 64,
      textureSize: 64,
      atlasTileSize: 128,
      useWorker: false,
    };
    const first = await generator.generate(
      fakeAi,
      'a red ceramic dragon',
      opts
    );
    expect(first.mode).toBe('two-pass');
    expect(first.stats.triangles).toBeGreaterThan(400);
    expect(generateSpy).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('a red ceramic dragon'),
      'image',
      expect.any(String),
      GEMINI_DEFAULT_IMAGE_MODEL,
      expect.objectContaining({
        aspectRatio: '4:1',
        mimeType: 'image/png',
        background: 'transparent',
      })
    );

    const edited = await generator.edit(
      fakeAi,
      first,
      'add a golden crown',
      opts
    );
    expect(generateSpy).toHaveBeenNthCalledWith(
      4,
      [urls[0], expect.stringContaining('add a golden crown')],
      'image',
      expect.any(String),
      GEMINI_DEFAULT_IMAGE_MODEL,
      expect.objectContaining({aspectRatio: '4:1', background: 'transparent'})
    );
    expect(edited.history).toEqual([
      'a red ceramic dragon',
      'add a golden crown',
    ]);
    first.dispose();
    edited.dispose();
  });

  it('aborts promptly when AbortSignal is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const generateSpy = vi.fn();
    const fakeAi = {
      isAvailable: () => true,
      generate: generateSpy,
    } as unknown as AI;
    const generator = new NanoBanana3DGenerator();
    await expect(
      generator.generate(fakeAi, 'a lantern', {signal: controller.signal})
    ).rejects.toMatchObject({name: 'AbortError'});
    expect(generateSpy).not.toHaveBeenCalled();
  });

  it('falls back to main thread on async worker error and terminates worker on abort', async () => {
    const sheet = createSyntheticMultiViewSheet({
      shape: 'sphere',
      tileSize: 64,
    });
    const opts = {
      voxelResolution: 28,
      workingSize: 48,
      textureSize: 64,
      atlasTileSize: 128,
    };
    interface FakeWorkerInstance {
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
    }
    const terminated: number[] = [];
    let workerInstance: FakeWorkerInstance | null = null;
    class FakeWorker {
      constructor() {
        const instance: FakeWorkerInstance = {
          onmessage: null,
          onerror: null,
          postMessage: vi.fn(),
          terminate: vi.fn(() => terminated.push(1)),
        };
        workerInstance = instance;
        return instance;
      }
    }
    const originalWorker = globalThis.Worker;
    vi.stubGlobal('Worker', FakeWorker);
    try {
      const controller = new AbortController();
      const aborted = reconstructMultiViewMeshAsync(sheet, {
        ...opts,
        signal: controller.signal,
      });
      controller.abort();
      await expect(aborted).rejects.toMatchObject({name: 'AbortError'});
      expect(terminated).toHaveLength(1);

      const fallbackPromise = reconstructMultiViewMeshAsync(sheet, opts);
      workerInstance!.onerror!(
        new ErrorEvent('error', {message: 'load failed'})
      );
      const meshResult = await fallbackPromise;
      expect(meshResult.stats.triangles).toBeGreaterThan(200);
      meshResult.dispose();
    } finally {
      disposeReconstructionWorker();
      vi.stubGlobal('Worker', originalWorker);
    }
  });
});
