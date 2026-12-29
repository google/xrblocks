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
  reconstructMultiViewStrips,
  type RgbaBuffer,
} from './index.js';
import {sliceMultiViewStrips} from './MultiViewSlicer.js';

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

  it('preserves high aspect ratios (> 3:1 horizontal & vertical) with proportional workingSize & voxel boost while keeping <= 3:1 non-cubic meshes unchanged', () => {
    const createBoxStrips = (
      widthRatio: number,
      lengthRatio: number,
      tileSize = 256
    ) => {
      const w = tileSize * 4;
      const h = tileSize;
      const albedo = new Uint8ClampedArray(w * h * 4);
      const depth = new Uint8ClampedArray(w * h * 4);
      const normal = new Uint8ClampedArray(w * h * 4);
      // Fill depth/normal backgrounds opaque black / neutral flat.
      for (let i = 0; i < w * h; i++) {
        depth[i * 4 + 3] = 255;
        normal[i * 4] = 128;
        normal[i * 4 + 1] = 128;
        normal[i * 4 + 2] = 255;
        normal[i * 4 + 3] = 255;
      }
      const cols: Array<{col: number; aspect: number}> = [
        {col: 0, aspect: widthRatio}, // Front (X / Y)
        {col: 1, aspect: lengthRatio}, // Right (Z / Y)
        {col: 2, aspect: widthRatio}, // Back (X / Y)
        {col: 3, aspect: lengthRatio}, // Left (Z / Y)
      ];
      for (const {col, aspect} of cols) {
        const maxSpan = Math.round(tileSize * 0.88);
        const boxW =
          aspect >= 1 ? maxSpan : Math.max(8, Math.round(maxSpan * aspect));
        const boxH =
          aspect >= 1 ? Math.max(8, Math.round(maxSpan / aspect)) : maxSpan;
        const x0 = col * tileSize + Math.floor((tileSize - boxW) * 0.5);
        const y0 = Math.floor((tileSize - boxH) * 0.5);
        for (let y = y0; y < y0 + boxH; y++) {
          for (let x = x0; x < x0 + boxW; x++) {
            const idx = (y * w + x) * 4;
            albedo[idx] = 62;
            albedo[idx + 1] = 126;
            albedo[idx + 2] = 68;
            albedo[idx + 3] = 255;
            depth[idx] = 220;
            depth[idx + 1] = 220;
            depth[idx + 2] = 220;
            depth[idx + 3] = 255;
            normal[idx] = 128;
            normal[idx + 1] = 128;
            normal[idx + 2] = 255;
            normal[idx + 3] = 255;
          }
        }
      }
      return {
        albedo: {data: albedo, width: w, height: h},
        depth: {data: depth, width: w, height: h},
        normal: {data: normal, width: w, height: h},
      };
    };

    // 1. Horizontal elongated 6:1 shape (alligator): preserves L/H ~ 6.0 and
    //    boosts workingSize + thin-axis voxels (ny >= 30) within voxel budget.
    const gatorStrips = createBoxStrips(1.4, 6.0, 256);
    const gatorSliced = sliceMultiViewStrips(gatorStrips, {textureSize: 64});
    expect(gatorSliced.views[0].gridSize).toBeGreaterThan(160);

    const gator = reconstructMultiViewStrips(gatorStrips, {
      voxelResolution: 92,
      textureSize: 64,
      bakeTextures: false,
      targetSize: 0.42,
    });
    const size = gator.geometry.boundingBox!.getSize(new THREE.Vector3());
    const lengthToHeight = size.z / Math.max(size.y, 1e-6);
    const widthToHeight = size.x / Math.max(size.y, 1e-6);
    expect(Math.max(size.x, size.y, size.z)).toBeCloseTo(0.42, 2);
    expect(lengthToHeight).toBeGreaterThan(5.4);
    expect(lengthToHeight).toBeLessThan(6.6);
    expect(widthToHeight).toBeGreaterThan(1.15);
    expect(widthToHeight).toBeLessThan(1.65);

    const [nx, ny, nz] = gator.stats.voxelGrid;
    expect(ny).toBeGreaterThanOrEqual(30);
    expect(nx * ny * nz).toBeLessThanOrEqual(Math.round(1.15 * 96 * 96 * 96));
    gator.dispose();

    // 2. Vertical elongated > 3:1 shape (upright sword, 0.24 x 1.0 x 0.24,
    //    maxAspect ~ 4.17, orthoHalfSpan = 0.55): boosts BOTH workingSize
    //    (~222px, thin axis ~48px) AND effectiveRes (> targetRes).
    const swordStrips = createBoxStrips(0.24, 0.24, 256);
    const swordSliced = sliceMultiViewStrips(swordStrips, {textureSize: 64});
    expect(swordSliced.orthoHalfSpan).toBeCloseTo(0.55, 2);
    expect(swordSliced.views[0].gridSize).toBeGreaterThanOrEqual(215);
    expect(swordSliced.views[0].gridSize).toBeLessThanOrEqual(230);

    const sword = reconstructMultiViewStrips(swordStrips, {
      voxelResolution: 92,
      textureSize: 64,
      bakeTextures: false,
      targetSize: 0.42,
    });
    const [swX, swY, swZ] = sword.stats.voxelGrid;
    expect(swY).toBeGreaterThan(120);
    expect(swX).toBeGreaterThanOrEqual(30);
    expect(swZ).toBeGreaterThanOrEqual(30);
    expect(swX * swY * swZ).toBeLessThanOrEqual(
      Math.round(1.15 * 96 * 96 * 96)
    );
    sword.dispose();

    // 3. Non-cubic <= 3:1 shape (humanoid 0.55 x 1.0 x 0.35, maxAspect ~ 2.86):
    //    stays at exact default 160px workingSize and unboosted targetRes (0 inflation).
    const humanoidStrips = createBoxStrips(0.55, 0.35, 256);
    const humanoidSliced = sliceMultiViewStrips(humanoidStrips, {
      textureSize: 64,
    });
    expect(humanoidSliced.views[0].gridSize).toBe(160);

    const humanoid = reconstructMultiViewStrips(humanoidStrips, {
      voxelResolution: 92,
      textureSize: 64,
      bakeTextures: false,
    });
    const [hx, hy, hz] = humanoid.stats.voxelGrid;
    // Unboosted targetRes=92 produces max grid dim = ceil((1 + 5*(1/88))*88) + 1 = 94.
    expect(Math.max(hx, hy, hz)).toBe(94);
    expect(hx).toBeLessThan(hy);
    expect(hz).toBeLessThan(hx);
    humanoid.dispose();

    // 4. Near-cubic 1:1:1 sphere also stays unchanged at targetRes.
    const sphereSheet = createSyntheticMultiViewSheet({
      shape: 'sphere',
      tileSize: 96,
    });
    const sphere = reconstructMultiViewMesh(sphereSheet, {
      voxelResolution: 40,
      workingSize: 80,
      textureSize: 64,
      bakeTextures: false,
    });
    const [sx, sy, sz] = sphere.stats.voxelGrid;
    expect(Math.max(sx, sy, sz)).toBeLessThanOrEqual(45);
    sphere.dispose();
  });
});
