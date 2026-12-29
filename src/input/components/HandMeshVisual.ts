import * as THREE from 'three';

import type {DeepReadonly} from '../../utils/Types';
import type {
  HandMeshCompositeMode,
  HandMeshVisualizationOptions,
} from '../HandsOptions';
import {
  excludeFromHandFeatherMask,
  type HandFeatherMaskState,
} from './HandFeatherMaskPass';
import {acquireStylizedHandGeometries} from './HandMeshGeometry';

export interface HandMeshMaterialSet {
  depth: THREE.Material;
  infill: THREE.Material;
  outline: THREE.Material;
}

export type HandMeshMaterialFactory = (
  options: DeepReadonly<HandMeshVisualizationOptions>,
  featherMaskState?: HandFeatherMaskState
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

interface FeatherUniformRefs {
  tFeatherMask: {value: THREE.Texture | null};
  uFeatherActive: {value: number};
  uFeatherMaskClipFromWorld: {value: THREE.Matrix4};
}

function attachFeatherMaskUniforms(
  material: THREE.Material,
  featherMaskState: HandFeatherMaskState
): FeatherUniformRefs {
  const refs: FeatherUniformRefs = {
    tFeatherMask: {value: featherMaskState.texture},
    uFeatherActive: {value: featherMaskState.active ? 1 : 0},
    uFeatherMaskClipFromWorld: {value: featherMaskState.clipFromWorld},
  };
  material.userData.xbHandFeatherUniforms = refs;
  return refs;
}

function syncFeatherMaskUniforms(
  material: THREE.Material,
  featherMaskState: HandFeatherMaskState
): void {
  const refs = material.userData.xbHandFeatherUniforms as
    | FeatherUniformRefs
    | undefined;
  if (!refs) return;
  refs.tFeatherMask.value = featherMaskState.texture;
  refs.uFeatherActive.value = featherMaskState.active ? 1 : 0;
}

const FEATHER_PROJECT_WORLD_GLSL = [
  'vec4 xbFeatherWorldPos = vec4( transformed, 1.0 );',
  '#ifdef USE_BATCHING',
  '  xbFeatherWorldPos = batchingMatrix * xbFeatherWorldPos;',
  '#endif',
  '#ifdef USE_INSTANCING',
  '  xbFeatherWorldPos = instanceMatrix * xbFeatherWorldPos;',
  '#endif',
  'xbFeatherWorldPos = modelMatrix * xbFeatherWorldPos;',
  'vFeatherClipPos = uFeatherMaskClipFromWorld * xbFeatherWorldPos;',
];

const FEATHER_SAMPLE_GLSL = [
  'vec2 xbFeatherUv = ( vFeatherClipPos.xy / max( vFeatherClipPos.w, 1e-5 ) ) * 0.5 + 0.5;',
  'bool xbFeatherInBounds = vFeatherClipPos.w > 1e-5 && xbFeatherUv.x >= 0.0 && xbFeatherUv.x <= 1.0 && xbFeatherUv.y >= 0.0 && xbFeatherUv.y <= 1.0;',
  'float xbRawFeather = xbFeatherInBounds ? texture2D( tFeatherMask, xbFeatherUv ).r : 0.0;',
  'float xbFeatherMask = uFeatherActive > 0.5 ? smoothstep( 0.01, 0.99, xbRawFeather ) : 1.0;',
  'if ( xbFeatherMask < 0.004 ) discard;',
];

function patchDepthMaterial(
  material: THREE.MeshBasicMaterial,
  useWristFade: boolean,
  featherUniforms?: FeatherUniformRefs
): void {
  const useFeather = Boolean(featherUniforms);
  if (!useWristFade && !useFeather) return;
  material.customProgramCacheKey = () =>
    `xb-hand-depth${useWristFade ? '-wristfade' : ''}${useFeather ? '-feathered' : ''}`;
  material.onBeforeCompile = (shader) => {
    const vertCommon = ['#include <common>'];
    const fragCommon = ['#include <common>'];
    const fragGuard: string[] = [];

    if (useWristFade) {
      vertCommon.push(
        'attribute float aWristFade;',
        'varying float vWristFade;'
      );
      fragCommon.push('varying float vWristFade;');
      fragGuard.push('if ( vWristFade < 0.01 ) discard;');
    }
    if (featherUniforms) {
      shader.uniforms.tFeatherMask = featherUniforms.tFeatherMask;
      shader.uniforms.uFeatherActive = featherUniforms.uFeatherActive;
      shader.uniforms.uFeatherMaskClipFromWorld =
        featherUniforms.uFeatherMaskClipFromWorld;
      vertCommon.push(
        'uniform mat4 uFeatherMaskClipFromWorld;',
        'varying vec4 vFeatherClipPos;'
      );
      fragCommon.push(
        'uniform sampler2D tFeatherMask;',
        'uniform float uFeatherActive;',
        'varying vec4 vFeatherClipPos;'
      );
      fragGuard.push(...FEATHER_SAMPLE_GLSL);
    }

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      vertCommon.join('\n')
    );
    if (useWristFade) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        ['#include <begin_vertex>', 'vWristFade = aWristFade;'].join('\n')
      );
    }
    if (useFeather) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        ['#include <project_vertex>', ...FEATHER_PROJECT_WORLD_GLSL].join('\n')
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fragCommon.join('\n'))
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        [...fragGuard, 'vec4 diffuseColor = vec4( diffuse, opacity );'].join(
          '\n'
        )
      );
  };
}

