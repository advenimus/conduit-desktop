import { create } from "zustand";
import { invoke } from "../lib/electron";

export const OPEN_SESSIONS_CHANGED_EVENT = "open-sessions:changed";

/** Who opened a session: the user from the app's screens, an external agent by the name it gives itself, or the chat that owns it. */
export type OpenSessionOpener =
  | { readonly kind: "manual" }
  | { readonly kind: "external_agent"; readonly name: string | null }
  | { readonly kind: "chat"; readonly chatId: string; readonly name: string };

/** One live session as the main process's session record reports it (`open_sessions_list`). */
export interface OpenSession {
  readonly sessionId: string;
  readonly name: string;
  readonly connectionType: string;
  /** The open vault it came from, by the main process's id; null for one of no vault. */
  readonly vault: { readonly kind: "personal" | "team"; readonly vaultId: string } | null;
  readonly entryId: string | null;
  readonly openedBy: OpenSessionOpener;
  /** The user took this agent's session over; its agent waits until Hand back. */
  readonly takenOver: boolean;
}

function isOpener(v: unknown): v is OpenSessionOpener {
  const o = v as { kind?: unknown; name?: unknown; chatId?: unknown } | null;
  if (typeof o !== "object" || o === null) return false;
  if (o.kind === "manual") return true;
  if (o.kind === "chat") return typeof o.chatId === "string" && typeof o.name === "string";
  return o.kind === "external_agent" && (o.name === null || typeof o.name === "string");
}

function isOpenSession(v: unknown): v is OpenSession {
  const s = v as Record<string, unknown> | null;
  if (typeof s !== "object" || s === null) return false;
  const vault = s.vault as { kind?: unknown; vaultId?: unknown } | null;
  return typeof s.sessionId === "string"
    && typeof s.name === "string"
    && typeof s.connectionType === "string"
    && (s.entryId === null || typeof s.entryId === "string")
    && (vault === null || (typeof vault === "object" && (vault.kind === "personal" || vault.kind === "team") && typeof vault.vaultId === "string"))
    && isOpener(s.openedBy)
    && typeof s.takenOver === "boolean";
}

export function isOpenSessionList(value: unknown): value is OpenSession[] {
  return Array.isArray(value) && value.every(isOpenSession);
}

interface OpenSessionsState {
  /** In the order they were opened. */
  sessions: readonly OpenSession[];
  /** Re-reads the live sessions from the main process. */
  refresh: () => Promise<void>;
}

export const useOpenSessionsStore = create<OpenSessionsState>((set) => ({
  sessions: [],
  refresh: async () => {
    try {
      const listed = await invoke<unknown>("open_sessions_list");
      if (isOpenSessionList(listed)) set({ sessions: listed });
      else console.error("open_sessions_list returned an unexpected shape");
    } catch (err) {
      console.error("Failed to list open sessions:", err);
    }
  },
}));

/** Follows every session the main process records or removes. Returns the unsubscribe function. */
export function watchOpenSessions(): () => void {
  return window.electron.on(OPEN_SESSIONS_CHANGED_EVENT, (payload: unknown) => {
    if (isOpenSessionList(payload)) useOpenSessionsStore.setState({ sessions: payload });
  });
}
