import { useVaultStore } from "../stores/vaultStore";
import { useSessionStore, type Session } from "../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../stores/layoutStore";
import { CHAT_SESSION_ID, CHAT_TITLE, HOME_SESSION_ID, HOME_TITLE, PINNED_TAB_IDS } from "./dashboardSessions";
import { focusSession } from "./focusSession";

const CHAT_TAB: Session = { id: CHAT_SESSION_ID, type: "chat", title: CHAT_TITLE, status: "connected" };
const HOME_TAB: Session = { id: HOME_SESSION_ID, type: "dashboard", title: HOME_TITLE, status: "connected" };

/** Chats are kept by the computer, so the Chat tab is there with no vault open; Home shows open vaults, so it needs one. */
function pinnedTabsNow(): readonly Session[] {
  return useVaultStore.getState().openVaults.some((v) => v.unlocked) ? [CHAT_TAB, HOME_TAB] : [CHAT_TAB];
}

/**
 * Puts the pinned tabs (Home while a vault is open, then the chat) first in the first pane when one
 * is missing. Only a new Chat tab comes to front, so the app opens on Chat and a first unlock leaves
 * the user where they were. A missing sessions list (the layout store and the recorder read it as
 * empty) cannot take a tab, so the check waits for the next change.
 */
export function ensurePinnedTabs(): void {
  const sessions = useSessionStore.getState().sessions;
  if (!sessions) return;
  const missing = pinnedTabsNow().filter((tab) => !sessions.some((s) => s.id === tab.id));
  if (missing.length === 0) return;

  const layout = useLayoutStore.getState();
  const firstPane = getAllLeaves(layout.root)[0];
  layout.setFocusedPane(firstPane.id);
  for (const tab of missing) {
    useSessionStore.getState().addSession({ ...tab }, { activate: tab.id === CHAT_SESSION_ID });
    const pane = getAllLeaves(useLayoutStore.getState().root).find((leaf) => leaf.id === firstPane.id);
    const ids = pane?.sessionIds ?? [];
    const index = ids.indexOf(tab.id);
    const at = PINNED_TAB_IDS.filter((id) => ids.includes(id)).indexOf(tab.id);
    if (index > at) useLayoutStore.getState().reorderSessionInPane(firstPane.id, index, at);
  }
}

/** Home, or the Chat tab while no vault is open (Home shows open vaults). */
export function openHome(): void {
  ensurePinnedTabs();
  if (!focusSession(HOME_SESSION_ID)) focusSession(CHAT_SESSION_ID);
}

/**
 * Brings the pinned tabs back after anything that clears the sessions, and Home once a vault opens.
 * The check waits for a microtask: lockAllVaults clears the sessions before it marks the vault locked.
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
