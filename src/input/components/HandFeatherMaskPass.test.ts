import * as THREE from 'three';
import {describe, expect, it} from 'vitest';

import {HandMeshVisualizationOptions} from '../HandsOptions';
import {
  computeFeatherMaskDimensions,
  computeFeatherPassSteps,
  excludeFromHandFeatherMask,
  HandFeatherMaskPass,
  prepareSceneForFeatherMask,
  restoreSceneAfterFeatherMask,
  updateCenterEyeCamera,
  type HiddenSceneState,
} from './HandFeatherMaskPass';
import {WebGPUHandFeatherMaskPass} from './WebGPUHandFeatherMaskPass';

interface MockRenderRecord {
  target: THREE.RenderTarget | null;
  overrideMaterial: THREE.Material | null;
  background: THREE.Scene['background'];
  fog: THREE.Scene['fog'];
  camera: THREE.Camera;
  cameraMatrixWorldAutoUpdate: boolean;
  xrEnabled: boolean;
  shadowEnabled: boolean;
  toneMapping: THREE.ToneMapping;
  visibleMeshNames: string[];
}

function createStereoEyeCameras() {
  const leftCamera = new THREE.PerspectiveCamera(90, 1, 0.1, 100);
  leftCamera.position.set(-0.032, 1.6, 0);
  leftCamera.updateMatrixWorld(true);
  leftCamera.matrixWorldInverse.copy(leftCamera.matrixWorld).invert();
  (leftCamera as THREE.PerspectiveCamera & {viewport: THREE.Vector4}).viewport =
    new THREE.Vector4(0, 0, 1600, 1600);

  const rightCamera = new THREE.PerspectiveCamera(90, 1, 0.1, 100);
  rightCamera.position.set(0.032, 1.6, 0);
  rightCamera.updateMatrixWorld(true);
  rightCamera.matrixWorldInverse.copy(rightCamera.matrixWorld).invert();
  (
    rightCamera as THREE.PerspectiveCamera & {viewport: THREE.Vector4}
  ).viewport = new THREE.Vector4(1600, 0, 1600, 1600);

  return {leftCamera, rightCamera};
}

function createMockRenderer(isWebGPU: boolean, stereo = false) {
  const originalTarget = new THREE.WebGLRenderTarget(1280, 720);
  let currentTarget: THREE.RenderTarget | null = originalTarget;
  let clearAlpha = 0.75;
  const clearColor = new THREE.Color(0x123456);
  let scissorTest = true;
  const targetsUsed = new Set<THREE.RenderTarget>();
  const materialsUsed = new Set<THREE.Material>();
  const records: MockRenderRecord[] = [];

  const {leftCamera, rightCamera} = createStereoEyeCameras();
  const xrArrayCamera = new THREE.ArrayCamera([leftCamera, rightCamera]);

  const renderer = {
    isWebGLRenderer: !isWebGPU,
    isWebGPURenderer: isWebGPU,
    autoClear: false,
    autoClearColor: false,
    autoClearDepth: true,
    autoClearStencil: true,
    toneMapping: THREE.ACESFilmicToneMapping,
    shadowMap: {enabled: true},
    xr: {
      enabled: true,
      isPresenting: stereo,
      getCamera: () => xrArrayCamera,
    },
    getRenderTarget: () => currentTarget,
    setRenderTarget(value: THREE.RenderTarget | null) {
      currentTarget = value;
      if (value && value !== originalTarget) {
        targetsUsed.add(value);
      }
    },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getDrawingBufferSize: (out: THREE.Vector2) =>
      out.set(stereo ? 3200 : 1280, stereo ? 1600 : 720),
    getClearColor: (out: THREE.Color) => out.copy(clearColor),
    getClearAlpha: () => clearAlpha,
    setClearColor(color: THREE.ColorRepresentation, alpha = 1) {
      clearColor.set(color);
      clearAlpha = alpha;
    },
    getScissorTest: () => scissorTest,
    setScissorTest(value: boolean) {
      scissorTest = value;
    },
    clear() {},
    render(object: THREE.Object3D, camera: THREE.Camera) {
      if (object instanceof THREE.Scene) {
        const visibleMeshNames: string[] = [];
        object.traverseVisible((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          const mat = mesh.material;
          if (Array.isArray(mat)) {
            if (mat.some((m) => m.visible)) visibleMeshNames.push(mesh.name);
          } else if (mat?.visible) {
            visibleMeshNames.push(mesh.name);
          }
        });
        if (object.overrideMaterial) {
          materialsUsed.add(object.overrideMaterial);
        }
        records.push({
          target: currentTarget,
          overrideMaterial: object.overrideMaterial,
          background: object.background,
          fog: object.fog,
          camera,
          cameraMatrixWorldAutoUpdate: camera.matrixWorldAutoUpdate,
          xrEnabled: renderer.xr.enabled,
          shadowEnabled: renderer.shadowMap.enabled,
          toneMapping: renderer.toneMapping,
          visibleMeshNames,
        });
      } else {
        const mat = (object as THREE.Mesh).material;
        if (mat && !Array.isArray(mat)) {
          materialsUsed.add(mat);
        }
      }
    },
  };

  return {
    renderer,
    originalTarget,
    leftCamera,
    rightCamera,
    targetsUsed,
    materialsUsed,
    records,
    getClearColor: () => clearColor,
    getClearAlpha: () => clearAlpha,
    getScissorTest: () => scissorTest,
  };
}

