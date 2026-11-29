import {PermissionsManager} from './PermissionsManager';
import {
  WebXRSessionEventType,
  WebXRSessionManager,
} from './WebXRSessionManager';

const XRBUTTON_WRAPPER_ID = 'XRButtonWrapper';
const XRBUTTON_CLASS = 'XRButton';

export type XRButtonState =
  | 'initializing'
  | 'unsupported'
  | 'ready'
  | 'entering-xr'
  | 'xr-active'
  | 'ending-xr'
  | 'starting-simulator'
  | 'disposed';

type ButtonState =
  | {kind: 'initializing'}
  | {kind: 'unsupported'}
  | {kind: 'ready'}
  | {kind: 'entering-xr'; attemptId: number}
  | {kind: 'xr-active'}
  | {kind: 'ending-xr'}
  | {kind: 'starting-simulator'}
  | {kind: 'disposed'};

export class XRButton {
  public domElement = document.createElement('div');
  public simulatorButtonElement = document.createElement('button');
  public xrButtonElement = document.createElement('button');
  private errorElement = document.createElement('p');
  private buttonState: ButtonState = {kind: 'initializing'};
  private nextAttemptId = 0;

  constructor(
    private sessionManager: WebXRSessionManager,
    private permissionsManager: PermissionsManager,
    private appTitle = '',
    private appDescription = '',
    private startText = 'ENTER XR',
    private endText = 'END XR',
    private invalidText = 'XR NOT SUPPORTED',
    private startSimulatorText = 'START SIMULATOR',
    showEnterSimulatorButton = false,
    public startSimulator: () => void | Promise<unknown> = () => {},
    private permissions = {
      geolocation: false,
      camera: false,
      microphone: false,
    }
  ) {
    this.domElement.id = XRBUTTON_WRAPPER_ID;
    this.createXRAppTitle();
    this.createXRAppDescription();
    this.createXRButtonElement();

    if (showEnterSimulatorButton) {
      this.createSimulatorButton();
    }
    this.createErrorElement();

    this.sessionManager.addEventListener(
      WebXRSessionEventType.UNSUPPORTED,
      this.onUnsupported
    );
    this.sessionManager.addEventListener(
      WebXRSessionEventType.READY,
      this.onReady
    );
    this.sessionManager.addEventListener(
      WebXRSessionEventType.SESSION_START,
      this.onSessionStart
    );
    this.sessionManager.addEventListener(
      WebXRSessionEventType.SESSION_END,
      this.onSessionEnd
    );
    this.sessionManager.addEventListener(
      WebXRSessionEventType.SESSION_ERROR,
      this.onSessionError
    );

    // Sync initial UI state in case sessionManager already initialized before XRButton was constructed.
    this.syncFromSessionManager();
  }

  public get state(): XRButtonState {
    return this.buttonState.kind;
  }

  private isDisposed(): boolean {
    return this.buttonState.kind === 'disposed';
  }

  private onUnsupported = () => this.showXRNotSupported();
  private onReady = () => this.onSessionReady();
  private onSessionStart = () => this.onSessionStarted();
  private onSessionEnd = () => this.onSessionEnded();
  private onSessionError = (event: {error: unknown}) =>
    this.handleXRError(event.error);

  private clearError() {
    this.errorElement.textContent = '';
    this.errorElement.hidden = true;
  }

  private setErrorText(error: unknown, mode: 'XR' | 'Simulator') {
    const detail =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : String(error);
    this.errorElement.textContent = `${mode} could not start. ${detail}`;
    this.errorElement.hidden = false;
  }

  private deriveStateFromSessionManager(): ButtonState {
    switch (this.sessionManager.state) {
      case 'uninitialized':
      case 'initializing':
        return {kind: 'initializing'};
      case 'unsupported':
        return {kind: 'unsupported'};
      case 'ready':
        return {kind: 'ready'};
      case 'requesting':
      case 'attaching':
        return {kind: 'entering-xr', attemptId: ++this.nextAttemptId};
      case 'active':
        return {kind: 'xr-active'};
      case 'ending':
        return {kind: 'ending-xr'};
      case 'disposing':
      case 'disposed':
        return {kind: 'unsupported'};
    }
  }

