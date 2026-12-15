import * as THREE from 'three';

const BOUNDARY_TOLERANCE_METERS = 1e-6;
const INTERSECTION_TOLERANCE = 1e-6;

function cross(a: THREE.Vector2, b: THREE.Vector2, p: THREE.Vector2) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

/** Tests a plane-local (X, Z) point against a polygon, including its boundary. */
export function containsPlanePoint(
  point: THREE.Vector2,
  polygon: readonly THREE.Vector2[]
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j];
    const b = polygon[i];
    if (
      point.x >= Math.min(a.x, b.x) - BOUNDARY_TOLERANCE_METERS &&
      point.x <= Math.max(a.x, b.x) + BOUNDARY_TOLERANCE_METERS &&
      point.y >= Math.min(a.y, b.y) - BOUNDARY_TOLERANCE_METERS &&
      point.y <= Math.max(a.y, b.y) + BOUNDARY_TOLERANCE_METERS &&
      Math.abs(cross(a, b, point)) <=
        BOUNDARY_TOLERANCE_METERS * a.distanceTo(b)
    ) {
      return true;
    }
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** Tests the entire XZ rectangle of plane-local bounds against a simple polygon. */
export function containsPlaneFootprint(
  bounds: THREE.Box3,
  polygon: readonly THREE.Vector2[]
): boolean {
  if (bounds.isEmpty() || polygon.length < 3) return false;
  const corners = [
    new THREE.Vector2(bounds.min.x, bounds.min.z),
    new THREE.Vector2(bounds.max.x, bounds.min.z),
    new THREE.Vector2(bounds.max.x, bounds.max.z),
    new THREE.Vector2(bounds.min.x, bounds.max.z),
  ];
  const midpoint = new THREE.Vector2();
  const crossings: number[] = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    if (!containsPlanePoint(a, polygon)) return false;
    crossings.length = 0;
    crossings.push(0, 1);
    for (let j = 0; j < polygon.length; j++) {
      const c = polygon[j];
      const d = polygon[(j + 1) % polygon.length];
      const startSide = cross(a, b, c);
      const denominator = cross(a, b, d) - startSide;
      if (denominator === 0) continue;
      const polygonFraction = -startSide / denominator;
      const edgeFraction = cross(c, d, a) / denominator;
      if (
        edgeFraction > 0 &&
        edgeFraction < 1 &&
        polygonFraction >= -INTERSECTION_TOLERANCE &&
        polygonFraction <= 1 + INTERSECTION_TOLERANCE
      ) {
        crossings.push(edgeFraction);
      }
    }
    // Vertex contacts can delimit an outside interval without a strict crossing.
    crossings.sort((a, b) => a - b);
    for (let j = 1; j < crossings.length; j++) {
      midpoint.lerpVectors(a, b, (crossings[j - 1] + crossings[j]) / 2);
      if (!containsPlanePoint(midpoint, polygon)) return false;
    }
  }
  return true;
}
