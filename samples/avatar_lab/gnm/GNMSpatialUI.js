import * as THREE from 'three';
import * as xb from 'xrblocks';

import {getLocalPreset, listLocalPresets, parsePreset} from './GNMPresets.js';

const CHIPS_PER_PAGE = 8;
const SELECTED_BLUE = '#4f8ce0';
const SELECTED_HOVER_BLUE = '#6ba3ed';

// Apply the same scale and offset to all cards in `card()`.
//
// The cards were laid out large enough that the two upper ones topped out ~22 cm
// above eye level, which reads as looming rather than at hand. Scaling and
// dropping them relative to the user's eye height puts every top edge at or
// below eye level.
const CARD_SCALE = 0.85;
const CARD_Y_OFFSET = -0.1;
// UICard divides its metric size by `pixelSize` to get the layout box, so
// scaling the two together leaves the pixel layout — every font size, gap and
// wrap point — byte-identical, and changes only how large the card renders.
// Scaling size alone would instead shrink the box under fixed-pixel text and
// overflow it.
const DEFAULT_PIXEL_SIZE = 0.001;

function prettify(name) {
  return name
    .replace(/_/g, ' ')
    .replace(/^./, (character) => character.toUpperCase());
}

/** Spatial controls for the GNM head. */
export class GNMSpatialUI {
  constructor(scene) {
    this.scene = scene;
    this.model = scene.model;
    this.samplers = scene.samplers;
    this.genderWeights = [1, 1];
    this.ethnicityWeights = [1, 1, 1, 1];
    this.chipPage = 0;
    this.chips = [];
    this.toggles = [];
    this.modeButtons = [];
    this.recipeButtons = {gender: [], ethnicity: []};
    this.lastStates = new Map();
  }

  build() {
    this.buildSampleCard();
    this.buildMotionCard();
    this.buildViewCard();
    this.highlightRecipe();
    this.renderChipPage();
  }

  setStatus(text) {
    if (this.statusText) this.statusText.text = text || ' ';
  }

  card(name, sizeX, sizeY = 'auto', x, y, z, rotationY) {
    const card = new xb.UICard({
      size: {
        width: sizeX * CARD_SCALE,
        height: typeof sizeY === 'number' ? sizeY * CARD_SCALE : sizeY,
      },
      pixelSize: DEFAULT_PIXEL_SIZE * CARD_SCALE,
      manipulation: {
        actions: {translate: {faceCamera: true}},
        handle: {action: 'translate'},
      },
      edge: true,
    });
    card.name = name;
    card.position.set(x, y + CARD_Y_OFFSET, z);
    card.quaternion.setFromEuler(new THREE.Euler(0, rotationY, 0));
    (this.scene.stage ?? this.scene).add(card);
    return card;
  }

