/**
 * The chats a paired phone reaches, through the same code as the desktop's own chat screens: New chat
 * checks the provider, approval mode and vault reach the same way and remembers the mode; a message
 * goes to an open chat, or continues a saved one, as it would from the window. Only the signed-in
 * account's chats are seen. Events are those saved: scrubbed of secrets, reply text whole, no pictures.
 * A question waiting on the user is shown with its text scrubbed too, and an answer from the phone
 * goes through the desktop's own answer path once it names the exact call still waiting.
 */

import type { ChatEvent } from '../services/chats/chat-events.js';
import type { SavedEventListener } from '../services/chats/saved-event-tap.js';
import { withoutPictures } from '../services/chats/chat-screenshots.js';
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
  type RemoteChatWatch,
  type RemoteQuestion,
} from '../services/remote/remote-chats.js';
import { continueChat, listChats, sendToChat, startChat, type ChatIpcDeps, type ChatListItem } from './chats.js';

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
}

const WITHHELD = '[not shown: could not be checked for secrets]';

function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)]));
  return value;
}

function remoteQuestion(q: Question, scrub: ((text: string) => string) | null, call: string): RemoteQuestion {
  const clean = (text: string) => (scrub ? scrub(maskSecrets(text)) : maskSecrets(text));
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

  async function visible(chatId: string) {
    const saved = await chat.saved.read(chatId, chat.viewerId(), { pictures: false });
    if (!saved) throw new RemoteChatNotFound();
    return saved;
  }

  return {
    async info() {
      const { needsUnlock, lockedVaults } = deps.hostState();
      return {
        hostName: deps.hostName(),
        needsUnlock,
        lockedVaults,
        newChat: { providers: ['claude', 'codex'], approvalMode: savedChatMode(chat.lastApprovalMode()), vaults: deps.openVaults().map(({ id, name }) => ({ id, name })) },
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
      const saved = await visible(chatId);
      const total = saved.events.length;
      const end = Math.min(before ?? total, total);
      const from = Math.max(0, end - limit);
      return {
        chatId,
        provider: saved.header.provider,
        total,
        from,
        events: saved.events.slice(from, end),
        live: chat.host.isOpen(chatId),
        running: chat.host.isRunning(chatId),
      };
    },

    async send(chatId, text) {
      await visible(chatId);
      if (chat.host.isOpen(chatId)) await sendToChat(chat, { chatId, text });
      else await continueChat(chat, { chatId, text });
    },

    async start(start, text) {
      if (deps.hostState().needsUnlock) throw new RemoteNeedsUnlock();
      const { chatId } = startChat(chat, start);
      try {
        await sendToChat(chat, { chatId, text });
      } catch (err) {
        chat.host.close(chatId);
        throw err;
      }
      return { chatId };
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

    async watch(chatId): Promise<RemoteChatWatch> {
      const waiting: ChatEvent[] = [];
      let listener: ((index: number, event: ChatEvent) => void) | null = null;
      let next = 0;
      const stop = deps.onSaved((id, event) => {
        if (id !== chatId) return;
        const shown = withoutPictures(event);
        if (listener) listener(next++, shown);
        else waiting.push(shown);
      });
      let saved;
      try {
        saved = await visible(chatId);
      } catch (err) {
        stop();
        throw err;
      }
      next = saved.events.length;
      return {
        events: saved.events,
        listen: (fn) => {
          listener = fn;
          for (const event of waiting.splice(0)) fn(next++, event);
        },
        stop,
      };
    },
  };
}
