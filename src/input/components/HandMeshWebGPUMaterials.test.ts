import * as THREE from 'three';
import {MeshBasicNodeMaterial} from 'three/webgpu';
import {describe, expect, it} from 'vitest';

import {HandMeshVisualizationOptions} from '../HandsOptions';
import type {HandFeatherMaskState} from './HandFeatherMaskPass';
import {applyStylizedHandAppearance} from './HandMeshVisual';
import {createWebGPUHandMeshMaterials} from './HandMeshWebGPUMaterials';

function createTestSkinnedHand(): {
  root: THREE.Group;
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
    new THREE.Uint16BufferAttribute(skinWeights, 4)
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
  mesh.bind(new THREE.Skeleton([wrist, metacarpal]));
  root.add(mesh);

  return {root, originalMaterial};
}

describe('HandMeshWebGPUMaterials', () => {
  it('creates three MeshBasicNodeMaterials with overVirtual blending and wrist fade by default', () => {
    const options = new HandMeshVisualizationOptions();
    const materials = createWebGPUHandMeshMaterials(options);

    const depth = materials.depth as MeshBasicNodeMaterial;
    const infill = materials.infill as MeshBasicNodeMaterial;
    const outline = materials.outline as MeshBasicNodeMaterial;

    expect(depth).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(infill).toBeInstanceOf(MeshBasicNodeMaterial);
    expect(outline).toBeInstanceOf(MeshBasicNodeMaterial);

    // Depth pre-pass.
    expect(depth.colorWrite).toBe(false);
    expect(depth.depthWrite).toBe(true);
    expect(depth.side).toBe(THREE.FrontSide);
    expect(depth.stencilWrite).toBe(false);
    expect(depth.maskNode).toBeTruthy();

    // Infill pass.
    expect(infill.depthWrite).toBe(false);
    expect(infill.depthFunc).toBe(THREE.LessEqualDepth);
    expect(infill.side).toBe(THREE.FrontSide);
    expect(infill.premultipliedAlpha).toBe(true);
    expect(infill.blending).toBe(THREE.CustomBlending);
    expect(infill.blendSrc).toBe(THREE.DstAlphaFactor);
    expect(infill.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
    expect(infill.blendSrcAlpha).toBe(THREE.ZeroFactor);
    expect(infill.blendDstAlpha).toBe(THREE.OneFactor);
    expect(infill.stencilWrite).toBe(false);
    expect(infill.opacityNode).toBeTruthy();

    // Outline pass.
    expect(outline.depthWrite).toBe(false);
    expect(outline.side).toBe(THREE.BackSide);
    expect(outline.premultipliedAlpha).toBe(true);
    expect(outline.blending).toBe(THREE.CustomBlending);
    expect(outline.blendSrc).toBe(THREE.DstAlphaFactor);
    expect(outline.stencilWrite).toBe(false);
    expect(outline.positionNode).toBeTruthy();
    expect(outline.opacityNode).toBeTruthy();

    depth.dispose();
    infill.dispose();
    outline.dispose();
  });

  it('supports NormalBlending, disables wrist fade nodes, and tolerates non-positive thickness/bias', () => {
    const options = new HandMeshVisualizationOptions({
      compositeMode: 'always',
      wristFade: false,
      outlineThickness: -1,
      outlineDepthBias: Number.NaN,
    });
    const materials = createWebGPUHandMeshMaterials(options);

    const depth = materials.depth as MeshBasicNodeMaterial;
    const infill = materials.infill as MeshBasicNodeMaterial;
    const outline = materials.outline as MeshBasicNodeMaterial;

    expect(depth.maskNode).toBeNull();
    expect(infill.opacityNode).toBeNull();
    expect(outline.opacityNode).toBeNull();
    expect(outline.positionNode).toBeTruthy();

    expect(infill.blending).toBe(THREE.NormalBlending);
    expect(infill.premultipliedAlpha).toBe(false);
    expect(outline.blending).toBe(THREE.NormalBlending);
    expect(outline.premultipliedAlpha).toBe(false);

    depth.dispose();
    infill.dispose();
    outline.dispose();
  });

  it('integrates with applyStylizedHandAppearance and disposes node materials', () => {
    const {root, originalMaterial} = createTestSkinnedHand();
    const options = new HandMeshVisualizationOptions();
    const handle = applyStylizedHandAppearance(
      root,
      options,
      createWebGPUHandMeshMaterials
    )!;

    expect(handle.depthMeshes[0].material).toBeInstanceOf(
      MeshBasicNodeMaterial
    );
    expect(handle.infillMeshes[0].material).toBeInstanceOf(
      MeshBasicNodeMaterial
    );
    expect(handle.outlineMeshes[0].material).toBeInstanceOf(
      MeshBasicNodeMaterial
    );

    let disposedCount = 0;
    for (const mesh of [
      ...handle.depthMeshes,
      ...handle.infillMeshes,
      ...handle.outlineMeshes,
    ]) {
      (mesh.material as THREE.Material).addEventListener('dispose', () => {
        disposedCount++;
      });
    }

    handle.dispose();
    expect(disposedCount).toBe(3);
    originalMaterial.dispose();
  });

  it('builds feathered TSL mask and opacity nodes with NormalBlending when compositeMode is feathered', () => {
    const leftTexture = new THREE.DataTexture(
      new Uint8Array([255, 0, 0, 255]),
      1,
      1
    );
    const rightTexture = new THREE.DataTexture(
      new Uint8Array([255, 0, 0, 255]),
      1,
      1
    );
    const featherState: HandFeatherMaskState = {
      active: true,
      isStereo: false,
      leftTexture,
      rightTexture,
      leftCamera: null,
      rightCamera: null,
    };
    const options = new HandMeshVisualizationOptions({
      compositeMode: 'feathered',
      wristFade: false,
    });
    const materials = createWebGPUHandMeshMaterials(options, featherState);

    const depth = materials.depth as MeshBasicNodeMaterial;
    const infill = materials.infill as MeshBasicNodeMaterial;
    const outline = materials.outline as MeshBasicNodeMaterial;

    expect(depth.maskNode).toBeTruthy();
    expect(infill.maskNode).toBeTruthy();
    expect(infill.opacityNode).toBeTruthy();
    expect(outline.maskNode).toBeTruthy();
    expect(outline.opacityNode).toBeTruthy();
    expect(infill.blending).toBe(THREE.NormalBlending);
    expect(infill.premultipliedAlpha).toBe(false);
    expect(outline.blending).toBe(THREE.NormalBlending);
    expect(outline.premultipliedAlpha).toBe(false);

    depth.dispose();
    infill.dispose();
    outline.dispose();
    leftTexture.dispose();
    rightTexture.dispose();
  });
});
