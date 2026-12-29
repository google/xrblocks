/**
 * GNMBodyUI.js: the panels around the body. They hold no model state; every
 * control calls one of the `actions` given to `GNMBodyUI`.
 */

import * as THREE from 'three';
import * as xb from 'xrblocks';

import {VIEWS} from './GNMBodyAvatar.js';
import {IDENTITY_LIMIT} from './GNMBodyModel.js';
import {EXPRESSIONS, MOTIONS} from './GNMBodyMotions.js';
import {
  CardHeader,
  ChoiceGrid,
  createCaption,
  createCluster,
  createPrimaryButton,
  createRow,
  createSecondaryButton,
  createSection,
  createText,
  MUTED_TEXT,
  SliderRow,
  StatTile,
  TEXT,
  ToggleRow,
} from './GNMBodyWidgets.js';

/** Identity coefficients are in standard deviations from the average body. */
const SLIDER = {
  min: -IDENTITY_LIMIT,
  max: IDENTITY_LIMIT,
  step: 0.05,
  format: (value) => {
    const text = Math.abs(value).toFixed(2);
    return `${text === '0.00' ? '' : value < 0 ? '-' : '+'}${text}`;
  },
};

const numbered = (label, first, count) =>
  Array.from({length: count}, (_, i) => [first + i, `${label} ${i + 1}`]);

/**
 * Sliders by tab, as [identity coefficient, label, effect]. The labelled build
 * components were named after what they change most. The numbered ones mix
 * several subtle changes; the effect names the largest ones, measured on the
 * bones and the skin.
 */
const SHAPE_TABS = {
  build: {
    label: 'Build',
    sections: [
      [
        'Main proportions',
        [
          [0, 'Stature'],
          [16, 'Volume'],
          [17, 'Chest and hips'],
          [1, 'Arm span'],
          [2, 'Torso size'],
          [4, 'Hip width'],
          [20, 'Waist taper'],
          [21, 'Limb fullness'],
        ],
      ],
      [
        'Finer components',
        [
          [3, 'Skeleton 4', 'longer torso and neck, shorter legs'],
          [5, 'Skeleton 6', 'longer left arm, shorter right arm'],
          [6, 'Skeleton 7', 'narrower shoulders, wider hips'],
          [7, 'Skeleton 8', 'bigger hands and feet'],
          [18, 'Body 3', 'thicker waist, slimmer thighs'],
          [19, 'Body 4', 'smaller bust, larger head'],
          [22, 'Body 7', 'chest forward, fuller hips'],
          [23, 'Body 8', 'flatter chest, thicker legs'],
        ],
      ],
    ],
  },
  bones: {
    label: 'Bones',
    sections: [
      [
        'Left and right change together',
        [
          [8, 'Spine length'],
          [9, 'Neck length'],
          [10, 'Shoulder width'],
          [11, 'Upper arm length'],
          [12, 'Forearm length'],
          [13, 'Hip width'],
          [14, 'Thigh length'],
          [15, 'Shin length'],
        ],
      ],
    ],
  },
  face: {
    label: 'Face',
    sections: [['Statistical components', numbered('Face', 24, 10)]],
  },
  hands: {
    label: 'Hands',
    sections: [['Statistical components', numbered('Hand', 34, 8)]],
  },
};

const SIZES = {
  life: {label: 'Life size'},
  tabletop: {label: 'Tabletop'},
};

const CARD_STYLE = {justifyContent: 'flex-start', gap: 24};

/** How long a message stays below the title of the shape card. */
const STATUS_MILLISECONDS = 4000;

const WEBCAM_HINT = 'Your webcam moves face and arms.';
/** From the middle of the motion card to the picture above it, in metres. */
const PICTURE_HEIGHT = 0.44;

/** The toolbar hangs above the body, or below the face of a near one. */
const TOOLBAR_PLACES = {
  above: {position: [0, 0.5, -1.4], tilt: 0.2, scale: 1},
  below: {position: [0, -0.42, -0.7], tilt: -0.5, scale: 0.5},
};

