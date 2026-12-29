import * as THREE from 'three';
import {
  AgentAnchor,
  AgentGestureAnimator,
  AgentHands,
  AgentHead,
  AgentSpeechConductor,
  AgentWorld,
  buildGestureSteps,
  estimateSpeechDuration,
  glideAround,
  parseAgentGestures,
} from 'xrblocks/addons/agenthands/index.js';
import * as xb from 'xrblocks';

// AgentHands demo: a free-standing pair of agent hands that gesture as the
// agent speaks.
//
// Without a Gemini key it plays a scripted monologue. Enter a key at the prompt
// to talk to the agent: it replies with [gesture:...] markup, which is parsed
// into hand gestures played in sync with spoken (TTS) text.

// Scratch vector reused when updating the pointer-ray visualization.
const scratchTip_ = new THREE.Vector3();

// Resting orientation of the hand pair: level, no tilt. The hands rest in front
// of the user in a neutral, relaxed pose rather than the old palms-up "offering"
// tilt.
const REST_TILT_X = 0;
const REST_ROLL_Z = 0;

// Silence (ms) after the user stops talking before we send their speech, so a
// pause mid-sentence doesn't cut them off.
const SPEECH_SILENCE_MS = 1000;
const SPEECH_TIMEOUT_MS = 10_000;
const IS_QUEST = xb.detectDeviceCameraTarget() === 'quest3';
const CAMERA_WAIT_S = 5;

// localStorage key the World Understanding module persists grounded objects to,
// so the agent has something to point at immediately on reload (a fresh scan
// replaces it).
const STORAGE_KEY = 'agent_hands.objects';

// Placement tuning: where the hands and orb appear relative to the user, and
// how quickly they glide there and turn to face the user.
const HANDS_FORWARD_M = 0.7; // distance in front of the user
const HANDS_HEIGHT_M = -0.35; // below eye level
const HEAD_FORWARD_M = 0.75; // orb sits a touch further out
const HEAD_HEIGHT_M = 0.02; // orb near eye level
const ANCHOR_LERP = 0.08; // per-frame follow smoothing
// Whether the hands turn in place to face the user as the user moves. Off, they
// keep the direction they were placed with. The panel's "face me" switch
// changes it while the demo runs.
const FACE_USER = false;
// Whether the hands and orb follow the user, staying in front of them as they
// turn and walk, instead of staying where they were placed. The panel's
// "follow me" switch changes it while the demo runs.
const FOLLOW_USER = false;
const BOB_FREQ = 1.4; // idle breathing bob
const BOB_AMP_M = 0.012;
const SWAY_FREQ = 0.8; // idle side-to-side sway
const SWAY_AMP = 0.02;
const LEAN_CLAMP = 0.5; // max yaw lean toward a pointing target (rad)
const LEAN_X_GAIN = 0.25; // pitch lean per unit target height
const LEAN_X_CLAMP = 0.25; // max pitch lean (rad)

// Keep the control card near neutral gaze at a comfortable viewing distance
// instead of targeting it far below the user's view.
const PANEL_HEIGHT_M = -0.2;
const PANEL_DISTANCE_M = 0.9;

// Panel button colors. The talk buttons turn red while the mic is listening.
const BUTTON_COLOR = '#3a3550';
const BUTTON_HOVER_COLOR = '#7a5fc7';
const LISTENING_COLOR = '#c93a52';
const LISTENING_HOVER_COLOR = '#d9526a';
const DOM_TALK_COLOR = '#9177c7';
// Caption style for the panel's buttons and switches, and the space between a
// switch and its caption.
const LABEL_STYLE = {fontSize: 14, color: '#ffffff', fontWeight: 'bold'};
const SWITCH_GAP = 6;

// Scripted (no-key) pacing, in seconds: the gap before the first pose, between
// poses, before the closing rest, and before advancing to the next line.
const SCRIPT_START_S = 0.4;
const SCRIPT_STEP_S = 1.2;
const SCRIPT_REST_S = 0.4;
const SCRIPT_ADVANCE_S = 2.2;

const META_INSTRUCTION = `You are a friendly assistant with a visible pair of hands you gesture with. Reply in one or two short sentences. Embed gesture markup inline right before the word it emphasizes. Use a few gestures per reply.

Static gestures: [gesture:NAME] where NAME is thumbs_up, thumbs_down, fist, victory, rock, or open.
Motion gestures: [wave] to greet, [beat] for rhythmic emphasis on a stressed word, [size:small|big] to show how big something is, [count:N] to enumerate (1 or 2).

You can physically point at real things in the room. When the user asks where something is, or you refer to a real object, point at it with [point:LABEL] where LABEL is one of the visible objects listed below. Only point at objects from that list. If the user asks about something that is not in the list, say you cannot see it from here and do not point. Do not mention the markup.`;

