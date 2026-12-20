// The terminal chats running here: the user's own Claude Code or Codex in a terminal pane. A listener
// hears one start or close, and start or stop working, so a list it keeps never shows work that ended.

import type { ChatProvider } from '../chats/chat-events.js';

/** A CLI agent terminal counts as a running AI task while it had input or output this recently. */
export const AGENT_ACTIVE_WINDOW_MS = 2 * 60 * 1000;

/** A working CLI redraws its status at least this often, so output this recent means it works right now. */
export const AGENT_LIVE_WINDOW_MS = 3 * 1000;

/** Output this soon after a keystroke is the program echoing it, not working. */
export const AGENT_ECHO_MS = 250;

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
  /** It had input or output within AGENT_ACTIVE_WINDOW_MS (agentTerminalActive). */
  readonly active: boolean;
  /** It printed on its own within AGENT_LIVE_WINDOW_MS: working this moment, not waiting at its prompt. */
  readonly live: boolean;
}

interface Tracked {
  readonly provider: ChatProvider;
  readonly activity: TerminalActivity;
  active: boolean;
  live: boolean;
  /** Fires when the work would end if nothing more comes in or out. */
  idleCheck: ReturnType<typeof setTimeout> | null;
  /** Fires when the program would be quiet if it prints nothing more. */
  quietCheck: ReturnType<typeof setTimeout> | null;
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
    return [...this.chats].map(([id, c]) => ({ id, provider: c.provider, startedAt: c.activity.createdAt, active: c.active, live: c.live }));
  }

  add(id: string, provider: ChatProvider, activity: TerminalActivity): void {
    const chat: Tracked = { provider, activity, active: agentTerminalActive(activity, Date.now()), live: false, idleCheck: null, quietCheck: null };
    this.chats.set(id, chat);
    if (chat.active) this.checkIdleLater(chat);
    this.changed();
  }

  remove(id: string): void {
    const chat = this.chats.get(id);
    if (!chat) return;
    if (chat.idleCheck) clearTimeout(chat.idleCheck);
    if (chat.quietCheck) clearTimeout(chat.quietCheck);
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

  /**
   * The program printed. Before the first input that is its start-up banner, and right after a keystroke
   * it is the echo; otherwise it works right now, until it is quiet for AGENT_LIVE_WINDOW_MS.
   */
  printed(id: string): void {
    this.touched(id);
    const chat = this.chats.get(id);
    const { lastInputAt, lastOutputAt } = chat?.activity ?? { lastInputAt: null, lastOutputAt: 0 };
    if (!chat || chat.live || lastInputAt === null || lastOutputAt - lastInputAt < AGENT_ECHO_MS) return;
    chat.live = true;
    this.checkQuietLater(chat);
    this.changed();
  }

  private checkQuietLater(chat: Tracked): void {
    chat.quietCheck = setTimeout(() => {
      chat.quietCheck = null;
      if (Date.now() - chat.activity.lastOutputAt < AGENT_LIVE_WINDOW_MS) {
        this.checkQuietLater(chat);
        return;
      }
      chat.live = false;
      this.changed();
    }, Math.max(0, chat.activity.lastOutputAt + AGENT_LIVE_WINDOW_MS - Date.now()));
    chat.quietCheck.unref();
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
