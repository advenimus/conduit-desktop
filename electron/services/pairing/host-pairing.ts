/**
 * The host's side of pairing one phone, as a pure state machine: it shows an offer (the QR code),
 * answers the first phone that proves the offer's secret, shows the short code, and hands over a
 * fresh link only after the user confirmed on both sides before the offer expired. The caller moves
 * the frames and makes the result durable before `finishLink`.
 */

import crypto from 'node:crypto';
import { FRAME_HANDSHAKE_ONE, FRAME_HANDSHAKE_TWO, handshakeFrame, openFrame, parseFrame, sealFrame } from './link-frame.js';
import { generateKeyPair, HandshakeState, type KeyPair, type Transport } from './noise.js';
import {
  cancelMessage,
  deviceNameFrom,
  encodeOffer,
  hostHello,
  linkedMessage,
  PAIRING_PATTERN,
  pairingCode,
  pairingPrologue,
  parseLinkMessage,
  type LinkMessage,
} from './pairing-protocol.js';

const SECRET_BYTES = 32;

/** Everything the host keeps for one paired phone. */
export interface LinkRecord {
  readonly linkId: string;
  readonly hostId: string;
  readonly hostPrivate: Buffer;
  readonly hostPublic: Buffer;
  readonly phonePublic: Buffer;
  readonly linkSecret: Buffer;
  readonly remoteName: string | null;
  readonly pairedAt: number;
  /** The phone's key for always-ask answers (an uncompressed P-256 point); null for a phone that sent none. */
  readonly approvalKey: Buffer | null;
}

export type PairingEnd = 'expired' | 'cancelled-here' | 'cancelled-on-phone' | 'link-broken' | 'failed';

export type HostPairingView =
  | { readonly phase: 'waiting' }
  | { readonly phase: 'comparing'; readonly code: string; readonly remoteName: string | null; readonly phoneConfirmed: boolean; readonly hostConfirmed: boolean }
  | { readonly phase: 'linking'; readonly link: LinkRecord }
  | { readonly phase: 'paired'; readonly link: LinkRecord }
  | { readonly phase: 'ended'; readonly reason: PairingEnd };

export interface HostPairingOptions {
  pairingId: string;
  hostId: string;
  hostName: string;
  expiresAt: number;
  now: () => number;
}

const NOTHING: Buffer[] = [];

export class HostPairing {
  /** The QR code's text. */
  readonly qr: string;
  private readonly opts: HostPairingOptions;
  private readonly hostKey: KeyPair;
  private readonly secret: Buffer;
  private state: HostPairingView = { phase: 'waiting' };
  private transport: Transport | null = null;
  private approvalKey: Buffer | null = null;

  constructor(opts: HostPairingOptions) {
    this.opts = opts;
    this.hostKey = generateKeyPair();
    this.secret = crypto.randomBytes(SECRET_BYTES);
    this.qr = encodeOffer({ pairingId: opts.pairingId, hostId: opts.hostId, hostLinkPublic: this.hostKey.publicKey, secret: this.secret, expiresAt: opts.expiresAt });
  }

  get view(): HostPairingView {
    return this.state;
  }

  /** Takes one frame from the phone; returns the frames to send back. */
  receive(frame: Uint8Array): Buffer[] {
    return this.state.phase === 'waiting' ? this.hello(frame) : this.fromPhone(frame);
  }

  /** The user's answer at the host to "Does your phone show the same code?". */
  confirmOnHost(match: boolean): Buffer[] {
    const s = this.state;
    if (s.phase !== 'comparing') return NOTHING;
    if (!match) return this.endAndTell('cancelled-here');
    return this.confirmed({ ...s, hostConfirmed: true });
  }

  /** The frame that hands the link to the phone, once the link record is kept. Burns the offer. */
  finishLink(): Buffer {
    const s = this.state;
    if (s.phase !== 'linking' || !this.transport) throw new Error('the link is not ready');
    this.state = { phase: 'paired', link: s.link };
    return sealFrame(this.transport.send, linkedMessage(s.link.linkId, s.link.linkSecret));
  }

  /** Ends the pairing here; returns a frame telling the phone, when a link to it exists. */
  end(reason: PairingEnd): Buffer[] {
    if (this.state.phase === 'ended' || this.state.phase === 'paired') return NOTHING;
    return this.endAndTell(reason);
  }

  private expired(): boolean {
    return this.opts.now() > this.opts.expiresAt;
  }

  private hello(frame: Uint8Array): Buffer[] {
    if (this.expired()) return this.endAndTell('expired');
    let body: Buffer;
    try {
      const parsed = parseFrame(frame);
      if (parsed.type !== FRAME_HANDSHAKE_ONE) return NOTHING;
      body = parsed.body;
    } catch {
      return NOTHING;
    }
    const hs = new HandshakeState({
      pattern: PAIRING_PATTERN,
      initiator: false,
      prologue: pairingPrologue(this.opts.pairingId),
      s: this.hostKey,
      psks: [this.secret],
    });
    let payload: Buffer;
    try {
      payload = hs.readMessage(body);
    } catch {
      return NOTHING;
    }
    const reply = handshakeFrame(FRAME_HANDSHAKE_TWO, hs.writeMessage(hostHello(this.opts.hostName)));
    this.transport = hs.split();
    this.state = {
      phase: 'comparing',
      code: pairingCode(this.transport.handshakeHash),
      remoteName: deviceNameFrom(payload, 'device'),
      phoneConfirmed: false,
      hostConfirmed: false,
    };
    return [reply];
  }

  private fromPhone(frame: Uint8Array): Buffer[] {
    const s = this.state;
    if (s.phase !== 'comparing' || !this.transport) return NOTHING;
    let msg: LinkMessage | null;
    try {
      if (parseFrame(frame).type === FRAME_HANDSHAKE_ONE) return NOTHING;
      msg = parseLinkMessage(openFrame(this.transport.receive, frame));
    } catch {
      msg = null;
    }
    if (msg?.t === 'confirm') {
      if (!s.phoneConfirmed) this.approvalKey = msg.approvalKey;
      return this.confirmed({ ...s, phoneConfirmed: true });
    }
    if (msg?.t === 'cancel') return this.endQuietly('cancelled-on-phone');
    return this.endQuietly('link-broken');
  }

  private confirmed(next: Extract<HostPairingView, { phase: 'comparing' }>): Buffer[] {
    if (this.expired()) return this.endAndTell('expired');
    if (!next.phoneConfirmed || !next.hostConfirmed) {
      this.state = next;
      return NOTHING;
    }
    this.state = {
      phase: 'linking',
      link: {
        linkId: this.opts.pairingId,
        hostId: this.opts.hostId,
        hostPrivate: this.hostKey.privateKey,
        hostPublic: this.hostKey.publicKey,
        phonePublic: Buffer.from(this.transport!.remoteStatic!),
        linkSecret: crypto.randomBytes(SECRET_BYTES),
        remoteName: next.remoteName,
        pairedAt: this.opts.now(),
        approvalKey: this.approvalKey,
      },
    };
    return NOTHING;
  }

  private endQuietly(reason: PairingEnd): Buffer[] {
    this.state = { phase: 'ended', reason };
    return NOTHING;
  }

  private endAndTell(reason: PairingEnd): Buffer[] {
    const out = this.transport && reason !== 'link-broken' ? [sealFrame(this.transport.send, cancelMessage())] : NOTHING;
    this.state = { phase: 'ended', reason };
    return out;
  }
}
