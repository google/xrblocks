/**
 * GNMControls — DOM control panel for the GNM head demo.
 *
 * Provides the full parameter surface of the model: semantic sampling
 * (gender/ethnicity identities, 20 expression classes), grouped PCA sliders
 * for all 253 identity + 383 expression components, joint pose, animation
 * drivers, view options, and save/load of face presets. Styling lives in
 * gnm.css.
 */

import {
  deleteLocalPreset,
  downloadPreset,
  fetchPresetUrl,
  getLocalPreset,
  listLocalPresets,
  parsePreset,
  readPresetFile,
  saveLocalPreset,
  serializePreset,
} from './GNMPresets.js';

const MATERIAL_MODES = [
  ['studio', 'Studio'],
  ['clay', 'Clay'],
  ['normals', 'Normals'],
  ['regions', 'Regions'],
  ['texture', 'Mona Lisa'],
];

const INITIAL_SLIDERS_PER_GROUP = 10;
const PARAM_RANGE = 3;
// Windows wider than this (width / height) show all spatial cards at once.
const SPATIAL_UI_ASPECT = 1.35;

function prettify(name) {
  return name
    .replace(/_region$/, '')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
}

/** Splits ordered PCA names like head_000… into contiguous groups. */
function groupParams(names) {
  const groups = [];
  let current = null;
  names.forEach((name, index) => {
    const key = name.replace(/_?\d+$/, '').replace(/_mean$/, '');
    if (!current || current.key !== key) {
      current = {key, title: prettify(key), start: index, names: []};
      groups.push(current);
    }
    current.names.push(name);
  });
  return groups;
}

