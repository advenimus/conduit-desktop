// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_FRAME_PLAINTEXT } from '../../pairing/link-frame.js';
import { encodeMessage, MessageJoiner, RemoteWireError } from '../remote-wire.js';

const big = (bytes: number) => ({ t: 'chat.page', text: 'é'.repeat(Math.ceil(bytes / 2)) });

describe('messages on the remote chat link', () => {
  it('sends a message that fits one frame as its own JSON', () => {
    const parts = encodeMessage({ v: 1, t: 'chats.changed' });
    expect(parts).toHaveLength(1);
    expect(JSON.parse(parts[0].toString('utf8'))).toEqual({ v: 1, t: 'chats.changed' });
    expect(new MessageJoiner(1024).take(parts[0])).toEqual({ v: 1, t: 'chats.changed' });
  });

  it('splits a message too long for one frame into parts that each fit, and joins them back', () => {
    const message = big(200_000);
    const parts = encodeMessage(message);
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MAX_FRAME_PLAINTEXT);
    const joiner = new MessageJoiner(1_000_000);
    const got = parts.map((p) => joiner.take(p));
    expect(got.slice(0, -1).every((m) => m === null)).toBe(true);
    expect(got.at(-1)).toEqual(message);
  });

  it('keeps a message of exactly one frame in one piece, and splits one byte more', () => {
    const shell = Buffer.byteLength(JSON.stringify({ t: 'x', s: '' }));
    const exact = { t: 'x', s: 'a'.repeat(MAX_FRAME_PLAINTEXT - shell) };
    expect(encodeMessage(exact)).toHaveLength(1);
    expect(encodeMessage({ ...exact, s: `${exact.s}a` }).length).toBe(2);
  });

  it('gives each split message its own number, so parts of two messages never join', () => {
    const first = encodeMessage(big(100_000));
    const second = encodeMessage(big(100_000));
    const ofs = [first[0], second[0]].map((p) => JSON.parse(p.toString()).of);
    expect(ofs[0]).not.toBe(ofs[1]);
    const joiner = new MessageJoiner(1_000_000);
    joiner.take(first[0]);
    expect(() => joiner.take(second[1])).toThrow(RemoteWireError);
  });

  it('refuses parts out of order, a part with no first part, a whole message between parts, and a changed count', () => {
    const parts = encodeMessage(big(150_000));
    expect(() => new MessageJoiner(1_000_000).take(parts[1])).toThrow(RemoteWireError);
    const skip = new MessageJoiner(1_000_000);
    skip.take(parts[0]);
    expect(() => skip.take(parts[2])).toThrow(RemoteWireError);
    const between = new MessageJoiner(1_000_000);
    between.take(parts[0]);
    expect(() => between.take(Buffer.from('{"v":1,"t":"chats.list","id":"a"}'))).toThrow(RemoteWireError);
    const counted = new MessageJoiner(1_000_000);
    counted.take(parts[0]);
    const changed = JSON.parse(parts[1].toString());
    expect(() => counted.take(Buffer.from(JSON.stringify({ ...changed, n: changed.n + 1 })))).toThrow(RemoteWireError);
  });

  it('refuses a split message larger than the receiver takes, at its first part', () => {
    const parts = encodeMessage(big(200_000));
    expect(() => new MessageJoiner(100_000).take(parts[0])).toThrow(RemoteWireError);
  });

  it('refuses text that is not a JSON object, and a part whose data is not base64', () => {
    const joiner = new MessageJoiner(1024);
    expect(() => joiner.take(Buffer.from('not json'))).toThrow(RemoteWireError);
    expect(() => joiner.take(Buffer.from('[1,2]'))).toThrow(RemoteWireError);
    expect(() => joiner.take(Buffer.from('null'))).toThrow(RemoteWireError);
    expect(() => new MessageJoiner(1_000_000).take(Buffer.from('{"v":1,"t":"part","of":1,"i":0,"n":2,"data":"!!"}'))).toThrow(RemoteWireError);
  });

  it('refuses joined parts that are not a JSON object', () => {
    const joiner = new MessageJoiner(1_000_000);
    const data = Buffer.from('[1]').toString('base64');
    expect(() => joiner.take(Buffer.from(JSON.stringify({ v: 1, t: 'part', of: 9, i: 0, n: 1, data })))).toThrow(RemoteWireError);
  });
});
