# GNM Body

Meet a parametric human at life size. This sample runs
[GNM Body](https://google.github.io/GNM/body/index.html), the full-body member
of Google's Generative aNthropometric Model family, in XR Blocks: on a headset,
on a phone or in the desktop simulator.

- **Shape** the body with 42 identity sliders and read its height, arm span and
  volume live.
- **Animate** it with walk, wave, dance and squat, and with eight expressions.
- **Pose** it by hand: drag its wrists, ankles, chest or hips, and IK moves the
  rest.
- **Save and load** it as a JSON file, with its shape, expression, move and pose.
- **Mirror** yourself: your head, hands and fingers drive the body like a
  reflection.
- **Mirror yourself with a webcam**: the body copies your face, and your arms,
  hands or whole body as soon as they are in the picture.
- **Look inside** with the mesh, rig and X-ray views, at life size or as a
  tabletop figure.

## Run it

Follow the [setup steps](../../../README.md) of this repository, then open
`samples/avatar_lab/gnm_body/`. Useful URL parameters:

| Parameter                 | Effect                                               |
| ------------------------- | ---------------------------------------------------- |
| `?formFactor=desktop`     | Opens the desktop simulator.                         |
| `?rendererBackend=webgpu` | Renders with WebGPU instead of WebGL; starts slowly. |
| `?debug=1`                | Exposes the SDK as `window.xb` for inspection.       |

In a headset session, "Exit app" at the bottom of the left card leads back to the
page. On a desktop there is no session to leave, so the button is hidden.

## How it works

```
GNMBodyScene ── loads the model, places it, connects panels and body
├── GNMBodyUI ─────── panels, built from GNMBodyWidgets
├── GNMBodyFile ───── writes and reads a body as JSON
├── GNMBodyHandles ── drag handles on the body
├── GNMBodyTracking ─ reads the viewer's head and hands
├── GNMBodyWebcam ─── camera, two trackers and their picture
│   ├── GNMBodyFace ─── landmarks become an expression, a head turn, a glance
│   ├── GNMBodyPerson ─ landmarks become directions of arms, hands and legs
│   └── GNMBodyPersonWorker ── runs MediaPipe's pose and hand landmarkers
├── GNMBodyAvatar ─── draws the body with three.js
└── GNMBodyAnimator ─ one pose per frame
    ├── GNMBodyMotions ── moves, expressions and blinks
    ├── GNMBodyMirror ─── a tracked head and two hands become a pose
    ├── GNMBodyFollower ─ what the webcam sees leads, the rest carries on
    ├── GNMBodyMeasure ── height, arm span, volume
    └── GNMBodyPoser ──── joint channels, limb IK, gaze, floor contact
        └── GNMBodyModel ── the GNM Body solver
```

The animator and everything below it use neither three.js nor XR Blocks, so they
also run in Node or in a worker. The same goes for `GNMBodyPerson`.

**Solver.** Identity and expression coefficients deform the bind pose. Joint
rotations then go through forward kinematics and the 24 twist helpers. The
result is 88 skinning matrices per frame.

**Skinning on the GPU.** The skin, eyes, teeth and tongue share one set of
vertex buffers. `SolverSkeleton` hands the solver's matrices to three.js, so a
moving body uploads 88 matrices and no vertices. Vertices are uploaded only when
the shape changes. For an expression, that is just the range that holds the
face.

**Slider changes** add one component to a running sum instead of summing all 42
again. "New person" blends between two such sums.

**Saved bodies** are JSON documents. Joints and groups of coefficients have
names, so a file can be read and edited by hand:

```json
{
  "kind": "gnm-body",
  "version": 1,
  "params": {
    "identity": {"skeleton": [1.2, 0, -0.4, 0, 0, 0, 0, 0], "body": []},
    "expression": "smile",
    "motion": "walk",
    "pose": null
  }
}
```

The real file lists all five groups of `identity` in full. `pose` is only there
for a body that was posed by hand. It holds a `translation` in metres and one
axis-angle rotation per joint, in radians and relative to the joint's bone
frame. What a webcam or headset tracks is not saved.

A file dialog would interrupt a headset session. There, "Load" brings back the
last body that was saved in the same browser.

**Mirroring** knows only the eyes and wrists. The feet stay planted, the hips go
where the eyes need them, and two-bone IK places elbows and knees. The person's
eye height sets the scale, so tall and short people both fit any body.

**The webcam mirror** shows the camera picture to two trackers, one for the face
and one for the body. Each runs in its own worker, so neither slows the scene
down. The picture is mirrored first, so left and right come out as in a mirror.
Pictures stay on the device.

**Following a face** reuses the face tracker of the
[GNM head sample](../gnm/). The first second measures the relaxed face, and
everything after that is read as a change from it. That is why no identity has to
be fitted, and why switching off and on again recalibrates. A least-squares fit
turns lips and brows into expression coefficients, blink scores close the lids,
and skull points give the turn of the head.

**Following a body** takes MediaPipe's pose and hand landmarkers, on the GPU
where there is one. Faces and hands of someone who stands further away are too
small for them, so they are cut out of the picture and enlarged. Landmarks are
accurate within the picture, but their depth is a vague guess. So
`GNMBodyPerson` uses only half of it and adds what has to be true of people: a
hand closer to the camera looks further out than it is, a leg that gets shorter
is bent, and the foot that carries the weight is below the hips. A hand seen from
its edge can seem to turn over between two pictures. Its palm then stays as it
was until the readings agree again.

`GNMBodyFollower` puts the result on top of the current move. Whatever is in the
picture leads: at a desk that is the head, the shoulders and raised hands, so
the body can wave back while it walks. Once your feet are in view, it stands,
steps and squats with you.

**Clay shading** darkens creases with a curvature term that is baked into vertex
colors once, so the face reads well without shadow maps.

## Checked against the reference

The solver was compared with the JavaScript reference on the GNM Body page over
random shapes and poses:

| Quantity                                      | Largest difference |
| --------------------------------------------- | ------------------ |
| Joint positions                               | 0.3 µm             |
| Bind-pose surface                             | 0.3 µm             |
| Skinned surface, with 4 of up to 5 influences | 2.7 mm             |

The last row is one vertex in an extreme pose; the mean is below 0.004 mm. GPU
skinning in three.js reads four influences per vertex.

## Limits

- The web data holds a subset of the model: 42 of its 352 identity components
  and 16 of its 383 expression components.
- The webcam mirror was tuned and checked with rendered people, not yet with a
  live webcam. It is meant for a desktop or phone. On a headset, "Mirror me"
  follows your tracked head and hands instead.
- The face leaves out the tongue and the pupils, ignores small glances up and
  down, which the landmarks do not show reliably, and tends to open the mouth
  less than you do.
- One camera hardly sees depth. Arms that point at it come out bent, squats reach
  about 70 % of their depth, and leaning forward is not noticed. Thumbs stay
  relaxed.
- The webcam mirror downloads about 21 MB of models when it is first switched on.
  The first time, the browser also compiles them for the graphics card, which
  can freeze the scene a few times for up to a second.
- With WebGPU, the demo takes about 50 seconds to start, because every UI panel
  builds the same shader again. After that it runs as smoothly as with WebGL.
- GNM Body is a preview. It has no pose-dependent corrections yet, so strongly
  bent elbows, knees and shoulders lose some volume. It has no hair, clothing or
  skin texture.
- The labels of the build sliders describe what each statistical component
  changes most in this subset. They are not names from the GNM project. The words
  in brackets are rougher: they name the largest of several small changes when
  the slider moves to the right.
- Volume is the volume enclosed by the mesh, not a medical measurement.
- The project page serves the data without a version in its address, so a later
  release can change it.

## Credits

Model, web data and topology texture:
[GNM](https://github.com/google/GNM) by Google, Apache License 2.0.
