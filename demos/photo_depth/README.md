# Photo Depth

Most smart glasses have an RGB camera but no depth sensor. This demo turns one
photo from the device camera into **metric depth, aligned with the room**, fully
on-device:
[Depth Anything V2 Metric (Hypersim Small)](https://huggingface.co/litert-community/Depth-Anything-V2-Metric-Hypersim-Small)
(monocular metric depth, ViT-S, Apache-2.0) runs through
[LiteRT.js](https://www.npmjs.com/package/@litertjs/core) on WebGPU (or wasm),
and the result is placed back exactly where the camera saw it, as a colored
point cloud overlaying the real scene. On a headset that also senses depth, the
photo depth is scored against the sensor so its precision can be judged by eye
and in numbers.

The depth map is also turned into a triangle mesh, and that photo surface is
what the apps use instead of sensed depth: numbered annotation pins placed on
the desk or wall, drawing on surfaces, and a ball pit whose balls bounce off
the photographed room.

## Run

Serve the repository (`npm run dev` from the repo root) and open
`http://localhost:8080/demos/photo_depth/`. Allow camera access.

- **Capture** photographs the scene and places its depth in the room. Walk
  around: where the colored points drift off the real surfaces is where the
  depth is wrong.
- **Hide/Show cloud** toggles the overlay.
- **Mesh: off / depth / photo / wire** cycles the triangle mesh of the depth
  map: colored by depth (Turbo, near = blue, far = red), textured with the
  photo, or as a depth-colored wireframe. The panel also shows the photo the
  model saw next to its depth map (black = no depth).
- **Nearer 5% / 1%, 1% / Farther 5%** adjust the depth by hand until the
  points sit on the real surfaces. They scale all depths about the capture
  point, so every point slides along its own camera ray and the cloud stays
  aligned with the photo.
- **Fit to sensed** rescales the depth by the median sensed/photo ratio (needs
  sensed depth). **Snap floor** rescales it so the photographed floor lands on
  the real floor, without any depth sensor (the floor must be in the photo).
  **Reset scale** undoes both.
- **Tap: pins / draw / balls** picks what a pinch, trigger or click in open
  space (not on the panel) does once there is a mesh: **pins** puts a numbered
  pin where the ray meets the photo surface; **draw** draws on the surfaces
  for as long as it is held (a tap leaves a dot); **balls** throws balls for
  as long as it is held (Rapier physics loads on the first switch). **Clear
  marks** removes the pins and drawings. **Floor plane: off / on** adds a
  plane at the photo's floor height for the balls (see Notes). Pins, drawings
  and balls live in world space, so they stay put across re-captures and scale
  changes.
- **Camera: SDK / ArUco** switches the camera model used by the next capture
  (below). **Calibrate** runs the ArUco calibration.

The first visit downloads the fp32 weights (99 MB) from Hugging Face and the
LiteRT.js wasm runtime (9 MB) from jsDelivr, both cached afterwards. Nothing is
checked in.

## How the photo is aligned

1. The photo is captured with the head pose of the frame's capture time (a pose
   history is recorded every frame, as the objects3d addon does).
2. Depth Anything V2 Metric (Hypersim Small) predicts planar depth directly in
   metres (`max_depth = 20`, indoor scenes) on the letterboxed 518² model grid.
   Because Hypersim uses a fixed 60° horizontal FOV, predicted depths are
   rescaled by `f_cam / f_canon` (`canonicalDepthScale`) to remove the
   focal-length scale bias on wider-FOV cameras (e.g. 75° in the simulator,
   ~77° on Galaxy XR / Quest 3; pass `?fovScale=0` to disable).
3. Each pixel's depth is unprojected along the **real camera's** ray (camera
   model intrinsics mapped through the letterbox) and placed with the camera's
   world pose, so the points line up with the photo from the capture viewpoint
   by construction; errors show up when viewed from elsewhere.
4. Floor surfaces for **Snap floor** and **Floor plane** are detected directly
   from finite-difference surface normals of the unprojected depth map (using
   the median of the lowest horizontal band to avoid desk surfaces and
   low-tail noise).

The status panel reports the pieces: inference time, the camera model in use and
the pose-to-frame time match, the horizontal field of view, the scale factor,
the detected photo floor height, and (with sensed depth) the median /
90th-percentile relative error, the median error in centimeters, and the error
that would remain after a scale fit (the shape error).

## Camera model and ArUco calibration

The camera intrinsics and camera-to-eye extrinsics come from the SDK's per-device
estimates (`src/camera/`: Galaxy XR and Quest 3 profiles, picked from the
browser). They are estimates; a printed ArUco marker refines the extrinsics with
the `aruco` addon's self-calibration, the same flow as the objects_3d demo:

1. Print an `ARUCO_MIP_36h12` marker (ID 0 by default) from the
   [js-aruco2 marker creator](https://damianofalcioni.github.io/js-aruco2/samples/marker-creator/marker-creator.html?dictionary=ARUCO_MIP_36h12),
   mount it flat, and measure the black square (150 mm by default, `?markerSize=`
   in meters otherwise).
2. Press **Calibrate**, walk a couple of meters around the marker looking at it
   from several angles until the card says the calibration converged, then
   press **Freeze**. Capture again to use it.

A converged calibration is stored per device by the addon, and the demo applies
the stored one at start-up (`?cal=sdk` starts with the SDK estimate instead).
**Camera: SDK / ArUco** compares the two on the next capture. Only the
extrinsics transfer; the calibration's range scale is not applied.

## Query parameters

| Parameter           | Effect                                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| `?sensedDepth=0`    | Do not request depth sensing (run like a depthless device; no accuracy readout).                           |
| `?cal=sdk`          | Start with the SDK camera estimate even if an ArUco calibration is stored.                                 |
| `?markerId=<n>`     | ArUco marker ID for calibration (default 0).                                                               |
| `?markerSize=<m>`   | Printed black-square width in meters (default 0.15).                                                       |
| `?fov=<deg>`        | Override the camera's horizontal field of view (default `60` for `?img=` without a camera).                |
| `?fovScale=0`       | Disable Hypersim canonical focal-length rescaling (`f_cam / f_canon`, enabled by default).                 |
| `?autoScale=`       | `sensed` or `floor`: apply Fit to sensed / Snap floor after every capture.                                 |
| `?floorY=<m>`       | Floor height for Snap floor (default `0`, matching headset `local-floor` and the desktop simulator rooms). |
| `?stride=<n>`       | Keep every n-th pixel in the cloud (default 1: all 518² pixels).                                           |
| `?mesh=<mode>`      | Start with the mesh shown: `depth`, `photo` or `wire` (default `off`).                                     |
| `?meshStride=<n>`   | Mesh vertex spacing in model pixels (default 4).                                                           |
| `?maxRelJump=<r>`   | Drop triangles whose corner depths differ by more than this ratio (default 0.1).                           |
| `?tap=<mode>`       | Start with taps in `pins` (default), `draw` or `balls` mode.                                               |
| `?floorPlane=1`     | Start with the ball floor plane on.                                                                        |
| `?minFloorDrop=<m>` | How far below the camera the photo floor must be (default 1.05).                                           |
| `?inkWidth=<m>`     | Width of drawn strokes (default 0.01).                                                                     |
| `?ballRadius=<m>`   | Ball radius (default 0.05).                                                                                |
| `?ballLifeMs=<n>`   | How long a ball lives before it deflates (default 6000).                                                   |
| `?img=<url>`        | Run on that image at start-up (default 60° FOV unless `?fov=` is set; placed in front of the camera).      |
| `?backend=wasm`     | Force the wasm build even when WebGPU is available.                                                        |

## Simulator benchmark

12-view sweep (4 headings × 3 pitches: `0`, `−0.35`, `−0.70` rad) of the
default desktop simulator room (`512²` camera, `75°` FOV, floor at `y = 0`),
scored against the simulator's rendered depth:

| Metric                            | Raw (`?fovScale=0`) | With canonical-FOV scale (default) | After Snap floor | After optimal scale fit |
| --------------------------------- | ------------------- | ---------------------------------- | ---------------- | ----------------------- |
| Straight ahead (`yaw 0, pitch 0`) | 35.2% (132 cm)      | **2.4% (8 cm)**                    | 3.7%             | 2.5%                    |
| 12-view median error              | 47.3% (91 cm)       | **19.0% (24 cm)**                  | **10.2%**        | 6.9%                    |
| 12-view median `scaleFit`         | 0.722               | **0.960**                          | —                | 1.000                   |

## Notes

- Sensed depth is requested with the depth mesh enabled but invisible: devices
  with GPU-only depth (Quest 3) read depth back to the CPU only for the mesh.
  That readback costs frame time; `?sensedDepth=0` avoids it.
- The depth map lives on the 518² letterboxed model grid; padding, a two-pixel
  rim and non-positive depth pixels have no depth.
- The mesh is built from the predicted depth map alone, never from sensed depth
  (the target is glasses without a depth sensor). Triangles are dropped where
  depth is missing and where their corner depths differ by more than 10%, so
  silhouettes don't grow skirts down to the background. It is rebuilt with every
  scale change.
- Balls live in a Rapier world of the demo's own, not the SDK's physics: with
  sensed depth on (for scoring), the SDK makes its sensed depth mesh a
  collider as soon as physics is enabled, and balls would bounce off the
  sensor's surface instead of the photo's. The demo's world holds only the
  photo mesh (as a trimesh collider, rebuilt with every scale change) and,
  when **Floor plane** is on, a plane at the photo's own floor height: one
  photo has no floor behind or under what stands on it, so balls otherwise
  fall through those holes. The photo floor is the lowest upward-facing
  surface, and only counts when it is at least 1.05 m below the camera
  (`?minFloorDrop=`), so a desk-only photo gets no plane at desk height while
  the desktop simulator's 1.20 m camera detects its floor out of the box. The
  status line shows it (`photo floor y ... m` or `none`).
- Drawing turns the ray's hits on the photo mesh into strokes: a One Euro
  filter smooths them, points closer than 5 mm to the last one are skipped, a
  point that only continues a straight run moves the run's end instead of
  adding a segment, and releasing simplifies the stroke with Douglas-Peucker
  (2 mm). Strokes break where the ray leaves the surface or jumps more than
  10 cm (a table edge in front of the floor), so no line hangs in the air. A
  stroke is a flat ribbon on the surface (1 cm wide, lifted 5 mm).
- The ball pit's balls, lights and shooter are a trimmed copy of
  `samples/advanced/ballpit` (the sample also retired balls behind the sensed
  depth, which this demo must not consult; here they expire by age only).
- Panel text is ASCII only: the UI font lacks glyphs such as `°` or `·`.

## Credits

Model weights: `litert-community/Depth-Anything-V2-Metric-Hypersim-Small`
(Apache-2.0), converted from
[Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2). See
`LICENSE` in this folder.
