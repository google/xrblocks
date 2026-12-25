import * as THREE from 'three';
import {WaitFrame} from '../core/components/WaitFrame';
import {
  CARD_ANCHORS,
  getResolvedUICardSize,
  UICard,
} from '../ui/components/UICard';
import {PlaneDetector} from './planes/PlaneDetector';
import {MeshDetector} from './mesh/MeshDetector';
import {DetectedPlane} from './planes/DetectedPlane';
import {
  containsPlaneFootprint,
  containsPlanePoint,
} from './planes/PlaneFootprint';
import {durationToMs, type DurationLike} from '../utils/TemporalPolyfill';

const ORTHOGONALITY_TOLERANCE = 1e-6;
const RETRY_INTERVAL_SECONDS = 0.25;
const RETRY_TOLERANCE_SECONDS = 1e-6;
const MIN_DISTANCE_METERS = 0.75;
const MAX_DISTANCE_METERS = 3;
const PREFERRED_DISTANCE_METERS = 1.5;
const MIN_COMFORT_DISTANCE_METERS = 1.1;

// Keep the existing ranking: prefer tables, then other surfaces, then floors.
const TABLE_SCORE = 100;
const OTHER_SURFACE_SCORE = 50;
const HEIGHT_WEIGHT = 20;
const ABOVE_CAMERA_PENALTY = 100;
const ALIGNMENT_WEIGHT = 50;
const BEHIND_CAMERA_PENALTY = 1000;
const DISTANCE_WEIGHT = 10;
const TOO_CLOSE_PENALTY = 60;

/** A pose relative to the current parent, or the reason no pose was found. */
export type HorizontalPlacementResult =
  | {
      ok: true;
      plane: DetectedPlane;
      position: THREE.Vector3;
      quaternion: THREE.Quaternion;
    }
  | {ok: false; reason: 'no-plane' | 'no-bounds' | 'no-fit' | 'blocked'};

/**
 * Places an object onto a suitable horizontal plane in the environment.
 * It prioritizes planes in front of the user, prefers tables/elevated surfaces over floors,
 * and checks visible scene meshes for overlap, excluding the detected room mesh.
 * If placement fails in the current frame, it continues retrying frame-by-frame until the timeout is reached.
 *
 * ### Algorithm Details:
 * 1. **Filter Horizontal Surfaces**: Fetches all planes and filters for horizontal surfaces, completely skipping
 *    any upside-down planes (whose normal y-component points downwards).
 * 2. **Obstacle Gathering**: Traverses the active Three.js scene to identify visible collidable meshes, including
 *    all other detected plane meshes (excluding the placement plane itself) and excluding user rigs/helpers.
 * 3. **User-Centric Grid Sampling**: For each horizontal plane, projects the user's position onto the plane, restricts
 *    the sampling range to a 3.0-meter radius bounding box centered around this projection, and grid-samples coordinates
 *    strictly within the plane's polygon boundaries.
 * 4. **Priority Scoring**: Assigns scores to sampled candidates, prioritizing elevated surfaces (tables over floors)
 *    located comfortably in front of the user (0.75m to 3.0m range, pointing in camera look direction).
 * 5. **Validation & Collision Check**: Evaluates candidate poses in descending score order without moving the object.
 *    Validates placement against the bounds of collidable obstacles.
 * 6. **Frame Yielding & Retry**: If no candidates succeed in the current frame, yields to the next frame via `waitFrame`
 *    and repeats the process until a clean spot is found or the timeout is reached.
 *
 * @param objectToPlace - The Three.js Object3D to place.
 * @param camera - The current active camera (to evaluate user position and look direction).
 * @param scene - The active scene containing all collidable obstacles.
 * @param planes - The PlaneDetector instance providing detected real-world planes.
 * @param meshes - The MeshDetector subtree to exclude from obstacle checks.
 * @param waitFrame - The WaitFrame component to yield execution between frames.
 * @param timeout - Timeout duration as a Temporal.Duration or Temporal.DurationLike object (defaults to 500ms).
 * @param gridSteps - Number of steps along each axis for grid sampling candidate positions.
 * @returns A promise resolving to true if successfully placed, false otherwise.
 */
