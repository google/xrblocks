import * as THREE from 'three';
import * as xb from 'xrblocks';
import type {UserEventDetail} from 'xrblocks/addons/netblocks/src/index.js';
import {BroadcastChannelTransport} from 'xrblocks/addons/netblocks/src/index.js';

import {LipsyncMouth} from 'xrblocks/addons/lipsync/index.js';

import {NetSample} from './Sample.js';

/**
 * NetblocksLipsyncSample.
 *
 * Multiplayer demo: every remote peer's voice stream drives the face
 * that netblocks already attaches to their avatar. Opens this page in
 * two browser tabs and the avatars visibly speak with each other's
 * voices.
 *
 * The static face (eyes + closed mouth) is part of netblocks's default
 * avatar — it appears the moment a peer joins, regardless of whether
 * they ever enable voice. This sample only adds the audio→viseme
 * driver: a per-peer `LipsyncMouth` whose `target` is that face.
 *
 * Uses `BroadcastChannelTransport` for zero-broker two-tab demos. Click
 * the room-code "Start new room" button in the top-left to switch to
 * the WebRTC transport for cross-machine multiplayer.
 *
 * One shared `AudioContext` is reused across all peer drivers so the
 * browser doesn't run out of context slots when more than a handful of
 * peers join.
 */
class NetblocksLipsyncSample extends NetSample {
  private sharedCtx = THREE.AudioContext.getContext() as AudioContext;
  // Per-peer audio→viseme driver. Created on `voice.onTrack`, removed
  // on `voice.onTrackRemoved` or `user-leave`. We never own the face
  // itself — that's the avatar's `face` field.
  private drivers = new Map<string, LipsyncMouth>();
  private domBtn?: HTMLButtonElement;
  private spatialBtn?: xb.UIButton;
  private spatialStatus?: xb.UIText;

  protected override getJoinOptions() {
    return {
      roomId: 'lipsync-netblocks',
      options: {
        transport: new BroadcastChannelTransport(),
        displayName: `User-${Math.floor(Math.random() * 1000)}`,
      },
    };
  }

  protected override onSession(session: NonNullable<this['net']['session']>) {
    // When a peer's voice MediaStream arrives, wire a LipsyncMouth to
    // drive their avatar's existing face. Reuses the shared
    // AudioContext so N peers don't exhaust the browser's per-page
    // context quota. `voice.onTrack` is additive, so this runs
    // alongside NetSession's own SpatialVoice attach.
    session.voice.onTrack((peerId, stream) => {
      const user = session.users.get(peerId);
      if (!user) return;
      this.detachDriver(peerId);
      const driver = new LipsyncMouth(stream, {
        target: user.avatar.face,
        audioContext: this.sharedCtx,
      });
      // Parent under the avatar so the script lifecycle (init, update,
      // dispose) is tied to the peer's avatar being in the scene.
      user.avatar.add(driver);
      this.drivers.set(peerId, driver);
    });
    session.voice.onTrackRemoved((peerId) => this.detachDriver(peerId));
    session.addEventListener('user-leave', (e) => {
      this.detachDriver((e as CustomEvent<UserEventDetail>).detail.user.peerId);
    });

    // Track local voice state from the authoritative NetSession event
    // rather than an optimistic flag, so a fast double-tap or a failed
    // enable() can't drift the UI.
    session.addEventListener('local-voice-state', (e) => {
      const on = (e as CustomEvent<{on: boolean}>).detail.on;
      const label = on ? '🔇 Disable voice' : '🎙️ Enable voice';
      if (this.domBtn) this.domBtn.textContent = label;
      if (this.spatialBtn) this.spatialBtn.label = label;
      if (this.spatialStatus) {
        this.spatialStatus.text = on
          ? 'voice: on. other tabs will see your mouth'
          : 'voice: off';
      }
    });

    this.buildDomButton(session);
    this.buildSpatialPanel(session);
  }

  private detachDriver(peerId: string) {
    const d = this.drivers.get(peerId);
    if (!d) return;
    d.parent?.remove(d);
    this.drivers.delete(peerId);
  }

  private buildDomButton(session: NonNullable<this['net']['session']>) {
    const btn = document.createElement('button');
    btn.textContent = '🎙️ Enable voice';
    Object.assign(btn.style, {
      position: 'fixed',
      top: '12px',
      right: '12px',
      padding: '10px 18px',
      background: '#9177c7',
      color: '#fff',
      border: 'none',
      borderRadius: '24px',
      fontSize: '14px',
      cursor: 'pointer',
      zIndex: '999',
    } as Partial<CSSStyleDeclaration>);
    document.body.appendChild(btn);
    btn.addEventListener('click', () => this.toggleVoice(session));
    this.domBtn = btn;
  }

  private buildSpatialPanel(session: NonNullable<this['net']['session']>) {
    const panel = new xb.UICard({
      size: {width: 1.0, height: 0.5},
      manipulation: {
        actions: {translate: {faceCamera: true}},
        handle: {action: 'translate'},
      },
      edge: true,
      style: {backgroundColor: '#1a1a2add'},
    });
    const content = new xb.UIPanel({
      style: {
        width: '100%',
        height: '100%',
        padding: 28,
        flexDirection: 'column',
        gap: 16,
      },
    });
    content.add(
      new xb.UIText({
        text: '🎙️ Lipsync · netblocks',
        style: {color: '#bfa9ff', fontSize: 34, textAlign: 'center'},
      })
    );
    this.spatialStatus = new xb.UIText({
      text: 'voice: off',
      style: {color: '#7ac0ff', fontSize: 28, textAlign: 'center'},
    });
    this.spatialBtn = new xb.UIButton({
      label: '🎙️ Enable voice',
      onClick: () => this.toggleVoice(session),
      style: {
        height: 76,
        backgroundColor: '#9177c7',
        color: '#ffffff',
        fontSize: 28,
        borderRadius: 18,
      },
    });
    content.add(this.spatialStatus, this.spatialBtn);
    panel.add(content);
    panel.position.set(-1.0, 0, -1.4);
    panel.rotation.y = Math.PI / 8;
    panel.add(new xb.PlaceInFront());
    this.add(panel);
  }

  private async toggleVoice(
    session: NonNullable<this['net']['session']>
  ): Promise<void> {
    if (session.voice.isEnabled()) {
      session.voice.disable();
    } else {
      try {
        await session.voice.enable(session.transport.remotePeerIds);
      } catch (err) {
        const msg = (err as Error).message;
        if (this.spatialStatus) this.spatialStatus.text = `voice error: ${msg}`;
      }
    }
  }
}

NetSample.run(NetblocksLipsyncSample);
