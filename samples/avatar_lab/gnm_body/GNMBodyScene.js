/**
 * GNMBodyScene.js: loads the model, stands it on the floor in front of the
 * viewer and connects it to the panels.
 */

import * as THREE from 'three';
import * as xb from 'xrblocks';

import {GNMBodyAnimator} from './GNMBodyAnimator.js';
import {GNMBodyAvatar} from './GNMBodyAvatar.js';
import {
  downloadBody,
  keepBody,
  keptBody,
  pickBody,
  readBody,
  writeBody,
} from './GNMBodyFile.js';
import {GNMBodyHandles} from './GNMBodyHandles.js';
import {
  GNM_BODY_DATA_URL,
  GNM_BODY_TEXTURE_URL,
  GNMBodyModel,
  IDENTITY_RANGES,
  loadBodyData,
} from './GNMBodyModel.js';
import {GNMBodyTracking} from './GNMBodyTracking.js';
import {GNMBodyUI} from './GNMBodyUI.js';
import {GNMBodyWebcam} from './GNMBodyWebcam.js';

/** Where the body stands, relative to the viewer's eyes or to the floor. */
const SIZES = {
  life: {scale: 1, distance: 2.3, aboveFloor: 0.02},
  tabletop: {scale: 0.3, distance: 1.05, belowEyes: 0.5},
};
/**
 * A reflection is as far behind the mirror as the person is in front of it. In
 * metres: the closest that a life-size body comes, how much further away than
 * the person it stands, and the smallest step that is worth taking.
 */
const MIRROR = {closest: 1, behind: 0.3, step: 0.35};
/** The toolbar hangs below the face of a body that is closer than this. */
const NEAR_DISTANCE = 1.5;
/** From the floor to the eyes, in metres, until the camera has a height. */
const EYE_HEIGHT = 1.6;
const GLIDE_SECONDS = 0.6;

/** Largest coefficient per group for random people; larger ones look odd. */
const RANDOM_LIMITS = {
  skeleton: 1.5,
  proportions: 0,
  body: 1.1,
  face: 1.15,
  hands: 1.15,
};

/** Space for the invisible drag surfaces around the body, in metres. */
const BODY_BOUNDS = new THREE.Box3(
  new THREE.Vector3(-0.31, 0, -0.25),
  new THREE.Vector3(0.31, 1.8, 0.25)
);

const TURNTABLE = {
  actions: {translate: true, rotate: true, scale: true},
  handle: {action: xb.ManipulationAction.Rotate},
};
/** Without rotation nothing covers the drag handles on the body. */
const PLATFORM_ONLY = {actions: {translate: true, scale: true}};

export class GNMBodyScene extends xb.Script {
  init() {
    this.name = 'GNMBodyScene';
    this._addLights();
    this.timer = new THREE.Timer();
    this.tracking = new GNMBodyTracking();
    this.size = 'life';
    this._distance = SIZES.life.distance;
    this._isNear = false;
    this._glides = new Map();

    this.viewer = new xb.ModelViewer({
      origin: 'source',
      manipulation: TURNTABLE,
      // Leaves a strip in front of the body that is easy to grab.
      platformMargin: {x: 0.35, y: 0.45},
      castShadow: false,
      receiveShadow: false,
    });
    this.add(this.viewer);

    this.ui = new GNMBodyUI({
      load: () => this.load(),
      setShape: (index, value) => {
        this.animator.setIdentityCoefficient(index, value);
      },
      randomizeShape: () => this._changeShape(randomIdentity()),
      resetShape: () => this._changeShape(new Float32Array(42)),
      saveBody: () => this.saveBody(),
      loadBody: () => this.loadBody(),
      play: (name) => this.play(name),
      setExpression: (name) => this.setExpression(name),
      setEyeContact: (isOn) => (this.animator.eyeContact = isOn),
      setPosing: (isOn) => this.setPosing(isOn),
      setMirroring: (isOn) => this.setMirroring(isOn),
      setWebcam: (isOn) => this.setWebcam(isOn),
      setView: (view) => this.avatar.setView(view),
      setSize: (size) => this.setSize(size),
      recenter: () => this.placement.place(),
    });
    this.placement = new xb.PlaceInFront({
      onPlaced: () => this._placeBody(false),
    });
    this.ui.add(this.placement);
    this.add(this.ui);
    this.load();
  }

