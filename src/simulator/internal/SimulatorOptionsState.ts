import type {SimulatorOptions} from '../SimulatorOptions';

export interface SimulatorOptionsState {
  overrides: {
    initialCameraPosition: boolean;
    navMeshEyeHeight: boolean;
  };
  clearNavMeshEyeHeightOverride: () => void;
}

const optionStates = new WeakMap<object, SimulatorOptionsState>();

export function registerSimulatorOptionsState(
  options: SimulatorOptions,
  state: SimulatorOptionsState
) {
  optionStates.set(options, state);
}

export function copySimulatorOptionsOverrides(
  target: SimulatorOptions,
  source: object
) {
  const targetState = optionStates.get(target);
  const sourceState = optionStates.get(source);
  if (!targetState || !sourceState) return;
  targetState.overrides.initialCameraPosition =
    sourceState.overrides.initialCameraPosition;
  targetState.overrides.navMeshEyeHeight =
    sourceState.overrides.navMeshEyeHeight;
  if (!sourceState.overrides.navMeshEyeHeight) {
    targetState.clearNavMeshEyeHeightOverride();
  }
}

export function hasInitialCameraPositionOverride(
  options: SimulatorOptions
): boolean {
  return optionStates.get(options)?.overrides.initialCameraPosition ?? false;
}

export function hasNavMeshEyeHeightOverride(
  options: SimulatorOptions
): boolean {
  return optionStates.get(options)?.overrides.navMeshEyeHeight ?? false;
}
