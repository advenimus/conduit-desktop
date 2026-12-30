// What waits in a Codex chat, steered into the reply that runs. Codex reads a steer at once: while the
// agent writes, it cuts the text off, and while a tool runs, it is read before the tool's result. So
// one goes only as a tool call completes. Codex's answer means it took the message; the agent has it
// once the thread names it back as a user message, under the id it was sent with.

import type { Handover, ProviderChatPorts } from '../../chats/provider-chat.js';
import { within } from '../../chats/provider-waits.js';
import { CODEX_ANSWER_LIMIT_MS } from './codex-limits.js';
import { CodexRefusal } from './codex-rpc.js';

type Params = Record<string, unknown>;

/** What a chat needs to hand messages over: what waits, and a look at the thread as Codex saved it. */
export interface HandoverPorts extends Pick<ProviderChatPorts, 'beginHandover'> {
  /** Whether the thread's latest turn holds the message handed over under `messageId`; asked also once the app-server is gone. */
  holdsMessage(messageId: string): Promise<boolean>;
}

type Steer = (turnId: string, handover: Handover) => Promise<void>;

/** A message handed over and not settled yet. */
interface Steered {
  handover: Handover;
  /** Settles once Codex answered the steer, whatever it said, or never will. */
  answered: Promise<void>;
  whenSettled: Promise<void>;
  markSettled: () => void;
}

export class CodexSteering {
  private out: Steered | null = null;
  /** The tool calls that run and the text being written, by item id. */
  private readonly busy = new Set<unknown>();

  constructor(
    private readonly steer: Steer,
    private readonly ports: HandoverPorts,
  ) {}

  /** Follows the items of the running turn `turnId`, after the chat showed them. */
  item(method: string, item: Params, turnId: string): void {
    if (item.type === 'userMessage' && this.out && item.clientId === this.out.handover.id) this.settle(this.out, 'read');
    if (item.type !== 'mcpToolCall' && item.type !== 'agentMessage') return;
    if (method === 'item/started') this.busy.add(item.id);
    else if (method === 'item/completed') this.busy.delete(item.id);
    if (method === 'item/completed' && item.type === 'mcpToolCall' && this.busy.size === 0) this.handOver(turnId);
  }

  /** The running turn ended; told before the chat shows its end. */
  turnEnded(status: unknown): void {
    this.busy.clear();
    const { out } = this;
    if (!out) return;
    // Codex drops an unread steer with the turn it was sent to when that is stopped.
    if (status === 'interrupted') this.settle(out, 'notRead');
    // Any other end names what Codex took first, so this is a steer it refuses late, or one gone astray.
    else void within(out.answered, CODEX_ANSWER_LIMIT_MS).then(() => this.find(out, CODEX_ANSWER_LIMIT_MS));
  }

  /** Nothing more is heard of the reply. Settles within `limitMs`, once a message handed over is; null when none was. */
  settled(limitMs: number): Promise<void> | null {
    const { out } = this;
    if (!out) return null;
    void this.find(out, limitMs);
    return out.whenSettled;
  }

  /** Nobody waits to learn what became of a message handed over any more. */
  giveUp(): void {
    if (this.out) this.settle(this.out, 'unsure');
  }

  private handOver(turnId: string): void {
    const handover = this.ports.beginHandover();
    if (!handover) return;
    const answered = this.steer(turnId, handover).catch((err) => {
      if (err instanceof CodexRefusal) this.settle(out, 'notRead');
      else console.warn('[codex] no answer to a message handed over:', err);
    });
    let markSettled!: () => void;
    const whenSettled = new Promise<void>((resolve) => (markSettled = resolve));
    const out: Steered = { handover, answered, whenSettled, markSettled };
    this.out = out;
  }

  /** Settles by what the saved thread says. One it does not hold may still have been read, so that is unsure. */
  private async find(steered: Steered, limitMs: number): Promise<void> {
    if (this.out !== steered) return;
    const found = await within(this.ports.holdsMessage(steered.handover.id), limitMs).catch((err) => {
      console.warn('[codex] could not look up a message handed over:', err);
      return null;
    });
    this.settle(steered, found?.value ? 'read' : 'unsure');
  }

  private settle(steered: Steered, outcome: 'read' | 'notRead' | 'unsure'): void {
    if (this.out !== steered) return;
    this.out = null;
    steered.handover[outcome]();
    steered.markSettled();
  }
}
