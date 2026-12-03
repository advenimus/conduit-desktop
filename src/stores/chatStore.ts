import { create } from "zustand";
import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import {
  applyChatEvent,
  applyChatEvents,
  CHAT_EVENT_CHANNEL,
  newTranscript,
  type ChatEvent,
  type ChatEventEnvelope,
  type ChatProvider,
  type ChatTranscript,
} from "../lib/chatEvents";

/** saved: chats are saved encrypted on this computer. not_saved: no secure storage here. unreadable: saved chats' key can't be opened. */
export type SavedChatsStatus = "saved" | "not_saved" | "unreadable";

/** The answer to chat_saved_latest. */
export interface LatestSavedChat {
  status: SavedChatsStatus;
  damaged: number;
  chat: { chatId: string; provider: ChatProvider; events: ChatEvent[]; skipped: number; live: boolean } | null;
}

export const UNREAD_PART = "Part of this chat could not be read.";

/** A saved chat folded back into its transcript; one no longer running here takes no more messages. */
export function savedTranscript(chat: NonNullable<LatestSavedChat["chat"]>): ChatTranscript {
  const folded = applyChatEvents(newTranscript(chat.provider), chat.events);
  const noted = chat.skipped > 0 ? applyChatEvent(folded, { type: "notice", text: UNREAD_PART }) : folded;
  return chat.live ? noted : { ...noted, running: false, ended: true };
}

/** The chat open in the Chat tab. One chat for now; the chat list holds many later. */
interface ChatState {
  chatId: string | null;
  transcript: ChatTranscript;
  /** The message on its way to the chat, shown until the chat takes it. */
  pending: string | null;
  /** Why the last message could not be sent, for example no Claude Code installed. */
  sendError: string | null;
  /** How chats are saved on this computer, once known, and how many saved chats are damaged. */
  saving: { status: SavedChatsStatus; damaged: number } | null;
  /** Sends the message, starting a chat on the chosen provider first when none is open; false when it failed. */
  send: (text: string) => Promise<boolean>;
  /** Picks the provider of the next chat; a chat keeps its provider once it started. */
  chooseProvider: (provider: ChatProvider) => void;
  /** Closes the open chat and empties the pane. */
  newChat: () => Promise<void>;
  /** Shows the signed-in account's newest saved chat, unless a chat was started meanwhile. */
  loadSaved: () => Promise<void>;
  /** Deletes saved chats no key opens, so new chats are saved again. */
  startOverSaved: () => Promise<void>;
  receive: (envelope: ChatEventEnvelope) => void;
}

export const useChatStore = create<ChatState>((set, get) => ({
  chatId: null,
  transcript: newTranscript("claude"),
  pending: null,
  sendError: null,
  saving: null,

  send: async (text) => {
    set({ pending: text, sendError: null });
    try {
      let chatId = get().chatId;
      if (!chatId) {
        const provider = get().transcript.provider;
        chatId = (await invoke<{ chatId: string }>("chat_start", { provider })).chatId;
        set({ chatId, transcript: newTranscript(provider) });
      }
      await invoke("chat_send", { chatId, text });
      return true;
    } catch (err) {
      set({ sendError: err instanceof Error ? err.message : String(err) });
      return false;
    } finally {
      set({ pending: null });
    }
  },

  chooseProvider: (provider) => {
    if (get().chatId === null) set({ transcript: newTranscript(provider), sendError: null });
  },

  newChat: async () => {
    const { chatId, transcript } = get();
    set({ chatId: null, transcript: newTranscript(transcript.provider), sendError: null });
    if (!chatId) return;
    await invoke("chat_close", { chatId }).catch((err) => console.warn("[chat] closing the chat failed", err));
  },

  loadSaved: async () => {
    const before = get().chatId;
    let latest: LatestSavedChat;
    try {
      latest = await invoke<LatestSavedChat>("chat_saved_latest");
    } catch (err) {
      console.warn("[chat] could not load the saved chat", err);
      return;
    }
    set({ saving: { status: latest.status, damaged: latest.damaged } });
    if (get().chatId !== before || get().pending !== null) return;
    const chat = latest.chat;
    set(
      chat
        ? { chatId: chat.chatId, transcript: savedTranscript(chat), sendError: null }
        : { chatId: null, transcript: newTranscript(get().transcript.provider), sendError: null },
    );
  },

  startOverSaved: async () => {
    await invoke("chat_saved_start_over");
    await get().loadSaved();
  },

  receive: ({ chatId, event }) => {
    if (chatId !== get().chatId) return;
    set((s) => ({
      transcript: applyChatEvent(s.transcript, event),
      pending: event.type === "user_message" ? null : s.pending,
    }));
  },
}));

/** Feeds the store from the main process; call once while the chat pane is mounted. */
export function listenForChatEvents(): UnlistenFn {
  return listenSync<ChatEventEnvelope>(CHAT_EVENT_CHANNEL, (e) => useChatStore.getState().receive(e.payload));
}
