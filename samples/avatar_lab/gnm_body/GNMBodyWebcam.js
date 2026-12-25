/**
 * GNMBodyWebcam.js: lets a webcam drive the body, like a mirror. One tracker
 * reads the face, another one the joints and hands. Pictures stay on the device.
 */

import * as THREE from 'three';

import {closeCamera, FaceTracker, openCamera} from '../gnm/FaceTracking.js';
import {WorkerClient} from '../gnm/WorkerClient.js';
import {FACE_LANDMARKS, GNMBodyFace} from './GNMBodyFace.js';
import {BONES, GNMBodyPerson, PersonPicture} from './GNMBodyPerson.js';

/** After this long without the person, the body goes back to its own motion. */
const LOST_MS = 400;
/** After this long, the next person may be someone else. */
const FORGET_MS = 4000;
/** The status names arms and legs until they are gone for this long. */
const NAMED_MS = 1500;

/**
 * Faces are only found close to the camera. The head of someone who stands
 * further away is cut out and enlarged, once the cut-out is this small.
 */
const HEAD_METERS = 0.42;
const HEAD_PIXELS = 384;
const HEAD_LIMIT = 0.7;

const PREVIEW_WIDTH = 480;
const PREVIEW_HEIGHT = 360;

export class GNMBodyWebcam {
  /**
   * @param model - The body that will move.
   * @param onChange - Called with this object whenever `isOn`, `status` or
   *     `preview` changes.
   */
  constructor(model, onChange) {
    this._onChange = onChange;
    this.isOn = false;
    /** One line for the user about what is happening. */
    this.status = '';
    /** Texture of the mirrored camera picture with the tracked points. */
    this.preview = null;
    /** The latest reading of `GNMBodyFace`, or null while there is none. */
    this.face = null;
    /** The latest reading of `GNMBodyPerson`, or null while there is none. */
    this.person = null;

    this._faceReader = new GNMBodyFace(model);
    this._personReader = new GNMBodyPerson();
    this._faceFeed = new Feed(
      () => FaceTracker.create(),
      (tracker) => this._lookForFace(tracker)
    );
    this._personFeed = new Feed(
      () => {
        const url = new URL('./GNMBodyPersonWorker.js', import.meta.url);
        return WorkerClient.load(url);
      },
      (tracker) => this._lookForPerson(tracker)
    );
    this._picture = document.createElement('canvas');
    this._head = document.createElement('canvas');
    this._head.width = this._head.height = HEAD_PIXELS;
    this._video = null;
    this._run = 0;
    this._forget();
  }

  /** Asks for the camera and loads the trackers when they are first needed. */
  async start() {
    if (this.isOn) return;
    // Answers that arrive after a stop belong to an older run.
    const run = ++this._run;
    this._set(true, 'Waiting for the camera...');
    try {
      if (!navigator.mediaDevices) throw new Error('No camera access.');
      const video = await openCamera();
      if (run !== this._run) return closeCamera(video);
      this._video = video;
      this._faceSeenAt = this._personSeenAt = performance.now();
      video.srcObject.getVideoTracks()[0].onended = () => {
        if (run === this._run) this.stop('The camera was disconnected.');
      };
      this._set(true, 'Loading the face tracker...');
      await this._faceFeed.load();
    } catch (error) {
      if (run !== this._run) return;
      console.error('The webcam could not be used.', error);
      this.stop(explain(error, this._video));
      return;
    }
    // The face already works while the larger models are on their way.
    this._personFeed.load().catch((error) => {
      console.warn('Only the face is tracked, not the body.', error);
    });
  }

  /** Turns the camera off. `status` can say why. */
  stop(status = '') {
    this._run++;
    closeCamera(this._video);
    this._video = null;
    this._forget();
    const {preview} = this;
    this.preview = null;
    this._set(false, status);
    preview?.dispose();
  }

  /** Call this once per frame; it keeps `face` and `person` up to date. */
  update() {
    const video = this._video;
    if (!(video?.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)) return;
    if (!this._faceFeed.tracker && this._isNew(video)) {
      this._takePicture();
      this._drawPreview();
    }
    this._faceFeed.update(video);
    this._personFeed.update(video);
  }

  dispose() {
    this._onChange = null;
    this.stop();
    this._faceFeed.close();
    this._personFeed.close();
  }

  _forget() {
    this.face = null;
    this.person = null;
    this._faceReader.reset();
    this._personReader.reset();
    this._faceFrame = null;
    this._personFrame = null;
    this._personTime = null;
    this._armsSeenAt = this._legsSeenAt = -Infinity;
    this._headArea = null;
    this._pictureTime = -1;
  }

  _isNew(video) {
    return video.currentTime !== this._pictureTime;
  }

