/**
 * TSL (`MeshBasicNodeMaterial`) implementations of the stylized hand mesh
 * materials for `THREE.WebGPURenderer` and serializer backends. Loaded
 * dynamically from `Core.init()` so the core SDK bundle never statically
 * imports `three/webgpu` or `three/tsl`.
 */
import * as THREE from 'three';
import {
  attribute,
  cameraPosition,
  dot,
  float,
  length,
  max,
  modelNormalMatrix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalLocal,
  positionLocal,
  select,
  vec3,
  vec4,
} from 'three/tsl';
import {MeshBasicNodeMaterial} from 'three/webgpu';

import type {DeepReadonly} from '../../utils/Types';
import type {HandMeshVisualizationOptions} from '../HandsOptions';
import {
  createCompositeBlendParams,
  type HandMeshMaterialSet,
} from './HandMeshVisual';

/**
 * Creates the three WebGPU TSL materials (depth pre-pass, translucent infill,
 * and inverted-hull outline) for stylized hand rendering.
 */
export function createWebGPUHandMeshMaterials(
  options: DeepReadonly<HandMeshVisualizationOptions>
): HandMeshMaterialSet {
  const hasWristFade = options.wristFade && options.wristFadeLength > 0;
  const blendParams = createCompositeBlendParams(options.compositeMode);
  const safeThickness =
    Number.isFinite(options.outlineThickness) && options.outlineThickness > 0
      ? options.outlineThickness
      : 0;
  const safeDepthBias =
    Number.isFinite(options.outlineDepthBias) && options.outlineDepthBias > 0
      ? options.outlineDepthBias
      : 0;

  const depth = new MeshBasicNodeMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    transparent: true,
    side: THREE.FrontSide,
    toneMapped: false,
  });
  if (hasWristFade) {
    const wristFade = attribute('aWristFade', 'float').toVarying('vWristFade');
    depth.maskNode = wristFade.greaterThanEqual(0.01);
  }

  const infill = new MeshBasicNodeMaterial({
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
    const wristFade = attribute('aWristFade', 'float').toVarying('vWristFade');
    infill.opacityNode = float(options.fillOpacity).mul(wristFade);
  }

  const outline = new MeshBasicNodeMaterial({
    color: new THREE.Color(options.outlineColor),
    opacity: options.outlineOpacity,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
    toneMapped: false,
    ...blendParams,
  });

  // NodeMaterial.setupPosition() runs skinning(object) before positionNode, so
  // positionLocal and normalLocal are already skinned here.
  const rawNormal = normalLocal;
  const normalLen = length(rawNormal);
  const unitLocalNormal = select(
    normalLen.greaterThan(1e-6),
    rawNormal.div(max(normalLen, 1e-6)),
    vec3(0, 0, 0)
  );
  const worldPos = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz;
  const worldNormal = modelNormalMatrix.mul(unitLocalNormal);
  const worldNormalLen = length(worldNormal);
  const unitWorldNormal = select(
    worldNormalLen.greaterThan(1e-6),
    worldNormal.div(max(worldNormalLen, 1e-6)),
    vec3(0, 0, 0)
  );

  // Clamp any extrusion component pointing toward the camera so grazing creases
  // cannot pull back faces in front of the Pass 1 front depth buffer.
  const toCamera = cameraPosition.sub(worldPos);
  const camDist = max(length(toCamera), 0.01);
  const viewDir = toCamera.div(camDist);
  const forwardComponent = max(dot(unitWorldNormal, viewDir), 0);
  const clampedWorldNormal = unitWorldNormal.sub(viewDir.mul(forwardComponent));

  const thickness = hasWristFade
    ? float(safeThickness).mul(attribute('aWristFade', 'float'))
    : float(safeThickness);
  const extrudedWorldPos = worldPos.add(clampedWorldNormal.mul(thickness));

  // Perspective-invariant radial push along the camera ray suppresses shallow
  // internal creases without shifting projected screen-space (x, y).
  const rayFromCam = extrudedWorldPos.sub(cameraPosition);
  const rayDist = max(length(rayFromCam), 0.01);
  const pushedWorldPos = cameraPosition.add(
    rayFromCam.mul(rayDist.add(float(safeDepthBias)).div(rayDist))
  );
  outline.positionNode = modelWorldMatrixInverse.mul(
    vec4(pushedWorldPos, 1)
  ).xyz;

  if (hasWristFade) {
    const wristFade = attribute('aWristFade', 'float').toVarying('vWristFade');
    outline.opacityNode = float(options.outlineOpacity).mul(wristFade);
  }

  return {depth, infill, outline};
}
