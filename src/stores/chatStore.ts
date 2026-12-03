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
  type VaultReach,
} from "../lib/chatEvents";
import { reachArg } from "../lib/chatReach";
import { carryOverSummary, type ChatContext } from "../lib/chatContext";
import { useTerminalChatStore } from "./terminalChatStore";

/** The asset a new chat is about, with the vault it is in. */
export type AssetTarget = Omit<Extract<ChatContext, { kind: "asset" }>, "kind">;

/** What a rewind would change, as the main process works it out (`chat_rewind_plan`). */
export interface RewindPlan {
  text: string;
  messages: number;
  staysDone: Array<{ id: string; tool: string; target: string | null; summary: string | null; outcome: "running" | "done" | "error" }>;
  sessions: string[];
}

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

/** A chat's words as the pane shows them, kept while the chat is out of sight. */
export interface ChatSlot {
  transcript: ChatTranscript;
  /** The message on its way to the chat, shown until the chat takes it. */
  pending: string | null;
  sendError: string | null;
}

/**
 * The chat open in the Chat tab, and the chats out of sight that still run here: several chats run at
 * once and each keeps its words while another shows. A chat that ended is read again from its saved
 * file when opened.
 */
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
  /** Chats that run here but are not shown, by chat id. */
  parked: Record<string, ChatSlot>;
  /** Changes whenever the pane leaves a new chat, so a first message still starting knows it left. */
  draft: number;
  /** Changes when a chat takes a message, ends a reply or ends, so the chat list knows to look again. */
  activity: number;
  /** Text to put back in the message box, after a rewind; `key` changes each time. */
  refill: { text: string; key: number } | null;
  /** What rewinding the open chat to before its message would change. */
  rewindPlan: (messageId: string) => Promise<RewindPlan>;
  /** Rewinds the open chat to before its message; its text goes back in the box. Rejects with a message for the user. */
  rewind: (messageId: string, closeSessions: boolean) => Promise<void>;
  /** Switches the open chat back to one of its hidden parts. Rejects with a message for the user. */
  switchBack: (part: string) => Promise<void>;
  /** Sends the message, starting a chat on the chosen provider first when none is open; false when it failed. */
  send: (text: string) => Promise<boolean>;
  /** Picks the provider of the next chat; a chat keeps its provider once it started. */
  chooseProvider: (provider: ChatProvider) => void;
  /** Picks the model of the next chat, or changes the open chat's model; null is the provider's default. */
  chooseModel: (model: string | null) => Promise<void>;
  /** Picks the vaults the next chat can reach, or changes the open chat's reach. Rejects with a message for the user. */
  chooseReach: (reach: VaultReach) => Promise<void>;
  /** Empties the pane for a new chat; the chat that showed keeps running. */
  newChat: () => Promise<void>;
  /** Shows a chat in the pane: one running here as it is now, any other read from its saved file. */
  openChat: (chatId: string) => Promise<void>;
  /** Drops a deleted chat, emptying the pane when it showed. */
  forget: (chatId: string) => void;
  /** Shows the signed-in account's newest saved chat, unless a chat was started meanwhile. */
  loadSaved: () => Promise<void>;
  /** Deletes saved chats no key opens, so new chats are saved again. */
  startOverSaved: () => Promise<void>;
  /** Opens the shown chat again on its provider's saved conversation, after a restart or once its provider stopped. */
  continueChat: () => Promise<void>;
  /** Starts a new chat on the other provider, told a summary of this one. */
  continueIn: (provider: ChatProvider) => Promise<void>;
  /** Leaves the context out of the next chat. */
  dropContext: () => void;
  receive: (envelope: ChatEventEnvelope) => void;
}

