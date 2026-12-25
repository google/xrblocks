import * as THREE from 'three';
import {describe, expect, it} from 'vitest';

import {HandMeshVisualizationOptions} from '../HandsOptions';
import type {HandFeatherMaskState} from './HandFeatherMaskPass';
import {applyStylizedHandAppearance} from './HandMeshVisual';

function createTestSkinnedHand(): {
  root: THREE.Group;
  mesh: THREE.SkinnedMesh;
  originalMaterial: THREE.MeshStandardMaterial;
} {
  const root = new THREE.Group();
  const geometry = new THREE.BoxGeometry(0.06, 0.02, 0.12);
  const count = geometry.getAttribute('position').count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinWeights[i * 4] = 1;
  }
  geometry.setAttribute(
    'skinIndex',
    new THREE.Uint16BufferAttribute(skinIndices, 4)
  );
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(skinWeights, 4)
  );

  const wrist = new THREE.Bone();
  wrist.name = 'wrist';
  const metacarpal = new THREE.Bone();
  metacarpal.name = 'middle-finger-metacarpal';
  metacarpal.position.set(0, 0, -0.06);
  wrist.add(metacarpal);
  root.add(wrist);
  root.updateMatrixWorld(true);

  const originalMaterial = new THREE.MeshStandardMaterial({color: 0x888888});
  const mesh = new THREE.SkinnedMesh(geometry, originalMaterial);
  mesh.name = 'hand_mesh';
  const skeleton = new THREE.Skeleton([wrist, metacarpal]);
  mesh.bind(skeleton);
  root.add(mesh);

  return {root, mesh, originalMaterial};
}

