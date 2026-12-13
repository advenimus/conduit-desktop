/**
 * The chats a paired phone reaches, through the same code as the desktop's own chat screens: New chat
 * checks the provider, approval mode and vault reach the same way and remembers the mode; a message
 * goes to an open chat, or continues a saved one, as it would from the window. Only the signed-in
 * account's chats are seen. Events are those saved: scrubbed of secrets, reply text whole, each picture
 * named without its data. A question waiting on the user is shown with its text scrubbed too, and an
 * answer from the phone goes through the desktop's own answer path once it names the exact call still
 * waiting. A rewind goes through the desktop's own rewind; a saved picture is read from its encrypted
 * file when asked for, and a session's picture is taken from a session the chat owns, never kept.
 */

import { applyChatEvent, applyChatEvents, newTranscript, type ChatEvent, type ChatTranscript } from '../services/chats/chat-events.js';
import { carryOverSummary } from '../services/chats/chat-context.js';
import { NO_CHAT_DEFAULTS } from '../services/chats/chat-defaults.js';
import { chatSettings, newChatModels } from '../services/remote/remote-chat-settings.js';
import type { ChatSettingChange, RemoteChatStart } from '../services/remote/remote-request.js';
import type { SavedEventListener } from '../services/chats/saved-event-tap.js';
import { keptImage } from '../services/chats/chat-images.js';
import { savedChatMode } from '../services/chats/chat-approvals.js';
import { maskSecrets } from '../services/secrets/inline-secrets.js';
import type { Answer, AnswerResult, Question } from '../services/approval-queue.js';
import { callTagOf } from '../services/remote/remote-approvals.js';
import type { HostUnlockState } from '../services/remote/host-state.js';
import {
  RemoteChatNotFound,
  RemoteNeedsUnlock,
  type RemoteChatActivity,
  type RemoteChats,
  type RemoteChatEvent,
  type RemoteChatWatch,
  type RemotePicture,
  type RemotePictureName,
  type RemoteQuestion,
  type RemoteSessionPicture,
  type RemoteSessionRow,
} from '../services/remote/remote-chats.js';
import type { Scrub } from '../services/action-log/action-redaction.js';
import {
  chatRewindPlan,
  continueChat,
  listChats,
  rewindChat,
  sendToChat,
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
  answer(requestId: string, answer: Answer): AnswerResult;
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
}

export interface ChatSessionPictures {
  /** The sessions the chat owns now. */
  owned(chatId: string): RemoteSessionRow[];
  /** An open session's name; null once it closed. */
  openName(sessionId: string): string | null;
  /** A picture of a session the chat owns, taken now; 'gone' when the chat does not own it (any more). */
  take(chatId: string, sessionId: string, maxWidth: number): Promise<RemoteSessionPicture | 'gone' | null>;
}

/** Base64 characters of a saved picture sent to a phone, which takes messages of at least 16 MiB. */
export const REMOTE_PICTURE_MAX = 12 * 1024 * 1024;
const NO_PICTURE = 'That picture is not in the chat.';

/** Text for the phone: inline secrets masked, then the open vaults' secret values scrubbed. */
export function remoteText(scrub: Scrub | null): (text: string) => string {
  return (text) => (scrub ? scrub(maskSecrets(text)) : maskSecrets(text));
}

function pictureName(raw: unknown): RemotePictureName {
  const image = keptImage(raw);
  if (image?.kind === 'image') return { kind: 'image', mediaType: image.mediaType };
  return image ?? { kind: 'removed', reason: 'gone' };
}

/** The event for the phone: each picture of a tool result named, its data left for a request of its own. */
function named(event: ChatEvent): RemoteChatEvent {
  if (event.type !== 'tool_result' || !Array.isArray(event.images)) return event;
  return { ...event, images: event.images.map(pictureName) };
}

const WITHHELD = '[not shown: could not be checked for secrets]';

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
    texts = { agentName: q.agent_name === null ? null : clean(q.agent_name), chatName: q.chat ? clean(q.chat.name) : null, detail: mapStrings(q.detail, clean) };
  } catch {
    texts = { agentName: q.agent_name === null ? null : WITHHELD, chatName: q.chat ? WITHHELD : null, detail: { type: q.detail.type } };
  }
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
  };
}

function activityOf(item: ChatListItem, questions: number): RemoteChatActivity {
  if (questions > 0) return 'needs_you';
  if (item.running) return 'running';
  return item.paused ? 'paused' : 'idle';
}

