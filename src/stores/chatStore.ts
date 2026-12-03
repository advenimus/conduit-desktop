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
import { carryOverSummary, type ChatContext } from "../lib/chatContext";

/** The asset a new chat is about, with the vault it is in. */
export type AssetTarget = Omit<Extract<ChatContext, { kind: "asset" }>, "kind">;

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
  /** What the next chat is told ahead of the user's first message; shown until that message is sent. */
  context: ChatContext | null;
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
  /** Picks the model of the next chat, or changes the open chat's model; null is the provider's default. */
  chooseModel: (model: string | null) => Promise<void>;
  /** Closes the open chat and empties the pane. */
  newChat: () => Promise<void>;
  /** Shows the signed-in account's newest saved chat, unless a chat was started meanwhile. */
  loadSaved: () => Promise<void>;
  /** Deletes saved chats no key opens, so new chats are saved again. */
  startOverSaved: () => Promise<void>;
  /** Starts a new chat on the other provider, told a summary of this one. */
  continueIn: (provider: ChatProvider) => Promise<void>;
  /** Leaves the context out of the next chat. */
  dropContext: () => void;
  receive: (envelope: ChatEventEnvelope) => void;
}

function startArgs(provider: ChatProvider, model: string | null, context: ChatContext | null) {
  return { provider, ...(model !== null ? { model } : {}), ...(context ? { context } : {}) };
}

export const useChatStore = create<ChatState>((set, get) => ({
  chatId: null,
  transcript: newTranscript("claude"),
  context: null,
  pending: null,
  sendError: null,
  saving: null,

  send: async (text) => {
    set({ pending: text, sendError: null });
    try {
      let chatId = get().chatId;
      if (!chatId) {
        const { provider, model } = get().transcript;
        chatId = (await invoke<{ chatId: string }>("chat_start", startArgs(provider, model, get().context))).chatId;
        set({ chatId, transcript: newTranscript(provider, model) });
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

  chooseModel: async (model) => {
    const chatId = get().chatId;
    if (chatId === null) {
      set((s) => ({ transcript: { ...s.transcript, model } }));
      return;
    }
    if (model === null) return;
    set({ sendError: null });
    try {
      await invoke("chat_set_model", { chatId, model });
    } catch (err) {
      set({ sendError: err instanceof Error ? err.message : String(err) });
    }
  },

  newChat: async () => {
    const { chatId, transcript } = get();
    set({ chatId: null, transcript: newTranscript(transcript.provider), context: null, sendError: null });
    if (!chatId) return;
    await invoke("chat_close", { chatId }).catch((err) => console.warn("[chat] closing the chat failed", err));
  },

  loadSaved: async () => {
    const before = get();
    let latest: LatestSavedChat;
    try {
      const answer = await invoke<LatestSavedChat | null | undefined>("chat_saved_latest");
      if (typeof answer?.status !== "string") throw new Error("The saved chat answer has no status.");
      latest = answer;
    } catch (err) {
      console.warn("[chat] could not load the saved chat", err);
      return;
    }
    set({ saving: { status: latest.status, damaged: latest.damaged } });
    // A chat being started stays: a message on its way, a new chat about an asset or carried over, or
    // a provider or model picked for the next chat while this loaded.
    const now = get();
    const pickedMeanwhile = now.chatId === null && now.transcript !== before.transcript;
    if (now.chatId !== before.chatId || pickedMeanwhile || now.pending !== null || now.context !== null) return;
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

  continueIn: async (provider) => {
    const { transcript } = get();
    const context: ChatContext = { kind: "carry_over", from: transcript.provider, summary: carryOverSummary(transcript) };
    await get().newChat();
    set({ transcript: newTranscript(provider), context });
  },

  dropContext: () => set({ context: null }),

  receive: ({ chatId, event }) => {
    if (chatId !== get().chatId) return;
    set((s) => ({
      transcript: applyChatEvent(s.transcript, event),
      pending: event.type === "user_message" ? null : s.pending,
      context: event.type === "user_message" ? null : s.context,
    }));
  },
}));

/** A reply is running or a message is on its way in the open chat. */
function busy(): boolean {
  const { pending, transcript } = useChatStore.getState();
  return pending !== null || transcript.running;
}

/**
 * Makes the Chat tab's chat a new one about the asset, on the same provider; the user then says what
 * they want. False when the open chat is still working, which it then keeps.
 */
export async function startChatAbout(target: AssetTarget): Promise<boolean> {
  if (busy()) return false;
  await useChatStore.getState().newChat();
  useChatStore.setState({ context: { kind: "asset", ...target } });
  return true;
}

/** Feeds the store from the main process; call once while the chat pane is mounted. */
export function listenForChatEvents(): UnlistenFn {
  return listenSync<ChatEventEnvelope>(CHAT_EVENT_CHANNEL, (e) => useChatStore.getState().receive(e.payload));
}