export async function placeOnHorizontalSurface(
  objectToPlace: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Object3D,
  planes: PlaneDetector | undefined,
  meshes: MeshDetector | undefined,
  waitFrame: WaitFrame,
  timer: THREE.Timer,
  timeout: DurationLike,
  gridSteps: number
): Promise<boolean> {
  const timeoutSeconds = durationToMs(timeout) / 1000;
  const startElapsed = timer.getElapsed();
  let lastAttemptElapsed: number | undefined;
  let lastEvaluatedPlanes: DetectedPlane[] | undefined;
  let lastPlaneChangedTimes: number[] | undefined;

  while (true) {
    // Check timeout at the start of each frame loop
    const elapsed = timer.getElapsed() - startElapsed;
    if (elapsed >= timeoutSeconds) {
      return false;
    }

    const horizontalPlanes = getHorizontalPlanes(planes);

    if (horizontalPlanes.length === 0) {
      await waitFrame.waitFrame();
      continue;
    }

    // Real-world AR planes update a few times per second; throttle unchanged
    // retry sweeps so blocked 30s placement timeouts do not consume CPU budget
    // on every 72/90 Hz XR frame.
    if (
      lastAttemptElapsed !== undefined &&
      elapsed > lastAttemptElapsed &&
      elapsed - lastAttemptElapsed <
        RETRY_INTERVAL_SECONDS - RETRY_TOLERANCE_SECONDS &&
      !havePlanesChanged(
        horizontalPlanes,
        lastEvaluatedPlanes,
        lastPlaneChangedTimes
      )
    ) {
      await waitFrame.waitFrame();
      continue;
    }
    lastAttemptElapsed = elapsed;
    lastEvaluatedPlanes = horizontalPlanes;
    lastPlaneChangedTimes = horizontalPlanes.map(
      (plane) =>
        plane.xrPlane?.lastChangedTime ??
        plane.simulatorPlane?.lastChangedTime ??
        0
    );

    const result = findHorizontalPlacement(
      objectToPlace,
      camera,
      scene,
      horizontalPlanes,
      meshes,
      gridSteps,
      'center',
      () => timer.getElapsed() - startElapsed >= timeoutSeconds
    );
    if (result.ok) {
      objectToPlace.position.copy(result.position);
      objectToPlace.quaternion.copy(result.quaternion);
      if (!objectToPlace.matrixAutoUpdate) objectToPlace.updateMatrix();
      objectToPlace.updateMatrixWorld(true);
      return true;
    }
    await waitFrame.waitFrame();
  }
}

