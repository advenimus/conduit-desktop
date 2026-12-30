import { create } from "zustand";
import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import {
  applyChatEvent,
  applyChatEvents,
  endedUnlessLive,
  CHAT_EVENT_CHANNEL,
  newTranscript,
  type AgentBlock,
  type ApprovalMode,
  type ChatEvent,
  type ChatEventEnvelope,
  type ChatProvider,
  type ChatTranscript,
  type LiveChatEvent,
  type VaultReach,
  withoutScreenshots,
} from "../lib/chatEvents";
import { reachArg } from "../lib/chatReach";
import { defaultEffortFor, effortsFor, startingChoice, type ChatContext, type ChatDefaults, type ChatEffort } from "../lib/chatContext";
import { useSettingsStore } from "./settingsStore";
import { useTerminalChatStore } from "./terminalChatStore";
import { holdWords } from "./chatWords";
import { isBeingSent, selectWaiting, useWaitingStore, waitingIn } from "./waitingStore";
import { textAhead } from "../lib/textAhead";
import { APPROVAL_MODES, modeUnderLock } from "../lib/approvalModes";
import { pausedChat, type PausedChat } from "../lib/chatPause";

/** The asset a new chat is about, with the vault it is in. */
export type AssetTarget = Omit<Extract<ChatContext, { kind: "asset" }>, "kind">;

/** What a rewind would change, as the main process works it out (`chat_rewind_plan`). */
export interface RewindPlan {
  text: string;
  messages: number;
  staysDone: Array<{ id: string; tool: string; target: string | null; summary: string | null; outcome: Extract<AgentBlock, { kind: "tool" }>["status"] }>;
  sessions: string[];
}

/** saved: chats are saved encrypted on this computer. not_saved: no secure storage here. unreadable: saved chats' key can't be opened. */
export type SavedChatsStatus = "saved" | "not_saved" | "unreadable";

/** The answer to chat_saved_latest. */
export interface LatestSavedChat {
  status: SavedChatsStatus;
  damaged: number;
  /** `seq`: the number of the chat's last event the read holds; the window's events after it are newer. */
  chat: { chatId: string; provider: ChatProvider; events: ChatEvent[]; skipped: number; live: boolean; seq: number } | null;
}

export const UNREAD_PART = "Part of this chat could not be read.";

type ReadChat = Omit<NonNullable<LatestSavedChat["chat"]>, "seq">;

/** A saved chat folded back into its transcript; one no longer running here takes no more messages. */
export function savedTranscript(chat: ReadChat): ChatTranscript {
  const folded = applyChatEvents(newTranscript(chat.provider), chat.events);
  const noted = chat.skipped > 0 ? applyChatEvent(folded, { type: "notice", text: UNREAD_PART }) : folded;
  return endedUnlessLive(noted, chat.live);
}

