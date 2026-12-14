import * as THREE from 'three';

import {RendererHolder} from '../core/RendererTypes';
import {extractYaw} from '../utils/RotationUtils';
import {TransformScript} from './TransformScript';

const CAMERA_POSITION_EPSILON_SQ = 1e-10;
const CAMERA_YAW_DOT_EPSILON = 1e-6;

export interface PlaceInFrontOptions {
  /**
   * Camera-space offset in meters relative to the viewer's initial horizontal
   * eye pose (negative Z is forward). Defaults to the parent's local `position`
   * when `init()` runs.
   */
  offset?: THREE.Vector3Like;
  /**
   * Called after every successful placement: during `init()` when not
   * presenting WebXR, on `onSimulatorStarted()`, on the first simulator frame
   * if the camera pose settled or changed, on the first tracked WebXR frame
   * after `onXRSessionStarted()`, and on manual `place()` calls.
   */
  onPlaced?: () => void;
}

/**
 * Places its parent once relative to the viewer's initial horizontal eye pose
 * on desktop fallback, simulator start, and the first tracked WebXR frame.
 */
export class PlaceInFront extends TransformScript {
  static dependencies = {camera: THREE.Camera, renderer: RendererHolder};

  private camera?: THREE.Camera;
  private renderer?: RendererHolder['renderer'];
  private readonly hasExplicitOffset: boolean;
  private readonly onPlaced?: () => void;
  private readonly offset = new THREE.Vector3();
  private readonly rotationOffset = new THREE.Quaternion();
  private readonly cameraWorldPosition = new THREE.Vector3();
  private readonly cameraWorldQuaternion = new THREE.Quaternion();
  private readonly cameraYaw = new THREE.Quaternion();
  private readonly lastCameraWorldPosition = new THREE.Vector3();
  private readonly lastCameraYaw = new THREE.Quaternion();
  private readonly targetPosition = new THREE.Vector3();
  private readonly targetQuaternion = new THREE.Quaternion();
  private readonly parentWorldQuaternion = new THREE.Quaternion();
  private capturedInitialOffsets = false;
  private hasPlaced = false;
  private pendingPlacement: 'none' | 'simulator' | 'xr' = 'none';

  constructor(options: PlaceInFrontOptions = {}) {
    super();
    this.hasExplicitOffset = options.offset !== undefined;
    if (options.offset) {
      this.offset.set(options.offset.x, options.offset.y, options.offset.z);
    }
    this.onPlaced = options.onPlaced;
  }

  init({camera, renderer}: {camera: THREE.Camera; renderer: RendererHolder}) {
    this.camera = camera;
    this.renderer = renderer.renderer;
    if (!this.capturedInitialOffsets && this.parent) {
      if (!this.hasExplicitOffset) {
        this.offset.copy(this.parent.position);
      }
      this.rotationOffset.copy(this.parent.quaternion);
      this.capturedInitialOffsets = true;
    }
    if (this.renderer.xr.isPresenting) {
      this.pendingPlacement = 'xr';
    } else {
      this.place();
    }
  }

  onSimulatorStarted() {
    this.place();
    this.pendingPlacement = 'simulator';
  }

  onXRSessionStarted() {
    this.pendingPlacement = 'xr';
  }

  onXRSessionEnded() {
    this.pendingPlacement = 'none';
  }

  update(_time?: number, frame?: XRFrame) {
    if (this.pendingPlacement === 'none' || !this.canUpdate) return;
    if (this.pendingPlacement === 'xr') {
      const referenceSpace = this.renderer?.xr.getReferenceSpace?.();
      if (!referenceSpace || !frame?.getViewerPose(referenceSpace)) return;
      this.pendingPlacement = 'none';
      this.place();
      return;
    }
    this.pendingPlacement = 'none';
    if (this.hasCameraPoseChanged()) {
      this.place();
    }
  }

  /**
   * Places the parent at its configured offset and relative rotation in front
   * of the camera's current horizontal eye pose, then invokes `onPlaced` if
   * placement succeeded.
   */
  place(): boolean {
    const object = this.parent;
    if (!object || !this.camera) return false;

    this.readCameraHorizontalPose(this.cameraWorldPosition, this.cameraYaw);
    this.lastCameraWorldPosition.copy(this.cameraWorldPosition);
    this.lastCameraYaw.copy(this.cameraYaw);
    this.hasPlaced = true;

    this.targetPosition
      .copy(this.offset)
      .applyQuaternion(this.cameraYaw)
      .add(this.cameraWorldPosition);
    this.targetQuaternion.copy(this.cameraYaw).multiply(this.rotationOffset);

    const grandParent = object.parent;
    if (grandParent) {
      grandParent.updateWorldMatrix(true, false);
      grandParent.worldToLocal(this.targetPosition);
      grandParent.getWorldQuaternion(this.parentWorldQuaternion);
      this.targetQuaternion.premultiply(this.parentWorldQuaternion.invert());
    }

    object.position.copy(this.targetPosition);
    object.quaternion.copy(this.targetQuaternion);
    object.updateMatrixWorld();
    this.onPlaced?.();
    return true;
  }

  private readCameraHorizontalPose(
    position: THREE.Vector3,
    yaw: THREE.Quaternion
  ): boolean {
    if (!this.camera) return false;
    this.camera.updateWorldMatrix(true, false);
    this.camera.getWorldPosition(position);
    this.camera.getWorldQuaternion(this.cameraWorldQuaternion);
    extractYaw(this.cameraWorldQuaternion, yaw);
    return true;
  }

  private hasCameraPoseChanged(): boolean {
    if (!this.hasPlaced) return true;
    if (
      !this.readCameraHorizontalPose(this.cameraWorldPosition, this.cameraYaw)
    ) {
      return false;
    }
    return (
      this.cameraWorldPosition.distanceToSquared(this.lastCameraWorldPosition) >
        CAMERA_POSITION_EPSILON_SQ ||
      Math.abs(this.cameraYaw.dot(this.lastCameraYaw)) <
        1 - CAMERA_YAW_DOT_EPSILON
    );
  }
}
