/**
 * GNMBodyWidgets.js: small building blocks for the panels, in the style of the
 * Spatial UI sample (samples/spatial_ui/ui).
 */

import * as xb from 'xrblocks';

export const TEXT = '#e1e2e8';
/** For captions; still 4.6:1 against the lightest rows. */
export const MUTED_TEXT = '#bcbec5';
const SUBTITLE_TEXT = '#c4c6cc';

// Labels are heavier, and darker on white, than the theme's. Thin strokes wash
// out at the distance of the panels.
const SECONDARY_BUTTON = {
  backgroundColor: 'rgba(225, 226, 232, 0.06)',
  color: TEXT,
  fontWeight: 'medium',
  ':hover': {backgroundColor: 'rgba(225, 226, 232, 0.12)'},
  ':active': {backgroundColor: 'rgba(225, 226, 232, 0.18)'},
};
const SELECTED_BUTTON = {
  backgroundColor: '#e1e2e8',
  color: '#202124',
  fontWeight: 'medium',
  ':hover': {backgroundColor: '#f0f1f5'},
  ':active': {backgroundColor: '#d0d2da'},
};

/** A 16 px label by default; pass a style to change it. */
export function createText(text, style) {
  return new xb.UIText({
    text,
    style: {fontSize: 16, lineHeight: '24px', color: TEXT, ...style},
  });
}

/** Small gray text for captions and explanations. */
export function createCaption(text, style) {
  return createText(text, {
    fontSize: 14,
    lineHeight: '20px',
    color: MUTED_TEXT,
    ...style,
  });
}

/** The title row at the top of every card, with `buttons` at its right end. */
export class CardHeader extends xb.UIPanel {
  constructor({icon, title, subtitle = '', buttons = []}) {
    const caption = createText('', {
      fontSize: 15,
      fontWeight: 'medium',
      lineHeight: '18px',
      color: SUBTITLE_TEXT,
    });
    super({
      style: {
        width: '100%',
        height: 56,
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
        gap: 4,
      },
      children: [
        new xb.UIPanel({
          style: {
            width: 56,
            height: 56,
            justifyContent: 'center',
            alignItems: 'center',
            flexShrink: 0,
          },
          children: [
            new xb.UIIcon({icon, style: {width: 32, height: 32, color: TEXT}}),
          ],
        }),
        new xb.UIPanel({
          style: {
            flexGrow: 1,
            flexDirection: 'column',
            alignItems: 'flex-start',
            justifyContent: 'center',
            gap: 4,
          },
          children: [
            createText(title, {fontSize: 24, lineHeight: '32px'}),
            caption,
          ],
        }),
        createRow(buttons, {width: 'auto'}),
      ],
    });
    this._caption = caption;
    this.subtitle = subtitle;
  }

  /** Without a subtitle, the title moves to the middle of the row. */
  set subtitle(text) {
    this._caption.text = text;
    this._caption.style.display = text ? 'flex' : 'none';
  }
}

/** A caption above a group of controls. */
export function createSection(label, content) {
  return new xb.UIPanel({
    style: {width: '100%', flexDirection: 'column', flexShrink: 0, gap: 10},
    children: [createCaption(label), content],
  });
}

/** Rows with shared outer corners. */
export function createCluster(rows) {
  return new xb.UIPanel({appearance: 'cluster', children: rows});
}

/** A row of controls with even gaps. */
export function createRow(children, style) {
  return new xb.UIPanel({
    style: {
      width: '100%',
      flexDirection: 'row',
      gap: 8,
      flexShrink: 0,
      ...style,
    },
    children,
  });
}

/** The main action of a card. */
export function createPrimaryButton({style, ...options}) {
  return new xb.UIButton({...options, style: {...SELECTED_BUTTON, ...style}});
}

export function createSecondaryButton({style, ...options}) {
  return new xb.UIButton({...options, style: {...SECONDARY_BUTTON, ...style}});
}

/**
 * Buttons of which exactly one is selected, laid out like a cluster. `options`
 * maps ids to `{label, icon}`. Tiles show the icon above the label.
 */
