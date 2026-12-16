/**
 * One session on a paired phone's link, at the host: it opens only on a handshake from the phone key
 * paired to this link, then takes transport frames strictly in order. Any frame that does not open in
 * its place, or a message that breaks the rules, ends the session, and the phone starts a new one.
 * A handshake that does not check out is ignored and leaves an open session as it was.
 */

import { FRAME_HANDSHAKE_ONE, openFrame, sealFrame } from '../pairing/link-frame.js';
import { answerLinkHello } from '../pairing/link-handshake.js';
import type { LinkRecord } from '../pairing/host-pairing.js';
import type { Transport } from '../pairing/noise.js';
import { encodeMessage, MessageJoiner } from './remote-wire.js';

export interface SessionStep {
  /** Frames to send back to the phone. */
  readonly send: Buffer[];
  /** Whole messages from the phone, in order. */
  readonly messages: Record<string, unknown>[];
  /** A new session began with this frame. */
  readonly opened: boolean;
  /** The open session ended with this frame. */
  readonly ended: boolean;
}

const NOTHING: SessionStep = { send: [], messages: [], opened: false, ended: false };

interface Open {
  readonly transport: Transport;
  readonly joiner: MessageJoiner;
}

export class LinkSession {
  private current: Open | null = null;

  constructor(
    private readonly link: LinkRecord,
    /** The largest message, joined from parts, taken from the phone. */
    private readonly maxMessageBytes: number,
    /** What the host's answer to each hello carries to the phone. */
    private readonly openPayload: Uint8Array = Buffer.alloc(0),
  ) {}

  get open(): boolean {
    return this.current !== null;
  }

  receive(frame: Uint8Array): SessionStep {
    if (frame[0] === FRAME_HANDSHAKE_ONE) return this.hello(frame);
    if (!this.current) return NOTHING;
    try {
      const message = this.current.joiner.take(openFrame(this.current.transport.receive, frame));
      return { ...NOTHING, messages: message ? [message] : [] };
    } catch {
      return this.ended();
    }
  }

  /** The frames that carry `message` to the phone; none while no session is open. */
  seal(message: object): Buffer[] {
    const open = this.current;
    if (!open) return [];
    return encodeMessage(message).map((plaintext) => sealFrame(open.transport.send, plaintext));
  }

  end(): void {
    this.current = null;
  }

  private hello(frame: Uint8Array): SessionStep {
    const answer = answerLinkHello(this.link, frame, this.openPayload);
    if (!answer) return NOTHING;
    this.current = { transport: answer.transport, joiner: new MessageJoiner(this.maxMessageBytes) };
    return { ...NOTHING, send: [answer.reply], opened: true };
  }

  private ended(): SessionStep {
    this.current = null;
    return { ...NOTHING, ended: true };
  }
}
