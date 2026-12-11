import { FOUR_VIEW_BASES } from "./MultiViewTypes.js";
//#region src/addons/generative3d/SyntheticSheet.ts
function clamp(v, min, max) {
	return v < min ? min : v > max ? max : v;
}
/** Analytic signed distance functions for synthetic multi-view test shapes. */
function evalShapeSdf(shape, x, y, z) {
	if (shape === "sphere") return Math.hypot(x, y, z) - .42;
	if (shape === "torus") {
		const rMajor = .29;
		const rMinor = .13;
		const q = Math.hypot(x, y) - rMajor;
		return Math.hypot(q, z) - rMinor;
	}
	const t = clamp((y + .44) / .88, 0, 1);
	const profileRadius = .16 + .17 * Math.sin(t * Math.PI * .92) - .09 * Math.exp(-Math.pow((t - .78) / .12, 2)) + .07 * Math.pow(Math.max(0, (t - .84) / .16), 1.6);
	const flutes = .014 * Math.sin(Math.atan2(z, x) * 12) * Math.sin(t * Math.PI);
	const dBodyRadial = Math.hypot(x, z) - (profileRadius + flutes);
	const dBodyCap = Math.abs(y) - .44;
	const dBody = Math.hypot(Math.max(dBodyRadial, 0), Math.max(dBodyCap, 0)) + Math.min(Math.max(dBodyRadial, dBodyCap), 0);
	const hx = Math.abs(x) - .27;
	const hy = y - .12;
	const handleRing = Math.hypot(Math.hypot(hx, hy) - .11, z) - .036;
	const dHandles = Math.max(handleRing, -(Math.abs(x) - .21));
	return Math.min(dBody, dHandles);
}
/** Procedural albedo color in sRGB bytes `(r, g, b)` for the synthetic shape. */
function evalShapeAlbedo(shape, x, y, z) {
	if (shape === "sphere") return [
		x >= 0 ? 225 : 70,
		y >= 0 ? 190 : 85,
		z >= 0 ? 235 : 90
	];
	if (shape === "torus") {
		const stripe = Math.sin(Math.atan2(y, x) * 8) > 0 ? 1 : .68;
		return [
			Math.round(235 * stripe),
			Math.round(135 * stripe),
			Math.round(62 * stripe)
		];
	}
	const angle = Math.atan2(z, x);
	const band = Math.sin(y * 26 + Math.sin(angle * 6) * .4);
	if (y > .34) return [
		236,
		206,
		150
	];
	if (Math.abs(x) > .27 && y > -.02 && y < .28) return [
		214,
		166,
		98
	];
	if (band > .45) return [
		42,
		98,
		174
	];
	if (band < -.55) return [
		232,
		224,
		206
	];
	return [
		198,
		96,
		62
	];
}
function evalNormal(shape, x, y, z) {
	const e = .0015;
	const dx = evalShapeSdf(shape, x + e, y, z) - evalShapeSdf(shape, x - e, y, z);
	const dy = evalShapeSdf(shape, x, y + e, z) - evalShapeSdf(shape, x, y - e, z);
	const dz = evalShapeSdf(shape, x, y, z + e) - evalShapeSdf(shape, x, y, z - e);
	const len = Math.hypot(dx, dy, dz) || 1;
	return [
		dx / len,
		dy / len,
		dz / len
	];
}
function renderColumn(sheet, basis, shape, tileSize, rowJitterPx) {
	const { data, width } = sheet;
	const colX = basis.column * tileSize;
	const [rx, ry, rz] = basis.rightDir;
	const [ux, uy, uz] = basis.upDir;
	const [vx, vy, vz] = basis.viewDir;
	const orthoSpan = .56;
	for (let py = 0; py < tileSize; py++) for (let px = 0; px < tileSize; px++) {
		const o0 = (py * width + (colX + px)) * 4;
		data[o0] = 128;
		data[o0 + 1] = 128;
		data[o0 + 2] = 128;
		data[o0 + 3] = 255;
		const o1 = ((tileSize + py) * width + (colX + px)) * 4;
		data[o1] = 0;
		data[o1 + 1] = 0;
		data[o1 + 2] = 0;
		data[o1 + 3] = 255;
		const o2 = ((tileSize * 2 + py) * width + (colX + px)) * 4;
		data[o2] = 0;
		data[o2 + 1] = 0;
		data[o2 + 2] = 0;
		data[o2 + 3] = 255;
	}
	for (let py = 0; py < tileSize; py++) {
		const sy = (.5 - (py + .5) / tileSize) * (2 * orthoSpan);
		for (let px = 0; px < tileSize; px++) {
			const sx = ((px + .5) / tileSize - .5) * (2 * orthoSpan);
			let t = .75;
			let hit = false;
			for (let step = 0; step < 64; step++) {
				const dist = evalShapeSdf(shape, sx * rx + sy * ux + t * vx, sx * ry + sy * uy + t * vy, sx * rz + sy * uz + t * vz);
				if (dist < .0015) {
					hit = true;
					break;
				}
				t -= dist;
				if (t < -.75) break;
			}
			if (!hit) continue;
			const hx = sx * rx + sy * ux + t * vx;
			const hy = sx * ry + sy * uy + t * vy;
			const hz = sx * rz + sy * uz + t * vz;
			const [ar, ag, ab] = evalShapeAlbedo(shape, hx, hy, hz);
			const o0 = (py * width + (colX + px)) * 4;
			data[o0] = ar;
			data[o0 + 1] = ag;
			data[o0 + 2] = ab;
			data[o0 + 3] = 255;
			const dPx = clamp(px + rowJitterPx[0], 0, tileSize - 1);
			const dPy = clamp(py + rowJitterPx[1], 0, tileSize - 1);
			const depthNorm = clamp((t + .5) / 1, .12, 1);
			const depthByte = Math.round(depthNorm * 255);
			const o1 = ((tileSize + dPy) * width + (colX + dPx)) * 4;
			data[o1] = depthByte;
			data[o1 + 1] = depthByte;
			data[o1 + 2] = depthByte;
			data[o1 + 3] = 255;
			const [nx, ny, nz] = evalNormal(shape, hx, hy, hz);
			const cnx = nx * rx + ny * ry + nz * rz;
			const cny = nx * ux + ny * uy + nz * uz;
			const cnz = nx * vx + ny * vy + nz * vz;
			const o2 = ((tileSize * 2 + dPy) * width + (colX + dPx)) * 4;
			data[o2] = Math.round(clamp(cnx * .5 + .5, 0, 1) * 255);
			data[o2 + 1] = Math.round(clamp(cny * .5 + .5, 0, 1) * 255);
			data[o2 + 2] = Math.round(clamp(cnz * .5 + .5, 0, 1) * 255);
			data[o2 + 3] = 255;
		}
	}
}
/**
* Generates an exact synthetic 4-angle x 3-map (4:3) RGBA turnaround sheet
* matching Nano Banana 3's output contract. Useful for deterministic unit
* tests and zero-key offline demo previews.
*/
function createSyntheticMultiViewSheet(options = {}) {
	const shape = options.shape ?? "ceramic-vase";
	const tileSize = options.tileSize ?? 192;
	const rowJitterPx = options.rowJitterPx ?? [0, 0];
	const width = tileSize * FOUR_VIEW_BASES.length;
	const height = tileSize * 3;
	const sheet = {
		data: new Uint8ClampedArray(width * height * 4),
		width,
		height
	};
	for (const basis of FOUR_VIEW_BASES) renderColumn(sheet, basis, shape, tileSize, rowJitterPx);
	return sheet;
}
//#endregion
export { createSyntheticMultiViewSheet };
