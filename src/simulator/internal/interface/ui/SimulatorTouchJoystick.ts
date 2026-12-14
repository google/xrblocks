import {css, html, LitElement} from 'lit';
import {customElement} from 'lit/decorators/custom-element.js';
import * as THREE from 'three';

/** Thumb travel from the center to full deflection, in CSS pixels. */
const MAX_TRAVEL = 40;

/**
 * An on-screen thumbstick for walking on touchscreens, like the left stick in
 * a touch game layout. It writes its deflection to `axes`.
 */
@customElement('xrblocks-simulator-touch-joystick')
export class SimulatorTouchJoystick extends LitElement {
  static styles = css`
    :host {
      position: fixed;
      left: 1.5rem;
      bottom: 6rem;
      z-index: 9999;
      width: 7rem;
      height: 7rem;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      opacity: 0.4;
      transition: opacity 0.2s ease;
    }

    :host([active]) {
      opacity: 1;
    }

    .base {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      border: 1.5px solid rgba(255, 255, 255, 0.6);
      background: rgba(0, 0, 0, 0.3);
      backdrop-filter: blur(4px);
    }

    .thumb {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 3rem;
      height: 3rem;
      margin: -1.5rem 0 0 -1.5rem;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.85);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    }
  `;

  /** Deflection, -1 to 1 on each axis, with positive y pulled back. */
  axes = new THREE.Vector2();

  private pointerId?: number;
  private center = {x: 0, y: 0};

  connectedCallback() {
    super.connectedCallback();
    this.addEventListener('pointerdown', this.onPointerDown);
    this.addEventListener('pointermove', this.onPointerMove);
    this.addEventListener('pointerup', this.release);
    this.addEventListener('pointercancel', this.release);
    this.addEventListener('lostpointercapture', this.release);
  }

  disconnectedCallback() {
    this.removeEventListener('pointerdown', this.onPointerDown);
    this.removeEventListener('pointermove', this.onPointerMove);
    this.removeEventListener('pointerup', this.release);
    this.removeEventListener('pointercancel', this.release);
    this.removeEventListener('lostpointercapture', this.release);
    this.release();
    super.disconnectedCallback();
  }

  private onPointerDown = (event: PointerEvent) => {
    if (this.pointerId !== undefined) return;
    event.preventDefault();
    this.pointerId = event.pointerId;
    this.toggleAttribute('active', true);
    this.setPointerCapture(event.pointerId);
    const rect = this.getBoundingClientRect();
    this.center = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    this.onPointerMove(event);
  };

  private onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== this.pointerId) return;
    const offset = new THREE.Vector2(
      event.clientX - this.center.x,
      event.clientY - this.center.y
    ).clampLength(0, MAX_TRAVEL);
    this.axes.copy(offset).divideScalar(MAX_TRAVEL);
    this.moveThumb(offset);
  };

  private release = (event?: PointerEvent) => {
    if (event && event.pointerId !== this.pointerId) return;
    this.pointerId = undefined;
    this.toggleAttribute('active', false);
    this.axes.set(0, 0);
    this.moveThumb(this.axes);
  };

  private moveThumb({x, y}: THREE.Vector2) {
    const thumb = this.renderRoot.querySelector<HTMLElement>('.thumb');
    if (thumb) thumb.style.transform = `translate(${x}px, ${y}px)`;
  }

  render() {
    return html`<div class="base"></div>
      <div class="thumb"></div>`;
  }
}