function patchInfillMaterial(
  material: THREE.MeshBasicMaterial,
  useWristFade: boolean,
  featherUniforms?: FeatherUniformRefs
): void {
  const useFeather = Boolean(featherUniforms);
  if (!useWristFade && !useFeather) return;
  material.customProgramCacheKey = () =>
    `xb-hand-infill${useWristFade ? '-wristfade' : ''}${useFeather ? '-feathered' : ''}`;
  material.onBeforeCompile = (shader) => {
    const vertCommon = ['#include <common>'];
    const fragCommon = ['#include <common>'];
    const fragPreamble: string[] = [];
    const alphaTerms = ['opacity'];

    if (useWristFade) {
      vertCommon.push(
        'attribute float aWristFade;',
        'varying float vWristFade;'
      );
      fragCommon.push('varying float vWristFade;');
      alphaTerms.push('vWristFade');
    }
    if (featherUniforms) {
      shader.uniforms.tFeatherMask = featherUniforms.tFeatherMask;
      shader.uniforms.uFeatherActive = featherUniforms.uFeatherActive;
      shader.uniforms.uFeatherMaskClipFromWorld =
        featherUniforms.uFeatherMaskClipFromWorld;
      vertCommon.push(
        'uniform mat4 uFeatherMaskClipFromWorld;',
        'varying vec4 vFeatherClipPos;'
      );
      fragCommon.push(
        'uniform sampler2D tFeatherMask;',
        'uniform float uFeatherActive;',
        'varying vec4 vFeatherClipPos;'
      );
      fragPreamble.push(...FEATHER_SAMPLE_GLSL);
      alphaTerms.push('xbFeatherMask');
    }

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      vertCommon.join('\n')
    );
    if (useWristFade) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        ['#include <begin_vertex>', 'vWristFade = aWristFade;'].join('\n')
      );
    }
    if (useFeather) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        ['#include <project_vertex>', ...FEATHER_PROJECT_WORLD_GLSL].join('\n')
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', fragCommon.join('\n'))
      .replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        [
          ...fragPreamble,
          `vec4 diffuseColor = vec4( diffuse, ${alphaTerms.join(' * ')} );`,
        ].join('\n')
      );
  };
}

function patchOutlineExtrusion(
  material: THREE.MeshBasicMaterial,
  outlineThickness: number,
  outlineDepthBias: number,
  useWristFade: boolean,
  featherUniforms?: FeatherUniformRefs
): void {
  const safeThickness =
    Number.isFinite(outlineThickness) && outlineThickness > 0
      ? outlineThickness
      : 0;
  const safeDepthBias =
    Number.isFinite(outlineDepthBias) && outlineDepthBias > 0
      ? outlineDepthBias
      : 0;
  const useFeather = Boolean(featherUniforms);
  material.customProgramCacheKey = () =>
    `xb-hand-outline${useWristFade ? '-wristfade' : ''}${useFeather ? '-feathered' : ''}`;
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
    if (featherUniforms) {
      shader.uniforms.tFeatherMask = featherUniforms.tFeatherMask;
      shader.uniforms.uFeatherActive = featherUniforms.uFeatherActive;
      shader.uniforms.uFeatherMaskClipFromWorld =
        featherUniforms.uFeatherMaskClipFromWorld;
      commonAdditions.push(
        'uniform mat4 uFeatherMaskClipFromWorld;',
        'varying vec4 vFeatherClipPos;'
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
          // Project the view-independent skinned world position into the single
          // center-eye mask so both stereo eyes sample identical feather opacity.
          ...(useFeather ? FEATHER_PROJECT_WORLD_GLSL : []),
        ].join('\n')
      );

    if (useWristFade || useFeather) {
      const fragCommon = ['#include <common>'];
      const fragPreamble: string[] = [];
      const alphaTerms = ['opacity'];
      if (useWristFade) {
        fragCommon.push('varying float vWristFade;');
        alphaTerms.push('vWristFade');
      }
      if (useFeather) {
        fragCommon.push(
          'uniform sampler2D tFeatherMask;',
          'uniform float uFeatherActive;',
          'varying vec4 vFeatherClipPos;'
        );
        fragPreamble.push(...FEATHER_SAMPLE_GLSL);
        alphaTerms.push('xbFeatherMask');
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', fragCommon.join('\n'))
        .replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );',
          [
            ...fragPreamble,
            `vec4 diffuseColor = vec4( diffuse, ${alphaTerms.join(' * ')} );`,
          ].join('\n')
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
  hasWristFade = options.wristFade && options.wristFadeLength > 0,
  featherMaskState?: HandFeatherMaskState
): HandMeshMaterialSet {
  const blendParams = createCompositeBlendParams(options.compositeMode);
  const activeFeatherState =
    options.compositeMode === 'feathered' ? featherMaskState : undefined;

  const depth = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    transparent: true,
    side: THREE.FrontSide,
    toneMapped: false,
  });
  const depthFeather = activeFeatherState
    ? attachFeatherMaskUniforms(depth, activeFeatherState)
    : undefined;
  patchDepthMaterial(depth, hasWristFade, depthFeather);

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
  const infillFeather = activeFeatherState
    ? attachFeatherMaskUniforms(infill, activeFeatherState)
    : undefined;
  patchInfillMaterial(infill, hasWristFade, infillFeather);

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
  const outlineFeather = activeFeatherState
    ? attachFeatherMaskUniforms(outline, activeFeatherState)
    : undefined;
  patchOutlineExtrusion(
    outline,
    options.outlineThickness,
    options.outlineDepthBias,
    hasWristFade,
    outlineFeather
  );

  return {depth, infill, outline};
}

