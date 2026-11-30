import * as THREE from "three";
//#region src/addons/agenthands/AgentAnchor.d.ts
export interface AgentAnchorOptions {
  /** Metres in front of the viewer to place the agent. */
  distance?: number;
  /** Metres above the viewer's eyes to place the agent; negative is below. */
  height?: number;
  /**
   * Radians from where the viewer is heading within which the agent is in
   * view. Looking up or down doesn't count, the same as for placement.
   */
  viewAngle?: number;
  /** Metres from the viewer beyond which the agent is out of view. */
  maxDistance?: number;
  /**
   * Whether the agent turns in place to face the viewer as they move. When
   * off, it keeps the heading it was placed with. Defaults to off.
   */
  faceViewer?: boolean;
  /**
   * Whether the agent follows the viewer, staying in front of them as they
   * turn and walk, instead of staying where it was placed. While following it
   * also faces them, so `faceViewer` makes no difference. Defaults to off.
   */
  followViewer?: boolean;
}
/**
 * Keeps the agent world-locked. It is placed in front of the viewer once and
 * then stays at that spot in the room as the viewer turns and walks, unless
 * `followViewer` is on. Call `update()` each frame and turn the agent by
 * `facing()`: it keeps the direction it was placed with, or with `faceViewer`
 * on, turns in place toward the viewer. `comeIntoView()` brings it back in
 * front of the viewer when it is out of view, for example when the user
 * starts talking to it.
 *
 * The viewer is usually the camera and looks down its local -Z axis.
 */
export declare class AgentAnchor {
  /** Where the agent rests in the world. */
  readonly position: THREE.Vector3;
  /** Whether the agent turns in place to face the viewer as they move. */
  faceViewer: boolean;
  /** Whether the agent follows the viewer instead of staying where it was placed. */
  followViewer: boolean;
  private placed_;
  private heading;
  private distance;
  private height;
  private viewAngle;
  private maxDistance;
  constructor({ distance, height, viewAngle, maxDistance, faceViewer, followViewer }?: AgentAnchorOptions);
  /** Whether the agent has been placed yet. */
  get placed(): boolean;
  /**
   * Forgets the placement, for example when an XR session starts and the
   * camera jumps. The next `update()` or `comeIntoView()` places the agent
   * again.
   */
  reset(): void;
  /**
   * Places the agent in front of the viewer the first time, and on every call
   * while `followViewer` is on. Call it once per frame.
   * @returns Whether the agent was placed.
   */
  update(viewer: THREE.Object3D): boolean;
  /**
   * Whether the agent is placed, within `viewAngle` of where the viewer is
   * heading, and no further than `maxDistance` from it.
   */
  isInView(viewer: THREE.Object3D): boolean;
  /**
   * Places the agent in front of the viewer unless it is already in view.
   * @returns Whether the agent moved.
   */
  comeIntoView(viewer: THREE.Object3D): boolean;
  /**
   * The heading (yaw, in radians) to turn the agent by: toward the viewer from
   * `from` when `faceViewer` is on, otherwise the heading it was placed with.
   */
  facing(viewer: THREE.Object3D, from?: THREE.Vector3): number;
  private placeInFront;
}
/**
 * Moves `current` a fraction `alpha` of the way to `target` along an arc
 * around `center`, usually the user's head. An agent coming back into view
 * then swings around the user instead of passing through them.
 * @returns `current`, moved.
 */
export declare function glideAround(current: THREE.Vector3, target: THREE.Vector3, center: THREE.Vector3, alpha: number): THREE.Vector3;
//#endregion