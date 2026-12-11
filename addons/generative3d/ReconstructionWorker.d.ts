import { MultiViewStripSet, ReconstructMeshOptions, ReconstructedMeshBuffers, RgbaBuffer } from "./MultiViewTypes.js";
//#region src/addons/generative3d/ReconstructionWorker.d.ts
export type ReconstructionWorkerRequest = {
  id: number;
  kind: 'sheet';
  sheet: RgbaBuffer;
  options?: ReconstructMeshOptions;
} | {
  id: number;
  kind: 'strips';
  strips: MultiViewStripSet;
  options?: ReconstructMeshOptions;
};
export type ReconstructionWorkerResponse = {
  id: number;
  ok: true;
  result: ReconstructedMeshBuffers;
} | {
  id: number;
  ok: false;
  error: string;
};
//#endregion