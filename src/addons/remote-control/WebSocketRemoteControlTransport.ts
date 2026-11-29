import {
  createHello,
  REMOTE_CONTROL_DEFAULT_SESSION_ID,
  isRemoteControlRequest,
  parseRemoteControlMessage,
  type RemoteControlOutgoingMessage,
  type RemoteControlRequest,
  type RemoteControlResponse,
} from './RemoteControlProtocol';

export type WebSocketRemoteControlTransportOptions = {
  url?: string;
  sessionId?: string;
  reconnect?: boolean;
  reconnectDelayMs?: number;
};

export type RemoteControlCommandHandler = (
  command: RemoteControlRequest
) => Promise<RemoteControlResponse>;

type TransportState =
  | {kind: 'idle'}
  | {
      kind: 'connecting' | 'open';
      ws: WebSocket;
      generation: number;
      detach: () => void;
    }
  | {
      kind: 'reconnect-scheduled';
      timerId: ReturnType<typeof setTimeout>;
      generation: number;
    }
  | {kind: 'stopped'};

export type WebSocketRemoteControlTransportState = TransportState['kind'];

export class WebSocketRemoteControlTransport {
  private transportState: TransportState = {kind: 'idle'};
  private generation = 0;
  private readonly url: string;
  private readonly sessionId: string;
  private readonly reconnect: boolean;
  private readonly reconnectDelayMs: number;
  private simulatorReady = false;

  constructor(
    options: WebSocketRemoteControlTransportOptions,
    private handleRequest: RemoteControlCommandHandler
  ) {
    this.url = options.url ?? 'ws://127.0.0.1:8791';
    this.sessionId = options.sessionId ?? REMOTE_CONTROL_DEFAULT_SESSION_ID;
    this.reconnect = options.reconnect ?? false;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 1000;
  }

  get state(): WebSocketRemoteControlTransportState {
    return this.transportState.kind;
  }

  connect() {
    this.clearCurrentConnection();
    const generation = ++this.generation;
    const ws = new WebSocket(this.url);

    const onOpen = () => {
      if (!this.isCurrentSocket(ws, generation)) return;
      this.transportState = {kind: 'open', ws, generation, detach};
      if (this.simulatorReady) {
        this.sendToSocket(
          ws,
          generation,
          createHello('simulator', this.sessionId)
        );
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (!this.isCurrentSocket(ws, generation)) return;
      void this.handleMessage(event, ws, generation);
    };

    const onClose = () => {
      if (!this.isCurrentSocket(ws, generation)) return;
      detach();
      if (!this.reconnect) {
        this.transportState = {kind: 'idle'};
        return;
      }
      const timerId = setTimeout(() => {
        if (
          this.transportState.kind !== 'reconnect-scheduled' ||
          this.transportState.generation !== generation
        ) {
          return;
        }
        this.connect();
      }, this.reconnectDelayMs);
      this.transportState = {
        kind: 'reconnect-scheduled',
        timerId,
        generation,
      };
    };

    const onError = () => {
      // Browser WebSocket implementations surface reconnect-relevant state on close.
    };

    const detach = () => {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('close', onClose);
      ws.removeEventListener('error', onError);
    };

    this.transportState = {kind: 'connecting', ws, generation, detach};
    ws.addEventListener('open', onOpen);
    ws.addEventListener('message', onMessage);
    ws.addEventListener('close', onClose);
    ws.addEventListener('error', onError);
  }

  disconnect() {
    this.generation++;
    this.clearCurrentConnection();
    this.transportState = {kind: 'stopped'};
  }

  announceSimulatorReady() {
    this.simulatorReady = true;
    if (this.transportState.kind === 'open') {
      this.sendToSocket(
        this.transportState.ws,
        this.transportState.generation,
        createHello('simulator', this.sessionId)
      );
    }
  }

  private isCurrentSocket(ws: WebSocket, generation: number): boolean {
    return (
      (this.transportState.kind === 'connecting' ||
        this.transportState.kind === 'open') &&
      this.transportState.ws === ws &&
      this.transportState.generation === generation
    );
  }

  private clearCurrentConnection() {
    if (this.transportState.kind === 'reconnect-scheduled') {
      clearTimeout(this.transportState.timerId);
    } else if (
      this.transportState.kind === 'connecting' ||
      this.transportState.kind === 'open'
    ) {
      const {ws, detach} = this.transportState;
      detach();
      try {
        ws.close();
      } catch {
        // Ignore close errors during teardown.
      }
    }
  }

  private async handleMessage(
    event: MessageEvent,
    ws: WebSocket,
    generation: number
  ) {
    let message: unknown;
    try {
      message = parseRemoteControlMessage(event.data);
    } catch (error) {
      this.sendError(ws, generation, undefined, 'parse_error', error);
      return;
    }

    if (!isRemoteControlRequest(message)) {
      this.sendError(
        ws,
        generation,
        (message as {id?: string} | undefined)?.id,
        'invalid_request',
        new Error('Invalid remote-control request payload')
      );
      return;
    }

    try {
      this.sendToSocket(ws, generation, await this.handleRequest(message));
    } catch (error) {
      this.sendError(ws, generation, message.id, 'execution_error', error);
    }
  }

  private sendToSocket(
    ws: WebSocket,
    generation: number,
    message: RemoteControlOutgoingMessage
  ) {
    if (!this.isCurrentSocket(ws, generation)) return;
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(message));
  }

  private sendError(
    ws: WebSocket,
    generation: number,
    id: string | undefined,
    code: string,
    error: unknown
  ) {
    this.sendToSocket(ws, generation, {
      type: 'response',
      id: id ?? '',
      ok: false,
      error: {
        code,
        message: error instanceof Error ? error.message : String(error),
      },
    });
  }
}
