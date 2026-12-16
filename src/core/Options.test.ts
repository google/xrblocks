import {expect, it} from 'vitest';
import {parseSimulatorSceneManifest} from '../simulator/scene/SimulatorEnvironmentManifest';
import {Options} from './Options';

it('enables dependent camera features without losing explicit camera settings', () => {
  const options = new Options();
  options.deviceCamera.targetDevice = 'aura';
  options.deviceCamera.willCaptureFrequently = true;
  options.enableObjectDetection();
  options.enableCamera('user');
  expect(options.permissions.camera).toBe(true);
  expect(options.deviceCamera.enabled).toBe(true);
  expect(options.deviceCamera.targetDevice).toBe('aura');
  expect(options.deviceCamera.willCaptureFrequently).toBe(true);
  expect(options.deviceCamera.videoConstraints?.facingMode).toBe('user');
});

it('keeps the canvas element passed to the constructor', () => {
  const canvas = document.createElement('canvas');
  const options = new Options({canvas});
  expect(options.canvas).toBe(canvas);
});

it('enables splats with WebGPU defaults without losing explicit renderer or antialias settings', () => {
  const defaults = new Options().enableSplats();
  expect(defaults.splats.enabled).toBe(true);
  expect(defaults.rendererBackend).toBe('webgpu');
  expect(defaults.antialias).toBe(false);

  const explicit = new Options({
    antialias: true,
    framebufferScaleFactor: 1,
  });
  explicit.rendererBackend = 'webgl';
  explicit.enableSplats({minContribution: 2.25});
  expect(explicit.rendererBackend).toBe('webgl');
  expect(explicit.antialias).toBe(true);
  expect(explicit.framebufferScaleFactor).toBe(1);
  expect(explicit.splats.minContribution).toBe(2.25);
});

it('configures enableVR with immersive-vr and an empty simulator environment', () => {
  const options = new Options().enableVR();
  expect(options.xrSessionMode).toBe('immersive-vr');
  expect(options.simulator.activeEnvironmentIndex).toBe(0);
  expect(options.simulator.environments).toHaveLength(1);

  const [environment] = options.simulator.environments;
  const rawManifest = JSON.parse(
    decodeURIComponent(
      environment.manifestPath.replace(/^data:application\/json,/, '')
    )
  );
  const manifest = parseSimulatorSceneManifest(
    rawManifest,
    environment.manifestPath
  );
  expect(manifest.name).toBe('Virtual Environment');
  expect(manifest.scenePath).toBeUndefined();
  expect(manifest.scenePlanesPath).toBeUndefined();
  expect(manifest.objects).toEqual([]);
});

it('preserves custom simulator environments when enableVR or formFactor vr is set', () => {
  const customEnvironments = [
    {name: 'Custom A', manifestPath: 'data:application/json,%7B%7D'},
    {
      name: 'Custom B',
      manifestPath: 'data:application/json,%7B%22objects%22%3A%5B%5D%7D',
    },
  ];

  const viaMethod = new Options();
  viaMethod.simulator.environments = customEnvironments.map((env) => ({
    ...env,
  }));
  viaMethod.simulator.activeEnvironmentIndex = 1;
  viaMethod.enableVR();
  expect(viaMethod.xrSessionMode).toBe('immersive-vr');
  expect(viaMethod.simulator.environments).toEqual(customEnvironments);
  expect(viaMethod.simulator.activeEnvironmentIndex).toBe(1);

  const viaFormFactor = new Options();
  viaFormFactor.simulator.environments = customEnvironments.map((env) => ({
    ...env,
  }));
  viaFormFactor.simulator.activeEnvironmentIndex = 1;
  viaFormFactor.formFactor = 'vr';
  expect(viaFormFactor.xrSessionMode).toBe('immersive-vr');
  expect(viaFormFactor.simulator.environments).toEqual(customEnvironments);
  expect(viaFormFactor.simulator.activeEnvironmentIndex).toBe(1);
});
