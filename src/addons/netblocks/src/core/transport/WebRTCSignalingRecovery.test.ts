import {afterEach, describe, expect, it, vi} from 'vitest';
import {WebRTCTransport} from './WebRTCTransport';

class Channel extends EventTarget {
  label = 'netblocks';
  readyState = 'connecting';
  binaryType = '';
  ordered = true;
  maxRetransmits = null;
  maxPacketLifeTime = null;
  send = vi.fn();
  open() {
    this.readyState = 'open';
    this.dispatchEvent(new Event('open'));
  }
  close() {
    if (this.readyState !== 'closed') {
      this.readyState = 'closed';
      this.dispatchEvent(new Event('close'));
    }
  }
}
class Peer extends EventTarget {
  static instances: Peer[] = [];
  channel = new Channel();
  constructor() {
    super();
    Peer.instances.push(this);
  }
  createDataChannel() {
    return this.channel;
  }
  async createOffer() {
    return {type: 'offer', sdp: 'test'};
  }
  async setLocalDescription() {}
  close = vi.fn();
}
class Broker extends EventTarget {
  static OPEN = 1;
  static instances: Broker[] = [];
  static rejectNext = false;
  static pending = false;
  readyState = 1;
  readonly id: string;
  send = vi.fn();
  constructor(url: string) {
    super();
    this.id = new URL(url).searchParams.get('id')!;
    Broker.instances.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 1 || Broker.pending) return;
      const reject = this.id.endsWith('_0') || Broker.rejectNext;
      Broker.rejectNext = false;
      this.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({type: reject ? 'ID-TAKEN' : 'OPEN'}),
        })
      );
    });
  }
  close() {
    if (this.readyState !== 3) {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  }
}
let transport: WebRTCTransport;
afterEach(() => {
  transport?.close();
  Broker.instances = [];
  Broker.rejectNext = false;
  Broker.pending = false;
  Peer.instances = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function connect(open = true) {
  vi.stubGlobal('WebSocket', Broker);
  vi.stubGlobal('RTCPeerConnection', Peer);
  transport = new WebRTCTransport();
  await transport.connect({roomId: 'signaling-recovery'});
  await vi.waitFor(() => expect(Peer.instances).toHaveLength(1));
  const peer = Peer.instances[0];
  if (open) peer.channel.open();
  return peer;
}
describe('WebRTC signaling-only recovery', () => {
  it('releases a timed-out probe reservation and cancels a later pending probe on close', async () => {
    vi.useFakeTimers({
      toFake: [
        'Date',
        'performance',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
      ],
    });
    const peer = await connect();
    peer.channel.close();
    Broker.pending = true;
    transport.discoverPeers();
    await Promise.resolve();
    const firstProbe = Broker.instances.at(-1)!;
    await vi.advanceTimersByTimeAsync(3000);
    expect(firstProbe.readyState).toBe(3);
    const count = Broker.instances.length;
    transport.discoverPeers();
    await Promise.resolve();
    expect(Broker.instances).toHaveLength(count + 1);
    transport.close();
    await Promise.resolve();
    expect(Broker.instances.every((socket) => socket.readyState === 3)).toBe(
      true
    );
    expect(Peer.instances).toHaveLength(1);
  });
  it('looks for a peer that left again straight away, not after the idle backoff', async () => {
    vi.useFakeTimers({
      toFake: [
        'Date',
        'performance',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
      ],
    });
    const peer = await connect();
    // A quiet room backs discovery off to its 30 s cap. Leave just after a
    // backed-off tick (ticks land at 92 s and 122 s), so the next scheduled one is ~30 s away.
    await vi.advanceTimersByTimeAsync(124_000);
    const before = Broker.instances.length;
    // The peer in slot 0 reloads: its channel closes and it rejoins the slot.
    peer.channel.close();
    await vi.advanceTimersByTimeAsync(4500);
    const probes = Broker.instances
      .slice(before)
      .filter((socket) => socket.id.endsWith('_0'));
    expect(probes.length).toBeGreaterThan(0);
    expect(Peer.instances).toHaveLength(2);
  });
  it('coalesces repeated broker repairs without closing/recreating healthy data channels', async () => {
    const peer = await connect();
    const id = transport.localPeerId;
    const remote = [...transport.remotePeerIds][0];
    for (let cycle = 0; cycle < 3; cycle++) {
      Broker.instances
        .findLast((socket) => socket.id === id && socket.readyState === 1)!
        .close();
      const count = Broker.instances.length;
      await Promise.all([
        transport.reconnectSignaling(),
        transport.reconnectSignaling(),
      ]);
      expect(Broker.instances).toHaveLength(count + 1);
      expect(Broker.instances.at(-1)!.id).toBe(id);
      expect(transport.remotePeerIds.has(remote)).toBe(true);
      transport.send(new Uint8Array([cycle]), remote);
    }
    expect(peer.channel.send).toHaveBeenCalledTimes(3);
    expect(peer.close).not.toHaveBeenCalled();
    expect(Peer.instances).toHaveLength(1);
  });
  it('cancels an in-flight reopen on disposal without reviving signaling', async () => {
    await connect();
    Broker.instances
      .findLast(
        (socket) =>
          socket.id === transport.localPeerId && socket.readyState === 1
      )!
      .close();
    Broker.pending = true;
    const pending = transport.reconnectSignaling();
    await Promise.resolve();
    transport.close();
    await expect(pending).rejects.toThrow();
    expect(Broker.instances.every((socket) => socket.readyState === 3)).toBe(
      true
    );
    await expect(transport.reconnectSignaling()).rejects.toThrow('not open');
  });
});