const SCRIPT = [
  'Hi there! [wave] great to see you.',
  'Look at that [gesture:point] over on the shelf.',
  'It was about [size:big] this big!',
  'Two options [gesture:victory] to choose from.',
  'Got it [beat] done, let me handle that.',
];

// Quest Browser can accept browser speech requests without producing sound.
async function playGeminiSpeech(text) {
  const sound = xb.core.sound;
  const context = sound.listener.context;
  const {output_audio: audio} = await xb.core.ai.model.ai.interactions.create(
    {
      model: 'gemini-3.8-flash-tts',
      api_version: 'v1beta',
      input: text,
      response_format: {type: 'audio', mime_type: 'audio/wav'},
      generation_config: {speech_config: [{voice: 'Kore'}]},
      store: false,
    },
    {signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS)}
  );
  if (!audio?.data) throw new Error('Gemini returned no speech audio.');
  const buffer = await context.decodeAudioData(
    sound.audioPlayer.base64ToArrayBuffer(audio.data)
  );
  if (context.state !== 'running') throw new Error('Audio is paused.');

  const source = context.createBufferSource();
  source.buffer = buffer;
  const gain = context.createGain();
  gain.gain.value = sound.getEffectiveVolume('speech');
  source.connect(gain).connect(context.destination);
  source.onended = () => gain.disconnect();
  const start = context.currentTime;
  source.start(start);
  return {
    duration: buffer.duration,
    elapsed: () => context.currentTime - start,
  };
}

class AgentHandsDemo extends xb.Script {
  constructor() {
    super();
    this.hands = new AgentHands();
    this.head = new AgentHead();
    // Modules (World Understanding / Gesture Animator / TTS conductor) are wired
    // in init() once core subsystems exist.
    this.world = null;
    this.scanPending = false;
    this.animator = null;
    this.conductor = null;
    this.busy = false;
    this.preparingSpeech = false;
    this.interactive = false;
    // Finalized speech, the latest transcript (which may be interim), and a
    // silence timer so a pause doesn't cut the user off.
    this._speech = '';
    this._heard = '';
    this._speechTimer = null;
    // Push-to-talk: only accept mic input between a talk press and the reply.
    this._listening = false;
    // World anchor + idle-life + pointer-viz state. The agent stays where it
    // was placed in the room (or follows the user with "follow me" on) and
    // comes back into view when the user talks.
    this.anchor = new AgentAnchor({
      distance: HANDS_FORWARD_M,
      height: HANDS_HEIGHT_M,
      faceViewer: FACE_USER,
      followViewer: FOLLOW_USER,
    });
    this._camPos = new THREE.Vector3();
    this._anchorQuat = new THREE.Quaternion();
    this._anchorPos = new THREE.Vector3();
    // Where the orb sits relative to the hands, and where it eases toward.
    this._headOffset = new THREE.Vector3();
    this._headOffsetTarget = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._forward = new THREE.Vector3();
    this._clock = 0;
    this.pointerViz = null;
  }

