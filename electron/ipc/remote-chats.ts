/**
 * The chats a paired phone reaches, through the same code as the desktop's own chat screens: New chat
 * checks the provider, approval mode and vault reach the same way and remembers the mode; a message
 * goes to an open chat, or continues a saved one, as it would from the window. Only the signed-in
 * account's chats are seen. Events are those saved: scrubbed of secrets, reply text whole, each picture
 * named without its data. A question waiting on the user is shown with its text scrubbed too, and an
 * answer from the phone goes through the desktop's own answer path once it names the exact call still
 * waiting. A rewind goes through the desktop's own rewind; a saved picture is read from its encrypted
 * file when asked for, and a session's picture is taken from a session the chat owns, never kept.
 * Continue, Switch back, naming, pinning, archiving, search and the answers to memory notes go
 * through the same functions the desktop's chat pane and chat list call.
 */

import { applyChatEvents, endedUnlessLive, newTranscript, type ChatEvent, type ChatTranscript } from '../services/chats/chat-events.js';
import { NO_CHAT_DEFAULTS } from '../services/chats/chat-defaults.js';
import { chatSettings, chatState, newChatModels } from '../services/remote/remote-chat-settings.js';
import type { ChatSettingChange, RemoteChatMark, RemoteChatStart } from '../services/remote/remote-request.js';
import { NO_PROVIDER_BLOCKS, type ProviderBlocks } from '../services/remote/provider-blocks.js';
import { approvalModeOptions } from '../services/chats/approval-mode-words.js';
import { NEW_CHAT_EXAMPLES } from '../services/chats/start-words.js';
import { questionTitle, questionWhy, type TitledDetail } from '../services/chats/question-words.js';
import type { SavedChat } from '../services/chats/saved-chats.js';
import type { SavedEventListener } from '../services/chats/saved-event-tap.js';
import { withImageNames, type NamedChatEvent } from '../services/chats/chat-screenshots.js';
import { eventsThatFit, phoneSized, WITHHELD } from '../services/remote/phone-sized.js';
import { phoneWaiting, type PhoneWaiting } from '../services/remote/phone-queue.js';
import { savedChatMode } from '../services/chats/chat-approvals.js';
import { modesUnderLock, modeUnderLock } from '../services/ai/full-auto-lock.js';
import { maskSecrets } from '../services/secrets/inline-secrets.js';
import type { Answer, AnswerResult, AnswerSource, Question } from '../services/approval-queue.js';
import { callTagOf } from '../services/remote/remote-approvals.js';
import type { HostUnlockState } from '../services/remote/host-state.js';
import { STOPPED_FIRST } from '../services/chats/chat-outbox.js';
import { chatTitleNow } from '../services/chats/chat-title-now.js';
import {
  RemoteChatNotFound,
  RemoteNeedsUnlock,
  type RemoteChatActivity,
  type RemoteChatRow,
  type RemoteChats,
  type RemoteChatEvent,
  type RemoteChatWatch,
  type RemotePicture,
  type RemoteQuestion,
  type RemoteSessionPicture,
  type RemoteSessionRow,
} from '../services/remote/remote-chats.js';
import type { Scrub } from '../services/action-log/action-redaction.js';
import type { TerminalChatInfo } from '../services/terminal/terminal-chats.js';
import { terminalChatTitle } from '../services/chats/terminal-chat-title.js';
import {
  chatRewindPlan,
  continueChat,
  listChats,
  markChat,
  searchChats,
  switchBackChat,
  removeWaiting,
  rewindChat,
  sendNowToChat,
  sendToChat,
  submitOrContinue,
  setChatApprovalMode,
  setChatEffort,
  setChatModel,
  setChatReach,
  startChat,
  stopChat,
  withChatDefaults,
  type ChatIpcDeps,
  type ChatListItem,
} from './chats.js';

