// A paired phone on its chat link, as docs/REMOTE_LINK.md describes it, for tests of the host side.
import crypto from 'node:crypto';
import { openFrame, parseFrame, sealFrame } from '../../pairing/link-frame.js';
import { generateKeyPair, type KeyPair, type Transport } from '../../pairing/noise.js';
import type { LinkRecord } from '../../pairing/host-pairing.js';
import { reconnectHello } from '../../pairing/__tests__/phone.js';
import { encodeMessage, MessageJoiner, PHONE_MESSAGE_MAX_BYTES } from '../remote-wire.js';

export const LINK_ID = '82da6d77-680c-573a-b61a-43a3d5e9c88c';
/** The phone's approval key, as its Secure Enclave would hold it; a software key in tests. */
export const APPROVAL = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });

export function pairedLink(): { link: LinkRecord; phoneKey: KeyPair } {
  const host = generateKeyPair();
  const phoneKey = generateKeyPair();
  return {
    phoneKey,
    link: {
      linkId: LINK_ID,
      hostId: '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11',
      hostPrivate: host.privateKey,
      hostPublic: host.publicKey,
      phonePublic: phoneKey.publicKey,
      linkSecret: Buffer.alloc(32, 9),
      remoteName: "Sam's iPhone",
      pairedAt: 0,
      approvalKey: APPROVAL.publicKey.export({ format: 'der', type: 'spki' }).subarray(-65),
    },
  };
}

const RUN_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The run id a phone reads from the host's answer to its hello (`__vectors__/remote-session-open.json`); null for none. */
export function runOf(payload: Uint8Array): string | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const run = (value as { run?: unknown }).run;
    return typeof run === 'string' && RUN_RE.test(run) ? run : null;
  } catch {
    return null;
  }
}

/** The phone end: `hello()` gives the frame to hand the host, `answer()` takes its reply. */
export class RemotePhone {
  private transport: Transport | null = null;
  private pending: ReturnType<typeof reconnectHello> | null = null;
  private readonly joiner = new MessageJoiner(PHONE_MESSAGE_MAX_BYTES);
  private n = 0;
  /** The run id the host named when the last session opened. */
  run: string | null = null;

  constructor(private readonly link: LinkRecord, private readonly key: KeyPair) {}

  hello(): Buffer {
    this.pending = reconnectHello({ linkId: this.link.linkId, hostPublic: this.link.hostPublic, secret: this.link.linkSecret }, this.key);
    return this.pending.frame;
  }

  answer(frame: Buffer): void {
    this.run = runOf(this.pending!.hs.readMessage(parseFrame(frame).body));
    this.transport = this.pending!.hs.split();
  }

  /** The frames of one request; `id` defaults to a fresh one. */
  request(t: string, args?: Record<string, unknown>, id = `r${++this.n}`): { id: string; frames: Buffer[] } {
    const message = { v: 1, id, t, ...(args ? { args } : {}) };
    return { id, frames: encodeMessage(message).map((p) => sealFrame(this.transport!.send, p)) };
  }

  raw(message: object): Buffer[] {
    return encodeMessage(message).map((p) => sealFrame(this.transport!.send, p));
  }

  /** The whole messages in `frames`, in order. */
  read(frames: readonly Buffer[]): Record<string, unknown>[] {
    return frames.flatMap((f) => {
      const m = this.joiner.take(openFrame(this.transport!.receive, f));
      return m ? [m] : [];
    });
  }
}