  onSimulatorStarted() {
    this._hasStarted = true;
  }

  onXRSessionStarted() {
    this._hasStarted = true;
  }

  update(time) {
    this.timer.update(time);
    // The simulator raises the camera to eye height long before its room has
    // loaded. Following it shows the download progress right away.
    const eyeHeight = xb.core.camera.position.y;
    if (!this._hasStarted && this.ui.position.y !== eyeHeight) {
      this.placement.place();
    }
    if (!this.avatar) return;
    // A long pause, such as a hidden tab, must not turn into one big step, and
    // the clock can jump back a little when a headset session starts or ends.
    const delta = THREE.MathUtils.clamp(this.timer.getDelta(), 0, 0.05);
    this._updateGlides(delta);
    this._updateBody(delta);
  }

  _updateBody(delta) {
    this.webcam.update();
    this._keepDistance(MIRROR.step);
    const eyes = xb.core.camera.getWorldPosition(new THREE.Vector3());
    const changed = this.animator.update(
      delta,
      this.viewer.worldToLocal(eyes).toArray(),
      {
        person: this._isMirroring
          ? this.tracking.readPerson(this.viewer)
          : null,
        webcam: this.webcam,
      }
    );
    if (changed === 'body') this.ui.shape.setStats(this.animator.measure);
    this.avatar.sync(changed);
  }

  /** Downloads the model and swaps the loading card for the controls. */
  async load() {
    if (this._isLoading || this.avatar) return;
    this._isLoading = true;
    const {loading} = this.ui;
    try {
      loading.setProgress(0, 'Connecting...');
      const data = await loadBodyData(GNM_BODY_DATA_URL, (loaded) =>
        loading.setProgress(
          loaded,
          loaded < 1
            ? `Downloading the model, ${Math.round(loaded * 100)}%`
            : 'Preparing the model...'
        )
      );
      this._createBody(data, GNM_BODY_TEXTURE_URL);
      this.ui.showControls();
      // A short greeting shows that the body is alive.
      this.play('wave');
      this._greeting = setTimeout(() => this.play('idle'), 4600);
    } catch (error) {
      console.error('The body model could not be loaded.', error);
      loading.setError('The model could not be loaded. Check the connection.');
    } finally {
      this._isLoading = false;
    }
  }

  play(name) {
    clearTimeout(this._greeting);
    this.animator.play(name);
    this.ui.motion.moves.value = name;
    this._setMode(null);
  }

  /**
   * Shows drag handles on a frozen body, or goes back to the last move. The body
   * keeps its pose or moves to a given one.
   */
  setPosing(isOn, pose) {
    if (!isOn) return this.play(this.animator.motion);
    clearTimeout(this._greeting);
    this.animator.holdPose(pose);
    this._setMode('posing');
  }

  /** Lets the viewer's head and hands drive the body. */
  setMirroring(isOn) {
    if (!isOn) return this.play(this.animator.motion);
    clearTimeout(this._greeting);
    this.animator.startMirroring();
    this._setMode('mirroring');
  }

  /** Puts on one of the expressions of the panel instead of a tracked one. */
  setExpression(name) {
    this.animator.expression = name;
    this.webcam.stop();
  }

  /** Lets the viewer's webcam drive the body. */
  setWebcam(isOn) {
    if (isOn) this.webcam.start();
    else this.webcam.stop();
  }

  /** Saves the body as a JSON file, with a copy in the browser. */
  saveBody() {
    const text = writeBody(this.animator.capture(), this.model);
    keepBody(text);
    downloadBody(text);
    this.ui.shape.showStatus('Saved as a JSON file');
  }