function startArgs(provider: ChatProvider, model: string | null, context: ChatContext | null, reach: VaultReach) {
  return { provider, ...(model !== null ? { model } : {}), ...(context ? { context } : {}), ...(reach.kind === "chosen" ? { reach: reachArg(reach) } : {}) };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Events after which the chat list may have changed. */
const LIST_EVENTS: ReadonlySet<ChatEvent["type"]> = new Set(["user_message", "turn_ended", "ended"]);

/** The parked chats with the shown one added, unless it is a new chat or ended (its saved file has it). */
function parkShown(s: ChatState): Record<string, ChatSlot> {
  if (s.chatId === null || (s.transcript.ended && s.pending === null)) return s.parked;
  return { ...s.parked, [s.chatId]: { transcript: s.transcript, pending: s.pending, sendError: s.sendError } };
}

function without(parked: Record<string, ChatSlot>, chatId: string): Record<string, ChatSlot> {
  const { [chatId]: _gone, ...rest } = parked;
  return rest;
}

export const useChatStore = create<ChatState>((set, get) => ({
  chatId: null,
  transcript: newTranscript("claude"),
  context: null,
  pending: null,
  sendError: null,
  saving: null,
  parked: {},
  draft: 0,
  activity: 0,
  refill: null,

  rewindPlan: async (messageId) => {
    const chatId = get().chatId;
    if (chatId === null) throw new Error("This chat is not open.");
    return invoke<RewindPlan>("chat_rewind_plan", { chatId, messageId });
  },

  rewind: async (messageId, closeSessions) => {
    const chatId = get().chatId;
    if (chatId === null) throw new Error("This chat is not open.");
    const message = get().transcript.messages.find((m) => m.role === "user" && m.messageId === messageId);
    await invoke("chat_rewind", { chatId, messageId, closeSessions });
    if (get().chatId === chatId && message?.role === "user") set((s) => ({ refill: { text: message.text, key: (s.refill?.key ?? 0) + 1 } }));
  },

  switchBack: async (part) => {
    const chatId = get().chatId;
    if (chatId === null) throw new Error("This chat is not open.");
    await invoke("chat_switch_back", { chatId, part });
  },

  send: async (text) => {
    set({ pending: text, sendError: null });
    let chatId = get().chatId;
    if (!chatId) {
      const draft = get().draft;
      const stillShown = () => get().chatId === null && get().draft === draft;
      const { provider, model, reach } = get().transcript;
      try {
        chatId = (await invoke<{ chatId: string }>("chat_start", startArgs(provider, model, get().context, reach))).chatId;
      } catch (err) {
        if (stillShown()) set({ sendError: errorText(err), pending: null });
        return false;
      }
      const slot: ChatSlot = { transcript: newTranscript(provider, model, reach), pending: text, sendError: null };
      const started = chatId;
      if (stillShown()) set({ chatId: started, ...slot });
      else set((s) => ({ parked: { ...s.parked, [started]: slot } }));
    }
    const target = chatId;
    try {
      await invoke("chat_send", { chatId: target, text });
      return true;
    } catch (err) {
      updateSlot(target, { sendError: errorText(err) });
      return false;
    } finally {
      updateSlot(target, { pending: null });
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
      set({ sendError: errorText(err) });
    }
  },

  chooseReach: async (reach) => {
    const chatId = get().chatId;
    const before = get().transcript.reach;
    // Shown at once; the chat's own vault_reach event confirms it.
    set((s) => ({ transcript: { ...s.transcript, reach } }));
    if (chatId === null) return;
    try {
      await invoke("chat_set_reach", { chatId, reach: reachArg(reach) });
    } catch (err) {
      if (get().chatId === chatId) set((s) => ({ transcript: { ...s.transcript, reach: before } }));
      throw err;
    }
  },

  newChat: async () => {
    useTerminalChatStore.getState().show(null);
    set((s) => ({
      parked: parkShown(s),
      chatId: null,
      transcript: newTranscript(s.transcript.provider),
      context: null,
      pending: null,
      sendError: null,
      draft: s.draft + 1,
    }));
  },

  openChat: async (chatId) => {
    useTerminalChatStore.getState().show(null);
    if (get().chatId === chatId) return;
    const parked = parkShown(get());
    const slot = parked[chatId];
    set((s) => ({
      parked: without(parked, chatId),
      chatId,
      ...(slot ?? { transcript: newTranscript(s.transcript.provider), pending: null, sendError: null }),
      context: null,
      draft: s.draft + 1,
    }));
    if (slot) return;
    let chat: LatestSavedChat["chat"] = null;
    try {
      chat = (await invoke<{ chat: LatestSavedChat["chat"] } | null>("chat_saved_read", { chatId }))?.chat ?? null;
    } catch (err) {
      console.warn("[chat] could not open the saved chat", err);
    }
    if (get().chatId !== chatId) return;
    set(chat ? { transcript: savedTranscript(chat) } : { chatId: null, transcript: newTranscript(get().transcript.provider) });
  },

  forget: (chatId) => {
    set((s) => ({
      parked: without(s.parked, chatId),
      ...(s.chatId === chatId
        ? { chatId: null, transcript: newTranscript(s.transcript.provider), pending: null, sendError: null, draft: s.draft + 1 }
        : {}),
    }));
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

  continueChat: async () => {
    const chatId = get().chatId;
    if (chatId === null) return;
    set({ sendError: null });
    try {
      await invoke("chat_continue", { chatId });
    } catch (err) {
      updateSlot(chatId, { sendError: errorText(err) });
      return;
    }
    // An ended chat out of sight is not parked; opening it again reads it as running here.
    set((s) => (s.chatId === chatId ? { activity: s.activity + 1, transcript: { ...s.transcript, ended: false } } : { activity: s.activity + 1 }));
  },

  continueIn: async (provider) => {
    const { transcript } = get();
    const context: ChatContext = { kind: "carry_over", from: transcript.provider, summary: carryOverSummary(transcript) };
    await get().newChat();
    set({ transcript: newTranscript(provider), context });
  },

  dropContext: () => set({ context: null }),

  receive: ({ chatId, event }) => {
    const activity = LIST_EVENTS.has(event.type) ? { activity: get().activity + 1 } : {};
    const took = event.type === "user_message";
    if (chatId === get().chatId) {
      set((s) => ({
        ...activity,
        transcript: applyChatEvent(s.transcript, event),
        pending: took ? null : s.pending,
        context: took ? null : s.context,
      }));
      return;
    }
    const slot = get().parked[chatId];
    if (!slot) {
      set(activity);
      return;
    }
    const next: ChatSlot = { ...slot, transcript: applyChatEvent(slot.transcript, event), pending: took ? null : slot.pending };
    set((s) => ({ ...activity, parked: { ...s.parked, [chatId]: next } }));
  },
}));

/** Changes a chat's slot, shown or parked; nothing when the chat is neither. */
function updateSlot(chatId: string, change: Partial<ChatSlot>): void {
  useChatStore.setState((s) => {
    if (s.chatId === chatId) return change;
    const slot = s.parked[chatId];
    return slot ? { parked: { ...s.parked, [chatId]: { ...slot, ...change } } } : {};
  });
}

const isRunning = (slot: Pick<ChatSlot, "transcript" | "pending">) => slot.pending !== null || slot.transcript.running;

/**
 * The chats this window holds and whether each is running (a reply in flight or a message on its
 * way), as one string, so a subscriber re-renders only when that changes and not on every streamed part.
 */
export function selectRunningHere(state: Pick<ChatState, "chatId" | "transcript" | "pending" | "parked">): string {
  const held = Object.entries(state.parked).map(([id, slot]) => `${id}=${isRunning(slot) ? 1 : 0}`);
  if (state.chatId !== null) held.push(`${state.chatId}=${isRunning(state) ? 1 : 0}`);
  return held.sort().join(",");
}

export function parseRunningHere(key: string): Map<string, boolean> {
  return new Map(key === "" ? [] : key.split(",").map((part) => [part.slice(0, part.lastIndexOf("=")), part.endsWith("=1")]));
}

/**
 * Shows a new chat about the asset in the Chat tab, on the same provider; the user then says what they
 * want. The chat that showed keeps running.
 */
export async function startChatAbout(target: AssetTarget): Promise<void> {
  await useChatStore.getState().newChat();
  useChatStore.setState({ context: { kind: "asset", ...target } });
}

/** Feeds the store from the main process; call once while the chat pane is mounted. */
export function listenForChatEvents(): UnlistenFn {
  return listenSync<ChatEventEnvelope>(CHAT_EVENT_CHANNEL, (e) => useChatStore.getState().receive(e.payload));
}
