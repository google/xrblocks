import * as THREE from 'three';
import * as xb from 'xrblocks';

/**
 * Demonstrates summoning, dismissing, and reading the host OS system keyboard
 * (such as Gboard on Android XR) via a DOM text input controlled by spatial UI.
 *
 * This template targets immersive WebXR (`options.formFactor = 'xr'`) and
 * disables the desktop simulator.
 */
class SystemKeyboardScene extends xb.Script {
  constructor() {
    super();
    this.card = null;
    this.textInput = null;
    this.displayText = null;
  }

  init() {
    this.add(new THREE.HemisphereLight(0xffffff, 0x666666, 3));

    this.textInput = document.getElementById('main-input');

    this.displayText = new xb.UIText({
      text: 'Press "Get Text" to see value',
      style: {fontSize: 22, color: '#ffffff', textAlign: 'center'},
    });

    this.card = new xb.UICard({
      size: {width: 0.65, height: 'auto'},
      manipulation: true,
      edge: true,
      style: {flexDirection: 'column', gap: 16, padding: 24},
      children: [
        new xb.UIButton({
          label: 'Summon Keyboard',
          style: {width: '100%', fontSize: 22},
          onClick: () => {
            // Blur first so re-focusing triggers a fresh focus transition if the
            // user already dismissed the OS keyboard while the input kept focus.
            this.textInput?.blur();
            this.textInput?.focus();
          },
        }),
        new xb.UIButton({
          label: 'Hide Keyboard',
          style: {width: '100%', fontSize: 22},
          onClick: () => {
            this.textInput?.blur();
          },
        }),
        new xb.UIButton({
          label: 'Get Text',
          style: {width: '100%', fontSize: 22},
          onClick: () => {
            this.updateDisplayText();
          },
        }),
        this.displayText,
        new xb.UIExitButton(),
      ],
    });
    this.card.position.set(0, 0, -1.1);
    this.card.add(
      new xb.PlaceInFront({
        onPlaced: () => {
          if (xb.core.renderer?.xr?.isPresenting) {
            this.setSessionActive(true);
          }
        },
      })
    );
    this.add(this.card);

    this.setSessionActive(false);
  }

  onXRSessionStarted() {
    this.setSessionActive(false);
  }

  onXRSessionEnded() {
    this.textInput?.blur();
    this.setSessionActive(false);
  }

  setSessionActive(active) {
    if (this.card) this.card.visible = active;
    if (this.textInput) this.textInput.hidden = !active;
  }

  /**
   * Reads the current value from the HTML text input and updates the spatial UI.
   */
  updateDisplayText() {
    if (this.textInput && this.displayText) {
      this.displayText.text = `Value: ${this.textInput.value}`;
    }
  }
}

const options = new xb.Options();
options.formFactor = 'xr';
options.setAppTitle('System Keyboard');
options.setAppDescription(
  'Open on a WebXR headset to test the host OS system keyboard.'
);
xb.add(new SystemKeyboardScene());
await xb.init(options);