  /**
   * Copies the video like a mirror, because the body is a reflection. That
   * swaps left and right in everything the trackers report.
   */
  _takePicture() {
    const video = this._video;
    if (!this._isNew(video)) return;
    this._pictureTime = video.currentTime;
    const {videoWidth: width, videoHeight: height} = video;
    const picture = this._picture;
    // Turning a phone changes the shape of the picture and the camera angle.
    const isNewSize = picture.width !== width || picture.height !== height;
    if (isNewSize || !this.preview) {
      picture.width = width;
      picture.height = height;
      this._faceReader.reset();
      this._createPreview(width, height);
    }
    const context = picture.getContext('2d');
    context.setTransform(-1, 0, 0, 1, width, 0);
    context.drawImage(video, 0, 0, width, height);
  }

  // ----------------------------------------------------------------- trackers

  async _lookForFace(tracker) {
    const run = this._run;
    this._takePicture();
    const area = this._findHead();
    if (area) this._cutOutHead(area);
    let frame;
    try {
      frame = await tracker.detectVideo(
        area ? this._head : this._picture,
        performance.now()
      );
    } catch (error) {
      if (run !== this._run) return;
      console.error('The face tracker failed.', error);
      this._faceFeed.close();
      this.stop('The face tracker stopped. Try again.');
      return;
    }
    if (run !== this._run) return;
    this._faceFrame = frame && {...frame, area};
    this._drawPreview();
    const now = performance.now();
    if (frame) {
      this._faceSeenAt = now;
      this.face = this._faceReader.read(frame);
    } else if (now - this._faceSeenAt > LOST_MS) {
      this.face = null;
    }
    this._tell(now);
  }

  async _lookForPerson(tracker) {
    const run = this._run;
    this._takePicture();
    const timestamp = performance.now();
    let frame;
    try {
      const bitmap = await createImageBitmap(this._picture);
      frame = await tracker.request({type: 'detect', bitmap, timestamp}, [
        bitmap,
      ]);
    } catch (error) {
      if (run !== this._run) return;
      console.warn('The body tracker failed; only the face is left.', error);
      this._personFeed.close();
      this._personFrame = this.person = null;
      return;
    }
    if (run !== this._run) return;
    this._personFrame = frame;
    const now = performance.now();
    if (frame) {
      const seconds = (timestamp - (this._personTime ?? timestamp)) / 1000;
      this._personTime = timestamp;
      this._personSeenAt = now;
      this.person = this._personReader.read(frame, Math.min(seconds, 1));
      const {arms, legs} = this.person;
      if (arms.left || arms.right) this._armsSeenAt = now;
      if (legs) this._legsSeenAt = now;
    } else if (now - this._personSeenAt > LOST_MS) {
      this.person = null;
    }
    this._tell(now);
  }

  /**
   * The part of the picture to look for a face in, or null for all of it. It
   * only moves along once the head comes near its edge, because the tracker
   * expects a face where it was in the picture before.
   */
  _findHead() {
    if (!this._personFrame) return null;
    const area = new PersonPicture(this._personFrame).headArea(HEAD_METERS);
    if (area.height > HEAD_LIMIT) return null;
    const last = this._headArea;
    const isInside =
      last &&
      Math.abs(area.x + area.width / 2 - last.x - last.width / 2) <
        last.width * 0.15 &&
      Math.abs(area.y + area.height / 2 - last.y - last.height / 2) <
        last.height * 0.15 &&
      Math.abs(Math.log(area.height / last.height)) < 0.3;
    if (!isInside) this._headArea = area;
    return this._headArea;
  }

  _cutOutHead({x, y, width, height}) {
    const {width: fullWidth, height: fullHeight} = this._picture;
    const context = this._head.getContext('2d');
    context.clearRect(0, 0, HEAD_PIXELS, HEAD_PIXELS);
    context.drawImage(
      this._picture,
      x * fullWidth,
      y * fullHeight,
      width * fullWidth,
      height * fullHeight,
      0,
      0,
      HEAD_PIXELS,
      HEAD_PIXELS
    );
  }

  // ------------------------------------------------------- picture and status

  /** Says what is going on, and what to do next. */
  _tell(now) {
    const unseen = now - Math.max(this._faceSeenAt, this._personSeenAt);
    if (unseen > FORGET_MS) this._forget();
    if (unseen > LOST_MS) {
      this._set(true, 'Nobody in view.');
    } else if (!this._faceReader.isReady) {
      this._set(true, 'Look at the body and relax your face...');
    } else if (this._personFeed.isLoading) {
      this._set(true, 'Loading the body tracker...');
    } else if (now - this._legsSeenAt < NAMED_MS) {
      this._set(true, 'Following your whole body.');
    } else if (now - this._armsSeenAt < NAMED_MS) {
      this._set(true, 'Following your face and arms.');
    } else if (this._personFeed.tracker) {
      this._set(true, 'Raise your hands or step back.');
    } else {
      this._set(true, 'Following your face.');
    }
  }

