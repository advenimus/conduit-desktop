export const FRAME_HANDSHAKE_ONE = 1;
export const FRAME_HANDSHAKE_TWO = 2;
export const FRAME_TRANSPORT = 3;
const HEADER_BYTES = 9;
const TIME_BYTES = 8;

export interface LoadFrame {
  type: number;
  seq: number;
  sentAt: number;
}

/** A frame in the shape docs/PAIRING.md gives (type, 8-byte sequence, body); the body starts with the send time. */
export function buildFrame(type: number, seq: number, bytes: number, sentAt: number): Buffer {
  const frame = Buffer.alloc(bytes);
  frame[0] = type;
  frame.writeBigUInt64BE(BigInt(seq), 1);
  frame.writeDoubleBE(sentAt, HEADER_BYTES);
  return frame;
}

export function readFrame(frame: Buffer): LoadFrame | null {
  if (frame.length < HEADER_BYTES + TIME_BYTES) return null;
  return { type: frame[0], seq: Number(frame.readBigUInt64BE(1)), sentAt: frame.readDoubleBE(HEADER_BYTES) };
}
