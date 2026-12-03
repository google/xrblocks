import * as THREE from 'three';

import {Script} from '../core/Script';
import type {PointerEvents, ReticleMode} from '../interaction/InteractionTypes';
import {TransformScript} from '../placement/TransformScript';
import {MAX_GRADIENT_STOPS} from './constants/GradientPanelConstants';
import type {GradientPaint, Paint, StrokeAlign} from './types/ShaderTypes';

export type UIUnit = number | `${number}%` | 'auto';
export type UIPosition = number | `${number}%`;
/** CSS-like line height: numbers are multipliers; px and % are explicit. */
export type UILineHeight = number | `${number}px` | `${number}%`;
export type UIColor = Paint;
export type UIVector2 = THREE.Vector2 | [number, number];

export interface UITransform {
  translateX?: UIPosition;
  translateY?: UIPosition;
}

export interface UIStateStyle {
  backgroundColor?: UIColor;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  borderColor?: Paint;
  borderWidth?: number;
  borderRadius?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomRightRadius?: number;
  borderBottomLeftRadius?: number;
}

export interface UIStyle extends UIStateStyle {
  width?: UIUnit;
  height?: UIUnit;
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  flexDirection?: 'row' | 'column';
  justifyContent?: 'flex-start' | 'center' | 'flex-end' | 'space-between';
  alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  alignSelf?: 'auto' | 'flex-start' | 'center' | 'flex-end' | 'stretch';
  flexGrow?: number;
  flexShrink?: number;
  flexBasis?: number | 'auto';
  position?: 'relative' | 'absolute';
  top?: UIPosition;
  right?: UIPosition;
  bottom?: UIPosition;
  left?: UIPosition;
  transform?: UITransform;
  zIndex?: number;
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  padding?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  margin?: number;
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  fontSize?: number;
  fontWeight?: number | 'normal' | 'medium' | 'bold';
  /** Like CSS: numbers multiply fontSize; use px or % strings for explicit units. */
  lineHeight?: UILineHeight;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  innerShadowColor?: Paint;
  innerShadowBlur?: number;
  innerShadowPosition?: UIVector2;
  innerShadowSpread?: number;
  innerShadowFalloff?: number;
  dropShadowColor?: Paint;
  dropShadowBlur?: number;
  dropShadowPosition?: UIVector2;
  dropShadowSpread?: number;
  dropShadowFalloff?: number;
  borderAlign?: StrokeAlign;
  display?: 'flex' | 'none';
  overflow?: 'visible' | 'hidden';
  objectFit?: 'contain' | 'cover' | 'fill';
  whiteSpace?: 'normal' | 'nowrap' | 'pre-line';
  textOverflow?: 'clip' | 'ellipsis';
  ':hover'?: UIStateStyle;
  ':active'?: UIStateStyle;
  ':disabled'?: UIStateStyle;
  ':focus'?: UIStateStyle;
  /** Applies while a UIToggle is checked or a dropdown option is selected. */
  ':checked'?: UIStateStyle;
}

export interface UIElementOptions {
  style?: UIStyle;
  children?: THREE.Object3D[];
  visible?: boolean;
  pointerEvents?: PointerEvents;
  interactionEnabled?: boolean;
  reticleMode?: ReticleMode;
}

export type UIElementKind =
  | 'card'
  | 'overlay'
  | 'panel'
  | 'text'
  | 'button'
  | 'slider'
  | 'toggle'
  | 'progress'
  | 'dropdown'
  | 'dropdownOption'
  | 'scroll'
  | 'input'
  | 'image'
  | 'icon';

interface UIElementState {
  readonly kind: UIElementKind;
  revision: number;
  structureRevision: number;
}

