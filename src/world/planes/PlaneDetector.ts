import * as THREE from 'three';

import {
  RendererHolder,
  type WebGLOrWebGPURenderer,
} from '../../core/RendererTypes';
import {Script} from '../../core/Script';
import {disposeMaterial} from '../../utils/ThreeDisposal';
import {WorldOptions} from '../WorldOptions';

import {DetectedPlane} from './DetectedPlane';
import {SimulatorPlane} from './SimulatorPlane';

type PlaneSourceState =
  | {kind: 'idle'}
  | {kind: 'webxr'; session: XRSession; referenceSpace: XRReferenceSpace}
  | {kind: 'simulator'}
  | {kind: 'disposed'};

/**
 * Detects and manages real-world planes provided by the WebXR Plane Detection
 * API. It creates, updates, and removes `Plane` mesh objects in the scene.
 */
export class PlaneDetector extends Script {
  static dependencies = {options: WorldOptions, rendererHolder: RendererHolder};

  /**
   * A map from the WebXR `XRPlane` (or `SimulatorPlane`) object to our custom
   * `DetectedPlane` mesh.
   */
  private _detectedPlanes = new Map<XRPlane | SimulatorPlane, DetectedPlane>();
  private _lastChangedTimes = new WeakMap<DetectedPlane, number>();

  /**
   * The material used for visualizing planes when debugging.
   */
  private _debugMaterial?: THREE.Material;

  private renderer!: WebGLOrWebGPURenderer;
  private sourceState: PlaneSourceState = {kind: 'idle'};

  /**
   * Initializes the PlaneDetector.
   */
  override init({
    options,
    rendererHolder,
  }: {
    options: WorldOptions;
    rendererHolder: RendererHolder;
  }) {
    this.renderer = rendererHolder.renderer;
    this.sourceState = {kind: 'idle'};
    if (options.planes.showDebugVisualizations && !this._debugMaterial) {
      this._debugMaterial = new THREE.MeshBasicMaterial({
        color: 0xffff00,
        wireframe: true,
        side: THREE.DoubleSide,
      });
    }
  }

  override onXRSessionEnded() {
    if (this.sourceState.kind !== 'webxr') return;
    this._clearDetectedPlanes();
    this.sourceState = {kind: 'idle'};
  }

  /**
   * Processes the XRFrame to update plane information.
   */
  override update(_: number, frame?: XRFrame) {
    if (
      this.sourceState.kind === 'disposed' ||
      this.sourceState.kind === 'simulator'
    ) {
      return;
    }
    if (!frame || !frame.detectedPlanes) return;

    if (
      this.sourceState.kind === 'webxr' &&
      this.sourceState.session !== frame.session
    ) {
      this._clearDetectedPlanes();
      this.sourceState = {kind: 'idle'};
    }

    const referenceSpace = this.renderer?.xr.getReferenceSpace() ?? undefined;
    if (!referenceSpace) return;

    this.sourceState = {
      kind: 'webxr',
      session: frame.session,
      referenceSpace,
    };

    const detectedPlanesInFrame = frame.detectedPlanes;
    const planesToRemove = new Set(this._detectedPlanes.keys());

    for (const xrPlane of detectedPlanesInFrame) {
      planesToRemove.delete(xrPlane); // This plane is still active.

      const existingPlaneMesh = this._detectedPlanes.get(xrPlane);

      if (existingPlaneMesh) {
        // Plane already exists, check if it needs an update.
        if (
          xrPlane.lastChangedTime >
          (this._lastChangedTimes.get(existingPlaneMesh) ?? 0)
        ) {
          this._updatePlaneMesh(existingPlaneMesh, xrPlane);
        }
        this._updatePlanePose(
          frame,
          existingPlaneMesh,
          xrPlane,
          referenceSpace
        );
      } else {
        // This is a newly detected plane.
        this._addPlaneMesh(frame, xrPlane, referenceSpace);
      }
    }

    // Remove planes that are no longer detected.
    for (const xrPlane of planesToRemove) {
      this._removePlaneMesh(xrPlane);
    }
  }

  /**
   * Creates and adds a new `Plane` mesh to the scene.
   * @param frame - WebXR frame.
   * @param xrPlane - The new WebXR plane object.
   * @param referenceSpace - Active session reference space.
   */
  private _addPlaneMesh(
    frame: XRFrame,
    xrPlane: XRPlane,
    referenceSpace: XRReferenceSpace
  ) {
    const material =
      this._debugMaterial || new THREE.MeshBasicMaterial({visible: false});
    const planeMesh = new DetectedPlane(xrPlane, material);
    this._lastChangedTimes.set(planeMesh, xrPlane.lastChangedTime);

    this._updatePlanePose(frame, planeMesh, xrPlane, referenceSpace);

    this._detectedPlanes.set(xrPlane, planeMesh);
    this.add(planeMesh);
    return planeMesh;
  }

  /**
   * Updates an existing `DetectedPlane` mesh's geometry.
   * @param planeMesh - The mesh to update.
   * @param xrPlane - The updated plane data.
   */
  private _updatePlaneMesh(planeMesh: DetectedPlane, xrPlane: XRPlane) {
    // Recreate geometry from the new polygon.
    const newVertices = xrPlane.polygon.map((p) => new THREE.Vector2(p.x, p.z));
    const newShape = new THREE.Shape(newVertices);
    const newGeometry = new THREE.ShapeGeometry(newShape);
    newGeometry.rotateX(Math.PI / 2);

    planeMesh.geometry.dispose();
    planeMesh.geometry = newGeometry;
    this._lastChangedTimes.set(planeMesh, xrPlane.lastChangedTime);
  }

