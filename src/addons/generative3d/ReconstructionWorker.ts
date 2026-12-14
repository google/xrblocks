/**
 * Zero-dependency module Web Worker for off-main-thread multi-view 3D mesh
 * reconstruction and UV atlas baking. Imports only relative pure-CPU modules
 * (no `three` or bare module specifiers), so it runs directly in any browser
 * without requiring an importmap inside the worker scope.
 */
import type {
  MultiViewStripSet,
  ReconstructMeshOptions,
  ReconstructedMeshBuffers,
  RgbaBuffer,
} from './MultiViewTypes.js';
import {
  reconstructMeshBuffersFromSheet,
  reconstructMeshBuffersFromStrips,
} from './ReconstructionCore.js';

export type ReconstructionWorkerRequest =
  | {
      id: number;
      kind: 'sheet';
      sheet: RgbaBuffer;
      options?: ReconstructMeshOptions;
    }
  | {
      id: number;
      kind: 'strips';
      strips: MultiViewStripSet;
      options?: ReconstructMeshOptions;
    };

export type ReconstructionWorkerResponse =
  | {
      id: number;
      ok: true;
      result: ReconstructedMeshBuffers;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

function collectTransferables(result: ReconstructedMeshBuffers): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>();
  const add = (buf?: ArrayBufferLike | null) => {
    if (buf instanceof ArrayBuffer) seen.add(buf);
  };
  add(result.positions.buffer);
  add(result.normals.buffer);
  add(result.colors.buffer);
  add(result.uvs?.buffer);
  add(result.indices.buffer);
  add(result.bakedAlbedo?.data.buffer);
  add(result.bakedNormal?.data.buffer);
  return Array.from(seen);
}

const workerScope = self as unknown as {
  onmessage:
    | ((event: MessageEvent<ReconstructionWorkerRequest>) => void)
    | null;
  postMessage: (
    message: ReconstructionWorkerResponse,
    transfer?: Transferable[]
  ) => void;
};

if (
  typeof self !== 'undefined' &&
  typeof workerScope.postMessage === 'function'
) {
  workerScope.onmessage = (
    event: MessageEvent<ReconstructionWorkerRequest>
  ) => {
    const req = event.data;
    try {
      const result =
        req.kind === 'sheet'
          ? reconstructMeshBuffersFromSheet(req.sheet, req.options)
          : reconstructMeshBuffersFromStrips(req.strips, req.options);
      workerScope.postMessage(
        {id: req.id, ok: true, result},
        collectTransferables(result)
      );
    } catch (error) {
      workerScope.postMessage({
        id: req.id,
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Mesh reconstruction failed.',
      });
    }
  };
}