export class GNMBodyUI extends THREE.Group {
  constructor(actions) {
    super();
    this.name = 'GNMBodyUI';
    this.actions = actions;
    this.shape = new ShapeCard(actions);
    this.motion = new MotionCard(actions);
    this.toolbar = new Toolbar(actions);
    this.loading = new LoadingCard(actions);
    this.cards = [this.shape, this.motion, this.toolbar];
    /** The viewer's webcam picture, or null while the webcam is off. */
    this.picture = null;
    this.shape.position.set(-0.76, 0, -1.02);
    this.shape.rotation.y = 0.45;
    this.motion.position.set(0.76, 0, -1.02);
    this.motion.rotation.y = -0.45;
    const {position, quaternion} = this.toolbarPlace(false);
    this.toolbar.position.copy(position);
    this.toolbar.quaternion.copy(quaternion);
    this.loading.position.set(0, 0, -0.9);
    this.add(this.loading);
  }

  /** Swaps the loading card for the controls. */
  showControls() {
    this.loading.removeFromParent();
    this.loading.dispose();
    this.add(...this.cards);
  }

  toolbarPlace(isBodyNear) {
    const {position, tilt, scale} =
      TOOLBAR_PLACES[isBodyNear ? 'below' : 'above'];
    return placeOf(position, [tilt, 0, 0], scale);
  }

  /** Shows what a `GNMBodyWebcam` is doing, and its picture while it is on. */
  showWebcam({isOn, status, preview}) {
    const {webcam} = this.motion.toggles;
    webcam.checked = isOn;
    webcam.description = status || WEBCAM_HINT;
    if (this.picture?.texture === preview) return;
    this.picture?.removeFromParent();
    this.picture?.dispose();
    this.picture = preview && new PictureCard(preview);
    if (!preview) return;
    // Above the motion card, where the arms of the body do not cover it.
    const {position, quaternion} = this.motion;
    this.picture.position
      .set(0, PICTURE_HEIGHT + this.picture.height / 2, 0)
      .applyQuaternion(quaternion)
      .add(position);
    this.picture.quaternion.copy(quaternion);
    this.add(this.picture);
  }
}

/** A transform with Euler angles, in the form that the scene can glide to. */
function placeOf(position, angles, scale = 1) {
  return {
    position: new THREE.Vector3(...position),
    quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles)),
    scale: new THREE.Vector3().setScalar(scale),
  };
}

/** Identity sliders, live measurements, and files to keep a body in. */
class ShapeCard extends xb.UICard {
  constructor(actions) {
    const header = new CardHeader({
      icon: 'accessibility_new',
      title: 'Shape',
      buttons: [
        createSecondaryButton({
          label: 'Save',
          ariaLabel: 'Save this body as a JSON file',
          icon: 'save',
          onClick: actions.saveBody,
        }),
        createSecondaryButton({
          label: 'Load',
          ariaLabel: 'Load a body from a JSON file',
          icon: 'folder_open',
          onClick: actions.loadBody,
        }),
      ],
    });
    const stats = {
      height: new StatTile('Height'),
      armSpan: new StatTile('Arm span'),
      volume: new StatTile('Volume'),
    };
    super({
      size: {width: 0.54, height: 0.83},
      manipulation: true,
      edge: true,
      style: CARD_STYLE,
      children: [
        header,
        new xb.UIPanel({
          appearance: 'cluster',
          style: {flexDirection: 'row', flexShrink: 0},
          children: Object.values(stats),
        }),
      ],
    });
    this.name = 'Shape card';
    this.actions = actions;
    this._header = header;
    this._stats = stats;
    this._values = new Float32Array(42);
    this._sliders = new Map();
    this._pages = new Map();
    this.add(
      new ChoiceGrid({
        options: SHAPE_TABS,
        columns: 4,
        value: 'build',
        style: {flexShrink: 0},
        onChange: (tab) => this._showTab(tab),
      })
    );
    this._body = new xb.UIPanel({
      style: {
        width: '100%',
        flexGrow: 1,
        flexBasis: 0,
        minHeight: 160,
        flexDirection: 'column',
      },
    });
    this.add(
      this._body,
      createRow([
        createPrimaryButton({
          label: 'New person',
          icon: 'shuffle',
          style: {flexGrow: 1, flexBasis: 0},
          onClick: () => actions.randomizeShape(),
        }),
        createSecondaryButton({
          label: 'Average',
          icon: 'restart_alt',
          style: {flexGrow: 1, flexBasis: 0},
          onClick: () => actions.resetShape(),
        }),
      ]),
      new xb.UIExitButton()
    );
    this._showTab('build');
  }

