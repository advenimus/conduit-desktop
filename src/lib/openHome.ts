import { useVaultStore } from "../stores/vaultStore";
import { useSessionStore, type Session } from "../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../stores/layoutStore";
import { CHAT_SESSION_ID, CHAT_TITLE, HOME_SESSION_ID, HOME_TITLE } from "./dashboardSessions";
import { focusSession } from "./focusSession";

const PINNED_TABS: readonly Session[] = [
  { id: CHAT_SESSION_ID, type: "chat", title: CHAT_TITLE, status: "connected" },
  { id: HOME_SESSION_ID, type: "dashboard", title: HOME_TITLE, status: "connected" },
];

/**
 * Puts the pinned tabs (the chat, then Home) first in the first pane when one is missing. The chat tab
 * stays with every vault locked, since chats do not depend on a vault; Home needs an unlocked one. A
 * missing sessions list (the layout store and the recorder read it as empty) cannot take a tab, so the
 * check waits for the next change.
 */
export function ensurePinnedTabs(): void {
  const sessions = useSessionStore.getState().sessions;
  if (!sessions) return;
  const wanted = useVaultStore.getState().isUnlocked ? PINNED_TABS : PINNED_TABS.filter((tab) => tab.id === CHAT_SESSION_ID);
  const missing = wanted.filter((tab) => !sessions.some((s) => s.id === tab.id));
  if (missing.length === 0) return;

  const layout = useLayoutStore.getState();
  const firstPane = getAllLeaves(layout.root)[0];
  layout.setFocusedPane(firstPane.id);
  for (const tab of missing) {
    useSessionStore.getState().addSession({ ...tab });
    const pane = getAllLeaves(useLayoutStore.getState().root).find((leaf) => leaf.id === firstPane.id);
    const index = pane?.sessionIds.indexOf(tab.id) ?? -1;
    if (index > 0) useLayoutStore.getState().reorderSessionInPane(firstPane.id, index, 0);
  }
}

export function openHome(): void {
  if (!useVaultStore.getState().isUnlocked) return;
  ensurePinnedTabs();
  focusSession(HOME_SESSION_ID);
}

/**
 * Brings the pinned tabs back after anything that clears the sessions while a vault stays or becomes unlocked.
 * The check waits for a microtask: lockVault clears the sessions before it marks the vault locked.
 */
export function installPinnedTabGuard(): () => void {
  let scheduled = false;
  let disposed = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!disposed) ensurePinnedTabs();
    });
  };

  const unsubscribeVault = useVaultStore.subscribe(schedule);
  const unsubscribeSessions = useSessionStore.subscribe(schedule);
  schedule();
  return () => {
    disposed = true;
    unsubscribeVault();
    unsubscribeSessions();
  };
}
