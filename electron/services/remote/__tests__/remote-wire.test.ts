// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_FRAME_PLAINTEXT } from '../../pairing/link-frame.js';
import { encodeMessage, MessageJoiner, PART_DATA_BYTES, RemoteWireError } from '../remote-wire.js';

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

  it('marks each part as a part of one numbered message, with its place and the count', () => {
    const parts = encodeMessage(big(100_000)).map((p) => JSON.parse(p.toString()));
    expect(parts.map((p) => [p.v, p.t, p.i, p.n])).toEqual([[1, 'part', 0, 3], [1, 'part', 1, 3], [1, 'part', 2, 3]]);
    expect(new Set(parts.map((p) => p.of)).size).toBe(1);
    expect(Buffer.from(parts[0].data, 'base64')).toHaveLength(PART_DATA_BYTES);
  });

  it('takes a split message of exactly the size it allows, and refuses one byte more once joined', () => {
    const whole = (bytes: number) => JSON.stringify({ s: 'a'.repeat(bytes - 8) });
    const asPart = (text: string) => Buffer.from(JSON.stringify({ v: 1, t: 'part', of: 1, i: 0, n: 1, data: Buffer.from(text).toString('base64') }));
    expect(whole(100)).toHaveLength(100);
    expect(new MessageJoiner(100).take(asPart(whole(100)))).toEqual({ s: 'a'.repeat(92) });
    expect(() => new MessageJoiner(100).take(asPart(whole(101)))).toThrow('a message is larger than this side takes');
  });

  it('refuses at its first part a split message with more parts than its size allows', () => {
    const first = (n: number) => Buffer.from(JSON.stringify({ v: 1, t: 'part', of: 1, i: 0, n, data: 'AA==' }));
    expect(new MessageJoiner(2 * PART_DATA_BYTES).take(first(3))).toBeNull();
    expect(() => new MessageJoiner(2 * PART_DATA_BYTES).take(first(4))).toThrow('a message is larger than this side takes');
  });

  it('refuses a part with no count, a count under one, no place, or data that is not text', () => {
    const part = (fields: Record<string, unknown>) => Buffer.from(JSON.stringify({ v: 1, t: 'part', of: 1, i: 0, n: 1, data: 'AA==', ...fields }));
    for (const fields of [{ n: 'one' }, { n: 0 }, { n: 1.5 }, { i: 'first' }, { i: undefined }, { data: 7 }, { data: '!!' }]) {
      expect(() => new MessageJoiner(1_000).take(part(fields))).toThrow('a part is not well formed');
    }
  });

  it('refuses parts out of order, a part with no first part, a whole message between parts, and a changed count', () => {
    const parts = encodeMessage(big(150_000));
    expect(() => new MessageJoiner(1_000_000).take(parts[1])).toThrow('a part is out of order');
    const skip = new MessageJoiner(1_000_000);
    skip.take(parts[0]);
    expect(() => skip.take(parts[2])).toThrow(RemoteWireError);
    const between = new MessageJoiner(1_000_000);
    between.take(parts[0]);
    expect(() => between.take(Buffer.from('{"v":1,"t":"chats.list","id":"a"}'))).toThrow('a message came between the parts of another');
    const counted = new MessageJoiner(1_000_000);
    counted.take(parts[0]);
    const changed = JSON.parse(parts[1].toString());
    expect(() => counted.take(Buffer.from(JSON.stringify({ ...changed, n: changed.n + 1 })))).toThrow(RemoteWireError);
  });

  it('refuses a split message larger than the receiver takes, at its first part', () => {
    const parts = encodeMessage(big(200_000));
    expect(() => new MessageJoiner(100_000).take(parts[0])).toThrow('a message is larger than this side takes');
  });

  it('refuses text that is not a JSON object, and a part whose data is not base64', () => {
    const joiner = new MessageJoiner(1024);
    expect(() => joiner.take(Buffer.from('not json'))).toThrow('a message is not JSON');
    expect(() => joiner.take(Buffer.from('[1,2]'))).toThrow('a message is not a JSON object');
    expect(() => joiner.take(Buffer.from('null'))).toThrow('a message is not a JSON object');
    expect(() => joiner.take(Buffer.from('"text"'))).toThrow('a message is not a JSON object');
    expect(() => joiner.take(Buffer.from('7'))).toThrow(expect.objectContaining({ name: 'RemoteWireError' }));
    expect(() => new MessageJoiner(1_000_000).take(Buffer.from('{"v":1,"t":"part","of":1,"i":0,"n":2,"data":"!!"}'))).toThrow(RemoteWireError);
  });

  it('refuses joined parts that are not a JSON object', () => {
    const joiner = new MessageJoiner(1_000_000);
    const data = Buffer.from('[1]').toString('base64');
    expect(() => joiner.take(Buffer.from(JSON.stringify({ v: 1, t: 'part', of: 9, i: 0, n: 1, data })))).toThrow(RemoteWireError);
  });
});
