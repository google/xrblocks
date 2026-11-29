import {
  createHello,
  REMOTE_CONTROL_DEFAULT_SESSION_ID,
  isRemoteControlResponse,
  parseRemoteControlMessage,
  type RemoteControlCallToolRequest,
  type RemoteControlRequest,
  type RemoteControlResponse,
} from './RemoteControlProtocol';
import type {EmbodiedControlStep, XRCompoundControl} from '../embodied-control';
import {
  REMOTE_CONTROL_BUILT_IN_TOOL_NAMES,
  type RemoteControlCameraToolArgs,
  type RemoteControlClickToolArgs,
  type RemoteControlLookAtTargetToolArgs,
  type RemoteControlPointToToolArgs,
  type RemoteControlReachToToolArgs,
  type RemoteControlScreenshotToolArgs,
  type RemoteControlTarget,
  type RemoteControlTeleportToToolArgs,
} from './built-in-tools';

const BUILT_IN_TOOLS = REMOTE_CONTROL_BUILT_IN_TOOL_NAMES;

type PendingRequest = {
  resolve: (response: RemoteControlResponse) => void;
  reject: (reason?: unknown) => void;
  timeoutId?: ReturnType<typeof setTimeout>;
};

type PageWaiter = {
  resolve: () => void;
  reject: (reason?: unknown) => void;
};

type ClientSocketState =
  | {kind: 'disconnected'}
  | {
      kind: 'connecting';
      ws: WebSocket;
      generation: number;
      detach: () => void;
      rejectConnect: (reason: Error) => void;
    }
  | {
      kind: 'connected-waiting' | 'simulator-ready';
      ws: WebSocket;
      generation: number;
      detach: () => void;
    }
  | {kind: 'closed'};

export type RemoteControlClientState = ClientSocketState['kind'];

export type RemoteControlClientOptions = {
  url?: string;
  sessionId?: string;
  WebSocketConstructor?: typeof WebSocket;
  requestTimeoutMs?: number;
};

function createRequestId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2, 12);
}

export class RemoteControlClient {
  private clientState: ClientSocketState = {kind: 'disconnected'};
  private generation = 0;
  private pending = new Map<string, PendingRequest>();
  private waiters: PageWaiter[] = [];
  private readonly url: string;
  private readonly sessionId: string;
  private readonly WebSocketConstructor: typeof WebSocket;
  private readonly requestTimeoutMs?: number;

  constructor(options: string | RemoteControlClientOptions = {}) {
    if (typeof options === 'string') {
      this.url = options;
      this.sessionId = REMOTE_CONTROL_DEFAULT_SESSION_ID;
      this.WebSocketConstructor = WebSocket;
    } else {
      this.url = options.url ?? 'ws://127.0.0.1:8791';
      this.sessionId = options.sessionId ?? REMOTE_CONTROL_DEFAULT_SESSION_ID;
      this.WebSocketConstructor = options.WebSocketConstructor ?? WebSocket;
      this.requestTimeoutMs = options.requestTimeoutMs;
    }
  }

  get state(): RemoteControlClientState {
    return this.clientState.kind;
  }

