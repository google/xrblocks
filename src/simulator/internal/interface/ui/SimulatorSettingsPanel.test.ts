import {expect, it} from 'vitest';
import {SetSimulatorDayNightEvent} from '../../../events/SimulatorLightingEvents';
import {SimulatorSettingsPanel} from './SimulatorSettingsPanel';

it('clears the time slider and disables it when lighting is switched off', async () => {
  // Register the actual element; no substitute settings or lighting system.
  if (!customElements.get('xrblocks-simulator-settings'))
    customElements.define(
      'xrblocks-simulator-settings',
      SimulatorSettingsPanel
    );
  const panel = document.createElement(
    'xrblocks-simulator-settings'
  ) as SimulatorSettingsPanel;
  panel.dayNightAvailable = true;
  panel.dayNightEnabled = true;
  panel.timeOfDay = 0.7;
  document.body.append(panel);
  try {
    await panel.updateComplete;
    const slider = panel.shadowRoot!.querySelector(
      'input[type=range]'
    ) as HTMLInputElement;
    const toggle = [
      ...panel.shadowRoot!.querySelectorAll('input[type=checkbox]'),
    ].find((input) =>
      input.closest('label')?.textContent?.includes('Day / Night')
    ) as HTMLInputElement;
    const requests: boolean[] = [];
    panel.addEventListener(SetSimulatorDayNightEvent.type, (event) => {
      requests.push((event as SetSimulatorDayNightEvent).enabled);
    });
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    await panel.updateComplete;
    expect(slider.value).toBe('0');
    expect(slider.disabled).toBe(true);
    expect(requests).toEqual([false]);
  } finally {
    panel.remove();
  }
});

it('closes on an outside tap without passing the tap on, and on Escape', async () => {
  if (!customElements.get('xrblocks-simulator-settings'))
    customElements.define(
      'xrblocks-simulator-settings',
      SimulatorSettingsPanel
    );
  const panel = document.createElement(
    'xrblocks-simulator-settings'
  ) as SimulatorSettingsPanel;
  const scene = document.createElement('canvas');
  document.body.append(panel, scene);
  const sceneEvents: string[] = [];
  for (const type of ['pointerdown', 'click']) {
    scene.addEventListener(type, () => sceneEvents.push(type));
  }
  const isOpen = () =>
    panel.shadowRoot!.querySelector('.panel')!.classList.contains('open');
  const tap = (target: EventTarget) => {
    target.dispatchEvent(
      new PointerEvent('pointerdown', {bubbles: true, composed: true})
    );
    target.dispatchEvent(
      new MouseEvent('click', {bubbles: true, composed: true})
    );
  };
  const open = async () => {
    panel
      .shadowRoot!.querySelector<HTMLButtonElement>('.settings-btn')!
      .click();
    await panel.updateComplete;
    expect(isOpen()).toBe(true);
  };
  try {
    await panel.updateComplete;
    await open();

    tap(panel.shadowRoot!.querySelector('h3')!);
    await panel.updateComplete;
    expect(isOpen()).toBe(true);

    tap(scene);
    await panel.updateComplete;
    expect(isOpen()).toBe(false);
    expect(sceneEvents).toEqual([]);

    // Once closed, taps reach the scene again.
    tap(scene);
    expect(sceneEvents).toEqual(['pointerdown', 'click']);

    await open();
    document.dispatchEvent(
      new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})
    );
    await panel.updateComplete;
    expect(isOpen()).toBe(false);
  } finally {
    panel.remove();
    scene.remove();
  }
});