const STYLE_KEYS = new Set<keyof UIStyle>([
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'flexDirection',
  'justifyContent',
  'alignItems',
  'alignSelf',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'position',
  'top',
  'right',
  'bottom',
  'left',
  'transform',
  'zIndex',
  'gap',
  'rowGap',
  'columnGap',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'backgroundColor',
  'color',
  'opacity',
  'borderColor',
  'borderWidth',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'textAlign',
  'verticalAlign',
  'innerShadowColor',
  'innerShadowBlur',
  'innerShadowPosition',
  'innerShadowSpread',
  'innerShadowFalloff',
  'dropShadowColor',
  'dropShadowBlur',
  'dropShadowPosition',
  'dropShadowSpread',
  'dropShadowFalloff',
  'borderAlign',
  'display',
  'overflow',
  'objectFit',
  'whiteSpace',
  'textOverflow',
  ':hover',
  ':active',
  ':disabled',
  ':focus',
  ':checked',
]);

const STATE_STYLE_KEYS = new Set<keyof UIStateStyle>([
  'backgroundColor',
  'color',
  'opacity',
  'borderColor',
  'borderWidth',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
]);

const NUMBER_KEYS = new Set<keyof UIStyle>([
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'flexGrow',
  'flexShrink',
  'zIndex',
  'gap',
  'rowGap',
  'columnGap',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'opacity',
  'borderWidth',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'fontSize',
  'innerShadowBlur',
  'innerShadowSpread',
  'innerShadowFalloff',
  'dropShadowBlur',
  'dropShadowSpread',
  'dropShadowFalloff',
]);

const POSITION_KEYS = new Set<keyof UIStyle>([
  'top',
  'right',
  'bottom',
  'left',
]);

const PAINT_KEYS = new Set<keyof UIStyle>([
  'backgroundColor',
  'borderColor',
  'innerShadowColor',
  'dropShadowColor',
]);

const COLOR_KEYS = new Set<keyof UIStyle>(['color']);

const NONNEGATIVE_KEYS = new Set<keyof UIStyle>([
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'flexGrow',
  'flexShrink',
  'flexBasis',
  'gap',
  'rowGap',
  'columnGap',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderWidth',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
  'fontSize',
  'lineHeight',
  'innerShadowBlur',
  'dropShadowBlur',
]);

const ENUM_VALUES: Partial<Record<keyof UIStyle, readonly unknown[]>> = {
  flexDirection: ['row', 'column'],
  justifyContent: ['flex-start', 'center', 'flex-end', 'space-between'],
  alignItems: ['flex-start', 'center', 'flex-end', 'stretch'],
  alignSelf: ['auto', 'flex-start', 'center', 'flex-end', 'stretch'],
  position: ['relative', 'absolute'],
  borderAlign: ['inside', 'center', 'outside'],
  display: ['flex', 'none'],
  fontWeight: ['normal', 'medium', 'bold'],
  textAlign: ['left', 'center', 'right'],
  verticalAlign: ['top', 'middle', 'bottom'],
  overflow: ['visible', 'hidden'],
  objectFit: ['contain', 'cover', 'fill'],
  whiteSpace: ['normal', 'nowrap', 'pre-line'],
  textOverflow: ['clip', 'ellipsis'],
};

const states = new WeakMap<UIElement, UIElementState>();
const presentationObjects = new WeakMap<UIElement, THREE.Object3D>();
const presentationOwners = new WeakMap<THREE.Object3D, UIElement>();
const presentationBounds = new WeakMap<
  UIElement,
  (target: THREE.Box3) => THREE.Box3 | null
>();
const rootReferences = new Set<WeakRef<UIElement>>();

export abstract class UIElement<
  TEventMap extends THREE.Object3DEventMap = THREE.Object3DEventMap,
