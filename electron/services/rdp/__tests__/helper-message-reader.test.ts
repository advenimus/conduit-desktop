// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HelperMessageReader, MAX_MESSAGE_BYTES } from '../engines/helper-message-reader.js';

interface Message {
  type: number;
  payload: Buffer;
}

function reading() {
  const got: Message[] = [];
  const lost: { type: number; length: number }[] = [];
  const reader = new HelperMessageReader(
    (type, payload) => got.push({ type, payload }),
    (type, length) => lost.push({ type, length }),
  );
  return { reader, got, lost };
}

function header(type: number, length: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(type, 0);
  bytes.writeUInt32LE(length, 4);
  return bytes;
}

const wire = (...messages: Message[]) => Buffer.concat(messages.flatMap((m) => [header(m.type, m.payload.length), m.payload]));
const text = (type: number, words: string): Message => ({ type, payload: Buffer.from(words) });

/** Numbers below `below`, the same ones on every run. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

describe('the messages of the RDP helper', () => {
  it('come out one by one from a single chunk, one without a payload among them', () => {
    const { reader, got } = reading();
    const messages = [text(1, 'connected'), text(0x0c, ''), text(2, 'picture')];
    reader.read(wire(...messages));
    expect(got).toEqual(messages);
  });

  it('come out whole when the pipe cuts them anywhere, the header too', () => {
    const { reader, got } = reading();
    const messages = [text(1, 'connected'), text(0x0c, ''), text(2, 'picture')];
    for (const byte of wire(...messages)) reader.read(Buffer.from([byte]));
    expect(got).toEqual(messages);
  });

  it('without a payload do not wait for the bytes after them', () => {
    const { reader, got } = reading();
    reader.read(header(0x0d, 0));
    expect(got).toEqual([text(0x0d, '')]);
  });

  it('are not handed on before their last byte is there', () => {
    const { reader, got } = reading();
    const bytes = wire(text(2, 'picture'));
    reader.read(bytes.subarray(0, bytes.length - 1));
    expect(got).toEqual([]);
    reader.read(bytes.subarray(bytes.length - 1));
    expect(got).toEqual([text(2, 'picture')]);
  });

  it('come out as they went in for random messages cut at random places', () => {
    const upTo = numbers(20261222);
    for (let round = 0; round < 50; round++) {
      const messages = Array.from({ length: 1 + upTo(20) }, () => ({
        type: upTo(2 ** 32),
        payload: Buffer.from(Array.from({ length: upTo(4) === 0 ? 0 : upTo(700) }, () => upTo(256))),
      }));
      const bytes = wire(...messages);
      const { reader, got, lost } = reading();
      for (let at = 0; at < bytes.length; ) {
        const end = at + 1 + upTo(300);
        reader.read(bytes.subarray(at, end));
        at = end;
      }
      expect(got).toEqual(messages);
      expect(lost).toEqual([]);
    }
  });

  it('each have memory of their own and of their size, so one that is kept never changes and a small one is not sent with the bytes around it', () => {
    const { reader, got } = reading();
    const chunk = wire(text(2, 'first'), text(2, 'later'));
    reader.read(chunk);
    chunk.fill(0);
    reader.read(wire(text(2, 'third')));

    expect(got.map((m) => m.payload.toString())).toEqual(['first', 'later', 'third']);
    expect(got.map((m) => m.payload.buffer.byteLength)).toEqual([5, 5, 5]);
  });
});

describe('a message longer than the helper ever sends', () => {
  it('starts above the picture of its largest desktop, 8192 by 8192', () => {
    const { reader, lost } = reading();
    reader.read(header(2, 8 + 8192 * 8192 * 4));
    expect(lost).toEqual([]);
    expect(MAX_MESSAGE_BYTES).toBe(268_435_464);
  });

  it('is reported at its header, once, and nothing after it is read', () => {
    const { reader, got, lost } = reading();
    const length = MAX_MESSAGE_BYTES + 1;
    reader.read(Buffer.concat([wire(text(2, 'picture')), header(2, length), wire(text(4, 'resized'))]));
    expect(lost).toEqual([{ type: 2, length }]);

    reader.read(wire(text(4, 'resized')));
    reader.read(header(2, length));
    expect(got).toEqual([text(2, 'picture')]);
    expect(lost).toHaveLength(1);
  });

  it('takes no memory, even at the largest length a header can name', () => {
    const { reader, got, lost } = reading();
    const before = process.memoryUsage().arrayBuffers;
    reader.read(header(0xff, 2 ** 32 - 1));
    expect(lost).toEqual([{ type: 0xff, length: 2 ** 32 - 1 }]);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(1024 * 1024);
    expect(got).toEqual([]);
  });
});
