import * as THREE from 'three';
import * as xb from 'xrblocks';
import {
  AutoRigPipeline,
  NanoBanana3DGenerator,
  createSyntheticMultiViewSheet,
  disposeReconstructionWorker,
  rgbaBufferToDataUrl,
} from 'xrblocks/addons/generative3d/index.js';

const PRESET_PROMPTS = [
  'a ceramic dragon figurine with four distinct legs, spread outstretched wings, extended neck, and uncurled tail',
  'a cute chibi humanoid Android robot character wearing round glasses in a neutral standing A-pose',
  'a chunky carved wooden treasure chest with riveted brass bands and a padlock',
  'a cute chunky sculpted golden cartoon lion figurine sitting upright with a chestnut mane',
  'a retro enamel camping lantern with brass handle',
];

const OFFLINE_SHAPES = [
  {shape: 'ceramic-vase', label: 'sculpted ceramic vase (offline sample)'},
  {shape: 'torus', label: 'striped glaze ring (offline sample)'},
  {shape: 'sphere', label: 'calibrated color sphere (offline sample)'},
];

const BUTTON_STYLES = {
  speak: {bg: '#2563eb', hover: '#3b82f6'},
  edit: {bg: '#7c3aed', hover: '#8b5cf6'},
  rig: {bg: '#059669', hover: '#10b981'},
  active: {bg: '#dc2626', hover: '#ef4444'},
};

function setButtonStyle(button, label, icon, tone, disabled = false) {
  button.label = label;
  button.icon = icon;
  button.disabled = disabled;
  button.style.backgroundColor = tone.bg;
  button.style[':hover'] = {backgroundColor: tone.hover};
}

/**
 * Voice-driven Nano Banana 3 -> 3D mesh generation, iterative editing, and
 * online auto-rigging & animation demo built with XR Blocks Spatial UI.
 *
 * Speak an object to create a UV-baked 3D mesh off the main thread, tap Edit
 * to iteratively modify it by voice, or tap Auto-Rig to estimate a 3D skeleton,
 * compute geodesic-Laplacian skin weights, and animate it live in Three.js.
 */
export class NanoBanana3DDemo extends xb.Script {
  static dependencies = {
    ai: xb.AI,
    interaction: xb.Interaction,
    sound: xb.CoreSound,
    user: xb.User,
  };

  generator = new NanoBanana3DGenerator();
  autoRigger = new AutoRigPipeline();
  recognizer = null;
  listening = false;
  pendingTranscript = '';
  currentResult = null;
  rigSession = null;
  rigClipNames = [];
  rigClipIndex = 0;
  rigPlaying = true;
  xrayVisible = false;
  activeController = null;
  busy = false;
  disposed = false;
  voiceIntent = 'create';
  generationMode = 'two-pass';
  presetIndex = 0;
  offlineIndex = 0;
  hasKey = false;
  offlineMode = false;
  sheetVisible = false;
  progressFloor = 0;
  progressTarget = 0;
  phaseStartMs = 0;
  phaseCap = 0.38;
  turntableAngle = 0;
  lights = [];
  placeholderTexture = null;

  async init({ai, interaction, sound, user}) {
    this.disposed = false;
    this.ai = ai;
    this.interaction = interaction;

    const params = new URLSearchParams(window.location.search);
    this.offlineMode = params.has('demo');
    this.sheetVisible = params.has('debug');
    if (params.get('mode') === 'single-pass') {
      this.generationMode = 'single-pass';
    }

    this.setupLighting();
    this.buildSpatialUI(user.height);
    this.buildModelStage(user.height);
    this.bindSpeechRecognizer(sound?.speechRecognizer ?? null);

    this.hasKey = (await ai?.hasApiKey?.()) ?? false;
    if (this.disposed) return;

    if (this.offlineMode) {
      this.sampleButton.label = 'Demo';
      const demoParam = params.get('demo');
      const shape =
        demoParam === 'torus' || demoParam === 'sphere'
          ? demoParam
          : 'ceramic-vase';
      void this.runOfflinePreview(shape);
      return;
    }

    if (this.hasKey) {
      this.setStatus(
        'Ready · Tap Speak to create a 3D object, or tap Sample.',
        0
      );
    } else {
      this.sampleButton.label = 'Demo';
      this.setStatus(
        'No Gemini API key · Tap Demo to preview local 4-angle worker baking.',
        0
      );
    }
  }

