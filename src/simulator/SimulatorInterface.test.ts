// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('AudioContext', function () {
    return {createGain: () => ({connect: () => {}}), destination: {}};
  });
});

import {
  SetSimulatorDayNightEvent,
  SetSimulatorTimeOfDayEvent,
  SetSimulatorTouchJoystickEvent,
  SetSimulatorTwoFingerWalkEvent,
} from 'xrblocks';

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

  it('re-exports simulator lighting and touch events from xrblocks', () => {
    const dayNight = new SetSimulatorDayNightEvent(true);
    const timeOfDay = new SetSimulatorTimeOfDayEvent(0.5);
    const touchJoystick = new SetSimulatorTouchJoystickEvent(false);
    const twoFingerWalk = new SetSimulatorTwoFingerWalkEvent(true);

    expect(dayNight.type).toBe('setSimulatorDayNight');
    expect(dayNight.enabled).toBe(true);
    expect(dayNight.bubbles).toBe(true);
    expect(dayNight.composed).toBe(true);

    expect(timeOfDay.type).toBe('setSimulatorTimeOfDay');
    expect(timeOfDay.timeOfDay).toBe(0.5);

    expect(touchJoystick.type).toBe('setSimulatorTouchJoystick');
    expect(touchJoystick.enabled).toBe(false);

    expect(twoFingerWalk.type).toBe('setSimulatorTwoFingerWalk');
    expect(twoFingerWalk.enabled).toBe(true);
  });
});
