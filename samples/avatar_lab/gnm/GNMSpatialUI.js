import * as xb from 'xrblocks';

import {getLocalPreset, listLocalPresets, parsePreset} from './GNMPresets.js';

const CHIPS_PER_PAGE = 8;

// The palette of the Spatial UI sample (samples/spatial_ui/ui): quiet buttons
// on a dark card, and a light one where something is selected. Captions are
// lighter than there, so that they stay readable at a distance.
const TEXT = '#e1e2e8';
const SUBTITLE_TEXT = '#c4c6cc';
const MUTED_TEXT = '#bcbec5';
const BUTTON_LOOK = {
  backgroundColor: 'rgba(225, 226, 232, 0.06)',
  color: TEXT,
  ':hover': {backgroundColor: 'rgba(225, 226, 232, 0.12)'},
  ':active': {backgroundColor: 'rgba(225, 226, 232, 0.18)'},
};
// Darker than the theme's ink, which washes out in thin strokes on white.
const SELECTED_LOOK = {
  backgroundColor: '#e1e2e8',
  color: '#202124',
  ':hover': {backgroundColor: '#f0f1f5'},
  ':active': {backgroundColor: '#d0d2da'},
};

// Apply the same scale and offset to all cards in `card()`.
//
// UICard divides its metric size by `pixelSize` to get the layout box, so
// scaling the two together leaves the pixel layout (every font size, gap and
// wrap point) byte-identical, and changes only how large the card renders.
const CARD_SCALE = 0.9;
const DEFAULT_PIXEL_SIZE = 0.001;
// The cards stand on both sides of the head, turned toward the viewer, and far
// enough back that all of them are in view without turning around. Each side is
// centered a little below the eyes, which is where reading is comfortable.
const CARD_X = 0.6;
const CARD_Z = -0.94;
const CARD_TURN = 0.48;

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

  card(name, width, x, y) {
    const card = new xb.UICard({
      size: {width: width * CARD_SCALE, height: 'auto'},
      pixelSize: DEFAULT_PIXEL_SIZE * CARD_SCALE,
      manipulation: {
        actions: {translate: {faceCamera: true}},
        handle: {action: 'translate'},
      },
      edge: true,
      style: {justifyContent: 'flex-start', gap: 20},
    });
    card.name = name;
    card.position.set(x, y, CARD_Z);
    card.rotation.y = -Math.sign(x) * CARD_TURN;
    (this.scene.stage ?? this.scene).add(card);
    return card;
  }

  header(parent, icon, title, subtitle) {
    const iconBox = new xb.UIPanel({
      style: {
        width: 48,
        height: 48,
        justifyContent: 'center',
        alignItems: 'center',
        flexShrink: 0,
      },
      children: [
        new xb.UIIcon({icon, style: {width: 30, height: 30, color: TEXT}}),
      ],
    });
    const titles = new xb.UIPanel({
      style: {flexGrow: 1, flexDirection: 'column', alignItems: 'flex-start'},
      children: [
        new xb.UIText({
          text: title,
          style: {fontSize: 24, lineHeight: '32px', color: TEXT},
        }),
        new xb.UIText({
          text: subtitle,
          style: {fontSize: 15, lineHeight: '20px', color: SUBTITLE_TEXT},
        }),
      ],
    });
    parent.add(
      this.panel('row', {gap: 8, alignItems: 'center'}, iconBox, titles)
    );
  }

  panel(flexDirection, style, ...children) {
    return new xb.UIPanel({
      style: {width: '100%', flexDirection, flexShrink: 0, ...style},
      children,
    });
  }

  /** Adds a caption with a group of controls below it, and returns the group. */
  section(parent, label) {
    const group = this.panel('column', {gap: 10});
    if (label) {
      group.add(
        new xb.UIText({
          text: label,
          style: {fontSize: 14, lineHeight: '20px', color: MUTED_TEXT},
        })
      );
    }
    parent.add(group);
    return group;
  }

  /** Wraps a UIButton with the two states used here. */
  button(options, style, look = BUTTON_LOOK) {
    const button = new xb.UIButton({
      ...options,
      style: {
        flexGrow: 1,
        flexBasis: 0,
        fontWeight: 'medium',
        ...style,
        ...look,
      },
    });
    return {
      button,
      setToggled(toggled) {
        Object.assign(button.style, toggled ? SELECTED_LOOK : BUTTON_LOOK);
      },
      setLabel(value) {
        button.label = value;
      },
    };
  }

  /**
   * Adds equally wide buttons in rows that share their outer corners. Entries
   * are [label, onClick] pairs.
   */
  buttonGrid(parent, columns, entries) {
    const rowCount = Math.ceil(entries.length / columns);
    const grid = this.panel('column', {gap: 4});
    const buttons = entries.map(([label, onClick], index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      if (column === 0) grid.add(this.panel('row', {gap: 4}));
      const radius = (isOuter) => (isOuter ? 16 : 4);
      const isLeft = column === 0;
      const isRight = column === columns - 1;
      const entry = this.button(
        {label, onClick},
        {
          height: 44,
          paddingLeft: 4,
          paddingRight: 4,
          fontSize: 15,
          whiteSpace: 'nowrap',
          borderTopLeftRadius: radius(isLeft && row === 0),
          borderTopRightRadius: radius(isRight && row === 0),
          borderBottomLeftRadius: radius(isLeft && row === rowCount - 1),
          borderBottomRightRadius: radius(isRight && row === rowCount - 1),
        }
      );
      grid.children.at(-1).add(entry.button);
      return entry;
    });
    parent.add(grid);
    return buttons;
  }

  /** Adds a main action (light) with a quieter one beside it. */
  actions(parent, [label, onClick], [quietLabel, onQuietClick]) {
    parent.add(
      this.panel(
        'row',
        {gap: 8},
        this.button({label, onClick}, {}, SELECTED_LOOK).button,
        this.button({label: quietLabel, onClick: onQuietClick}).button
      )
    );
  }

  /** Adds a grid of on/off buttons that follow the state of the scene. */
  toggleGrid(parent, columns, specifications) {
    const buttons = this.buttonGrid(
      parent,
      columns,
      specifications.map(([label, getValue, setValue]) => [
        label,
        () => {
          setValue(!getValue());
          this.update();
        },
      ])
    );
    buttons.forEach((button, index) =>
      this.toggles.push({button, getValue: specifications[index][1]})
    );
  }

  buildSampleCard() {
    const card = this.card('GNMSample', 0.6, -CARD_X, -0.1);
    this.header(card, 'face', 'Sample', 'New faces and expressions');

    const identity = this.section(card, 'Identity');
    this.recipeButtons.gender = this.buttonGrid(identity, 3, [
      ['Female', () => this.pickGender(0)],
      ['Male', () => this.pickGender(1)],
      ['Mix', () => this.pickGender(-1)],
    ]);
    this.recipeButtons.ethnicity = this.buttonGrid(identity, 5, [
      ['Mid-East', () => this.pickEthnicity(0)],
      ['Asian', () => this.pickEthnicity(1)],
      ['White', () => this.pickEthnicity(2)],
      ['Black', () => this.pickEthnicity(3)],
      ['Mix', () => this.pickEthnicity(-1)],
    ]);
    this.actions(
      identity,
      ['New face', () => this.sampleIdentity()],
      [
        'Template',
        () => {
          this.model.resetIdentity();
          this.scene.onModelChanged?.();
          this.scene._emitStatus('template (mean) face');
        },
      ]
    );

    const expression = this.section(card, 'Expression');
    const classes = this.samplers.expressionClasses;
    this.chips = this.buttonGrid(
      expression,
      4,
      Array.from({length: CHIPS_PER_PAGE}, (_, index) => [
        ' ',
        () => {
          const {classIndex} = this.chips[index];
          if (classIndex < 0) return;
          this.scene.sampleExpression(classIndex, 0.9);
          this.scene._emitStatus(
            `expression: ${classes[classIndex].replace(/_/g, ' ')}`
          );
        },
      ])
    );

    const pageCount = Math.ceil(classes.length / CHIPS_PER_PAGE);
    const turnPage = (step) => {
      this.chipPage = (this.chipPage + step + pageCount) % pageCount;
      this.renderChipPage();
    };
    const pagerStyle = {height: 40, flexGrow: 0, flexBasis: 88};
    this.pageText = new xb.UIText({
      text: ' ',
      style: {
        flexGrow: 1,
        textAlign: 'center',
        fontSize: 14,
        color: MUTED_TEXT,
      },
    });
    expression.add(
      this.panel(
        'row',
        {gap: 8, alignItems: 'center'},
        this.button(
          {
            icon: 'chevron_left',
            ariaLabel: 'Previous expressions',
            onClick: () => turnPage(-1),
          },
          pagerStyle
        ).button,
        this.pageText,
        this.button(
          {
            icon: 'chevron_right',
            ariaLabel: 'More expressions',
            onClick: () => turnPage(1),
          },
          pagerStyle
        ).button
      )
    );
    this.actions(
      expression,
      [
        'Random blend',
        () => {
          this.scene.sampleRandomExpression(0.9);
          this.scene._emitStatus('random expression blend');
        },
      ],
      [
        'Neutral',
        () => {
          this.model.resetExpression();
          this.scene.onModelChanged?.();
          this.scene._emitStatus('neutral expression');
        },
      ]
    );

    this.statusText = new xb.UIText({
      text: 'A research model. See github.com/google/gnm for its limits.',
      style: {
        width: '100%',
        textAlign: 'center',
        fontSize: 14,
        lineHeight: '20px',
        color: MUTED_TEXT,
      },
    });
    card.add(this.statusText);
    card.add(new xb.UIExitButton());
  }

  showPresets() {
    this.presets = listLocalPresets();
    if (!this.presetCard) {
      const card = this.card('GNMPresets', 0.5, 0, -0.37);
      card.visible = false;
      card.position.z = -0.62;
      card.rotation.x = -0.5;
      this.presetCard = card;
      this.presetTitle = new xb.UIText({
        text: 'Saved faces',
        style: {fontSize: 22, color: TEXT},
      });
      this.presetName = new xb.UIText({
        text: ' ',
        style: {
          width: '100%',
          fontSize: 28,
          color: TEXT,
          fontWeight: 'bold',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
        },
      });
      card.add(this.presetTitle, this.presetName);
      [this.previousPreset, this.loadPreset, this.nextPreset] = this.buttonGrid(
        card,
        3,
        [
          ['Previous', () => this.renderPreset(this.presetIndex - 1)],
          ['Load', () => this.loadSelectedPreset()],
          ['Next', () => this.renderPreset(this.presetIndex + 1)],
        ]
      );
    }
    this.renderPreset(0);
    this.presetCard.visible = true;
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
    const card = this.card('GNMMotion', 0.52, CARD_X, 0.1);
    this.header(card, 'animation', 'Motion', 'What the head does by itself');

    const scene = this.scene;
    this.toggleGrid(card, 2, [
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
    ]);
    this.actions(
      card,
      [
        'Neutral all',
        () => {
          scene.resetToNeutral();
          this.update();
        },
      ],
      [
        'Reset pose',
        () => {
          this.model.resetPose();
          scene._smoothedRotations.fill(0);
          scene.onModelChanged?.();
        },
      ]
    );
  }

  buildViewCard() {
    const card = this.card('GNMView', 0.52, CARD_X, -0.26);
    this.header(card, 'visibility', 'View', 'Materials, overlays and camera');

    const scene = this.scene;
    const surface = this.section(card);
    const modes = [
      ['studio', 'Studio'],
      ['clay', 'Clay'],
      ['normals', 'Normals'],
      ['regions', 'Regions'],
      ['texture', 'Mona Lisa'],
    ];
    const modeButtons = this.buttonGrid(
      surface,
      modes.length,
      modes.map(([mode, label], index) => [
        label,
        async () => {
          if (mode === 'texture' && !scene.canShowTexture()) {
            const button = modeButtons[index];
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
      ])
    );
    this.modeButtons = modes.map(([mode], index) => ({
      button: modeButtons[index],
      mode,
    }));
    this.toggleGrid(surface, 2, [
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
    ]);

    const camera = this.section(card, 'Your face');
    [this.cameraButton, this.switchCameraButton, this.fitIdentityButton] =
      this.buttonGrid(camera, 3, [
        [
          'Start camera',
          async () => {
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
        ],
        [
          'Switch camera',
          async () => {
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
        ],
        [
          'Fit identity',
          () => {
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
        ],
      ]);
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
