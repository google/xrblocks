import * as THREE from 'three';

import {createBakedMultiViewMaterial} from './MultiViewMaterial.js';
import type {
  MultiViewStripSet,
  ReconstructMeshOptions,
  ReconstructedMeshBuffers,
  ReconstructedMeshResult,
  RgbaBuffer,
} from './MultiViewTypes.js';
import {
  computeSignedMaskDistanceField,
  reconstructMeshBuffersFromSheet,
  reconstructMeshBuffersFromStrips,
} from './ReconstructionCore.js';
import type {
  ReconstructionWorkerRequest,
  ReconstructionWorkerResponse,
} from './ReconstructionWorker.js';

export {computeSignedMaskDistanceField};

/** Wraps pure CPU / Worker mesh buffers into a Three.js Mesh + baked PBR material. */
export function buffersToMeshResult(
  buffers: ReconstructedMeshBuffers,
  options: ReconstructMeshOptions = {}
): ReconstructedMeshResult {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(buffers.positions, 3)
  );
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(buffers.normals, 3)
  );
  geometry.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(buffers.colors, 3)
  );
  if (buffers.uvs) {
    geometry.setAttribute(
      'uv',
      new THREE.Float32BufferAttribute(buffers.uvs, 2)
    );
  }
  geometry.setIndex(new THREE.Uint32BufferAttribute(buffers.indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const {material, textures} = createBakedMultiViewMaterial(
    buffers.bakedAlbedo,
    buffers.bakedNormal,
    {
      roughness: options.roughness,
      metalness: options.metalness,
    }
  );

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'NanoBanana3DMesh';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    geometry.dispose();
    material.dispose();
    for (const tex of textures) {
      tex.dispose();
    }
  };

  return {
    mesh,
    geometry,
    material,
    textures,
    stats: buffers.stats,
    dispose,
  };
}

/** Synchronous reconstruction from a single 4x3 multi-view RGBA sheet. */
export function reconstructMultiViewMesh(
  sheet: RgbaBuffer,
  options: ReconstructMeshOptions = {}
): ReconstructedMeshResult {
  const buffers = reconstructMeshBuffersFromSheet(sheet, options);
  return buffersToMeshResult(buffers, options);
}

/** Synchronous reconstruction from three 4x1 multi-view RGBA strips (two-pass). */
export function reconstructMultiViewStrips(
  strips: MultiViewStripSet,
  options: ReconstructMeshOptions = {}
): ReconstructedMeshResult {
  const buffers = reconstructMeshBuffersFromStrips(strips, options);
  return buffersToMeshResult(buffers, options);
}

/** Concise reusable module Web Worker client (lazily spawned, auto-fallback). */
let sharedWorker: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;
const pendingJobs = new Map<
  number,
  {
    resolve: (buffers: ReconstructedMeshBuffers) => void;
    reject: (error: Error) => void;
    fallback: () => ReconstructedMeshBuffers;
  }
>();

function getReconstructionWorker(): Worker | null {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(
      new URL('./ReconstructionWorker.js', import.meta.url),
      {type: 'module'}
    );
    worker.onmessage = (event: MessageEvent<ReconstructionWorkerResponse>) => {
      const msg = event.data;
      const pending = pendingJobs.get(msg.id);
      if (!pending) return;
      pendingJobs.delete(msg.id);
      if (msg.ok) {
        pending.resolve(msg.result);
      } else {
        pending.reject(new Error(msg.error));
      }
    };
    worker.onerror = () => {
      workerDisabled = true;
      const jobs = [...pendingJobs.values()];
      pendingJobs.clear();
      worker.terminate();
      if (sharedWorker === worker) sharedWorker = null;
      for (const job of jobs) {
        try {
          job.resolve(job.fallback());
        } catch (error) {
          job.reject(error instanceof Error ? error : new Error(String(error)));
        }
      }
    };
    sharedWorker = worker;
    return worker;
  } catch {
    return null;
  }
}

/** Terminates the shared reconstruction Web Worker if running. */
export function disposeReconstructionWorker(): void {
  workerDisabled = false;
  if (!sharedWorker) return;
  for (const job of pendingJobs.values()) {
    job.reject(new DOMException('3D reconstruction cancelled.', 'AbortError'));
  }
  pendingJobs.clear();
  sharedWorker.terminate();
  sharedWorker = null;
}