/** A saved chat folded as the desktop folds one it opens: ended unless it runs here. */
function foldedChat(provider: ChatTranscript['provider'], events: readonly ChatEvent[], live: boolean): ChatTranscript {
  const folded = applyChatEvents(newTranscript(provider), events);
  return live ? folded : applyChatEvent(folded, { type: 'ended' });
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

  /** The account's saved chat; `pictures`: with its saved pictures read from their files. */
  async function visible(chatId: string, pictures = false) {
    const saved = await chat.saved.read(chatId, chat.viewerId(), { pictures });
    if (!saved) throw new RemoteChatNotFound();
    return saved;
  }

  /** The start as New chat gets it; one that continues a chat of the account carries its summary and its memory choice, as Continue in does. */
  async function carriedOver({ continueFrom, ...start }: RemoteChatStart): Promise<Record<string, unknown>> {
    if (continueFrom === undefined) return { ...start };
    const saved = await visible(continueFrom);
    const from = foldedChat(saved.header.provider, saved.events, true);
    const summary = carryOverSummary(from);
    return {
      ...start,
      ...(summary === '' ? {} : { context: { kind: 'carry_over', from: from.provider, summary } }),
      ...(from.memoryOff ? { memoryOff: true } : {}),
    };
  }

  return {
    async info() {
      const { needsUnlock, lockedVaults } = deps.hostState();
      return {
        hostName: deps.hostName(),
        needsUnlock,
        lockedVaults,
        newChat: {
          ...newChatModels(chat.chatDefaults?.() ?? NO_CHAT_DEFAULTS),
          providers: ['claude', 'codex'],
          approvalMode: savedChatMode(chat.lastApprovalMode()),
          vaults: deps.openVaults().map(({ id, name }) => ({ id, name })),
        },
      };
    },

    async list() {
      const { chats } = await listChats(chat);
      const pending = deps.questions();
      const seen = new Set(chats.map((c) => c.chatId));
      const asking = (chatId: string) => pending.filter((q) => q.chat?.id === chatId).length;
      const scrub = chat.scrub();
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
            ranLate: c.ranLate,
          };
        }),
        needsYou: pending.filter((q) => q.chat === null || seen.has(q.chat.id)).map((q) => shown(q, scrub)),
      };
    },

    async summary() {
      const { needsUnlock, lockedVaults } = deps.hostState();
      const scrub = chat.scrub();
      return { hostName: deps.hostName(), needsUnlock, lockedVaults, needsYou: (await seenQuestions()).map((q) => shown(q, scrub)) };
    },

    async read(chatId, before, limit) {
      const saved = await visible(chatId, true);
      const total = saved.events.length;
      const end = Math.min(before ?? total, total);
      const from = Math.max(0, end - limit);
      return {
        chatId,
        provider: saved.header.provider,
        total,
        from,
        events: saved.events.slice(from, end).map(named),
        live: chat.host.isOpen(chatId),
        running: chat.host.isRunning(chatId),
      };
    },

    async send(chatId, text) {
      await visible(chatId);
      if (chat.host.isOpen(chatId)) await sendToChat(chat, { chatId, text });
      else await continueChat(chat, { chatId, text });
    },

    async stop(chatId) {
      await visible(chatId);
      if (chat.host.isOpen(chatId)) await stopChat(chat, { chatId });
    },

    async start(start, text) {
      if (deps.hostState().needsUnlock) throw new RemoteNeedsUnlock();
      const { chatId } = startChat(chat, withChatDefaults(chat, await carriedOver(start)));
      try {
        await sendToChat(chat, { chatId, text });
      } catch (err) {
        chat.host.close(chatId);
        throw err;
      }
      return { chatId };
    },

    async settings(chatId) {
      const saved = await visible(chatId);
      const t = foldedChat(saved.header.provider, saved.events, chat.host.isOpen(chatId));
      return chatSettings(chatId, t, chat.host.isRunning(chatId), deps.openVaults());
    },

    async change(chatId, change) {
      await visible(chatId);
      await applyChange(chat, chatId, change);
    },

    async question(requestId) {
      const q = await waiting(requestId);
      return q ? shown(q, chat.scrub()) : null;
    },

    async answer(requestId, call, answer) {
      const q = await waiting(requestId);
      if (!q) return 'not_waiting';
      if (callTagOf(deps.callKey, q) !== call) return 'call_changed';
      return deps.answer(requestId, answer);
    },

    async rewindPlan(chatId, messageId) {
      await visible(chatId);
      const plan = chatRewindPlan(chat, { chatId, messageId });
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
      await visible(chatId);
      await rewindChat(chat, { chatId, messageId, closeSessions });
    },

    async picture(chatId, index, image): Promise<RemotePicture> {
      const event = (await visible(chatId, true)).events[index];
      const raw = event?.type === 'tool_result' && Array.isArray(event.images) ? event.images[image] : undefined;
      const picture = keptImage(raw);
      if (picture === null) throw new Error(NO_PICTURE);
      if (picture.kind === 'image' && picture.data.length > REMOTE_PICTURE_MAX) throw new Error('That picture is too large to send to a phone.');
      return picture;
    },

    async sessions(chatId) {
      await visible(chatId);
      return deps.sessionPictures.owned(chatId);
    },

    sessionPicture: (chatId, sessionId, maxWidth) => deps.sessionPictures.take(chatId, sessionId, maxWidth),

    async watch(chatId): Promise<RemoteChatWatch> {
      const waiting: RemoteChatEvent[] = [];
      let listener: ((index: number, event: RemoteChatEvent) => void) | null = null;
      let next = 0;
      const stop = deps.onSaved((id, event) => {
        if (id !== chatId) return;
        const shown = named(event);
        if (listener) listener(next++, shown);
        else waiting.push(shown);
      });
      let saved;
      try {
        saved = await visible(chatId, true);
      } catch (err) {
        stop();
        throw err;
      }
      next = saved.events.length;
      return {
        events: saved.events.map(named),
        listen: (fn) => {
          listener = fn;
          for (const event of waiting.splice(0)) fn(next++, event);
        },
        stop,
      };
    },
  };
}
