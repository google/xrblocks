import { reconstructMeshBuffersFromSheet, reconstructMeshBuffersFromStrips } from "./ReconstructionCore.js";
//#region src/addons/generative3d/ReconstructionWorker.ts
function collectTransferables(result) {
	const seen = /* @__PURE__ */ new Set();
	const add = (buf) => {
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
const workerScope = self;
if (typeof self !== "undefined" && typeof workerScope.postMessage === "function") workerScope.onmessage = (event) => {
	const req = event.data;
	try {
		const result = req.kind === "sheet" ? reconstructMeshBuffersFromSheet(req.sheet, req.options) : reconstructMeshBuffersFromStrips(req.strips, req.options);
		workerScope.postMessage({
			id: req.id,
			ok: true,
			result
		}, collectTransferables(result));
	} catch (error) {
		workerScope.postMessage({
			id: req.id,
			ok: false,
			error: error instanceof Error ? error.message : "Mesh reconstruction failed."
		});
	}
};
//#endregion
