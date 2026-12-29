import * as THREE from 'three';

import type {DeepReadonly} from '../../utils/Types';
import type {
  HandMeshCompositeMode,
  HandMeshVisualizationOptions,
} from '../HandsOptions';
import {acquireStylizedHandGeometries} from './HandMeshGeometry';

export interface HandMeshMaterialSet {
  depth: THREE.Material;
  infill: THREE.Material;
  outline: THREE.Material;
}

export type HandMeshMaterialFactory = (
  options: DeepReadonly<HandMeshVisualizationOptions>
) => HandMeshMaterialSet;

export interface HandMeshVisualHandle {
  readonly depthMeshes: readonly THREE.SkinnedMesh[];
  readonly infillMeshes: readonly THREE.SkinnedMesh[];
  readonly outlineMeshes: readonly THREE.SkinnedMesh[];
  dispose(): void;
}

const noopRaycast = () => {};

/**
 * Returns Three.js blending parameters for the requested compositing mode.
 * `'overVirtual'` uses premultiplied Porter-Duff `source-atop` blending so
 * hands appear only where virtual pixels already wrote destination alpha.
 */
export function createCompositeBlendParams(
  compositeMode: HandMeshCompositeMode
): Partial<THREE.MaterialParameters> {
  if (compositeMode === 'overVirtual') {
    return {
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquationAlpha: THREE.AddEquation,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    };
  }
  return {
    premultipliedAlpha: false,
    blending: THREE.NormalBlending,
  };
}

function patchDepthWristFade(material: THREE.MeshBasicMaterial): void {
  material.customProgramCacheKey = () => 'xb-hand-depth-wristfade';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float aWristFade;',
          'varying float vWristFade;',
        ].join('\n')
      )
      .replace(
        '#include <begin_vertex>',
        ['#include <begin_vertex>', 'vWristFade = aWristFade;'].join('\n')
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        ['#include <common>', 'varying float vWristFade;'].join('\n')
      )
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        [
          'if ( vWristFade < 0.01 ) discard;',
          'vec4 diffuseColor = vec4( diffuse, opacity );',
        ].join('\n')
      );
  };
}

function patchInfillWristFade(material: THREE.MeshBasicMaterial): void {
  material.customProgramCacheKey = () => 'xb-hand-infill-wristfade';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float aWristFade;',
          'varying float vWristFade;',
        ].join('\n')
      )
      .replace(
        '#include <begin_vertex>',
        ['#include <begin_vertex>', 'vWristFade = aWristFade;'].join('\n')
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        ['#include <common>', 'varying float vWristFade;'].join('\n')
      )
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        'vec4 diffuseColor = vec4( diffuse, opacity * vWristFade );'
      );
  };
}

function patchOutlineExtrusion(
  material: THREE.MeshBasicMaterial,
  outlineThickness: number,
  outlineDepthBias: number,
  useWristFade: boolean
): void {
  const safeThickness =
    Number.isFinite(outlineThickness) && outlineThickness > 0
      ? outlineThickness
      : 0;
  const safeDepthBias =
    Number.isFinite(outlineDepthBias) && outlineDepthBias > 0
      ? outlineDepthBias
      : 0;
  material.customProgramCacheKey = () =>
    useWristFade ? 'xb-hand-outline-wristfade' : 'xb-hand-outline';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = {value: safeThickness};
    shader.uniforms.uOutlineDepthBias = {value: safeDepthBias};
    const commonAdditions = [
      '#include <common>',
      'uniform float uOutlineThickness;',
      'uniform float uOutlineDepthBias;',
    ];
    if (useWristFade) {
      commonAdditions.push(
        'attribute float aWristFade;',
        'varying float vWristFade;'
      );
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', commonAdditions.join('\n'))
      .replace(
        '#include <project_vertex>',
        [
          'vec4 mvPosition = vec4( transformed, 1.0 );',
          '#ifdef USE_BATCHING',
          '  mvPosition = batchingMatrix * mvPosition;',
          '#endif',
          '#ifdef USE_INSTANCING',
          '  mvPosition = instanceMatrix * mvPosition;',
          '#endif',
          'mvPosition = modelViewMatrix * mvPosition;',
          '#ifdef USE_SKINNING',
          '  vec3 xbRawNormal = objectNormal;',
          '#else',
          '  vec3 xbRawNormal = normal;',
          '#endif',
          'float xbNormalLen = length( xbRawNormal );',
          'vec3 xbUnitNormal = xbNormalLen > 1e-6 ? xbRawNormal / xbNormalLen : vec3( 0.0 );',
          'vec3 xbViewNormal = normalMatrix * xbUnitNormal;',
          'float xbViewLen = length( xbViewNormal );',
          'vec3 xbExtrudeDir = xbViewLen > 1e-6 ? xbViewNormal / xbViewLen : vec3( 0.0 );',
          // Never pull extruded back faces closer to the camera over front surfaces.
          'xbExtrudeDir.z = min( xbExtrudeDir.z, 0.0 );',
          useWristFade
            ? 'vWristFade = aWristFade;\nfloat xbFadeScale = aWristFade;'
            : 'float xbFadeScale = 1.0;',
          'mvPosition.xyz += xbExtrudeDir * ( uOutlineThickness * xbFadeScale );',
          // Perspective-invariant radial push along the view ray suppresses shallow
          // internal creases without shifting projected screen-space (x, y).
          'float xbViewDist = max( -mvPosition.z, 0.01 );',
          'mvPosition.xyz *= ( xbViewDist + uOutlineDepthBias ) / xbViewDist;',
          'gl_Position = projectionMatrix * mvPosition;',
        ].join('\n')
      );

    if (useWristFade) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          ['#include <common>', 'varying float vWristFade;'].join('\n')
        )
        .replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );',
          'vec4 diffuseColor = vec4( diffuse, opacity * vWristFade );'
        );
    }
  };
}