export class ChoiceGrid extends xb.UIPanel {
  constructor({options, columns, value, tiles = false, onChange, style}) {
    const buttons = new Map();
    const entries = Object.entries(options);
    const rowCount = Math.ceil(entries.length / columns);
    const rows = Array.from({length: rowCount}, () => []);
    entries.forEach(([id, {label, icon}], i) => {
      const row = Math.floor(i / columns);
      const column = i % columns;
      const radius = (isOuter) => (isOuter ? 16 : 4);
      const isLeft = column === 0;
      const isRight = column === columns - 1;
      const isTop = row === 0;
      const isBottom = row === rowCount - 1;
      const button = new xb.UIButton({
        label,
        icon: tiles ? icon : undefined,
        onClick: () => {
          this.value = id;
          onChange?.(id);
        },
        style: {
          flexGrow: 1,
          flexBasis: 0,
          height: tiles ? 72 : 44,
          flexDirection: tiles ? 'column' : 'row',
          gap: 4,
          paddingLeft: 4,
          paddingRight: 4,
          fontSize: 15,
          borderTopLeftRadius: radius(isTop && isLeft),
          borderTopRightRadius: radius(isTop && isRight),
          borderBottomLeftRadius: radius(isBottom && isLeft),
          borderBottomRightRadius: radius(isBottom && isRight),
          ...SECONDARY_BUTTON,
        },
      });
      buttons.set(id, button);
      rows[row].push(button);
    });
    super({
      style: {width: '100%', flexDirection: 'column', gap: 4, ...style},
      children: rows.map((children) => createRow(children, {gap: 4})),
    });
    this._buttons = buttons;
    this.value = value;
  }

  /** The id of the selected option, or null. */
  get value() {
    return this._value;
  }

  /** Changes the selection without calling `onChange`. */
  set value(id) {
    if (id === this._value) return;
    this._paint(this._value, SECONDARY_BUTTON);
    this._paint(id, SELECTED_BUTTON);
    this._value = id;
  }

  _paint(id, look) {
    const button = this._buttons.get(id);
    if (button) Object.assign(button.style, look);
  }
}

/**
 * A labelled slider that shows its value. `effect` says in a few words what
 * dragging it to the right does.
 */
export class SliderRow extends xb.UIPanel {
  constructor({label, effect, value, min, max, step, format, onInput}) {
    const names = [createText(label)];
    if (effect) names.push(createCaption(`(${effect})`));
    const readout = createText(format(value), {textAlign: 'right'});
    const slider = new xb.UISlider({
      ariaLabel: effect ? `${label} (${effect})` : label,
      min,
      max,
      step,
      value,
      style: {width: '100%', height: 24},
      onInput: (next) => {
        readout.text = format(next);
        onInput(next);
      },
    });
    super({
      appearance: 'raised',
      style: {
        flexDirection: 'column',
        justifyContent: 'center',
        flexShrink: 0,
        gap: 8,
      },
      children: [
        createRow(
          [
            createRow(names, {width: 'auto', gap: 6, alignItems: 'center'}),
            readout,
          ],
          {height: 24, justifyContent: 'space-between', alignItems: 'center'}
        ),
        slider,
      ],
    });
    this._slider = slider;
    this._readout = readout;
    this._format = format;
  }

  /** Moves the slider without calling `onInput`. */
  set value(value) {
    this._slider.value = value;
    this._readout.text = this._format(value);
  }
}

/** An explained on/off setting. */
export class ToggleRow extends xb.UIPanel {
  constructor({icon, label, description, checked = false, onChange}) {
    const toggle = new xb.UIToggle({ariaLabel: label, checked, onChange});
    const caption = createCaption(description);
    super({
      appearance: 'raised',
      style: {
        height: 78,
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
        gap: 16,
      },
      children: [
        new xb.UIIcon({
          icon,
          style: {width: 24, height: 24, color: TEXT, flexShrink: 0},
        }),
        new xb.UIPanel({
          style: {
            flexGrow: 1,
            flexBasis: 0,
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 2,
          },
          children: [createText(label), caption],
        }),
        toggle,
      ],
    });
    this._toggle = toggle;
    this._caption = caption;
  }

  /** Flips the switch without calling `onChange`. */
  set checked(value) {
    this._toggle.checked = value;
  }

  set description(text) {
    this._caption.text = text;
  }
}

/** A number with a caption, for live measurements. */
export class StatTile extends xb.UIPanel {
  constructor(label) {
    const number = createText('', {
      fontSize: 24,
      lineHeight: '32px',
      // The box fits the text so tightly that rounding could break the line.
      whiteSpace: 'nowrap',
    });
    super({
      appearance: 'raised',
      style: {
        flexGrow: 1,
        flexBasis: 0,
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 2,
        paddingTop: 12,
        paddingBottom: 12,
      },
      children: [number, createCaption(label)],
    });
    this._number = number;
  }

  set text(text) {
    if (this._number.text !== text) this._number.text = text;
  }
}