> extends Script<TEventMap> {
  readonly isUI = true;
  private readonly styleTarget: UIStyle = {};
  private readonly styleProxy: UIStyle;

  protected constructor(kind: UIElementKind, options: UIElementOptions = {}) {
    super();
    states.set(this, {
      kind,
      revision: 0,
      structureRevision: 0,
    });
    this.addEventListener('added', this.assertPlacement);
    this.addEventListener('childadded', this.markUIStructureDirty);
    this.addEventListener('childremoved', this.markUIStructureDirty);
    if (isUIRootKind(kind)) rootReferences.add(new WeakRef(this));
    this.styleProxy = createStyleProxy(
      this.styleTarget,
      false,
      this.markUIStyleDirty
    );
    this.style = options.style ?? {};
    this.visible = options.visible ?? true;
    this.xb = {
      pointerEvents: options.pointerEvents ?? 'auto',
      interactionEnabled: options.interactionEnabled ?? true,
    };
    if (options.reticleMode !== undefined) {
      this.xb.reticleMode = options.reticleMode;
    }
    if (options.children) this.add(...options.children);
  }

  override add(...objects: THREE.Object3D[]): this {
    for (const object of objects) validateUIChild(this, object);
    for (const object of objects) super.add(object);
    return this;
  }

  override attach(object: THREE.Object3D): this {
    validateUIChild(this, object);
    return super.attach(object);
  }

  override getWorldPosition(target: THREE.Vector3): THREE.Vector3 {
    const presentation = presentationObjects.get(this);
    return presentation
      ? presentation.getWorldPosition(target)
      : super.getWorldPosition(target);
  }

  get style(): UIStyle {
    return this.styleProxy;
  }

  set style(style: UIStyle) {
    const entries = Object.entries(cloneUIStyle(style));
    for (const key of Object.keys(this.styleTarget) as (keyof UIStyle)[]) {
      Reflect.deleteProperty(this.styleProxy, key);
    }
    for (const [key, value] of entries) {
      Reflect.set(this.styleProxy, key, value);
    }
  }

  protected markUIDirty = (): void => {
    markUIElementDirty(this);
  };

  /** Marks durable content for the next renderer commit. */
  protected markUIContentDirty = (): void => {
    this.markUIDirty();
  };

  protected markUIStructureDirty = (): void => {
    markRootStructureDirty(findUIRoot(this));
  };

  private markUIStyleDirty = (
    _property: string,
    _previous: unknown,
    _next: unknown
  ): void => {
    this.markUIDirty();
  };

  private assertPlacement = (): void => {
    const parent = this.parent;
    if (!parent) return;
    const isRoot = isUIRootKind(getUIElementKind(this));
    if (isRoot && isUIElement(parent)) {
      this.removeFromParent();
      throw new Error('Nested UICard and UIOverlay roots are not allowed.');
    }
    if (!isRoot && !isUIElement(parent)) {
      this.removeFromParent();
      throw new Error(
        'Every UI element must be below one UICard or UIOverlay root.'
      );
    }
  };
}

export function isUIElement(object: THREE.Object3D): object is UIElement {
  return states.has(object as UIElement);
}

export function getUIElementKind(element: UIElement): UIElementKind {
  return states.get(element)!.kind;
}

/** Returns the rendered object that owns an element's calculated layout. */
export function getUIPresentationObject(
  element: THREE.Object3D
): THREE.Object3D | undefined {
  return presentationObjects.get(element as UIElement);
}

/** Returns whether an object renders a semantic UI element. */
export function isUIPresentationObject(object: THREE.Object3D): boolean {
  return presentationOwners.has(object);
}

/** Registers one rendered object for world-space UI queries. */
export function registerUIPresentationObject(
  element: UIElement,
  presentation: THREE.Object3D,
  bounds?: (target: THREE.Box3) => THREE.Box3 | null
): () => void {
  presentationObjects.set(element, presentation);
  presentationOwners.set(presentation, element);
  if (bounds) presentationBounds.set(element, bounds);
  return () => {
    if (presentationObjects.get(element) === presentation) {
      presentationObjects.delete(element);
      presentationBounds.delete(element);
    }
    if (presentationOwners.get(presentation) === element) {
      presentationOwners.delete(presentation);
    }
  };
}

/** Undefined means no clipping-aware presentation is registered. */
export function getUIPresentationBounds(
  object: THREE.Object3D,
  target: THREE.Box3
): THREE.Box3 | null | undefined {
  const element = presentationOwners.get(object) ?? (object as UIElement);
  return presentationBounds.get(element)?.(target);
}

export function getUIRevision(element: UIElement): number {
  return states.get(element)!.revision;
}

