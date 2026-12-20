import { useEffect } from "react";
import { selectLeftPane, selectVaultsVisible, useShellStore } from "../stores/shellStore";
import { useNeedsYouFeed } from "../stores/needsYouStore";

export const MENU_REPORT_CHANNEL = "menu_report";

export interface PaneReport {
  chatsShown: boolean;
  vaultsShown: boolean;
}

/** Which panes the window shows now, as the menu words its Show and Hide items. A rail shows one of the two. */
export function paneReport(state: Parameters<typeof selectLeftPane>[0]): PaneReport {
  const left = selectLeftPane(state);
  return {
    chatsShown: left === "chats" || (left === "rail" && state.railView === "chats"),
    vaultsShown: selectVaultsVisible(state),
  };
}

/**
 * Keeps what the menu shows in step with the window: the panes it has open, and the questions waiting
 * (the feed that counts them runs here, so the count exists while the chats pane is hidden).
 */
export function useMenuReport(): void {
  useNeedsYouFeed();
  useEffect(() => {
    let last = "";
    const send = () => {
      const report = paneReport(useShellStore.getState());
      const key = JSON.stringify(report);
      if (key === last) return;
      last = key;
      window.electron.send(MENU_REPORT_CHANNEL, report);
    };
    send();
    return useShellStore.subscribe(send);
  }, []);
}
