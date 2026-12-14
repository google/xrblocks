import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';

import {
  RendererHolder,
  type WebGLOrWebGPURenderer,
} from '../core/RendererTypes';
import {UICard} from '../ui/components/UICard';
import {UP} from '../utils/HelperConstants';
import {PlaceInFront} from './PlaceInFront';

interface FakeXRState {
  isPresenting: boolean;
  referenceSpace: XRReferenceSpace | null;
}

function createRendererHolder(initial?: Partial<FakeXRState>) {
  const xrState: FakeXRState = {
    isPresenting: initial?.isPresenting ?? false,
    referenceSpace: initial?.referenceSpace ?? null,
  };
  const fakeRenderer = {
    xr: {
      get isPresenting() {
        return xrState.isPresenting;
      },
      getReferenceSpace: () => xrState.referenceSpace,
    },
  } as unknown as WebGLOrWebGPURenderer;

  return {
    xrState,
    rendererHolder: new RendererHolder(fakeRenderer),
  };
}

function createFrame(viewerPose: XRViewerPose | null): XRFrame {
  return {
    getViewerPose: () => viewerPose,
  } as unknown as XRFrame;
}

function expectVectorClose(
  actual: THREE.Vector3,
  expected: THREE.Vector3,
  digits = 5
) {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  expect(actual.z).toBeCloseTo(expected.z, digits);
}

function expectQuaternionClose(
  actual: THREE.Quaternion,
  expected: THREE.Quaternion,
  digits = 5
) {
  expect(Math.abs(actual.dot(expected))).toBeCloseTo(1, digits);
}