  async init() {
    xb.core.scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(0.5, 1, 1);
    xb.core.scene.add(key);

    await this.hands.load();
    // Resting in a neutral, level pose; the anchor places it in front of the
    // user on the first frame.
    this.hands.position.set(0, 1.25, -0.7);
    // Half-turn about vertical so the hands face the user (the model's neutral
    // orientation faces away).
    this.hands.rotation.set(REST_TILT_X, Math.PI, REST_ROLL_Z);
    this.hands.left.root.position.set(-0.16, 0, 0);
    this.hands.right.root.position.set(0.16, 0, 0);
    // We drive this.hands.update() manually from our own update() (after
    // anchoring, and before reading the animated fingertip for the pointer viz),
    // so opt it out of the framework's Script update to avoid animating twice.
    this.hands.isXRScript = false;
    xb.core.scene.add(this.hands);

    // The agent's abstract "presence": a glowing orb that floats above and
    // between the hands, breathing while idle and pulsing while it speaks.
    xb.core.scene.add(this.head.root);

    this.buildPointerViz_();

    // Gesture Animator: turns timed gesture steps into hand movement, and
    // tracks which hand is pointing (and at what) for the pointer viz + gaze.
    this.animator = new AgentGestureAnimator(this.hands);

    // World Understanding: detects objects, grounds them to 3D points against
    // the depth mesh, caches + persists them, and re-scans as the user moves.
    this.world = new AgentWorld({
      getDetector: () => {
        const detector = xb.core.world?.objects;
        const camera = xb.core.deviceCamera;
        if (!camera?.isUsingXRCameraAccess || !detector) return detector;
        // Cache the pixels during the XR frame. Detection freezes pose and
        // depth before Gemini starts encoding that image to base64.
        return {
          runDetection: async () => {
            const image = await camera.captureSnapshot({
              outputFormat: 'imageData',
            });
            if (!image) throw new Error('No XR camera frame available.');
            return detector.runDetection();
          },
        };
      },
      getCamera: () => xb.core.camera,
      // The SDK already used the RGB camera pose and depth from the scan.
      // Don't project its boxes again through the viewer onto a newer mesh.
      getDepthMesh: () => null,
      storageKey: STORAGE_KEY,
    });

    // TTS conductor: syncs the gesture timeline with spoken words.
    this.conductor = new AgentSpeechConductor({
      synthesizer: xb.core.sound?.speechSynthesizer,
      onStep: (step) => this.animator.fireStep(step),
      onRest: () => this.animator.rest(),
      onNext: (index) => this.playLine_(index),
    });

    this.interactive = !!xb.core.ai?.model?.options?.apiKey;
    this.buildSpatialPanel_();

    if (this.interactive) {
      this.startInteractive_();
      if (xb.core.simulatorRunning || xb.core.renderer.xr.isPresenting) {
        this.scan_();
      }
    } else {
      this.setStatus_(
        'no key, playing a scripted demo. reload to enter a key.'
      );
      this.playLine_(0);
    }
  }

  // ---- embodiment: world anchor, idle life, pointer viz ----