  connect(): Promise<void> {
    this.teardownActiveSocket(
      new Error('RemoteControlClient connection replaced.'),
      {rejectWaiters: false}
    );

    const generation = ++this.generation;
    const ws = new this.WebSocketConstructor(this.url);

    return new Promise((resolve, reject) => {
      let settled = false;

      const onMessage = (event: MessageEvent) => {
        if (!this.isCurrentSocket(ws, generation)) return;
        this.handleMessage(event, ws, generation);
      };

      const onClose = () => {
        if (!this.isCurrentSocket(ws, generation)) return;
        detach();
        this.clientState = {kind: 'closed'};
        const error = new Error('RemoteControlClient connection closed.');
        this.rejectAllPending(error);
        this.rejectAllWaiters(error);
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      const onOpen = () => {
        ws.removeEventListener('open', onOpen);
        ws.removeEventListener('error', onError);
        if (!this.isCurrentSocket(ws, generation)) return;
        this.clientState = {
          kind: 'connected-waiting',
          ws,
          generation,
          detach,
        };
        ws.send(JSON.stringify(createHello('client', this.sessionId)));
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const onError = () => {
        ws.removeEventListener('open', onOpen);
        ws.removeEventListener('error', onError);
        if (!this.isCurrentSocket(ws, generation)) return;
        detach();
        this.clientState = {kind: 'closed'};
        const error = new Error('RemoteControlClient failed to connect.');
        this.rejectAllPending(error);
        this.rejectAllWaiters(error);
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      const detach = () => {
        ws.removeEventListener('open', onOpen);
        ws.removeEventListener('error', onError);
        ws.removeEventListener('message', onMessage);
        ws.removeEventListener('close', onClose);
      };

      const rejectConnect = (error: Error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      this.clientState = {
        kind: 'connecting',
        ws,
        generation,
        detach,
        rejectConnect,
      };
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.addEventListener('open', onOpen);
      ws.addEventListener('error', onError);
    });
  }

  close() {
    this.generation++;
    const error = new Error('RemoteControlClient connection closed.');
    this.teardownActiveSocket(error, {rejectWaiters: true});
    this.clientState = {kind: 'closed'};
  }

  waitForPage(): Promise<void> {
    if (this.clientState.kind === 'simulator-ready') {
      return Promise.resolve();
    }
    if (this.clientState.kind === 'closed') {
      return Promise.reject(
        new Error('RemoteControlClient connection closed.')
      );
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({resolve, reject});
    });
  }

  /** @deprecated Use waitForPage(). */
  waitForSimulator(): Promise<void> {
    return this.waitForPage();
  }

  step(step: EmbodiedControlStep) {
    return this.callTool(BUILT_IN_TOOLS.step, step);
  }

  apply(control: XRCompoundControl) {
    return this.callTool(BUILT_IN_TOOLS.applyControl, {control});
  }

  teleportTo(
    target: RemoteControlTarget,
    options?: RemoteControlTeleportToToolArgs['options']
  ) {
    return this.callTool(BUILT_IN_TOOLS.teleportTo, {target, options});
  }

  lookAtTarget(
    target: RemoteControlTarget,
    options?: RemoteControlLookAtTargetToolArgs['options']
  ) {
    return this.callTool(BUILT_IN_TOOLS.lookAtTarget, {target, options});
  }

  pointTo(
    handIndex: number,
    target: RemoteControlTarget,
    options?: RemoteControlPointToToolArgs['options']
  ) {
    return this.callTool(BUILT_IN_TOOLS.pointTo, {handIndex, target, options});
  }

  reachTo(
    handIndex: number,
    target: RemoteControlTarget,
    options?: RemoteControlReachToToolArgs['options']
  ) {
    return this.callTool(BUILT_IN_TOOLS.reachTo, {handIndex, target, options});
  }

  click(
    handIndex?: RemoteControlClickToolArgs['handIndex'],
    options?: RemoteControlClickToolArgs['options']
  ) {
    return this.callTool(BUILT_IN_TOOLS.click, {handIndex, options});
  }

  getCamera(args?: RemoteControlCameraToolArgs) {
    return this.callTool(BUILT_IN_TOOLS.getCamera, args ?? {});
  }

  getHands() {
    return this.callTool(BUILT_IN_TOOLS.getHands, {});
  }

  getScreenshot(args?: RemoteControlScreenshotToolArgs) {
    return this.callTool(BUILT_IN_TOOLS.getScreenshot, args ?? {});
  }

  getSimulatorState() {
    return this.callTool(BUILT_IN_TOOLS.getSimulatorState, {});
  }

  callTool(name: string, args?: unknown) {
    return this.request({
      id: createRequestId(),
      type: 'callTool',
      name,
      args,
    } satisfies RemoteControlCallToolRequest);
  }

  ping() {
    return this.request({
      id: createRequestId(),
      type: 'ping',
    });
  }

  request(request: RemoteControlRequest): Promise<RemoteControlResponse> {
    if (
      (this.clientState.kind !== 'connected-waiting' &&
        this.clientState.kind !== 'simulator-ready') ||
      this.clientState.ws.readyState !== this.WebSocketConstructor.OPEN
    ) {
      return Promise.reject(new Error('RemoteControlClient is not connected.'));
    }

    const ws = this.clientState.ws;
    return new Promise((resolve, reject) => {
      const entry: PendingRequest = {resolve, reject};
      if (
        this.requestTimeoutMs !== undefined &&
        Number.isFinite(this.requestTimeoutMs) &&
        this.requestTimeoutMs > 0
      ) {
        entry.timeoutId = setTimeout(() => {
          if (!this.pending.delete(request.id)) return;
          reject(
            new Error(
              `RemoteControlClient request "${request.id}" timed out after ${this.requestTimeoutMs}ms.`
            )
          );
        }, this.requestTimeoutMs);
      }
      this.pending.set(request.id, entry);
      try {
        ws.send(JSON.stringify(request));
      } catch (error) {
        if (entry.timeoutId !== undefined) clearTimeout(entry.timeoutId);
        this.pending.delete(request.id);
        reject(error);
      }
    });
  }

  private isCurrentSocket(ws: WebSocket, generation: number): boolean {
    return (
      (this.clientState.kind === 'connecting' ||
        this.clientState.kind === 'connected-waiting' ||
        this.clientState.kind === 'simulator-ready') &&
      this.clientState.ws === ws &&
      this.clientState.generation === generation
    );
  }

  private handleMessage(
    event: MessageEvent,
    ws: WebSocket,
    generation: number
  ) {
    let message: unknown;
    try {
      message = parseRemoteControlMessage(event.data);
    } catch {
      return;
    }

    if (message && typeof message === 'object') {
      const messageType = (message as {type?: unknown}).type;
      if (messageType === 'simulatorReady') {
        if (
          this.clientState.kind === 'connected-waiting' ||
          this.clientState.kind === 'simulator-ready'
        ) {
          this.clientState = {
            kind: 'simulator-ready',
            ws,
            generation,
            detach: this.clientState.detach,
          };
          for (const waiter of this.waiters.splice(0)) waiter.resolve();
        }
        return;
      }

      if (messageType === 'simulatorDisconnected') {
        if (this.clientState.kind === 'simulator-ready') {
          this.clientState = {
            kind: 'connected-waiting',
            ws,
            generation,
            detach: this.clientState.detach,
          };
        }
        return;
      }
    }

    if (!isRemoteControlResponse(message)) return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (pending.timeoutId !== undefined) clearTimeout(pending.timeoutId);
    pending.resolve(message);
  }

  private teardownActiveSocket(
    error: Error,
    options: {rejectWaiters: boolean}
  ) {
    if (
      this.clientState.kind === 'connecting' ||
      this.clientState.kind === 'connected-waiting' ||
      this.clientState.kind === 'simulator-ready'
    ) {
      const active = this.clientState;
      active.detach();
      try {
        active.ws.close();
      } catch {
        // Ignore close errors during teardown.
      }
      if (active.kind === 'connecting') {
        active.rejectConnect(error);
      }
    }
    this.rejectAllPending(error);
    if (options.rejectWaiters) {
      this.rejectAllWaiters(error);
    }
  }

  private rejectAllPending(error: Error) {
    for (const [, pending] of this.pending) {
      if (pending.timeoutId !== undefined) clearTimeout(pending.timeoutId);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private rejectAllWaiters(error: Error) {
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(error);
    }
  }
}
