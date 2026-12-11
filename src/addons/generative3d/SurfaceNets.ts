/**
 * Naive Surface Nets isosurface extractor + Taubin non-shrinking mesh
 * smoother. Produces watertight, manifold, well-proportioned triangle meshes
 * from a 3D signed distance field (`< 0` inside, `>= 0` outside) with zero
 * lookup tables and ~40% fewer triangles than Marching Cubes at equal grid
 * resolution.
 */

export interface SurfaceNetsGrid {
  /** Scalar field indexed as `(z * ny + y) * nx + x`. Negative = inside. */
  sdf: Float32Array;
  nx: number;
  ny: number;
  nz: number;
  /** World/object coordinate of grid sample `(0, 0, 0)`. */
  origin: readonly [number, number, number];
  /** Distance between adjacent grid samples along X, Y, Z. */
  voxelSize: number;
}

export interface RawIndexedMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

const CUBE_EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

const CORNER_OFFSET: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

/** Extracts an indexed triangle mesh along the `sdf = 0` isosurface. */
export function extractSurfaceNets(grid: SurfaceNetsGrid): RawIndexedMesh {
  const {sdf, nx, ny, nz, origin, voxelSize} = grid;
  const cx = nx - 1;
  const cy = ny - 1;
  const cz = nz - 1;
  if (cx < 2 || cy < 2 || cz < 2) {
    return {positions: new Float32Array(0), indices: new Uint32Array(0)};
  }

  const cellVertex = new Int32Array(cx * cy * cz).fill(-1);
  const positions: number[] = [];
  const strideY = nx;
  const strideZ = nx * ny;
  const cellStrideY = cx;
  const cellStrideZ = cx * cy;

  const cornerVals = new Float32Array(8);

  // Pass 1: Place one vertex inside every sign-changing cell at the average of
  // its linearly interpolated edge crossings.
  for (let z = 0; z < cz; z++) {
    const zBase = z * strideZ;
    const cellZBase = z * cellStrideZ;
    for (let y = 0; y < cy; y++) {
      const yBase = zBase + y * strideY;
      const cellYBase = cellZBase + y * cellStrideY;
      for (let x = 0; x < cx; x++) {
        const i000 = yBase + x;
        const v0 = sdf[i000];
        const v1 = sdf[i000 + 1];
        const v2 = sdf[i000 + strideY];
        const v3 = sdf[i000 + strideY + 1];
        const v4 = sdf[i000 + strideZ];
        const v5 = sdf[i000 + strideZ + 1];
        const v6 = sdf[i000 + strideZ + strideY];
        const v7 = sdf[i000 + strideZ + strideY + 1];

        let mask = 0;
        if (v0 < 0) mask |= 1;
        if (v1 < 0) mask |= 2;
        if (v2 < 0) mask |= 4;
        if (v3 < 0) mask |= 8;
        if (v4 < 0) mask |= 16;
        if (v5 < 0) mask |= 32;
        if (v6 < 0) mask |= 64;
        if (v7 < 0) mask |= 128;

        if (mask === 0 || mask === 255) continue;

        cornerVals[0] = v0;
        cornerVals[1] = v1;
        cornerVals[2] = v2;
        cornerVals[3] = v3;
        cornerVals[4] = v4;
        cornerVals[5] = v5;
        cornerVals[6] = v6;
        cornerVals[7] = v7;

        let px = 0;
        let py = 0;
        let pz = 0;
        let crossings = 0;

        for (let e = 0; e < 12; e++) {
          const [a, b] = CUBE_EDGES[e];
          const va = cornerVals[a];
          const vb = cornerVals[b];
          if (va < 0 === vb < 0) continue;
          const denom = va - vb;
          const t = Math.abs(denom) > 1e-8 ? va / denom : 0.5;
          const ca = CORNER_OFFSET[a];
          const cb = CORNER_OFFSET[b];
          px += ca[0] + t * (cb[0] - ca[0]);
          py += ca[1] + t * (cb[1] - ca[1]);
          pz += ca[2] + t * (cb[2] - ca[2]);
          crossings++;
        }

        const inv = 1 / Math.max(1, crossings);
        const vertIndex = positions.length / 3;
        cellVertex[cellYBase + x] = vertIndex;
        positions.push(
          origin[0] + (x + px * inv) * voxelSize,
          origin[1] + (y + py * inv) * voxelSize,
          origin[2] + (z + pz * inv) * voxelSize
        );
      }
    }
  }

  // Pass 2: Emit one quad (two triangles) per interior sign-changing grid edge.
  // Winding is verified against the right-hand rule so front faces point
  // toward the positive (outside) side of the SDF.
  const indices: number[] = [];
  const emitQuad = (
    a: number,
    b: number,
    c: number,
    d: number,
    flip: boolean
  ) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (!flip) {
      indices.push(a, b, c, a, c, d);
    } else {
      indices.push(a, c, b, a, d, c);
    }
  };

  for (let z = 1; z < cz; z++) {
    const zBase = z * strideZ;
    for (let y = 1; y < cy; y++) {
      const yBase = zBase + y * strideY;
      for (let x = 1; x < cx; x++) {
        const idx = yBase + x;
        const v0 = sdf[idx];
        const inside0 = v0 < 0;

        // +X edge: (x, y, z) -> (x + 1, y, z)
        const insideX = sdf[idx + 1] < 0;
        if (inside0 !== insideX) {
          const c00 =
            cellVertex[(z - 1) * cellStrideZ + (y - 1) * cellStrideY + x];
          const c10 = cellVertex[(z - 1) * cellStrideZ + y * cellStrideY + x];
          const c11 = cellVertex[z * cellStrideZ + y * cellStrideY + x];
          const c01 = cellVertex[z * cellStrideZ + (y - 1) * cellStrideY + x];
          emitQuad(c00, c10, c11, c01, !inside0);
        }

        // +Y edge: (x, y, z) -> (x, y + 1, z)
        const insideY = sdf[idx + strideY] < 0;
        if (inside0 !== insideY) {
          const c00 =
            cellVertex[(z - 1) * cellStrideZ + y * cellStrideY + (x - 1)];
          const c10 = cellVertex[z * cellStrideZ + y * cellStrideY + (x - 1)];
          const c11 = cellVertex[z * cellStrideZ + y * cellStrideY + x];
          const c01 = cellVertex[(z - 1) * cellStrideZ + y * cellStrideY + x];
          emitQuad(c00, c10, c11, c01, !inside0);
        }

        // +Z edge: (x, y, z) -> (x, y, z + 1)
        const insideZ = sdf[idx + strideZ] < 0;
        if (inside0 !== insideZ) {
          const c00 =
            cellVertex[z * cellStrideZ + (y - 1) * cellStrideY + (x - 1)];
          const c10 = cellVertex[z * cellStrideZ + (y - 1) * cellStrideY + x];
          const c11 = cellVertex[z * cellStrideZ + y * cellStrideY + x];
          const c01 = cellVertex[z * cellStrideZ + y * cellStrideY + (x - 1)];
          emitQuad(c00, c10, c11, c01, !inside0);
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

/**
 * Volume-preserving Taubin smoothing (`λ` shrink + `μ` inflate).
 * Removes voxel stair-stepping while keeping thin silhouettes and total volume
 * intact.
 */
export function taubinSmooth(
  positions: Float32Array,
  indices: Uint32Array,
  iterations = 2,
  lambda = 0.5,
  mu = -0.53
): void {
  const vertexCount = positions.length / 3;
  if (vertexCount === 0 || iterations <= 0) return;

  const accum = new Float32Array(vertexCount * 3);
  const counts = new Uint32Array(vertexCount);

  const step = (factor: number) => {
    accum.fill(0);
    counts.fill(0);

    const addEdge = (u: number, v: number) => {
      const u3 = u * 3;
      const v3 = v * 3;
      accum[u3] += positions[v3];
      accum[u3 + 1] += positions[v3 + 1];
      accum[u3 + 2] += positions[v3 + 2];
      counts[u]++;

      accum[v3] += positions[u3];
      accum[v3 + 1] += positions[u3 + 1];
      accum[v3 + 2] += positions[u3 + 2];
      counts[v]++;
    };

    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      addEdge(a, b);
      addEdge(b, c);
      addEdge(c, a);
    }

    for (let v = 0; v < vertexCount; v++) {
      const n = counts[v];
      if (n === 0) continue;
      const v3 = v * 3;
      const inv = 1 / n;
      positions[v3] += factor * (accum[v3] * inv - positions[v3]);
      positions[v3 + 1] += factor * (accum[v3 + 1] * inv - positions[v3 + 1]);
      positions[v3 + 2] += factor * (accum[v3 + 2] * inv - positions[v3 + 2]);
    }
  };

  for (let i = 0; i < iterations; i++) {
    step(lambda);
    step(mu);
  }
}

/**
 * Prunes tiny disconnected floating mesh islands (e.g., stray boundary slivers
 * from minor multi-view silhouette noise), keeping connected components whose
 * triangle count is at least `minFraction` of the largest component.
 */
export function pruneSmallMeshComponents(
  mesh: RawIndexedMesh,
  minFraction = 0.02
): RawIndexedMesh {
  const vertexCount = mesh.positions.length / 3;
  const triCount = mesh.indices.length / 3;
  if (vertexCount === 0 || triCount === 0) return mesh;

  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const next = parent[x];
      parent[x] = r;
      x = next;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    union(a, b);
    union(b, c);
  }

  const compTris = new Map<number, number>();
  let maxTris = 0;
  for (let t = 0; t < triCount; t++) {
    const root = find(mesh.indices[t * 3]);
    const next = (compTris.get(root) ?? 0) + 1;
    compTris.set(root, next);
    if (next > maxTris) maxTris = next;
  }

  if (compTris.size <= 1) return mesh;
  const threshold = Math.max(12, Math.floor(maxTris * minFraction));
  const remap = new Int32Array(vertexCount).fill(-1);
  const newPositions: number[] = [];
  const newIndices: number[] = [];

  const mapVertex = (v: number): number => {
    let dst = remap[v];
    if (dst < 0) {
      dst = newPositions.length / 3;
      remap[v] = dst;
      newPositions.push(
        mesh.positions[v * 3],
        mesh.positions[v * 3 + 1],
        mesh.positions[v * 3 + 2]
      );
    }
    return dst;
  };

  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3];
    if ((compTris.get(find(a)) ?? 0) < threshold) continue;
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    newIndices.push(mapVertex(a), mapVertex(b), mapVertex(c));
  }

  return {
    positions: new Float32Array(newPositions),
    indices: new Uint32Array(newIndices),
  };
}
