import { create } from "zustand";
import { invoke } from "../lib/electron";
import { disposeTerminalEntry } from "../components/sessions/TerminalView";
import { disposeCommandEntry } from "../components/sessions/CommandView";
import { isPinnedTab } from "../lib/dashboardSessions";
import { closesTab, type SessionStop } from "../lib/sessionEnd";
import { keepSame } from "./keepSame";

export type SessionType = "local_shell" | "ssh" | "rdp" | "vnc" | "web" | "document" | "command" | "dashboard" | "chat";
export type ConnectionStatus = "connecting" | "connected" | "disconnected";

export interface Session {
  id: string;
  type: SessionType;
  title: string;
  status: ConnectionStatus;
  error?: string | null;
  entryId?: string;
  /** The open vault the entry is in, by the main process's id. */
  vaultId?: string | null;
  metadata?: Record<string, unknown>;
  /** The chat whose tab holds this session as a sub-tab; absent for a session with a tab of its own. */
  chatId?: string;
}

/** The vault a tab's entry is in; null for a tab of no entry. */
export function vaultOfTab(id: string): string | null {
  return useSessionStore.getState().sessions.find((s) => s.id === id)?.vaultId ?? null;
}

interface SessionState {
  sessions: Session[];
  activeSessionId: string | null;

  // Actions
  /** A new tab becomes the open one unless `activate` is false: the tab is added behind the open one. */
  addSession: (session: Session, options?: { activate?: boolean }) => void;
  removeSession: (id: string) => void;
  setActiveSession: (id: string | null) => void;
  updateSessionTitle: (id: string, title: string) => void;
  updateSessionStatus: (id: string, status: ConnectionStatus, error?: string | null) => void;
  updateSessionMetadata: (id: string, metadata: Record<string, unknown>) => void;
  reorderSession: (fromIndex: number, toIndex: number) => void;
  replaceSessionId: (oldId: string, newId: string, updates?: Partial<Session>) => void;
  /** Moves a chat's session out of the chat's tab into a tab of its own. */
  popOutSession: (id: string) => void;
  /** Puts a session back into its chat's tab, as a sub-tab. */
  moveSessionToChat: (id: string, chatId: string) => void;
  /** Clear all sessions from the store (backend already cleaned up). */
  clearAll: () => void;

  // Async actions
  createLocalShell: (shellType?: string, cwd?: string) => Promise<string>;
  closeSession: (id: string) => Promise<void>;
}

/** The sessions with one changed; the state as it is when the change says what that session already holds. */
function withSession(state: SessionState, id: string, change: (session: Session) => Partial<Session>): SessionState | Pick<SessionState, "sessions"> {
  const session = state.sessions.find((s) => s.id === id);
  if (!session) return state;
  const next = keepSame(session, { ...session, ...change(session) });
  return next === session ? state : { sessions: state.sessions.map((s) => (s === session ? next : s)) };
}

/** Frees the terminal a session printed to, with everything in it. */
function disposeOutput({ id, type }: Session): void {
  if (type === "local_shell" || type === "ssh") disposeTerminalEntry(id);
  if (type === "command") disposeCommandEntry(id);
}

export const useSessionStore = create<SessionState>((set, get) => ({
  sessions: [],
  activeSessionId: null,

  addSession: (session, options) => {
    const activate = options?.activate !== false;
    // Hide native web views immediately before state change so they don't
    // linger on top of the newly-active session during the React render cycle.
    const { activeSessionId: prevId } = get();
    if (activate && prevId !== session.id) {
      invoke("web_session_hide_all").catch(() => {});
    }
    set((state) => {
      // Deduplicate: if session with same ID exists, update it in-place. Why it failed before says nothing about now.
      const existing = state.sessions.find((s) => s.id === session.id);
      if (existing) {
        return {
          sessions: state.sessions.map((s) =>
            s.id === session.id ? { ...s, error: null, ...session } : s
          ),
          activeSessionId: activate ? session.id : state.activeSessionId,
        };
      }
      return {
        sessions: [...state.sessions, session],
        activeSessionId: activate ? session.id : state.activeSessionId,
      };
    });
  },

  removeSession: (id) =>
    set((state) => {
      // Pinned tabs only leave through clearAll.
      if (isPinnedTab(id)) return state;
      const newSessions = state.sessions.filter((s) => s.id !== id);
      const newActiveId =
        state.activeSessionId === id
          ? newSessions.length > 0
            ? newSessions[newSessions.length - 1].id
            : null
          : state.activeSessionId;
      return {
        sessions: newSessions,
        activeSessionId: newActiveId,
      };
    }),

  setActiveSession: (id) => {
    const { activeSessionId: prevId } = get();
    if (prevId !== id) {
      invoke("web_session_hide_all").catch(() => {});
    }
    set({ activeSessionId: id });
  },

  updateSessionTitle: (id, title) => set((state) => withSession(state, id, () => ({ title }))),

  updateSessionStatus: (id, status, error) => set((state) => withSession(state, id, () => ({ status, error: error ?? null }))),

  updateSessionMetadata: (id, metadata) => set((state) => withSession(state, id, (s) => ({ metadata: { ...s.metadata, ...metadata } }))),

  reorderSession: (fromIndex, toIndex) =>
    set((state) => {
      if (fromIndex === toIndex) return state;
      const sessions = [...state.sessions];
      const [moved] = sessions.splice(fromIndex, 1);
      sessions.splice(toIndex, 0, moved);
      return { sessions };
    }),

  replaceSessionId: (oldId, newId, updates) =>
    set((state) => {
      if (isPinnedTab(oldId)) return state;
      const session = state.sessions.find((s) => s.id === oldId);
      if (!session) return state;
      return {
        sessions: state.sessions.map((s) =>
          s.id === oldId ? { ...s, ...updates, id: newId } : s
        ),
        activeSessionId: state.activeSessionId === oldId ? newId : state.activeSessionId,
      };
    }),

  popOutSession: (id) =>
    set((state) => {
      const session = state.sessions.find((s) => s.id === id);
      if (!session?.chatId) return state;
      const { chatId: _chatId, ...own } = session;
      return { sessions: state.sessions.map((s) => (s.id === id ? own : s)) };
    }),

  moveSessionToChat: (id, chatId) =>
    set((state) => {
      const session = state.sessions.find((s) => s.id === id);
      if (!session || session.chatId === chatId || isPinnedTab(id)) return state;
      return { sessions: state.sessions.map((s) => (s.id === id ? { ...s, chatId } : s)) };
    }),

  clearAll: () => {
    get().sessions.forEach(disposeOutput);
    set({ sessions: [], activeSessionId: null });
  },

  createLocalShell: async (shellType?: string, cwd?: string) => {
    try {
      const sessionId = await invoke<string>("local_shell_create", {
        shellType,
        cwd,
      });

      // Derive tab title from last path segment when cwd is provided
      let title = shellType ? `${shellType}` : "Terminal";
      if (cwd) {
        const segment = cwd.replace(/\\/g, "/").split("/").filter(Boolean).pop();
        if (segment) title = `Terminal (${segment})`;
      }

      const session: Session = {
        id: sessionId,
        type: "local_shell",
        title,
        status: "connected",
      };

      get().addSession(session);
      return sessionId;
    } catch (error) {
      console.error("Failed to create local shell:", error);
      throw error;
    }
  },

  closeSession: async (id) => {
    if (isPinnedTab(id)) return;
    const session = get().sessions.find((s) => s.id === id);
    const type = session?.type;
    // A pending SSH or web connection can replace this id while cleanup is waiting.
    if (session?.status === "connecting" && (type === "ssh" || type === "web")) {
      get().removeSession(id);
      return releaseSession(id, type);
    }
    // These hold nothing to end, so their tab goes at once.
    if (type !== "document" && type !== "dashboard") await releaseSession(id, type);
    get().removeSession(id);
  },
}));