describe('HandFeatherMaskPass helpers', () => {
  it('computes clamped aspect-preserving raw and blur dimensions', () => {
    const desktop = computeFeatherMaskDimensions(1280, 720, 0.25);
    expect(desktop.rawWidth).toBe(256);
    expect(desktop.rawHeight).toBe(144);
    expect(desktop.blurWidth).toBe(128);
    expect(desktop.blurHeight).toBe(72);

    const headset = computeFeatherMaskDimensions(2048, 2048, 0.25);
    expect(headset.rawWidth).toBe(256);
    expect(headset.rawHeight).toBe(256);
    expect(headset.blurWidth).toBe(128);
    expect(headset.blurHeight).toBe(128);
  });

  it('computes aspect-ratio-corrected isotropic dilation and blur steps', () => {
    const steps = computeFeatherPassSteps(1280, 720, 0.06);
    expect(steps.hasFeather).toBe(true);
    expect(steps.dilateStepY).toBeCloseTo(0.03 / 5, 6);
    expect(steps.dilateStepX).toBeCloseTo(steps.dilateStepY * (720 / 1280), 6);
    expect(steps.blurStepY).toBeCloseTo(0.03 / 6, 6);
    expect(steps.blurStepX).toBeCloseTo(steps.blurStepY * (720 / 1280), 6);

    const disabled = computeFeatherPassSteps(1280, 720, 0);
    expect(disabled.hasFeather).toBe(false);
  });

  it('computes a symmetric center-eye camera whose union frustum encloses parallel, asymmetric, and canted stereo eyes', () => {
    const center = new THREE.PerspectiveCamera();

    // Case 1: Symmetric parallel stereo cameras (90 deg FOV, IPD = 64 mm).
    const {leftCamera, rightCamera} = createStereoEyeCameras();
    updateCenterEyeCamera(center, leftCamera, rightCamera);

    expect(center.position.x).toBeCloseTo(0, 5);
    expect(center.position.y).toBeCloseTo(1.6, 5);
    // zOffset = ipd / (rightTan - leftTan) = 0.064 / (1 - (-1)) = 0.032 m behind eyes.
    expect(center.position.z).toBeCloseTo(0.032, 5);

    const clipFromWorld = new THREE.Matrix4().multiplyMatrices(
      center.projectionMatrix,
      center.matrixWorldInverse
    );
    // Points near the far-left edge of the left eye and far-right edge of the
    // right eye must both project inside [-1, 1] NDC of the center eye.
    const leftEdgeWorld = new THREE.Vector3(-0.032 - 0.99, 1.6, -1.0);
    const rightEdgeWorld = new THREE.Vector3(0.032 + 0.99, 1.6, -1.0);
    const projLeft = leftEdgeWorld.clone().applyMatrix4(clipFromWorld);
    const projRight = rightEdgeWorld.clone().applyMatrix4(clipFromWorld);
    expect(projLeft.x).toBeGreaterThanOrEqual(-1.0);
    expect(projLeft.x).toBeLessThan(0);
    expect(projRight.x).toBeLessThanOrEqual(1.0);
    expect(projRight.x).toBeGreaterThan(0);
    expect(projLeft.x).toBeCloseTo(-projRight.x, 5);

    // Case 2: Canted + asymmetric stereo eyes (typical XR headset optics).
    const cantedLeft = new THREE.PerspectiveCamera();
    cantedLeft.near = 0.1;
    cantedLeft.far = 50;
    cantedLeft.position.set(-0.032, 1.6, 0);
    cantedLeft.rotation.y = THREE.MathUtils.degToRad(8);
    cantedLeft.updateMatrixWorld(true);
    cantedLeft.matrixWorldInverse.copy(cantedLeft.matrixWorld).invert();
    cantedLeft.projectionMatrix.makePerspective(
      -0.125,
      0.095,
      0.1,
      -0.1,
      0.1,
      50
    );

    const cantedRight = new THREE.PerspectiveCamera();
    cantedRight.near = 0.1;
    cantedRight.far = 50;
    cantedRight.position.set(0.032, 1.6, 0);
    cantedRight.rotation.y = THREE.MathUtils.degToRad(-8);
    cantedRight.updateMatrixWorld(true);
    cantedRight.matrixWorldInverse.copy(cantedRight.matrixWorld).invert();
    cantedRight.projectionMatrix.makePerspective(
      -0.095,
      0.125,
      0.1,
      -0.1,
      0.1,
      50
    );

    updateCenterEyeCamera(center, cantedLeft, cantedRight);
    expect(center.position.x).toBeCloseTo(0, 5);
    expect(center.position.y).toBeCloseTo(1.6, 5);
    expect(center.position.z).toBeGreaterThan(0);
    // Midpoint orientation between +8 deg and -8 deg is identity (0 deg yaw).
    expect(center.quaternion.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 5);
  });

  it('hides excluded objects and invisible materials without hiding visible child meshes', () => {
    const scene = new THREE.Scene();

    const excludedGroup = new THREE.Group();
    excludeFromHandFeatherMask(excludedGroup);
    const excludedChild = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial()
    );
    excludedChild.name = 'excluded_hand';
    excludedGroup.add(excludedChild);

    const invisibleParentMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
    });
    const invisibleParent = new THREE.Mesh(
      new THREE.BoxGeometry(),
      invisibleParentMat
    );
    invisibleParent.name = 'hit_proxy';
    const visibleChild = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial()
    );
    visibleChild.name = 'visible_child';
    invisibleParent.add(visibleChild);

    const zeroOpacityMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
    });
    const transitionSphere = new THREE.Mesh(
      new THREE.SphereGeometry(),
      zeroOpacityMat
    );
    transitionSphere.name = 'ar_transition';

    scene.add(excludedGroup, invisibleParent, transitionSphere);

    const hidden: HiddenSceneState = {objects: [], materials: []};
    prepareSceneForFeatherMask(scene, hidden);

    expect(excludedGroup.visible).toBe(false);
    expect(invisibleParent.visible).toBe(true);
    expect(invisibleParentMat.visible).toBe(false);
    expect(visibleChild.visible).toBe(true);
    expect((visibleChild.material as THREE.Material).visible).toBe(true);
    expect(zeroOpacityMat.visible).toBe(false);

    restoreSceneAfterFeatherMask(hidden);

    expect(excludedGroup.visible).toBe(true);
    expect(invisibleParentMat.visible).toBe(true);
    expect(zeroOpacityMat.visible).toBe(true);
  });
});

