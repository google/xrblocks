import type * as THREE from 'three';

import {deepMerge} from '../utils/OptionsUtils';
import {DeepPartial, DeepReadonly} from '../utils/Types';

/** Visual preset for tracked hand meshes. */
export type HandMeshStyle = 'outline' | 'default';

/** Framebuffer compositing strategy for stylized hand meshes. */
export type HandMeshCompositeMode = 'overVirtual' | 'feathered' | 'always';

/** Configuration for stylized tracked hand mesh rendering. */
export class HandMeshVisualizationOptions {
  /**
   * Visual preset for tracked hand meshes.
   * - `'outline'`: crisp white silhouette outline with subtle white translucent infill.
   * - `'default'`: raw glTF material from the hand profile asset.
   */
  style: HandMeshStyle = 'outline';
  /** Optional base URL for `left.glb` and `right.glb` hand profile assets. */
  profilePath?: string;
  /** Outline color. */
  outlineColor: THREE.ColorRepresentation = 0xffffff;
  /** Outline opacity in `[0, 1]`. */
  outlineOpacity = 0.9;
  /** Inverted-hull outline thickness in meters. */
  outlineThickness = 0.0015;
  /**
   * Perspective-invariant depth bias in meters pushing the outline pass away
   * from the camera along the view ray to suppress shallow internal creases
   * (such as the thumb-to-palm fold) without requiring a stencil buffer.
   */
  outlineDepthBias = 0.02;
  /** Translucent infill color. */
  fillColor: THREE.ColorRepresentation = 0xffffff;
  /** Translucent infill opacity in `[0, 1]`. */
  fillOpacity = 0.25;
  /**
   * Framebuffer compositing mode.
   * - `'overVirtual'`: renders only over virtual pixels using hardware `source-atop` blending
   *   (zero off-screen passes). In the desktop simulator, this requires
   *   `options.simulator.renderToRenderTexture = true` (the default); when
   *   `renderToRenderTexture` is `false`, direct compositing draws the opaque
   *   simulator room first (writing alpha `1.0`), so `'overVirtual'` behaves like `'always'`.
   * - `'feathered'`: renders a low-resolution off-screen virtual-content mask using
   *   `scene.overrideMaterial`, dilates and blurs it, and smoothly fades stylized hands
   *   around virtual objects and UI panels (works in XR and desktop regardless of
   *   `renderToRenderTexture`).
   * - `'always'`: renders with standard alpha blending over both virtual content and passthrough.
   */
  compositeMode: HandMeshCompositeMode = 'overVirtual';
  /**
   * Screen-space feather falloff radius around virtual content as a fraction of
   * viewport height when `compositeMode` is `'feathered'` (`0.06` = 6% of height;
   * `0` disables dilation and blur).
   */
  featherRadius = 0.06;
  /**
   * Resolution scale of the low-resolution off-screen mask relative to one view's
   * drawing buffer when `compositeMode` is `'feathered'` (clamped to a maximum
   * dimension of `256` px; rendered once per frame from a hypothetical center eye
   * in stereo WebXR so both eyes see identical feathering).
   */
  featherMaskScale = 0.25;
  /** Smoothly fades infill and outline near the open wrist cuff. */
  wristFade = true;
  /** Distance in meters from the wrist edge over which the wrist fade ramps from 0 to 1. */
  wristFadeLength = 0.03;
  /** Base `renderOrder` for the hand passes (uses `base`, `base + 1`, and `base + 2`). */
  renderOrder = 1_000_000_000;

  constructor(
    options?: DeepReadonly<DeepPartial<HandMeshVisualizationOptions>>
  ) {
    deepMerge(this, options);
  }
}

export class HandsOptions {
  /** Whether hand tracking is enabled. */
  enabled = false;
  /** Whether to show hand visualization. */
  visualization = false;
  /** Whether to show the virtual hand meshes when visualization is enabled. */
  visualizeMeshes = true;
  /** Visual appearance settings for tracked hand meshes. */
  mesh = new HandMeshVisualizationOptions();

  debugging = false;

  constructor(options?: DeepReadonly<DeepPartial<HandsOptions>>) {
    deepMerge(this, options);
  }

  /**
   * Enables hands tracking.
   * @returns The instance for chaining.
   */
  enableHands() {
    this.enabled = true;
    return this;
  }

  /**
   * Enables hand tracking and stylized hand mesh visualization.
   * @param meshOptions - Optional overrides for hand mesh appearance.
   * @returns The instance for chaining.
   */
  enableHandsVisualization(
    meshOptions?: DeepReadonly<DeepPartial<HandMeshVisualizationOptions>>
  ) {
    this.enabled = true;
    this.visualization = true;
    this.visualizeMeshes = true;
    if (meshOptions) {
      deepMerge(this.mesh, meshOptions);
    }
    return this;
  }
}
