import * as THREE from 'three';
import {
  createPlaneGeometryFromVector2,
  createPlaneGeometryFromXZ,
} from './PlaneGeometry';
import {SimulatorPlane} from './SimulatorPlane';

/**
 * Represents a single detected plane in the XR environment. It's a THREE.Mesh
 * that also holds metadata about the plane's properties.
 * Note: This requires chrome://flags/#openxr-spatial-entities to be enabled.
 */
export class DetectedPlane extends THREE.Mesh {
  /**
   * A semantic label for the plane (e.g., 'floor', 'wall', 'ceiling', 'table').
   * Since xrPlane.semanticLabel is readonly, this allows user authoring.
   */
  label?: string;

  /**
   * The orientation of the plane ('Horizontal' or 'Vertical').
   */
  orientation?: XRPlaneOrientation;

  /**
   * @param xrPlane - The plane object from the WebXR API.
   * @param material - The material for the mesh.
   */
  constructor(
    public xrPlane: XRPlane | null,
    material: THREE.Material,
    public simulatorPlane?: SimulatorPlane
  ) {
    let geometry;
    if (xrPlane) {
      geometry = createPlaneGeometryFromXZ(xrPlane.polygon);
    } else if (simulatorPlane) {
      geometry = createPlaneGeometryFromVector2(simulatorPlane.polygon);
    }
    super(geometry, material);
    if (xrPlane) {
      this.label = xrPlane.semanticLabel;
      this.orientation = xrPlane.orientation;
    } else if (simulatorPlane) {
      this.label = simulatorPlane.label || simulatorPlane.type;
      this.orientation = simulatorPlane.type;
      this.position.copy(simulatorPlane.position);
      this.quaternion.copy(simulatorPlane.quaternion);
    }
  }
}
