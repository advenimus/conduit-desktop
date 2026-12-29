import { useMemo } from "react";
import { recordedStatus } from "../../../lib/openEntries";
import { drivingOf } from "../../../lib/sessionDriving";
import { showSession } from "../../../lib/showSession";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { useSessionStore, type Session, type SessionType } from "../../../stores/sessionStore";
import { HOME_RECENT_LIMIT } from "../../../types/dashboard";
import type { EntryMeta } from "../../../types/entry";
import { useLoadedHistory, type VaultRecentConnection } from "./homeFeeds";
import { useHomeVaults, type HomeVault } from "./homeVaults";
import { selectSessions } from "./storeSelectors";

export type SessionUser = "Opened by you" | "A chat is driving" | "An agent is driving" | "You have control";

/** One open session as Home shows it. */
export interface HomeOpenSession {
  readonly sessionId: string;
  /** Its tab's name when a tab shows it, as in the chats pane. */
  readonly name: string;
  readonly kind: SessionType;
  /** Null for a session of no entry, or of an entry its vault no longer holds. */
  readonly entry: EntryMeta | null;
  readonly entryId: string | null;
  readonly vaultId: string | null;
  readonly connecting: boolean;
  readonly usedBy: SessionUser;
  /** The chat it belongs to; null for a person's own or an outside agent's. */
  readonly chatId: string | null;
}

/** What a tab can be made for. A command an agent runs is not here: its tab would run it a second time. */
const KINDS_A_TAB_CAN_SHOW: ReadonlySet<string> = new Set<SessionType>(["local_shell", "ssh", "rdp", "vnc", "web"]);

function sessionUser(session: OpenSession): SessionUser {
  const driving = drivingOf(session).kind;
  if (driving === "user") return "Opened by you";
  if (driving === "taken_over") return "You have control";
  return session.openedBy.kind === "chat" ? "A chat is driving" : "An agent is driving";
}

function entryIn(homeVaults: readonly HomeVault[], vaultId: string | null, entryId: string | null): EntryMeta | null {
  return homeVaults.find((h) => h.vault.id === vaultId)?.entries.find((e) => e.id === entryId) ?? null;
}

function fromRecord(session: OpenSession, tab: Session | undefined, homeVaults: readonly HomeVault[]): HomeOpenSession {
  const vaultId = session.vault?.vaultId ?? null;
  return {
    sessionId: session.sessionId,
    name: tab?.title || session.name,
    kind: session.connectionType as SessionType,
    entry: entryIn(homeVaults, vaultId, session.entryId),
    entryId: session.entryId,
    vaultId,
    connecting: recordedStatus(tab) === "connecting",
    usedBy: sessionUser(session),
    chatId: session.openedBy.kind === "chat" ? session.openedBy.chatId : null,
  };
}

/** Only a person's own session has a tab before it is open, so a tab that is still connecting is theirs. */
function fromConnectingTab(tab: Session, homeVaults: readonly HomeVault[]): HomeOpenSession {
  const vaultId = tab.vaultId ?? null;
  const entryId = tab.entryId ?? null;
  return {
    sessionId: tab.id,
    name: tab.title,
    kind: tab.type,
    entry: entryIn(homeVaults, vaultId, entryId),
    entryId,
    vaultId,
    connecting: true,
    usedBy: "Opened by you",
    chatId: tab.chatId ?? null,
  };
}

/**
 * The open sessions Home shows, newest first. The main process records a session once it is connected and
 * forgets it when it ends, so one still connecting is known by its tab alone. Nothing of a locked vault is
 * shown: not the name of a session that was still connecting when it locked, and no picture of one that ends late.
 */