export function findHorizontalPlacement(
  objectToPlace: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Object3D,
  horizontalPlanes: readonly DetectedPlane[],
  meshes: MeshDetector | undefined,
  gridSteps: number,
  support: 'center' | 'footprint',
  timedOut?: () => boolean
): HorizontalPlacementResult {
  if (!horizontalPlanes.length) return {ok: false, reason: 'no-plane'};
  const localSubtreeBoxes = collectSubtreeLocalBoxes(objectToPlace);
  if (!localSubtreeBoxes.length) return {ok: false, reason: 'no-bounds'};

  objectToPlace.parent?.updateWorldMatrix(true, false);
  const parentWorldMatrix =
    objectToPlace.parent?.matrixWorld ?? IDENTITY_MATRIX;
  const determinant = parentWorldMatrix.determinant();
  const {scale} = objectToPlace;
  if (
    !Number.isFinite(determinant) ||
    determinant === 0 ||
    scale.x === 0 ||
    scale.y === 0 ||
    scale.z === 0
  ) {
    return {ok: false, reason: 'no-fit'};
  }
  const parentInverse = parentWorldMatrix.clone().invert();

  // Gather all visible collidable obstacles from the scene graph
  const collidableObjects: THREE.Object3D[] = [];
  const collectObstacles = (child: THREE.Object3D): void => {
    if (!child.visible || child.userData.xrblocksPrivate === true) return;
    if (child === objectToPlace || child === meshes || child === camera) return;
    if (
      child.name &&
      (child.name.includes('controller') ||
        child.name.includes('reticle') ||
        child.name.includes('helper'))
    ) {
      return;
    }
    if ('isMesh' in child && child.isMesh) {
      collidableObjects.push(child);
    }
    for (const descendant of child.children) collectObstacles(descendant);
  };
  collectObstacles(scene);

  // Generate and score candidate positions on all horizontal planes
  const candidates: {
    plane: DetectedPlane;
    polygon: THREE.Vector2[];
    planeInverse: THREE.Matrix4;
    normal: THREE.Vector3;
    point: THREE.Vector3;
    score: number;
  }[] = [];

  const cameraPos = camera.getWorldPosition(new THREE.Vector3());
  const cameraForward = camera.getWorldDirection(new THREE.Vector3());
  // Keep the original half-open grid for point placement. A supported model
  // can have its pivot on any edge, including the maximum X or Z boundary.
  const acceptsPoint =
    support === 'footprint' ? containsPlanePoint : isPointInPolygon;
  const localCameraScratch = new THREE.Vector3();
  const worldPtScratch = new THREE.Vector3();
  const toPointScratch = new THREE.Vector3();

  for (const plane of horizontalPlanes) {
    const polygon = getLocalPolygon(plane);
    if (polygon.length < 3 || plane.matrixWorld.determinant() === 0) continue;
    const planeInverse = plane.matrixWorld.clone().invert();
    const normal = new THREE.Vector3(0, 1, 0).transformDirection(
      plane.matrixWorld
    );

    // Convert camera pos to local plane coordinates to center our grid around the user
    const localCameraPos = localCameraScratch
      .copy(cameraPos)
      .applyMatrix4(planeInverse);
    const localProjected = new THREE.Vector2(
      localCameraPos.x,
      localCameraPos.z
    );

    let polygonMinX = Infinity;
    let polygonMaxX = -Infinity;
    let polygonMinY = Infinity;
    let polygonMaxY = -Infinity;
    for (const p of polygon) {
      if (p.x < polygonMinX) polygonMinX = p.x;
      if (p.x > polygonMaxX) polygonMaxX = p.x;
      if (p.y < polygonMinY) polygonMinY = p.y;
      if (p.y > polygonMaxY) polygonMaxY = p.y;
    }

    // Convert the search radius in meters to local plane units.
    const planeScale = worldPtScratch.setFromMatrixScale(plane.matrixWorld);
    const xRadius = MAX_DISTANCE_METERS / planeScale.x;
    const zRadius = MAX_DISTANCE_METERS / planeScale.z;
    const minX = Math.max(polygonMinX, localProjected.x - xRadius);
    const maxX = Math.min(polygonMaxX, localProjected.x + xRadius);
    const minY = Math.max(polygonMinY, localProjected.y - zRadius);
    const maxY = Math.min(polygonMaxY, localProjected.y + zRadius);

    // If restricted bounds are invalid, the plane is completely out of range
    if (minX >= maxX || minY >= maxY) {
      continue;
    }

    // Grid sampling within restricted bounding box
    const localPoints: THREE.Vector2[] = [];

    // Try user's local projection point first if it is inside the polygon
    if (acceptsPoint(localProjected, polygon)) {
      localPoints.push(localProjected);
    }

    // Try plane center if it lies within our restricted search bounds
    const center = new THREE.Vector2(
      (polygonMinX + polygonMaxX) / 2,
      (polygonMinY + polygonMaxY) / 2
    );
    if (
      center.x >= minX &&
      center.x <= maxX &&
      center.y >= minY &&
      center.y <= maxY
    ) {
      if (acceptsPoint(center, polygon)) {
        localPoints.push(center);
      }
    }

    for (let i = 0; i < gridSteps; i++) {
      const x = minX + (i / (gridSteps - 1)) * (maxX - minX);
      for (let j = 0; j < gridSteps; j++) {
        const z = minY + (j / (gridSteps - 1)) * (maxY - minY);
        const candidatePt = new THREE.Vector2(x, z);
        if (acceptsPoint(candidatePt, polygon)) {
          localPoints.push(candidatePt);
        }
      }
    }

    // 1. Table vs Floor preference (constant per plane)
    const label = (plane.label || '').toLowerCase();
    let semanticScore = OTHER_SURFACE_SCORE;
    if (label === 'table' || label === 'desk' || label === 'counter') {
      semanticScore = TABLE_SCORE;
    } else if (label === 'floor') {
      semanticScore = 0;
    }

    for (const localPt of localPoints) {
      const worldPt = worldPtScratch
        .set(localPt.x, 0, localPt.y)
        .applyMatrix4(plane.matrixWorld);

      // 2. Height preferences (tables are elevated horizontal planes)
      const heightDiff = worldPt.y - cameraPos.y;
      const heightScore =
        worldPt.y * HEIGHT_WEIGHT -
        Math.max(0, heightDiff) * ABOVE_CAMERA_PENALTY;

      // 3. User's look direction alignment (prioritize spots in front of user)
      const toPoint = toPointScratch.copy(worldPt).sub(cameraPos);
      const distance = toPoint.length();

      // Hard Distance Cutoff: Skip candidates too close or too far
      if (distance < MIN_DISTANCE_METERS || distance > MAX_DISTANCE_METERS) {
        continue;
      }

      const alignment = toPoint.multiplyScalar(1 / distance).dot(cameraForward);

      const alignmentScore =
        alignment >= 0 ? alignment * ALIGNMENT_WEIGHT : -BEHIND_CAMERA_PENALTY;

      const distancePenalty =
        Math.max(0, MIN_COMFORT_DISTANCE_METERS - distance) *
          TOO_CLOSE_PENALTY +
        Math.abs(distance - PREFERRED_DISTANCE_METERS) * DISTANCE_WEIGHT;

      const score =
        semanticScore + heightScore + alignmentScore - distancePenalty;

      candidates.push({
        plane,
        polygon,
        planeInverse,
        normal,
        point: worldPt.clone(),
        score,
      });
    }
  }

  if (!candidates.length) return {ok: false, reason: 'no-fit'};

  // Sort all candidates in descending order of their score
  candidates.sort((a, b) => b.score - a.score);

  // An ancestor mesh's aggregate bounds always include the moving object.
  const hasAncestorObstacle = collidableObjects.some((obstacle) =>
    isDescendantOf(objectToPlace, obstacle)
  );

  // Scratch box reused while evaluating the first candidate. Obstacle bounds
  // only get cached once a candidate has been rejected, so the common
  // first-candidate success never pays for the cache. The cache lives inside
  // the frame loop so it is rebuilt after yielding, picking up obstacles that
  // moved in the meantime.
  const obstacleBox = new THREE.Box3();
  let obstacleBounds: Map<THREE.Object3D, THREE.Box3> | undefined;

  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const upVector = new THREE.Vector3();
  const forwardVector = new THREE.Vector3();
  const rightVector = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const rootMatrix = new THREE.Matrix4();
  const nodeMatrix = new THREE.Matrix4();
  const transformedNodeBox = new THREE.Box3();
  const collisionBox = new THREE.Box3();
  const planeBounds = new THREE.Box3();

  function measureBounds(bounds: THREE.Box3) {
    bounds.makeEmpty();
    for (const entry of localSubtreeBoxes) {
      nodeMatrix.multiplyMatrices(rootMatrix, entry.relMatrix);
      transformedNodeBox.copy(entry.box).applyMatrix4(nodeMatrix);
      bounds.union(transformedNodeBox);
    }
  }

  let failure: 'no-fit' | 'blocked' = 'no-fit';
  for (const cand of candidates) {
    if (timedOut?.()) break;

    // Both world directions must be representable by a single local rotation.
    upVector.copy(cand.normal).transformDirection(parentInverse);
    forwardVector.copy(cameraPos).sub(cand.point).projectOnPlane(cand.normal);
    if (forwardVector.lengthSq() < Number.EPSILON) {
      // Directly below the viewer there is no unique facing direction.
      forwardVector.setFromMatrixColumn(cand.plane.matrixWorld, 2);
    }
    forwardVector.transformDirection(parentInverse);
    if (Math.abs(upVector.dot(forwardVector)) > ORTHOGONALITY_TOLERANCE)
      continue;
    rightVector.crossVectors(upVector, forwardVector).normalize();
    rotationMatrix.makeBasis(rightVector, upVector, forwardVector);
    quaternion.setFromRotationMatrix(rotationMatrix).normalize();

    // Measure at the world origin using the actual parent and unchanged local scale.
    rootMatrix
      .compose(ZERO_VECTOR, quaternion, objectToPlace.scale)
      .premultiply(parentWorldMatrix)
      .setPosition(ZERO_VECTOR);
    measureBounds(collisionBox);
    if (!hasFiniteBounds(collisionBox)) continue;

    if (support === 'footprint' || cand.normal.y !== 1) {
      // Use the original boxes: rotating the world AABB inflates tight fits.
      rootMatrix.setPosition(cand.point).premultiply(cand.planeInverse);
      measureBounds(planeBounds);
      if (
        support === 'footprint' &&
        !containsPlaneFootprint(planeBounds, cand.polygon)
      )
        continue;
      position
        .setFromMatrixColumn(cand.plane.matrixWorld, 1)
        .multiplyScalar(-planeBounds.min.y)
        .add(cand.point);
    } else {
      position.copy(cand.point);
      position.y -= collisionBox.min.y;
    }
    collisionBox.translate(position);
    if (hasAncestorObstacle) return {ok: false, reason: 'blocked'};

    let collision = false;
    for (const obstacle of collidableObjects) {
      if (obstacle === cand.plane) {
        continue;
      }
      let bounds = obstacleBounds?.get(obstacle);
      if (!bounds) {
        obstacle.updateWorldMatrix(true, false);
        bounds = obstacleBox.setFromObject(obstacle);
        if (obstacleBounds) {
          bounds = bounds.clone();
          obstacleBounds.set(obstacle, bounds);
        }
      }
      if (collisionBox.intersectsBox(bounds)) {
        collision = true;
        break;
      }
    }

    if (!collision) {
      position.applyMatrix4(parentInverse);
      if (!Number.isFinite(position.lengthSq())) continue;
      return {ok: true, plane: cand.plane, position, quaternion};
    }
    failure = 'blocked';

    // Start caching only once a candidate has been rejected, since more
    // candidates will now be tested against the same obstacles.
    obstacleBounds ??= new Map();
  }
  return {ok: false, reason: failure};
}