  // A faint pointer ray (fingertip -> target) plus a pulsing ring at the
  // target, shown only while the agent is pointing.
  buildPointerViz_() {
    const group = new THREE.Group();
    group.visible = false;
    const lineGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const line = new THREE.Line(
      lineGeom,
      new THREE.LineBasicMaterial({
        color: 0x9177c7,
        transparent: true,
        opacity: 0.5,
      })
    );
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.07, 28),
      new THREE.MeshBasicMaterial({
        color: 0x9177c7,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
      })
    );
    group.add(line, ring);
    // Decorative only; never let the pointer ray/ring intercept the reticle.
    line.raycast = () => {};
    ring.raycast = () => {};
    this.pointerViz = {group, line, ring};
    xb.core.scene.add(group);
  }

  // Keeps the hands and orb where the agent was placed, or in front of the user
  // with "follow me" on. Adds a gentle idle bob, and a subtle lean toward
  // whatever the agent is pointing at.
  anchorAgent_() {
    const cam = xb.core.camera;
    if (!cam) return;
    const firstPlacement = !this.anchor.placed;
    this.anchor.update(cam);
    if (firstPlacement) this.hands.position.copy(this.anchor.position);
    cam.getWorldPosition(this._camPos);
    // Keeps the direction the agent was placed with, or with "face me" on,
    // turns the rig to face the user from wherever the hands are.
    const yaw = this.anchor.facing(cam, this.hands.position);

    // Position: the agent's spot, with a slow breathing bob. When it moves
    // (following the user, or brought back into view by talking), the rig
    // swings around the user to the new spot instead of passing through them.
    const bob = Math.sin(this._clock * BOB_FREQ) * BOB_AMP_M;
    this._anchorPos.copy(this.anchor.position);
    this._anchorPos.y += bob;
    glideAround(
      this.hands.position,
      this._anchorPos,
      this._camPos,
      ANCHOR_LERP
    );

    // The orb sits above the hands and a touch further from the user. It moves
    // with the hands instead of gliding on its own, so the two always go the
    // same way around the user. Its offset eases as the agent turns, and snaps
    // on first placement, such as after a camera jump when XR starts.
    this._headOffsetTarget
      .set(Math.sin(yaw), 0, Math.cos(yaw))
      .multiplyScalar(HANDS_FORWARD_M - HEAD_FORWARD_M)
      .setY(HEAD_HEIGHT_M - HANDS_HEIGHT_M);
    if (firstPlacement) {
      this._headOffset.copy(this._headOffsetTarget);
    } else {
      this._headOffset.lerp(this._headOffsetTarget, ANCHOR_LERP);
    }
    this.head.root.position.copy(this.hands.position).add(this._headOffset);

    // Orientation: face the user (yaw) + the fingers-up tilt, plus a small
    // lean toward the pointing target and a gentle idle sway.
    let lean = 0;
    let leanX = 0;
    if (this.animator.pointing && this.animator.target) {
      this._forward.copy(this.animator.target).sub(this.hands.position);
      lean = THREE.MathUtils.clamp(
        Math.atan2(this._forward.x, -this._forward.z) - yaw,
        -LEAN_CLAMP,
        LEAN_CLAMP
      );
      leanX = THREE.MathUtils.clamp(
        -this._forward.y * LEAN_X_GAIN,
        -LEAN_X_CLAMP,
        LEAN_X_CLAMP
      );
    }
    const sway = Math.sin(this._clock * SWAY_FREQ) * SWAY_AMP;
    // Level rest orientation (REST_TILT_X / REST_ROLL_Z are 0), plus a half-turn
    // about vertical (Math.PI) so the hands face the user. Lean adds a gentle
    // tilt toward the pointing target and an idle sway.
    this._euler.set(
      REST_TILT_X + leanX,
      yaw + lean + sway + Math.PI,
      REST_ROLL_Z,
      'YXZ'
    );
    this._anchorQuat.setFromEuler(this._euler);
    // Turn with the position on first placement; otherwise ease into it.
    if (firstPlacement) {
      this.hands.quaternion.copy(this._anchorQuat);
    } else {
      this.hands.quaternion.slerp(this._anchorQuat, ANCHOR_LERP);
    }
  }

  // Entering or leaving XR, or starting the simulator, moves the camera, so
  // place the agent in front of the user again on the next frame.
  onXRSessionStarted() {
    this.anchor.reset();
    if (this.interactive) this.scan_();
  }

  onXRSessionEnded() {
    this.anchor.reset();
    this.scanPending = false;
  }

  onSimulatorStarted() {
    this.anchor.reset();
    if (this.interactive) this.scan_();
  }

  // Updates the pointer ray + ring while pointing; hides it otherwise.
  updatePointerViz_() {
    const viz = this.pointerViz;
    if (!viz) return;
    const target = this.animator.target;
    const activeHand = this.animator.activeHand;
    const show = this.animator.pointing && target && activeHand;
    viz.group.visible = !!show;
    if (!show) return;
    const tip = activeHand.getIndexTipWorld(scratchTip_);
    const positions = viz.line.geometry.attributes.position;
    positions.setXYZ(0, tip.x, tip.y, tip.z);
    positions.setXYZ(1, target.x, target.y, target.z);
    positions.needsUpdate = true;
    viz.ring.position.copy(target);
    const cam = xb.core.camera;
    if (cam) viz.ring.lookAt(cam.position);
    const pulse = 1 + Math.sin(this._clock * 4) * 0.15;
    viz.ring.scale.setScalar(pulse);
  }

  // ---- spatial control panel (works in XR + simulator) ----

  buildSpatialPanel_() {
    const card = new xb.UICard({
      size: {width: 0.62, height: 0.22},
      manipulation: {actions: {translate: true}},
    });
    card.name = 'AgentHandsControlCard';
    card.position.set(0, 0.7, -0.8);
    this.add(card);
    card.add(
      new xb.FollowHead({
        offset: new THREE.Vector3(0, PANEL_HEIGHT_M, -PANEL_DISTANCE_M),
        smoothing: 0.08,
      }),
      new xb.FaceCamera({smoothing: 0.1})
    );

    // The card's own surface is the panel's frame.
    const panel = new xb.UIPanel({
      style: {
        width: '100%',
        height: '100%',
        flexDirection: 'column',
        gap: 8,
        alignItems: 'stretch',
        justifyContent: 'center',
      },
    });
    panel.add(
      new xb.UIText({
        text: 'AGENT HANDS',
        style: {
          fontSize: 18,
          fontWeight: 'bold',
          color: '#c4b5ff',
          textAlign: 'center',
          width: '100%',
        },
      })
    );
    this.xrStatusText = new xb.UIText({
      text: 'idle',
      style: {
        fontSize: 12,
        color: '#8b97a7',
        textAlign: 'center',
        width: '100%',
      },
    });
    panel.add(this.xrStatusText);
    panel.add(
      new xb.UIPanel({
        style: {
          width: '100%',
          height: 1,
          backgroundColor: 'rgba(255, 255, 255, 0.10)',
        },
      })
    );
    const row = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'row',
        gap: 10,
        justifyContent: 'center',
        alignItems: 'center',
      },
    });
    if (this.interactive) {
      this.xrTalkButton = this.makeXrButton_('mic', 'talk', () =>
        this.onTalk_()
      );
      row.add(this.xrTalkButton);
      row.add(this.makeXrButton_('search', 'scan', () => this.scan_()));
    } else {
      row.add(this.makeXrButton_('replay', 'replay', () => this.onTalk_()));
    }
    // The switches share the button row so the card keeps its height.
    row.add(
      this.makeXrSwitch_('face me', this.anchor.faceViewer, (checked) => {
        this.anchor.faceViewer = checked;
      })
    );
    row.add(
      this.makeXrSwitch_('follow me', this.anchor.followViewer, (checked) => {
        this.anchor.followViewer = checked;
      })
    );
    panel.add(row);
    card.add(panel);
  }

  // A caption and on/off switch for the panel's button row.
  makeXrSwitch_(label, checked, onChange) {
    return new xb.UIPanel({
      style: {flexDirection: 'row', gap: SWITCH_GAP, alignItems: 'center'},
      children: [
        new xb.UIText({text: label, style: LABEL_STYLE}),
        new xb.UIToggle({ariaLabel: label, checked, onChange}),
      ],
    });
  }

  // Icon + caption button mirroring a DOM control (matches world_companion).
  makeXrButton_(iconName, label, onClick) {
    // Idle is a dark chip; hover is a clear purple so the highlight is
    // unmistakable (the old near-black hover was invisible against idle).
    const button = new xb.UIButton({
      ariaLabel: label,
      onClick: () => {
        button.style.backgroundColor = '#b49aff';
        setTimeout(() => {
          button.style.backgroundColor = button.userData.restColor;
        }, 180);
        onClick();
      },
      style: {
        paddingTop: 8,
        paddingBottom: 8,
        paddingLeft: 16,
        paddingRight: 16,
        borderRadius: 12,
        backgroundColor: BUTTON_COLOR,
        borderWidth: 1,
        borderColor: '#6b5fa0',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        ':hover': {backgroundColor: BUTTON_HOVER_COLOR},
        ':active': {backgroundColor: '#b49aff'},
      },
      children: [
        new xb.UIIcon({
          icon: iconName,
          ariaLabel: label,
          style: {color: '#ffffff', width: 22, height: 22},
        }),
        new xb.UIText({text: label, style: LABEL_STYLE}),
      ],
    });
    // The color the click flash returns to; red on the talk button while the
    // mic is listening.
    button.userData.restColor = BUTTON_COLOR;
    return button;
  }

  // Shows whether the mic is open: both talk buttons turn red while listening.
  setListening_(listening) {
    this._listening = listening;
    const button = this.xrTalkButton;
    if (button) {
      button.userData.restColor = listening ? LISTENING_COLOR : BUTTON_COLOR;
      button.style.backgroundColor = button.userData.restColor;
      button.style[':hover'] = {
        backgroundColor: listening ? LISTENING_HOVER_COLOR : BUTTON_HOVER_COLOR,
      };
    }
    const domButton = document.getElementById('talk');
    if (domButton) {
      domButton.style.background = listening ? LISTENING_COLOR : DOM_TALK_COLOR;
    }
  }

  // A reply owns the scan targets and status until playback ends.
  get replying_() {
    return this.busy || this.conductor.speaking;
  }

  // Triggered by either the DOM Talk button or the spatial mic button. If the
  // agent is out of view, it comes back in front of the user first.
  onTalk_() {
    if (xb.core.camera) this.anchor.comeIntoView(xb.core.camera);
    if (this.interactive) {
      if (IS_QUEST) {
        // Resume during the user gesture, before recognition or network I/O.
        const context = xb.core.sound.listener.context;
        if (context.state !== 'running') {
          context.resume().catch((error) => {
            console.warn('[agent_hands] Could not resume audio', error);
            this.setStatus_('audio paused. press talk to retry.');
          });
        }
        if (this.preparingSpeech) this.setStatus_('preparing speech...');
        if (this.replying_) return;
      }
      const recognizer = xb.core.sound?.speechRecognizer;
      // Only show the listening state when there's a mic to listen with.
      if (recognizer) {
        this.setListening_(true);
        recognizer.start();
      }
    } else {
      this.replay_();
    }
  }

  replay_() {
    if (this.interactive) return;
    this.playLine_(0);
  }

  // ---- interactive (Gemini) mode ----

  startInteractive_() {
    const button = document.getElementById('talk');
    const scan = document.getElementById('scan');
    scan.style.display = 'block';
    scan.addEventListener('click', () => this.scan_());
    const recognizer = xb.core.sound?.speechRecognizer;
    if (button) {
      button.style.display = 'block';
      button.addEventListener('click', () => this.onTalk_());
    }
    recognizer?.addEventListener('result', (event) => {
      // Push-to-talk: only listen between a talk press and the reply. Continuous
      // mode keeps the mic open, so without this it hears its own TTS / ambient
      // sound and replies to itself.
      if (!this._listening || this.replying_) {
        this._speech = '';
        this._heard = '';
        clearTimeout(this._speechTimer);
        return;
      }
      const text = event.transcript.trim();
      if (!text) return;
      // Accumulate finalized speech and wait for a real silence before replying,
      // so a pause mid-sentence doesn't cut you off. Any result (interim or
      // final) restarts the timer, so it only fires once you actually stop.
      if (event.isFinal) {
        this._speech = `${this._speech} ${text}`.trim();
      }
      this._heard = text;
      clearTimeout(this._speechTimer);
      this._speechTimer = setTimeout(
        () => this.sendSpeech_(),
        SPEECH_SILENCE_MS
      );
    });
    // The mic also closes on its own, after speech, silence, or an error. Send
    // what was heard right away, so a pending send can't stop the next
    // recording when the user presses talk again.
    recognizer?.addEventListener('end', () => this.sendSpeech_());
    recognizer?.addEventListener('error', () => this.sendSpeech_());
    this.setStatus_('press talk and say something to the agent.');
  }

  // Sends what the user said, if anything, and stops listening.
  sendSpeech_() {
    clearTimeout(this._speechTimer);
    this._speechTimer = null;
    const said = (this._speech || this._heard).trim();
    this._speech = '';
    this._heard = '';
    this.setListening_(false);
    xb.core.sound?.speechRecognizer?.stop?.();
    if (said) this.respond_(said);
  }

  async respond_(userText) {
    if (this.replying_) return;
    this.busy = true;
    try {
      // Detection swaps the shared Gemini config to a JSON schema while it
      // runs, so a scan and a chat turn must not overlap or the reply comes
      // back as detection JSON. Wait for any in-flight scan to finish first.
      if (this.world.scanning && this.world.scanPromise) {
        this.setStatus_('one sec...');
        await this.world.scanPromise.catch(() => {});
      }
      this.setStatus_(`you: "${userText}"  ·  thinking...`);
      // Only offer objects from a scan completed this session; a cache restored
      // from local storage may be from another room, so we do not point at it
      // until a fresh scan confirms what is actually here.
      const labels =
        this.world.scanned && !this.scanPending
          ? this.world.objects.map((o) => o.label)
          : [];
      const seen = labels.length
        ? `Visible objects you can point at: ${labels.join(', ')}.`
        : this.scanPending
          ? 'A room scan is pending, so avoid pointing.'
          : 'No objects are confirmed, so avoid pointing.';
      const result = await xb.core.ai.query({
        prompt: `${META_INSTRUCTION}\n\n${seen}\n\nUser: ${userText}\nAssistant:`,
      });
      const reply = typeof result === 'string' ? result : (result?.text ?? '');
      // Safety net: drop a detection-JSON reply that slips through ("[{...}]" or
      // "{...}"), but not a normal reply that opens with a gesture tag ("[wave]").
      const clean = /^\s*(\[\s*\{|\{)/.test(reply.trim()) ? '' : reply;
      const {text, gestures} = parseAgentGestures(clean);
      // A scan queued after the prompt must not invalidate this reply's targets.
      await this.speak_(
        text || 'Sorry, could you say that again?',
        gestures,
        labels.length ? (label) => this.world.pointFor(label) : undefined
      );
    } catch (error) {
      console.error('[agent_hands]', error);
      this.setStatus_('error talking to Gemini (see console).');
    } finally {
      this.busy = false;
      this.preparingSpeech = false;
    }
  }

  scan_() {
    this.scanPending = true;
    this.cameraWait = 0;
    if (this.replying_) return;
    if (!xb.core.renderer.xr.isPresenting && !xb.core.simulatorRunning) {
      this.setStatus_('enter XR or the simulator to scan.');
    } else if (this.world.scanning) {
      this.setStatus_('scan queued...');
    } else {
      this.setStatus_('waiting for the camera...');
    }
  }

  updateScan_(dt) {
    if (this.replying_ || this.world.scanning) return;
    const xr = xb.core.renderer.xr;
    if (xr.isPresenting) {
      const camera = xb.core.deviceCamera;
      if (
        !camera?.loaded ||
        !xb.isDeviceCameraPoseAvailable(camera, xr.getCamera()) ||
        (!camera.isUsingXRCameraAccess &&
          camera.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
      ) {
        if (!this.scanPending) return;
        this.cameraWait += dt;
        if (
          this.cameraWait >= CAMERA_WAIT_S ||
          camera?.state === xb.StreamState.ERROR ||
          camera?.state === xb.StreamState.NO_DEVICES_FOUND
        ) {
          this.scanPending = false;
          this.world.scanned = false;
          this.setStatus_(
            'camera unavailable. check camera access and press scan.'
          );
        }
        return;
      }
    } else if (!xb.core.simulatorRunning) {
      return;
    }
    if (!this.scanPending) {
      this.world.maybeAutoScan();
      return;
    }
    this.scanPending = false;
    // AgentWorld keeps its cached objects on failure. Only a successful
    // detection should confirm them for this request.
    this.world.scanned = false;
    this.setStatus_('scanning the room for objects...');
    this.world.scan().then(() => {
      if (this.scanPending || this.replying_) return;
      if (!this.world.scanned) {
        this.setStatus_('scan failed. press scan to try again.');
        return;
      }
      const n = this.world.objects.length;
      this.setStatus_(
        n
          ? `found ${n} things i can point at. press talk.`
          : 'no objects found. look at the room and press scan again.'
      );
    });
  }

  // Speaks `text` and plays its gestures. Point gestures are grounded to real
  // objects via the World Understanding module, then the TTS conductor drives
  // the timeline and syncs it to the spoken words.
  async speak_(text, gestures, resolvePoint) {
    const reply = `agent: "${text}"`;
    this.setStatus_(reply);
    let playback;
    if (IS_QUEST) {
      this.preparingSpeech = true;
      try {
        playback = await playGeminiSpeech(text);
        this.setStatus_(reply);
      } catch (error) {
        console.warn('[agent_hands] Gemini speech unavailable', error);
        this.setStatus_(`voice unavailable. trying browser speech. ${reply}`);
      }
    }
    const duration = playback?.duration ?? estimateSpeechDuration(text);
    const steps = buildGestureSteps(text, gestures, duration, resolvePoint);
    this.conductor.speak(text, steps, duration, playback?.elapsed);
  }

  // ---- scripted (no-key) mode ----

  playLine_(index) {
    const {text, gestures} = parseAgentGestures(SCRIPT[index % SCRIPT.length]);
    this.setStatus_(`agent: "${text}"`);
    const entries = [];
    let t = SCRIPT_START_S;
    for (const gesture of gestures) {
      entries.push({at: t, step: {at: t, charIndex: 0, pose: gesture.pose}});
      t += SCRIPT_STEP_S;
    }
    entries.push({
      at: t + SCRIPT_REST_S,
      step: {
        at: t + SCRIPT_REST_S,
        charIndex: 0,
        pose: xb.SimulatorHandPose.RELAXED,
      },
    });
    entries.push({at: t + SCRIPT_ADVANCE_S, next: (index + 1) % SCRIPT.length});
    this.conductor.playTimeline(entries);
  }

  update() {
    const dt = xb.getDeltaTime?.() ?? 0.016;
    this._clock += dt;
    this.conductor.tick(dt);
    this.anchorAgent_();
    // Re-aim every frame while pointing so the finger stays locked on the
    // world target even as the rig turns and sways.
    this.animator.reaim();
    this.hands.update();
    // Drive the orb: it gazes at the pointing target (or forward), pulses while
    // the agent is speaking, and breathes when idle.
    this.head.lookAt(this.animator.pointing ? this.animator.target : null);
    this.head.setSpeaking(this.conductor.speaking ? 1 : 0);
    this.head.update(dt);
    this.updatePointerViz_();
    if (this.interactive) this.updateScan_(dt);
    this.ensureDepthMeshNonInteractive_();
  }

  // The depth mesh (scanned walls/floor) is in the scene for occlusion, so both
  // the SDK reticle and the spatial-UI hover raycast hit it; standing close to a
  // wall it steals hover from the control panel. No-op its raycast so every
  // raycaster skips it (ignoreReticleRaycast only covers the reticle, not the UI
  // hover). The detector raycasts against its own snapshot.
  ensureDepthMeshNonInteractive_() {
    const mesh = xb.core.depth?.depthMesh;
    if (!mesh || mesh.__reticleNooped) return;
    mesh.raycast = () => {};
    mesh.__reticleNooped = true;
  }

  setStatus_(text) {
    console.log('[agent_hands]', text);
    const el = document.getElementById('status');
    if (el) el.textContent = text;
    // The spatial font lacks some glyphs (ellipsis, middle dot), so normalize.
    if (this.xrStatusText) {
      this.xrStatusText.text = text.replace(/…/g, '...').replace(/·/g, '-');
    }
  }
}

async function resolveApiKey() {
  const storageKey = 'gemini-api-key';
  function saveApiKey(key) {
    try {
      localStorage.setItem(storageKey, key);
      return true;
    } catch {
      console.warn('[agent_hands] Could not save the key in this browser.');
      return false;
    }
  }

  const urlKey = new URLSearchParams(window.location.search).get('key');
  if (urlKey !== null) {
    saveApiKey(urlKey);
    return urlKey;
  }
  let storageBlocked = false;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) return stored;
  } catch {
    console.warn('[agent_hands] Browser storage is unavailable.');
    storageBlocked = true;
  }
  try {
    const res = await fetch('./keys.json', {cache: 'no-store'});
    if (res.ok) {
      const {key} = await res.json();
      if (typeof key === 'string' && key) {
        if (!storageBlocked) saveApiKey(key);
        return key;
      }
    }
  } catch {
    // The local keys.json file is optional.
  }
  if (storageBlocked) return '';

  const overlay = document.getElementById('keyOverlay');
  const input = document.getElementById('keyInput');
  overlay.style.display = 'flex';
  const submit = () => {
    const key = input.value.trim();
    if (!key) return;
    if (saveApiKey(key)) {
      window.location.reload();
    } else {
      input.setCustomValidity('Enable browser storage to save the key.');
      input.reportValidity();
    }
  };
  document.getElementById('keySave').addEventListener('click', submit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  document.getElementById('keySkip').addEventListener('click', () => {
    overlay.style.display = 'none';
  });
  input.focus();
  return '';
}

async function start() {
  const options = new xb.Options();
  options.enableAI();
  options.ai.gemini.apiKey = await resolveApiKey();
  // Spatial UI (the control panel) + reticle for pointing at it.
  options.reticles.enabled = true;
  options.sound.speechSynthesizer.enabled = true;
  options.sound.speechSynthesizer.allowInterruptions = true;
  options.sound.speechRecognizer.enabled = true;
  // Push-to-talk: a talk press starts one recognition; don't keep the mic
  // continuously open (it auto-restarts and chimes when we aren't listening).
  options.sound.speechRecognizer.continuous = false;
  options.sound.speechRecognizer.interimResults = true;
  // Object detection so the hands can point at real things in the room.
  options.deviceCamera.enabled = true;
  options.permissions.camera = true;
  options.world.enableObjectDetection();
  options.world.objects.backendConfig.activeBackend = 'gemini';
  options.world.objects.showDebugVisualizations = false;
  // Ask Gemini for an exhaustive object list so there is more to point at.
  options.world.objects.backendConfig.gemini.systemInstruction =
    'List every distinct object visible in the image, including small items ' +
    '(cups, books, remotes), wall-mounted things (pictures, switches, TVs), ' +
    'and ceiling fixtures (lamps, lights). For each, return ymin, xmin, ymax, ' +
    'xmax as integers from 0 to 1000 (top-left origin) and a short lowercase ' +
    'objectName. List up to 20 objects. Skip walls, floor, ceiling, and any ' +
    'human body parts or UI elements attached to them.';
  // Depth mesh: grounds each detected object to a 3D point via raycast.
  options.depth.enabled = true;
  options.depth.depthMesh.enabled = true;
  options.setAppTitle('Agent Hands');
  options.setAppDescription(
    'A pair of agent hands that gesture as the agent speaks. Enter a Gemini key to talk to it.'
  );
  options.xrButton.showEnterSimulatorButton = true;

  const demo = new AgentHandsDemo();
  window.agentHandsDemo = demo;
  xb.add(demo);
  xb.init(options);
}

document.addEventListener('DOMContentLoaded', start);
