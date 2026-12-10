import type * as THREE from 'three';

import type {InteractionSource} from './InteractionTypes';

export interface SemanticControlInput {
  readonly source: InteractionSource;
  readonly point: THREE.Vector3;
  readonly uv?: THREE.Vector2;
}

export interface SemanticScrollState {
  getOffset(): number;
  getViewportHeight(): number;
  projectPoint(point: THREE.Vector3): THREE.Vector2 | undefined;
  scrollBy(delta: number): boolean;
  scrollbarHit?(point: THREE.Vector3): SemanticScrollbarHit | undefined;
}

export interface SemanticScrollbarHit {
  readonly offset: number;
  readonly scale: number;
}

export interface SemanticControlState {
  readonly kind: 'button' | 'slider' | 'scroll' | 'input';
  isDisabled(): boolean;
  activate(): void;
  begin?(input: SemanticControlInput): void;
  update?(input: SemanticControlInput): void;
  complete?(): void;
  cancel?(): void;
  readonly scroll?: SemanticScrollState;
}

const CONTROLS = new WeakMap<THREE.Object3D, SemanticControlState>();
let hasNonScriptControls = false;

/** Registers one built-in semantic control without exposing UI internals. */
export function registerSemanticControl(
  object: THREE.Object3D,
  state: SemanticControlState
): void {
  if ((object as THREE.Object3D & {isXRScript?: boolean}).isXRScript !== true) {
    hasNonScriptControls = true;
  }
  CONTROLS.set(object, state);
}

/**
 * Returns whether any non-Script Object3D has registered as a semantic control.
 * Built-in UI controls all extend Script, so scene scans can skip WeakMap
 * lookups on plain meshes when this is false.
 */
export function hasNonScriptSemanticControls(): boolean {
  return hasNonScriptControls;
}

export function isSemanticControl(object: THREE.Object3D): boolean {
  return CONTROLS.has(object);
}

export function isSemanticControlDisabled(object: THREE.Object3D): boolean {
  return CONTROLS.get(object)?.isDisabled() ?? true;
}

export function getSemanticControl(
  object: THREE.Object3D
): SemanticControlState | undefined {
  return CONTROLS.get(object);
}
