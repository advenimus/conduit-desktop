import { useEffect } from "react";
import { invoke, listenSync } from "../../lib/electron";
import { showChat, showNewChat } from "../../lib/showChat";
import { useChatListStore } from "../../stores/chatListStore";
import { useShellStore } from "../../stores/shellStore";

export const TRAY_SHOW_EVENT = "tray:show";

type WindowShows = { kind: "chat"; chatId: string } | { kind: "needs_you" } | { kind: "new_chat" };

function apply(shows: WindowShows | null): void {
  if (shows?.kind === "chat") showChat(shows.chatId);
  else if (shows?.kind === "new_chat") showNewChat();
  else if (shows?.kind === "needs_you") {
    useShellStore.getState().showChats();
    useChatListStore.getState().setView("needs_you");
  }
}

function take(): void {
  invoke<WindowShows | null>("tray_take_intent")
    .then(apply)
    .catch((err) => console.warn("[tray] could not read what to show", err));
}

/**
 * Shows what the tray menu or a desktop notification asked for: a chat, Needs you, or a new chat.
 * Asked for while the window was closed, it is taken once the window loads.
 */
export default function TrayShows() {
  useEffect(() => {
    take();
    return listenSync(TRAY_SHOW_EVENT, take);
  }, []);
  return null;
}
