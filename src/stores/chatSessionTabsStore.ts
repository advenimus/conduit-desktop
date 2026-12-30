import { create } from "zustand";
import { useSessionStore, type Session, type SessionType } from "./sessionStore";
import { useOpenSessionsStore, type OpenSession } from "./openSessionsStore";

/** The chat column's share of a chat tab that shows sessions beside it. */
export const CHAT_SHARE_DEFAULT = 0.42;
const CHAT_SHARE_MIN = 0.25;
const CHAT_SHARE_MAX = 0.75;
const STORAGE_KEY_CHAT_SHARE = "conduit:chat-sessions-share";

export function clampChatShare(share: number): number {
  return Math.min(CHAT_SHARE_MAX, Math.max(CHAT_SHARE_MIN, share));
}

function loadChatShare(): number {
  try {
    const saved = Number.parseFloat(localStorage.getItem(STORAGE_KEY_CHAT_SHARE) ?? "");
    return Number.isFinite(saved) ? clampChatShare(saved) : CHAT_SHARE_DEFAULT;
  } catch {
    return CHAT_SHARE_DEFAULT;
  }
}

interface ChatSessionTabsState {
  /** The session each chat's tab shows; absent or null shows the chat itself in a narrow tab. */
  shownByChat: Readonly<Record<string, string | null>>;
  /** Chats whose sessions the Chats list folds away. */
  collapsed: ReadonlySet<string>;
  chatShare: number;
  /** The Chat tab is wide enough to show the chat and a session side by side; false until it was on screen. */
  wide: boolean;
  show: (chatId: string, sessionId: string | null) => void;
  toggleCollapsed: (chatId: string) => void;
  setChatShare: (share: number) => void;
  setWide: (wide: boolean) => void;
  saveChatShare: () => void;
}

export const useChatSessionTabsStore = create<ChatSessionTabsState>((set, get) => ({
  shownByChat: {},
  collapsed: new Set(),
  chatShare: loadChatShare(),
  wide: false,
  show: (chatId, sessionId) => set((s) => ({ shownByChat: { ...s.shownByChat, [chatId]: sessionId } })),
  toggleCollapsed: (chatId) =>
    set((s) => {
      const collapsed = new Set(s.collapsed);
      if (!collapsed.delete(chatId)) collapsed.add(chatId);
      return { collapsed };
    }),
  setChatShare: (share) => {
    const chatShare = clampChatShare(share);
    if (chatShare !== get().chatShare) set({ chatShare });
  },
  setWide: (wide) => {
    if (wide !== get().wide) set({ wide });
  },
  saveChatShare: () => {
    try {
      localStorage.setItem(STORAGE_KEY_CHAT_SHARE, String(get().chatShare));
    } catch {
      // Storage unavailable: the split just won't survive a restart.
    }
  },
}));

/** A chat's sub-tab sessions, in the order they opened. */
export function chatSessionsOf(sessions: readonly Session[], chatId: string | null): Session[] {
  return chatId ? sessions.filter((s) => s.chatId === chatId) : [];
}

/**
 * The session a chat's tab shows: the chosen one while it is still open. With none chosen, a wide tab
 * shows the first session, so a session the agent opens later never replaces the one in view; a narrow
 * tab shows the chat.
 */
export function shownChatSession(sessions: readonly Session[], chosen: string | null | undefined, wide: boolean): string | null {
  if (chosen && sessions.some((s) => s.id === chosen)) return chosen;
  return wide ? (sessions[0]?.id ?? null) : null;
}

/** A command an agent runs has no view of its own: the agent keeps it. */
const SESSION_TYPES: ReadonlySet<string> = new Set<SessionType>(["local_shell", "ssh", "rdp", "vnc", "web"]);

/**
 * Gives a sub-tab to every session a chat owns that has none yet: an agent's web page, which opens with
 * no tab event, or a session opened before the window loaded. Returns the unsubscribe function.
 */
export function watchChatOwnedSessions(): () => void {
  const place = (open: readonly OpenSession[]) => {
    const store = useSessionStore.getState();
    for (const session of open) {
      if (session.openedBy.kind !== "chat" || !SESSION_TYPES.has(session.connectionType)) continue;
      if (store.sessions.some((s) => s.id === session.sessionId)) continue;
      store.addSession(
        {
          id: session.sessionId,
          type: session.connectionType as SessionType,
          title: session.name,
          status: "connected",
          chatId: session.openedBy.chatId,
          ...(session.entryId ? { entryId: session.entryId } : {}),
          vaultId: session.vault?.vaultId ?? null,
        },
        { activate: false },
      );
    }
  };
  place(useOpenSessionsStore.getState().sessions);
  return useOpenSessionsStore.subscribe((state, prev) => {
    if (state.sessions !== prev.sessions) place(state.sessions);
  });
}

// A closed session leaves the chat's choice, so the tab falls back to its default.
useSessionStore.subscribe((state) => {
  const shown = useChatSessionTabsStore.getState().shownByChat;
  const gone = Object.entries(shown).filter(([, id]) => id !== null && !state.sessions.some((s) => s.id === id));
  if (gone.length === 0) return;
  useChatSessionTabsStore.setState((s) => {
    const shownByChat = { ...s.shownByChat };
    for (const [chatId] of gone) shownByChat[chatId] = null;
    return { shownByChat };
  });
});
