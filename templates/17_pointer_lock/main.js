import * as THREE from 'three';
import * as xb from 'xrblocks';

const BUTTON_COLORS = {
  locked: {base: '#ca6673', hover: '#d87a86', active: '#b2505d'},
  unlocked: {base: '#4796e3', hover: '#5fa8ee', active: '#367ec7'},
};

/**
 * Demonstrates first-person pointer lock navigation and spatial UI interaction.
 *
 * This template requires the desktop simulator (`options.formFactor = 'desktop'`)
 * and starts in `SimulatorMode.POINTER_LOCK`.
 */
class MainScript extends xb.Script {
  init() {
    this.add(new THREE.HemisphereLight(0xffffff, 0x666666, 3));

    this.createUI();

    document.addEventListener('pointerlockchange', this.updateStatus);
    this.updateStatus();
  }

  updateStatus = () => {
    const canvas = xb.core.renderer?.domElement;
    const isLocked = Boolean(canvas && document.pointerLockElement === canvas);
    const colors = isLocked ? BUTTON_COLORS.locked : BUTTON_COLORS.unlocked;
    this.statusText.text = `Pointer Status: ${isLocked ? 'LOCKED' : 'UNLOCKED'}`;
    this.button.label = isLocked ? 'Unlock Pointer' : 'Lock Pointer';
    this.button.style.backgroundColor = colors.base;
    this.button.style[':hover'] = {backgroundColor: colors.hover};
    this.button.style[':active'] = {backgroundColor: colors.active};
  };

  createUI() {
    const card = new xb.UICard({size: {width: 1.2, height: 0.8}});
    card.name = 'StatusCard';
    card.position.set(0, 0, -1.5);
    card.add(new xb.PlaceInFront());
    this.add(card);

    const panel = new xb.UIPanel({
      style: {
        width: '100%',
        height: '100%',
        backgroundColor: 'rgba(20, 20, 20, 0.8)',
        padding: 50,
        borderRadius: 30,
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 50,
      },
    });
    card.add(panel);

    this.statusText = new xb.UIText({
      text: 'Pointer Status: UNLOCKED',
      style: {fontSize: 48, color: 'white'},
    });
    panel.add(this.statusText);

    this.button = new xb.UIButton({
      label: 'Lock Pointer',
      onClick: () => {
        const canvas = xb.core.renderer?.domElement;
        if (!canvas) return;
        if (document.pointerLockElement !== canvas) {
          Promise.resolve(canvas.requestPointerLock?.()).catch((error) => {
            console.warn('Pointer lock request failed:', error);
          });
        } else {
          document.exitPointerLock?.();
        }
      },
      style: {
        width: 360,
        height: 120,
        borderRadius: 20,
        justifyContent: 'center',
        alignItems: 'center',
        color: 'white',
        fontSize: 40,
      },
    });
    panel.add(this.button);
  }

  dispose() {
    super.dispose();
    document.removeEventListener('pointerlockchange', this.updateStatus);
    const canvas = xb.core.renderer?.domElement;
    if (canvas && document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    }
  }
}

const options = new xb.Options();
options.formFactor = 'desktop';
options.setAppTitle('Pointer Lock');
options.simulator.defaultMode = xb.SimulatorMode.POINTER_LOCK;

xb.add(new MainScript());
await xb.init(options);