  /** Moves every slider to the given identity coefficients. */
  setValues(values) {
    this._values.set(values);
    for (const [index, slider] of this._sliders) slider.value = values[index];
  }

  setStats({height, armSpan, volume}) {
    this._stats.height.text = `${Math.round(height * 100)} cm`;
    this._stats.armSpan.text = `${Math.round(armSpan * 100)} cm`;
    this._stats.volume.text = `${Math.round(volume * 1000)} L`;
  }

  /** Shows a short message below the title for a moment. */
  showStatus(text) {
    clearTimeout(this._statusTimer);
    this._header.subtitle = text;
    this._statusTimer = setTimeout(() => {
      this._header.subtitle = '';
    }, STATUS_MILLISECONDS);
  }

  dispose() {
    clearTimeout(this._statusTimer);
    super.dispose();
  }

  /** Sliders are only built when their tab is opened for the first time. */
  _showTab(tab) {
    if (!this._pages.has(tab)) {
      const page = this._createPage(tab);
      this._pages.set(tab, page);
      this._body.add(page);
    }
    for (const [id, page] of this._pages) {
      page.style.display = id === tab ? 'flex' : 'none';
    }
  }

  _createPage(tab) {
    const {label, sections} = SHAPE_TABS[tab];
    return new xb.UIScrollView({
      ariaLabel: `${label} sliders`,
      style: {flexGrow: 1, flexBasis: 0, minHeight: 160, gap: 18},
      children: sections.map(([title, entries]) =>
        createSection(
          title,
          createCluster(entries.map((entry) => this._createSlider(...entry)))
        )
      ),
    });
  }

  _createSlider(index, label, effect) {
    const slider = new SliderRow({
      ...SLIDER,
      label,
      effect,
      value: this._values[index],
      onInput: (value) => {
        this._values[index] = value;
        this.actions.setShape(index, value);
      },
    });
    this._sliders.set(index, slider);
    return slider;
  }
}

/** Moves, expressions and the ways the body reacts to the viewer. */
class MotionCard extends xb.UICard {
  constructor(actions) {
    const moves = new ChoiceGrid({
      options: MOTIONS,
      columns: 3,
      tiles: true,
      value: 'idle',
      onChange: actions.play,
    });
    const expressions = new ChoiceGrid({
      options: EXPRESSIONS,
      columns: 4,
      value: 'neutral',
      onChange: actions.setExpression,
    });
    const toggles = {
      eyeContact: new ToggleRow({
        icon: 'visibility',
        label: 'Eye contact',
        description: 'Eyes, head and chest follow you.',
        checked: true,
        onChange: actions.setEyeContact,
      }),
      posing: new ToggleRow({
        icon: 'pan_tool_alt',
        label: 'Pose by hand',
        description: 'Drag the dots on the body.',
        onChange: actions.setPosing,
      }),
      mirroring: new ToggleRow({
        icon: 'switch_account',
        label: 'Mirror me',
        description: 'Your head and hands lead.',
        onChange: actions.setMirroring,
      }),
      webcam: new ToggleRow({
        icon: 'photo_camera_front',
        label: 'Webcam mirror',
        description: WEBCAM_HINT,
        onChange: actions.setWebcam,
      }),
    };
    super({
      size: {width: 0.54, height: 'auto'},
      manipulation: true,
      edge: true,
      style: CARD_STYLE,
      children: [
        new CardHeader({
          icon: 'directions_run',
          title: 'Motion',
          subtitle: 'Solved and skinned live',
        }),
        createSection('Moves', moves),
        createSection('Expression', expressions),
        createSection('With you', createCluster(Object.values(toggles))),
      ],
    });
    this.name = 'Motion card';
    this.moves = moves;
    this.expressions = expressions;
    this.toggles = toggles;
  }
}

