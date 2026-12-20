/**
 * Messages on a paired phone's chat link: each transport frame carries one UTF-8 JSON object. A
 * message too long for one frame goes as numbered parts, in order, with nothing else between them;
 * the receiver joins them up to a size it chose and refuses anything else, which ends the session.
 *
 * No runtime relative imports: the live harness's stand-in phone loads this file directly.
 */

import crypto from 'node:crypto';

/** The most one transport frame carries (link-frame.ts MAX_FRAME_PLAINTEXT). */
const FRAME_PLAINTEXT = 65_519;
/** The largest message, joined from parts, a phone takes: everything the host sends one stays under it. */
export const PHONE_MESSAGE_MAX_BYTES = 16 * 1024 * 1024;
/** Raw bytes per part; as base64 inside its part message it stays under one frame. */
export const PART_DATA_BYTES = 48_000;
const PART = 'part';
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

export class RemoteWireError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RemoteWireError';
  }
}

let nextSplit = crypto.randomInt(1, 2 ** 31);

export function encodeMessage(message: object): Buffer[] {
  const bytes = Buffer.from(JSON.stringify(message), 'utf8');
  if (bytes.length <= FRAME_PLAINTEXT) return [bytes];
  const of = nextSplit++;
  const n = Math.ceil(bytes.length / PART_DATA_BYTES);
  return Array.from({ length: n }, (_, i) => {
    const data = bytes.subarray(i * PART_DATA_BYTES, (i + 1) * PART_DATA_BYTES).toString('base64');
    return Buffer.from(JSON.stringify({ v: 1, t: PART, of, i, n, data }), 'utf8');
  });
}

function objectOf(bytes: Buffer): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new RemoteWireError('a message is not JSON');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RemoteWireError('a message is not a JSON object');
  return value as Record<string, unknown>;
}

interface Joining {
  readonly of: unknown;
  readonly n: number;
  readonly parts: Buffer[];
}

export class MessageJoiner {
  private joining: Joining | null = null;
  private readonly maxBytes: number;

  /** `maxBytes`: the largest message, joined, this side takes. */
  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  /** The message once whole, null while parts are still to come. Throws on anything out of place. */
  take(plaintext: Buffer): Record<string, unknown> | null {
    const message = objectOf(plaintext);
    if (message.t !== PART) {
      if (this.joining) throw new RemoteWireError('a message came between the parts of another');
      return message;
    }
    const { of, i, n, data } = message;
    if (!Number.isInteger(n) || (n as number) < 1 || !Number.isInteger(i) || typeof data !== 'string' || !BASE64_RE.test(data)) {
      throw new RemoteWireError('a part is not well formed');
    }
    const joining = this.joining ?? this.begin(of, n as number);
    if (of !== joining.of || n !== joining.n || i !== joining.parts.length) throw new RemoteWireError('a part is out of order');
    joining.parts.push(Buffer.from(data, 'base64'));
    if (joining.parts.length < joining.n) return null;
    this.joining = null;
    const whole = Buffer.concat(joining.parts);
    if (whole.length > this.maxBytes) throw new RemoteWireError('a message is larger than this side takes');
    return objectOf(whole);
  }

  private begin(of: unknown, n: number): Joining {
    if (n * PART_DATA_BYTES > this.maxBytes + PART_DATA_BYTES) throw new RemoteWireError('a message is larger than this side takes');
    this.joining = { of, n, parts: [] };
    return this.joining;
  }
}
