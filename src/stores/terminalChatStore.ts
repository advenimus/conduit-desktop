import { create } from "zustand";
import type { ChatProvider } from "../lib/chatEvents";

/**
 * The terminal chat open in the Chat tab: the provider's own program in a terminal pane. It lives in
 * memory only; Conduit never saves it, so it cannot be rewound or reopened.
 */
interface TerminalChatState {
  provider: ChatProvider | null;
  /** Changes on every start, so starting again runs a fresh program. */
  epoch: number;
  start: (provider: ChatProvider) => void;
  close: () => void;
}

export const useTerminalChatStore = create<TerminalChatState>((set) => ({
  provider: null,
  epoch: 0,
  start: (provider) => set((s) => ({ provider, epoch: s.epoch + 1 })),
  close: () => set({ provider: null }),
}));