/** Extracts only structured-clone-safe reconstruction fields for Web Worker postMessage. */
function pickWorkerOptions(
  options: ReconstructMeshOptions
): ReconstructMeshOptions {
  return {
    views: options.views,
    cellInset: options.cellInset,
    workingSize: options.workingSize,
    textureSize: options.textureSize,
    depthThreshold: options.depthThreshold,
    colorTolerance: options.colorTolerance,
    dilationRadius: options.dilationRadius,
    voxelResolution: options.voxelResolution,
    targetSize: options.targetSize,
    smoothingIterations: options.smoothingIterations,
    normalRefinementWeight: options.normalRefinementWeight,
    normalMapStrength: options.normalMapStrength,
    bakeTextures: options.bakeTextures,
    atlasTileSize: options.atlasTileSize,
    roughness: options.roughness,
    metalness: options.metalness,
  };
}

function runInWorkerOrFallback(
  payload: Omit<ReconstructionWorkerRequest, 'id'>,
  fallback: () => ReconstructedMeshBuffers,
  options: ReconstructMeshOptions & {signal?: AbortSignal} = {}
): Promise<ReconstructedMeshBuffers> {
  if (options.signal?.aborted) {
    return Promise.reject(
      new DOMException('3D reconstruction cancelled.', 'AbortError')
    );
  }
  const useWorker = options.useWorker !== false;
  const worker = useWorker ? getReconstructionWorker() : null;
  if (!worker) {
    return Promise.resolve().then(fallback);
  }

  const workerOptions = pickWorkerOptions(options);

  const id = nextRequestId++;
  return new Promise<ReconstructedMeshBuffers>((resolve, reject) => {
    const onAbort = () => {
      pendingJobs.delete(id);
      if (pendingJobs.size === 0 && sharedWorker === worker) {
        worker.terminate();
        sharedWorker = null;
      }
      reject(new DOMException('3D reconstruction cancelled.', 'AbortError'));
    };
    options.signal?.addEventListener('abort', onAbort, {once: true});

    pendingJobs.set(id, {
      resolve: (buffers) => {
        options.signal?.removeEventListener('abort', onAbort);
        resolve(buffers);
      },
      reject: (error) => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(error);
      },
      fallback,
    });

    if (payload.kind === 'sheet') {
      // Copy input buffer before transfer so callers retain ownership of their RGBA pixels.
      const copy = new Uint8ClampedArray(payload.sheet.data);
      worker.postMessage(
        {
          id,
          kind: 'sheet',
          sheet: {
            data: copy,
            width: payload.sheet.width,
            height: payload.sheet.height,
          },
          options: workerOptions,
        } satisfies ReconstructionWorkerRequest,
        [copy.buffer]
      );
    } else {
      const a = new Uint8ClampedArray(payload.strips.albedo.data);
      const d = new Uint8ClampedArray(payload.strips.depth.data);
      const n = new Uint8ClampedArray(payload.strips.normal.data);
      worker.postMessage(
        {
          id,
          kind: 'strips',
          strips: {
            albedo: {
              data: a,
              width: payload.strips.albedo.width,
              height: payload.strips.albedo.height,
            },
            depth: {
              data: d,
              width: payload.strips.depth.width,
              height: payload.strips.depth.height,
            },
            normal: {
              data: n,
              width: payload.strips.normal.width,
              height: payload.strips.normal.height,
            },
          },
          options: workerOptions,
        } satisfies ReconstructionWorkerRequest,
        [a.buffer, d.buffer, n.buffer]
      );
    }
  });
}

/**
 * Off-main-thread Web Worker reconstruction from a single 4x3 multi-view sheet
 * (automatically falls back to the main thread when `Worker` is unavailable).
 */
export async function reconstructMultiViewMeshAsync(
  sheet: RgbaBuffer,
  options: ReconstructMeshOptions & {signal?: AbortSignal} = {}
): Promise<ReconstructedMeshResult> {
  const buffers = await runInWorkerOrFallback(
    {kind: 'sheet', sheet, options},
    () => reconstructMeshBuffersFromSheet(sheet, options),
    options
  );
  return buffersToMeshResult(buffers, options);
}

/**
 * Off-main-thread Web Worker reconstruction from three 4x1 multi-view strips
 * (automatically falls back to the main thread when `Worker` is unavailable).
 */
export async function reconstructMultiViewStripsAsync(
  strips: MultiViewStripSet,
  options: ReconstructMeshOptions & {signal?: AbortSignal} = {}
): Promise<ReconstructedMeshResult> {
  const buffers = await runInWorkerOrFallback(
    {kind: 'strips', strips, options},
    () => reconstructMeshBuffersFromStrips(strips, options),
    options
  );
  return buffersToMeshResult(buffers, options);
}
