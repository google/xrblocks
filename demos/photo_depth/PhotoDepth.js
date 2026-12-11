import * as THREE from 'three';
import * as xb from 'xrblocks';
import {
  compileModel,
  describeError,
  fetchCachedModel,
  loadLiteRtRuntime,
  runModel,
} from 'xrblocks/addons/litert/index.js';
import {palette} from 'xrblocks/addons/utils/Palette.js';

import {ArucoCalibration} from './ArucoCalibration.js';
import {BallShooter} from './BallShooter.js';
import {CameraModel} from './CameraModel.js';
import {
  compareDepth,
  floorScale,
  freezeSensedDepth,
  photoFloorHeight,
} from './depthcompare.js';
import {
  buildDepthMap,
  depthMapToCloud,
  depthRange,
  disposeObject,
  horizontalFov,
  intrinsicsFromFov,
  intrinsicsFromProjection,
  intrinsicsToLetterbox,
  samplePointMap,
  solveFocalShift,
  solveShift,
} from './depthmap.js';
import {
  MESH_MODES,
  applyMeshMode,
  buildDepthMesh,
  createDepthMesh,
  depthTexture,
  photoTexture,
} from './depthmesh.js';
import {
  MOGE_MODEL_SIZES_MB,
  MOGE_MODEL_URLS,
  MOGE_SIZE,
  inferMoge,
  preprocess,
} from './moge.js';
import {PhotoPhysics} from './PhotoPhysics.js';
import {Ink} from './Ink.js';
import {Pins, pinPlacement, raycastMesh} from './Pins.js';

const CACHE_NAME = 'xrblocks-photo-depth-v1';
const CAMERA_STATE_LABELS = {
  initializing: 'Starting camera...',
  no_devices_found: 'No camera found - capture is unavailable.',
  error: 'Camera failed to start.',
};

let BLANK = null;
/** A shared 16:9 dark placeholder for the thumbnails. */
function blankTexture() {
  if (!BLANK) {
    const w = 16;
    const h = 9;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([40, 40, 40, 255], i * 4);
    BLANK = new THREE.DataTexture(data, w, h);
    BLANK.needsUpdate = true;
  }
  return BLANK;
}

/** What a pinch / trigger / click in open space does once there is a mesh. */
const TAP_MODES = ['pins', 'draw', 'balls'];
const BALLS_PER_SECOND = 12;
const BALL_SPEED = 4; // m/s
/**
 * The photo's lowest upward-facing surface counts as its floor only this far
 * below the camera: a desk-only photo reports the desk (0.9 m still picked
 * up a desk on a headset).
 */
const MIN_FLOOR_DROP = xb.getUrlParamFloat('minFloorDrop', 1.2);

const percent = (value) => `${(value * 100).toFixed(1)}%`;
/** Manual depth-scale steps; nearer and farther undo each other. */
const SCALE_NUDGES = [
  {label: 'Nearer 5%', icon: 'keyboard_double_arrow_down', factor: 1 / 1.05},
  {label: '1%', icon: 'keyboard_arrow_down', factor: 1 / 1.01},
  {label: '1%', icon: 'keyboard_arrow_up', factor: 1.01},
  {label: 'Farther 5%', icon: 'keyboard_double_arrow_up', factor: 1.05},
];

/**
 * Photo -> world-aligned metric depth. Captures a device-camera photo, runs
 * MoGe-2 on it, recovers metric depth with the camera's focal length, and
 * places the result back where the camera saw it, as a colored point cloud
 * overlaying the real scene. Where the headset senses depth, the photo depth
 * is compared against it; "Fit to sensed" / "Snap floor" correct the scale.
 *
 * Panel text is ASCII only: the uikit font lacks glyphs such as the middle
 * dot or the degree sign.
 */
export class PhotoDepth extends xb.Script {
  static dependencies = {deviceCamera: xb.XRDeviceCamera};

  params = new URLSearchParams(location.search);
  model = null;
  accelerator = 'wasm';
  runtime = null;
  readyLabel = '';
  ready = false;
  busy = false;
  disposed = false;
  bootStage = 'runtime';
  cropContext = null;
  /** Last capture: model outputs, camera and sensed depth. */
  result = null;
  depthMap = null;
  comparison = null;
  cloud = null;
  cloudVisible = true;
  /** Triangle mesh of the depth map, and how it is shown. */
  mesh = null;
  meshMode = MESH_MODES.includes(this.params.get('mesh'))
    ? this.params.get('mesh')
    : 'off';
  photoTexture = null;
  depthTexture = null;
  /** Invisible copy of the mesh that catches the balls' shadows. */
  shadowCatcher = null;
  tapMode = TAP_MODES.includes(this.params.get('tap'))
    ? this.params.get('tap')
    : 'pins';
  /** World height of the photo's floor (null: none in the photo). */
  photoFloorY = null;
  /** Whether balls also land on a plane at the photo floor (off by default). */
  floorPlane = xb.getUrlParamBool('floorPlane', false);
  /** The demo's own Rapier world (loaded on first use of balls). */
  physics = null;
  physicsLoading = null;
  /** Controllers holding select in balls mode -> last spawn time. */
  shooting = new Map();
  lastUpdateTime = null;
  /** User scale correction on top of MoGe's metric scale. */
  userScale = 1;
  scaleNote = '';

