import * as THREE from 'three';

/**
 * Builds an XZ-plane ShapeGeometry whose front-face normal points along +Y,
 * matching WebXR `XRPlane.planeSpace` and `SimulatorPlane` conventions while
 * preserving local `(x, 0, z)` polygon coordinates.
 */
export function createPlaneGeometryFromXZ(
  polygon: readonly {readonly x: number; readonly z: number}[]
): THREE.ShapeGeometry {
  const shape = new THREE.Shape(
    polygon.map((point) => new THREE.Vector2(point.x, -point.z))
  );
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/**
 * Builds an XZ-plane ShapeGeometry from 2D `(x, z)` simulator polygon points
 * with a `+Y` front-face normal.
 */
export function createPlaneGeometryFromVector2(
  polygon: readonly THREE.Vector2[]
): THREE.ShapeGeometry {
  const shape = new THREE.Shape(
    polygon.map((point) => new THREE.Vector2(point.x, -point.y))
  );
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}