function configureHandPassMesh(
  mesh: THREE.SkinnedMesh,
  renderOrder: number,
  featherMaskState?: HandFeatherMaskState
): void {
  mesh.renderOrder = renderOrder;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.raycast = noopRaycast;
  mesh.xb = {...mesh.xb, pointerEvents: 'none'};
  excludeFromHandFeatherMask(mesh);
  if (featherMaskState) {
    mesh.onBeforeRender = (_renderer, _scene, _camera, _geometry, material) => {
      syncFeatherMaskUniforms(material, featherMaskState);
    };
  }
}

function clonePassSkinnedMesh(
  source: THREE.SkinnedMesh,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  suffix: string,
  renderOrder: number,
  featherMaskState?: HandFeatherMaskState
): THREE.SkinnedMesh {
  const passMesh = new THREE.SkinnedMesh(geometry, material);
  passMesh.name = `${source.name || 'hand'}_${suffix}`;
  passMesh.position.copy(source.position);
  passMesh.quaternion.copy(source.quaternion);
  passMesh.scale.copy(source.scale);
  passMesh.matrixAutoUpdate = source.matrixAutoUpdate;
  passMesh.bindMode = source.bindMode;
  passMesh.bind(source.skeleton, source.bindMatrix);
  configureHandPassMesh(passMesh, renderOrder, featherMaskState);
  return passMesh;
}

/**
 * Applies the three-pass white outline and translucent white infill appearance
 * to every `THREE.SkinnedMesh` under `root`, sharing each mesh's `Skeleton`.
 */
export function applyStylizedHandAppearance(
  root: THREE.Object3D,
  options: DeepReadonly<HandMeshVisualizationOptions>,
  materialFactory?: HandMeshMaterialFactory,
  featherMaskState?: HandFeatherMaskState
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

  const activeFeatherState =
    options.compositeMode === 'feathered' ? featherMaskState : undefined;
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
      ? materialFactory(
          {
            ...options,
            wristFade: hasWristFade,
          },
          activeFeatherState
        )
      : createWebGLHandMeshMaterials(options, hasWristFade, activeFeatherState);
    ownedMaterials.push(materials.depth, materials.infill, materials.outline);

    // Pass 1: depth pre-pass on the original skinned mesh.
    sourceMesh.geometry = infillGeometry;
    sourceMesh.material = materials.depth;
    configureHandPassMesh(sourceMesh, options.renderOrder, activeFeatherState);
    depthMeshes.push(sourceMesh);

    const parent = sourceMesh.parent ?? root;

    // Pass 2: uniform translucent infill at the nearest front surface.
    const infillMesh = clonePassSkinnedMesh(
      sourceMesh,
      infillGeometry,
      materials.infill,
      'infill',
      options.renderOrder + 1,
      activeFeatherState
    );
    parent.add(infillMesh);
    infillMeshes.push(infillMesh);

    // Pass 3: inverted-hull silhouette outline.
    const outlineMesh = clonePassSkinnedMesh(
      sourceMesh,
      outlineGeometry,
      materials.outline,
      'outline',
      options.renderOrder + 2,
      activeFeatherState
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
