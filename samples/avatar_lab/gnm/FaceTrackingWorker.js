/**
 * FaceTrackingWorker.js — runs MediaPipe FaceLandmarker for FaceTracking.js.
 *
 * One detection blocks its thread for about 30 ms on a desktop PC. On the
 * page's own thread that costs two rendered frames for every camera frame, or
 * more on a headset; here it costs none.
 *
 * This has to stay a classic worker, because MediaPipe loads its WebAssembly
 * with `importScripts`. Workers do not see the page's import map, hence the
 * full URLs.
 *
 * Requests are `{id, type: 'load'}` and `{id, type: 'detect', mode, bitmap,
 * timestamp}`. Each is answered with `{id, result}` or `{id, error}`. Loading
 * also posts `{progress}` with a text to show.
 */

const PACKAGE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/' +
  'face_landmarker/float16/1/face_landmarker.task';

let landmarker = null;
let runningMode = 'IMAGE';

async function load() {
  self.postMessage({progress: 'Loading MediaPipe runtime…'});
  const {FaceLandmarker, FilesetResolver} = await import(
    `${PACKAGE_URL}/vision_bundle.mjs`
  );
  const fileset = await FilesetResolver.forVisionTasks(`${PACKAGE_URL}/wasm`);
  self.postMessage({progress: 'Loading face landmarker (3.7 MB)…'});
  landmarker = await FaceLandmarker.createFromOptions(fileset, {
    // The GPU is no faster here, and in XR it is busy drawing.
    baseOptions: {modelAssetPath: MODEL_URL, delegate: 'CPU'},
    runningMode,
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
}

async function detect({mode, bitmap, timestamp}) {
  try {
    if (mode !== runningMode) {
      await landmarker.setOptions({runningMode: mode});
      runningMode = mode;
    }
    return mode === 'VIDEO'
      ? landmarker.detectForVideo(bitmap, timestamp)
      : landmarker.detect(bitmap);
  } finally {
    bitmap.close();
  }
}

// One request at a time, so that switching modes cannot overlap a detection.
let queue = Promise.resolve();
self.onmessage = ({data}) => {
  queue = queue.then(async () => {
    try {
      const result = data.type === 'load' ? await load() : await detect(data);
      self.postMessage({id: data.id, result});
    } catch (error) {
      self.postMessage({id: data.id, error: error?.message ?? String(error)});
    }
  });
};