export interface RemoteChatsDeps {
  /** The desktop's own chat actions and saved chats. */
  chat: ChatIpcDeps;
  /** Every question waiting on the user now. */
  questions(): readonly Question[];
  /** The desktop's answer path: the approval queue, where the first answer wins. */
  answer(requestId: string, answer: Answer, by: AnswerSource): AnswerResult;
  /** The key the call tags are made with; it never leaves this computer. */
  callKey: Buffer;
  hostName(): string;
  /** The vaults open now that a chat may be given. */
  openVaults(): ReadonlyArray<{ id: string; name: string }>;
  /** Each event as it is handed to the saved chats. */
  onSaved(listener: SavedEventListener): () => void;
  /** Whether a trusted vault here is locked, and which. */
  hostState(): HostUnlockState;
  /** The sessions chats own, and their pictures taken now. */
  sessionPictures: ChatSessionPictures;
  /** Settings, Memory: whether chats use memory at all; on when not given. */
  useMemory?(): boolean;
  /** The account's scheduled chats' names by id. */
  scheduleNames?(): ReadonlyMap<string, string>;
  /** Why a chat cannot start on each provider yet, from the install and sign-in checks; `recheck` runs them again now. */
  providerBlocks?(recheck: boolean): Promise<ProviderBlocks>;
  /** The desktop's own answers to a chat's memory notes and offer card. */
  memory?: RemoteMemoryAnswers;
  /** A chat's name, pin or archive changed: the window and the other phones list again. */
  marked?(chatId: string): void;
  /** The terminal chats running here. A phone lists them and can do nothing else with them. */
  terminalChats?(): readonly TerminalChatInfo[];
}

export interface RemoteMemoryAnswers {
  undo(chatId: string, noteId: string): Promise<void>;
  keep(chatId: string, noteId: string): Promise<void>;
  declineOffer(chatId: string, offerId: string): void;
}

const NO_MEMORY = 'Memory cannot be changed from a phone on this computer.';

export interface ChatSessionPictures {
  /** The sessions the chat owns now. */
  owned(chatId: string): RemoteSessionRow[];
  /** An open session's name; null once it closed. */
  openName(sessionId: string): string | null;
  /** A picture of a session the chat owns, taken now; 'gone' when the chat does not own it (any more). */
  take(chatId: string, sessionId: string, maxWidth: number): Promise<RemoteSessionPicture | 'gone' | null>;
}

/** How many phone start ids are remembered, so a New chat sent again gets the chat it started. */
const STARTS_REMEMBERED = 200;

/** Base64 characters of a saved picture sent to a phone, which takes messages of at least 16 MiB. */
export const REMOTE_PICTURE_MAX = 12 * 1024 * 1024;
const NO_PICTURE = 'That picture is not in the chat.';

/** Text for the phone: inline secrets masked, then the open vaults' secret values scrubbed. */
export function remoteText(scrub: Scrub | null): (text: string) => string {
  return (text) => (scrub ? scrub(maskSecrets(text)) : maskSecrets(text));
}

function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)]));
  return value;
}

function remoteQuestion(q: Question, scrub: ((text: string) => string) | null, call: string): RemoteQuestion {
  const clean = remoteText(scrub);
  let texts: Pick<RemoteQuestion, 'agentName' | 'detail'> & { chatName: string | null };
  try {
    texts = { agentName: q.agent_name === null ? null : clean(q.agent_name), chatName: q.chat ? clean(chatTitleNow(q.chat.id, q.chat.name)) : null, detail: mapStrings(q.detail, clean) };
  } catch {
    texts = { agentName: q.agent_name === null ? null : WITHHELD, chatName: q.chat ? WITHHELD : null, detail: { type: q.detail.type } };
  }
  const detail = texts.detail as TitledDetail;
  return {
    requestId: q.request_id,
    kind: q.kind,
    choices: q.choices,
    vault: { id: q.vault.id, name: q.vault.name },
    agentName: texts.agentName,
    selfDeclared: q.self_declared,
    chat: q.chat ? { id: q.chat.id, name: texts.chatName as string } : null,
    mode: q.mode ?? null,
    detail: texts.detail,
    call,
    title: questionTitle(detail),
    why: questionWhy(q.kind, q.mode, detail),
    toolCallId: q.tool_call_id ?? null,
  };
}

