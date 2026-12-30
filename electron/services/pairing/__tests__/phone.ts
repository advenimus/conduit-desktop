// The phone's side of pairing, as docs/PAIRING.md describes it, for tests of the host side.
import { FRAME_HANDSHAKE_ONE, handshakeFrame, openFrame, parseFrame, sealFrame } from '../link-frame.js';
import { generateKeyPair, HandshakeState, type KeyPair, type Transport } from '../noise.js';
import {
  cancelMessage,
  confirmMessage,
  decodeOffer,
  deviceNameFrom,
  linkPrologue,
  PAIRING_PATTERN,
  pairingCode,
  pairingPrologue,
  parseLinkMessage,
  phoneHello,
  type PairingOffer,
} from '../pairing-protocol.js';

export class Phone {
  readonly key: KeyPair;
  readonly offer: PairingOffer;
  private hs: HandshakeState | null = null;
  transport: Transport | null = null;
  hostName: string | null = null;

  constructor(qr: string, opts: { key?: KeyPair; secret?: Buffer } = {}) {
    const offer = decodeOffer(qr);
    this.offer = opts.secret ? { ...offer, secret: opts.secret } : offer;
    this.key = opts.key ?? generateKeyPair();
  }

  hello(name = "Sam's iPhone"): Buffer {
    this.hs = new HandshakeState({
      pattern: PAIRING_PATTERN,
      initiator: true,
      prologue: pairingPrologue(this.offer.pairingId),
      s: this.key,
      rs: this.offer.hostLinkPublic,
      psks: [this.offer.secret],
    });
    return handshakeFrame(FRAME_HANDSHAKE_ONE, this.hs.writeMessage(phoneHello(name)));
  }

  /** Reads the host's reply and returns the code the phone shows. */
  reply(frame: Buffer): string {
    const payload = this.hs!.readMessage(parseFrame(frame).body);
    this.hostName = deviceNameFrom(payload, 'host');
    this.transport = this.hs!.split();
    return pairingCode(this.transport.handshakeHash);
  }

  confirm(approvalKey?: Buffer): Buffer {
    return sealFrame(this.transport!.send, confirmMessage(approvalKey));
  }

  cancel(): Buffer {
    return sealFrame(this.transport!.send, cancelMessage());
  }

  read(frame: Buffer) {
    return parseLinkMessage(openFrame(this.transport!.receive, frame));
  }
}

/** A reconnect from the phone on an existing link. */
export function reconnectHello(link: { linkId: string; hostPublic: Buffer; secret: Buffer }, key: KeyPair): { hs: HandshakeState; frame: Buffer } {
  const hs = new HandshakeState({
    pattern: PAIRING_PATTERN,
    initiator: true,
    prologue: linkPrologue(link.linkId),
    s: key,
    rs: link.hostPublic,
    psks: [link.secret],
  });
  return { hs, frame: handshakeFrame(FRAME_HANDSHAKE_ONE, hs.writeMessage()) };
}