export function getHorizontalPlanes(
  planes: PlaneDetector | undefined
): DetectedPlane[] {
  if (!planes) return [];
  return planes.get().filter((plane) => {
    const orientation = plane.orientation?.toLowerCase();
    const label = plane.label?.toLowerCase();
    if (orientation === 'vertical' || label === 'ceiling') return false;
    plane.updateWorldMatrix(true, false);
    if (planeUp.setFromMatrixColumn(plane.matrixWorld, 1).y <= 0) return false;
    return (
      orientation === 'horizontal' ||
      label === 'floor' ||
      label === 'table' ||
      label === 'desk' ||
      label === 'counter' ||
      label === 'horizontal'
    );
  });
}

// --- Helper Functions ---

const IDENTITY_MATRIX = new THREE.Matrix4();
const planeUp = new THREE.Vector3();
const ZERO_VECTOR = new THREE.Vector3();
const xrPlanePolygonCache = new WeakMap<
  XRPlane,
  {lastChangedTime: number; polygon: THREE.Vector2[]}
>();

interface SubtreeLocalBox {
  box: THREE.Box3;
  relMatrix: THREE.Matrix4;
}

function havePlanesChanged(
  current: DetectedPlane[],
  prevPlanes: DetectedPlane[] | undefined,
  prevChangedTimes: number[] | undefined
): boolean {
  if (
    !prevPlanes ||
    !prevChangedTimes ||
    current.length !== prevPlanes.length
  ) {
    return true;
  }
  for (let i = 0; i < current.length; i++) {
    if (
      current[i] !== prevPlanes[i] ||
      (current[i].xrPlane?.lastChangedTime ??
        current[i].simulatorPlane?.lastChangedTime ??
        0) !== prevChangedTimes[i]
    ) {
      return true;
    }
  }
  return false;
}