  /**
   * Loads a body from a JSON file. A file dialog would interrupt a headset
   * session, so there it is the copy of the last save instead.
   */
  async loadBody() {
    const isInSession = xb.core.renderer.xr.isPresenting;
    const text = isInSession ? keptBody() : await pickBody();
    const {shape} = this.ui;
    if (text === null) return shape.showStatus('Nothing saved yet');
    try {
      this._restore(readBody(text, this.model));
      shape.showStatus(isInSession ? 'Loaded the last save' : 'Loaded');
    } catch (error) {
      console.warn('The body could not be loaded.', error);
      shape.showStatus('Not a valid body file');
    }
  }

  /** Moves the body between the floor and an imagined table. */
  setSize(size) {
    this.size = size;
    this.stand.visible = size === 'tabletop';
    this.avatar.shadow.visible = size === 'life';
    this._distance = this._mirrorDistance;
    this._placeBody(true);
  }

  /** Keeps a life-size body on the floor while it is dragged around. */
  onObjectManipulate(event) {
    this._glides.delete(event.owner);
    if (event.owner !== this.viewer) return;
    if (event.action === 'translate' && this.size === 'life') {
      this.viewer.position.y = this._floor + SIZES.life.aboveFloor;
    }
  }

  dispose() {
    clearTimeout(this._greeting);
    this.webcam?.dispose();
    this.avatar?.dispose();
    this.stand?.traverse(({geometry, material}) => {
      geometry?.dispose();
      material?.dispose();
    });
    super.dispose();
  }

  _addLights() {
    this.add(new THREE.HemisphereLight('#eef3ff', '#3a3f4b', 0.95));
    // The key light comes from the side, which brings out the form.
    const key = new THREE.DirectionalLight('#fff4e6', 3.1);
    key.position.set(2.5, 2.9, 2.1);
    const rim = new THREE.DirectionalLight('#cfe2ff', 2.8);
    rim.position.set(-2.6, 2.4, -1.4);
    this.add(key, rim);
  }

  _createBody(data, textureUrl) {
    this.model = new GNMBodyModel(data);
    this.animator = new GNMBodyAnimator(this.model);
    this.webcam = new GNMBodyWebcam(this.model, () => this._showWebcam());
    this.avatar = new GNMBodyAvatar(this.model, textureUrl);
    this.stand = createStand();
    // The viewer sizes its drag surfaces from this box, not from the skin,
    // which only the GPU knows in its posed form.
    const content = new THREE.Group();
    const size = BODY_BOUNDS.getSize(new THREE.Vector3());
    const bounds = new THREE.Mesh(new THREE.BoxGeometry(...size.toArray()));
    BODY_BOUNDS.getCenter(bounds.position);
    bounds.visible = false;
    content.add(bounds);
    this.viewer.setContent(content);
    content.add(this.avatar);
    this.handles = new GNMBodyHandles(this.animator);
    this.viewer.add(this.stand, this.handles);
    // Settles into the idle pose before the body is seen for the first time.
    this._updateBody(0);
  }

  /** `mode` is 'posing', 'mirroring' or null for a plain motion. */
  _setMode(mode) {
    const {toggles, moves} = this.ui.motion;
    this._isMirroring = mode === 'mirroring';
    toggles.posing.checked = mode === 'posing';
    toggles.mirroring.checked = mode === 'mirroring';
    if (mode) moves.value = null;
    this.handles.isOn = mode === 'posing';
    this.viewer.manipulation = mode === 'posing' ? PLATFORM_ONLY : TURNTABLE;
  }

  _showWebcam() {
    if (Boolean(this.webcam.preview) !== Boolean(this.ui.picture)) {
      this._keepDistance(0);
    }
    this.ui.showWebcam(this.webcam);
    const {expression} = this.animator;
    this.ui.motion.expressions.value = this.webcam.isOn ? null : expression;
  }

