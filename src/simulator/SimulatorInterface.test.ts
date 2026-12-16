// @vitest-environment jsdom
import {afterEach, describe, expect, it} from 'vitest';

import {SimulatorInterface} from './SimulatorInterface';
import {SimulatorOptions} from './SimulatorOptions';

describe('SimulatorInterface visibility', () => {
  const interfaces: SimulatorInterface[] = [];

  function createInterfaceWithElement() {
    const ui = new SimulatorInterface();
    interfaces.push(ui);
    const simulatorOptions = new SimulatorOptions();
    simulatorOptions.geminiLivePanel.enabled = true;
    ui.showGeminiLivePanel(simulatorOptions);
    const element = document.body.querySelector(
      simulatorOptions.geminiLivePanel.element
    ) as HTMLElement;
    return {ui, element};
  }

  afterEach(() => {
    for (const ui of interfaces.splice(0)) {
      ui.dispose();
    }
  });

  it('tracks visibility through getInterfaceVisible, hideUiElements, showUiElements, and toggleInterfaceVisible', () => {
    const {ui, element} = createInterfaceWithElement();

    expect(ui.getInterfaceVisible()).toBe(true);
    expect(element.style.display).toBe('');

    ui.hideUiElements();
    expect(ui.getInterfaceVisible()).toBe(false);
    expect(element.style.display).toBe('none');

    ui.showUiElements();
    expect(ui.getInterfaceVisible()).toBe(true);
    expect(element.style.display).toBe('');

    ui.toggleInterfaceVisible();
    expect(ui.getInterfaceVisible()).toBe(false);
    expect(element.style.display).toBe('none');

    ui.toggleInterfaceVisible();
    expect(ui.getInterfaceVisible()).toBe(true);
    expect(element.style.display).toBe('');
  });
});
