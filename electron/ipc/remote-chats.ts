/**
 * The chats a paired phone reaches, through the same code as the desktop's own chat screens: New chat
 * checks the provider, approval mode and vault reach the same way and remembers the mode; a message
 * goes to an open chat, or continues a saved one, as it would from the window. Only the signed-in
 * account's chats are seen. Events are those saved: scrubbed of secrets, reply text whole, no pictures.
 * A question waiting on the user is shown with its text scrubbed too; it is answered at the host.
 */

import type { ChatEvent } from '../services/chats/chat-events.js';
import type { SavedEventListener } from '../services/chats/saved-event-tap.js';
import { withoutPictures } from '../services/chats/chat-screenshots.js';
import { savedChatMode } from '../services/chats/chat-approvals.js';
import { maskSecrets } from '../services/secrets/inline-secrets.js';
import type { Question } from '../services/approval-queue.js';
import {
  RemoteChatNotFound,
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
  hostName(): string;
  /** The vaults open now that a chat may be given. */
  openVaults(): ReadonlyArray<{ id: string; name: string }>;
  /** Each event as it is handed to the saved chats. */
  onSaved(listener: SavedEventListener): () => void;
}

const WITHHELD = '[not shown: could not be checked for secrets]';

function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)]));
  return value;
}

function remoteQuestion(q: Question, scrub: ((text: string) => string) | null): RemoteQuestion {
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
  };
}

function activityOf(item: ChatListItem, questions: number): RemoteChatActivity {
  if (questions > 0) return 'needs_you';
  if (item.running) return 'running';
  return item.paused ? 'paused' : 'idle';
}

export function createRemoteChats(deps: RemoteChatsDeps): RemoteChats {
  const { chat } = deps;

  async function visible(chatId: string) {
    const saved = await chat.saved.read(chatId, chat.viewerId(), { pictures: false });
    if (!saved) throw new RemoteChatNotFound();
    return saved;
  }

  return {
    async info() {
      return {
        hostName: deps.hostName(),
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
        needsYou: pending.filter((q) => q.chat === null || seen.has(q.chat.id)).map((q) => remoteQuestion(q, scrub)),
      };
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
      const { chatId } = startChat(chat, start);
      try {
        await sendToChat(chat, { chatId, text });
      } catch (err) {
        chat.host.close(chatId);
        throw err;
      }
      return { chatId };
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