  header(parent, icon, title) {
    const row = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      },
      children: [
        new xb.UIIcon({
          icon,
          style: {width: 26, height: 26, color: '#ffffff'},
        }),
        new xb.UIText({
          text: title,
          style: {fontSize: 30, fontWeight: 'bold'},
        }),
      ],
    });
    parent.add(row);
  }

  sectionLabel(parent, label) {
    parent.add(
      new xb.UIText({
        text: label,
      })
    );
  }

  row(parent, {gap = 10} = {}) {
    const row = new xb.UIPanel({
      style: {
        width: '100%',
        flexDirection: 'row',
        gap,
        alignItems: 'center',
      },
    });
    parent.add(row);
    return row;
  }

  button(parent, label, {onClick}) {
    const button = new xb.UIButton({
      label,
      onClick,
      style: {
        flexGrow: 1,
        ':hover': {color: xb.ui.theme.colors.text},
      },
    });
    parent.add(button);
    return {
      button,
      setToggled(toggled) {
        button.style.backgroundColor = toggled ? SELECTED_BLUE : undefined;
        button.style.color = toggled ? '#ffffff' : undefined;
        button.style[':hover'] = toggled
          ? {backgroundColor: SELECTED_HOVER_BLUE, color: '#ffffff'}
          : {color: xb.ui.theme.colors.text};
      },
      setLabel(value) {
        button.label = value;
      },
    };
  }

  buildSampleCard() {
    const card = this.card('GNMSample', 0.6, 'auto', -0.62, -0.18, -0.46, 0.6);
    this.header(card, 'face', 'GNM Sample');
    this.sectionLabel(card, 'IDENTITY');

    const genderRow = this.row(card);
    this.recipeButtons.gender = [
      ['Female', 0],
      ['Male', 1],
      ['Mix', -1],
    ].map(([label, index]) =>
      this.button(genderRow, label, {
        onClick: () => this.pickGender(index),
      })
    );

    const ethnicityRow = this.row(card, {gap: 8});
    this.recipeButtons.ethnicity = [
      ['Mid-East', 0],
      ['Asian', 1],
      ['White', 2],
      ['Black', 3],
      ['Mix', -1],
    ].map(([label, index]) =>
      this.button(ethnicityRow, label, {
        onClick: () => this.pickEthnicity(index),
      })
    );

    const identityActions = this.row(card);
    this.button(identityActions, 'New face', {
      onClick: () => this.sampleIdentity(),
    });
    this.button(identityActions, 'Template', {
      onClick: () => {
        this.model.resetIdentity();
        this.scene.onModelChanged?.();
        this.scene._emitStatus('template (mean) face');
      },
    });

    this.sectionLabel(card, 'EXPRESSION');
    const classes = this.samplers.expressionClasses;
    for (let rowIndex = 0; rowIndex < CHIPS_PER_PAGE / 4; rowIndex++) {
      const chipRow = this.row(card, {gap: 8});
      for (let column = 0; column < 4; column++) {
        const chip = this.button(chipRow, ' ', {
          onClick: () => {
            if (chip.classIndex === undefined || chip.classIndex < 0) return;
            this.scene.sampleExpression(chip.classIndex, 0.9);
            this.scene._emitStatus(
              `expression: ${classes[chip.classIndex].replace(/_/g, ' ')}`
            );
          },
        });
        this.chips.push(chip);
      }
    }

    const pageCount = Math.ceil(classes.length / CHIPS_PER_PAGE);
    const pager = this.row(card);
    this.button(pager, '<', {
      onClick: () => {
        this.chipPage = (this.chipPage + pageCount - 1) % pageCount;
        this.renderChipPage();
      },
    });
    this.pageText = new xb.UIText({
      text: ' ',
      style: {
        textAlign: 'center',
        flexGrow: 1,
      },
    });
    pager.add(this.pageText);
    this.button(pager, '>', {
      onClick: () => {
        this.chipPage = (this.chipPage + 1) % pageCount;
        this.renderChipPage();
      },
    });

    const expressionActions = this.row(card);
    this.button(expressionActions, 'Random blend', {
      onClick: () => {
        this.scene.sampleRandomExpression(0.9);
        this.scene._emitStatus('random expression blend');
      },
    });
    this.button(expressionActions, 'Neutral', {
      onClick: () => {
        this.model.resetExpression();
        this.scene.onModelChanged?.();
        this.scene._emitStatus('neutral expression');
      },
    });

    this.statusText = new xb.UIText({
      text: ' ',
      style: {
        textAlign: 'center',
      },
    });
    card.add(this.statusText);
    card.add(new xb.UIExitButton());
  }

  showPresets() {
    if (!this.presetCard) {
      const card = this.card('GNMPresets', 0.5, 'auto', 0, -0.37, -0.62, 0);
      card.rotation.x = -0.5;
      this.presetCard = card;
      this.presetTitle = new xb.UIText({
        text: 'Saved faces',
        style: {fontSize: 22},
      });
      this.presetName = new xb.UIText({
        text: ' ',
        style: {
          width: '100%',
          fontSize: 28,
          fontWeight: 'bold',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
        },
      });
      card.add(this.presetTitle, this.presetName);
      const row = this.row(card);
      this.previousPreset = this.button(row, 'Previous', {
        onClick: () => this.renderPreset(this.presetIndex - 1),
      });
      this.loadPreset = this.button(row, 'Load', {
        onClick: () => this.loadSelectedPreset(),
      });
      this.nextPreset = this.button(row, 'Next', {
        onClick: () => this.renderPreset(this.presetIndex + 1),
      });
      for (const action of [
        this.previousPreset,
        this.loadPreset,
        this.nextPreset,
      ]) {
        action.button.style.fontSize = 20;
        action.button.style[':hover'] = {
          backgroundColor: SELECTED_BLUE,
          color: '#ffffff',
        };
      }
    }
    this.presetCard.visible = true;
    this.presets = listLocalPresets();
    this.renderPreset(0);
  }

  hidePresets() {
    if (this.presetCard) this.presetCard.visible = false;
  }

  renderPreset(index) {
    const count = this.presets.length;
    this.presetIndex = count ? (index + count) % count : 0;
    this.previousPreset.button.disabled = count < 2;
    this.nextPreset.button.disabled = count < 2;
    this.loadPreset.button.disabled = !count;
    this.presetTitle.text = count
      ? `Saved faces ${this.presetIndex + 1} / ${count}`
      : 'Use Save to browser before entering XR.';
    this.presetName.text =
      this.presets[this.presetIndex]?.name ?? 'No saved faces';
  }

  loadSelectedPreset() {
    const {name} = this.presets[this.presetIndex];
    const doc = getLocalPreset(name);
    if (!doc) {
      this.showPresets();
      this.presetTitle.text = 'Saved face no longer available.';
      return;
    }
    let parsed;
    try {
      parsed = parsePreset(doc, this.model.meta);
    } catch (error) {
      this.presetTitle.text = "Can't load saved face";
      this.scene._emitStatus(error.message);
      return;
    }
    if (this.scene.faceFitter?.tracking) this.scene.faceFitter.stopCamera();
    this.scene.applyPreset(parsed.state);
    this.presetTitle.text = 'Loaded face';
    this.scene._emitStatus(`loaded "${name}"`);
  }

  buildMotionCard() {
    const card = this.card('GNMMotion', 0.52, 'auto', 0.62, 0.02, -0.46, -0.6);
    this.header(card, 'animation', 'Motion');

    const scene = this.scene;
    const specifications = [
      [
        'Eyes follow',
        () => scene.eyesFollowCamera,
        (value) => (scene.eyesFollowCamera = value),
      ],
      [
        'Head follow',
        () => scene.headFollowsCamera,
        (value) => (scene.headFollowsCamera = value),
      ],
      ['Tour', () => !!scene.tour, (value) => scene.setExpressionTour(value)],
      ['Morph', () => !!scene.morph, (value) => scene.setIdentityMorph(value)],
      ['Sway', () => scene.idleSway, (value) => (scene.idleSway = value)],
      [
        'Turntable',
        () => scene.turntable,
        (value) => (scene.turntable = value),
      ],
    ];
    for (let index = 0; index < specifications.length; index += 2) {
      const controls = this.row(card);
      for (const [label, getValue, setValue] of specifications.slice(
        index,
        index + 2
      )) {
        const button = this.button(controls, label, {
          onClick: () => {
            setValue(!getValue());
            this.update();
          },
        });
        this.toggles.push({button, getValue});
      }
    }

    const actions = this.row(card);
    this.button(actions, 'Reset pose', {
      onClick: () => {
        this.model.resetPose();
        scene._smoothedRotations.fill(0);
        scene.onModelChanged?.();
      },
    });
    this.button(actions, 'Neutral all', {
      onClick: () => {
        scene.resetToNeutral();
        this.update();
      },
    });
  }

  buildViewCard() {
    const card = this.card('GNMView', 0.52, 'auto', 0.64, -0.42, -0.46, -0.6);
    this.header(card, 'visibility', 'View');

    const scene = this.scene;
    const modeRow = this.row(card, {gap: 8});
    const modes = [
      ['studio', 'Studio'],
      ['clay', 'Clay'],
      ['normals', 'Normals'],
      ['regions', 'Regions'],
    ];
    modes.push(['texture', 'Mona Lisa']);
    for (const [mode, label] of modes) {
      const button = this.button(modeRow, label, {
        onClick: async () => {
          if (mode === 'texture' && !scene.canShowTexture()) {
            button.setLabel('Loading…');
            const loaded = await scene.loadTexture(
              scene.skinTextureUrls,
              'Mona Lisa'
            );
            button.setLabel(label);
            if (!loaded) return;
          }
          scene.setMaterialMode(mode);
          this.update();
        },
      });
      this.modeButtons.push({button, mode});
    }

    const specifications = [
      [
        'Wireframe',
        () => scene.wireframe.visible,
        (value) => scene.setWireframeVisible(value),
      ],
      [
        'Landmarks',
        () => scene.landmarkMesh.visible,
        (value) => scene.setLandmarksVisible(value),
      ],
      [
        'Skeleton',
        () => scene.skeletonGroup.visible,
        (value) => scene.setSkeletonVisible(value),
      ],
      [
        'Anatomy',
        () => !scene.visibleComponents[0],
        (value) => scene.setComponentVisible(0, !value),
      ],
    ];
    for (let index = 0; index < specifications.length; index += 2) {
      const controls = this.row(card);
      for (const [label, getValue, setValue] of specifications.slice(
        index,
        index + 2
      )) {
        const button = this.button(controls, label, {
          onClick: () => {
            setValue(!getValue());
            this.update();
          },
        });
        this.toggles.push({button, getValue});
      }
    }
    this.sectionLabel(card, 'CAMERA');
    const cameraRow = this.row(card, {gap: 8});
    this.cameraButton = this.button(cameraRow, 'Start camera', {
      onClick: async () => {
        const fitter = this.scene.faceFitter;
        if (!fitter) return;
        if (fitter.tracking) {
          fitter.stopCamera();
        } else {
          try {
            await fitter.startCamera();
          } catch (error) {
            console.error('[gnm] camera failed', error);
            this.scene._emitStatus(`camera failed: ${error.message}`);
          }
        }
        this.update();
      },
    });
    this.switchCameraButton = this.button(cameraRow, 'Switch camera', {
      onClick: async () => {
        const fitter = this.scene.faceFitter;
        if (!fitter) return;
        try {
          await fitter.switchCamera();
        } catch (error) {
          console.error('[gnm] switch camera failed', error);
          this.scene._emitStatus(`switch camera failed: ${error.message}`);
        }
        this.update();
      },
    });
    this.fitIdentityButton = this.button(cameraRow, 'Fit identity', {
      onClick: () => {
        const fitter = this.scene.faceFitter;
        if (!fitter) return;
        try {
          fitter.fitIdentityFromCamera();
          this.scene.onModelChanged?.();
        } catch (error) {
          console.error('[gnm] fit identity failed', error);
          this.scene._emitStatus(error.message);
        }
        this.update();
      },
    });
  }

  pickGender(index) {
    this.genderWeights =
      index < 0 ? [1, 1] : [index === 0 ? 1 : 0, index === 1 ? 1 : 0];
    this.highlightRecipe();
    this.sampleIdentity();
  }

  pickEthnicity(index) {
    this.ethnicityWeights =
      index < 0 ? [1, 1, 1, 1] : [0, 1, 2, 3].map((i) => (i === index ? 1 : 0));
    this.highlightRecipe();
    this.sampleIdentity();
  }

  sampleIdentity() {
    this.scene.sampleIdentity(this.genderWeights, this.ethnicityWeights, 0.9);
    this.scene._emitStatus('sampled identity');
  }

  highlightRecipe() {
    const [female, male] = this.genderWeights;
    const genderActive = [
      female === 1 && male === 0,
      male === 1 && female === 0,
      female === male,
    ];
    this.recipeButtons.gender.forEach((button, index) =>
      button.setToggled(genderActive[index])
    );

    const mixed = this.ethnicityWeights.every((weight) => weight === 1);
    this.recipeButtons.ethnicity.forEach((button, index) => {
      const active =
        index === 4 ? mixed : !mixed && this.ethnicityWeights[index] === 1;
      button.setToggled(active);
    });
  }

  renderChipPage() {
    const classes = this.samplers.expressionClasses;
    const pageCount = Math.ceil(classes.length / CHIPS_PER_PAGE);
    this.chips.forEach((chip, index) => {
      const classIndex = this.chipPage * CHIPS_PER_PAGE + index;
      chip.classIndex = classIndex < classes.length ? classIndex : -1;
      chip.setLabel(
        chip.classIndex >= 0 ? prettify(classes[chip.classIndex]) : ' '
      );
      chip.button.disabled = chip.classIndex < 0;
    });
    if (this.pageText) {
      this.pageText.text = `${this.chipPage + 1} / ${pageCount}`;
    }
  }

  update() {
    for (const toggle of this.toggles) {
      const enabled = !!toggle.getValue();
      if (this.lastStates.get(toggle) === enabled) continue;
      this.lastStates.set(toggle, enabled);
      toggle.button.setToggled(enabled);
    }

    const mode = this.scene.materialMode;
    if (this.lastStates.get('mode') !== mode) {
      this.lastStates.set('mode', mode);
      for (const entry of this.modeButtons) {
        entry.button.setToggled(entry.mode === mode);
      }
    }

    if (this.cameraButton) {
      const isTracking = !!this.scene.faceFitter?.tracking;
      if (this.lastStates.get('cameraTracking') !== isTracking) {
        this.lastStates.set('cameraTracking', isTracking);
        this.cameraButton.setLabel(isTracking ? 'Stop camera' : 'Start camera');
        this.cameraButton.setToggled(isTracking);
      }
      if (this.fitIdentityButton) {
        this.fitIdentityButton.button.disabled = !isTracking;
      }
    }
  }
}