  /** Moves the body closer or further away if the difference is large enough. */
  _keepDistance(smallestStep) {
    const distance = this._mirrorDistance;
    if (Math.abs(distance - this._distance) <= smallestStep) return;
    this._distance = distance;
    this._placeBody(true);
  }

  /** How far away the body should stand, like a reflection while there is one. */
  get _mirrorDistance() {
    const {distance} = SIZES[this.size];
    if (this.size !== 'life' || !this.webcam?.preview) return distance;
    return THREE.MathUtils.clamp(
      (this.webcam.person?.distance ?? 0) + MIRROR.behind,
      MIRROR.closest,
      distance
    );
  }

  _changeShape(identity) {
    this.animator.blendIdentity(identity);
    this.ui.shape.setValues(identity);
  }

  /** Brings back a body from `readBody`. A webcam goes on leading it. */
  _restore({identity, expression, motion, pose}) {
    this._changeShape(identity);
    this.animator.expression = expression;
    this._showWebcam();
    this.play(motion);
    if (pose) this.setPosing(true, pose);
  }

  /** The height of the floor. On the page before a session, the eyes are at 0. */
  get _floor() {
    const {y} = this.ui.position;
    return y > 0 ? 0 : y - EYE_HEIGHT;
  }

  /** Puts the body in front of the panels, at once or with a short glide. */
  _placeBody(isAnimated) {
    const {scale, aboveFloor, belowEyes} = SIZES[this.size];
    const isNear = this.size === 'life' && this._distance < NEAR_DISTANCE;
    const position = new THREE.Vector3(0, 0, -this._distance)
      .applyQuaternion(this.ui.quaternion)
      .add(this.ui.position);
    position.y = belowEyes
      ? this.ui.position.y - belowEyes
      : this._floor + aboveFloor;
    this._glide(
      this.viewer,
      {
        position,
        quaternion: this.ui.quaternion.clone(),
        scale: new THREE.Vector3().setScalar(scale),
      },
      isAnimated
    );
    if (isNear !== this._isNear) {
      this._isNear = isNear;
      this._glide(this.ui.toolbar, this.ui.toolbarPlace(isNear), isAnimated);
    }
  }

  /** Moves an object to a new transform, at once or within a moment. */
  _glide(object, target, isAnimated) {
    const from = {
      position: object.position.clone(),
      quaternion: object.quaternion.clone(),
      scale: object.scale.clone(),
    };
    const elapsed = isAnimated ? 0 : GLIDE_SECONDS;
    this._glides.set(object, {from, target, elapsed});
    if (!isAnimated) this._updateGlides(0);
  }

  _updateGlides(delta) {
    for (const [object, glide] of this._glides) {
      const {from, target} = glide;
      glide.elapsed += delta;
      const t = THREE.MathUtils.smoothstep(glide.elapsed, 0, GLIDE_SECONDS);
      object.position.lerpVectors(from.position, target.position, t);
      object.quaternion.slerpQuaternions(from.quaternion, target.quaternion, t);
      object.scale.lerpVectors(from.scale, target.scale, t);
      if (t >= 1) this._glides.delete(object);
    }
  }
}

/** A round stand, so that a small body does not float in mid-air. */
function createStand() {
  const stand = new THREE.Group();
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.33, 0.33, 0.045, 96).translate(0, -0.021, 0),
    new THREE.MeshStandardMaterial({color: '#202124', roughness: 0.4})
  );
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.33, 0.0035, 8, 128).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({color: '#c4c6cc'})
  );
  // Pointers go through it to the platform, which moves the body.
  disc.raycast = rim.raycast = () => {};
  stand.add(disc, rim);
  stand.visible = false;
  return stand;
}

/** Uniform within the limits, like the randomizer on the GNM Body page. */
function randomIdentity() {
  const identity = new Float32Array(42);
  for (const [group, [start, end]] of Object.entries(IDENTITY_RANGES)) {
    for (let i = start; i < end; i++) {
      identity[i] = (Math.random() * 2 - 1) * RANDOM_LIMITS[group];
    }
  }
  return identity;
}
