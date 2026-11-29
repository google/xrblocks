import type * as THREE from 'three';

import type {WebGLOrWebGPURenderer} from '../../core/RendererTypes';
import type {UIElement} from '../UIElement';
import type {UITheme} from '../UITheme';
import type {UIValidationIssue} from '../UIValidation';
import type {HitSurfaceOptions} from '../../interaction/HitRegistry';

export interface UIHitMapping {
  readonly physical: THREE.Object3D;
  readonly logical: UIElement;
  readonly options?: HitSurfaceOptions;
}

/** One flag per cursor slot. */
export type CursorFlags = [boolean, boolean];

export interface UIPresentationState {
  readonly hovered: boolean;
  readonly active: boolean;
  readonly disabled: boolean;
  readonly focused?: boolean;
  readonly checked?: boolean;
  /**
   * Per cursor slot, whether it has a point written to the slot's cursor
   * point. Without it, no slot has a point.
   */
  readonly cursorPresent?: Readonly<CursorFlags>;
  /**
   * Per cursor slot, whether its pointer is selecting the element. Without
   * it, every cursor point uses `active`.
   */
  readonly cursorSelecting?: Readonly<CursorFlags>;
}

export type UIPresentationStateFor = (
  element: UIElement,
  cursorPoints?: readonly [THREE.Vector3, THREE.Vector3]
) => UIPresentationState;

export interface UIMount {
  readonly object: THREE.Object3D;
  /** Releases detached children across all retained mounts before any commit. */
  prepareCommit?(): void;
  /**
   * Commits durable public state before layout and hit testing. A mapping list
   * is returned only when physical hit objects changed.
   */
  commit(
    theme: UITheme,
    viewport: {width: number; height: number},
    rootOrder: number
  ): readonly UIHitMapping[] | undefined;
  present(stateFor: UIPresentationStateFor): void;
  update(deltaSeconds: number): void;
  validate(): readonly UIValidationIssue[];
  /** Marks physical hit mappings dirty so the next commit returns them again. */
  invalidateHitMappings?(): void;
  setActive?(active: boolean): void;
  dispose(): void;
}

export interface UIBackend {
  configureRenderer?(renderer: WebGLOrWebGPURenderer): void;
  handlePointerTarget?(target?: THREE.Object3D): void;
  createMount(root: UIElement): UIMount;
  dispose(): void;
}

export interface UIBackendModule {
  createUIBackend(): UIBackend;
}
