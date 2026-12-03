import { create } from "zustand";
import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import {
  applyChatEvent,
  CHAT_EVENT_CHANNEL,
  newTranscript,
  type ChatEventEnvelope,
  type ChatProvider,
  type ChatTranscript,
} from "../lib/chatEvents";

/** The chat open in the Chat tab. One chat for now; the chat list holds many later. */
interface ChatState {
  chatId: string | null;
  transcript: ChatTranscript;
  /** The message on its way to the chat, shown until the chat takes it. */
  pending: string | null;
  /** Why the last message could not be sent, for example no Claude Code installed. */
  sendError: string | null;
  /** Sends the message, starting a chat on the chosen provider first when none is open; false when it failed. */
  send: (text: string) => Promise<boolean>;
  /** Picks the provider of the next chat; a chat keeps its provider once it started. */
  chooseProvider: (provider: ChatProvider) => void;
  /** Closes the open chat and empties the pane. */
  newChat: () => Promise<void>;
  receive: (envelope: ChatEventEnvelope) => void;
}

export const useChatStore = create<ChatState>((set, get) => ({
  chatId: null,
  transcript: newTranscript("claude"),
  pending: null,
  sendError: null,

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