  private syncFromSessionManager() {
    if (this.buttonState.kind === 'disposed') return;
    this.transitionTo(this.deriveStateFromSessionManager());
  }

  private transitionTo(nextState: ButtonState) {
    if (this.buttonState.kind === 'disposed') return;
    this.buttonState = nextState;
    this.renderState();
  }

  private renderState() {
    const button = this.xrButtonElement;
    switch (this.buttonState.kind) {
      case 'initializing':
        button.style.display = '';
        button.textContent = '...';
        button.disabled = true;
        button.onclick = null;
        this.simulatorButtonElement.disabled = false;
        break;

      case 'unsupported':
        button.style.display = '';
        button.textContent = this.invalidText;
        button.disabled = true;
        button.onclick = null;
        this.simulatorButtonElement.disabled = false;
        break;

      case 'ready':
        button.style.display = '';
        button.innerHTML = this.startText;
        button.disabled = false;
        button.onclick = this.onEnterXRClick;
        this.simulatorButtonElement.disabled = false;
        break;

      case 'entering-xr':
        button.style.display = '';
        button.textContent = 'ENTERING XR...';
        button.disabled = true;
        button.onclick = null;
        this.simulatorButtonElement.disabled = true;
        break;

      case 'xr-active':
        button.style.display = '';
        button.innerHTML = this.endText;
        button.disabled = false;
        button.onclick = this.onEndXRClick;
        this.simulatorButtonElement.disabled = true;
        break;

      case 'ending-xr':
        button.style.display = '';
        button.textContent = 'ENDING XR...';
        button.disabled = true;
        button.onclick = null;
        this.simulatorButtonElement.disabled = true;
        break;

      case 'starting-simulator':
        button.style.display = '';
        if (this.sessionManager.state === 'unsupported') {
          button.textContent = this.invalidText;
        } else if (this.sessionManager.isXRSupported() === true) {
          button.innerHTML = this.startText;
        } else {
          button.textContent = '...';
        }
        button.disabled = true;
        button.onclick = null;
        this.simulatorButtonElement.disabled = true;
        break;

      case 'disposed':
        button.disabled = true;
        button.onclick = null;
        this.simulatorButtonElement.disabled = true;
        this.simulatorButtonElement.onclick = null;
        break;
    }
  }

  private createErrorElement() {
    this.errorElement.className = 'XRButtonError';
    this.errorElement.setAttribute('role', 'alert');
    this.errorElement.style.maxWidth = 'min(90vw, 40rem)';
    this.errorElement.hidden = true;
    this.domElement.appendChild(this.errorElement);
  }

  private handleXRError(error: unknown) {
    if (this.buttonState.kind === 'disposed') return;
    this.setErrorText(error, 'XR');
    if (this.buttonState.kind === 'starting-simulator') {
      this.renderState();
      return;
    }
    this.syncFromSessionManager();
  }

  private createSimulatorButton() {
    this.simulatorButtonElement.classList.add(XRBUTTON_CLASS);
    this.simulatorButtonElement.innerText = this.startSimulatorText;
    this.simulatorButtonElement.onclick = async () => {
      if (this.isDisposed() || this.simulatorButtonElement.disabled) {
        return;
      }
      this.setSimulatorStarting(true);
      this.clearError();
      try {
        await this.startSimulator();
        if (!this.isDisposed()) this.domElement.remove();
      } catch (error) {
        if (this.isDisposed()) return;
        this.setSimulatorStarting(false);
        this.setErrorText(error, 'Simulator');
      }
    };
    this.domElement.appendChild(this.simulatorButtonElement);
  }

  private createXRAppTitle() {
    if (!this.appTitle) {
      return;
    }
    const appTitle = document.createElement('h1');
    appTitle.textContent = this.appTitle;
    this.domElement.appendChild(appTitle);
  }