describe('PlaceInFront', () => {
  it('captures parent initial pose and invokes onPlaced on desktop fallback, simulator start, frame-1 settling, and manual place()', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const {rendererHolder} = createRendererHolder();
    const onPlaced = vi.fn();

    const object = new THREE.Object3D();
    object.position.set(0.2, -0.15, -1.2);
    object.rotation.y = Math.PI / 8;
    const initialRotation = object.quaternion.clone();
    const placeInFront = new PlaceInFront({onPlaced});
    object.add(placeInFront);
    scene.add(object);

    // Calling place() before init() fails without invoking onPlaced.
    expect(placeInFront.place()).toBe(false);
    expect(onPlaced).not.toHaveBeenCalled();

    // Desktop fallback init() places immediately and invokes onPlaced.
    placeInFront.init({camera, renderer: rendererHolder});
    expectVectorClose(object.position, new THREE.Vector3(0.2, -0.15, -1.2));
    expectQuaternionClose(object.quaternion, initialRotation);
    expect(onPlaced).toHaveBeenCalledTimes(1);

    // Rotate camera with yaw, pitch, and roll; only yaw should affect placement.
    camera.position.set(1, 1.2, 2);
    camera.rotation.set(-0.4, Math.PI / 2, 0.25, 'YXZ');

    placeInFront.onSimulatorStarted();

    const expectedYaw = new THREE.Quaternion().setFromAxisAngle(
      UP,
      Math.PI / 2
    );
    const initialSimPosition = new THREE.Vector3(0.2, -0.15, -1.2)
      .applyQuaternion(expectedYaw)
      .add(camera.position);
    const expectedQuaternion = expectedYaw.clone().multiply(initialRotation);

    expectVectorClose(object.position, initialSimPosition);
    expectQuaternionClose(object.quaternion, expectedQuaternion);
    expect(onPlaced).toHaveBeenCalledTimes(2);

    // First simulator frame may clamp camera position (e.g. navmesh): settle
    // to the clamped camera pose and invoke onPlaced again.
    camera.position.set(0.49, 1.2, 2);
    placeInFront.update(16);

    const settledPosition = new THREE.Vector3(0.2, -0.15, -1.2)
      .applyQuaternion(expectedYaw)
      .add(camera.position);
    expectVectorClose(object.position, settledPosition);
    expectQuaternionClose(object.quaternion, expectedQuaternion);
    expect(onPlaced).toHaveBeenCalledTimes(3);

    // Subsequent simulator frames do not move the object or re-invoke onPlaced.
    camera.position.set(4, 1.2, 5);
    placeInFront.update(32);
    expectVectorClose(object.position, settledPosition);
    expect(onPlaced).toHaveBeenCalledTimes(3);

    // Manual place() re-places relative to the current camera and invokes onPlaced.
    expect(placeInFront.place()).toBe(true);
    const manualPosition = new THREE.Vector3(0.2, -0.15, -1.2)
      .applyQuaternion(expectedYaw)
      .add(camera.position);
    expectVectorClose(object.position, manualPosition);
    expect(onPlaced).toHaveBeenCalledTimes(4);

    // Manipulation suspend/resume leaves the user-moved pose intact.
    placeInFront.suspend();
    object.position.set(3, 1.5, -2);
    placeInFront.resume();
    placeInFront.update(48);
    expectVectorClose(object.position, new THREE.Vector3(3, 1.5, -2));
    expect(onPlaced).toHaveBeenCalledTimes(4);
  });

  it('skips redundant frame-1 simulator placement when camera horizontal pose is unchanged', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const {rendererHolder} = createRendererHolder();
    const onPlaced = vi.fn();

    const object = new THREE.Object3D();
    object.position.set(0, -0.1, -1.1);
    const placeInFront = new PlaceInFront({onPlaced});
    object.add(placeInFront);
    scene.add(object);

    placeInFront.init({camera, renderer: rendererHolder});
    expect(onPlaced).toHaveBeenCalledTimes(1);

    camera.position.set(0, 1.2, 0);
    camera.rotation.set(0, Math.PI / 6, 0, 'YXZ');
    placeInFront.onSimulatorStarted();
    const placedPosition = object.position.clone();
    expect(onPlaced).toHaveBeenCalledTimes(2);

    // Unchanged position and yaw (even if pitch/roll shifts) does not re-place
    // or double-invoke onPlaced on the first simulator frame.
    camera.rotation.set(-0.2, Math.PI / 6, 0.1, 'YXZ');
    placeInFront.update(16);
    expectVectorClose(object.position, placedPosition);
    expect(onPlaced).toHaveBeenCalledTimes(2);

    // A yaw shift on the first simulator frame does trigger a settling pass.
    placeInFront.onSimulatorStarted();
    expect(onPlaced).toHaveBeenCalledTimes(3);
    camera.rotation.set(0, Math.PI / 3, 0, 'YXZ');
    placeInFront.update(32);
    expect(onPlaced).toHaveBeenCalledTimes(4);
  });

  it('defers XR placement until the first tracked viewer pose and re-places across simulator to XR', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const referenceSpace = {} as XRReferenceSpace;
    const {xrState, rendererHolder} = createRendererHolder({referenceSpace});
    const onPlaced = vi.fn();

    const object = new THREE.Object3D();
    object.position.set(0, -0.1, -1.1);
    const placeInFront = new PlaceInFront({onPlaced});
    object.add(placeInFront);
    scene.add(object);

    placeInFront.init({camera, renderer: rendererHolder});
    expect(onPlaced).toHaveBeenCalledTimes(1);

    // Place for simulator first; unchanged frame 1 does not double-fire onPlaced.
    camera.position.set(0, 1.2, 0);
    placeInFront.onSimulatorStarted();
    placeInFront.update(0);
    const simulatorPosition = object.position.clone();
    expectVectorClose(simulatorPosition, new THREE.Vector3(0, 1.1, -1.1));
    expect(onPlaced).toHaveBeenCalledTimes(2);

    // Transition to WebXR: must not place synchronously or without a viewer pose.
    xrState.isPresenting = true;
    camera.position.set(2, 1.65, -1);
    camera.rotation.set(0.3, -Math.PI / 2, 0, 'YXZ');

    placeInFront.onXRSessionStarted();
    expectVectorClose(object.position, simulatorPosition);
    expect(onPlaced).toHaveBeenCalledTimes(2);

    placeInFront.update(16, undefined);
    expectVectorClose(object.position, simulatorPosition);

    placeInFront.update(32, createFrame(null));
    expectVectorClose(object.position, simulatorPosition);
    expect(onPlaced).toHaveBeenCalledTimes(2);

    xrState.referenceSpace = null;
    placeInFront.update(48, createFrame({} as XRViewerPose));
    expectVectorClose(object.position, simulatorPosition);

    // First frame with both reference space and viewer pose places and notifies.
    xrState.referenceSpace = referenceSpace;
    placeInFront.update(64, createFrame({} as XRViewerPose));

    const expectedYaw = new THREE.Quaternion().setFromAxisAngle(
      UP,
      -Math.PI / 2
    );
    const expectedPosition = new THREE.Vector3(0, -0.1, -1.1)
      .applyQuaternion(expectedYaw)
      .add(camera.position);
    expectVectorClose(object.position, expectedPosition);
    expectQuaternionClose(object.quaternion, expectedYaw);
    expect(onPlaced).toHaveBeenCalledTimes(3);

    // Subsequent XR frames do not keep moving the object.
    camera.position.set(5, 1.8, 3);
    placeInFront.update(80, createFrame({} as XRViewerPose));
    expectVectorClose(object.position, expectedPosition);
    expect(onPlaced).toHaveBeenCalledTimes(3);

    // Ending the session clears any pending deferred placement.
    placeInFront.onXRSessionStarted();
    placeInFront.onXRSessionEnded();
    placeInFront.update(96, createFrame({} as XRViewerPose));
    expectVectorClose(object.position, expectedPosition);
    expect(onPlaced).toHaveBeenCalledTimes(3);
  });

  it('supports explicit offset, nested transformed parents, and dynamic mount during XR', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const referenceSpace = {} as XRReferenceSpace;
    const {rendererHolder} = createRendererHolder({
      isPresenting: true,
      referenceSpace,
    });
    const onPlaced = vi.fn();

    const grandParent = new THREE.Group();
    grandParent.position.set(2, 0.5, -1);
    grandParent.rotation.set(0.2, Math.PI / 3, -0.1);
    grandParent.scale.set(2, 2, 2);
    scene.add(grandParent);

    const object = new THREE.Object3D();
    object.position.set(9, 9, 9);
    object.rotation.y = -Math.PI / 6;
    const initialRotation = object.quaternion.clone();
    const placeInFront = new PlaceInFront({
      offset: {x: 0.1, y: -0.2, z: -1.0},
      onPlaced,
    });
    object.add(placeInFront);
    grandParent.add(object);

    camera.position.set(-1, 1.5, 0.5);
    camera.rotation.set(0.15, Math.PI / 4, 0, 'YXZ');

    // Dynamically mounted while XR is presenting: defers until tracked frame.
    placeInFront.init({camera, renderer: rendererHolder});
    expectVectorClose(object.position, new THREE.Vector3(9, 9, 9));
    expect(onPlaced).not.toHaveBeenCalled();

    placeInFront.update(16, createFrame({} as XRViewerPose));

    const expectedYaw = new THREE.Quaternion().setFromAxisAngle(
      UP,
      Math.PI / 4
    );
    const expectedWorldPosition = new THREE.Vector3(0.1, -0.2, -1.0)
      .applyQuaternion(expectedYaw)
      .add(camera.position);
    const expectedWorldQuaternion = expectedYaw
      .clone()
      .multiply(initialRotation);

    const actualWorldPosition = object.getWorldPosition(new THREE.Vector3());
    const actualWorldQuaternion = object.getWorldQuaternion(
      new THREE.Quaternion()
    );
    expectVectorClose(actualWorldPosition, expectedWorldPosition);
    expectQuaternionClose(actualWorldQuaternion, expectedWorldQuaternion);
    expect(onPlaced).toHaveBeenCalledTimes(1);
  });

  it('can be added directly to a UICard', () => {
    const card = new UICard();
    const placeInFront = new PlaceInFront();
    expect(() => card.add(placeInFront)).not.toThrow();
    expect(card.children).toContain(placeInFront);
  });
});
