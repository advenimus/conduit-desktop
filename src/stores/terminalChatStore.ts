import { create } from "zustand";
import type { ChatProvider } from "../lib/chatEvents";

/** A terminal chat: the provider's own program in a terminal pane. */
export interface TerminalChat {
  id: string;
  provider: ChatProvider;
  startedAt: number;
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
  /** Starts a fresh program for the provider and shows it. */
  start: (provider: ChatProvider) => void;
  /** Shows a running terminal chat, or none (a normal chat shows). */
  show: (id: string | null) => void;
  /** Ends the terminal chat's program. */
  close: (id: string) => void;
}

let started = 0;

export const useTerminalChatStore = create<TerminalChatState>((set) => ({
  chats: [],
  openId: null,
  start: (provider) => {
    const id = `terminal-chat-${++started}`;
    set((s) => ({ chats: [...s.chats, { id, provider, startedAt: Date.now() }], openId: id }));
  },
  show: (id) => set((s) => ({ openId: id !== null && s.chats.some((c) => c.id === id) ? id : null })),
  close: (id) =>
    set((s) => ({ chats: s.chats.filter((c) => c.id !== id), openId: s.openId === id ? null : s.openId })),
}));