  _createPreview(width, height) {
    const scale = Math.min(PREVIEW_WIDTH / width, PREVIEW_HEIGHT / height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const previous = this.preview;
    this.preview = new THREE.CanvasTexture(canvas);
    this.preview.colorSpace = THREE.SRGBColorSpace;
    this._onChange?.(this);
    previous?.dispose();
  }

  /** Draws the camera picture with everything that was found in it. */
  _drawPreview() {
    const canvas = this.preview.image;
    const {width, height} = canvas;
    const context = canvas.getContext('2d');
    context.drawImage(this._picture, 0, 0, width, height);
    context.fillStyle = '#ffffff';
    const person = this._personFrame && new PersonPicture(this._personFrame);
    const drawDot = ({x, y}, size) =>
      context.fillRect(x * width - size / 2, y * height - size / 2, size, size);
    if (person) {
      context.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      context.lineWidth = 2;
      context.beginPath();
      for (const bone of BONES) {
        if (!bone.every((joint) => person.isVisible(joint))) continue;
        const [from, to] = bone.map((joint) => person.pose[joint]);
        context.moveTo(from.x * width, from.y * height);
        context.lineTo(to.x * width, to.y * height);
      }
      context.stroke();
      // Smaller points for someone further away, or they would hide the hands.
      const size = 3 / Math.max(person.scale, 1);
      for (const hand of this._personFrame.hands) {
        hand?.image.forEach((point) => drawDot(point, size));
      }
    }
    if (this._faceFrame) {
      const {landmarks, area} = this._faceFrame;
      const {x, y, width: w, height: h} = area ?? WHOLE_PICTURE;
      const points = FACE_LANDMARKS.map((index) => ({
        x: x + landmarks[index].x * w,
        y: y + landmarks[index].y * h,
      }));
      const heights = points.map((point) => point.y * height);
      const faceHeight = Math.max(...heights) - Math.min(...heights);
      // On a small face, the points would run together into white patches.
      context.globalAlpha = THREE.MathUtils.smoothstep(faceHeight, 14, 34);
      const size = Math.min(faceHeight / 30, 2);
      points.forEach((point) => drawDot(point, size));
      context.globalAlpha = 1;
    }
    this.preview.needsUpdate = true;
  }

  _set(isOn, status) {
    if (isOn === this.isOn && status === this.status) return;
    this.isOn = isOn;
    this.status = status;
    this._onChange?.(this);
  }
}

const WHOLE_PICTURE = {x: 0, y: 0, width: 1, height: 1};

/** Shows every new camera picture to one tracker, one at a time. */
class Feed {
  /**
   * @param load - Returns a promise of the tracker.
   * @param look - Shows the current picture to the tracker; returns a promise.
   */
  constructor(load, look) {
    this._load = load;
    this._look = look;
    this._loading = null;
    this._videoTime = -1;
    this._isBusy = false;
    this._isDue = false;
    /** The tracker, or null before it is loaded. */
    this.tracker = null;
  }

  get isLoading() {
    return Boolean(this._loading) && !this.tracker;
  }

  /** Loads the tracker once, also when the camera is switched back and forth. */
  async load() {
    const loading = (this._loading ??= this._load());
    try {
      const tracker = await loading;
      // It may have been closed in the meantime.
      if (loading === this._loading) this.tracker = tracker;
    } catch (error) {
      if (loading === this._loading) this._loading = null;
      throw error;
    }
  }

  close() {
    this._loading?.then(
      (tracker) => tracker.close(),
      () => {}
    );
    this._loading = null;
    this.tracker = null;
  }

  /** Call this once per frame. */
  async update(video) {
    // Remembered, so that the next picture follows as soon as the tracker is
    // done and not a rendered frame later.
    this._isDue = this._isBusy;
    if (this._isBusy) return;
    const isNew = video.srcObject && video.currentTime !== this._videoTime;
    if (!this.tracker || !isNew) return;
    this._videoTime = video.currentTime;
    this._isBusy = true;
    try {
      await this._look(this.tracker);
    } finally {
      this._isBusy = false;
    }
    if (this._isDue) this.update(video);
  }
}

/** What went wrong, in one line. `video` is missing if the camera failed. */
function explain(error, video) {
  if (video) return 'The face tracker could not be loaded.';
  switch (error.name) {
    case 'NotAllowedError':
      return 'Camera access was blocked.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found.';
    case 'NotReadableError':
      return 'Another app is using the camera.';
    default:
      return 'The camera is not available here.';
  }
}
