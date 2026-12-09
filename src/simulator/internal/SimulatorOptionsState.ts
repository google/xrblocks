import type {SimulatorOptions} from '../SimulatorOptions';

interface SimulatorOptionsOverrides {
  initialCameraPosition: boolean;
  navMeshEyeHeight: boolean;
}

const optionOverrides = new WeakMap<
  SimulatorOptions,
  SimulatorOptionsOverrides
>();

export function registerSimulatorOptionsOverrides(
  options: SimulatorOptions,
  overrides: SimulatorOptionsOverrides
) {
  optionOverrides.set(options, overrides);
}

export function hasInitialCameraPositionOverride(
  options: SimulatorOptions
): boolean {
  return optionOverrides.get(options)?.initialCameraPosition ?? false;
}

export function hasNavMeshEyeHeightOverride(
  options: SimulatorOptions
): boolean {
  return optionOverrides.get(options)?.navMeshEyeHeight ?? false;
}
