import * as THREE from 'three';
import * as xb from 'xrblocks';
import {Speech} from './speech.js';
import {createStage} from './stage.js';

const MINT = '#62f6ce';
const GOLD = '#ffba61';
const DWELL_MS = 850;
const STAGE_DISTANCE_M = 1.55;
const PANEL_WIDTH_M = 1.46;
const VIEWPORT_FILL = 0.84;
const PHRASE = '"Make that the same colour as this."';
const PRACTICE = 'Hover over the lamp until the ring fills. No click needed.';
const VOICE =
  'Point to the object to change on "that" and the colour to copy on "this".';
const LISTENING = 'LISTENING   /   Read this aloud:';
const voiceSetup = new URLSearchParams(location.search).has('live');

function text(value, fontSize, color = '#f8f8ff') {
  return new xb.UIText({
    text: value,
    style: {fontSize, color, textAlign: 'center', width: '100%'},
  });
}

// UIButton.onClick has no source. Keep the initiating ray for the session.
class CommandButton extends xb.UIButton {
  constructor(label, activate) {
    super({
      label,
      style: {
        width: 370,
        height: 74,
        borderRadius: 37,
        fontSize: 32,
        fontWeight: 'bold',
        backgroundColor: MINT,
        color: '#11172b',
      },
    });
    this.activate = activate;
  }

  onObjectSelectEnd(event) {
    super.onObjectSelectEnd(event);
    if (event.completed && !this.disabled)
      this.activate(event.source.controller);
  }
}

class PointingDemo extends xb.Script {
  static dependencies = {
    user: xb.User,
    sound: xb.CoreSound,
    camera: THREE.Camera,
  };
  history = new xb.PointingHistory();
  viewSize = new THREE.Vector2();

  init({user, sound, camera}) {
    this.user = user;
    this.sound = sound;
    this.camera = camera;
    this.position.z = -STAGE_DISTANCE_M;
    this.add(new xb.PlaceInFront());
    this.stations = createStage(this);
    // The simulator mouse ray starts at screen centre, even before a move.
    this.listeners = new AbortController();
    const events = {signal: this.listeners.signal};
    window.addEventListener(
      'pointermove',
      () => (this.mouseActive = true),
      events
    );
    document.addEventListener(
      'pointerleave',
      () => (this.mouseActive = false),
      events
    );
    window.addEventListener(
      'pagehide',
      () => this.speech?.stop('Microphone off.'),
      events
    );
    this.configured = voiceSetup && !!options.ai.gemini.apiKey;
    this.mode = text('', 27, MINT);
    this.title = text('', 55);
    this.hint = text('', 37);
    this.readout = text('', 32, '#c0c9e4');
    this.mic = new CommandButton('Gemini Transcribe', (source) =>
      this.toggleMic(source)
    );
    this.mic.name = 'Microphone';
    this.resetButton = new CommandButton('Reset colours', () => {
      for (const s of this.stations) s.color.copy(s.original);
      this.reset();
    });
    this.resetButton.name = 'Reset colours';
    this.resetButton.style.backgroundColor = '#e0dcff';
    const panel = new xb.UICard({
      size: {width: PANEL_WIDTH_M},
      appearance: 'none',
      anchorY: 'bottom',
      style: {
        alignItems: 'center',
        gap: 17,
        padding: 30,
        borderRadius: 40,
        backgroundColor: '#161c32',
      },
      children: [
        this.mode,
        this.title,
        this.hint,
        this.readout,
        new xb.UIPanel({
          style: {flexDirection: 'row', justifyContent: 'center', gap: 18},
          children: [this.mic, this.resetButton],
        }),
      ],
    });
    panel.position.y = 0.16;
    this.add(panel);
    this.reset();
  }

  reset() {
    this.history.clear();
    this.first = this.second = this.hover = undefined;
    this.title.text = this.speech ? PHRASE : 'Match colours by pointing';
    if (!this.speech) {
      this.source = undefined;
      this.mode.text = this.configured
        ? 'GEMINI TRANSCRIBE   /   MIC OFF'
        : 'PRACTICE   /   NO MIC';
      this.mic.label = this.configured ? 'Start mic' : 'Set up voice';
      this.hint.text = this.configured
        ? 'Start mic to send each phrase to Google. No camera.'
        : PRACTICE;
    } else {
      this.speech.reset();
      this.mode.text = LISTENING;
      this.hint.text = VOICE;
    }
  }

