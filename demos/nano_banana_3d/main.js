import * as xb from 'xrblocks';

import {NanoBanana3DDemo} from './NanoBanana3DDemo.js';

const params = new URLSearchParams(window.location.search);
const isOfflineDemo = params.has('demo');

const options = new xb.Options();
options.enableAI();
options.ai.promptForApiKey = !isOfflineDemo;

options.permissions.microphone = true;
options.sound.speechRecognizer.enabled = true;
options.sound.speechRecognizer.continuous = false;
options.sound.speechRecognizer.interimResults = true;
options.sound.speechRecognizer.playSimulatorActivationSounds = true;

options.reticles.enabled = true;
options.xrButton.showEnterSimulatorButton = true;
options.setAppTitle('3D Object Generation with Nano Banana');
options.setAppDescription(
  'Speak an object to generate a 4-angle 2K texture, depth, and normal sheet ' +
    'with Gemini Nano Banana 3 and reconstruct a manipulable 3D mesh.'
);

xb.add(new NanoBanana3DDemo());
await xb.init(options);