/** Ends what a connection, command or terminal holds, in the main process and in the window. Its tab is the caller's to remove. */
export async function releaseSession(id: string, type: SessionType | undefined): Promise<void> {
  try {
    if (type === "command") {
      await invoke("command_cancel", { sessionId: id }).catch(() => {});
      disposeCommandEntry(id);
    } else if (type === "web") {
      await invoke("web_session_close", { sessionId: id });
    } else if (type === "rdp") {
      await invoke("rdp_disconnect", { sessionId: id });
    } else if (type === "vnc") {
      await invoke("vnc_disconnect", { sessionId: id });
    } else {
      await invoke("terminal_close", { sessionId: id });
      disposeTerminalEntry(id);
    }
  } catch (error) {
    console.error("Failed to close session:", error);
  }
}

/** The main process closed a session (an agent's connection_close, a chat ending, a lock); its tab goes too. */
export const SESSION_CLOSED_EVENT = "session:closed";

/** Drops the tab of every session the main process closes, with no IPC: the session is already gone. Returns the unsubscribe function. */
export function watchClosedSessions(): () => void {
  return window.electron.on(SESSION_CLOSED_EVENT, (payload: unknown) => {
    const sessionId = (payload as { sessionId?: unknown } | null)?.sessionId;
    if (typeof sessionId !== "string") return;
    const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
    if (!session) return;
    disposeOutput(session);
    useSessionStore.getState().removeSession(sessionId);
  });
}

/** A terminal's or a remote desktop's shell or connection stopped, whether or not anyone meant it to. */
const SESSION_STATUS_EVENTS = ["terminal:status", "rdp:status"] as const;

/**
 * Closes the tab of a session that was ended on purpose and marks any other as disconnected. A reconnect ends the old
 * connection itself, which is neither. Returns the unsubscribe function.
 */
export function watchStoppedSessions(): () => void {
  const stopped = (payload: unknown) => {
    const data = payload as SessionStop & { sessionId: string; status: string };
    if (data.status !== "disconnected") return;
    const store = useSessionStore.getState();
    const session = store.sessions.find((s) => s.id === data.sessionId);
    if (!session || session.metadata?.reconnecting) return;
    if (closesTab(session, data)) void store.closeSession(session.id);
    else store.updateSessionStatus(session.id, "disconnected", data.error);
  };
  const unwatch = SESSION_STATUS_EVENTS.map((event) => window.electron.on(event, stopped));
  return () => unwatch.forEach((stop) => stop());
}

/** The main process opened a session for an agent (a chat's or an outside one's). */
export const SESSION_AGENT_OPENED_EVENT = "session:mcp-created";

/**
 * Gives each session an agent opens a place the user is never moved to: a chat's session becomes a
 * sub-tab of that chat's tab, an outside agent's a tab behind the open one. Returns the unsubscribe function.
 */
export function watchAgentOpenedSessions(): () => void {
  return window.electron.on(SESSION_AGENT_OPENED_EVENT, (payload: unknown) => {
    const data = payload as { sessionId?: unknown; type?: unknown; title?: unknown; chatId?: unknown } | null;
    if (typeof data?.sessionId !== "string" || typeof data.type !== "string" || typeof data.title !== "string") return;
    const store = useSessionStore.getState();
    if (store.sessions.some((s) => s.id === data.sessionId)) return;
    const chatId = typeof data.chatId === "string" && data.chatId ? { chatId: data.chatId } : {};
    store.addSession({ id: data.sessionId, type: data.type as SessionType, title: data.title, status: "connected", ...chatId }, { activate: false });
  });
}