describe.each([
  ['WebGL', false, HandFeatherMaskPass],
  ['WebGPU', true, WebGPUHandFeatherMaskPass],
] as const)('%s HandFeatherMaskPass', (_label, isWebGPU, PassCtor) => {
  it('skips rendering when no stylized hands are visible', () => {
    const mock = createMockRenderer(isWebGPU, false);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    const pass = new PassCtor(
      new HandMeshVisualizationOptions({compositeMode: 'feathered'})
    );

    try {
      pass.render(mock.renderer as never, scene, camera, false);
      expect(pass.state.active).toBe(false);
      expect(mock.records).toHaveLength(0);
      expect(mock.renderer.getRenderTarget()).toBe(mock.originalTarget);
    } finally {
      pass.dispose();
      mock.originalTarget.dispose();
    }
  });

  it('renders scene with overrideMaterial, excludes hands/invisible meshes, restores all state, and disposes cleanly', () => {
    const mock = createMockRenderer(isWebGPU, false);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x223344);
    scene.fog = new THREE.Fog(0x112233, 1, 10);

    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(),
      new THREE.MeshBasicMaterial()
    );
    panel.name = 'virtual_panel';

    const hand = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial()
    );
    hand.name = 'stylized_hand';
    excludeFromHandFeatherMask(hand);

    const arFadeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(),
      new THREE.MeshBasicMaterial({transparent: true, opacity: 0})
    );
    arFadeSphere.name = 'transition_sphere';

    scene.add(panel, hand, arFadeSphere);

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(0, 1.5, 0.5);
    camera.updateMatrixWorld(true);
    const pass = new PassCtor(
      new HandMeshVisualizationOptions({compositeMode: 'feathered'})
    );

    try {
      pass.render(mock.renderer as never, scene, camera, true);

      expect(pass.state.active).toBe(true);
      const expectedClipFromWorld = new THREE.Matrix4().multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse
      );
      expect(pass.state.clipFromWorld.elements).toEqual(
        expectedClipFromWorld.elements
      );

      // Exactly 1 scene render pass in mono using flat overrideMaterial.
      expect(mock.records).toHaveLength(1);
      expect(mock.records[0].overrideMaterial).not.toBeNull();
      expect(mock.records[0].background).toBeNull();
      expect(mock.records[0].fog).toBeNull();
      expect(mock.records[0].xrEnabled).toBe(false);
      expect(mock.records[0].shadowEnabled).toBe(false);
      expect(mock.records[0].toneMapping).toBe(THREE.NoToneMapping);
      expect(mock.records[0].visibleMeshNames).toEqual(['virtual_panel']);

      // Renderer and scene state are fully restored after the pass.
      expect(scene.overrideMaterial).toBeNull();
      expect(scene.background).toEqual(new THREE.Color(0x223344));
      expect(scene.fog).toBeInstanceOf(THREE.Fog);
      expect(hand.visible).toBe(true);
      expect((arFadeSphere.material as THREE.Material).visible).toBe(true);
      expect(mock.renderer.getRenderTarget()).toBe(mock.originalTarget);
      expect(mock.renderer.xr.enabled).toBe(true);
      expect(mock.renderer.shadowMap.enabled).toBe(true);
      expect(mock.renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
      expect(mock.renderer.autoClear).toBe(false);
      expect(mock.renderer.autoClearColor).toBe(false);
      expect(mock.getClearColor().getHex()).toBe(0x123456);
      expect(mock.getClearAlpha()).toBe(0.75);
      expect(mock.getScissorTest()).toBe(true);

      // All internally owned targets and materials dispose cleanly.
      const disposed = new Set<object>();
      for (const res of [...mock.targetsUsed, ...mock.materialsUsed]) {
        res.addEventListener('dispose', () => disposed.add(res));
      }
      pass.dispose();
      expect(pass.state.active).toBe(false);
      for (const res of [...mock.targetsUsed, ...mock.materialsUsed]) {
        expect(disposed.has(res)).toBe(true);
      }
    } finally {
      pass.dispose();
      mock.originalTarget.dispose();
    }
  });

  it('renders only a single center-eye occupancy pass in stereo WebXR so both eyes share identical feathering', () => {
    const mock = createMockRenderer(isWebGPU, true);
    const scene = new THREE.Scene();
    scene.add(
      new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial())
    );
    const fallbackCamera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    const pass = new PassCtor(
      new HandMeshVisualizationOptions({compositeMode: 'feathered'})
    );

    try {
      pass.render(mock.renderer as never, scene, fallbackCamera, true);

      expect(pass.state.active).toBe(true);
      // Only ONE scene occupancy pass runs in stereo XR using the center eye.
      expect(mock.records).toHaveLength(1);
      const maskCam = mock.records[0].camera as THREE.PerspectiveCamera;
      expect(maskCam).not.toBe(mock.leftCamera);
      expect(maskCam).not.toBe(mock.rightCamera);
      expect(maskCam.position.x).toBeCloseTo(0, 5);
      expect(maskCam.position.y).toBeCloseTo(1.6, 5);
      expect(maskCam.position.z).toBeCloseTo(0.032, 5);
      expect(mock.records[0].cameraMatrixWorldAutoUpdate).toBe(false);

      const expectedClipFromWorld = new THREE.Matrix4().multiplyMatrices(
        maskCam.projectionMatrix,
        maskCam.matrixWorldInverse
      );
      expect(pass.state.clipFromWorld.elements).toEqual(
        expectedClipFromWorld.elements
      );
      expect(mock.renderer.xr.enabled).toBe(true);
    } finally {
      pass.dispose();
      mock.originalTarget.dispose();
    }
  });
});
