import { create } from "zustand";
import { shallow } from "zustand/shallow";
import { invoke } from "../lib/electron";
import type { ChatProvider } from "../lib/chatEvents";

export const TERMINAL_CHATS_CHANGED_EVENT = "terminal-chats:changed";

/** A terminal chat: the provider's own program in a terminal pane. */
export interface TerminalChat {
  id: string;
  provider: ChatProvider;
  startedAt: number;
  /** Its agent terminal, once the program started. */
  sessionId?: string;
  /** The program had input or output lately (main process, TerminalChats); false while it waits at its prompt. */
  working: boolean;
  /** The program prints right now; a working chat that is quiet keeps its place in Working now without a spinner. */
  live: boolean;
}

interface TerminalChatWork {
  sessionId: string;
  working: boolean;
  live: boolean;
}

/**
 * The terminal chats running now and which one the Chat tab shows. They live in memory only; Conduit
 * never saves them, so they cannot be rewound or reopened. Each keeps its program while another chat
 * shows, and ends when closed.
 */
interface TerminalChatState {
  chats: TerminalChat[];
  /** The terminal chat in the Chat tab; null while a normal chat shows. */
  openId: string | null;
  /** The agent terminals that work now, as the main process last said. */
  workingSessions: ReadonlySet<string>;
  /** The agent terminals that print right now, as the main process last said. */
  liveSessions: ReadonlySet<string>;
  /** Starts a fresh program for the provider and shows it. */
  start: (provider: ChatProvider) => void;
  /** Shows a running terminal chat, or none (a normal chat shows). */
  show: (id: string | null) => void;
  /** Ends the terminal chat's program. */
  close: (id: string) => void;
  /** Ties a terminal chat to the agent terminal its program runs in. */
  attach: (id: string, sessionId: string) => void;
  /** Takes the main process's word on which agent terminals work now. */
  setWorking: (work: readonly TerminalChatWork[]) => void;
  /** The account ended: its terminal chats go, and their programs end (the main process ends them too). */
  endAccount: () => void;
}

let started = 0;

export const useTerminalChatStore = create<TerminalChatState>((set) => ({
  chats: [],
  openId: null,
  workingSessions: new Set(),
  liveSessions: new Set(),
  start: (provider) => {
    const id = `terminal-chat-${++started}`;
    set((s) => ({ chats: [...s.chats, { id, provider, startedAt: Date.now(), working: false, live: false }], openId: id }));
  },
  show: (id) => set((s) => ({ openId: id !== null && s.chats.some((c) => c.id === id) ? id : null })),
  close: (id) =>
    set((s) => ({ chats: s.chats.filter((c) => c.id !== id), openId: s.openId === id ? null : s.openId })),
  attach: (id, sessionId) =>
    set((s) => ({
      chats: s.chats.map((c) => (c.id === id ? { ...c, sessionId, working: s.workingSessions.has(sessionId), live: s.liveSessions.has(sessionId) } : c)),
    })),
  endAccount: () => set({ chats: [], openId: null, workingSessions: new Set(), liveSessions: new Set() }),
  setWorking: (work) => {
    const workingSessions = new Set(work.filter((w) => w.working).map((w) => w.sessionId));
    const liveSessions = new Set(work.filter((w) => w.working && w.live).map((w) => w.sessionId));
    set((s) => {
      const told = s.chats.map((c) => {
        const working = c.sessionId !== undefined && workingSessions.has(c.sessionId);
        const live = c.sessionId !== undefined && liveSessions.has(c.sessionId);
        return working === c.working && live === c.live ? c : { ...c, working, live };
      });
      const chats = shallow(told, s.chats) ? s.chats : told;
      const nothingNew = chats === s.chats && shallow(workingSessions, s.workingSessions) && shallow(liveSessions, s.liveSessions);
      return nothingNew ? s : { workingSessions, liveSessions, chats };
    });
  },
}));

function isWorkList(value: unknown): value is TerminalChatWork[] {
  return Array.isArray(value) && value.every((w) => typeof w?.sessionId === "string" && typeof w?.working === "boolean" && typeof w?.live === "boolean");
}

/** Follows which terminal chats work now. Returns the unsubscribe function. */
export function watchTerminalChats(): () => void {
  // A change pushed before the first list answers is newer than that answer.
  let heard = false;
  const stop = window.electron.on(TERMINAL_CHATS_CHANGED_EVENT, (payload: unknown) => {
    if (!isWorkList(payload)) return;
    heard = true;
    useTerminalChatStore.getState().setWorking(payload);
  });
  invoke<unknown>("terminal_chats_list")
    .then((listed) => {
      if (heard) return;
      if (isWorkList(listed)) useTerminalChatStore.getState().setWorking(listed);
      else console.error("terminal_chats_list returned an unexpected shape");
    })
    .catch((err) => console.error("Failed to list terminal chats:", err));
  return stop;
}