function activityOf(item: ChatListItem, questions: number): RemoteChatActivity {
  if (questions > 0) return 'needs_you';
  if (item.running) return 'running';
  return item.paused ? 'paused' : 'idle';
}

/** A saved chat folded as the desktop folds one it opens: ended unless it runs here. */
function foldedChat(provider: ChatTranscript['provider'], events: readonly ChatEvent[], live: boolean): ChatTranscript {
  return endedUnlessLive(applyChatEvents(newTranscript(provider), events), live);
}

/** The desktop's own change for each setting, given the arguments its message box sends. */
async function applyChange(chat: ChatIpcDeps, chatId: string, change: ChatSettingChange): Promise<void> {
  switch (change.kind) {
    case 'model':
      return setChatModel(chat, { chatId, model: change.model });
    case 'effort':
      return setChatEffort(chat, { chatId, effort: change.effort });
    case 'approval_mode':
      return setChatApprovalMode(chat, { chatId, mode: change.mode });
    case 'reach':
      return setChatReach(chat, { chatId, reach: change.reach });
  }
}

/** A terminal chat as a phone lists it: what it is and whether it works, nothing of what it says. */
function terminalRow(t: TerminalChatInfo): RemoteChatRow {
  return {
    kind: 'terminal',
    chatId: t.id,
    provider: t.provider,
    title: terminalChatTitle(t.provider),
    createdAt: t.startedAt,
    updatedAt: t.startedAt,
    pinned: false,
    archived: false,
    activity: t.active ? 'running' : 'idle',
    questions: 0,
    scheduleId: null,
    scheduleName: null,
    ranLate: false,
    failed: false,
  };
}

