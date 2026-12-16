/**
 * The host's answer to a paired phone opening a new session on its link: the same Noise protocol
 * as pairing, keyed by the link's own secret and bound to the link id, and only for the phone key
 * that was paired. Anything else gets no answer at all.
 */

import { FRAME_HANDSHAKE_ONE, FRAME_HANDSHAKE_TWO, handshakeFrame, parseFrame } from './link-frame.js';
import { HandshakeState, type Transport } from './noise.js';
import { linkPrologue, PAIRING_PATTERN } from './pairing-protocol.js';
import type { LinkRecord } from './host-pairing.js';

export interface LinkAnswer {
  readonly reply: Buffer;
  readonly transport: Transport;
}

/** `payload` goes in handshake message 2, sealed to the phone (docs/REMOTE_LINK.md, Sessions). */
export function answerLinkHello(link: LinkRecord, frame: Uint8Array, payload: Uint8Array = Buffer.alloc(0)): LinkAnswer | null {
  try {
    const { type, body } = parseFrame(frame);
    if (type !== FRAME_HANDSHAKE_ONE) return null;
    const hs = new HandshakeState({
      pattern: PAIRING_PATTERN,
      initiator: false,
      prologue: linkPrologue(link.linkId),
      s: { privateKey: link.hostPrivate, publicKey: link.hostPublic },
      psks: [link.linkSecret],
    });
    hs.readMessage(body);
    const reply = handshakeFrame(FRAME_HANDSHAKE_TWO, hs.writeMessage(payload));
    const transport = hs.split();
    if (!transport.remoteStatic?.equals(link.phonePublic)) return null;
    return { reply, transport };
  } catch {
    return null;
  }
}