export function openNowOf(recorded: readonly OpenSession[], tabs: readonly Session[], homeVaults: readonly HomeVault[]): HomeOpenSession[] {
  const tabById = new Map(tabs.map((tab) => [tab.id, tab]));
  const recordedIds = new Set(recorded.map((s) => s.sessionId));
  const connectingTabs = tabs.filter((tab) => tab.status === "connecting" && !recordedIds.has(tab.id));

  const isDropped = (s: OpenSession) => recordedStatus(tabById.get(s.sessionId)) === "disconnected";
  const hasNothingToShow = (s: OpenSession) => !tabById.has(s.sessionId) && !KINDS_A_TAB_CAN_SHOW.has(s.connectionType);
  /** Its tab takes the session's own id a moment after the record does; until then the tab stands for both. */
  const isStillATab = (s: OpenSession) =>
    !tabById.has(s.sessionId)
    && s.openedBy.kind === "manual"
    && s.entryId !== null
    && connectingTabs.some((tab) => tab.entryId === s.entryId && (tab.vaultId ?? null) === (s.vault?.vaultId ?? null));

  const isLockedAway = ({ vaultId }: HomeOpenSession) => vaultId !== null && !homeVaults.some((h) => h.vault.id === vaultId);

  return [
    ...recorded
      .filter((s) => !isDropped(s) && !hasNothingToShow(s) && !isStillATab(s))
      .map((s) => fromRecord(s, tabById.get(s.sessionId), homeVaults)),
    ...connectingTabs.map((tab) => fromConnectingTab(tab, homeVaults)),
  ]
    .filter((s) => !isLockedAway(s))
    .reverse();
}

export function useOpenNow(): readonly HomeOpenSession[] {
  const recorded = useOpenSessionsStore((s) => s.sessions);
  const tabs = useSessionStore(selectSessions);
  const homeVaults = useHomeVaults();
  return useMemo(() => openNowOf(recorded, tabs, homeVaults), [recorded, tabs, homeVaults]);
}

/** Brings the session forward wherever it lives: its own tab, or its chat's. One without a tab gets one; no pane is ever split. */
export function showOpenSession(session: Pick<HomeOpenSession, "sessionId" | "name" | "kind" | "entryId" | "vaultId" | "chatId">): void {
  const { sessions, addSession } = useSessionStore.getState();
  if (!sessions.some((s) => s.id === session.sessionId)) {
    addSession(
      {
        id: session.sessionId,
        type: session.kind,
        title: session.name,
        status: "connected",
        vaultId: session.vaultId,
        ...(session.entryId ? { entryId: session.entryId } : {}),
        ...(session.chatId ? { chatId: session.chatId } : {}),
      },
      { activate: !session.chatId },
    );
  }
  showSession(session.sessionId);
}

/** A recent connection with its entry, which its vault still holds. */
export interface RecentEntry extends VaultRecentConnection {
  readonly entry: EntryMeta;
}

const entryKey = (vaultId: string, entryId: string) => `${vaultId}\n${entryId}`;

/** The newest `limit` rows whose entry still exists; without the entries in `open` when `leaveOutOpen`. */
export function recentEntriesOf(
  history: readonly VaultRecentConnection[],
  homeVaults: readonly HomeVault[],
  open: readonly Pick<HomeOpenSession, "vaultId" | "entryId">[],
  leaveOutOpen: boolean,
  limit: number,
): RecentEntry[] {
  const entries = new Map(homeVaults.flatMap((h) => h.entries.map((entry) => [entryKey(h.vault.id, entry.id), entry] as const)));
  const openKeys = new Set(open.flatMap((s) => (s.vaultId && s.entryId ? [entryKey(s.vaultId, s.entryId)] : [])));
  return history
    .flatMap((row) => {
      const key = entryKey(row.vaultId, row.entryId);
      const entry = entries.get(key);
      const isOpen = openKeys.has(key);
      if (!entry || (isOpen && leaveOutOpen)) return [];
      // The history hears that a session ended a moment later than Home does.
      const lastOutcome = row.lastOutcome === "open" && !isOpen ? "closed" : row.lastOutcome;
      return [{ ...row, lastOutcome, entry }];
    })
    .slice(0, limit);
}

/**
 * Recently connected, for Home. An open session is left out while Open now shows it, so pass whether that
 * section is on the page. Null until the history was read, and when it cannot be. Loads only while `active`.
 */
export function useRecentEntries(active: boolean, openNowShown: boolean): readonly RecentEntry[] | null {
  const history = useLoadedHistory(active);
  const open = useOpenNow();
  const homeVaults = useHomeVaults();
  return useMemo(() => history && recentEntriesOf(history, homeVaults, open, openNowShown, HOME_RECENT_LIMIT), [history, homeVaults, open, openNowShown]);
}
