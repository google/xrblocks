/**
 * GNMBodyPersonWorker.js: finds the joints and fingers of a person for
 * GNMBodyWebcam.js, with two MediaPipe models that take turns.
 *
 * `PoseLandmarker` finds 33 joints. `HandLandmarker` then finds 21 points on
 * each hand. The hands of someone who stands further away are too small for it,
 * so they are cut out around the wrists and enlarged.
 *
 * This has to stay a classic worker, because MediaPipe loads its WebAssembly
 * with `importScripts`. Workers do not see the page's import map, hence the
 * full URLs. Requests and answers work like those of FaceTrackingWorker.js in
 * the GNM head demo.
 */

const PACKAGE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.34';
const MODELS_URL = 'https://storage.googleapis.com/mediapipe-models/';
/** The more accurate model is as fast on a GPU, but not on a CPU. */
const POSE_MODELS = {
  GPU: 'pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
  CPU: 'pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};
const HAND_MODEL =
  'hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const WRISTS = [15, 16];
/** A hand this far from both wrists, in picture heights, is someone else's. */
const FOREIGN = 0.4;
/** Hands are cut out once the picture covers this height in metres. */
const FAR = {from: 1.4, until: 1.2};
const CUTOUT_METERS = 0.45;
const CUTOUT_PIXELS = 256;

const cutouts = new OffscreenCanvas(CUTOUT_PIXELS * 2, CUTOUT_PIXELS);
let landmarkers = null;
let PersonPicture = null;
let isFar = false;

async function load() {
  const [tasks, person] = await Promise.all([
    import(`${PACKAGE_URL}/vision_bundle.mjs`),
    import('./GNMBodyPerson.js'),
  ]);
  PersonPicture = person.PersonPicture;
  if (hasGPU()) {
    try {
      landmarkers = await createLandmarkers(tasks, 'GPU');
      return;
    } catch (error) {
      console.warn('Tracking the body on the CPU, not on the GPU.', error);
    }
  }
  landmarkers = await createLandmarkers(tasks, 'CPU');
}

/** WebGL in software would be slower than MediaPipe's own CPU code. */
function hasGPU() {
  const options = {failIfMajorPerformanceCaveat: true};
  return Boolean(new OffscreenCanvas(1, 1).getContext('webgl2', options));
}

async function createLandmarkers(tasks, delegate) {
  const {FilesetResolver, HandLandmarker, PoseLandmarker} = tasks;
  const fileset = await FilesetResolver.forVisionTasks(`${PACKAGE_URL}/wasm`);
  const options = (path) => ({
    baseOptions: {modelAssetPath: MODELS_URL + path, delegate},
    runningMode: 'VIDEO',
  });
  const created = await Promise.all([
    PoseLandmarker.createFromOptions(fileset, options(POSE_MODELS[delegate])),
    HandLandmarker.createFromOptions(fileset, {
      ...options(HAND_MODEL),
      numHands: 2,
    }),
  ]);
  // A GPU may only fail, or compile its shaders, once there is work to do.
  cutouts.getContext('2d').clearRect(0, 0, 1, 1);
  for (const landmarker of created) landmarker.detectForVideo(cutouts, 0);
  return {pose: created[0], hands: created[1]};
}

/** Returns a frame for `GNMBodyPerson.read`, or null if nobody is there. */
function detect({bitmap, timestamp}) {
  try {
    const result = landmarkers.pose.detectForVideo(bitmap, timestamp);
    if (result.landmarks.length === 0) return null;
    const frame = {
      pose: result.landmarks[0],
      world: result.worldLandmarks[0],
      aspect: bitmap.width / bitmap.height,
    };
    const picture = new PersonPicture(frame);
    isFar = picture.scale > (isFar ? FAR.until : FAR.from);
    const find = isFar ? findSmallHands : findHands;
    return {...frame, hands: find(picture, bitmap, timestamp)};
  } finally {
    bitmap.close();
  }
}

/** Finds the left and right hand in the whole picture. */
function findHands(picture, bitmap, timestamp) {
  const result = landmarkers.hands.detectForVideo(bitmap, timestamp);
  const [a, b] = toHands(result, picture);
  const cost = (hand, side) => hand?.distances[side] ?? 0;
  const isSwapped = cost(a, 1) + cost(b, 0) < cost(a, 0) + cost(b, 1);
  return (isSwapped ? [b, a] : [a, b]).map((hand, side) =>
    hand?.distances[side] < FOREIGN ? hand : null
  );
}

/** Finds the left and right hand in two enlarged cut-outs, side by side. */
function findSmallHands(picture, bitmap, timestamp) {
  if (!WRISTS.some((wrist) => picture.isVisible(wrist))) return [null, null];
  const areas = picture.handAreas(CUTOUT_METERS);
  const context = cutouts.getContext('2d');
  context.clearRect(0, 0, cutouts.width, cutouts.height);
  areas.forEach(({x, y, width, height}, side) => {
    context.drawImage(
      bitmap,
      x * bitmap.width,
      y * bitmap.height,
      width * bitmap.width,
      height * bitmap.height,
      side * CUTOUT_PIXELS,
      0,
      CUTOUT_PIXELS,
      CUTOUT_PIXELS
    );
  });
  const result = landmarkers.hands.detectForVideo(cutouts, timestamp);
  const sides = result.landmarks.map(([wrist]) => (wrist.x < 0.5 ? 0 : 1));
  // Back to where the hands are in the whole picture.
  result.landmarks.forEach((points, i) => {
    const {x, y, width, height} = areas[sides[i]];
    for (const point of points) {
      point.x = x + (point.x * 2 - sides[i]) * width;
      point.y = y + point.y * height;
    }
  });
  const hands = toHands(result, picture);
  // Hands that are close together show up in both cut-outs.
  return [0, 1].map(
    (side) =>
      hands.find(
        ({distances}, i) =>
          sides[i] === side && distances[side] <= distances[1 - side]
      ) ?? null
  );
}

/** Adds the distance to both wrists of the body, in picture heights. */
function toHands({landmarks, worldLandmarks}, {pose, aspect}) {
  return landmarks.map((image, i) => ({
    image,
    world: worldLandmarks[i],
    distances: WRISTS.map((wrist) =>
      Math.hypot(
        (image[0].x - pose[wrist].x) * aspect,
        image[0].y - pose[wrist].y
      )
    ),
  }));
}

// One request at a time.
let queue = Promise.resolve();
self.onmessage = ({data}) => {
  queue = queue.then(async () => {
    try {
      const result = data.type === 'load' ? await load() : detect(data);
      self.postMessage({id: data.id, result});
    } catch (error) {
      self.postMessage({id: data.id, error: error?.message ?? String(error)});
    }
  });
};
