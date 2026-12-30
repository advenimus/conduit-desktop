import { create } from "zustand";
import { errorText } from "../lib/errorText";
import { invoke } from "../lib/electron";
import { turnOf } from "../lib/putBack";
import type { WaitingList, WaitingListEnvelope } from "../lib/chatEvents";

const NONE: WaitingList = { held: false, messages: [] };

/** The waiting messages of the chats this window holds. The main process keeps them; this is its last word per chat. */
interface WaitingState {
  lists: Record<string, WaitingList>;
  receive: (envelope: WaitingListEnvelope) => void;
  /** Asks for a chat's list, which changed unseen while the window did not hold the chat. Why it could not be read, or null. */
  load: (chatId: string) => Promise<string | null>;
  /** Drops the lists of every chat but these. */
  keepOnly: (chatIds: ReadonlySet<string>) => void;
}

/** The newest ask per chat still open. Every change is pushed, so a push is newer than any answer still on its way. */
const asks = new Map<string, symbol>();

export const useWaitingStore = create<WaitingState>((set) => ({
  lists: {},

  receive: ({ chatId, ...list }) => {
    asks.delete(chatId);
    list.messages.forEach((m) => turnOf(m.id));
    set((s) => ({ lists: { ...s.lists, [chatId]: list } }));
  },

  load: async (chatId) => {
    const ask = Symbol(chatId);
    asks.set(chatId, ask);
    let list: WaitingList | undefined;
    let failed: string | null = null;
    try {
      list = await invoke<WaitingList | undefined>("chat_queue_list", { chatId });
    } catch (err) {
      failed = errorText(err, "The waiting messages of this chat could not be read.");
    }
    // A newer answer, or a change told meanwhile, has the list.
    if (asks.get(chatId) !== ask) return null;
    asks.delete(chatId);
    if (list?.messages) useWaitingStore.getState().receive({ chatId, ...list });
    return failed;
  },

  keepOnly: (chatIds) => {
    for (const chatId of asks.keys()) if (!chatIds.has(chatId)) asks.delete(chatId);
    set((s) => {
      const kept = Object.entries(s.lists).filter(([chatId]) => chatIds.has(chatId));
      return kept.length === Object.keys(s.lists).length ? s : { lists: Object.fromEntries(kept) };
    });
  },
}));

/** A chat's waiting messages, oldest first. */
export function waitingIn(chatId: string | null): WaitingList {
  return selectWaiting(chatId)(useWaitingStore.getState());
}

export const selectWaiting =
  (chatId: string | null) =>
  (s: Pick<WaitingState, "lists">): WaitingList =>
    (chatId !== null ? s.lists[chatId] : undefined) ?? NONE;

/** Something is on its way to the agent, so the chat works, also between two replies. */
export const isBeingSent = (list: WaitingList): boolean => list.messages.some((m) => m.state === "sending");
