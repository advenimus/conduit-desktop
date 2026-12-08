/**
 * Frames on the pairing link: 1 byte type, 8 bytes sequence (big-endian, 0 on handshake frames),
 * then the body. A transport body is AES-256-GCM under the session key with the sequence as nonce
 * and the 9 header bytes as associated data, so a frame opens only at its own place in its own
 * session: a frame sent again, out of order, renumbered or from an earlier session is refused.
 *
 * No runtime relative imports: the live harness's stand-in phone loads this file directly.
 */

import type { CipherState } from './noise.js';

export const FRAME_HANDSHAKE_ONE = 1;
/** In front of a frame on the host's relay socket that belongs to a notification's lookup, not the phone app (docs/RELAY.md). */
export const LOOKUP_LANE = 0x80;
export const FRAME_HANDSHAKE_TWO = 2;
export const FRAME_TRANSPORT = 3;
const HEADER_BYTES = 9;
const TAG_BYTES = 16;
const MAX_BODY_BYTES = 65_535;
export const MAX_FRAME_BYTES = HEADER_BYTES + MAX_BODY_BYTES;
/** The most a single transport message can carry. */
export const MAX_FRAME_PLAINTEXT = MAX_BODY_BYTES - TAG_BYTES;

export type FrameType = typeof FRAME_HANDSHAKE_ONE | typeof FRAME_HANDSHAKE_TWO | typeof FRAME_TRANSPORT;

export interface ParsedFrame {
  readonly type: FrameType;
  readonly seq: bigint;
  readonly body: Buffer;
}

export class LinkFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinkFrameError';
  }
}

function header(type: FrameType, seq: bigint): Buffer {
  const out = Buffer.alloc(HEADER_BYTES);
  out[0] = type;
  out.writeBigUInt64BE(seq, 1);
  return out;
}

export function parseFrame(frame: Uint8Array): ParsedFrame {
  if (frame.length < HEADER_BYTES) throw new LinkFrameError('a frame is too short');
  if (frame.length > MAX_FRAME_BYTES) throw new LinkFrameError('a frame is too long');
  const bytes = Buffer.from(frame);
  const type = bytes[0];
  if (type !== FRAME_HANDSHAKE_ONE && type !== FRAME_HANDSHAKE_TWO && type !== FRAME_TRANSPORT) {
    throw new LinkFrameError(`unknown frame type ${type}`);
  }
  return { type, seq: bytes.readBigUInt64BE(1), body: bytes.subarray(HEADER_BYTES) };
}

export function handshakeFrame(type: FrameType, message: Uint8Array): Buffer {
  if (type === FRAME_TRANSPORT) throw new LinkFrameError('not a handshake frame type');
  return Buffer.concat([header(type, 0n), message]);
}

export function sealFrame(send: CipherState, plaintext: Uint8Array): Buffer {
  if (plaintext.length > MAX_FRAME_PLAINTEXT) throw new LinkFrameError('a message is too long for one frame');
  const head = header(FRAME_TRANSPORT, send.nonce);
  return Buffer.concat([head, send.encryptWithAd(head, plaintext)]);
}

/** The plaintext of the next transport frame. Throws, moving nothing, on any other frame. */
export function openFrame(receive: CipherState, frame: Uint8Array): Buffer {
  const { type, seq, body } = parseFrame(frame);
  if (type !== FRAME_TRANSPORT) throw new LinkFrameError('not a transport frame');
  if (seq !== receive.nonce) throw new LinkFrameError(`frame out of order: expected ${receive.nonce}, got ${seq}`);
  return receive.decryptWithAd(header(type, seq), body);
}
