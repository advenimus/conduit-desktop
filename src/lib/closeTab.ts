import { findLeaf, useLayoutStore } from "../stores/layoutStore";
import { useSessionStore } from "../stores/sessionStore";
import { isPinnedTab } from "./dashboardSessions";

/** Closes the tab open in the focused pane; false when no tab can close (none open, or a pinned one). */
export function closeActiveTab(): boolean {
  const layout = useLayoutStore.getState();
  const active = findLeaf(layout.root, layout.focusedPaneId)?.activeSessionId;
  if (!active || isPinnedTab(active)) return false;
  void useSessionStore.getState().closeSession(active);
  return true;
}
