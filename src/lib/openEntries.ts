import { useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { useOpenSessionsStore, type OpenSession } from "../stores/openSessionsStore";
import { useSessionStore, type ConnectionStatus, type Session } from "../stores/sessionStore";

type SessionOfEntry = Pick<OpenSession, "sessionId" | "vault" | "entryId">;
type TabOfSession = Pick<Session, "id" | "status">;

/**
 * How a session the main process records is doing, by the tab that shows it. The record alone cannot say: it keeps a
 * web page that failed to load until its tab closes. A session no tab shows is connected, or it would not be recorded.
 */
export const recordedStatus = (tab: Pick<Session, "status"> | undefined): ConnectionStatus => tab?.status ?? "connected";

/** The entries of one vault with at least one connected session. A session of no entry, such as a local shell, is in no vault's set. */
export function openEntryIdsOf(sessions: readonly SessionOfEntry[], tabs: readonly TabOfSession[], vaultId: string | null): ReadonlySet<string> {
  const ids = new Set<string>();
  if (vaultId === null) return ids;
  for (const { sessionId, vault, entryId } of sessions) {
    if (entryId === null || vault?.vaultId !== vaultId) continue;
    if (recordedStatus(tabs.find((tab) => tab.id === sessionId)) === "connected") ids.add(entryId);
  }
  return ids;
}

const openNowIn = (vaultId: string | null) => openEntryIdsOf(useOpenSessionsStore.getState().sessions, useSessionStore.getState().sessions, vaultId);

/** One subscription to both stores, so a tab's change draws a tree again only when that tree's own set changes. */
function watchBoth(onChange: () => void): () => void {
  const unwatch = [useOpenSessionsStore.subscribe(onChange), useSessionStore.subscribe(onChange)];
  return () => unwatch.forEach((stop) => stop());
}

/** `openEntryIdsOf` the vault right now. It stays the same set until an entry of this vault opens or closes. */
export function useOpenEntryIds(vaultId: string | null): ReadonlySet<string> {
  const read = useShallow(openNowIn);
  return useSyncExternalStore(watchBoth, () => read(vaultId));
}

/** How many entries of the vault are open, for the words "2 open". */
export function useOpenEntryCount(vaultId: string | null): number {
  return useSyncExternalStore(watchBoth, () => openNowIn(vaultId).size);
}
