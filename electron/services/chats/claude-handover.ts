// Hands a message that waited to Claude Code while its reply runs, and finds out what became of it.
// It goes in as a batch of tool calls ends, while Claude Code waits for the hook, so the model gets it
// with the tool results. The SDK's public types leave out two things this needs, the word that a
// message was started on and taking one back. The user's Claude Code updates itself, so both are typed
// here only, and nothing is handed over unless the running process says it has them.

import type { HookCallback, Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { InputQueue } from './input-queue.js';
import type { Handover } from './provider-chat.js';

/** How long Claude Code gets to answer; it takes a few milliseconds. */
export const CLAUDE_ANSWER_LIMIT_MS = 3000;
/** How long after a reply Claude Code gets to say it started on a message it kept. What the turn then takes has no limit. */
export const CLAUDE_START_LIMIT_MS = 10_000;
/** How long after a Stop the reply gets to end before its process goes. */
export const CLAUDE_STOP_LIMIT_MS = 4000;
/** How long a process that goes, and its saved session, get to say what they still can. */
export const CLAUDE_CLOSE_LIMIT_MS = 2000;

const NEEDED_CAPABILITIES = ['msg_lifecycle_v1', 'interrupt_cancel_queued_v1'];

interface UntypedQuery {
  interrupt(options: { cancelQueued: true }): Promise<unknown>;
  cancelAsyncMessage(uuid: string): Promise<unknown>;
}

/** The fields read here from messages and answers, none of them certain to be there. */
interface UntypedFields {
  type?: unknown;
  subtype?: unknown;
  capabilities?: unknown;
  command_uuid?: unknown;
  state?: unknown;
  is_error?: unknown;
  user_message_uuids?: unknown;
  still_queued?: unknown;
  cancelled?: unknown;
}

const fieldsOf = (value: unknown): UntypedFields => (typeof value === 'object' && value !== null ? value : {});
const names = (list: unknown, id: string): boolean => Array.isArray(list) && list.includes(id);

/** Claude Code's answer, or null when it refused, went away or took too long. */
export async function answered<T>(ask: () => Promise<T>, limitMs = CLAUDE_ANSWER_LIMIT_MS): Promise<{ readonly value: T } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs);
  });
  try {
    return await Promise.race([ask().then((value) => ({ value })), late]);
  } catch (err) {
    console.warn('[claude-chat] no answer from Claude Code or its saved session', { name: err instanceof Error ? err.name : 'Error' });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The message handed over and not settled. */
interface Out {
  readonly handover: Handover;
  /** Lets the hook go on: Claude Code has the message, or nobody needs it any more. */
  readonly arrived: () => void;
  /** Claude Code said it took the message back. */
  cancelled: boolean;
  /** Set once the message is to run as a turn of its own: the wait for the word that it started. */
  startLimit: ReturnType<typeof setTimeout> | null;
}

/**
 * What a reply's result means: `over`, the reply ended; `lost`, a message is still in Claude Code that
 * nobody can take back or wait for; `runs`, the message now runs as a turn of its own.
 */
export type ReplyEnd = 'over' | 'lost' | { readonly runs: string };

export interface ClaudeHandoverPorts {
  begin(): Handover | null;
  /** Told whether the process can take a message during a reply, each time it says. */
  able(able: boolean): void;
  input: InputQueue<SDKUserMessage>;
  query(): Query;
  /** The turn a message was to have never started. */
  lost(): void;
  /** Whether Claude Code's saved session holds the user's message with this id. */
  saved(id: string): Promise<boolean>;
}

/** The handovers of one Claude process. */
export class ClaudeHandovers {
  private able = false;
  private out: Out | null = null;
  /** The running Stop, until its reply ended. */
  private stopping: Promise<boolean> | null = null;

  constructor(private readonly ports: ClaudeHandoverPorts) {}

  /** The hook Claude Code waits for between a batch of tool calls and the next model request. */
  readonly batchEnded: HookCallback = async (_input, _toolUseId, { signal }) => {
    const handover = this.able && !this.out ? this.ports.begin() : null;
    if (!handover) return {};
    const queued = new Promise<void>((resolve) => {
      this.out = { handover, arrived: resolve, cancelled: false, startLimit: null };
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
    const { id, text } = handover;
    this.ports.input.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid: id, priority: 'next', origin: { kind: 'human' } } as SDKUserMessage);
    await answered(() => queued);
    return {};
  };

  /** Reads what a message says about the handover. True when Claude Code dropped `awaited`, the message whose turn is waited for, so no result comes. */
  observe(msg: SDKMessage, awaited: string | null): boolean {
    const { type, subtype, capabilities, command_uuid: about, state } = fieldsOf(msg);
    if (type === 'system' && subtype === 'init') {
      this.able = NEEDED_CAPABILITIES.every((c) => names(capabilities, c));
      this.ports.able(this.able);
    }
    if (type !== 'command_lifecycle') return false;
    if (this.out && about === this.out.handover.id) {
      if (state === 'queued') this.out.arrived();
      if (state === 'cancelled') this.out.cancelled = true;
      if (state === 'started') this.settle('read');
    }
    return state === 'cancelled' && about === awaited;
  }

  /** The reply's result came: settles the message before the chat says the reply ended. */
  async replyEnded(result: SDKMessage): Promise<ReplyEnd> {
    const { out } = this;
    if (!out) return this.over();
    const { id } = out.handover;
    const { user_message_uuids: answers, is_error: failed } = fieldsOf(result);
    if (names(answers, id)) {
      this.settle('read');
      return this.over();
    }
    // The SDK reads answers apart from the messages, so waiting for one here holds only the messages back.
    await this.stopping;
    const taken = out.cancelled || (await this.takeBack(id));
    // The second result without a word of it: only the session can still say that this was its turn.
    const ran = out.startLimit !== null && (await this.isSaved(id));
    if (this.out !== out) return this.over();
    if (taken === false && !out.startLimit && !this.stopping && failed !== true) {
      out.startLimit = setTimeout(() => this.ports.lost(), CLAUDE_START_LIMIT_MS);
      return { runs: id };
    }
    if (taken !== true && !ran) return 'lost';
    if (taken === true) out.cancelled = true;
    await this.settleFromSession();
    return this.over();
  }

  /**
   * Stops the reply and everything Claude Code has queued. False when Claude Code did not confirm it, or
   * dropped `awaited()` before its turn, so no result says that the reply ended.
   */
  stop(awaited: () => string): Promise<boolean> {
    this.stopping = this.askToStop(awaited);
    return this.stopping;
  }

  /** The process is gone, or going: its saved session says whether the agent has the message. */
  async settleFromSession(): Promise<void> {
    const { out } = this;
    if (!out) return;
    const saved = await this.isSaved(out.handover.id);
    if (this.out !== out) return;
    this.settle(saved ? 'read' : out.cancelled ? 'notRead' : 'unsure');
  }

  /** Nobody waits any longer to learn what became of the message. */
  giveUp(): void {
    this.settle(this.out?.cancelled ? 'notRead' : 'unsure');
  }

  private async isSaved(id: string): Promise<boolean> {
    return (await answered(() => this.ports.saved(id)))?.value ?? false;
  }

  private async askToStop(awaited: () => string): Promise<boolean> {
    // A request overtakes a message still on its way in, which would then run after the Stop.
    await answered(() => this.ports.input.drained());
    const query = this.ports.query() as unknown as UntypedQuery;
    const receipt = await answered(() => query.interrupt({ cancelQueued: true }));
    if (!receipt) return false;
    const { still_queued: left, cancelled } = fieldsOf(receipt.value);
    const { out } = this;
    if (out && names(cancelled, out.handover.id)) out.cancelled = true;
    const prompt = awaited();
    if (names(cancelled, prompt) || names(left, prompt)) return false;
    if (!out || out.cancelled) return true;
    // Its turn may start at any moment, too late for this Stop to end it.
    if (out.startLimit) return false;
    const taken = await this.takeBack(out.handover.id);
    if (taken) out.cancelled = true;
    // Neither queued nor given back can mean read a moment ago, which the reply's result settles.
    return taken === true || (taken === false && !names(left, out.handover.id));
  }

  /** Whether Claude Code took the message back; null when it did not say. */
  private async takeBack(id: string): Promise<boolean | null> {
    const answer = await answered(() => (this.ports.query() as unknown as UntypedQuery).cancelAsyncMessage(id));
    return typeof answer?.value === 'boolean' ? answer.value : null;
  }

  private over(): 'over' {
    this.stopping = null;
    return 'over';
  }

  private settle(how: 'read' | 'notRead' | 'unsure'): void {
    const { out } = this;
    if (!out) return;
    this.out = null;
    if (out.startLimit) clearTimeout(out.startLimit);
    out.arrived();
    out.handover[how]();
  }
}