  /**
   * Removes a `Plane` mesh from the scene and disposes of its resources.
   * @param xrPlane - The WebXR or simulator plane object to remove.
   */
  private _removePlaneMesh(xrPlane: XRPlane | SimulatorPlane) {
    const planeMesh = this._detectedPlanes.get(xrPlane);
    if (planeMesh) {
      this.disposePlaneMesh(planeMesh);
      this.remove(planeMesh);
      this._detectedPlanes.delete(xrPlane);
    }
  }

  private disposePlaneMesh(planeMesh: DetectedPlane) {
    planeMesh.geometry.dispose();
    disposeMaterial(
      planeMesh.material,
      this._debugMaterial ? new Set([this._debugMaterial]) : undefined
    );
  }

  private _clearDetectedPlanes() {
    for (const plane of Array.from(this._detectedPlanes.keys())) {
      this._removePlaneMesh(plane);
    }
  }

  /**
   * Updates the position and orientation of a `DetectedPlane` mesh from its XR
   * pose.
   * @param frame - The current XRFrame.
   * @param planeMesh - The mesh to update.
   * @param xrPlane - The plane data with the pose.
   * @param referenceSpace - Active session reference space.
   */
  private _updatePlanePose(
    frame: XRFrame,
    planeMesh: DetectedPlane,
    xrPlane: XRPlane,
    referenceSpace: XRReferenceSpace
  ) {
    const pose = frame.getPose(xrPlane.planeSpace, referenceSpace);
    if (pose) {
      planeMesh.position.copy(pose.transform.position);
      planeMesh.quaternion.copy(pose.transform.orientation);
    }
  }

  /**
   * Retrieves a list of detected planes, optionally filtered by a semantic
   * label.
   *
   * @param label - The semantic label to filter by (e.g.,
   *     'floor', 'wall').
   * If null or undefined, all detected planes are returned.
   * @returns An array of `DetectedPlane` objects
   *     matching the criteria.
   */
  get(label?: string) {
    const allPlanes = Array.from(this._detectedPlanes.values());
    if (!label) {
      return allPlanes;
    }
    return allPlanes.filter((plane) => plane.label === label);
  }

  /**
   * Toggles the visibility of the debug meshes for all planes.
   * Requires `showDebugVisualizations` to be true in the options.
   * @param visible - Whether to show or hide the planes.
   */
  showDebugVisualizations(visible = true) {
    if (this._debugMaterial) {
      this.visible = visible;
    }
  }

  private _addSimulatorPlaneMesh(plane: SimulatorPlane) {
    const material =
      this._debugMaterial || new THREE.MeshBasicMaterial({visible: false});
    const planeMesh = new DetectedPlane(null, material, plane);
    if (plane.lastChangedTime !== undefined) {
      this._lastChangedTimes.set(planeMesh, plane.lastChangedTime);
    }
    this._detectedPlanes.set(plane, planeMesh);
    this.add(planeMesh);
    return planeMesh;
  }

  private _updateSimulatorPlaneMesh(
    planeMesh: DetectedPlane,
    plane: SimulatorPlane
  ) {
    planeMesh.simulatorPlane = plane;
    planeMesh.label = plane.label || plane.type;
    planeMesh.orientation = plane.type;
    planeMesh.position.copy(plane.position);
    planeMesh.quaternion.copy(plane.quaternion);

    const prevChangedTime = this._lastChangedTimes.get(planeMesh);
    const shouldRebuildGeometry =
      plane.lastChangedTime === undefined ||
      prevChangedTime === undefined ||
      plane.lastChangedTime !== prevChangedTime;

    if (shouldRebuildGeometry) {
      const newShape = new THREE.Shape(plane.polygon);
      const newGeometry = new THREE.ShapeGeometry(newShape);
      newGeometry.rotateX(Math.PI / 2);
      planeMesh.geometry.dispose();
      planeMesh.geometry = newGeometry;
      if (plane.lastChangedTime !== undefined) {
        this._lastChangedTimes.set(planeMesh, plane.lastChangedTime);
      } else {
        this._lastChangedTimes.delete(planeMesh);
      }
    }
  }

  setSimulatorPlanes(planes: SimulatorPlane[]) {
    if (this.sourceState.kind === 'disposed') return;
    if (this.sourceState.kind !== 'simulator') {
      this._clearDetectedPlanes();
      this.sourceState = {kind: 'simulator'};
    }
    const planesToRemove = new Set(this._detectedPlanes.keys());

    for (const plane of planes) {
      planesToRemove.delete(plane);
      const existing = this._detectedPlanes.get(plane);
      if (existing) {
        this._updateSimulatorPlaneMesh(existing, plane);
      } else {
        this._addSimulatorPlaneMesh(plane);
      }
    }

    for (const plane of planesToRemove) {
      this._removePlaneMesh(plane);
    }
  }

  clearSimulatorPlanes() {
    if (this.sourceState.kind !== 'simulator') return;
    this._clearDetectedPlanes();
    this.sourceState = {kind: 'idle'};
  }

  override dispose() {
    this._clearDetectedPlanes();
    this._debugMaterial?.dispose();
    this._debugMaterial = undefined;
    this.sourceState = {kind: 'disposed'};
  }
}
