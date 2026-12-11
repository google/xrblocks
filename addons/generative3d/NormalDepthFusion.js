//#region src/addons/generative3d/NormalDepthFusion.ts
function clamp(v, min, max) {
	return v < min ? min : v > max ? max : v;
}
function median(values) {
	if (values.length === 0) return 0;
	const sorted = values.slice().sort((a, b) => a - b);
	return sorted[sorted.length >> 1];
}
/**
* Extracts per-row horizontal object-coordinate bounds `[min, max]` along
* world X (from Front/Back silhouettes) and world Z (from Right/Left
* silhouettes).
*/
function computeAxisEnvelopes(sliced) {
	const size = sliced.views[0].gridSize;
	const span = sliced.orthoHalfSpan;
	const [halfX, , halfZ] = sliced.halfExtents;
	const makeEnv = (defaultHalf) => ({
		min: new Float32Array(size).fill(-defaultHalf),
		max: new Float32Array(size).fill(defaultHalf),
		valid: new Uint8Array(size)
	});
	const xEnv = makeEnv(halfX);
	const zEnv = makeEnv(halfZ);
	const accumulate = (env, view, axisSign) => {
		const { mask, gridSize } = view;
		const inv = 1 / gridSize;
		for (let y = 0; y < gridSize; y++) {
			let minCol = gridSize;
			let maxCol = -1;
			const rowOffset = y * gridSize;
			for (let x = 0; x < gridSize; x++) if (mask[rowOffset + x]) {
				if (x < minCol) minCol = x;
				if (x > maxCol) maxCol = x;
			}
			if (maxCol < minCol) continue;
			const a = ((minCol + .5) * inv - .5) * (2 * span) * axisSign;
			const b = ((maxCol + .5) * inv - .5) * (2 * span) * axisSign;
			const lo = Math.min(a, b);
			const hi = Math.max(a, b);
			if (!env.valid[y]) {
				env.min[y] = lo;
				env.max[y] = hi;
				env.valid[y] = 1;
			} else {
				env.min[y] = .5 * (env.min[y] + lo);
				env.max[y] = .5 * (env.max[y] + hi);
			}
		}
	};
	for (const view of sliced.views) {
		const [rx, , rz] = view.basis.rightDir;
		if (Math.abs(rx) > .5) accumulate(xEnv, view, Math.sign(rx));
		else if (Math.abs(rz) > .5) accumulate(zEnv, view, Math.sign(rz));
	}
	return {
		xEnv,
		zEnv
	};
}
/**
* Estimates metric depth slope `scale` (object units per unit `rawDepth`) by
* matching interior finite-difference depth gradients against the metric
* camera-space normal map gradients `(-nx/nz, +ny/nz)`.
*
* Returns `null` when the view lacks a reliable normal signal or enough smooth
* interior pixels.
*/
function estimateScaleFromNormals(view, orthoHalfSpan) {
	if (!hasValidNormalSignal(view)) return null;
	const { gridSize, mask, rawDepth, cameraNormals } = view;
	const invTwoStep = 1 / (2 * (2 * orthoHalfSpan / gridSize));
	const maxSlope = 2.2;
	let num = 0;
	let den = 0;
	let count = 0;
	for (let y = 1; y < gridSize - 1; y++) {
		const row = y * gridSize;
		for (let x = 1; x < gridSize - 1; x++) {
			const idx = row + x;
			if (!mask[idx] || !mask[idx - 1] || !mask[idx + 1] || !mask[idx - gridSize] || !mask[idx + gridSize]) continue;
			const nz = cameraNormals[idx * 3 + 2];
			if (nz < .35) continue;
			const ddxRaw = rawDepth[idx + 1] - rawDepth[idx - 1];
			const ddyRaw = rawDepth[idx + gridSize] - rawDepth[idx - gridSize];
			if (Math.abs(ddxRaw) > .08 || Math.abs(ddyRaw) > .08) continue;
			const ddx = ddxRaw * invTwoStep;
			const ddy = ddyRaw * invTwoStep;
			const dGradSq = ddx * ddx + ddy * ddy;
			if (dGradSq < 1e-4) continue;
			const nx = cameraNormals[idx * 3];
			const ny = cameraNormals[idx * 3 + 1];
			const gx = clamp(-nx / nz, -2.2, maxSlope);
			const gy = clamp(ny / nz, -2.2, maxSlope);
			const w = nz * nz;
			num += w * (ddx * gx + ddy * gy);
			den += w * dGradSq;
			count++;
		}
	}
	if (count < 48 || den < .001 || num <= 0) return null;
	return num / den;
}
/**
* Calibrates each view's relative depth map against the orthogonal silhouettes'
* per-row metric envelopes using **per-row near-surface anchoring**:
*
*   `surfaceCoord(x, y) = tNear(y) - scale * (dNearSmooth(y) - rawDepth(x, y))`
*
* Anchoring each horizontal slice `y` to its orthogonal silhouette's frontmost
* extent `tNear(y)` preserves protruding extremities (wings, snouts, handles,
* claws), while estimating `scale` from metric camera-space normal gradients
* and curved-rim silhouettes prevents flat faces with shallow surface relief
* (such as boxes or chests) from being over-carved.
*/
function calibrateDepthViews(sliced) {
	const { xEnv, zEnv } = computeAxisEnvelopes(sliced);
	const [halfX, halfY, halfZ] = sliced.halfExtents;
	for (const view of sliced.views) {
		const { gridSize, mask, rawDepth, surfaceCoord, cameraNormals, basis } = view;
		const [vx, , vz] = basis.viewDir;
		const defaultHalf = Math.abs(vz) > .5 ? halfZ : Math.abs(vx) > .5 ? halfX : halfY;
		const getRowNearFar = (y) => {
			if (Math.abs(vz) > .5 && zEnv.valid[y]) return vz > 0 ? [zEnv.max[y], zEnv.min[y]] : [-zEnv.min[y], -zEnv.max[y]];
			if (Math.abs(vx) > .5 && xEnv.valid[y]) return vx > 0 ? [xEnv.max[y], xEnv.min[y]] : [-xEnv.min[y], -xEnv.max[y]];
			return [defaultHalf, -defaultHalf];
		};
		const rowDNear = new Float32Array(gridSize);
		const rowValid = new Uint8Array(gridSize);
		const slopeEstimates = [];
		const allDepths = [];
		let normalSamples = 0;
		let sumNz = 0;
		let sumXY2 = 0;
		for (let i = 0; i < mask.length; i++) {
			if (!mask[i]) continue;
			const nx = cameraNormals[i * 3];
			const ny = cameraNormals[i * 3 + 1];
			const nz = cameraNormals[i * 3 + 2];
			sumNz += nz;
			sumXY2 += nx * nx + ny * ny;
			normalSamples++;
		}
		const meanNz = normalSamples > 0 ? sumNz / normalSamples : 0;
		const meanXY2 = normalSamples > 0 ? sumXY2 / normalSamples : 0;
		const hasNormalMap = normalSamples >= 16 && meanNz > .4;
		const isPredominantlyFlat = hasNormalMap && meanNz > .9 && meanXY2 < .1;
		const rimInset = Math.max(2, Math.round(gridSize * .02));
		for (let y = 0; y < gridSize; y++) {
			const rowOffset = y * gridSize;
			const rowDepths = [];
			let minCol = gridSize;
			let maxCol = -1;
			for (let x = 0; x < gridSize; x++) {
				const idx = rowOffset + x;
				if (!mask[idx]) continue;
				const d = rawDepth[idx];
				rowDepths.push(d);
				allDepths.push(d);
				if (x < minCol) minCol = x;
				if (x > maxCol) maxCol = x;
			}
			if (rowDepths.length < 2) continue;
			rowDepths.sort((a, b) => a - b);
			const dNear = rowDepths[Math.floor((rowDepths.length - 1) * .97)];
			rowDNear[y] = dNear;
			rowValid[y] = 1;
			if (!isPredominantlyFlat && rowDepths.length >= rimInset * 2 + 4) {
				const [tNear, tFar] = getRowNearFar(y);
				const tMid = .5 * (tNear + tFar);
				const leftCol = Math.min(maxCol, minCol + rimInset);
				const rightCol = Math.max(minCol, maxCol - rimInset);
				const leftNz = cameraNormals[(rowOffset + leftCol) * 3 + 2];
				const rightNz = cameraNormals[(rowOffset + rightCol) * 3 + 2];
				const rimCurvesAway = !hasNormalMap || leftNz < .72 && rightNz < .72;
				const deltaD = dNear - .5 * (rawDepth[rowOffset + leftCol] + rawDepth[rowOffset + rightCol]);
				const deltaT = tNear - tMid;
				if (rimCurvesAway && deltaD > .06 && deltaT > .02) slopeEstimates.push(deltaT / deltaD);
			}
		}
		if (allDepths.length === 0) continue;
		allDepths.sort((a, b) => a - b);
		const dLow = allDepths[Math.floor((allDepths.length - 1) * .05)];
		const dHigh = allDepths[Math.floor((allDepths.length - 1) * .98)];
		const depthSpread = dHigh - dLow;
		const smoothDNear = new Float32Array(gridSize);
		for (let y = 0; y < gridSize; y++) {
			if (!rowValid[y]) continue;
			let sum = 0;
			let wSum = 0;
			for (let dy = -2; dy <= 2; dy++) {
				const ny = y + dy;
				if (ny < 0 || ny >= gridSize || !rowValid[ny]) continue;
				const w = 3 - Math.abs(dy);
				sum += rowDNear[ny] * w;
				wSum += w;
			}
			smoothDNear[y] = wSum > 0 ? sum / wSum : rowDNear[y];
		}
		let scale = 0;
		if (depthSpread > .015) {
			const effectiveSpread = Math.max(.42, depthSpread);
			const maxScale = 2.35 * defaultHalf / effectiveSpread;
			const minScale = .35 * defaultHalf / effectiveSpread;
			const normalScale = estimateScaleFromNormals(view, sliced.orthoHalfSpan);
			const rimScale = slopeEstimates.length >= 4 ? median(slopeEstimates) : null;
			if (normalScale !== null && rimScale !== null) scale = clamp(.5 * normalScale + .5 * rimScale, minScale, maxScale);
			else if (normalScale !== null) scale = clamp(normalScale, minScale, maxScale);
			else if (rimScale !== null) scale = clamp(rimScale, minScale, maxScale);
			else if (isPredominantlyFlat) scale = minScale;
			else scale = clamp(1.15 * defaultHalf / effectiveSpread, minScale, maxScale);
		}
		for (let y = 0; y < gridSize; y++) {
			const [tNear, tFar] = getRowNearFar(y);
			const rowOffset = y * gridSize;
			const anchorD = rowValid[y] ? smoothDNear[y] : dHigh;
			for (let x = 0; x < gridSize; x++) {
				const idx = rowOffset + x;
				if (!mask[idx]) {
					surfaceCoord[idx] = tFar;
					continue;
				}
				surfaceCoord[idx] = clamp(tNear - scale * (anchorD - rawDepth[idx]), tFar, tNear);
			}
		}
	}
}
/** Checks whether a decoded camera-space normal grid contains usable slope variation. */
function hasValidNormalSignal(view) {
	const { mask, cameraNormals } = view;
	let count = 0;
	let sumNz = 0;
	let sumXY2 = 0;
	for (let i = 0; i < mask.length; i++) {
		if (!mask[i]) continue;
		const nx = cameraNormals[i * 3];
		const ny = cameraNormals[i * 3 + 1];
		const nz = cameraNormals[i * 3 + 2];
		sumNz += nz;
		sumXY2 += nx * nx + ny * ny;
		count++;
	}
	if (count < 16) return false;
	return sumNz / count > .3 && sumXY2 / count > .015;
}
/**
* Nehab-style normal-guided depth refinement using alternating-sweep
* Gauss-Seidel on the screened Poisson objective `min λ ||z - anchor||² + ||∇z - g||²`.
*/
function refineDepthWithNormals(view, orthoHalfSpan, weight = .45, iterations = 16) {
	const w = clamp(weight, 0, .95);
	if (w <= 0 || iterations <= 0 || !hasValidNormalSignal(view)) return;
	const { gridSize, mask, surfaceCoord, cameraNormals } = view;
	const total = gridSize * gridSize;
	const pixelStep = 2 * orthoHalfSpan / gridSize;
	const maxSlope = 2.5;
	const gx = new Float32Array(total);
	const gy = new Float32Array(total);
	for (let i = 0; i < total; i++) {
		if (!mask[i]) continue;
		const nx = cameraNormals[i * 3];
		const ny = cameraNormals[i * 3 + 1];
		const nz = Math.max(.28, cameraNormals[i * 3 + 2]);
		gx[i] = clamp(-nx / nz, -2.5, maxSlope) * pixelStep;
		gy[i] = clamp(ny / nz, -2.5, maxSlope) * pixelStep;
	}
	const anchor = new Float32Array(surfaceCoord);
	const lambda = .08 + .9 * (1 - w) * (1 - w);
	const jumpLimit = Math.max(pixelStep * 16, orthoHalfSpan * .35);
	for (let iter = 0; iter < iterations; iter++) {
		const rev = (iter & 1) === 1;
		const yStart = rev ? gridSize - 2 : 1;
		const yEnd = rev ? 0 : gridSize - 1;
		const yStep = rev ? -1 : 1;
		const xStart = rev ? gridSize - 2 : 1;
		const xEnd = rev ? 0 : gridSize - 1;
		const xStep = rev ? -1 : 1;
		for (let y = yStart; y !== yEnd; y += yStep) {
			const row = y * gridSize;
			for (let x = xStart; x !== xEnd; x += xStep) {
				const idx = row + x;
				if (!mask[idx]) continue;
				let predSum = 0;
				let predCount = 0;
				const left = idx - 1;
				if (mask[left] && Math.abs(anchor[left] - anchor[idx]) < jumpLimit) {
					predSum += surfaceCoord[left] + .5 * (gx[left] + gx[idx]);
					predCount++;
				}
				const right = idx + 1;
				if (mask[right] && Math.abs(anchor[right] - anchor[idx]) < jumpLimit) {
					predSum += surfaceCoord[right] - .5 * (gx[idx] + gx[right]);
					predCount++;
				}
				const up = idx - gridSize;
				if (mask[up] && Math.abs(anchor[up] - anchor[idx]) < jumpLimit) {
					predSum += surfaceCoord[up] + .5 * (gy[up] + gy[idx]);
					predCount++;
				}
				const down = idx + gridSize;
				if (mask[down] && Math.abs(anchor[down] - anchor[idx]) < jumpLimit) {
					predSum += surfaceCoord[down] - .5 * (gy[idx] + gy[down]);
					predCount++;
				}
				if (predCount > 0) surfaceCoord[idx] = (lambda * anchor[idx] + predSum) / (lambda + predCount);
			}
		}
	}
}
//#endregion
export { calibrateDepthViews, refineDepthWithNormals };