function gaussian() {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

/** True for form controls that consume keystrokes (text fields, selects). */
function isFormControl(element) {
  const tag = element?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export class GNMControls {
  /**
   * @param {!GNMHeadModel} model The loaded head model.
   * @param {!GNMSamplers} samplers Semantic identity/expression samplers.
   * @param {!GNMScene} scene The scene being controlled.
   * @param {?GNMFaceFitter=} faceFitter Photo/webcam fitting, if wired up.
   */
  constructor(model, samplers, scene, faceFitter = null) {
    this.model = model;
    this.samplers = samplers;
    this.scene = scene;
    this.faceFitter = faceFitter;
    this._paramInputs = new Map(); // 'identity:12' -> {input, output}
    this._poseInputs = [];
    this._openPage = null;
    scene.onModelChanged = () => this.syncParams();
    scene.onStatus = (text) => this.setStatus(text);
  }

  attach() {
    const meta = this.model.meta;
    this.root = document.createElement('div');
    this.root.id = 'gnm-panel';
    // demo.css styles bare <header> as a fixed, full-width page banner, so the
    // panel chrome uses scoped divs instead of semantic header/footer tags.
    this.root.innerHTML = `
      <div class="gnm-header">
        <div>
          <h1>GNM Head Explorer</h1>
          <p>Generative aNthropometric Model v${meta.gnmVersion}</p>
        </div>
        <button id="gnm-collapse"></button>
      </div>
      <div id="gnm-status"></div>
      <nav id="gnm-tabs"></nav>
      <div id="gnm-pages"></div>
      <div class="gnm-footer">
        ${meta.numVertices.toLocaleString()} vertices ·
        ${(this.model.triangles.length / 3).toLocaleString()} triangles ·
        ${meta.identityDim + meta.expressionDim} parameters<br />
        <span id="gnm-stats"></span><br />
        <a href="https://github.com/google/gnm" target="_blank" rel="noopener">
          google/gnm</a> — research model; see its README for representation
        limitations.<br />
        <a href="https://github.com/google/xrblocks" target="_blank"
          rel="noopener">google/xrblocks</a> — the AI + XR SDK powering this
        demo.
      </div>`;
    document.body.appendChild(this.root);

    // Keep keystrokes typed into panel fields (e.g. the Save "Face name" box)
    // from also driving the simulator: it listens for WASD on `document`, so
    // stopping propagation at the panel — after the field has handled the key —
    // hides those events from it without any SDK change.
    const stopFieldKeys = (event) => {
      if (isFormControl(event.target)) event.stopPropagation();
    };
    for (const type of ['keydown', 'keyup', 'keypress']) {
      this.root.addEventListener(type, stopFieldKeys);
    }

    this.statusElement = this.root.querySelector('#gnm-status');
    this.statsElement = this.root.querySelector('#gnm-stats');
    this.tabsElement = this.root.querySelector('#gnm-tabs');
    this.pagesElement = this.root.querySelector('#gnm-pages');
    const collapseButton = this.root.querySelector('#gnm-collapse');
    const setCollapsed = (isCollapsed) => {
      this.root.classList.toggle('collapsed', isCollapsed);
      collapseButton.textContent = isCollapsed ? '+' : '–';
      collapseButton.title = isCollapsed ? 'Expand panel' : 'Collapse panel';
    };
    collapseButton.addEventListener('click', () =>
      setCollapsed(!this.root.classList.contains('collapsed'))
    );
    // In a wide window all spatial cards are in view, and the open panel would
    // cover two of them. Elsewhere the panel is the easier way in.
    setCollapsed(window.innerWidth > window.innerHeight * SPATIAL_UI_ASPECT);

    this._buildTabs([
      ['Sample', () => this._buildSampleTab()],
      ['Fit', () => this._buildFitTab()],
      ['Identity', () => this._buildParamTab('identity')],
      ['Expression', () => this._buildParamTab('expression')],
      ['Pose', () => this._buildPoseTab()],
      ['Animate', () => this._buildAnimateTab()],
      ['View', () => this._buildViewTab()],
      ['Save', () => this._buildSaveTab()],
    ]);
    this._bindKeyboard();
    this._bindPageDrop();
    this._startStatsLoop();
  }

  // ------------------------------------------------------------------ tabs --

  _buildTabs(tabs) {
    this._pages = [];
    tabs.forEach(([label, build], index) => {
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', () => this._selectTab(index));
      this.tabsElement.appendChild(button);
      const page = document.createElement('div');
      page.className = 'gnm-page';
      this.pagesElement.appendChild(page);
      const entry = {button, page, built: false};
      entry.buildInto = () => {
        if (!entry.built) {
          entry.built = true;
          page.appendChild(build.call(this));
        }
      };
      this._pages.push(entry);
    });
    this._selectTab(0);
  }

  _selectTab(index) {
    this._pages.forEach((entry, i) => {
      const active = i === index;
      entry.button.classList.toggle('active', active);
      entry.page.classList.toggle('active', active);
      if (active) entry.buildInto();
    });
    this._openPage = this._pages[index].page;
    this.syncParams();
  }

  _section(parent, title) {
    const section = document.createElement('section');
    if (title) {
      const heading = document.createElement('h2');
      heading.textContent = title;
      section.appendChild(heading);
    }
    parent.appendChild(section);
    return section;
  }

  _button(parent, label, onClick, className = '') {
    const button = document.createElement('button');
    button.className = `gnm-btn ${className}`;
    button.textContent = label;
    button.addEventListener('click', onClick);
    parent.appendChild(button);
    return button;
  }

  _toggle(parent, label, initial, onChange) {
    const row = document.createElement('label');
    row.className = 'gnm-toggle';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = initial;
    input.addEventListener('change', () => onChange(input.checked));
    row.appendChild(input);
    row.appendChild(document.createTextNode(label));
    parent.appendChild(row);
    return input;
  }

  _slider(parent, label, min, max, step, value, onInput, onReset) {
    const row = document.createElement('div');
    row.className = 'gnm-slider';
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = value;
    const output = document.createElement('output');
    output.textContent = (+value).toFixed(2);
    input.addEventListener('input', () => {
      output.textContent = (+input.value).toFixed(2);
      onInput(+input.value);
    });
    if (onReset) {
      row.title = 'Double-click to reset';
      row.addEventListener('dblclick', () => {
        input.value = onReset();
        output.textContent = (+input.value).toFixed(2);
      });
    }
    row.append(name, input, output);
    parent.appendChild(row);
    return {row, input, output};
  }

  // ---------------------------------------------------------------- sample --

  _buildSampleTab() {
    const fragment = document.createDocumentFragment();
    const identity = this._section(fragment, 'Semantic identity');
    identity.insertAdjacentHTML(
      'beforeend',
      `<div class="gnm-selects">
        <label>Gender <select id="gnm-gender">
          <option value="female">Female</option>
          <option value="male">Male</option>
          <option value="blend">50 / 50</option>
        </select></label>
        <label>Ethnicity <select id="gnm-ethnicity">
          ${this.samplers.ethnicities
            .map((e) => `<option value="${e}">${prettify(e)}</option>`)
            .join('')}
          <option value="blend">Even mix</option>
        </select></label>
      </div>`
    );
    this._sigma = 0.9;
    // Gender and ethnicity apply live (like the slider tabs); changing either
    // re-rolls a new face of that demographic.
    identity
      .querySelector('#gnm-gender')
      .addEventListener('change', () => this._sampleSemanticIdentity(true));
    identity
      .querySelector('#gnm-ethnicity')
      .addEventListener('change', () => this._sampleSemanticIdentity(true));

    // The Variation slider is live too: it reuses the current face's random
    // seed, so dragging exaggerates the same identity instead of re-rolling.
    const sigmaRow = this._slider(
      identity,
      'Variation',
      0,
      1.5,
      0.05,
      0.9,
      (v) => {
        this._sigma = v;
        this._sampleSemanticIdentity(false, false);
      }
    );
    sigmaRow.row.classList.add('wide');
    const identityButtons = document.createElement('div');
    identityButtons.className = 'gnm-btn-row';
    this._button(identityButtons, 'New face', () =>
      this._sampleSemanticIdentity(true)
    );
    this._button(identityButtons, 'Random mix', () => {
      this.scene.sampleRandomIdentity(this._sigma);
      this.setStatus('sampled a random identity mix');
    });
    this._button(identityButtons, 'Template', () => {
      this.model.resetIdentity();
      this.syncParams();
      this.setStatus('template (mean) face');
    });
    identity.appendChild(identityButtons);

    const expression = this._section(fragment, 'Semantic expression');
    const chips = document.createElement('div');
    chips.className = 'gnm-chips';
    this.samplers.expressionClasses.forEach((label, index) => {
      const chip = document.createElement('button');
      chip.className = 'gnm-chip';
      chip.textContent = prettify(label);
      chip.addEventListener('click', () => {
        this.scene.sampleExpression(index, this._sigma);
        this.setStatus(`expression: ${prettify(label).toLowerCase()}`);
      });
      chips.appendChild(chip);
    });
    expression.appendChild(chips);
    const expressionButtons = document.createElement('div');
    expressionButtons.className = 'gnm-btn-row';
    this._button(expressionButtons, 'Random blend', () => {
      this.scene.sampleRandomExpression(this._sigma);
      this.setStatus('random expression blend');
    });
    this._button(expressionButtons, 'Neutral', () => {
      this.model.resetExpression();
      this.syncParams();
      this.setStatus('neutral expression');
    });
    expression.appendChild(expressionButtons);
    return fragment;
  }

  /**
   * Samples an identity from the current gender/ethnicity selection.
   *
   * @param {boolean} reroll - When true, draws a fresh random seed (a new
   *   face). When false, reuses the last seed so only `sigma` changes, letting
   *   the Variation slider morph the same identity smoothly.
   * @param {boolean} [smooth=true] - Whether to blend toward the new shape.
   */
  _sampleSemanticIdentity(reroll, smooth = true) {
    if (reroll || this._identitySeed === undefined) {
      this._identitySeed = (Math.random() * 0x100000000) >>> 0;
    }
    const gender = this.root.querySelector('#gnm-gender').value;
    const ethnicity = this.root.querySelector('#gnm-ethnicity').value;
    const genderWeights =
      gender === 'blend'
        ? [1, 1]
        : this.samplers.genders.map((g) => (g === gender ? 1 : 0));
    const ethnicityWeights =
      ethnicity === 'blend'
        ? [1, 1, 1, 1]
        : this.samplers.ethnicities.map((e) => (e === ethnicity ? 1 : 0));
    // Reseed so the same selection + seed is reproducible; the Variation
    // slider then only changes the latent scale, not the face.
    this.samplers.seed(this._identitySeed);
    this.scene.sampleIdentity(
      genderWeights,
      ethnicityWeights,
      this._sigma,
      smooth
    );
    this.setStatus(
      `sampled ${gender === 'blend' ? 'mixed' : gender} · ` +
        `${ethnicity === 'blend' ? 'mixed' : prettify(ethnicity)}`
    );
  }

  // ------------------------------------------------------------------- fit --

  /**
   * Photo and webcam fitting.
   *
   * The two halves solve different things and are laid out to say so: a photo
   * answers "who is this face", which is solved once and kept, while the webcam
   * answers "what is it doing", re-solved every frame on top of whatever
   * identity is current. Fitting identity from a photo and then driving it from
   * your own webcam is the interesting combination, and needs no extra control.
   */
  _buildFitTab() {
    const fragment = document.createDocumentFragment();
    const fitter = this.faceFitter;

    if (!fitter) {
      const missing = this._section(fragment, 'Fit to a face');
      const note = document.createElement('p');
      note.className = 'gnm-note';
      note.textContent = 'Face fitting is not available in this build.';
      missing.appendChild(note);
      return fragment;
    }

    fitter.onStatus = (text) => this.setStatus(text);
    fitter.onResult = (result) => this._renderFitResult(result);

    // ---- Photo ----------------------------------------------------------
    const photo = this._section(fragment, 'From a photo');
    const hint = document.createElement('p');
    hint.className = 'gnm-note';
    hint.textContent =
      'Drop a portrait anywhere on the page, or pick one below. MediaPipe ' +
      'finds the face; the solver reads 166 skull-fixed landmarks into the ' +
      'first 24 identity components.';
    photo.appendChild(hint);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0];
      fileInput.value = ''; // allow re-picking the same file
      if (file) this.fitImageFile(file);
    });
    photo.appendChild(fileInput);

    this._dropZone = document.createElement('div');
    this._dropZone.className = 'gnm-drop';
    this._dropZone.innerHTML =
      '<strong>Drop a photo here</strong><span>or click to choose a file</span>';
    this._dropZone.addEventListener('click', () => fileInput.click());
    this._bindDropTarget(this._dropZone);
    photo.appendChild(this._dropZone);

    const photoButtons = document.createElement('div');
    photoButtons.className = 'gnm-btn-row';
    this._button(photoButtons, 'Mona Lisa', () =>
      this._runFit(() => fitter.fitSampleImage())
    );
    this._button(photoButtons, 'Reset identity', () => {
      fitter.clearIdentity();
      this.syncParams();
    });
    photo.appendChild(photoButtons);

    // ---- Webcam ---------------------------------------------------------
    const webcam = this._section(fragment, 'From the webcam');
    const webcamHint = document.createElement('p');
    webcamHint.className = 'gnm-note';
    webcamHint.textContent =
      'Expression and head pose are re-solved every frame. Hold a neutral ' +
      'face and fit identity first, or your own face shape reads as a ' +
      'permanent expression.';
    webcam.appendChild(webcamHint);

    const webcamButtons = document.createElement('div');
    webcamButtons.className = 'gnm-btn-row';
    this._cameraButton = this._button(webcamButtons, 'Start webcam', () =>
      this._toggleCamera()
    );
    this._switchCameraButton = this._button(
      webcamButtons,
      'Switch camera',
      () => this._switchCamera()
    );
    this._fitFrameButton = this._button(webcamButtons, 'Fit identity', () => {
      try {
        this.faceFitter.fitIdentityFromCamera();
        this.syncParams();
      } catch (error) {
        this._reportFitError(error);
      }
    });
    this._fitFrameButton.disabled = true;
    webcam.appendChild(webcamButtons);

    // ---- Channels -------------------------------------------------------
    const channels = this._section(fragment, 'What to drive');
    const options = fitter.options;
    this._toggle(
      channels,
      'Fit identity from photos',
      options.fitIdentity,
      (v) => {
        options.fitIdentity = v;
      }
    );
    this._toggle(channels, 'Expression', options.trackExpression, (v) => {
      options.trackExpression = v;
    });
    this._toggle(channels, 'Head pose', options.trackHead, (v) => {
      options.trackHead = v;
    });
    this._toggle(channels, 'Gaze', options.trackGaze, (v) => {
      options.trackGaze = v;
    });
    this._toggle(channels, 'Mirror preview', options.mirrorPreview, (v) => {
      options.mirrorPreview = v;
    });

    // ---- Preview --------------------------------------------------------
    const preview = this._section(fragment, 'What the tracker sees');
    this._fitCanvas = document.createElement('canvas');
    this._fitCanvas.className = 'gnm-fit-preview';
    preview.appendChild(this._fitCanvas);
    fitter.setPreviewCanvas(this._fitCanvas);

    this._fitReadout = document.createElement('pre');
    this._fitReadout.className = 'gnm-readout';
    this._fitReadout.textContent = 'No face fitted yet.';
    preview.appendChild(this._fitReadout);

    const credit = document.createElement('p');
    credit.className = 'gnm-note';
    credit.innerHTML =
      'Sample portrait: <a href="https://commons.wikimedia.org/wiki/File:' +
      'Mona_Lisa,_by_Leonardo_da_Vinci,_from_C2RMF_retouched.jpg" ' +
      'target="_blank" rel="noopener">Mona Lisa (C2RMF retouched scan)</a>, ' +
      'public domain. Solver ported from <a href="https://github.com/' +
      'edualvarado/gnm-webcam-puppet" target="_blank" rel="noopener">' +
      'gnm-webcam-puppet</a>.';
    preview.appendChild(credit);

    return fragment;
  }

  /** Runs an async fit, reporting failure in the status line and readout. */
  async _runFit(action) {
    try {
      await action();
      this.syncParams();
    } catch (error) {
      this._reportFitError(error);
    }
  }

  _reportFitError(error) {
    console.error('[gnm] fit failed', error);
    const message = error?.message ?? String(error);
    this.setStatus(message);
    if (this._fitReadout) this._fitReadout.textContent = message;
  }

  /**
   * Fits a dropped or chosen image file, selecting the Fit tab so the result is
   * visible when the drop landed somewhere else on the page.
   */
  fitImageFile(file) {
    if (!this.faceFitter) return;
    this._selectTabByLabel('Fit');
    this._runFit(() => this.faceFitter.fitImage(file, file.name));
  }

  async _toggleCamera() {
    const fitter = this.faceFitter;
    if (!fitter) return;
    if (fitter.tracking) {
      fitter.stopCamera();
      this._cameraButton.textContent = 'Start webcam';
      this._fitFrameButton.disabled = true;
      this.syncParams();
      return;
    }
    this._cameraButton.disabled = true;
    if (this._switchCameraButton) this._switchCameraButton.disabled = true;
    try {
      await fitter.startCamera();
      this._cameraButton.textContent = 'Stop webcam';
      this._fitFrameButton.disabled = false;
    } catch (error) {
      this._reportFitError(error);
    } finally {
      this._cameraButton.disabled = false;
      if (this._switchCameraButton) this._switchCameraButton.disabled = false;
    }
  }

  async _switchCamera() {
    const fitter = this.faceFitter;
    if (!fitter) return;
    this._cameraButton.disabled = true;
    if (this._switchCameraButton) this._switchCameraButton.disabled = true;
    try {
      await fitter.switchCamera();
      this._cameraButton.textContent = 'Stop webcam';
      this._fitFrameButton.disabled = false;
      this.syncParams();
    } catch (error) {
      this._reportFitError(error);
    } finally {
      this._cameraButton.disabled = false;
      if (this._switchCameraButton) this._switchCameraButton.disabled = false;
    }
  }

  /** Formats a fit or tracked frame into the readout block. */
  _renderFitResult(result) {
    if (!this._fitReadout) return;
    const lines = [];
    if (result.rmsAfter !== undefined) {
      lines.push(
        `identity  ${result.points} pts · ${result.components} comps`,
        `          ${result.rmsBefore.toFixed(2)} → ` +
          `${result.rmsAfter.toFixed(2)} mm · peak ${result.peak.toFixed(2)}`
      );
    }
    if (result.expressionRms !== undefined) {
      lines.push(`expression  ${result.expressionRms.toFixed(2)} mm rms`);
    }
    if (result.headRotation) {
      const r = Array.from(result.headRotation).map((v) => v.toFixed(2));
      lines.push(`head      ${r.join(', ')} rad`);
    }
    const shapes = result.blendshapes;
    if (shapes) {
      const score = (name) => (shapes.get(name) ?? 0).toFixed(2);
      // Reported, not applied: these come from a trained classifier and are far
      // more reliable than eyelid geometry, but nothing maps them onto the GNM
      // expression basis yet.
      lines.push(
        `blink     L ${score('eyeBlinkLeft')}  R ${score('eyeBlinkRight')}`,
        `jaw/smile ${score('jawOpen')}  ` +
          `${score('mouthSmileLeft')} / ${score('mouthSmileRight')}`
      );
    }
    if (result.width) lines.push(`source    ${result.width}×${result.height}`);
    this._fitReadout.textContent = lines.join('\n') || 'Tracking…';
  }

  _selectTabByLabel(label) {
    const index = this._pages?.findIndex(
      (entry) => entry.button.textContent === label
    );
    if (index >= 0) this._selectTab(index);
  }

  /** Wires dragover/drop on one element, without touching the page default. */
  _bindDropTarget(element) {
    const over = (event) => {
      if (!this._hasImageDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      element.classList.add('dragging');
    };
    element.addEventListener('dragover', over);
    element.addEventListener('dragenter', over);
    element.addEventListener('dragleave', () =>
      element.classList.remove('dragging')
    );
    element.addEventListener('drop', (event) => {
      element.classList.remove('dragging');
      if (!this._hasImageDrag(event)) return;
      event.preventDefault();
      // The zone sits inside the body-wide target, so without this a drop on
      // it would be handled twice.
      event.stopPropagation();
      const file = [...event.dataTransfer.files].find((f) =>
        f.type.startsWith('image/')
      );
      if (file) this.fitImageFile(file);
    });
  }

  _hasImageDrag(event) {
    const transfer = event.dataTransfer;
    if (!transfer) return false;
    // During dragover the file list is empty by design; only the types are
    // readable, so both paths have to be checked.
    return (
      [...(transfer.items ?? [])].some(
        (item) => item.kind === 'file' && item.type.startsWith('image/')
      ) ||
      [...(transfer.files ?? [])].some((file) => file.type.startsWith('image/'))
    );
  }

  /**
   * Lets a photo be dropped anywhere on the page, not just on the panel.
   *
   * The 3D canvas fills the window, so requiring a small target would make the
   * feature easy to miss. The default drop behaviour — navigating away to the
   * dropped file — is suppressed for images only.
   */
  _bindPageDrop() {
    this._bindDropTarget(document.body);
  }

  // ---------------------------------------------------------------- params --

  _buildParamTab(kind) {
    const fragment = document.createDocumentFragment();
    const names =
      kind === 'identity'
        ? this.model.meta.identityNames
        : this.model.meta.expressionNames;
    for (const group of groupParams(names)) {
      const section = this._section(
        fragment,
        `${group.title} (${group.names.length})`
      );
      const buttons = document.createElement('div');
      buttons.className = 'gnm-btn-row';
      this._button(buttons, 'Randomize', () => {
        for (let i = 0; i < group.names.length; ++i) {
          this._setParam(kind, group.start + i, gaussian());
        }
        this.syncParams();
      });
      this._button(buttons, 'Zero', () => {
        for (let i = 0; i < group.names.length; ++i) {
          this._setParam(kind, group.start + i, 0);
        }
        this.syncParams();
      });
      section.appendChild(buttons);
      const list = document.createElement('div');
      section.appendChild(list);
      const buildRows = (from, to) => {
        for (let i = from; i < to; ++i) {
          const index = group.start + i;
          const suffix = group.names[i].match(/(\d+|mean)$/)?.[1] ?? `${i}`;
          const {input, output} = this._slider(
            list,
            suffix,
            -PARAM_RANGE,
            PARAM_RANGE,
            0.01,
            this._getParam(kind, index),
            (value) => {
              this._setParam(kind, index, value);
              this.scene.setPulse(kind, index);
            },
            () => {
              this._setParam(kind, index, 0);
              return 0;
            }
          );
          this._paramInputs.set(`${kind}:${index}`, {input, output});
        }
      };
      const initial = Math.min(INITIAL_SLIDERS_PER_GROUP, group.names.length);
      buildRows(0, initial);
      if (group.names.length > initial) {
        const more = this._button(
          section,
          `Show all ${group.names.length}`,
          () => {
            buildRows(initial, group.names.length);
            more.remove();
            this.syncParams();
          },
          'ghost'
        );
      }
    }
    return fragment;
  }

  _getParam(kind, index) {
    return kind === 'identity'
      ? this.model.identity[index]
      : this.model.expression[index];
  }

  _setParam(kind, index, value) {
    if (kind === 'identity') this.model.setIdentityParam(index, value);
    else this.model.setExpressionParam(index, value);
  }

  // ------------------------------------------------------------------ pose --

  _buildPoseTab() {
    const fragment = document.createDocumentFragment();
    const tracking = this._section(fragment, 'Tracking');
    this._eyesToggle = this._toggle(
      tracking,
      'Eyes follow camera',
      this.scene.eyesFollowCamera,
      (checked) => {
        this.scene.eyesFollowCamera = checked;
        this._updatePoseDisabled();
      }
    );
    this._headToggle = this._toggle(
      tracking,
      'Head follows camera',
      this.scene.headFollowsCamera,
      (checked) => {
        this.scene.headFollowsCamera = checked;
        this._updatePoseDisabled();
      }
    );

    const jointSpecs = [
      [0, 'Neck', 0.5],
      [1, 'Head', 0.6],
      [2, 'Left eye', 0.6],
      [3, 'Right eye', 0.6],
    ];
    const axes = ['pitch (x)', 'yaw (y)', 'roll (z)'];
    for (const [joint, label, range] of jointSpecs) {
      const section = this._section(fragment, label);
      for (let axis = 0; axis < 3; ++axis) {
        if (joint >= 2 && axis === 2) continue; // eye roll is not meaningful
        const {input, output} = this._slider(
          section,
          axes[axis],
          -range,
          range,
          0.01,
          this.model.rotations[joint * 3 + axis],
          (value) => {
            const o = joint * 3;
            const r = this.model.rotations;
            const next = [r[o], r[o + 1], r[o + 2]];
            next[axis] = value;
            this.model.setJointRotation(joint, ...next);
            this.scene._smoothedRotations.set(next, o);
          }
        );
        this._poseInputs.push({joint, axis, input, output});
      }
    }
    const translation = this._section(fragment, 'Translation (m)');
    ['x', 'y', 'z'].forEach((axis, index) => {
      const {input, output} = this._slider(
        translation,
        axis,
        -0.25,
        0.25,
        0.005,
        this.model.translation[index],
        (value) => {
          const t = this.model.translation;
          const next = [t[0], t[1], t[2]];
          next[index] = value;
          this.model.setTranslation(...next);
        }
      );
      this._poseInputs.push({translationAxis: index, input, output});
    });
    const buttons = document.createElement('div');
    buttons.className = 'gnm-btn-row';
    this._button(buttons, 'Reset pose', () => {
      this.model.resetPose();
      this.scene._smoothedRotations.fill(0);
      this.syncParams();
    });
    fragment.appendChild(buttons);
    this._updatePoseDisabled();
    return fragment;
  }

  _updatePoseDisabled() {
    for (const entry of this._poseInputs) {
      if (entry.translationAxis !== undefined) continue;
      const trackedEyes = this.scene.eyesFollowCamera && entry.joint >= 2;
      const trackedHead = this.scene.headFollowsCamera && entry.joint === 1;
      const sway = this.scene.idleSway && entry.joint === 0;
      entry.input.disabled = trackedEyes || trackedHead || sway;
    }
  }

  // --------------------------------------------------------------- animate --

  _buildAnimateTab() {
    const fragment = document.createDocumentFragment();
    const drivers = this._section(fragment, 'Drivers');
    this._animToggles = {
      tour: this._toggle(
        drivers,
        'Expression tour (20 classes)',
        false,
        (checked) => this.scene.setExpressionTour(checked)
      ),
      morph: this._toggle(
        drivers,
        'Identity morph (random walk)',
        false,
        (checked) => this.scene.setIdentityMorph(checked)
      ),
      pulse: this._toggle(
        drivers,
        'Pulse last-touched slider ±2.3',
        false,
        (checked) => this.scene.setPulseEnabled(checked)
      ),
      sway: this._toggle(drivers, 'Idle neck sway', false, (checked) => {
        this.scene.idleSway = checked;
        this._updatePoseDisabled();
      }),
      turntable: this._toggle(drivers, 'Turntable', false, (checked) => {
        this.scene.turntable = checked;
      }),
    };
    const speed = this._section(fragment, 'Speed');
    this._slider(speed, 'Rate', 0.25, 2.5, 0.05, 1, (value) => {
      this.scene.animationSpeed = value;
    });
    const hint = document.createElement('p');
    hint.className = 'gnm-hint';
    hint.textContent =
      'Tip: touch any Identity/Expression slider first, then enable Pulse ' +
      'to see what that PCA component does.';
    fragment.appendChild(hint);
    return fragment;
  }

  // ------------------------------------------------------------------ view --

  _buildViewTab() {
    const fragment = document.createDocumentFragment();
    const material = this._section(fragment, 'Material');
    const modes = document.createElement('div');
    modes.className = 'gnm-btn-row';
    this._materialButtons = MATERIAL_MODES.map(([mode, label]) => {
      const button = this._button(
        modes,
        label,
        () => this.setMaterialMode(mode),
        mode === this.scene.materialMode ? 'active' : ''
      );
      button.dataset.mode = mode;
      return button;
    });
    material.appendChild(modes);

    const overlays = this._section(fragment, 'Overlays');
    this._wireToggle = this._toggle(overlays, 'Quad wireframe', false, (c) =>
      this.scene.setWireframeVisible(c)
    );
    this._landmarkToggle = this._toggle(
      overlays,
      '68 facial landmarks',
      false,
      (c) => this.scene.setLandmarksVisible(c)
    );
    this._skeletonToggle = this._toggle(
      overlays,
      'Skeleton (neck → head → eyes)',
      false,
      (c) => this.scene.setSkeletonVisible(c)
    );

    const components = this._section(fragment, 'Mesh components');
    this._componentToggles = this.model.meta.componentNames.map((name, index) =>
      this._toggle(components, prettify(name), true, (checked) =>
        this.scene.setComponentVisible(index, checked)
      )
    );

    const exportSection = this._section(fragment, 'Export');
    const buttons = document.createElement('div');
    buttons.className = 'gnm-btn-row';
    this._button(buttons, 'Download OBJ', () => {
      const blob = new Blob([this.scene.exportOBJ()], {type: 'text/plain'});
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'gnm_head.obj';
      link.click();
      URL.revokeObjectURL(link.href);
      this.setStatus('exported gnm_head.obj');
    });
    exportSection.appendChild(buttons);
    return fragment;
  }

  async setMaterialMode(mode) {
    // The UV sidecar and the texture are a few megabytes between them, so they
    // are fetched the first time someone asks for the mode, not at startup.
    if (mode === 'texture' && !this.scene.canShowTexture()) {
      const button = this._materialButtons?.find(
        (candidate) => candidate.dataset.mode === 'texture'
      );
      const label = button?.textContent;
      if (button) {
        button.textContent = 'Loading…';
        button.classList.add('busy');
      }
      this.setStatus('Loading the Mona Lisa texture…');
      const loaded = await this.scene.loadTexture(
        this.scene.skinTextureUrls,
        'Mona Lisa'
      );
      if (button) {
        button.textContent = label;
        button.classList.remove('busy');
      }
      if (!loaded) return;
    }
    this.scene.setMaterialMode(mode);
    this._materialButtons?.forEach((button) =>
      button.classList.toggle('active', button.dataset.mode === mode)
    );
  }

  // ------------------------------------------------------------ save/load --

  _buildSaveTab() {
    const fragment = document.createDocumentFragment();

    // Save the current face.
    const save = this._section(fragment, 'Save current face');
    this._presetNameInput = document.createElement('input');
    this._presetNameInput.type = 'text';
    this._presetNameInput.className = 'gnm-text-input';
    this._presetNameInput.placeholder = 'Face name';
    this._presetNameInput.maxLength = 60;
    save.appendChild(this._presetNameInput);
    const saveButtons = document.createElement('div');
    saveButtons.className = 'gnm-btn-row';
    this._button(saveButtons, 'Save to browser', () => this._savePresetLocal());
    this._button(saveButtons, 'Download file', () => this._downloadPreset());
    save.appendChild(saveButtons);

    // Presets kept in this browser (localStorage).
    const stored = this._section(fragment, 'Saved in this browser');
    this._presetListEl = document.createElement('div');
    this._presetListEl.className = 'gnm-preset-list';
    stored.appendChild(this._presetListEl);

    // Import from a file or a URL.
    const importSec = this._section(fragment, 'Import');
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,.gnmhead.json,application/json';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', () => {
      this._importFromFile(fileInput.files[0]);
      fileInput.value = ''; // allow re-importing the same file
    });
    importSec.appendChild(fileInput);
    const fileRow = document.createElement('div');
    fileRow.className = 'gnm-btn-row';
    this._button(fileRow, 'Import from file', () => fileInput.click());
    importSec.appendChild(fileRow);

    this._presetUrlInput = document.createElement('input');
    this._presetUrlInput.type = 'text';
    this._presetUrlInput.className = 'gnm-text-input';
    this._presetUrlInput.placeholder = 'https://…/head.gnmhead.json';
    importSec.appendChild(this._presetUrlInput);
    const urlRow = document.createElement('div');
    urlRow.className = 'gnm-btn-row';
    this._button(urlRow, 'Load from URL', () =>
      this._importFromUrl(this._presetUrlInput.value.trim())
    );
    importSec.appendChild(urlRow);

    this._refreshPresetList();
    return fragment;
  }

  /** A unique default name so quick saves don't silently overwrite. */
  _defaultPresetName() {
    const existing = new Set(listLocalPresets().map((p) => p.name));
    let n = existing.size + 1;
    let name = `Face ${n}`;
    while (existing.has(name)) name = `Face ${++n}`;
    return name;
  }

  _currentPresetDoc() {
    const name =
      this._presetNameInput.value.trim() || this._defaultPresetName();
    return serializePreset(this.scene.capturePreset(), this.model.meta, name);
  }

  _savePresetLocal() {
    const doc = this._currentPresetDoc();
    saveLocalPreset(doc);
    this._presetNameInput.value = '';
    this._refreshPresetList();
    this.setStatus(`saved "${doc.name}" to browser`);
  }

  _downloadPreset() {
    const doc = this._currentPresetDoc();
    downloadPreset(doc);
    this.setStatus(`downloaded "${doc.name}"`);
  }

  _refreshPresetList() {
    const list = this._presetListEl;
    if (!list) return;
    list.innerHTML = '';
    const presets = listLocalPresets();
    if (presets.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'gnm-hint';
      empty.textContent = 'No saved faces yet.';
      list.appendChild(empty);
      return;
    }
    for (const {name, savedAt} of presets) {
      const row = document.createElement('div');
      row.className = 'gnm-preset-row';
      const label = document.createElement('span');
      label.className = 'gnm-preset-name';
      label.textContent = name;
      if (savedAt) label.title = new Date(savedAt).toLocaleString();
      row.appendChild(label);
      const actions = document.createElement('div');
      actions.className = 'gnm-btn-row';
      this._button(actions, 'Load', () => this._loadLocalPreset(name));
      this._button(
        actions,
        'Delete',
        () => this._deleteLocalPreset(name),
        'danger'
      );
      row.appendChild(actions);
      list.appendChild(row);
    }
  }

  _loadLocalPreset(name) {
    const doc = getLocalPreset(name);
    if (doc) this._applyPresetDoc(doc);
  }

  _deleteLocalPreset(name) {
    deleteLocalPreset(name);
    this._refreshPresetList();
    this.setStatus(`deleted "${name}"`);
  }

  async _importFromFile(file) {
    if (!file) return;
    try {
      this._applyPresetDoc(await readPresetFile(file));
    } catch (error) {
      this.setStatus(`import failed: ${error.message}`);
    }
  }

  async _importFromUrl(url) {
    if (!url) return;
    this.setStatus('loading face…');
    try {
      this._applyPresetDoc(await fetchPresetUrl(url));
    } catch (error) {
      this.setStatus(`URL load failed: ${error.message}`);
    }
  }

  /** Validates and applies a parsed preset document to the scene. */
  _applyPresetDoc(doc) {
    let parsed;
    try {
      parsed = parsePreset(doc, this.model.meta);
    } catch (error) {
      this.setStatus(`can't load: ${error.message}`);
      return;
    }
    this.scene.applyPreset(parsed.state, true);
    this.setStatus(`loaded "${parsed.name}"`);
  }

  // ------------------------------------------------------------------ sync --

  /**
   * Reflects model parameter values into the sliders of the open tab. The other
   * tabs catch up when they are opened.
   */
  syncParams() {
    for (const [key, {input, output}] of this._paramInputs) {
      if (!this._openPage?.contains(input)) continue;
      const [kind, index] = key.split(':');
      const value = this._getParam(kind, +index);
      input.value = value;
      output.textContent = value.toFixed(2);
    }
    for (const entry of this._poseInputs) {
      if (!this._openPage?.contains(entry.input)) continue;
      const value =
        entry.translationAxis !== undefined
          ? this.model.translation[entry.translationAxis]
          : this.model.rotations[entry.joint * 3 + entry.axis];
      entry.input.value = value;
      entry.output.textContent = value.toFixed(2);
    }
  }

  setStatus(text) {
    if (this.statusElement) this.statusElement.textContent = text;
  }

  _startStatsLoop() {
    let frames = 0;
    let last = performance.now();
    const tick = () => {
      frames++;
      const now = performance.now();
      if (now - last >= 500) {
        const fps = (frames * 1000) / (now - last);
        this.statsElement.textContent =
          `${fps.toFixed(0)} fps · mesh update ` +
          `${this.scene.lastComputeMs.toFixed(1)} ms`;
        frames = 0;
        last = now;
        // Keep sliders live while animation drivers run.
        if (
          this.scene.tour ||
          this.scene.morph ||
          this.scene.pulseEnabled ||
          this.scene._idFade ||
          this.scene._exprFade
        ) {
          this.syncParams();
        }
        // Reflect state changed from the spatial (XR) panels.
        this._syncViewFromScene();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Mirrors scene state into checkboxes/buttons built by this panel. */
  _syncViewFromScene() {
    const scene = this.scene;
    if (this._wireToggle) this._wireToggle.checked = scene.wireframe.visible;
    if (this._landmarkToggle) {
      this._landmarkToggle.checked = scene.landmarkMesh.visible;
    }
    if (this._skeletonToggle) {
      this._skeletonToggle.checked = scene.skeletonGroup.visible;
    }
    this._componentToggles?.forEach((toggle, index) => {
      toggle.checked = scene.visibleComponents[index];
    });
    this._materialButtons?.forEach((button) =>
      button.classList.toggle(
        'active',
        button.dataset.mode === scene.materialMode
      )
    );
    if (this._animToggles) {
      this._animToggles.tour.checked = !!scene.tour;
      this._animToggles.morph.checked = !!scene.morph;
      this._animToggles.pulse.checked = scene.pulseEnabled;
      this._animToggles.sway.checked = scene.idleSway;
      this._animToggles.turntable.checked = scene.turntable;
    }
    if (this._eyesToggle && this._headToggle) {
      const changed =
        this._eyesToggle.checked !== scene.eyesFollowCamera ||
        this._headToggle.checked !== scene.headFollowsCamera;
      this._eyesToggle.checked = scene.eyesFollowCamera;
      this._headToggle.checked = scene.headFollowsCamera;
      if (changed) this._updatePoseDisabled();
    }
    if (this._cameraButton && this.faceFitter) {
      this._cameraButton.textContent = this.faceFitter.tracking
        ? 'Stop webcam'
        : 'Start webcam';
    }
    if (this._fitFrameButton && this.faceFitter) {
      this._fitFrameButton.disabled = !this.faceFitter.tracking;
    }
  }

  _bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      switch (event.key.toLowerCase()) {
        case 'r':
          this.scene.sampleRandomIdentity(this._sigma ?? 0.9);
          this.setStatus('random identity (R)');
          break;
        case 'e':
          this.scene.sampleRandomExpression(this._sigma ?? 0.9);
          this.setStatus('random expression (E)');
          break;
        case 'n':
          this.scene.resetToNeutral();
          this.syncParams();
          this.setStatus('neutral (N)');
          break;
        case 't':
          this.scene.setExpressionTour(!this.scene.tour);
          break;
        case 'g':
          this.scene.turntable = !this.scene.turntable;
          break;
        default:
          return;
      }
    });
  }
}