export function markUIElementDirty(element: UIElement): void {
  const state = states.get(element);
  if (state) state.revision++;
}

/** Returns the revision that changes only when the physical UI tree changes. */
export function getUIStructureRevision(element: UIElement): number {
  return states.get(element)!.structureRevision;
}

/** Collects public UI roots without retaining their application lifetime. */
export function collectUIRoots(target: UIElement[]): void {
  target.length = 0;
  for (const reference of rootReferences) {
    const root = reference.deref();
    if (root) target.push(root);
    else rootReferences.delete(reference);
  }
}

/** Validates and detaches a style from caller-owned mutable values. */
export function cloneUIStyle(style: UIStyle): UIStyle {
  if (!style || typeof style !== 'object' || Array.isArray(style)) {
    throw new Error('UI style must be an object.');
  }
  for (const [key, value] of Object.entries(style)) {
    validateStyle(key, value, false);
  }
  return cloneStyleObject(style);
}

function createStyleProxy<T extends UIStyle | UIStateStyle>(
  target: T,
  stateOnly: boolean,
  onChange: (property: string, previous: unknown, next: unknown) => void
): T {
  return new Proxy(target, {
    set(object, property, value) {
      if (typeof property !== 'string') return false;
      validateStyle(property, value, stateOnly);
      if (isClearedStyleValue(property, value)) {
        if (!Reflect.has(object, property)) return true;
        const previous = Reflect.get(object, property);
        Reflect.deleteProperty(object, property);
        onChange(property, previous, undefined);
        return true;
      }
      const next = createNestedStyleValue(property, value, onChange);
      const previous = Reflect.get(object, property);
      if (previous === next) return true;
      Reflect.set(object, property, next);
      onChange(property, previous, next);
      return true;
    },
    deleteProperty(object, property) {
      if (!Reflect.has(object, property)) return true;
      const previous = Reflect.get(object, property);
      Reflect.deleteProperty(object, property);
      if (typeof property === 'string') {
        onChange(property, previous, undefined);
      }
      return true;
    },
  });
}

function createNestedStyleValue(
  property: string,
  value: unknown,
  onChange: (property: string, previous: unknown, next: unknown) => void
): unknown {
  if (!value || typeof value !== 'object') return value;
  if (isStateStyleKey(property)) {
    return createStyleProxy(
      cloneStyleObject(value as UIStateStyle),
      true,
      onChange
    );
  }
  if (property === 'transform') {
    return createTransformProxy(
      cloneStyleValue(value) as UITransform,
      onChange
    );
  }
  return value;
}

function createTransformProxy(
  transform: UITransform,
  onChange: (property: string, previous: unknown, next: unknown) => void
): UITransform {
  return new Proxy(transform, {
    set(object, property, value) {
      if (property !== 'translateX' && property !== 'translateY') return false;
      validateTransformValue(property, value);
      const previous = Reflect.get(object, property);
      if (value === undefined) Reflect.deleteProperty(object, property);
      else Reflect.set(object, property, value);
      onChange('transform', previous, value);
      return true;
    },
    deleteProperty(object, property) {
      if (property !== 'translateX' && property !== 'translateY') return false;
      const previous = Reflect.get(object, property);
      if (!Reflect.deleteProperty(object, property)) return false;
      onChange('transform', previous, undefined);
      return true;
    },
  });
}

function validateUIChild(parent: UIElement, child: THREE.Object3D): void {
  if (child === parent) {
    throw new Error('A UI element cannot be added to itself.');
  }
  if (isUIElement(child)) {
    if (isUIRootKind(getUIElementKind(child))) {
      throw new Error('Nested UICard and UIOverlay roots are not allowed.');
    }
    return;
  }
  if (getUIElementKind(parent) === 'card' && child instanceof TransformScript) {
    return;
  }
  throw new Error(
    'UI elements accept UI children. UICard also accepts TransformScript children.'
  );
}

function findUIRoot(object: THREE.Object3D): UIElement | undefined {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (isUIElement(current) && isUIRootKind(getUIElementKind(current))) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
}

