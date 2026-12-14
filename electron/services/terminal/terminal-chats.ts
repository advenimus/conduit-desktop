// The terminal chats running here: the user's own Claude Code or Codex in a terminal pane. A listener
// hears one start or close, and start or stop working, so a list it keeps never shows work that ended.

import type { ChatProvider } from '../chats/chat-events.js';

/** A CLI agent terminal counts as a running AI task while it had input or output this recently. */
export const AGENT_ACTIVE_WINDOW_MS = 2 * 60 * 1000;

/** What the terminal manager keeps of a terminal's input and output; read live, never copied. */
export interface TerminalActivity {
  readonly createdAt: number;
  readonly lastOutputAt: number;
  /** Last keystroke or paste from the user or an agent; null before the first one. */
  readonly lastInputAt: number | null;
}

/**
 * An agent terminal the user never typed into is only the idle CLI (its start-up banner is not
 * a task); after input, the task runs while input or output keeps coming.
 */
export function agentTerminalActive(s: Omit<TerminalActivity, 'createdAt'>, nowMs: number): boolean {
  if (s.lastInputAt === null) return false;
  return nowMs - Math.max(s.lastInputAt, s.lastOutputAt) <= AGENT_ACTIVE_WINDOW_MS;
}

/** A terminal chat running here: its agent terminal's id, its provider, when it started and whether it works now. */
export interface TerminalChatInfo {
  readonly id: string;
  readonly provider: ChatProvider;
  readonly startedAt: number;
  readonly active: boolean;
}

interface Tracked {
  readonly provider: ChatProvider;
  readonly activity: TerminalActivity;
  active: boolean;
  /** Fires when the work would end if nothing more comes in or out. */
  idleCheck: ReturnType<typeof setTimeout> | null;
}

export class TerminalChats {
  private readonly chats = new Map<string, Tracked>();
  private readonly listeners = new Set<() => void>();

  /** Hears a terminal chat start, close, or start or stop working. Returns a function that stops listening. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The terminal chats running here, oldest first. */
  list(): TerminalChatInfo[] {
    return [...this.chats].map(([id, c]) => ({ id, provider: c.provider, startedAt: c.activity.createdAt, active: c.active }));
  }

  add(id: string, provider: ChatProvider, activity: TerminalActivity): void {
    const chat: Tracked = { provider, activity, active: agentTerminalActive(activity, Date.now()), idleCheck: null };
    this.chats.set(id, chat);
    if (chat.active) this.checkIdleLater(chat);
    this.changed();
  }

  remove(id: string): void {
    const chat = this.chats.get(id);
    if (!chat) return;
    if (chat.idleCheck) clearTimeout(chat.idleCheck);
    this.chats.delete(id);
    this.changed();
  }

  /** The terminal had input or output: a chat that was idle may work now. */
  touched(id: string): void {
    const chat = this.chats.get(id);
    if (!chat || chat.active || !agentTerminalActive(chat.activity, Date.now())) return;
    chat.active = true;
    this.checkIdleLater(chat);
    this.changed();
  }

  private checkIdleLater(chat: Tracked): void {
    const { lastInputAt, lastOutputAt } = chat.activity;
    const endsAt = Math.max(lastInputAt ?? 0, lastOutputAt) + AGENT_ACTIVE_WINDOW_MS + 1;
    chat.idleCheck = setTimeout(() => {
      chat.idleCheck = null;
      if (agentTerminalActive(chat.activity, Date.now())) {
        this.checkIdleLater(chat);
        return;
      }
      chat.active = false;
      this.changed();
    }, Math.max(0, endsAt - Date.now()));
    chat.idleCheck.unref();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