/**
 * Creates the three WebGL materials (depth pre-pass, translucent infill, and
 * inverted-hull outline) for stylized hand rendering.
 */
export function createWebGLHandMeshMaterials(
  options: DeepReadonly<HandMeshVisualizationOptions>,
  hasWristFade = options.wristFade && options.wristFadeLength > 0
): HandMeshMaterialSet {
  const blendParams = createCompositeBlendParams(options.compositeMode);

  const depth = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    transparent: true,
    side: THREE.FrontSide,
    toneMapped: false,
  });
  if (hasWristFade) {
    patchDepthWristFade(depth);
  }

  const infill = new THREE.MeshBasicMaterial({
    color: new THREE.Color(options.fillColor),
    opacity: options.fillOpacity,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    side: THREE.FrontSide,
    toneMapped: false,
    ...blendParams,
  });
  if (hasWristFade) {
    patchInfillWristFade(infill);
  }

  const outline = new THREE.MeshBasicMaterial({
    color: new THREE.Color(options.outlineColor),
    opacity: options.outlineOpacity,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    toneMapped: false,
    ...blendParams,
  });
  patchOutlineExtrusion(
    outline,
    options.outlineThickness,
    options.outlineDepthBias,
    hasWristFade
  );

  return {depth, infill, outline};
}

function configureHandPassMesh(
  mesh: THREE.SkinnedMesh,
  renderOrder: number
): void {
  mesh.renderOrder = renderOrder;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.raycast = noopRaycast;
  mesh.xb = {...mesh.xb, pointerEvents: 'none'};
}

function clonePassSkinnedMesh(
  source: THREE.SkinnedMesh,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  suffix: string,
  renderOrder: number
): THREE.SkinnedMesh {
  const passMesh = new THREE.SkinnedMesh(geometry, material);
  passMesh.name = `${source.name || 'hand'}_${suffix}`;
  passMesh.position.copy(source.position);
  passMesh.quaternion.copy(source.quaternion);
  passMesh.scale.copy(source.scale);
  passMesh.matrixAutoUpdate = source.matrixAutoUpdate;
  passMesh.bindMode = source.bindMode;
  passMesh.bind(source.skeleton, source.bindMatrix);
  configureHandPassMesh(passMesh, renderOrder);
  return passMesh;
}

/**
 * Applies the three-pass white outline and translucent white infill appearance
 * to every `THREE.SkinnedMesh` under `root`, sharing each mesh's `Skeleton`.
 */
export function applyStylizedHandAppearance(
  root: THREE.Object3D,
  options: DeepReadonly<HandMeshVisualizationOptions>,
  materialFactory?: HandMeshMaterialFactory
): HandMeshVisualHandle | undefined {
  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      skinnedMeshes.push(obj as THREE.SkinnedMesh);
    }
  });
  if (skinnedMeshes.length === 0) {
    return undefined;
  }

  const depthMeshes: THREE.SkinnedMesh[] = [];
  const infillMeshes: THREE.SkinnedMesh[] = [];
  const outlineMeshes: THREE.SkinnedMesh[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const geometryReleases: Array<() => void> = [];
  const restoredGeometries: Array<{
    mesh: THREE.SkinnedMesh;
    geometry: THREE.BufferGeometry;
  }> = [];

  for (const sourceMesh of skinnedMeshes) {
    const originalGeometry = sourceMesh.geometry;
    const fadeLength = options.wristFade ? options.wristFadeLength : 0;
    const {infillGeometry, outlineGeometry, release} =
      acquireStylizedHandGeometries(
        originalGeometry,
        sourceMesh.skeleton,
        sourceMesh.bindMatrixInverse,
        fadeLength
      );
    geometryReleases.push(release);
    restoredGeometries.push({mesh: sourceMesh, geometry: originalGeometry});
    const hasWristFade = Boolean(infillGeometry.getAttribute('aWristFade'));

    const materials = materialFactory
      ? materialFactory({
          ...options,
          wristFade: hasWristFade,
        })
      : createWebGLHandMeshMaterials(options, hasWristFade);
    ownedMaterials.push(materials.depth, materials.infill, materials.outline);

    // Pass 1: depth pre-pass on the original skinned mesh.
    sourceMesh.geometry = infillGeometry;
    sourceMesh.material = materials.depth;
    configureHandPassMesh(sourceMesh, options.renderOrder);
    depthMeshes.push(sourceMesh);

    const parent = sourceMesh.parent ?? root;

    // Pass 2: uniform translucent infill at the nearest front surface.
    const infillMesh = clonePassSkinnedMesh(
      sourceMesh,
      infillGeometry,
      materials.infill,
      'infill',
      options.renderOrder + 1
    );
    parent.add(infillMesh);
    infillMeshes.push(infillMesh);

    // Pass 3: inverted-hull silhouette outline.
    const outlineMesh = clonePassSkinnedMesh(
      sourceMesh,
      outlineGeometry,
      materials.outline,
      'outline',
      options.renderOrder + 2
    );
    parent.add(outlineMesh);
    outlineMeshes.push(outlineMesh);
  }

  let disposed = false;
  return {
    depthMeshes,
    infillMeshes,
    outlineMeshes,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of infillMeshes) {
        mesh.removeFromParent();
      }
      for (const mesh of outlineMeshes) {
        mesh.removeFromParent();
      }
      for (const {mesh, geometry} of restoredGeometries) {
        mesh.geometry = geometry;
      }
      for (const release of geometryReleases) {
        release();
      }
      for (const material of ownedMaterials) {
        material.dispose();
      }
    },
  };
}