function markRootStructureDirty(root: UIElement | undefined): void {
  if (!root) return;
  states.get(root)!.structureRevision++;
}

function isUIRootKind(kind: UIElementKind): boolean {
  return kind === 'card' || kind === 'overlay';
}

function validateStyle(
  property: string,
  value: unknown,
  stateOnly: boolean
): void {
  const valid = stateOnly ? STATE_STYLE_KEYS : STYLE_KEYS;
  if (!valid.has(property as never)) {
    throw new Error(`Unknown UI style property "${property}".`);
  }
  if (isClearedStyleValue(property, value)) return;
  if (stateOnly && !STATE_STYLE_KEYS.has(property as keyof UIStateStyle)) {
    throw new Error(`UI state styles cannot change "${property}".`);
  }
  if (isStateStyleKey(property)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`UI style "${property}" must be an object.`);
    }
    for (const [key, nested] of Object.entries(value)) {
      validateStyle(key, nested, true);
    }
    return;
  }
  if (property === 'transform') {
    validateTransform(value);
    return;
  }
  if (
    NUMBER_KEYS.has(property as keyof UIStyle) &&
    (typeof value !== 'number' || !Number.isFinite(value))
  ) {
    throw new Error(`UI style "${property}" must be a finite number.`);
  }
  if (PAINT_KEYS.has(property as keyof UIStyle) && !isPaint(value)) {
    throw new Error(`UI style "${property}" must be a valid paint.`);
  }
  if (
    (property === 'innerShadowPosition' || property === 'dropShadowPosition') &&
    !isVector2Like(value)
  ) {
    throw new Error(`UI style "${property}" must be a finite 2D vector.`);
  }
  if (COLOR_KEYS.has(property as keyof UIStyle)) {
    if (!isSolidColor(value) || value === 'transparent') {
      throw new Error(`UI style "${property}" must be a valid color.`);
    }
  }
  if (property === 'flexBasis' && value !== 'auto') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error('UI style "flexBasis" must be finite or "auto".');
    }
  }
  if (property === 'fontWeight' && typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error('UI style "fontWeight" must be positive and finite.');
    }
  }
  if (property === 'lineHeight' && !isLineHeight(value)) {
    throw new Error(
      'UI style "lineHeight" must be a nonnegative number, pixel value, or percentage.'
    );
  }
  if (POSITION_KEYS.has(property as keyof UIStyle) && !isUIPosition(value)) {
    throw new Error(
      `UI style "${property}" must be a finite number or percentage.`
    );
  }
  const enumValues = ENUM_VALUES[property as keyof UIStyle];
  if (
    enumValues &&
    !(property === 'fontWeight' && typeof value === 'number') &&
    !enumValues.includes(value)
  ) {
    throw new Error(`Invalid value for UI style "${property}".`);
  }
  if ((property === 'width' || property === 'height') && !isUIUnit(value)) {
    throw new Error(
      `UI style "${property}" must be a finite number, percentage, or "auto".`
    );
  }
  if (
    NONNEGATIVE_KEYS.has(property as keyof UIStyle) &&
    typeof value === 'number' &&
    value < 0
  ) {
    throw new Error(`UI style "${property}" cannot be negative.`);
  }
  if (
    (property === 'width' || property === 'height') &&
    typeof value === 'string' &&
    value.startsWith('-')
  ) {
    throw new Error(`UI style "${property}" cannot be negative.`);
  }
  if (
    property === 'opacity' &&
    typeof value === 'number' &&
    (value < 0 || value > 1)
  ) {
    throw new Error('UI style "opacity" must be between 0 and 1.');
  }
  if (
    (property === 'innerShadowFalloff' || property === 'dropShadowFalloff') &&
    typeof value === 'number' &&
    value <= 0
  ) {
    throw new Error(`UI style "${property}" must be positive.`);
  }
}

function isStateStyleKey(
  property: string
): property is ':hover' | ':active' | ':disabled' | ':focus' | ':checked' {
  return (
    property === ':hover' ||
    property === ':active' ||
    property === ':disabled' ||
    property === ':focus' ||
    property === ':checked'
  );
}

