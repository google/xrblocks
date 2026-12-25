/**
 * GNMBodyHandles.js: dots on the body that can be dragged with a ray, a pinch,
 * a controller or the mouse. IK moves the rest of the body.
 */

import * as THREE from 'three';
import * as xb from 'xrblocks';

import {GRIPS} from './GNMBodyAnimator.js';

/** Radius of a dot per metre of distance, so that far dots stay grabbable. */
const RADIUS_PER_METRE = 0.0105;
const MIN_RADIUS = 0.011;
const MAX_RADIUS = 0.03;
/** The pointer only has to come this many dot radii close. */
const HIT_SCALE = 2.6;

const _camera = new THREE.Vector3();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();

export class GNMBodyHandles extends xb.Script {
  constructor(animator) {
    super();
    this.name = 'GNMBodyHandles';
    this.animator = animator;
    this._dot = new THREE.SphereGeometry(1, 24, 16);
    this.dots = Object.keys(GRIPS).map((grip) => new Dot(grip, this._dot));
    this.add(...this.dots);
    this.visible = false;
    /** Shows the dots from the next `update` on, once they are in place. */
    this.isOn = false;
  }

  update() {
    this.visible = this.isOn;
    if (!this.visible) return;
    xb.core.camera.getWorldPosition(_camera);
    const {x: scale} = this.getWorldScale(_scale);
    for (const dot of this.dots) {
      dot.position.fromArray(this.animator.gripPosition(dot.grip));
      const distance = dot.getWorldPosition(_position).distanceTo(_camera);
      const radius = THREE.MathUtils.clamp(
        distance * RADIUS_PER_METRE,
        MIN_RADIUS,
        MAX_RADIUS
      );
      dot.scale.setScalar(radius / scale);
    }
  }

  onObjectManipulate(event) {
    const {grip} = event.owner;
    if (!grip) return;
    event.stopPropagation();
    if (event.phase === 'start') this.animator.beginDrag(grip);
    if (event.phase === 'update') {
      this.animator.dragTo(event.position.toArray());
    }
    if (event.phase === 'end' || event.phase === 'cancel') {
      this.animator.endDrag();
    }
    event.owner.setActive(event.phase === 'start' || event.phase === 'update');
  }

  dispose() {
    this._dot.dispose();
    for (const dot of this.dots) dot.dispose();
    super.dispose();
  }
}

/** One handle: a bright core, a soft halo and a larger invisible target. */
class Dot extends xb.Script {
  constructor(grip, geometry) {
    super();
    this.name = `Handle ${grip}`;
    this.grip = grip;
    this.xb = {manipulation: {actions: {translate: true}}};
    const createShell = (radius, options, renderOrder) => {
      const material = new THREE.MeshBasicMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        ...options,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.setScalar(radius);
      mesh.renderOrder = renderOrder;
      this.add(mesh);
      return mesh;
    };
    this._halo = createShell(1.7, {opacity: 0.28}, 20);
    this._core = createShell(1, {opacity: 0.95}, 21);
    this._target = createShell(HIT_SCALE, {opacity: 0}, 19);
  }

  onHoverEnter() {
    this._isHovered = true;
    this._paint();
  }

  onHoverExit() {
    this._isHovered = false;
    this._paint();
  }

  setActive(isActive) {
    this._isActive = isActive;
    this._paint();
  }

  dispose() {
    for (const mesh of this.children) mesh.material.dispose();
    super.dispose();
  }

  _paint() {
    const isLit = this._isHovered || this._isActive;
    this._halo.material.opacity = isLit ? 0.55 : 0.28;
    this._halo.scale.setScalar(isLit ? 2.1 : 1.7);
    this._core.material.color.set(this._isActive ? '#ffb454' : '#ffffff');
  }
}