describe('HandMeshVisual', () => {
  it('builds three on-screen stencil-free passes sharing one skeleton with overVirtual source-atop blending by default', () => {
    const {root, mesh, originalMaterial} = createTestSkinnedHand();
    const options = new HandMeshVisualizationOptions();
    const handle = applyStylizedHandAppearance(root, options)!;

    expect(handle).toBeDefined();
    expect(handle.depthMeshes).toEqual([mesh]);
    expect(handle.infillMeshes).toHaveLength(1);
    expect(handle.outlineMeshes).toHaveLength(1);

    const depthMesh = handle.depthMeshes[0];
    const infillMesh = handle.infillMeshes[0];
    const outlineMesh = handle.outlineMeshes[0];

    // All passes share the single skeleton and keep strict pass ordering.
    expect(infillMesh.skeleton).toBe(depthMesh.skeleton);
    expect(outlineMesh.skeleton).toBe(depthMesh.skeleton);
    expect(depthMesh.renderOrder).toBe(options.renderOrder);
    expect(infillMesh.renderOrder).toBe(options.renderOrder + 1);
    expect(outlineMesh.renderOrder).toBe(options.renderOrder + 2);

    // Depth pre-pass writes depth without modifying color or requiring stencil.
    const depthMat = depthMesh.material as THREE.MeshBasicMaterial;
    expect(depthMat.colorWrite).toBe(false);
    expect(depthMat.depthWrite).toBe(true);
    expect(depthMat.transparent).toBe(true);
    expect(depthMat.side).toBe(THREE.FrontSide);
    expect(depthMat.stencilWrite).toBe(false);

    // Infill pass blends translucent white at the nearest front surface.
    const infillMat = infillMesh.material as THREE.MeshBasicMaterial;
    expect(infillMat.depthWrite).toBe(false);
    expect(infillMat.depthFunc).toBe(THREE.LessEqualDepth);
    expect(infillMat.side).toBe(THREE.FrontSide);
    expect(infillMat.opacity).toBe(options.fillOpacity);
    expect(infillMat.premultipliedAlpha).toBe(true);
    expect(infillMat.blending).toBe(THREE.CustomBlending);
    expect(infillMat.blendSrc).toBe(THREE.DstAlphaFactor);
    expect(infillMat.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
    expect(infillMat.blendSrcAlpha).toBe(THREE.ZeroFactor);
    expect(infillMat.blendDstAlpha).toBe(THREE.OneFactor);
    expect(infillMat.stencilWrite).toBe(false);

    // Outline pass uses back-face inverted hull with source-atop blending.
    const outlineMat = outlineMesh.material as THREE.MeshBasicMaterial;
    expect(outlineMat.depthWrite).toBe(false);
    expect(outlineMat.side).toBe(THREE.BackSide);
    expect(outlineMat.opacity).toBe(options.outlineOpacity);
    expect(outlineMat.premultipliedAlpha).toBe(true);
    expect(outlineMat.blending).toBe(THREE.CustomBlending);
    expect(outlineMat.blendSrc).toBe(THREE.DstAlphaFactor);
    expect(outlineMat.stencilWrite).toBe(false);

    // Stylized hand meshes do not cast shadows or intercept pointer raycasts.
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1)
    );
    expect(raycaster.intersectObject(root, true)).toHaveLength(0);
    for (const passMesh of [depthMesh, infillMesh, outlineMesh]) {
      expect(passMesh.castShadow).toBe(false);
      expect(passMesh.receiveShadow).toBe(false);
      expect(passMesh.frustumCulled).toBe(false);
    }

    // Disposing removes sibling pass meshes and disposes only owned materials.
    let originalDisposed = false;
    originalMaterial.addEventListener('dispose', () => {
      originalDisposed = true;
    });
    let outlineDisposed = false;
    outlineMat.addEventListener('dispose', () => {
      outlineDisposed = true;
    });

    handle.dispose();
    expect(infillMesh.parent).toBeNull();
    expect(outlineMesh.parent).toBeNull();
    expect(outlineDisposed).toBe(true);
    expect(originalDisposed).toBe(false);

    originalMaterial.dispose();
  });

  it('supports standard NormalBlending when compositeMode is always', () => {
    const {root, originalMaterial} = createTestSkinnedHand();
    const options = new HandMeshVisualizationOptions({
      compositeMode: 'always',
      outlineDepthBias: 0,
      wristFade: false,
    });
    const handle = applyStylizedHandAppearance(root, options)!;

    const infillMat = handle.infillMeshes[0]
      .material as THREE.MeshBasicMaterial;
    const outlineMat = handle.outlineMeshes[0]
      .material as THREE.MeshBasicMaterial;
    expect(infillMat.blending).toBe(THREE.NormalBlending);
    expect(infillMat.premultipliedAlpha).toBe(false);
    expect(outlineMat.blending).toBe(THREE.NormalBlending);
    expect(outlineMat.premultipliedAlpha).toBe(false);

    handle.dispose();
    originalMaterial.dispose();
  });

  it('uses NormalBlending, distinct cache keys, and shared center-eye mask uniforms when compositeMode is feathered', () => {
    const {root, originalMaterial} = createTestSkinnedHand();
    const maskTexture = new THREE.DataTexture(
      new Uint8Array([255, 0, 0, 255]),
      1,
      1
    );
    const clipFromWorld = new THREE.Matrix4().makeTranslation(0.1, 0.2, 0.3);
    const featherState: HandFeatherMaskState = {
      active: true,
      texture: maskTexture,
      clipFromWorld,
    };
    const options = new HandMeshVisualizationOptions({
      compositeMode: 'feathered',
    });
    const handle = applyStylizedHandAppearance(
      root,
      options,
      undefined,
      featherState
    )!;

    const depthMesh = handle.depthMeshes[0];
    const infillMesh = handle.infillMeshes[0];
    const outlineMesh = handle.outlineMeshes[0];
    const depthMat = depthMesh.material as THREE.MeshBasicMaterial;
    const infillMat = infillMesh.material as THREE.MeshBasicMaterial;
    const outlineMat = outlineMesh.material as THREE.MeshBasicMaterial;

    expect(infillMat.blending).toBe(THREE.NormalBlending);
    expect(infillMat.premultipliedAlpha).toBe(false);
    expect(outlineMat.blending).toBe(THREE.NormalBlending);
    expect(outlineMat.premultipliedAlpha).toBe(false);
    expect(depthMat.customProgramCacheKey()).toContain('feathered');
    expect(infillMat.customProgramCacheKey()).toContain('feathered');
    expect(outlineMat.customProgramCacheKey()).toContain('feathered');

    const uniforms = outlineMat.userData.xbHandFeatherUniforms as {
      tFeatherMask: {value: THREE.Texture | null};
      uFeatherActive: {value: number};
      uFeatherMaskClipFromWorld: {value: THREE.Matrix4};
    };
    const leftCamera = new THREE.PerspectiveCamera();
    const rightCamera = new THREE.PerspectiveCamera();

    outlineMesh.onBeforeRender(
      {} as THREE.WebGLRenderer,
      new THREE.Scene(),
      leftCamera,
      outlineMesh.geometry,
      outlineMat,
      null as never
    );
    expect(uniforms.tFeatherMask.value).toBe(maskTexture);
    expect(uniforms.uFeatherMaskClipFromWorld.value).toBe(clipFromWorld);
    expect(uniforms.uFeatherActive.value).toBe(1);

    // Rendering from the right eye binds the exact same single mask & matrix.
    outlineMesh.onBeforeRender(
      {} as THREE.WebGLRenderer,
      new THREE.Scene(),
      rightCamera,
      outlineMesh.geometry,
      outlineMat,
      null as never
    );
    expect(uniforms.tFeatherMask.value).toBe(maskTexture);
    expect(uniforms.uFeatherMaskClipFromWorld.value).toBe(clipFromWorld);

    handle.dispose();
    maskTexture.dispose();
    originalMaterial.dispose();
  });
});