  init({deviceCamera}) {
    this.deviceCamera = deviceCamera;
    this.cameraModel = new CameraModel(deviceCamera);
    if (this.params.get('cal') !== 'sdk') {
      this.cameraModel.useStoredCalibration();
    }
    this.calibration = new ArucoCalibration({
      onFreeze: (calibration, converged) => {
        this.cameraModel.setCalibration(
          calibration,
          converged ? 'ArUco (converged)' : 'ArUco (NOT converged)'
        );
        this.refreshButtons();
        this.status(`${this.cameraModel.describe()}\nCapture again to use it.`);
      },
      onClose: () => this.refreshButtons(),
    });

    this.statusText = new xb.UIText({
      text: 'Loading LiteRT runtime...',
      style: {fontSize: 14, lineHeight: 1.35, whiteSpace: 'pre-line'},
    });
    const button = (label, icon, onClick, disabled = false) =>
      new xb.UIButton({
        label,
        icon,
        disabled,
        style: {flexGrow: 1},
        onClick,
      });
    const row = (...children) =>
      new xb.UIPanel({style: {flexDirection: 'row', gap: 8}, children});

    this.captureButton = button(
      'Capture',
      'photo_camera',
      () => void this.capture(),
      true
    );
    this.clearButton = button('Clear', 'delete', () => this.clear(), true);
    this.fitButton = button(
      'Fit to sensed',
      'straighten',
      () => this.fitToSensed(),
      true
    );
    this.floorButton = button(
      'Snap floor',
      'vertical_align_bottom',
      () => this.snapFloor(),
      true
    );
    this.resetScaleButton = button(
      'Reset scale',
      'restart_alt',
      () => this.setUserScale(1, ''),
      true
    );
    // Manual depth nudges: MoGe's metric scale is its weakest output (the
    // shape is usually right to a few percent), so a single factor about the
    // capture point, which slides every point along its own camera ray and
    // keeps the photo aligned, fixes most of the visible offset.
    this.nudgeButtons = SCALE_NUDGES.map(({label, icon, factor}) =>
      button(label, icon, () => this.nudgeScale(factor), true)
    );
    this.cameraButton = button('Camera: SDK', 'photo_camera_front', () =>
      this.toggleCamera()
    );
    this.calibrateButton = button('Calibrate', 'qr_code_2', () =>
      this.toggleCalibration()
    );
    this.meshButton = button(
      'Mesh: off',
      'deployed_code',
      () => this.cycleMeshMode(),
      true
    );
    // What MoGe saw and what it made of it (padding cropped; black = no
    // depth). Placeholders until the first capture.
    const thumbnail = () =>
      new xb.UIImage({
        src: blankTexture(),
        style: {flexGrow: 1, flexBasis: 0, borderRadius: 6},
      });
    this.photoImage = thumbnail();
    this.depthImage = thumbnail();
    this.tapButton = button(
      'Tap: pins',
      'touch_app',
      () => void this.cycleTapMode()
    );
    this.floorPlaneButton = button('Floor plane: off', 'layers', () =>
      this.toggleFloorPlane()
    );
    this.clearMarksButton = button(
      'Clear marks',
      'ink_eraser',
      () => this.clearMarks(),
      true
    );
    this.cloudButton = button(
      'Hide cloud',
      'visibility_off',
      () => this.toggleCloud(),
      true
    );

    const card = new xb.UICard({
      size: {width: 0.62, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {flexDirection: 'column', gap: 10, padding: 18},
      children: [
        new xb.UIText({
          text: 'Photo Depth',
          style: {fontSize: 26, fontWeight: 'bold'},
        }),
        new xb.UIText({
          text:
            'MoGe-2 on-device via LiteRT.js turns one camera photo into ' +
            'metric depth, placed back where the camera saw it.',
          style: {fontSize: 13, lineHeight: 1.35, opacity: 0.8},
        }),
        this.statusText,
        row(this.captureButton, this.clearButton),
        row(this.photoImage, this.depthImage),
        row(this.cloudButton, this.meshButton),
        new xb.UIText({
          text: 'Adjust depth until the points sit on the real surfaces:',
          style: {fontSize: 13, opacity: 0.8},
        }),
        row(...this.nudgeButtons),
        row(this.fitButton, this.floorButton, this.resetScaleButton),
        new xb.UIText({
          text: 'Pinch / click in open space to pin a note, draw (hold) or throw balls:',
          style: {fontSize: 13, opacity: 0.8},
        }),
        row(this.tapButton, this.floorPlaneButton, this.clearMarksButton),
        row(this.cameraButton, this.calibrateButton),
      ],
    });
    card.position.set(0.45, 0.05, -1.1);
    card.rotation.y = -0.35;
    card.add(new xb.PlaceInFront());
    this.add(card);

    // Pins, ink and balls live in world space, independent of any capture.
    this.pins = new Pins();
    this.add(this.pins);
    this.ink = new Ink({width: xb.getUrlParamFloat('inkWidth', 0.01)});
    this.add(this.ink);
    this.ballShooter = new BallShooter({
      numBalls: 100,
      radius: xb.getUrlParamFloat('ballRadius', 0.05),
      palette,
      liveDuration: xb.getUrlParamInt('ballLifeMs', 6000),
    });
    this.add(this.ballShooter);
    this.addLights();

    this.onCameraState = (event) => this.updateCameraState(event.state);
    this.deviceCamera?.addEventListener('statechange', this.onCameraState);

    this.refreshButtons();
    void this.boot();
    // Opened with ?tap=balls: no Tap-button press will load physics.
    if (this.tapMode === 'balls') void this.loadPhysics();
  }

  update() {
    this.cameraModel.record();
    this.calibration.update();
    const now = performance.now();
    const deltaSeconds = (now - (this.lastUpdateTime ?? now)) / 1000;
    this.lastUpdateTime = now;
    for (const controller of this.ink.active.keys()) {
      this.ink.addHit(controller, this.surfaceHit(controller), now / 1000);
    }
    if (this.physics) {
      for (const [controller, lastSpawn] of this.shooting) {
        if (now - lastSpawn >= 1000 / BALLS_PER_SECOND) {
          this.throwBall(controller, now);
          this.shooting.set(controller, now);
        }
      }
      this.physics.step(deltaSeconds);
      this.ballShooter.physicsStep(now);
    }
  }

  /** Lights for the balls (the photo mesh and the UI are unlit). */
  addLights() {
    this.add(new THREE.HemisphereLight(0xbbbbbb, 0x888888, 3));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(0.5, 4, 0.5);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    Object.assign(light.shadow.camera, {
      left: -4,
      right: 4,
      top: 4,
      bottom: -4,
      near: 0.1,
      far: 10,
    });
    this.add(light);
  }

  /**
   * A select that starts in open space (no UI or other target under the
   * ray) pins a note on the photo mesh, starts a stroke, or starts throwing
   * balls.
   */
  onSelectStart(event) {
    const controller = event.source?.controller;
    if (event.target || !controller || !this.mesh) return;
    if (this.tapMode === 'pins') {
      this.placePin(controller);
    } else if (this.tapMode === 'draw') {
      this.ink.begin(controller);
      this.ink.addHit(
        controller,
        this.surfaceHit(controller),
        performance.now() / 1000
      );
      this.refreshButtons();
    } else if (this.physics) {
      this.shooting.set(controller, -Infinity);
    }
  }

  onSelectEnd(event) {
    const controller = event.source?.controller;
    this.shooting.delete(controller);
    this.ink.end(controller);
  }

  /** The controller's pointing ray in world space. */
  controllerRay(controller, ray = new THREE.Ray()) {
    controller.updateMatrixWorld();
    ray.origin.setFromMatrixPosition(controller.matrixWorld);
    ray.direction.set(0, 0, -1).transformDirection(controller.matrixWorld);
    return ray;
  }

  /**
   * Where the controller's ray meets the photo mesh: `{point, normal}` with
   * the normal facing the user, or null.
   */
  surfaceHit(controller) {
    if (!this.mesh) return null;
    const raycaster = new THREE.Raycaster();
    this.controllerRay(controller, raycaster.ray);
    this.mesh.updateWorldMatrix(true, false);
    const hit = raycastMesh(this.mesh, raycaster)[0];
    return hit ? pinPlacement(hit, raycaster.ray) : null;
  }

  placePin(controller) {
    const hit = this.surfaceHit(controller);
    if (!hit) return;
    this.pins.addPin(hit.point, hit.normal);
    this.refreshButtons();
  }

  throwBall(controller, now) {
    const ray = this.controllerRay(controller);
    const position = ray.at(0.08, new THREE.Vector3());
    const velocity = ray.direction.clone().multiplyScalar(BALL_SPEED);
    this.ballShooter.spawnBallAt(position, velocity, now);
  }

  async cycleTapMode() {
    this.tapMode =
      TAP_MODES[(TAP_MODES.indexOf(this.tapMode) + 1) % TAP_MODES.length];
    this.shooting.clear();
    for (const controller of [...this.ink.active.keys()]) {
      this.ink.end(controller);
    }
    this.refreshButtons();
    if (this.tapMode === 'balls') await this.loadPhysics();
    if (this.shadowCatcher) {
      this.shadowCatcher.visible = this.tapMode === 'balls';
    }
  }

  /** {@link ensurePhysics}, reporting a failure on the panel. */
  async loadPhysics() {
    try {
      await this.ensurePhysics();
    } catch (error) {
      console.error(error);
      this.status(`Physics failed to load: ${describeError(error)}`);
    }
  }

  /**
   * Loads Rapier and builds the world around the current mesh, once (a
   * failed load is retried on the next call).
   */
  async ensurePhysics() {
    this.physicsLoading ??= (async () => {
      const {default: RAPIER} = await import('@dimforge/rapier3d-simd-compat');
      const physics = await PhotoPhysics.create(RAPIER);
      if (this.disposed) {
        physics.dispose();
        return;
      }
      this.physics = physics;
      this.ballShooter.setupPhysics({RAPIER, world: physics.world});
      physics.setSurface(this.mesh?.geometry ?? null, this.mesh?.matrix);
      physics.setFloor(this.floorPlane ? this.photoFloorY : null);
      xb.core.renderer.shadowMap.enabled = true;
    })();
    const loading = this.physicsLoading;
    try {
      await loading;
    } catch (error) {
      if (this.physicsLoading === loading) this.physicsLoading = null;
      throw error;
    }
  }

  /**
   * Toggles the ball floor: a plane at the photo's floor height that catches
   * balls falling through the holes a single photo leaves behind objects.
   */
  toggleFloorPlane() {
    this.floorPlane = !this.floorPlane;
    this.physics?.setFloor(this.floorPlane ? this.photoFloorY : null);
    this.refreshButtons();
    if (this.floorPlane && this.result && this.photoFloorY == null) {
      this.status(
        `${this.resultStatus()}\nFloor plane: no floor in the photo ` +
          `(needs a surface ${MIN_FLOOR_DROP} m below the camera).`
      );
    }
  }

  /** Removes the pins and the drawings. */
  clearMarks() {
    this.pins.clear();
    this.ink.clear();
    this.refreshButtons();
  }

  status(text) {
    if (this.disposed) return;
    this.statusText.text = text;
  }

  /** Aborts an async step that finished after {@link dispose}. */
  throwIfDisposed() {
    if (this.disposed) throw new Error('PhotoDepth was disposed');
  }

  updateCameraState(state) {
    if (this.busy || !this.ready || this.result) return;
    const label = CAMERA_STATE_LABELS[state];
    if (label) this.status(label);
    else if (state === 'streaming') this.status(this.idleStatus());
  }

  idleStatus() {
    return `${this.readyLabel}\n${this.cameraModel.describe()}`;
  }

  refreshButtons() {
    const hasResult = !!this.result;
    const idle = !this.busy;
    this.captureButton.disabled = !idle || this.calibration.isOpen;
    this.clearButton.disabled = !hasResult || !idle;
    this.cloudButton.disabled = !hasResult;
    this.cloudButton.label = this.cloudVisible ? 'Hide cloud' : 'Show cloud';
    this.meshButton.disabled = !hasResult;
    this.tapButton.label = `Tap: ${this.tapMode}`;
    this.floorPlaneButton.label = `Floor plane: ${this.floorPlane ? 'on' : 'off'}`;
    this.clearMarksButton.disabled =
      this.pins.count === 0 && this.ink.count === 0;
    this.meshButton.label = `Mesh: ${this.meshMode}`;
    this.fitButton.disabled = !idle || !this.comparison;
    this.floorButton.disabled = !idle || !hasResult;
    this.resetScaleButton.disabled = !idle || this.userScale === 1;
    for (const nudge of this.nudgeButtons) nudge.disabled = !idle || !hasResult;
    this.cameraButton.label = this.cameraModel.correction
      ? 'Camera: ArUco'
      : 'Camera: SDK';
    this.calibrateButton.label = this.calibration.isOpen
      ? 'Close calibration'
      : 'Calibrate';
  }

  async boot() {
    this.ready = false;
    this.refreshButtons();
    this.captureButton.disabled = true;
    try {
      this.bootStage = 'runtime';
      this.status('Loading LiteRT runtime...');
      const requested = this.params.get('backend'); // ?backend=wasm|webgpu
      this.runtime = await loadLiteRtRuntime();
      this.throwIfDisposed();
      const accelerator =
        requested === 'wasm' || requested === 'webgpu'
          ? requested
          : this.runtime.accelerator;
      try {
        await this.compileAndWarm(accelerator);
      } catch (error) {
        // WebGPU exists on paper in more browsers than it works in.
        if (accelerator !== 'webgpu') throw error;
        this.status(
          `WebGPU failed (${describeError(error)}) - retrying on wasm...`
        );
        await this.compileAndWarm('wasm');
      }
      this.ready = true;
      this.refreshButtons();
      this.status(this.idleStatus());

      const testUrl = this.params.get('img');
      if (testUrl) {
        this.bootStage = 'test image';
        const response = await fetch(testUrl);
        if (!response.ok) {
          throw new Error(`${testUrl} -> HTTP ${response.status}`);
        }
        const bitmap = await createImageBitmap(await response.blob());
        this.throwIfDisposed();
        // No device camera took this photo: MoGe estimates the focal length
        // and the result is placed in front of the current camera pose.
        await this.runOnImage(bitmap, {
          camera: this.cameraModel.cameraAt(null),
          sensed: null,
          knownIntrinsics: false,
        });
      }
    } catch (error) {
      if (this.disposed) return;
      this.status(
        `Failed to start (${this.bootStage}): ${describeError(error)}\n` +
          'Press Capture to retry.'
      );
      this.captureButton.disabled = false;
    }
  }

  /**
   * Downloads, compiles and warms up the model. The first run after compile
   * carries shader/kernel warm-up and must never land on a user photo.
   */
  async compileAndWarm(accelerator) {
    this.bootStage = `download ${accelerator}`;
    const sizeMb = MOGE_MODEL_SIZES_MB[accelerator];
    const bytes = await fetchCachedModel(MOGE_MODEL_URLS[accelerator], {
      cacheName: CACHE_NAME,
      onProgress: (received, total) => {
        if (total && received >= total) {
          this.status('Model ready - compiling...');
        } else {
          const mb = (received / 1048576).toFixed(0);
          this.status(`Downloading MoGe-2 (one-time)... ${mb} / ${sizeMb} MB`);
        }
      },
    });
    this.throwIfDisposed();

    this.bootStage = `compile ${accelerator}`;
    this.status(
      `Compiling for ${accelerator === 'webgpu' ? 'WebGPU' : 'wasm'}...`
    );
    const handle = await compileModel(bytes, {
      accelerator,
      // A wasm fallback must use the fp32 model; handled by the caller.
      fallbackToWasm: false,
    });
    if (this.disposed) {
      handle.model.delete();
      this.throwIfDisposed();
    }
    this.releaseModel();
    this.model = handle.model;
    this.accelerator = handle.accelerator;

    this.bootStage = `warm-up ${accelerator}`;
    this.status('Warming up (one throwaway run)...');
    const gray = new Float32Array(3 * MOGE_SIZE * MOGE_SIZE).fill(0.5);
    const start = performance.now();
    await inferMoge(this.model, gray, runModel);
    this.throwIfDisposed();
    const warmSeconds = (performance.now() - start) / 1000;
    const threads = this.runtime.threads ? 'wasm' : 'wasm 1-thread';
    this.readyLabel =
      `Ready | MoGe-2 ${accelerator === 'webgpu' ? 'fp16 webgpu' : `fp32 ${threads}`}` +
      ` | warm-up ${warmSeconds.toFixed(1)} s`;
  }

  async capture() {
    if (this.busy) return;
    if (!this.ready) {
      void this.boot();
      return;
    }
    const deviceCamera = this.deviceCamera;
    if (!deviceCamera) {
      this.status('Device camera is not enabled.');
      return;
    }
    this.busy = true;
    this.refreshButtons();
    // The marker tracker grabs frames too; keep it off this one.
    this.calibration.setPaused(true);
    try {
      // The hidden video element is throttled inside an immersive session;
      // wait for a fresh frame so the snapshot is not stale, and pair it with
      // the head pose at the frame's capture time.
      const frame = await deviceCamera.waitForFreshFrame?.();
      const captureTime =
        frame?.captureTime ?? frame?.receiveTime ?? frame?.presentationTime;
      const camera = this.cameraModel.cameraAt(captureTime ?? null);
      // The sensed depth of (about) the same moment, for the comparison.
      const sensed = freezeSensedDepth(xb.core.depth);
      const imageData = await deviceCamera.captureSnapshot({
        outputFormat: 'imageData',
      });
      if (this.disposed) return;
      if (!imageData) {
        this.status(
          deviceCamera.isUsingXRCameraAccess
            ? 'No camera frame arrived - is the XR session running?'
            : `Camera not ready (${CAMERA_STATE_LABELS[deviceCamera.state] ?? deviceCamera.state}).`
        );
        return;
      }
      if (!camera) {
        this.status('No camera pose yet - try again in a moment.');
        return;
      }
      await this.runOnImage(await createImageBitmap(imageData), {
        camera,
        sensed,
        knownIntrinsics: true,
      });
    } catch (error) {
      this.status(`Capture failed: ${describeError(error)}`);
    } finally {
      this.busy = false;
      this.calibration.setPaused(false);
      this.refreshButtons();
    }
  }

  /**
   * Runs MoGe on `source` and aligns the result with `camera`.
   * @param camera - From {@link CameraModel.cameraAt}.
   * @param sensed - From {@link freezeSensedDepth}, or null.
   * @param knownIntrinsics - Whether `camera` took the photo (so its focal
   *   length applies); otherwise MoGe's own focal estimate is used.
   */
  async runOnImage(source, {camera, sensed, knownIntrinsics}) {
    if (!this.model || this.disposed) {
      source.close?.();
      return;
    }
    const wasBusy = this.busy;
    this.busy = true;
    this.refreshButtons();
    this.status('Running MoGe-2...');
    try {
      const width = source.width;
      const height = source.height;
      const {nchw, rgba, valid, letterbox} = preprocess(
        source,
        width,
        height,
        this.getCropContext()
      );
      const {points, normals, mask, scale, elapsed} = await inferMoge(
        this.model,
        nchw,
        runModel
      );
      this.throwIfDisposed();

      const sample = samplePointMap(points, mask, valid);
      // MoGe's own focal estimate: the fallback without a known camera, and
      // a diagnostic against the device camera model otherwise.
      const own = solveFocalShift(sample, {
        cx: letterbox.offX + letterbox.drawW / 2,
        cy: letterbox.offY + letterbox.drawH / 2,
      });
      const mogeFov = horizontalFov(own.focal / letterbox.scaleX, width);

      const fovParam = parseFloat(this.params.get('fov') ?? '');
      let photoK = null;
      let intrinsicsSource = 'MoGe estimate';
      if (Number.isFinite(fovParam)) {
        photoK = intrinsicsFromFov(fovParam, width, height);
        intrinsicsSource = `?fov=${fovParam}`;
      } else if (
        knownIntrinsics &&
        camera &&
        this.params.get('fov') !== 'auto'
      ) {
        photoK = intrinsicsFromProjection(camera.clipFromView, width, height);
        intrinsicsSource = 'camera model';
      }
      // Rays come from the real camera so every depth pixel lands on the
      // surface it was photographed on. The depth values come from MoGe's
      // self-consistent focal+shift solution by default: forcing the camera
      // focal into the shift solve (MoGe's known-FOV path, ?shift=camera)
      // degenerates when MoGe disagrees with the camera's field of view
      // (simulator: 69 vs 90 deg gave a pinned shift and 8.8% shape error
      // after a scale fit, against 3.5% this way; equal when they agree).
      let K;
      let shift = own.shift;
      let rmsPx = own.rmsPx;
      let shiftSource = 'MoGe';
      if (photoK) {
        K = intrinsicsToLetterbox(photoK, letterbox);
        if (this.params.get('shift') === 'camera') {
          ({shift, rmsPx} = solveShift(sample, K));
          shiftSource = 'camera';
        }
      } else {
        K = {
          fx: own.focal,
          fy: own.focal,
          cx: letterbox.offX + letterbox.drawW / 2,
          cy: letterbox.offY + letterbox.drawH / 2,
        };
      }

      if (!camera) throw new Error('no camera pose to place the photo at');
      this.result = {
        points,
        normals,
        mask,
        valid,
        rgba,
        K,
        shift,
        shiftSource,
        scale,
        rmsPx,
        elapsed,
        intrinsicsSource,
        knownIntrinsics,
        photoFov: horizontalFov(K.fx / letterbox.scaleX, width),
        mogeFov,
        photoSize: `${width}x${height}`,
        worldFromView: camera.worldFromView,
        poseMatchMs: camera.poseMatchMs,
        cameraLabel: this.cameraModel.describe(),
        sensed,
      };
      this.userScale = 1;
      this.scaleNote = '';
      this.rebuild();
      // Turbo is normalized to the depth range, so scaling never changes it.
      this.setThumbnails(
        photoTexture(rgba, letterbox, MOGE_SIZE),
        depthTexture(this.depthMap, letterbox)
      );

      const auto = this.params.get('autoScale');
      if (auto === 'sensed' && this.comparison) this.fitToSensed();
      else if (auto === 'floor') this.snapFloor();
    } catch (error) {
      this.status(`Failed: ${describeError(error)}`);
    } finally {
      if (typeof source.close === 'function') source.close();
      this.busy = wasBusy;
      this.refreshButtons();
    }
  }

  /** Rebuilds depth map, cloud and comparison from {@link result}. */
  rebuild() {
    const r = this.result;
    if (!r) return;
    this.depthMap = buildDepthMap(r, r.K, r.shift, r.scale * this.userScale);
    const cloud = depthMapToCloud(this.depthMap, r.rgba, {
      stride: Math.max(1, xb.getUrlParamInt('stride', 1)),
    });
    // World-anchored: the cloud sits exactly where the camera saw it.
    cloud.matrixAutoUpdate = false;
    cloud.matrix.copy(r.worldFromView);
    cloud.visible = this.cloudVisible;
    this.setCloud(cloud);
    // The mesh comes from the (scaled) MoGe depth map only; sensed depth is
    // for scoring, never for shaping the surface.
    const mesh = createDepthMesh(
      buildDepthMesh(this.depthMap, {
        stride: Math.max(1, xb.getUrlParamInt('meshStride', 4)),
        maxRelJump: xb.getUrlParamFloat('maxRelJump', 0.1),
        rgba: r.rgba,
      })
    );
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(r.worldFromView);
    applyMeshMode(mesh, this.meshMode);
    this.setMesh(mesh);
    const floor = photoFloorHeight(this.depthMap, r.normals, r.worldFromView);
    const cameraY = r.worldFromView.elements[13];
    this.photoFloorY =
      floor && cameraY - floor.y >= MIN_FLOOR_DROP ? floor.y : null;
    this.physics?.setFloor(this.floorPlane ? this.photoFloorY : null);
    this.comparison = compareDepth(this.depthMap, r.worldFromView, r.sensed);
    this.status(this.resultStatus());
    this.refreshButtons();
  }

  resultStatus() {
    const r = this.result;
    const range = depthRange(this.depthMap);
    const pose =
      r.poseMatchMs == null ? '' : ` | pose ${r.poseMatchMs.toFixed(0)} ms`;
    const lines = [
      `Aligned | ${r.elapsed.toFixed(0)} ms | ${(this.cloud.userData.count / 1000).toFixed(0)}k pts` +
        ` | ${(this.mesh.geometry.userData.triangles / 1000).toFixed(1)}k tris` +
        ` | depth ${range.near.toFixed(2)}-${range.far.toFixed(2)} m`,
      r.cameraLabel + pose,
      `hFOV: rays ${r.photoFov.toFixed(0)} deg (${r.intrinsicsSource}) | MoGe ${r.mogeFov.toFixed(0)} deg` +
        ` | shift ${r.shift.toFixed(3)} (${r.shiftSource}) | reproj ${r.rmsPx.toFixed(1)} px`,
      `metric scale ${r.scale.toFixed(3)} x user ${this.userScale.toFixed(3)}${this.scaleNote}` +
        ` | photo floor ${this.photoFloorY == null ? 'none' : `y ${this.photoFloorY.toFixed(2)} m`}`,
    ];
    const c = this.comparison;
    if (c) {
      lines.push(
        `vs sensed: ${percent(c.medianAbsRel)} median, ${percent(c.p90AbsRel)} p90,` +
          ` ${(c.medianAbsMeters * 100).toFixed(1)} cm median (n ${c.n})`,
        `fit x${c.scaleFit.toFixed(3)} would leave ${percent(c.fitMedianAbsRel)} median`
      );
    } else if (r.sensed) {
      lines.push('vs sensed: no overlap with the sensed depth frame');
    } else if (!r.knownIntrinsics) {
      lines.push('vs sensed: n/a (test image)');
    } else {
      lines.push(
        xb.core.depth?.enabled
          ? 'vs sensed: no sensed depth frame yet'
          : 'vs sensed: off (?sensedDepth=0)'
      );
    }
    lines.push(`photo ${r.photoSize} | ${this.readyLabel}`);
    return lines.join('\n');
  }

  setUserScale(scale, note) {
    if (!this.result) return;
    this.userScale = scale;
    this.scaleNote = note;
    this.rebuild();
  }

  /** Multiplies the depth scale by `factor` (the manual adjustment). */
  nudgeScale(factor) {
    if (!this.result) return;
    const note = this.scaleNote.includes('manual')
      ? this.scaleNote
      : this.scaleNote
        ? `${this.scaleNote.slice(0, -1)} + manual)`
        : ' (manual)';
    this.setUserScale(this.userScale * factor, note);
  }

  fitToSensed() {
    if (!this.comparison) return;
    this.setUserScale(
      this.userScale * this.comparison.scaleFit,
      ' (fit to sensed)'
    );
  }

  snapFloor() {
    if (!this.result || !this.depthMap) return;
    const floor = floorScale(
      this.depthMap,
      this.result.normals,
      this.result.worldFromView,
      {floorY: xb.getUrlParamFloat('floorY', 0)}
    );
    if (!floor) {
      this.status(
        `${this.resultStatus()}\nSnap floor: no floor found in the photo.`
      );
      return;
    }
    this.setUserScale(this.userScale * floor.k, ' (floor snap)');
  }

  toggleCamera() {
    this.cameraModel.toggleCalibration();
    this.refreshButtons();
    const note = this.cameraModel.correction
      ? ''
      : this.cameraModel.lastCorrection ||
          this.cameraModel.deviceCamera?.simulatorCamera
        ? ''
        : '\nNo ArUco calibration stored - press Calibrate.';
    this.status(
      `${this.cameraModel.describe()}${note}\nApplies to the next capture.`
    );
  }

  toggleCalibration() {
    if (this.calibration.isOpen) {
      this.calibration.close();
    } else {
      this.calibration.open(this);
    }
    this.refreshButtons();
  }

  toggleCloud() {
    this.cloudVisible = !this.cloudVisible;
    if (this.cloud) this.cloud.visible = this.cloudVisible;
    this.refreshButtons();
  }

  cycleMeshMode() {
    this.meshMode =
      MESH_MODES[(MESH_MODES.indexOf(this.meshMode) + 1) % MESH_MODES.length];
    if (this.mesh) applyMeshMode(this.mesh, this.meshMode);
    this.refreshButtons();
  }

  getCropContext() {
    if (!this.cropContext) {
      const canvas = document.createElement('canvas');
      canvas.width = MOGE_SIZE;
      canvas.height = MOGE_SIZE;
      this.cropContext = canvas.getContext('2d', {willReadFrequently: true});
    }
    return this.cropContext;
  }

  setCloud(cloud) {
    if (this.cloud) {
      this.cloud.removeFromParent();
      disposeObject(this.cloud);
    }
    this.cloud = cloud;
    if (cloud) this.add(cloud);
  }

  /**
   * Swaps the photo mesh, with its shadow catcher and, once physics is
   * loaded, its collider: the photo surface is the only thing balls hit.
   */
  setMesh(mesh) {
    if (this.mesh) {
      this.mesh.removeFromParent();
      disposeObject(this.mesh);
      this.shadowCatcher.removeFromParent();
      this.shadowCatcher.material.dispose();
      this.shadowCatcher = null;
    }
    this.mesh = mesh;
    if (mesh) {
      this.add(mesh);
      const catcher = new THREE.Mesh(
        mesh.geometry,
        new THREE.ShadowMaterial({
          opacity: 0.35,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        })
      );
      catcher.matrixAutoUpdate = false;
      catcher.matrix.copy(mesh.matrix);
      catcher.receiveShadow = true;
      catcher.raycast = () => {};
      catcher.visible = this.tapMode === 'balls';
      this.add(catcher);
      this.shadowCatcher = catcher;
    }
    this.physics?.setSurface(mesh?.geometry ?? null, mesh?.matrix);
  }

  /** Shows new thumbnails (null = blank) and frees the previous ones. */
  setThumbnails(photo, depth) {
    this.photoImage.src = photo ?? blankTexture();
    this.depthImage.src = depth ?? blankTexture();
    this.photoTexture?.dispose();
    this.depthTexture?.dispose();
    this.photoTexture = photo;
    this.depthTexture = depth;
  }

  clear() {
    this.setCloud(null);
    this.setMesh(null);
    this.setThumbnails(null, null);
    this.photoFloorY = null;
    this.physics?.setFloor(null);
    this.result = null;
    this.depthMap = null;
    this.comparison = null;
    this.userScale = 1;
    this.refreshButtons();
    if (this.ready && !this.busy) this.status(this.idleStatus());
  }

  releaseModel() {
    try {
      this.model?.delete();
    } catch {
      // Already deleted.
    }
    this.model = null;
  }

  dispose() {
    this.disposed = true;
    this.deviceCamera?.removeEventListener('statechange', this.onCameraState);
    this.calibration?.close();
    this.setCloud(null);
    this.setMesh(null);
    this.photoTexture?.dispose();
    this.depthTexture?.dispose();
    BLANK?.dispose();
    BLANK = null;
    this.shooting.clear();
    this.ballShooter.dispose();
    this.pins.dispose();
    this.ink.dispose();
    this.physics?.dispose();
    this.physics = null;
    this.releaseModel();
    super.dispose();
  }
}
