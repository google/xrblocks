import * as xb from 'xrblocks';

import {GNMBodyScene} from './GNMBodyScene.js';

const options = new xb.Options();
options.enableReticles();
options.enableHandsVisualization();
options.setAppTitle('GNM Body');
options.setAppDescription(
  'Meet a parametric human at life size: shape it, animate it and pose it by hand.'
);

document.addEventListener('DOMContentLoaded', async () => {
  // With ?rendererBackend=webgpu, the UI kit needs its WebGPU materials before
  // the first panel is created.
  if (options.rendererBackend === 'webgpu') {
    await import('@pmndrs/uikit/webgpu');
  }
  // A life-size body needs open floor, which the museum room has.
  options.simulator.activeEnvironmentIndex =
    options.simulator.environments.findIndex(({name}) => name === 'Museum');
  xb.add(new GNMBodyScene());
  xb.init(options);
});
