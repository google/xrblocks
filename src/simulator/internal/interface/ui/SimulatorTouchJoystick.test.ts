import * as THREE from 'three';
import {afterEach, expect, it, vi} from 'vitest';

import {SimulatorControllerState} from '../../../SimulatorControllerState';
import {SimulatorControls} from '../../../SimulatorControls';
import {SimulatorHands} from '../../../SimulatorHands';
import {SimulatorInterface} from '../../../SimulatorInterface';
import {SimulatorOptions} from '../../../SimulatorOptions';
import {SimulatorNavMesh} from '../../navmesh/SimulatorNavMesh';

afterEach(() => vi.unstubAllGlobals());

it('turns touch movement methods off and on from the settings panel', async () => {
  // jsdom has no media queries; report a touchscreen.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(pointer: coarse)',
  }));
  const state = new SimulatorControllerState();
  const hands = new SimulatorHands(state, new THREE.Scene());
  const ui = new SimulatorInterface();
  const options = new SimulatorOptions();
  options.handPosePanel.enabled = false;
  const controls = new SimulatorControls(
    state,
    hands,
    new SimulatorNavMesh(),
    () => {},
    ui
  );
  try {
    await ui.init(options, controls, hands, undefined, async () => {});
    const joystick = () =>
      document.querySelector('xrblocks-simulator-touch-joystick');
    const panel = document.querySelector('xrblocks-simulator-settings')!;
    await (panel as HTMLElement & {updateComplete: Promise<void>})
      .updateComplete;
    const toggle = [
      ...panel.shadowRoot!.querySelectorAll('input[type=checkbox]'),
    ].find((input) =>
      input.closest('label')?.textContent?.includes('Touch Joystick')
    ) as HTMLInputElement;
    expect(joystick()).not.toBeNull();
    expect(toggle.checked).toBe(true);

    state.touchJoystick.set(0, -1);
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    expect(joystick()).toBeNull();
    expect(state.touchJoystick.lengthSq()).toBe(0);

    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    expect(joystick()).not.toBeNull();

    const twoFingers = [
      ...panel.shadowRoot!.querySelectorAll('input[type=checkbox]'),
    ].find((input) =>
      input.closest('label')?.textContent?.includes('Two-Finger Move')
    ) as HTMLInputElement;
    expect(twoFingers.checked).toBe(true);
    twoFingers.checked = false;
    twoFingers.dispatchEvent(new Event('change'));
    expect(options.twoFingerWalk.enabled).toBe(false);
  } finally {
    controls.dispose();
    ui.dispose();
  }
});