  private createXRAppDescription() {
    if (!this.appDescription) {
      return;
    }
    const appDescription = document.createElement('h4');
    appDescription.textContent = this.appDescription;
    this.domElement.appendChild(appDescription);
  }

  private createXRButtonElement() {
    this.xrButtonElement.classList.add(XRBUTTON_CLASS);
    this.xrButtonElement.disabled = true;
    this.xrButtonElement.textContent = '...';
    this.domElement.appendChild(this.xrButtonElement);
  }

  private onEnterXRClick = () => {
    if (this.buttonState.kind !== 'ready') return;
    this.clearError();
    const attemptId = ++this.nextAttemptId;
    this.transitionTo({kind: 'entering-xr', attemptId});

    const allowsVideoFallback = this.sessionManager
      .getSessionOptions()
      ?.optionalFeatures?.includes('camera-access');

    this.permissionsManager
      .checkAndRequestPermissions(this.permissions, {
        allowVideoFallback: allowsVideoFallback,
      })
      .then((result) => {
        if (
          this.buttonState.kind !== 'entering-xr' ||
          this.buttonState.attemptId !== attemptId
        ) {
          return;
        }
        if (result.granted) {
          this.sessionManager.startSession();
        } else {
          this.handleXRError(
            new Error(result.error || 'Browser permission was not granted.')
          );
        }
      })
      .catch((error) => {
        if (
          this.buttonState.kind !== 'entering-xr' ||
          this.buttonState.attemptId !== attemptId
        ) {
          return;
        }
        this.handleXRError(error);
      });
  };

  private onEndXRClick = () => {
    if (this.buttonState.kind !== 'xr-active') return;
    this.transitionTo({kind: 'ending-xr'});
    void this.sessionManager.endSession().catch((error) => {
      if (this.buttonState.kind !== 'ending-xr') return;
      this.handleXRError(error);
    });
  };

  private onSessionReady() {
    if (this.buttonState.kind === 'disposed') return;
    if (this.buttonState.kind === 'starting-simulator') {
      this.renderState();
      return;
    }
    this.clearError();
    this.transitionTo({kind: 'ready'});
  }

  private showXRNotSupported() {
    if (this.buttonState.kind === 'disposed') return;
    if (this.buttonState.kind === 'starting-simulator') {
      this.renderState();
      return;
    }
    this.transitionTo({kind: 'unsupported'});
  }

  private onSessionStarted() {
    if (this.buttonState.kind === 'disposed') return;
    this.clearError();
    this.transitionTo({kind: 'xr-active'});
  }

  private onSessionEnded() {
    if (this.buttonState.kind === 'disposed') return;
    this.onSessionReady();
  }

  setSimulatorStarting(starting: boolean) {
    if (this.buttonState.kind === 'disposed') return;
    if (starting) {
      if (
        this.buttonState.kind === 'initializing' ||
        this.buttonState.kind === 'unsupported' ||
        this.buttonState.kind === 'ready'
      ) {
        this.transitionTo({kind: 'starting-simulator'});
      }
      return;
    }

    // Only exit starting-simulator; never re-enable buttons during entering-xr / xr-active / ending-xr.
    if (this.buttonState.kind === 'starting-simulator') {
      this.syncFromSessionManager();
    }
  }

  dispose() {
    if (this.buttonState.kind === 'disposed') return;
    this.buttonState = {kind: 'disposed'};
    this.sessionManager.removeEventListener(
      WebXRSessionEventType.UNSUPPORTED,
      this.onUnsupported
    );
    this.sessionManager.removeEventListener(
      WebXRSessionEventType.READY,
      this.onReady
    );
    this.sessionManager.removeEventListener(
      WebXRSessionEventType.SESSION_START,
      this.onSessionStart
    );
    this.sessionManager.removeEventListener(
      WebXRSessionEventType.SESSION_END,
      this.onSessionEnd
    );
    this.sessionManager.removeEventListener(
      WebXRSessionEventType.SESSION_ERROR,
      this.onSessionError
    );
    this.renderState();
    this.domElement.remove();
  }
}