function getLocalPolygon(plane: DetectedPlane): THREE.Vector2[] {
  if (plane.simulatorPlane) {
    return plane.simulatorPlane.polygon;
  } else if (plane.xrPlane) {
    const xrPlane = plane.xrPlane;
    const cached = xrPlanePolygonCache.get(xrPlane);
    if (cached && cached.lastChangedTime === xrPlane.lastChangedTime) {
      return cached.polygon;
    }
    const polygon = xrPlane.polygon.map((p) => new THREE.Vector2(p.x, p.z));
    xrPlanePolygonCache.set(xrPlane, {
      lastChangedTime: xrPlane.lastChangedTime,
      polygon,
    });
    return polygon;
  }
  return [];
}

function isPointInPolygon(
  point: THREE.Vector2,
  polygon: THREE.Vector2[]
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x,
      yi = polygon[i].y;
    const xj = polygon[j].x,
      yj = polygon[j].y;

    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isDescendantOf(
  child: THREE.Object3D,
  parent: THREE.Object3D
): boolean {
  let current = child.parent;
  while (current) {
    if (current === parent) return true;
    current = current.parent;
  }
  return false;
}

function collectSubtreeLocalBoxes(root: THREE.Object3D): SubtreeLocalBox[] {
  const entries: SubtreeLocalBox[] = [];

  function traverse(node: THREE.Object3D, relMatrix: THREE.Matrix4) {
    if (
      (node !== root && !node.visible) ||
      node.userData.xrblocksPrivate === true
    ) {
      return;
    }

    const boundedObject = node as THREE.Object3D & {
      boundingBox?: THREE.Box3 | null;
      computeBoundingBox?: () => void;
    };
    if (boundedObject.boundingBox === null) {
      boundedObject.computeBoundingBox?.();
    }

    if (node instanceof UICard) {
      // A card's private render meshes may not exist until it is shown.
      const size = getResolvedUICardSize(node);
      if (size) {
        const x = -CARD_ANCHORS[node.anchorX] * size.width;
        const y = -CARD_ANCHORS[node.anchorY] * size.height;
        entries.push({
          box: new THREE.Box3(
            new THREE.Vector3(x, y, 0),
            new THREE.Vector3(x + size.width, y + size.height, 0)
          ),
          relMatrix,
        });
      }
    } else if (boundedObject.boundingBox?.isBox3) {
      if (!boundedObject.boundingBox.isEmpty()) {
        entries.push({
          box: boundedObject.boundingBox,
          relMatrix: relMatrix.clone(),
        });
      }
    } else {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) {
          mesh.geometry.computeBoundingBox();
        }
        if (mesh.geometry.boundingBox && !mesh.geometry.boundingBox.isEmpty()) {
          entries.push({
            box: mesh.geometry.boundingBox,
            relMatrix: relMatrix.clone(),
          });
        }
      }
    }

    for (const child of node.children) {
      const childMatrix = new THREE.Matrix4();
      if (child.matrixAutoUpdate) {
        childMatrix.compose(child.position, child.quaternion, child.scale);
      } else {
        childMatrix.copy(child.matrix);
      }
      traverse(child, childMatrix.premultiply(relMatrix));
    }
  }

  traverse(root, IDENTITY_MATRIX);
  return entries;
}

function hasFiniteBounds(box: THREE.Box3): boolean {
  return (
    !box.isEmpty() &&
    Number.isFinite(box.min.x) &&
    Number.isFinite(box.min.y) &&
    Number.isFinite(box.min.z) &&
    Number.isFinite(box.max.x) &&
    Number.isFinite(box.max.y) &&
    Number.isFinite(box.max.z)
  );
}
