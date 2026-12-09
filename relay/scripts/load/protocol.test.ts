// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FRAME_HANDSHAKE_ONE, FRAME_TRANSPORT, buildFrame, readFrame } from './protocol.ts';

describe('load frames', () => {
  it('carry the type, sequence and send time in the real frame header shape', () => {
    const frame = buildFrame(FRAME_TRANSPORT, 7, 1024, 1234.5);
    expect(frame.length).toBe(1024);
    expect(frame[0]).toBe(3);
    expect(frame.readBigUInt64BE(1)).toBe(7n);
    expect(readFrame(frame)).toEqual({ type: FRAME_TRANSPORT, seq: 7, sentAt: 1234.5 });
  });

  it('keeps sequences past 32 bits', () => {
    const seq = 2 ** 32 + 5;
    expect(readFrame(buildFrame(FRAME_HANDSHAKE_ONE, seq, 64, 1))?.seq).toBe(seq);
  });

  it('refuses a frame too short to hold the header and time', () => {
    expect(readFrame(Buffer.alloc(10))).toBeNull();
  });
});