/** What a saved chat that Conduit closed while it was working says, when it can carry on; null otherwise. */
export function savedPause(chat: ReadChat, transcript: ChatTranscript): PausedChat | null {
  return chat.live || !transcript.continuable ? null : pausedChat(chat.events);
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
export interface ChatState {
  chatId: string | null;
  transcript: ChatTranscript;
  /** What the next chat is told ahead of the user's first message; shown until that message is sent. */
  context: ChatContext | null;
  /** The message on its way to the chat, shown until the chat takes it. */
  pending: string | null;
  /** Why the last message could not be sent, for example no Claude Code installed. */
  sendError: string | null;
  /** The shown chat was working when Conduit closed, or a vault lock paused it: it waits for Continue. */
  paused: PausedChat | null;
  /** How chats are saved on this computer, once known, and how many saved chats are damaged. */
  saving: { status: SavedChatsStatus; damaged: number } | null;
  /** Chats that run here but are not shown, by chat id. */
  parked: Record<string, ChatSlot>;
  /** Changes whenever the pane shows another chat or a new one, but not when a new chat starts: a first message still starting knows the pane left, and a chat's messages are drawn afresh for each chat. */
  draft: number;
  /** Changes when a chat takes a message, ends a reply or ends, so the chat list knows to look again. */
  activity: number;
  /** The approval mode a chat used last, which a new chat starts in; null until known. */
  lastMode: ApprovalMode | null;
  /** Reads the mode used last, and starts the new chat shown in it. */
  loadLastMode: () => Promise<void>;
  /** Picks the mode of the next chat, or changes the open chat's mode. */
  chooseApprovalMode: (mode: ApprovalMode) => Promise<void>;
  /** Text to put back in the message box, after a rewind; `key` changes each time. */
  refill: { text: string; key: number } | null;
  /** Puts text in the message box, for an example the user picked. */
  fillDraft: (text: string) => void;
  /** The empty chat opened on the provider the last chat used, not on one the user picked. */
  providerCarried: boolean;
  /** What rewinding the open chat to before its message would change. */
  rewindPlan: (messageId: string) => Promise<RewindPlan>;
  /** Rewinds the open chat to before its message; its text goes back in the box. Rejects with a message for the user. */
  rewind: (messageId: string, closeSessions: boolean) => Promise<void>;
  /** Switches the open chat back to one of its hidden parts. Rejects with a message for the user. */
  switchBack: (part: string) => Promise<void>;
  /** Sends the message, starting a chat on the chosen provider first when none is open; false when it did not go, so the box that sent it takes it back. */
  send: (text: string) => Promise<boolean>;
  /** Stops the open chat's running reply; the chat says so in its transcript. */
  stop: () => Promise<void>;
  /** Picks the provider of the next chat, on its default model and effort; a chat keeps its provider once it started. */
  chooseProvider: (provider: ChatProvider) => void;
  /** Picks the model of the next chat, or changes the open chat's model; null is the provider's default. */
  chooseModel: (model: string | null) => Promise<void>;
  /** Picks the effort of the next chat, or changes the open chat's effort; null is the provider's default. */
  chooseEffort: (effort: ChatEffort | null) => Promise<void>;
  /** Picks the vaults the next chat can reach, or changes the open chat's reach. Rejects with a message for the user. */
  chooseReach: (reach: VaultReach) => Promise<void>;
  /** Picks "Don't use memory" for the next chat; a chat that started keeps the choice it started with. */
  chooseMemoryOff: (off: boolean) => void;
  /** Empties the pane for a new chat; the chat that showed keeps running. */
  newChat: () => Promise<void>;
  /** Shows a chat in the pane: one running here as it is now, any other read from its saved file. */
  openChat: (chatId: string) => Promise<void>;
  /** Drops a deleted chat, emptying the pane when it showed. */
  forget: (chatId: string) => void;
  /** Shows the signed-in account's newest saved chat, unless a chat was started meanwhile; false when main gave no answer. */
  loadSaved: () => Promise<boolean>;
  /** The account whose newest saved chat was shown; undefined before any was. */
  savedFor: string | null | undefined;
  /** Shows the account's newest saved chat once, when the account is new to this window; a pane drawn again keeps the chat it showed. */
  loadSavedFor: (userId: string | null) => Promise<void>;
  /** What the user typed in the message box and did not send, by chat ("new" for a new chat). */
  composerDrafts: Record<string, string>;
  /** The signed-in account the chats and unsent text held here belong to; null when none is signed in. */
  account: string | null;
  /**
   * The signed-in account is now `next`. When the one before ended (signed out, or another account took
   * its place), everything held for it goes: the chat shown, the chats out of sight, unsent text.
   */
  followAccount: (next: string | null, ended: boolean) => void;
  /** Deletes saved chats no key opens, so new chats are saved again. */
  startOverSaved: () => Promise<void>;
  /**
   * Opens the shown chat again on its provider's saved conversation, after a restart or once its
   * provider stopped; a paused chat carries on with `text` when the user typed any. False when it failed.
   */
  continueChat: (text?: string) => Promise<boolean>;
  /** Leaves the context out of the next chat. */
  dropContext: () => void;
  /** Shows every screenshot in the chats held here as removed, once saved screenshots were deleted. */
  dropScreenshots: () => void;
  receive: (envelope: ChatEventEnvelope) => void;
}

function startArgs(provider: ChatProvider, model: string | null, effort: ChatEffort | null, context: ChatContext | null, approvalMode: ApprovalMode | null, reach: VaultReach, memoryOff: boolean) {
  return {
    provider,
    ...(model !== null ? { model } : {}),
    ...(effort !== null ? { effort } : {}),
    ...(context ? { context } : {}),
    ...(approvalMode !== null ? { approvalMode } : {}),
    ...(reach.kind === "chosen" ? { reach: reachArg(reach) } : {}),
    ...(memoryOff ? { memoryOff: true } : {}),
  };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const chatDefaults = (): ChatDefaults => useSettingsStore.getState().chatDefaults;

/** An empty chat on the provider's default model and effort (Settings > Chats and agents > New chats). */
function freshTranscript(provider: ChatProvider, approvalMode: ApprovalMode | null, reach?: VaultReach, defaults = chatDefaults(), memoryOff = false): ChatTranscript {
  const { model, effort } = startingChoice(defaults, provider);
  return newTranscript(provider, model, approvalMode, reach, effort, memoryOff);
}

/** The provider a new chat starts on: the one set in Settings, else the one shown last. */
function nextProvider(shown: ChatProvider, defaults = chatDefaults()): ChatProvider {
  return defaults.provider ?? shown;
}

/** Events after which the chat list may have changed. */
const LIST_EVENTS: ReadonlySet<LiveChatEvent["type"]> = new Set(["user_message", "turn_ended", "ended", "paused", "continued"]);

/** The parked chats with the shown one added, unless it is a new chat or ended (its saved file has it). */
function parkShown(s: ChatState): Record<string, ChatSlot> {
  if (s.chatId === null || (s.transcript.ended && s.pending === null)) return s.parked;
  return { ...s.parked, [s.chatId]: { transcript: s.transcript, pending: s.pending, sendError: s.sendError } };
}

/** Names the unsent text of a chat that has not started. */
export const NEW_CHAT_DRAFT = "new";

/** Puts text in a chat's message box, ahead of what is typed there, shown or not. */
export function draftAhead(s: Pick<ChatState, "chatId" | "composerDrafts" | "refill">, key: string, text: string): Pick<ChatState, "composerDrafts" | "refill"> {
  const draft = textAhead(text, s.composerDrafts[key] ?? "");
  const shown = (s.chatId ?? NEW_CHAT_DRAFT) === key;
  return { composerDrafts: { ...s.composerDrafts, [key]: draft }, refill: shown ? { text: draft, key: (s.refill?.key ?? 0) + 1 } : s.refill };
}

/** Unsent text goes along when a chat gets its id. */
function moveDraft(drafts: Record<string, string>, from: string, to: string): Record<string, string> {
  const { [from]: text, ...others } = drafts;
  return text === undefined ? drafts : { ...others, [to]: text };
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
  paused: null,
  saving: null,
  parked: {},
  draft: 0,
  activity: 0,
  lastMode: null,
  refill: null,
  providerCarried: false,
  savedFor: undefined,
  composerDrafts: {},
  account: null,
  fillDraft: (text) => set((s) => ({ refill: { text, key: (s.refill?.key ?? 0) + 1 } })),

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
    if (get().paused !== null) return get().continueChat(text);
    let chatId = get().chatId;
    // While the chat works the message joins its waiting messages, so it never shows as the one on its way.
    const waits = chatId !== null && isWorking(chatId, get());
    set(waits ? { sendError: null } : { pending: text, sendError: null });
    let unstarted: ChatTranscript | null = null;
    if (!chatId) {
      const draft = get().draft;
      const stillShown = () => get().chatId === null && get().draft === draft;
      const { provider, model, effort, approvalMode, reach, memoryOff } = get().transcript;
      try {
        chatId = (await invoke<{ chatId: string }>("chat_start", startArgs(provider, model, effort, get().context, approvalMode, reach, memoryOff))).chatId;
      } catch (err) {
        if (stillShown()) set({ sendError: errorText(err), pending: null });
        return false;
      }
      if (approvalMode !== null) set({ lastMode: approvalMode });
      unstarted = newTranscript(provider, model, approvalMode, reach, effort, memoryOff);
      const slot: ChatSlot = { transcript: unstarted, pending: text, sendError: null };
      const started = chatId;
      if (stillShown()) set((s) => ({ chatId: started, ...slot, composerDrafts: moveDraft(s.composerDrafts, NEW_CHAT_DRAFT, started) }));
      else set((s) => ({ parked: { ...s.parked, [started]: slot } }));
    }
    const target = chatId;
    try {
      const answer = await invoke<{ outcome: "sent" | "waiting" | "stopped" } | undefined>("chat_send", { chatId: target, text });
      // Left waiting in a chat that was dropped meanwhile, it would wait where nobody sees it.
      const lost = answer?.outcome === "waiting" && neverBegan.has(target);
      if (answer?.outcome !== "stopped" && !lost) return true;
      if (unstarted) dropUnstarted(target, unstarted, null);
      return false;
    } catch (err) {
      if (unstarted) dropUnstarted(target, unstarted, errorText(err));
      else updateSlot(target, { sendError: errorText(err) });
      return false;
    } finally {
      if (!waits) updateSlot(target, { pending: null });
    }
  },

  stop: async () => {
    const chatId = get().chatId;
    if (chatId === null) return;
    try {
      await invoke("chat_interrupt", { chatId });
    } catch (err) {
      updateSlot(chatId, { sendError: errorText(err) });
    }
  },

  chooseProvider: (provider) => {
    if (get().chatId === null) set((s) => ({ transcript: freshTranscript(provider, s.transcript.approvalMode, s.transcript.reach, chatDefaults(), s.transcript.memoryOff), sendError: null, providerCarried: false }));
  },

  loadLastMode: async () => {
    await readLastMode();
  },

  chooseApprovalMode: async (mode) => {
    const chatId = get().chatId;
    if (chatId === null) {
      set((s) => ({ transcript: { ...s.transcript, approvalMode: mode } }));
      return;
    }
    set({ sendError: null });
    try {
      await invoke("chat_set_approval_mode", { chatId, mode });
      set({ lastMode: mode });
    } catch (err) {
      updateSlot(chatId, { sendError: errorText(err) });
    }
  },

  chooseModel: async (model) => {
    const chatId = get().chatId;
    if (chatId === null) {
      set((s) => ({ transcript: { ...s.transcript, model, effort: effortForModel(s.transcript, model) } }));
      return;
    }
    if (model === null) return;
    set({ sendError: null });
    try {
      await invoke("chat_set_model", { chatId, model });
    } catch (err) {
      updateSlot(chatId, { sendError: errorText(err) });
    }
  },

  chooseEffort: async (effort) => {
    const chatId = get().chatId;
    if (chatId === null) {
      set((s) => ({ transcript: { ...s.transcript, effort } }));
      return;
    }
    set({ sendError: null });
    try {
      await invoke("chat_set_effort", { chatId, effort });
    } catch (err) {
      updateSlot(chatId, { sendError: errorText(err) });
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

  chooseMemoryOff: (off) => {
    if (get().chatId === null) set((s) => ({ transcript: { ...s.transcript, memoryOff: off } }));
  },

  newChat: async () => {
    words.releaseAll();
    useTerminalChatStore.getState().show(null);
    const defaults = chatDefaults();
    set((s) => ({
      parked: parkShown(s),
      chatId: null,
      transcript: freshTranscript(nextProvider(s.transcript.provider, defaults), s.lastMode, undefined, defaults),
      providerCarried: defaults.provider === null && (s.chatId !== null || s.providerCarried),
      context: null,
      pending: null,
      sendError: null,
      paused: null,
      draft: s.draft + 1,
    }));
  },

  openChat: async (chatId) => {
    words.releaseAll();
    useTerminalChatStore.getState().show(null);
    if (get().chatId === chatId) return;
    const parked = parkShown(get());
    const slot = parked[chatId];
    set((s) => ({
      parked: without(parked, chatId),
      chatId,
      ...(slot ?? { transcript: newTranscript(s.transcript.provider), pending: null, sendError: null }),
      paused: null,
      context: null,
      draft: s.draft + 1,
    }));
    if (slot) return;
    const read = catchEvents(chatId);
    let chat: LatestSavedChat["chat"] = null;
    try {
      chat = (await invoke<{ chat: LatestSavedChat["chat"] } | null>("chat_saved_read", { chatId }))?.chat ?? null;
    } catch (err) {
      console.warn("[chat] could not open the saved chat", err);
    } finally {
      savedReads.delete(read);
    }
    if (get().chatId !== chatId) {
      // The pane moved on while the chat was read: one still running here keeps its words out of sight.
      set((s) => {
        const parked = s.parked[chatId];
        if (!parked) return {};
        return { parked: chat?.live ? { ...s.parked, [chatId]: { ...parked, transcript: savedTranscript(chat) } } : without(s.parked, chatId) };
      });
      if (chat?.live) replayNewer(read, chat);
      return;
    }
    if (!chat) {
      set({ chatId: null, transcript: freshTranscript(nextProvider(get().transcript.provider), get().lastMode) });
      return;
    }
    const transcript = savedTranscript(chat);
    set({ transcript, paused: savedPause(chat, transcript) });
    replayNewer(read, chat);
  },

  forget: (chatId) => {
    words.releaseAll();
    set((s) => ({
      parked: without(s.parked, chatId),
      ...(s.chatId === chatId
        ? { chatId: null, transcript: freshTranscript(nextProvider(s.transcript.provider), s.lastMode), pending: null, sendError: null, paused: null, draft: s.draft + 1 }
        : {}),
    }));
  },

  loadSaved: async () => {
    // The new chat shown takes its defaults before it is compared, so they do not read as a pick made meanwhile.
    await useSettingsStore.getState().ready();
    let before = get();
    const filled = await readLastMode();
    // The new chat shown, put in the mode used last, is not a chat picked meanwhile.
    if (filled !== null && filled.from === before.transcript && get().transcript === filled.to) before = { ...before, transcript: filled.to };
    let latest: LatestSavedChat;
    const read = catchEvents(null);
    try {
      const answer = await invoke<LatestSavedChat | null | undefined>("chat_saved_latest");
      if (typeof answer?.status !== "string") throw new Error("The saved chat answer has no status.");
      latest = answer;
    } catch (err) {
      console.warn("[chat] could not load the saved chat", err);
      return false;
    } finally {
      savedReads.delete(read);
    }
    set({ saving: { status: latest.status, damaged: latest.damaged } });
    // A chat being started stays: a message on its way, a new chat about an asset or carried over, or
    // a provider or model picked for the next chat while this loaded.
    const now = get();
    const pickedMeanwhile = now.chatId === null && now.transcript !== before.transcript;
    if (now.chatId !== before.chatId || pickedMeanwhile || now.pending !== null || now.context !== null) return true;
    const chat = latest.chat;
    if (!chat) {
      set((s) => ({ parked: parkShown(s), chatId: null, transcript: freshTranscript(nextProvider(s.transcript.provider), s.lastMode), sendError: null, paused: null, draft: s.chatId === null ? s.draft : s.draft + 1 }));
      return true;
    }
    // The newest chat is already held here, as it is now; the file would be behind it.
    if (now.chatId === chat.chatId) return true;
    const held = now.parked[chat.chatId];
    if (held) {
      set((s) => ({ parked: without(parkShown(s), chat.chatId), chatId: chat.chatId, ...held, paused: null, draft: s.draft + 1 }));
      return true;
    }
    const transcript = savedTranscript(chat);
    set((s) => ({ parked: parkShown(s), chatId: chat.chatId, transcript, sendError: null, paused: savedPause(chat, transcript), draft: s.chatId === null ? s.draft : s.draft + 1 }));
    replayNewer(read, chat);
    return true;
  },

  loadSavedFor: async (userId) => {
    if (get().savedFor === userId) return;
    set({ savedFor: userId });
    // A load that got no answer is asked again the next time the pane asks, when the Chat tab shows again.
    if (!(await get().loadSaved()) && get().savedFor === userId) set({ savedFor: undefined });
  },

  followAccount: (next, ended) => {
    words.releaseAll();
    if (!ended) {
      set({ account: next });
      return;
    }
    // A read still on its way finds the pane changed, so it shows nothing of the account that ended.
    set((s) => ({
      account: next,
      chatId: null,
      transcript: freshTranscript(nextProvider(s.transcript.provider), s.lastMode),
      context: null,
      pending: null,
      sendError: null,
      paused: null,
      parked: {},
      composerDrafts: {},
      refill: null,
      providerCarried: false,
      savedFor: undefined,
      saving: null,
      draft: s.draft + 1,
    }));
  },

  startOverSaved: async () => {
    await invoke("chat_saved_start_over");
    await get().loadSaved();
  },

  continueChat: async (text) => {
    const chatId = get().chatId;
    if (chatId === null) return false;
    set({ sendError: null });
    try {
      await invoke("chat_continue", text === undefined ? { chatId } : { chatId, text });
    } catch (err) {
      updateSlot(chatId, { sendError: errorText(err) });
      return false;
    }
    // Its events say whether the chat is open: `continued` came before this answer, and a lock may have come since.
    set((s) => ({ activity: s.activity + 1 }));
    return true;
  },

  dropContext: () => set({ context: null }),

  dropScreenshots: () => {
    words.releaseAll();
    for (const read of savedReads) read.screenshotsDropped = true;
    set((s) => slotsWithoutScreenshots(s, () => true));
  },

  receive: (envelope) => {
    const { chatId, event } = envelope;
    const activity = LIST_EVENTS.has(event.type) ? { activity: get().activity + 1 } : {};
    if (caughtByRead(envelope)) {
      set(activity);
      return;
    }
    const took = event.type === "user_message";
    // A vault lock stopped the chat: it waits for Continue, like a chat Conduit closed under.
    const lockPaused = event.type === "paused";
    if (chatId === get().chatId) {
      set((s) => ({
        ...activity,
        transcript: applyChatEvent(s.transcript, event),
        pending: took ? null : s.pending,
        context: took ? null : s.context,
        ...(lockPaused ? { paused: pausedChat([event]) } : event.type === "continued" ? { paused: null } : {}),
      }));
      return;
    }
    const slot = get().parked[chatId];
    if (!slot || lockPaused) {
      // A paused chat no longer runs here; opened again, it is read from its saved file.
      set((s) => ({ ...activity, ...(slot ? { parked: without(s.parked, chatId) } : {}) }));
      return;
    }
    const next: ChatSlot = { ...slot, transcript: applyChatEvent(slot.transcript, event), pending: took ? null : slot.pending };
    set((s) => ({ ...activity, parked: { ...s.parked, [chatId]: next } }));
  },
}));

/**
 * The effort a new chat moves to when its model is picked: the model's own default from Settings when
 * one is set, else the effort already picked when the model takes it, else the provider's default.
 */
function effortForModel(t: ChatTranscript, model: string | null): ChatEffort | null {
  const saved = defaultEffortFor(chatDefaults(), t.provider, model);
  if (saved !== null) return saved;
  return t.effort !== null && effortsFor(t.provider, model, []).includes(t.effort) ? t.effort : null;
}

/**
 * A new chat that still shows the old defaults moves to the new ones when Settings change them; one the
 * user already picked a provider, model or effort for stays as picked.
 */
function followDefaults(before: ChatDefaults, after: ChatDefaults): void {
  const s = useChatStore.getState();
  if (s.chatId !== null || s.pending !== null || s.context !== null) return;
  const t = s.transcript;
  const was = startingChoice(before, t.provider);
  const untouched = t.model === was.model && t.effort === was.effort && (before.provider === null || before.provider === t.provider);
  if (!untouched) return;
  const provider = after.provider ?? t.provider;
  const next = freshTranscript(provider, t.approvalMode, t.reach, after, t.memoryOff);
  if (next.provider === t.provider && next.model === t.model && next.effort === t.effort) return;
  useChatStore.setState({ transcript: next, ...(provider !== t.provider ? { providerCarried: false, sendError: null } : {}) });
}

/** Full auto was locked: new chats leave it for good, so allowing it again does not put them back in it. */
function leaveFullAuto(): void {
  useChatStore.setState((s) => {
    const mode = s.transcript.approvalMode;
    return {
      ...(s.lastMode !== null ? { lastMode: modeUnderLock(s.lastMode, false) } : {}),
      ...(s.chatId === null && mode !== null ? { transcript: { ...s.transcript, approvalMode: modeUnderLock(mode, false) } } : {}),
    };
  });
}

useSettingsStore.subscribe((state, prev) => {
  if (JSON.stringify(state.chatDefaults) !== JSON.stringify(prev.chatDefaults)) followDefaults(prev.chatDefaults, state.chatDefaults);
  if (prev.fullAutoAllowed && !state.fullAutoAllowed) leaveFullAuto();
});

/** Reads the mode used last; a new chat shown with no mode yet is put in it, and its transcript before and after is returned. */
async function readLastMode(): Promise<{ from: ChatTranscript; to: ChatTranscript } | null> {
  let mode: unknown;
  try {
    mode = (await invoke<{ mode?: unknown } | undefined>("chat_approval_mode_last"))?.mode;
  } catch (err) {
    console.warn("[chat] could not read the approval mode used last", err);
    return null;
  }
  if (!APPROVAL_MODES.includes(mode as ApprovalMode)) return null;
  const lastMode = mode as ApprovalMode;
  const s = useChatStore.getState();
  if (s.chatId !== null || s.transcript.approvalMode !== null) {
    useChatStore.setState({ lastMode });
    return null;
  }
  const transcript = { ...s.transcript, approvalMode: lastMode };
  useChatStore.setState({ lastMode, transcript });
  return { from: s.transcript, to: transcript };
}

/**
 * A saved read on its way, and the events that came for its chat meanwhile: the read holds the chat
 * only up to the event it names, so the newer ones are put on after it. `chatId` null: the read of the
 * newest chat, which catches the events of every chat the window does not hold.
 */
interface SavedRead {
  chatId: string | null;
  caught: ChatEventEnvelope[];
  /** Saved screenshots were deleted while it was on its way, so what it holds may still show some. */
  screenshotsDropped: boolean;
}

const savedReads = new Set<SavedRead>();

function catchEvents(chatId: string | null): SavedRead {
  words.releaseAll();
  const read: SavedRead = { chatId, caught: [], screenshotsDropped: false };
  savedReads.add(read);
  return read;
}

/** Keeps the event for the reads waiting on its chat; true when one being opened in the pane takes it in place of the pane. */
function caughtByRead(envelope: ChatEventEnvelope): boolean {
  if (savedReads.size === 0) return false;
  const s = useChatStore.getState();
  const held = envelope.chatId === s.chatId || s.parked[envelope.chatId] !== undefined;
  let opening = false;
  for (const read of savedReads) {
    if (read.chatId === envelope.chatId) {
      read.caught.push(envelope);
      opening = true;
    } else if (read.chatId === null && !held) {
      read.caught.push(envelope);
    }
  }
  return opening;
}

/** Puts on the chat the events that came while it was read and are newer than the read. */
function replayNewer(read: SavedRead, chat: NonNullable<LatestSavedChat["chat"]>): void {
  for (const envelope of read.caught) {
    if (envelope.chatId === chat.chatId && (envelope.seq ?? Infinity) > chat.seq) useChatStore.getState().receive(envelope);
  }
  if (read.screenshotsDropped) useChatStore.setState((s) => slotsWithoutScreenshots(s, (id) => id === chat.chatId));
}

/** The shown and parked chats that `which` names, with their screenshots shown as removed. */
function slotsWithoutScreenshots(s: ChatState, which: (chatId: string | null) => boolean): Partial<ChatState> {
  const parked = Object.fromEntries(Object.entries(s.parked).map(([id, slot]) => [id, which(id) ? { ...slot, transcript: withoutScreenshots(slot.transcript) } : slot]));
  return { parked, ...(which(s.chatId) ? { transcript: withoutScreenshots(s.transcript) } : {}) };
}

/** Changes a chat's slot, shown or parked; nothing when the chat is neither. */
export function updateSlot(chatId: string, change: Partial<ChatSlot>): void {
  useChatStore.setState((s) => {
    if (s.chatId === chatId) return change;
    const slot = s.parked[chatId];
    return slot ? { parked: { ...s.parked, [chatId]: { ...slot, ...change } } } : {};
  });
}

/** Chats that never began. A message sent to one just before that is known still comes back, to the new chat's box. */
const neverBegan = new Set<string>();

/**
 * A chat whose first message could not start it (no usable Claude Code or Codex, for example), or was
 * stopped before it did, never began: it is closed, and the pane goes back to the new chat it was, with
 * the reason shown when there is one. What waited or was typed behind the first message goes to the new
 * chat's box; the box that sent the first takes that one back.
 */
function dropUnstarted(chatId: string, draft: ChatTranscript, sendError: string | null): void {
  const { messages } = waitingIn(chatId);
  const quietly = (what: Promise<unknown>) => what.catch((err) => console.warn("[chat] could not close a chat that did not start:", err));
  for (const { id } of messages) void quietly(invoke("chat_queue_remove", { chatId, id }));
  void quietly(invoke("chat_close", { chatId }));
  neverBegan.add(chatId);
  useChatStore.setState((s) => {
    const { [chatId]: typed = "", ...others } = s.composerDrafts;
    const left = [...messages.map((m) => m.text), typed, others[NEW_CHAT_DRAFT] ?? ""].filter((t) => t.trim() !== "").join("\n\n");
    const composerDrafts = left === "" ? others : { ...others, [NEW_CHAT_DRAFT]: left };
    return s.chatId === chatId ? { chatId: null, transcript: draft, sendError, pending: null, composerDrafts } : { parked: without(s.parked, chatId), composerDrafts };
  });
}

export type Lists = Parameters<ReturnType<typeof selectWaiting>>[0];

/** A reply runs, a message is on its way, or a waiting one is, as between two replies. */
export const isWorking = (chatId: string, slot: Pick<ChatSlot, "transcript" | "pending">, lists: Lists = useWaitingStore.getState()) =>
  slot.pending !== null || slot.transcript.running || isBeingSent(selectWaiting(chatId)(lists));

/**
 * Shows a new chat about the asset in the Chat tab, on the same provider; the user then says what they
 * want. The chat that showed keeps running.
 */
export async function startChatAbout(target: AssetTarget): Promise<void> {
  await useChatStore.getState().newChat();
  // Asking about one asset does not hand the agent every open vault, a team vault included.
  useChatStore.setState((s) => ({
    context: { kind: "asset", ...target },
    transcript: { ...s.transcript, reach: { kind: "chosen", vaults: [{ id: target.vault.id, name: target.vault.name }] } },
  }));
}

/**
 * The message box's unsent text by chat for one account, kept in the store so it outlasts the pane
 * being drawn again. Text a box of an account that ended keeps (as it closes, or a send that fails
 * late) is dropped, so it never shows to the next account.
 */
export function chatDrafts(account: string | null) {
  const mine = () => useChatStore.getState().account === account;
  const boxOf = (key: string) => (neverBegan.has(key) ? NEW_CHAT_DRAFT : key);
  return {
    get: (key: string): string | undefined => (mine() ? useChatStore.getState().composerDrafts[boxOf(key)] : undefined),
    set: (key: string, text: string): void => {
      if (mine()) useChatStore.setState((s) => ({ composerDrafts: { ...s.composerDrafts, [boxOf(key)]: text } }));
    },
    subscribe: useChatStore.subscribe,
  };
}

let paneOnScreen = true;

const words = holdWords(
  (envelope) => useChatStore.getState().receive(envelope),
  (chatId) => paneOnScreen && chatId === useChatStore.getState().chatId,
);

/** The chat pane came on screen or left it; one that comes back shows every word at once. */
export function chatPaneOnScreen(onScreen: boolean): void {
  if (onScreen === paneOnScreen) return;
  paneOnScreen = onScreen;
  if (onScreen) words.releaseAll();
}

/** Feeds the store from the main process; call once while the chat pane is mounted. */
export function listenForChatEvents(): UnlistenFn {
  paneOnScreen = true;
  const stop = listenSync<ChatEventEnvelope>(CHAT_EVENT_CHANNEL, ({ payload }) => {
    // A read on its way may hold some of a group's words and not the rest, so they go one by one until it lands.
    if (savedReads.size > 0) useChatStore.getState().receive(payload);
    else words.take(payload);
  });
  return () => {
    stop();
    words.releaseAll();
  };
}