export function createRemoteChats(deps: RemoteChatsDeps): RemoteChats {
  const { chat } = deps;

  const shown = (q: Question, scrub: ((text: string) => string) | null) => remoteQuestion(q, scrub, callTagOf(deps.callKey, q));

  /** The question waiting under this id, if the account sees it: one of an external agent, or of one of its chats. */
  async function waiting(requestId: string): Promise<Question | null> {
    const q = deps.questions().find((p) => p.request_id === requestId);
    if (!q) return null;
    if (q.chat === null) return q;
    const { id } = q.chat;
    const { chats } = await listChats(chat);
    return chats.some((c) => c.chatId === id) ? q : null;
  }

  /** The questions waiting that the account sees; the saved chats are read only when a chat asks. */
  async function seenQuestions(): Promise<Question[]> {
    const pending = deps.questions();
    if (pending.every((q) => q.chat === null)) return [...pending];
    const { chats } = await listChats(chat);
    const seen = new Set(chats.map((c) => c.chatId));
    return pending.filter((q) => q.chat === null || seen.has(q.chat.id));
  }

  /** Refuses a chat the account cannot see, reading none of what it holds. */
  async function mustSee(chatId: string): Promise<void> {
    if (!(await chat.saved.sees(chatId, chat.viewerId()))) throw new RemoteChatNotFound();
  }

  /** The account's saved chat, its words alone. */
  async function visible(chatId: string) {
    const saved = await chat.saved.read(chatId, chat.viewerId(), { pictures: false });
    if (!saved) throw new RemoteChatNotFound();
    return saved;
  }

  /** The account's saved chat for the phone to show: its pictures named, their data left for a request of its own. */
  async function shownChat(chatId: string): Promise<SavedChat<NamedChatEvent>> {
    const saved = await chat.saved.readNamed(chatId, chat.viewerId());
    if (!saved) throw new RemoteChatNotFound();
    return saved;
  }

  /** The scheduled chats' names, scrubbed; a name that cannot be checked for secrets is left out. */
  const scheduleNames = (clean: (text: string) => string) => {
    const names = deps.scheduleNames?.() ?? new Map<string, string>();
    return (scheduleId: string | null): string | null => {
      const name = scheduleId === null ? undefined : names.get(scheduleId);
      if (name === undefined) return null;
      try {
        return clean(name);
      } catch {
        return null;
      }
    };
  };

  /** The account's chat list row for a chat, read without the list's auto-delete. */
  async function listedTitle(chatId: string): Promise<string | null> {
    const { chats } = await chat.saved.list(chat.viewerId());
    return chats.find((c) => c.header.chatId === chatId)?.title ?? null;
  }

  /** Each start a phone named with its own id, by account and id: running or done, never failed. */
  const starts = new Map<string, Promise<{ chatId: string }>>();

  async function startNew({ startId: _id, ...start }: RemoteChatStart, text: string): Promise<{ chatId: string }> {
    if (deps.hostState().needsUnlock) throw new RemoteNeedsUnlock();
    const words = chat.host.typed(text);
    const { chatId } = startChat(chat, withChatDefaults(chat, { ...start }));
    try {
      await sendToChat(chat, chatId, words);
    } catch (err) {
      chat.host.close(chatId);
      throw err;
    }
    return { chatId };
  }

  const memory = (): RemoteMemoryAnswers => {
    if (!deps.memory) throw new Error(NO_MEMORY);
    return deps.memory;
  };

  return {
    async info(recheck = false) {
      const { needsUnlock, lockedVaults } = deps.hostState();
      const blocked = (await deps.providerBlocks?.(recheck)) ?? NO_PROVIDER_BLOCKS;
      return {
        hostName: deps.hostName(),
        needsUnlock,
        lockedVaults,
        newChat: {
          ...newChatModels(chat.chatDefaults?.() ?? NO_CHAT_DEFAULTS),
          providers: ['claude', 'codex'],
          approvalMode: modeUnderLock(savedChatMode(chat.lastApprovalMode()), chat.fullAutoAllowed()),
          vaults: deps.openVaults().map(({ id, name }) => ({ id, name })),
          modes: modesUnderLock(approvalModeOptions(), chat.fullAutoAllowed()),
          examples: NEW_CHAT_EXAMPLES,
          blocked,
          memory: (deps.useMemory?.() ?? true) ? 'on' : 'off_settings',
        },
      };
    },

    async list() {
      const { chats } = await listChats(chat);
      const pending = deps.questions();
      const seen = new Set(chats.map((c) => c.chatId));
      const asking = (chatId: string) => pending.filter((q) => q.chat?.id === chatId).length;
      const scrub = chat.scrub();
      const scheduleNameOf = scheduleNames(remoteText(scrub));
      return {
        chats: chats.map((c) => {
          const questions = asking(c.chatId);
          return {
            chatId: c.chatId,
            provider: c.provider,
            title: c.title,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            pinned: c.pinned,
            archived: c.archived,
            activity: activityOf(c, questions),
            questions,
            scheduleId: c.scheduleId,
            scheduleName: scheduleNameOf(c.scheduleId),
            ranLate: c.ranLate,
            failed: c.failed,
          };
        }).concat((deps.terminalChats?.() ?? []).map(terminalRow)),
        needsYou: pending.filter((q) => q.chat === null || seen.has(q.chat.id)).map((q) => shown(q, scrub)),
      };
    },

    async summary() {
      const { needsUnlock, lockedVaults } = deps.hostState();
      const scrub = chat.scrub();
      return { hostName: deps.hostName(), needsUnlock, lockedVaults, needsYou: (await seenQuestions()).map((q) => shown(q, scrub)) };
    },

    async read(chatId, before, limit) {
      const saved = await shownChat(chatId);
      const total = saved.events.length;
      const end = Math.min(before ?? total, total);
      const counted = saved.events.slice(Math.max(0, end - limit), end).map((event) => phoneSized(event));
      // A page also ends where its events would no longer fit in one message; the phone pages back for the rest.
      const events = counted.slice(counted.length - eventsThatFit(counted));
      return {
        chatId,
        provider: saved.header.provider,
        total,
        from: end - events.length,
        events,
        live: chat.host.isOpen(chatId),
        running: chat.host.isRunning(chatId),
      };
    },

    async send(chatId, text) {
      const words = chat.host.typed(text);
      await mustSee(chatId);
      if (chat.host.isOpen(chatId)) await sendToChat(chat, chatId, words);
      else await continueChat(chat, chatId, words);
    },

    async submit(chatId, text) {
      const words = chat.host.typed(text);
      await mustSee(chatId);
      const submitted = await submitOrContinue(chat, chatId, words);
      // A phone knows two outcomes, and keeps the text in its box when refused.
      if (submitted.outcome === 'stopped') throw new Error(STOPPED_FIRST);
      return submitted;
    },

    async queueRemove(chatId, id) {
      await mustSee(chatId);
      await removeWaiting(chat, { chatId, id });
    },

    async queueSendNow(chatId, id) {
      await mustSee(chatId);
      return sendNowToChat(chat, { chatId, id });
    },

    async stop(chatId) {
      await mustSee(chatId);
      if (chat.host.isOpen(chatId) || chat.host.isContinuing(chatId)) await stopChat(chat, { chatId });
    },

    start(start, text) {
      if (start.startId === undefined) return startNew(start, text);
      const key = JSON.stringify([chat.viewerId(), start.startId]);
      const known = starts.get(key);
      if (known) return known;
      const started = startNew(start, text);
      starts.set(key, started);
      if (starts.size > STARTS_REMEMBERED) starts.delete(starts.keys().next().value as string);
      // A start that failed started nothing, so the same id may try again.
      started.catch(() => {
        if (starts.get(key) === started) starts.delete(key);
      });
      return started;
    },

    async settings(chatId) {
      const saved = await visible(chatId);
      const live = chat.host.isOpen(chatId);
      const busy = chat.host.isRunning(chatId);
      const folded = foldedChat(saved.header.provider, saved.events, live);
      const fullAutoAllowed = chat.fullAutoAllowed();
      const t = { ...folded, approvalMode: folded.approvalMode && modeUnderLock(folded.approvalMode, fullAutoAllowed) };
      const title = await listedTitle(chatId);
      const state = chatState({
        t,
        events: saved.events,
        live,
        busy,
        questions: deps.questions().filter((q) => q.chat?.id === chatId).length,
        useMemory: deps.useMemory?.() ?? true,
        title,
        openVaults: deps.openVaults(),
        fullAutoAllowed,
      });
      return { ...chatSettings(chatId, t, busy, deps.openVaults()), ...state };
    },

    async continue(chatId) {
      await mustSee(chatId);
      if (chat.host.isOpen(chatId)) throw new Error('This chat is already running here. Send it a message instead.');
      await continueChat(chat, chatId, null);
    },

    async mark(chatId, mark: RemoteChatMark) {
      await mustSee(chatId);
      await markChat(chat, { chatId, ...mark });
      deps.marked?.(chatId);
    },

    async switchBack(chatId, part) {
      await mustSee(chatId);
      await switchBackChat(chat, { chatId, part });
    },

    async search(query) {
      const { chatIds, snippets } = await searchChats(chat, { query });
      const clean = remoteText(chat.scrub());
      return chatIds.map((chatId) => ({ chatId, snippet: snippets[chatId] === undefined ? null : clean(snippets[chatId]) }));
    },

    async memoryUndo(chatId, noteId) {
      await mustSee(chatId);
      await memory().undo(chatId, noteId);
    },

    async memoryKeep(chatId, noteId) {
      await mustSee(chatId);
      await memory().keep(chatId, noteId);
    },

    async declineMemoryOffer(chatId, offerId) {
      await mustSee(chatId);
      memory().declineOffer(chatId, offerId);
    },

    async change(chatId, change) {
      await mustSee(chatId);
      await applyChange(chat, chatId, change);
    },

    async question(requestId) {
      const q = await waiting(requestId);
      return q ? shown(q, chat.scrub()) : null;
    },

    async answer(requestId, call, answer, by) {
      const q = await waiting(requestId);
      if (!q) return 'not_waiting';
      if (callTagOf(deps.callKey, q) !== call) return 'call_changed';
      return deps.answer(requestId, answer, by);
    },

    async rewindPlan(chatId, messageId) {
      await mustSee(chatId);
      const plan = await chatRewindPlan(chat, { chatId, messageId });
      const clean = remoteText(chat.scrub());
      const text = (value: string | null) => (value === null ? null : clean(value));
      return {
        text: clean(plan.text),
        messages: plan.messages,
        staysDone: plan.staysDone.map((d) => ({ id: d.id, tool: d.tool, target: text(d.target), summary: text(d.summary), outcome: d.outcome })),
        sessions: plan.sessions.flatMap((id) => {
          const name = deps.sessionPictures.openName(id);
          return name === null ? [] : [{ id, name: clean(name) }];
        }),
      };
    },

    async rewind(chatId, messageId, closeSessions) {
      await mustSee(chatId);
      await rewindChat(chat, { chatId, messageId, closeSessions });
    },

    async picture(chatId, index, image): Promise<RemotePicture> {
      const found = await chat.saved.picture(chatId, chat.viewerId(), index, image);
      if (found === null) throw new RemoteChatNotFound();
      const { picture } = found;
      if (picture === null) throw new Error(NO_PICTURE);
      if (picture.kind === 'image' && picture.data.length > REMOTE_PICTURE_MAX) throw new Error('That picture is too large to send to a phone.');
      return picture;
    },

    async sessions(chatId) {
      await mustSee(chatId);
      return deps.sessionPictures.owned(chatId);
    },

    sessionPicture: (chatId, sessionId, maxWidth) => deps.sessionPictures.take(chatId, sessionId, maxWidth),

    async watch(chatId, queue = false): Promise<RemoteChatWatch> {
      const viewer = chat.viewerId();
      const waiting: RemoteChatEvent[] = [];
      let listener: ((index: number, event: RemoteChatEvent) => void) | null = null;
      let next = 0;
      const stop = deps.onSaved((id, event) => {
        if (id !== chatId) return;
        const shown = phoneSized(withImageNames(event));
        if (listener) listener(next++, shown);
        else waiting.push(shown);
      });
      let saved;
      try {
        saved = await shownChat(chatId);
        if (queue) {
          await chat.host.queue.load(chatId);
          if (chat.viewerId() !== viewer) throw new RemoteChatNotFound();
        }
      } catch (err) {
        stop();
        throw err;
      }
      next = saved.events.length;
      let ended = false;
      let stopQueue = (): void => {};
      return {
        events: saved.events.map((event) => phoneSized(event)),
        listen: (fn) => {
          listener = fn;
          for (const event of waiting.splice(0)) fn(next++, event);
        },
        ...(queue
          ? {
              listenQueue: (fn: (list: PhoneWaiting) => void) => {
                if (ended) return;
                const tell = () => {
                  if (chat.viewerId() !== viewer) return;
                  // Made for the first text, where a failure to make it withholds the words.
                  let clean: ((text: string) => string) | null = null;
                  fn(phoneWaiting(chat.host.queue.safeList(chatId), (text) => (clean ??= remoteText(chat.scrub()))(text)));
                };
                tell();
                stopQueue = chat.host.queue.onChange((id) => {
                  if (id === chatId) tell();
                });
              },
            }
          : {}),
        stop: () => {
          ended = true;
          stop();
          stopQueue();
        },
      };
    },
  };
}