function isUIUnit(value: unknown): value is UIUnit {
  return (
    (typeof value === 'number' && Number.isFinite(value)) ||
    value === 'auto' ||
    (typeof value === 'string' && /^-?\d+(?:\.\d+)?%$/.test(value))
  );
}

function isUIPosition(value: unknown): value is UIPosition {
  return (
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && /^-?\d+(?:\.\d+)?%$/.test(value))
  );
}

function isLineHeight(value: unknown): value is UILineHeight {
  return (
    (typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
    (typeof value === 'string' && /^\d+(?:\.\d+)?(?:px|%)$/.test(value))
  );
}

function validateTransform(value: unknown): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('UI style "transform" must be an object.');
  }
  for (const [property, nested] of Object.entries(value)) {
    if (property !== 'translateX' && property !== 'translateY') {
      throw new Error(`Unknown UI transform property "${property}".`);
    }
    validateTransformValue(property, nested);
  }
}

function validateTransformValue(property: string, value: unknown): void {
  if (value !== undefined && !isUIPosition(value)) {
    throw new Error(
      `UI transform "${property}" must be a finite number or percentage.`
    );
  }
}

function isPaint(value: unknown): value is Paint {
  if (isSolidColor(value)) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;

  const gradient = value as Partial<GradientPaint>;
  if (
    !['linear', 'radial', 'angular', 'diamond'].includes(
      gradient.gradientType ?? ''
    ) ||
    !Array.isArray(gradient.stops) ||
    gradient.stops.length < 2 ||
    gradient.stops.length > MAX_GRADIENT_STOPS ||
    (gradient.rotation !== undefined &&
      (!Number.isFinite(gradient.rotation) ||
        typeof gradient.rotation !== 'number')) ||
    !isVector2Like(gradient.center) ||
    !isVector2Like(gradient.scale)
  ) {
    return false;
  }

  let previousPosition = -Infinity;
  return gradient.stops.every((stop) => {
    const valid =
      !!stop &&
      typeof stop === 'object' &&
      typeof stop.position === 'number' &&
      Number.isFinite(stop.position) &&
      stop.position >= 0 &&
      stop.position <= 1 &&
      stop.position >= previousPosition &&
      isSolidColor(stop.color);
    previousPosition = stop?.position ?? previousPosition;
    return valid;
  });
}

function isSolidColor(value: unknown): value is THREE.ColorRepresentation {
  return (
    value instanceof THREE.Color ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.trim().length > 0)
  );
}

function isVector2Like(value: unknown): boolean {
  if (value === undefined || value instanceof THREE.Vector2) return true;
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((component) =>
      typeof component === 'number' ? Number.isFinite(component) : false
    )
  );
}

/** Treats `undefined` and CSS-style `''` on paint/color keys as clearing the property. */
function isClearedStyleValue(property: string, value: unknown): boolean {
  return (
    value === undefined ||
    (value === '' &&
      (PAINT_KEYS.has(property as keyof UIStyle) ||
        COLOR_KEYS.has(property as keyof UIStyle)))
  );
}

function cloneStyleObject(style: UIStateStyle): UIStateStyle;
function cloneStyleObject(style: UIStyle): UIStyle;
function cloneStyleObject(
  style: UIStyle | UIStateStyle
): UIStyle | UIStateStyle {
  const entries: [string, unknown][] = [];
  for (const [key, value] of Object.entries(style)) {
    if (isClearedStyleValue(key, value)) continue;
    entries.push([
      key,
      isStateStyleKey(key)
        ? cloneStyleObject(value as UIStateStyle)
        : cloneStyleValue(value),
    ]);
  }
  return Object.fromEntries(entries) as UIStyle;
}

function cloneStyleValue(value: unknown): unknown {
  if (value instanceof THREE.Color) return value.clone();
  if (value instanceof THREE.Vector2) return value.clone();
  if (Array.isArray(value)) return value.map(cloneStyleValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [key, cloneStyleValue(nested)])
  );
}