  setupLighting() {
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0x3b4252, 1.35);
    const key = new THREE.DirectionalLight(0xfff8ee, 1.65);
    key.position.set(1.4, 2.2, 1.8);
    const rim = new THREE.DirectionalLight(0xa5c8ff, 0.75);
    rim.position.set(-1.6, 1.1, -1.5);
    this.lights = [hemi, key, rim];
    this.add(...this.lights);
  }

  buildSpatialUI(userHeight) {
    this.placeholderTexture = new THREE.DataTexture(
      new Uint8Array([24, 28, 36, 255]),
      1,
      1,
      THREE.RGBAFormat
    );
    this.placeholderTexture.colorSpace = THREE.SRGBColorSpace;
    this.placeholderTexture.needsUpdate = true;

    this.promptText = new xb.UIText({
      text: 'Say an object, e.g. "a ceramic dragon figurine"',
      style: {fontSize: 18, lineHeight: 1.35, color: '#f3f4f6'},
    });
    this.statusText = new xb.UIText({
      text: 'Starting...',
      style: {
        fontSize: 15,
        lineHeight: 1.35,
        color: '#cbd5e1',
        whiteSpace: 'pre-line',
      },
    });
    this.progressBar = new xb.UIProgress({
      ariaLabel: '3D generation progress',
      value: 0,
      style: {height: 8, borderRadius: 4},
    });

    this.speakButton = new xb.UIButton({
      label: 'Speak',
      icon: 'mic',
      style: {
        flexGrow: 1,
        backgroundColor: BUTTON_STYLES.speak.bg,
        color: '#ffffff',
        ':hover': {backgroundColor: BUTTON_STYLES.speak.hover},
      },
      onClick: () => this.onVoiceButtonClick('create'),
    });
    this.editButton = new xb.UIButton({
      label: 'Edit',
      icon: 'edit',
      disabled: true,
      style: {
        flexGrow: 1,
        backgroundColor: BUTTON_STYLES.edit.bg,
        color: '#ffffff',
        ':hover': {backgroundColor: BUTTON_STYLES.edit.hover},
      },
      onClick: () => this.onVoiceButtonClick('edit'),
    });
    this.rigButton = new xb.UIButton({
      label: 'Auto-Rig',
      icon: 'accessibility_new',
      disabled: true,
      style: {
        flexGrow: 1,
        backgroundColor: BUTTON_STYLES.rig.bg,
        color: '#ffffff',
        ':hover': {backgroundColor: BUTTON_STYLES.rig.hover},
      },
      onClick: () => this.onAutoRigClick(),
    });
    this.sampleButton = new xb.UIButton({
      label: 'Sample',
      icon: 'flare',
      style: {flexGrow: 1},
      onClick: () => this.onSampleClick(),
    });
    this.sheetButton = new xb.UIButton({
      label: this.sheetVisible ? 'Hide Sheet' : 'Sheet',
      icon: 'image',
      disabled: true,
      style: {flexGrow: 1},
      onClick: () => this.toggleSheetPreview(),
    });
    this.clearButton = new xb.UIButton({
      label: 'Clear',
      icon: 'delete',
      disabled: true,
      onClick: () => this.clearObject(),
    });

    this.clipButton = new xb.UIButton({
      label: 'Clip: Walk',
      icon: 'directions_run',
      style: {flexGrow: 1},
      onClick: () => this.cycleRigClip(),
    });
    this.playPauseButton = new xb.UIButton({
      label: 'Pause',
      icon: 'pause',
      style: {flexGrow: 1},
      onClick: () => this.toggleRigPlayback(),
    });
    this.xrayButton = new xb.UIButton({
      label: 'X-Ray',
      icon: 'skeleton',
      style: {flexGrow: 1},
      onClick: () => this.toggleXRayOverlay(),
    });

    const rowStyle = {
      width: '100%',
      flexDirection: 'row',
      gap: 8,
      alignItems: 'center',
    };

    this.rigControlsRow = new xb.UIPanel({
      style: {...rowStyle, display: 'none'},
      children: [this.clipButton, this.playPauseButton, this.xrayButton],
    });

    this.sheetImage = new xb.UIImage({
      src: this.placeholderTexture,
      ariaLabel: 'Nano Banana 3 four-angle texture, depth, and normal sheet',
      style: {width: '100%', height: 320, borderRadius: 10},
    });
    this.sheetPreviewPanel = new xb.UIPanel({
      appearance: 'raised',
      style: {display: 'none', flexDirection: 'column', gap: 8, padding: 12},
      children: [
        new xb.UIText({
          text: 'Rows: Albedo · Depth · Normals  |  Cols: Front · Right · Back · Left',
          style: {fontSize: 13, color: '#cbd5e1', textAlign: 'center'},
        }),
        this.sheetImage,
      ],
    });

    this.card = new xb.UICard({
      size: {width: 0.56, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {flexDirection: 'column', gap: 12, padding: 20},
      children: [
        new xb.UIText({
          text: '3D Object Generation with Nano Banana',
          style: {fontSize: 22, fontWeight: 'bold', lineHeight: 1.25},
        }),
        new xb.UIText({
          text: 'Voice-driven 4-angle 3D generation, editing & auto-rigging',
          style: {fontSize: 15, opacity: 0.78},
        }),
        new xb.UIPanel({
          appearance: 'raised',
          style: {flexDirection: 'column', gap: 8, padding: 14},
          children: [this.promptText, this.statusText, this.progressBar],
        }),
        new xb.UIPanel({
          style: rowStyle,
          children: [this.speakButton, this.editButton, this.rigButton],
        }),
        this.rigControlsRow,
        new xb.UIPanel({
          style: rowStyle,
          children: [this.sampleButton, this.sheetButton, this.clearButton],
        }),
        this.sheetPreviewPanel,
        new xb.UIExitButton(),
      ],
    });
    this.card.name = 'NanoBanana3DControlCard';
    this.card.position.set(0.36, userHeight - 0.04, -1.05);
    this.card.rotation.y = -0.26;
    this.add(this.card);
  }

  buildModelStage(userHeight) {
    this.viewer = new xb.ModelViewer({
      origin: 'bottom-center',
      manipulation: true,
      occlusion: false,
    });
    this.viewer.name = 'NanoBanana3DViewer';
    this.viewer.position.set(-0.22, userHeight - 0.34, -0.95);
    this.add(this.viewer);
  }

  canEditCurrent() {
    return Boolean(
      this.hasKey &&
        this.currentResult &&
        (this.currentResult.albedoDataUrl || this.currentResult.sheetDataUrl)
    );
  }

  canRigCurrent() {
    return Boolean(this.hasKey && this.currentResult?.mesh);
  }

  update() {
    const dt = Math.min(xb.getDeltaTime?.() || 1 / 60, 0.05);
    if (this.busy && this.phaseStartMs > 0) {
      const elapsedS = (performance.now() - this.phaseStartMs) / 1000;
      const span = Math.max(0, this.phaseCap - this.progressFloor);
      this.progressTarget = Math.max(
        this.progressFloor,
        this.progressFloor + span * (1 - Math.exp(-elapsedS / 10))
      );
    }
    const cur = this.progressBar.value;
    if (Math.abs(this.progressTarget - cur) > 0.002) {
      this.progressBar.value =
        cur + (this.progressTarget - cur) * Math.min(1, dt * 8);
    }
    if (this.rigSession && this.rigPlaying) {
      this.rigSession.update(dt);
    }
    const activeTarget =
      this.rigSession?.rig.rootGroup ?? this.currentResult?.mesh;
    if (activeTarget && !this.interaction?.isManipulating(this.viewer)) {
      this.turntableAngle += dt * 0.35;
      activeTarget.rotation.y = this.turntableAngle;
    }
  }

  setStatus(message, progress, phaseCap = null) {
    if (this.disposed) return;
    this.statusText.text = message;
    if (typeof progress === 'number') {
      this.progressFloor = progress;
      this.progressTarget = progress;
      if (progress === 0 || progress === 1) this.progressBar.value = progress;
    }
    if (typeof phaseCap === 'number') {
      this.phaseStartMs = performance.now();
      this.phaseCap = phaseCap;
    } else if (progress === 0 || progress === 1) {
      this.phaseStartMs = 0;
    }
  }

  bindSpeechRecognizer(recognizer) {
    this.recognizer = recognizer;
    if (!recognizer) return;
    this.onSpeechResult = (event) => {
      if (this.disposed || !this.listening) return;
      const text = (event.transcript ?? '').trim();
      if (!text) return;
      this.pendingTranscript = text;
      this.promptText.text =
        this.voiceIntent === 'edit' ? `Edit: "${text}"` : `"${text}"`;
      if (event.isFinal) this.finishSpeech(text);
    };
    this.onSpeechEnd = () => {
      if (this.disposed || !this.listening) return;
      this.finishSpeech(this.pendingTranscript.trim());
    };
    this.onSpeechError = (event) => {
      if (this.disposed || !this.listening) return;
      this.listening = false;
      this.pendingTranscript = '';
      this.resetButtons();
      if (event.error === 'aborted') return;
      const message =
        event.error === 'no-speech'
          ? 'No speech detected. Tap Speak and try again.'
          : event.error === 'not-allowed'
            ? 'Microphone permission denied. Allow the mic and retry.'
            : `Voice recognition error (${event.error || 'unknown'}).`;
      this.setStatus(message, 0);
    };
    recognizer.addEventListener('result', this.onSpeechResult);
    recognizer.addEventListener('end', this.onSpeechEnd);
    recognizer.addEventListener('error', this.onSpeechError);
  }

  finishSpeech(transcript) {
    this.listening = false;
    this.pendingTranscript = '';
    this.resetButtons();
    if (!transcript) return;
    const isEdit = this.voiceIntent === 'edit';
    if (isEdit && !this.canEditCurrent()) {
      this.setStatus('No object to edit. Tap Speak to create one.', 0);
      return;
    }
    this.promptText.text = isEdit ? `Edit: "${transcript}"` : `"${transcript}"`;
    void (isEdit
      ? this.editCurrentObject(transcript)
      : this.generateFromPrompt(transcript));
  }

  stopListening(cancel = false) {
    if (!this.listening) return;
    if (cancel) {
      this.listening = false;
      this.pendingTranscript = '';
      this.resetButtons();
    }
    this.recognizer?.stop();
  }

  resetButtons() {
    setButtonStyle(this.speakButton, 'Speak', 'mic', BUTTON_STYLES.speak);
    setButtonStyle(
      this.editButton,
      'Edit',
      'edit',
      BUTTON_STYLES.edit,
      !this.canEditCurrent()
    );
    setButtonStyle(
      this.rigButton,
      this.rigSession ? 'Unrig' : 'Auto-Rig',
      this.rigSession ? 'undo' : 'accessibility_new',
      BUTTON_STYLES.rig,
      !this.canRigCurrent()
    );
    this.sampleButton.disabled = false;
  }

  onVoiceButtonClick(intent) {
    if (this.disposed) return;
    if (this.busy) {
      this.cancelActive();
      return;
    }
    if (this.listening) {
      this.stopListening();
      return;
    }
    if (!this.hasKey) {
      this.setStatus(
        'Enter a Gemini API key for voice creation/editing, or tap Demo.',
        0
      );
      return;
    }
    if (intent === 'edit' && !this.canEditCurrent()) {
      this.setStatus('Generate an object first before editing it.', 0);
      return;
    }
    if (!this.recognizer?.recognition) {
      this.setStatus(
        'Speech recognition requires Chrome. Tap Sample to try a preset.',
        0
      );
      return;
    }
    this.voiceIntent = intent;
    this.pendingTranscript = '';
    this.listening = true;
    const isEdit = intent === 'edit';
    const target = isEdit ? this.editButton : this.speakButton;
    const other = isEdit ? this.speakButton : this.editButton;
    setButtonStyle(target, 'Stop', 'stop', BUTTON_STYLES.active);
    other.disabled = true;
    this.rigButton.disabled = true;
    this.sampleButton.disabled = true;
    this.setStatus(
      isEdit
        ? 'Listening... say how to change the object, then pause or tap Stop.'
        : 'Listening... speak an object, then pause or tap Stop.',
      0.05
    );
    this.recognizer.start();
  }

  onAutoRigClick() {
    if (this.disposed || this.busy) return;
    this.stopListening(true);
    if (this.rigSession) {
      this.unrigCurrentObject();
      return;
    }
    if (!this.canRigCurrent()) {
      this.setStatus(
        'Generate a 3D character with a Gemini API key first to auto-rig it.',
        0
      );
      return;
    }
    void this.autoRigCurrentObject();
  }

  onSampleClick() {
    if (this.disposed || this.busy) return;
    this.stopListening(true);
    if (this.offlineMode || !this.hasKey) {
      const entry = OFFLINE_SHAPES[this.offlineIndex++ % OFFLINE_SHAPES.length];
      void this.runOfflinePreview(entry.shape, entry.label);
      return;
    }
    const prompt = PRESET_PROMPTS[this.presetIndex++ % PRESET_PROMPTS.length];
    this.promptText.text = `"${prompt}"`;
    void this.generateFromPrompt(prompt);
  }

  cancelActive() {
    if (!this.activeController) return;
    this.activeController.abort();
    this.busy = false;
    this.phaseStartMs = 0;
    this.activeController = null;
    this.resetButtons();
    this.setStatus('Cancelled. Tap Speak, Edit, or Sample to continue.', 0);
  }

  handleProgress({stage, progress, message}) {
    const cap =
      stage === 'generating' || stage === 'editing'
        ? 0.39
        : stage === 'generating-maps'
          ? 0.73
          : stage === 'discovering'
            ? 0.32
            : stage === 'regressing'
              ? 0.68
              : null;
    if (cap === null) this.phaseStartMs = 0;
    this.setStatus(message, progress, cap);
  }

  async runJob(initialStatus, task, onDone) {
    if (this.disposed || this.busy) return;
    this.busy = true;
    const controller = new AbortController();
    this.activeController = controller;
    setButtonStyle(this.speakButton, 'Cancel', 'close', BUTTON_STYLES.active);
    this.editButton.disabled = true;
    this.rigButton.disabled = true;
    this.sampleButton.disabled = true;
    this.setStatus(initialStatus, 0.08, 0.36);

    try {
      const output = await task(controller.signal);
      if (this.disposed || controller.signal.aborted) {
        output.dispose?.();
        output.result?.dispose?.();
        return;
      }
      onDone(output);
    } catch (error) {
      if (this.disposed || error?.name === 'AbortError') return;
      console.error('[nano_banana_3d]', error);
      this.setStatus(
        error instanceof Error && error.message
          ? error.message
          : 'Operation failed. Check your Gemini key and connection.',
        0
      );
    } finally {
      if (this.activeController === controller) {
        this.busy = false;
        this.phaseStartMs = 0;
        this.activeController = null;
        this.resetButtons();
      }
    }
  }

  generateFromPrompt(prompt) {
    return this.runJob(
      'Step 1/2: Generating 4-angle texture with Nano Banana 3...',
      async (signal) => ({
        result: await this.generator.generate(this.ai, prompt, {
          mode: this.generationMode,
          signal,
          onProgress: (p) => this.handleProgress(p),
        }),
      }),
      ({result}) => {
        this.presentResult(result, result.sheetDataUrl);
        this.showDoneSummary(result, false);
      }
    );
  }

  editCurrentObject(editInstruction) {
    if (!this.canEditCurrent()) return;
    const previous = this.currentResult;
    return this.runJob(
      'Step 1/2: Applying edit across all 4 angles...',
      async (signal) => ({
        result: await this.generator.edit(this.ai, previous, editInstruction, {
          mode: previous.mode,
          signal,
          onProgress: (p) => this.handleProgress(p),
        }),
      }),
      ({result}) => {
        const count = Math.max(1, result.history.length - 1);
        this.promptText.text = `Edit #${count}: "${editInstruction}"`;
        this.presentResult(result, result.sheetDataUrl);
        this.showDoneSummary(result, true);
      }
    );
  }

  autoRigCurrentObject() {
    if (!this.canRigCurrent()) return;
    const sourceResult = this.currentResult;
    // Reset turntable rotation on source mesh so multi-view capture aligns to canonical +Z front.
    const prevAngle = sourceResult.mesh.rotation.y;
    sourceResult.mesh.rotation.y = 0;
    sourceResult.mesh.updateMatrixWorld(true);

    const activeRenderer = xb.core?.renderer;
    const webglRenderer = activeRenderer?.isWebGLRenderer
      ? activeRenderer
      : null;

    return this.runJob(
      'Analyzing 3D character for online auto-rigging...',
      async (signal) => {
        const rigSession = await this.autoRigger.rig(
          this.ai,
          sourceResult.mesh,
          {
            renderer: webglRenderer,
            generatedResult: sourceResult,
            topology: 'auto',
            signal,
            onProgress: (p) => this.handleProgress(p),
          }
        );
        return {
          rigSession,
          dispose: () => rigSession.dispose(),
        };
      },
      ({rigSession}) => {
        sourceResult.mesh.rotation.y = prevAngle;
        this.presentRigSession(rigSession);
      }
    );
  }

  presentRigSession(rigSession) {
    this.disposeRigSession();
    this.rigSession = rigSession;
    this.rigClipNames = [
      ...rigSession.animations.clips.map((c) => c.name),
      'Bind',
    ];
    this.rigClipIndex = 0;
    this.rigPlaying = true;
    this.xrayVisible = false;

    const defaultClip = rigSession.animations.defaultClipName;
    rigSession.playClip(defaultClip, 0);
    rigSession.rig.rootGroup.rotation.y = this.turntableAngle;

    const pivot = new THREE.Group();
    pivot.add(rigSession.rig.rootGroup);
    this.viewer.setContent(pivot);

    this.clipButton.label = `Clip: ${defaultClip}`;
    this.playPauseButton.label = 'Pause';
    this.playPauseButton.icon = 'pause';
    this.xrayButton.label = 'X-Ray';
    this.rigControlsRow.style.display = 'flex';
    this.resetButtons();

    const bones = rigSession.rig.bones.length;
    const skinMs = Math.round(rigSession.rig.diagnostics.skinningMs);
    const topo =
      rigSession.skeletonData.topology_type ?? rigSession.rig.topologyMode;
    this.setStatus(
      `Rigged (${topo}) · ${bones} bones · skin ${skinMs} ms\nSwitch clips, toggle X-Ray skeleton, or grab to inspect.`,
      1
    );
  }

  unrigCurrentObject() {
    if (!this.rigSession) return;
    this.disposeRigSession();
    if (this.currentResult?.mesh) {
      this.currentResult.mesh.rotation.y = this.turntableAngle;
      const pivot = new THREE.Group();
      pivot.add(this.currentResult.mesh);
      this.viewer.setContent(pivot);
    }
    this.resetButtons();
    this.setStatus('Restored static mesh. Tap Auto-Rig to re-rig.', 1);
  }

  cycleRigClip() {
    if (!this.rigSession || this.rigClipNames.length === 0) return;
    this.rigClipIndex = (this.rigClipIndex + 1) % this.rigClipNames.length;
    const nextName = this.rigClipNames[this.rigClipIndex];
    this.clipButton.label = `Clip: ${nextName}`;
    if (nextName === 'Bind') {
      this.rigSession.resetToBindPose();
    } else {
      this.rigSession.playClip(nextName, 0.25);
      this.rigPlaying = true;
      this.playPauseButton.label = 'Pause';
      this.playPauseButton.icon = 'pause';
    }
  }

  toggleRigPlayback() {
    if (!this.rigSession) return;
    this.rigPlaying = !this.rigPlaying;
    this.playPauseButton.label = this.rigPlaying ? 'Pause' : 'Play';
    this.playPauseButton.icon = this.rigPlaying ? 'pause' : 'play_arrow';
  }

  toggleXRayOverlay() {
    if (!this.rigSession?.xrayOverlay) return;
    this.xrayVisible = !this.xrayVisible;
    this.rigSession.xrayOverlay.group.visible = this.xrayVisible;
    if (this.xrayVisible) this.rigSession.xrayOverlay.update();
    this.xrayButton.label = this.xrayVisible ? 'Hide X-Ray' : 'X-Ray';
  }

  disposeRigSession() {
    if (this.rigSession) {
      this.rigSession.dispose();
      this.rigSession = null;
    }
    this.rigClipNames = [];
    this.rigClipIndex = 0;
    this.rigPlaying = true;
    this.xrayVisible = false;
    if (this.rigControlsRow) {
      this.rigControlsRow.style.display = 'none';
    }
  }

  runOfflinePreview(shape = 'ceramic-vase', label = null) {
    this.promptText.text =
      label ??
      OFFLINE_SHAPES.find((s) => s.shape === shape)?.label ??
      `${shape} (offline sample)`;
    return this.runJob(
      'Rendering synthetic 4-angle sheet...',
      async (signal) => {
        this.phaseStartMs = 0;
        const sheet = createSyntheticMultiViewSheet({shape, tileSize: 256});
        const result = await this.generator.reconstructFromRgba(sheet, {
          signal,
          onProgress: (p) => this.handleProgress(p),
        });
        return {result, sheetUrl: rgbaBufferToDataUrl(sheet)};
      },
      ({result, sheetUrl}) => {
        this.presentResult(result, sheetUrl);
        const trisK = (result.stats.triangles / 1000).toFixed(1);
        const meshMs = Math.round(result.stats.totalReconstructMs);
        this.setStatus(
          `Offline preview · ${trisK}k tris · ${result.stats.atlasSize}px atlas · worker ${meshMs} ms\nGrab the object to move, rotate, or scale.`,
          1
        );
      }
    );
  }

  showDoneSummary(result, wasEdit) {
    const genS = (result.generationMs / 1000).toFixed(1);
    const meshMs = Math.round(result.stats.totalReconstructMs);
    const trisK = (result.stats.triangles / 1000).toFixed(1);
    this.setStatus(
      `${wasEdit ? 'Updated' : 'Done'} · ${trisK}k tris · ${result.stats.atlasSize}px atlas · NB3 ${genS}s + worker ${meshMs} ms\nTap Auto-Rig to animate, Edit to refine, or grab to inspect.`,
      1
    );
  }

  presentResult(result, sheetUrl) {
    this.disposeRigSession();
    this.currentResult?.dispose();
    this.currentResult = result;
    this.turntableAngle = 0;
    const pivot = new THREE.Group();
    pivot.add(result.mesh);
    this.viewer.setContent(pivot);
    this.clearButton.disabled = false;
    this.editButton.disabled = !this.canEditCurrent();
    this.rigButton.disabled = !this.canRigCurrent();
    if (sheetUrl) {
      this.sheetImage.src = sheetUrl;
      this.sheetButton.disabled = false;
      this.sheetPreviewPanel.style.display = this.sheetVisible
        ? 'flex'
        : 'none';
    }
  }

  toggleSheetPreview() {
    this.sheetVisible = !this.sheetVisible;
    this.sheetButton.label = this.sheetVisible ? 'Hide Sheet' : 'Sheet';
    this.sheetPreviewPanel.style.display =
      this.sheetVisible && this.currentResult ? 'flex' : 'none';
  }

  clearObject() {
    if (this.disposed) return;
    if (this.busy) this.cancelActive();
    this.disposeRigSession();
    this.currentResult?.dispose();
    this.currentResult = null;
    this.viewer.setContent(new THREE.Group());
    this.clearButton.disabled = true;
    this.editButton.disabled = true;
    this.rigButton.disabled = true;
    this.sheetButton.disabled = true;
    this.sheetPreviewPanel.style.display = 'none';
    this.promptText.text = 'Say an object, e.g. "a ceramic dragon figurine"';
    this.setStatus('Cleared. Tap Speak or Sample to create a new object.', 0);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.activeController?.abort();
    this.activeController = null;
    this.stopListening(true);
    if (this.recognizer) {
      this.recognizer.removeEventListener('result', this.onSpeechResult);
      this.recognizer.removeEventListener('end', this.onSpeechEnd);
      this.recognizer.removeEventListener('error', this.onSpeechError);
      this.recognizer = null;
    }
    this.disposeRigSession();
    this.currentResult?.dispose();
    this.currentResult = null;
    this.placeholderTexture?.dispose();
    this.placeholderTexture = null;
    disposeReconstructionWorker();
    for (const light of this.lights) {
      light.removeFromParent();
      light.dispose();
    }
    this.lights = [];
    super.dispose();
  }
}
