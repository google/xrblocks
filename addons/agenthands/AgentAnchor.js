import * as THREE from "three";
//#region src/addons/agenthands/AgentAnchor.ts
const DEFAULT_DISTANCE_M = .7;
const DEFAULT_HEIGHT_M = -.35;
const DEFAULT_VIEW_ANGLE = THREE.MathUtils.degToRad(40);
const DEFAULT_MAX_DISTANCE_M = 3;
const MIN_HORIZONTAL_DISTANCE_M = .001;
const scratchEye = new THREE.Vector3();
const scratchOffset = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchEuler = new THREE.Euler(0, 0, 0, "YXZ");
const scratchLook = new THREE.Cylindrical();
const scratchFrom = new THREE.Cylindrical();
const scratchTo = new THREE.Cylindrical();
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
var AgentAnchor = class {
	constructor({ distance = DEFAULT_DISTANCE_M, height = DEFAULT_HEIGHT_M, viewAngle = DEFAULT_VIEW_ANGLE, maxDistance = DEFAULT_MAX_DISTANCE_M, faceViewer = false, followViewer = false } = {}) {
		this.position = new THREE.Vector3();
		this.placed_ = false;
		this.heading = 0;
		this.distance = distance;
		this.height = height;
		this.viewAngle = viewAngle;
		this.maxDistance = maxDistance;
		this.faceViewer = faceViewer;
		this.followViewer = followViewer;
	}
	/** Whether the agent has been placed yet. */
	get placed() {
		return this.placed_;
	}
	/**
	* Forgets the placement, for example when an XR session starts and the
	* camera jumps. The next `update()` or `comeIntoView()` places the agent
	* again.
	*/
	reset() {
		this.placed_ = false;
	}
	/**
	* Places the agent in front of the viewer the first time, and on every call
	* while `followViewer` is on. Call it once per frame.
	* @returns Whether the agent was placed.
	*/
	update(viewer) {
		if (this.placed_ && !this.followViewer) return false;
		this.placeInFront(viewer);
		return true;
	}
	/**
	* Whether the agent is placed, within `viewAngle` of where the viewer is
	* heading, and no further than `maxDistance` from it.
	*/
	isInView(viewer) {
		if (!this.placed_) return false;
		viewer.getWorldPosition(scratchEye);
		if (scratchEye.distanceTo(this.position) > this.maxDistance) return false;
		const look = lookFrom(scratchEye, this.position);
		if (look.radius < MIN_HORIZONTAL_DISTANCE_M) return false;
		return Math.abs(wrapAngle(look.theta - viewerHeading(viewer))) <= this.viewAngle;
	}
	/**
	* Places the agent in front of the viewer unless it is already in view.
	* @returns Whether the agent moved.
	*/
	comeIntoView(viewer) {
		if (this.isInView(viewer)) return false;
		this.placeInFront(viewer);
		return true;
	}
	/**
	* The heading (yaw, in radians) to turn the agent by: toward the viewer from
	* `from` when `faceViewer` is on, otherwise the heading it was placed with.
	*/
	facing(viewer, from = this.position) {
		if (!this.faceViewer) return this.heading;
		viewer.getWorldPosition(scratchEye);
		return lookFrom(scratchEye, from).theta;
	}
	placeInFront(viewer) {
		this.heading = viewerHeading(viewer);
		viewer.getWorldPosition(scratchEye);
		this.position.setFromCylindricalCoords(this.distance, this.heading + Math.PI, this.height).add(scratchEye);
		this.placed_ = true;
	}
};
function viewerHeading(viewer) {
	viewer.getWorldQuaternion(scratchQuat);
	return scratchEuler.setFromQuaternion(scratchQuat, "YXZ").y;
}
function lookFrom(eye, point) {
	return scratchLook.setFromVector3(scratchOffset.subVectors(eye, point));
}
function wrapAngle(angle) {
	return Math.atan2(Math.sin(angle), Math.cos(angle));
}
/**
* Moves `current` a fraction `alpha` of the way to `target` along an arc
* around `center`, usually the user's head. An agent coming back into view
* then swings around the user instead of passing through them.
* @returns `current`, moved.
*/
function glideAround(current, target, center, alpha) {
	const from = scratchFrom.setFromVector3(scratchOffset.subVectors(current, center));
	const to = scratchTo.setFromVector3(scratchOffset.subVectors(target, center));
	if (from.radius < MIN_HORIZONTAL_DISTANCE_M || to.radius < MIN_HORIZONTAL_DISTANCE_M) return current.lerp(target, alpha);
	from.theta += wrapAngle(to.theta - from.theta) * alpha;
	from.radius = THREE.MathUtils.lerp(from.radius, to.radius, alpha);
	from.y = THREE.MathUtils.lerp(from.y, to.y, alpha);
	return current.setFromCylindrical(from).add(center);
}
//#endregion
export { AgentAnchor, glideAround };
