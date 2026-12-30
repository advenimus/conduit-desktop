import { useChatListStore } from "../stores/chatListStore";
import { parseRunningHere, selectRunningHere, useChatStore } from "../stores/chatStore";
import { useNeedsYouStore } from "../stores/needsYouStore";
import { useTerminalChatStore } from "../stores/terminalChatStore";
import { groupChats, type ChatListEntry } from "./chatGroups";
import { chatListEntries } from "./chatListEntries";
import { CHAT_SESSION_ID } from "./dashboardSessions";
import { focusSession } from "./focusSession";
import { ensurePinnedTabs } from "./openHome";
import { showChat } from "./showChat";
import { waitingChatIds } from "./needsYou";

/** The chats as the list shows them top to bottom, without the archived ones. */
export function chatsInListOrder(entries: readonly ChatListEntry[], now: number): ChatListEntry[] {
  return groupChats(entries, now)
    .filter((group) => group.id !== "archived")
    .flatMap((group) => group.chats);
}

/** The chat a step away from the open one, wrapping at the ends; with none open, the first going down and the last going up. */
export function neighbourChat(order: readonly ChatListEntry[], openId: string | null, step: 1 | -1): ChatListEntry | null {
  if (order.length === 0) return null;
  const at = order.findIndex((e) => e.id === openId);
  if (at === -1) return order[step === 1 ? 0 : order.length - 1];
  return order[(at + step + order.length) % order.length];
}

/** Shows the next or previous chat of the list in the chat tab. */
export function showNeighbourChat(step: 1 | -1): void {
  const items = useChatListStore.getState().items;
  const chat = useChatStore.getState();
  const terminals = useTerminalChatStore.getState();
  const entries = chatListEntries(items, parseRunningHere(selectRunningHere(chat)), terminals.chats, null, waitingChatIds(useNeedsYouStore.getState().questions));
  const next = neighbourChat(chatsInListOrder(entries, Date.now()), terminals.openId ?? chat.chatId, step);
  if (next === null) return;
  if (next.kind === "terminal") {
    terminals.show(next.id);
    ensurePinnedTabs();
    focusSession(CHAT_SESSION_ID);
  } else showChat(next.id);
}
