// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FRAME_HANDSHAKE_ONE, FRAME_HANDSHAKE_TWO, FRAME_TRANSPORT, handshakeFrame, MAX_FRAME_BYTES, openFrame, parseFrame, sealFrame } from '../link-frame.js';
import { CipherState } from '../noise.js';
import { conduit, hex, replay } from './vectors.js';

interface LinkFrame {
  from: 'phone' | 'host';
  payload?: string;
  frame: string;
}


function finishedSession(index: number) {
  const v = conduit[index];
  const handshakeOnly = { ...v, messages: v.messages.slice(0, 2) };
  const { init, resp } = replay(handshakeOnly);
  const frames = (v as unknown as { link_frames: LinkFrame[] }).link_frames;
  return { phone: init.split(), host: resp.split(), frames, messages: v.messages };
}

describe('frames on the pairing link', () => {
  it('wraps the two handshake messages exactly as the Conduit vector does', () => {
    for (const index of [0, 1]) {
      const { frames, messages } = finishedSession(index);
      expect(handshakeFrame(FRAME_HANDSHAKE_ONE, hex(messages[0].ciphertext)).toString('hex')).toBe(frames[0].frame);
      expect(handshakeFrame(FRAME_HANDSHAKE_TWO, hex(messages[1].ciphertext)).toString('hex')).toBe(frames[1].frame);
      expect(parseFrame(hex(frames[0].frame))).toEqual({ type: 1, seq: 0n, body: hex(messages[0].ciphertext) });
    }
  });

  it('seals and opens every transport frame of the vector byte for byte, the header bound in', () => {
    for (const index of [0, 1]) {
      const { phone, host, frames } = finishedSession(index);
      const senders = { phone: { send: phone.send, receive: host.receive }, host: { send: host.send, receive: phone.receive } };
      for (const f of frames.slice(2)) {
        const { send, receive } = senders[f.from];
        expect(sealFrame(send, hex(f.payload!)).toString('hex')).toBe(f.frame);
        expect(openFrame(receive, hex(f.frame)).toString('hex')).toBe(f.payload);
      }
    }
  });

  it('refuses a frame sent again, and still takes the real next one', () => {
    const { phone, host } = finishedSession(1);
    const first = sealFrame(phone.send, Buffer.from('one'));
    const second = sealFrame(phone.send, Buffer.from('two'));
    expect(openFrame(host.receive, first).toString()).toBe('one');
    expect(() => openFrame(host.receive, first)).toThrow(/expected 1, got 0/);
    expect(openFrame(host.receive, second).toString()).toBe('two');
  });

  it('refuses a frame out of order', () => {
    const { phone, host } = finishedSession(1);
    sealFrame(phone.send, Buffer.from('skipped'));
    const later = sealFrame(phone.send, Buffer.from('later'));
    expect(() => openFrame(host.receive, later)).toThrow(/expected 0, got 1/);
  });

  it('refuses a frame whose sequence number was rewritten to look next', () => {
    const { phone, host } = finishedSession(1);
    sealFrame(phone.send, Buffer.from('lost'));
    const rewritten = Buffer.from(sealFrame(phone.send, Buffer.from('moved')));
    rewritten.writeBigUInt64BE(0n, 1);
    expect(() => openFrame(host.receive, rewritten)).toThrow(/did not decrypt/);
    expect(host.receive.nonce).toBe(0n);
  });

  it('refuses a frame from an earlier session of the same link', () => {
    const old = finishedSession(1);
    const fresh = finishedSession(1);
    const replayed = sealFrame(old.phone.send, Buffer.from('old'));
    const freshHost = new CipherState(Buffer.alloc(32, 7));
    expect(() => openFrame(freshHost, replayed)).toThrow(/did not decrypt/);
    expect(openFrame(fresh.host.receive, replayed).toString()).toBe('old');
  });

  it('refuses a handshake frame where a transport frame is due, and frames too short or too long', () => {
    const { host } = finishedSession(1);
    expect(() => openFrame(host.receive, handshakeFrame(FRAME_HANDSHAKE_ONE, Buffer.alloc(48)))).toThrow(/not a transport frame/);
    expect(() => parseFrame(Buffer.alloc(8))).toThrow(/too short/);
    expect(() => parseFrame(Buffer.alloc(MAX_FRAME_BYTES + 1, FRAME_TRANSPORT))).toThrow(/too long/);
    expect(parseFrame(Buffer.alloc(MAX_FRAME_BYTES, FRAME_TRANSPORT)).body).toHaveLength(65_535);
    expect(() => parseFrame(Buffer.from([9, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow(/unknown frame type 9/);
    expect(() => handshakeFrame(FRAME_TRANSPORT, Buffer.alloc(1))).toThrow(/not a handshake frame/);
  });

  it('refuses to seal a message larger than one frame holds', () => {
    const { phone } = finishedSession(1);
    expect(sealFrame(phone.send, Buffer.alloc(65_535 - 16))).toHaveLength(MAX_FRAME_BYTES);
    expect(() => sealFrame(phone.send, Buffer.alloc(65_535 - 15))).toThrow(/too long/);
  });
});