  async toggleMic(source) {
    if (this.speech) {
      this.speech.stop('Microphone off.');
      return;
    }
    if (!this.configured) {
      if (xb.core.renderer.xr.isPresenting) {
        this.hint.text = 'Set up voice before entering XR.';
        return;
      }
      const url = new URL(location.href);
      url.searchParams.set('live', '1');
      location.assign(url);
      return;
    }
    if (
      !(xb.ai.model instanceof xb.Gemini) ||
      !xb.ai.isAvailable() ||
      !xb.AudioListener.isSupported() ||
      this.sound.isAudioEnabled()
    ) {
      this.hint.text = 'Gemini or the microphone is unavailable.';
      return;
    }
    this.reset();
    this.source = source;
    this.mic.label = 'Cancel';
    this.mode.text = 'GEMINI TRANSCRIBE   /   STARTING';
    this.hint.text = 'Allow microphone access to use Gemini Transcribe.';
    const session = new Speech(
      xb.ai.model.ai,
      this.sound,
      (mode, message) => {
        if (this.speech !== session) return;
        if (mode === 'MIC OFF') {
          this.speech = undefined;
          this.reset();
          this.mic.disabled = this.starting;
        } else {
          this.mode.text =
            mode === 'LISTENING'
              ? LISTENING
              : `GEMINI TRANSCRIBE   /   ${mode}`;
          if (mode === 'RECORDING') {
            this.first = this.second = undefined;
            this.hint.text = VOICE;
          }
        }
        if (message) this.hint.text = message;
      },
      (origin, {thatStart, thatEnd, thisStart, thisEnd}) => {
        const first = this.resolve(origin + thatStart, origin + thatEnd);
        const second = this.resolve(origin + thisStart, origin + thisEnd);
        if (!first) return 'Point steadily at the object to change on "that".';
        if (!second) return 'Point steadily at the colour to copy on "this".';
        if (first === second)
          return 'Point at different objects on "that" and "this".';
        this.copyColor(first, second);
      }
    );
    this.speech = session;
    this.starting = true;
    await this.sound.audioListener.startCapture({
      onAudioData: (buffer) => session.audio(buffer),
    });
    this.starting = false;
    this.mic.disabled = false;
    if (this.speech !== session) {
      this.sound.disableAudio();
    } else if (!this.sound.isAudioEnabled()) {
      session.stop('Microphone unavailable. Check browser permissions.');
    } else {
      this.mic.label = 'Stop mic';
      this.reset();
    }
  }

  resolve(start, end) {
    const hit = this.history.resolve(start, end);
    return this.stations.find((s) => s.target === hit.object);
  }

  copyColor(first, second) {
    this.first = first;
    this.second = second;
    first.color.copy(second.color);
    this.hint.text = `${first.name} now matches ${second.name}.`;
  }

  practice(hover, now) {
    if (this.second) {
      if (!hover) this.reset();
      return 0;
    }
    if (hover !== this.hover) {
      this.hover = hover;
      this.since = now;
    }
    if (!hover || hover === this.first) return 0;
    const progress = Math.min(1, (now - this.since) / DWELL_MS);
    if (progress < 1 || this.resolve(now - DWELL_MS, now) !== hover)
      return progress;
    if (!this.first) {
      this.first = hover;
      const example = hover === this.stations[1] ? 'knot' : 'vase';
      this.hint.text = `Hover over the ${example} to copy its colour to the ${hover.name.toLowerCase()}.`;
    } else {
      this.copyColor(this.first, hover);
    }
    return 0;
  }

  update() {
    if (xb.core.simulatorRunning) {
      const width = this.camera.getViewSize(STAGE_DISTANCE_M, this.viewSize).x;
      this.scale.setScalar(
        Math.min(1, (width * VIEWPORT_FILL) / PANEL_WIDTH_M)
      );
    }
    const now = performance.now();
    let hover, hit;
    for (const [i, controller] of this.user.controllers.entries()) {
      if (this.source && this.source !== controller) continue;
      if (controller instanceof xb.MouseController && !this.mouseActive)
        continue;
      hit = this.user.getRayIntersection(i);
      hover = this.stations.find((s) => s.target === hit?.object);
      if (hover) {
        if (!this.configured) this.source = controller;
        break;
      }
    }
    // Freeze the phrase's history so a slow response can't age it out.
    if (this.source && !this.speech?.pending)
      this.history.record(now, hover ? hit : null);
    const progress = this.configured ? 0 : this.practice(hover, now);
    if (!this.configured && !hover && this.source) {
      this.history.clear();
      this.source = undefined;
    }
    for (const s of this.stations) {
      const selected =
        s === this.first ? GOLD : s === this.second ? MINT : undefined;
      s.rim.material.emissive.set(
        selected ?? (s === hover ? '#ffffff' : '#656988')
      );
      s.label.style.color = selected ?? (s === hover ? '#ffffff' : '#c0c9e4');
      const ring = s.progress.geometry;
      ring.setDrawRange(
        0,
        s === hover ? Math.floor(ring.index.count * progress) : 0
      );
    }
    this.readout.text = `Change: ${this.first?.name ?? '-'}     /     Colour from: ${this.second?.name ?? '-'}     /     Pointing: ${hover?.name ?? '-'}`;
  }

  onXRSessionStarted() {
    this.scale.setScalar(1);
    this.speech?.stop('Microphone off.');
    this.reset();
  }

  onXRSessionEnded() {
    this.speech?.stop('Microphone off.');
    this.reset();
  }

  dispose() {
    this.listeners.abort();
    this.speech?.stop('Microphone off.');
    this.history.clear();
    this.traverse((object) => {
      if (object.isMesh) {
        object.geometry.dispose();
        object.material.dispose();
      }
    });
    super.dispose();
  }
}

const options = new xb.Options().enableHands().enableReticles();
if (voiceSetup) {
  options.enableAI();
  options.ai.promptForApiKey = true;
}
options.setAppTitle('Colour by pointing');
options.camera.fov = 48;
options.simulator.environments = [
  {
    name: 'Studio',
    manifestPath: 'data:application/json,%7B%22objects%22%3A%5B%5D%7D',
  },
];
options.simulator.instructions.overlayEnabled = false;
xb.add(new PointingDemo());
await xb.init(options);
