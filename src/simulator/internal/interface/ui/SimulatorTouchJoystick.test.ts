import * as THREE from 'three';
import {afterEach, expect, it, vi} from 'vitest';

import {SimulatorControllerState} from '../../../SimulatorControllerState';
import {SimulatorControls} from '../../../SimulatorControls';
import {SimulatorHands} from '../../../SimulatorHands';
import {SimulatorInterface} from '../../../SimulatorInterface';
import {SimulatorMode, SimulatorOptions} from '../../../SimulatorOptions';
import {SimulatorNavMesh} from '../../navmesh/SimulatorNavMesh';

const disposers: (() => void)[] = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  vi.unstubAllGlobals();
});

/**
 * A simulator interface on a device whose main pointer is a finger, or with
 * `mainPointer: 'fine'`, a mouse-first laptop that also has a touchscreen.
 */
async function setup(mainPointer: 'coarse' | 'fine' = 'coarse') {
  // jsdom has no media queries.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches:
      query === '(any-pointer: coarse)' ||
      (query === '(pointer: coarse)' && mainPointer === 'coarse'),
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
  disposers.push(() => {
    controls.dispose();
    ui.dispose();
  });
  await ui.init(options, controls, hands, undefined, async () => {});
  const panel = document.querySelector('xrblocks-simulator-settings')!;
  await (panel as HTMLElement & {updateComplete: Promise<void>}).updateComplete;
  const toggle = (label: string) =>
    [...panel.shadowRoot!.querySelectorAll('input[type=checkbox]')].find(
      (input) => input.closest('label')?.textContent?.includes(label)
    ) as HTMLInputElement | undefined;
  const setToggle = (label: string, checked: boolean) => {
    const input = toggle(label)!;
    input.checked = checked;
    input.dispatchEvent(new Event('change'));
  };
  const joystick = () =>
    document.querySelector('xrblocks-simulator-touch-joystick');
  const hint = () =>
    document.querySelector(
      'xrblocks-simulator-overlay-instructions'
    ) as HTMLElement & {touchJoystick: boolean; twoFingerWalk: boolean};
  return {ui, state, options, toggle, setToggle, joystick, hint};
}

it('turns touch movement methods off and on from the settings panel', async () => {
  const {state, options, toggle, setToggle, joystick, hint} = await setup();
  expect(joystick()).not.toBeNull();
  expect(toggle('Touch Joystick')!.checked).toBe(true);
  expect(hint().touchJoystick).toBe(true);

  state.touchJoystick.set(0, -1);
  setToggle('Touch Joystick', false);
  expect(joystick()).toBeNull();
  expect(state.touchJoystick.lengthSq()).toBe(0);
  expect(hint().touchJoystick).toBe(false);

  setToggle('Touch Joystick', true);
  expect(joystick()).not.toBeNull();
  expect(hint().touchJoystick).toBe(true);

  expect(toggle('Two-Finger Move')!.checked).toBe(true);
  setToggle('Two-Finger Move', false);
  expect(options.twoFingerWalk.enabled).toBe(false);
  expect(hint().twoFingerWalk).toBe(false);
});

it('hides the joystick in hands mode, where it cannot move the camera', async () => {
  const {ui, state, joystick} = await setup();
  state.touchJoystick.set(0, -1);
  ui.setSimulatorMode(SimulatorMode.CONTROLLER);
  expect(joystick()).toBeNull();
  expect(state.touchJoystick.lengthSq()).toBe(0);
  ui.setSimulatorMode(SimulatorMode.USER);
  expect(joystick()).not.toBeNull();
});

it('shows touch controls on a mouse-first laptop once it is touched', async () => {
  const {toggle, joystick} = await setup('fine');
  expect(toggle('Touch Joystick')).toBeDefined();
  expect(toggle('Two-Finger Move')).toBeDefined();
  expect(joystick()).toBeNull();

  document.body.dispatchEvent(
    new PointerEvent('pointerdown', {bubbles: true, pointerType: 'mouse'})
  );
  expect(joystick()).toBeNull();
  document.body.dispatchEvent(
    new PointerEvent('pointerdown', {bubbles: true, pointerType: 'touch'})
  );
  expect(joystick()).not.toBeNull();
});
