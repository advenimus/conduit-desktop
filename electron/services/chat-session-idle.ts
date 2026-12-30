/**
 * Closes a chat's sessions once its agent is done and nobody touched them for AGENT_DONE_CLOSE_MS.
 * The wait starts again when the agent works again, the user types or clicks in the session, or
 * the user hands it back. A session the user took over, a manual session and an external agent's
 * session never close this way.
 */

import type { LiveChatEvent } from './chats/chat-events.js';
import type { SessionRecord } from './session-record.js';

export const AGENT_DONE_CLOSE_MS = 30 * 60_000;

type IdleRecord = Pick<SessionRecord, 'session_id' | 'origin'>;

export interface ChatSessionIdleDeps {
  readonly records: {
    get(sessionId: string): IdleRecord | undefined;
    values(): Iterable<IdleRecord>;
    onChange(listener: () => void): void;
  };
  readonly drivers: { isTakenOver(sessionId: string): boolean; onChange(listener: () => void): void };
  readonly close: (sessionId: string) => void;
  readonly waitMs?: number;
}

interface Waiting {
  readonly record: IdleRecord;
  readonly timer: ReturnType<typeof setTimeout>;
}

function chatIdOf(record: IdleRecord): string | null {
  const openedBy = record.origin.openedBy;
  return openedBy.kind === 'chat' ? openedBy.chat.id : null;
}

export class ChatSessionIdle {
  /** Chats whose agent is working on a turn. */
  private readonly working = new Set<string>();
  private readonly waiting = new Map<string, Waiting>();
  private readonly waitMs: number;

  constructor(private readonly deps: ChatSessionIdleDeps) {
    this.waitMs = deps.waitMs ?? AGENT_DONE_CLOSE_MS;
    deps.records.onChange(() => this.follow());
    deps.drivers.onChange(() => this.follow());
  }

  /** Follows a chat's own event; whether it started or ended the agent's work. */
  heard(chatId: string, event: LiveChatEvent): boolean {
    // One read mid-reply starts no work, and may be told after its reply was over.
    if (event.type === 'user_message' && !event.midReply) this.agentWorking(chatId);
    else if (event.type === 'turn_ended' || event.type === 'ended' || event.type === 'paused') this.agentDone(chatId);
    else return false;
    return true;
  }

  agentWorking(chatId: string): void {
    this.working.add(chatId);
    this.follow();
  }

  agentDone(chatId: string): void {
    this.working.delete(chatId);
    this.follow();
  }

  /** The user's input reached the session: its wait starts again. */
  touched(sessionId: string): void {
    const waiting = this.waiting.get(sessionId);
    if (!waiting) return;
    this.stop(sessionId, waiting);
    this.start(waiting.record);
  }

  private shouldWait(record: IdleRecord): boolean {
    const chatId = chatIdOf(record);
    return chatId !== null && !this.working.has(chatId) && !this.deps.drivers.isTakenOver(record.session_id);
  }

  /** Starts the wait of every session that should wait and stops the rest, after every change. */
  private follow(): void {
    for (const [sessionId, waiting] of [...this.waiting]) {
      const current = this.deps.records.get(sessionId);
      if (current !== waiting.record || !this.shouldWait(current)) this.stop(sessionId, waiting);
    }
    for (const record of this.deps.records.values()) {
      if (!this.waiting.has(record.session_id) && this.shouldWait(record)) this.start(record);
    }
  }

  private start(record: IdleRecord): void {
    const timer = setTimeout(() => {
      this.waiting.delete(record.session_id);
      this.deps.close(record.session_id);
    }, this.waitMs);
    this.waiting.set(record.session_id, { record, timer });
  }

  private stop(sessionId: string, waiting: Waiting): void {
    clearTimeout(waiting.timer);
    this.waiting.delete(sessionId);
  }
}