/** The viewer in the webcam, next to the face of the body. */
class PictureCard extends xb.UICard {
  constructor(texture) {
    const {width, height} = texture.image;
    super({
      size: {width: 'auto', height: 'auto'},
      manipulation: true,
      edge: true,
      style: {padding: 8, borderRadius: 24},
      children: [
        new xb.UIImage({
          src: texture,
          ariaLabel: 'Your webcam picture with the tracked points',
          style: {width: width / 2, height: height / 2, borderRadius: 16},
        }),
      ],
    });
    this.name = 'Picture card';
    this.texture = texture;
    /** In metres; a pixel of the layout is a millimetre. */
    this.height = (height / 2 + 16) / 1000;
  }
}

/** View modes and size, above the body. */
class Toolbar extends xb.UICard {
  constructor(actions) {
    const views = new ChoiceGrid({
      options: VIEWS,
      columns: 4,
      value: 'clay',
      style: {width: 340},
      onChange: actions.setView,
    });
    const sizes = new ChoiceGrid({
      options: SIZES,
      columns: 2,
      value: 'life',
      style: {width: 210},
      onChange: actions.setSize,
    });
    super({
      size: {width: 'auto', height: 'auto'},
      // Farther away than the other cards, so everything is a bit larger.
      pixelSize: 0.0013,
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 12,
        gap: 12,
        borderRadius: 28,
      },
      children: [
        views,
        sizes,
        createSecondaryButton({
          ariaLabel: 'Bring everything back in front of me',
          icon: 'recenter',
          style: {width: 44, height: 44, paddingLeft: 0, paddingRight: 0},
          onClick: actions.recenter,
        }),
      ],
    });
    this.name = 'Toolbar';
    this.views = views;
    this.sizes = sizes;
  }
}

/** Progress while the model downloads, or what went wrong. */
class LoadingCard extends xb.UICard {
  constructor(actions) {
    const progress = new xb.UIProgress({
      ariaLabel: 'Model download',
      style: {width: '100%'},
    });
    const status = createCaption('Connecting...', {
      width: '100%',
      textAlign: 'center',
    });
    const retry = createPrimaryButton({
      label: 'Try again',
      icon: 'refresh',
      style: {width: '100%', display: 'none'},
      onClick: actions.load,
    });
    super({
      size: {width: 0.54, height: 'auto'},
      manipulation: true,
      edge: true,
      style: CARD_STYLE,
      children: [
        new CardHeader({
          icon: 'accessibility_new',
          title: 'GNM Body',
          subtitle: 'A parametric human from Google',
        }),
        createText(
          'Shape, animate and pose a life-size body with 42 identity ' +
            'sliders and 64 joints.',
          {width: '100%'}
        ),
        progress,
        status,
        retry,
        new xb.UIExitButton(),
      ],
    });
    this.name = 'Loading card';
    this._progress = progress;
    this._status = status;
    this._retry = retry;
  }

  /** `fraction` runs from 0 to 1. */
  setProgress(fraction, message) {
    this._progress.style.display = 'flex';
    this._retry.style.display = 'none';
    this._progress.value = fraction;
    this._status.text = message;
    this._status.style.color = MUTED_TEXT;
  }

  setError(message) {
    this._progress.style.display = 'none';
    this._retry.style.display = 'flex';
    this._status.text = message;
    this._status.style.color = TEXT;
  }
}
