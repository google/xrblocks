/**
 * TSL (`MeshBasicNodeMaterial`) implementations of the stylized hand mesh
 * materials for `THREE.WebGPURenderer` and serializer backends. Loaded
 * dynamically from `Core.init()` so the core SDK bundle never statically
 * imports `three/webgpu` or `three/tsl`.
 */
import * as THREE from 'three';
import {
  attribute,
  builtin,
  cameraIndex,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  Fn,
  length,
  max,
  modelNormalMatrix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  normalLocal,
  positionLocal,
  positionWorld,
  select,
  smoothstep,
  texture as tslTexture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import {MeshBasicNodeMaterial} from 'three/webgpu';

import type {DeepReadonly} from '../../utils/Types';
import type {HandMeshVisualizationOptions} from '../HandsOptions';
import type {HandFeatherMaskState} from './HandFeatherMaskPass';
import {
  createCompositeBlendParams,
  type HandMeshMaterialSet,
} from './HandMeshVisual';

function createFeatherMaskNode(
  featherMaskState: HandFeatherMaskState,
  worldPosNode: typeof positionWorld
) {
  const uFeatherActive = uniform(0).onObjectUpdate(() =>
    featherMaskState.active ? 1 : 0
  );
  const clipPos = cameraProjectionMatrix
    .mul(cameraViewMatrix)
    .mul(vec4(worldPosNode, 1.0))
    .toVarying('vFeatherClipPos');
  const ndc = clipPos.xy.div(max(clipPos.w, float(1e-5)));
  // RenderTarget textures in TSL follow WebGPU top-down UV convention;
  // TextureNode._flipYUniform handles WebGLBackend automatically.
  const featherUv = clamp(
    vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5))),
    vec2(0.0),
    vec2(1.0)
  );
  const rawMask = Fn((builder) => {
    const arrayCam = builder.camera as
      | (THREE.ArrayCamera & {
          cameras?: THREE.Camera[];
          isMultiViewCamera?: boolean;
        })
      | undefined;
    const leftSample = tslTexture(featherMaskState.leftTexture, featherUv).r;
    if (arrayCam?.isArrayCamera && (arrayCam.cameras?.length ?? 0) > 1) {
      const rightSample = tslTexture(
        featherMaskState.rightTexture,
        featherUv
      ).r;
      const viewIndex = arrayCam.isMultiViewCamera
        ? builtin('gl_ViewID_OVR')
        : cameraIndex;
      return select(viewIndex.equal(0), leftSample, rightSample);
    }
    return leftSample;
  })();

  return select(
    uFeatherActive.greaterThan(0.5),
    smoothstep(float(0.01), float(0.99), rawMask),
    float(1.0)
  );
}

/**
 * Creates the three WebGPU TSL materials (depth pre-pass, translucent infill,
 * and inverted-hull outline) for stylized hand rendering.
 */
export function createWebGPUHandMeshMaterials(
  options: DeepReadonly<HandMeshVisualizationOptions>,
  featherMaskState?: HandFeatherMaskState
): HandMeshMaterialSet {
  const hasWristFade = options.wristFade && options.wristFadeLength > 0;
  const activeFeatherState =
    options.compositeMode === 'feathered' ? featherMaskState : undefined;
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
  const depthWrist = hasWristFade
    ? attribute('aWristFade', 'float').toVarying('vWristFade')
    : undefined;
  const depthFeather = activeFeatherState
    ? createFeatherMaskNode(activeFeatherState, positionWorld)
    : undefined;
  if (depthWrist && depthFeather) {
    depth.maskNode = depthWrist
      .greaterThanEqual(0.01)
      .and(depthFeather.greaterThanEqual(0.004));
  } else if (depthWrist) {
    depth.maskNode = depthWrist.greaterThanEqual(0.01);
  } else if (depthFeather) {
    depth.maskNode = depthFeather.greaterThanEqual(0.004);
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
  const infillWrist = hasWristFade
    ? attribute('aWristFade', 'float').toVarying('vWristFade')
    : undefined;
  const infillFeather = activeFeatherState
    ? createFeatherMaskNode(activeFeatherState, positionWorld)
    : undefined;
  if (infillWrist && infillFeather) {
    infill.opacityNode = float(options.fillOpacity)
      .mul(infillWrist)
      .mul(infillFeather);
    infill.maskNode = infillFeather.greaterThanEqual(0.004);
  } else if (infillWrist) {
    infill.opacityNode = float(options.fillOpacity).mul(infillWrist);
  } else if (infillFeather) {
    infill.opacityNode = float(options.fillOpacity).mul(infillFeather);
    infill.maskNode = infillFeather.greaterThanEqual(0.004);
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

  const outlineWrist = hasWristFade
    ? attribute('aWristFade', 'float').toVarying('vWristFade')
    : undefined;
  const outlineFeather = activeFeatherState
    ? createFeatherMaskNode(
        activeFeatherState,
        pushedWorldPos as unknown as typeof positionWorld
      )
    : undefined;
  if (outlineWrist && outlineFeather) {
    outline.opacityNode = float(options.outlineOpacity)
      .mul(outlineWrist)
      .mul(outlineFeather);
    outline.maskNode = outlineFeather.greaterThanEqual(0.004);
  } else if (outlineWrist) {
    outline.opacityNode = float(options.outlineOpacity).mul(outlineWrist);
  } else if (outlineFeather) {
    outline.opacityNode = float(options.outlineOpacity).mul(outlineFeather);
    outline.maskNode = outlineFeather.greaterThanEqual(0.004);
  }

  return {depth, infill, outline};
}
