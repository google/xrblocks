import * as THREE from 'three';
import {describe, expect, it} from 'vitest';

import {Input} from '../input/Input';
import {SimulatorControllerState} from './SimulatorControllerState';
import {SimulatorHands} from './SimulatorHands';

describe('SimulatorHands', () => {
  it('hides placeholder hands and joints and dispatches disconnected on dispose', () => {
    const controllerState = new SimulatorControllerState();
    const simulatorScene = new THREE.Scene();
    const simulatorHands = new SimulatorHands(controllerState, simulatorScene);

    const leftHand = Object.assign(new THREE.Group(), {
      joints: {'index-finger-tip': new THREE.Group()},
      inputState: {pinching: false},
    }) as unknown as THREE.XRHandSpace;
    const rightHand = Object.assign(new THREE.Group(), {
      joints: {'index-finger-tip': new THREE.Group()},
      inputState: {pinching: false},
    }) as unknown as THREE.XRHandSpace;

    const disconnected: string[] = [];
    leftHand.addEventListener('disconnected', () => disconnected.push('left'));
    rightHand.addEventListener('disconnected', () =>
      disconnected.push('right')
    );

    simulatorHands.input = {hands: [leftHand, rightHand]} as unknown as Input;
    simulatorHands.showHands();
    leftHand.joints['index-finger-tip'].visible = true;
    rightHand.joints['index-finger-tip'].visible = true;

    expect(leftHand.visible).toBe(true);
    expect(rightHand.visible).toBe(true);
    expect(simulatorHands.leftController.visible).toBe(true);
    expect(simulatorHands.rightController.visible).toBe(true);

    simulatorHands.dispose();

    expect(simulatorHands.leftController.visible).toBe(false);
    expect(simulatorHands.rightController.visible).toBe(false);
    expect(leftHand.visible).toBe(false);
    expect(rightHand.visible).toBe(false);
    expect(leftHand.joints['index-finger-tip'].visible).toBe(false);
    expect(rightHand.joints['index-finger-tip'].visible).toBe(false);
    expect(disconnected).toEqual(['left', 'right']);
  });

  it('safely disposes before init without throwing', () => {
    const controllerState = new SimulatorControllerState();
    const simulatorScene = new THREE.Scene();
    const simulatorHands = new SimulatorHands(controllerState, simulatorScene);

    expect(() => simulatorHands.dispose()).not.toThrow();
  });

  it('hides raw hand meshes when placeholder hand meshes are active', () => {
    const controllerState = new SimulatorControllerState();
    const simulatorScene = new THREE.Scene();
    const simulatorHands = new SimulatorHands(controllerState, simulatorScene);

    simulatorHands.leftHand = new THREE.Group();
    simulatorHands.rightHand = new THREE.Group();
    simulatorHands.input = {
      hands: [],
      hasPlaceholderHandMeshes: true,
    } as unknown as Input;

    simulatorHands.showHands();

    expect(simulatorHands.leftController.visible).toBe(true);
    expect(simulatorHands.rightController.visible).toBe(true);
    expect(simulatorHands.leftHand.visible).toBe(false);
    expect(simulatorHands.rightHand.visible).toBe(false);
  });

  it('shows raw hand meshes when placeholder hand meshes are inactive', () => {
    const controllerState = new SimulatorControllerState();
    const simulatorScene = new THREE.Scene();
    const simulatorHands = new SimulatorHands(controllerState, simulatorScene);

    simulatorHands.leftHand = new THREE.Group();
    simulatorHands.rightHand = new THREE.Group();
    simulatorHands.leftHand.visible = false;
    simulatorHands.rightHand.visible = false;
    simulatorHands.input = {
      hands: [],
      hasPlaceholderHandMeshes: false,
    } as unknown as Input;

    simulatorHands.showHands();

    expect(simulatorHands.leftHand.visible).toBe(true);
    expect(simulatorHands.rightHand.visible).toBe(true);
  });
});
