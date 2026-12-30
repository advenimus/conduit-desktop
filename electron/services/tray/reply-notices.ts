// Desktop notifications for the two things a chat tells the user when the window is closed or behind
// other apps: "Your agent replied" (a chat written to from this computer finished its reply, and no
// message goes out right after it; the name of the chat and the start of the reply) and "Your agent is done" (a scheduled chat finished a
// run; its name and how it ended). The events are the saved ones, so the text is already scrubbed of
// secrets; names are cleaned the same way. A click opens the chat.

import type { ChatEvent } from '../chats/chat-events.js';
import { cutAtWord } from '../chats/chat-name.js';
import type { NoticeHandlers, NoticeSpec } from './question-notices.js';
import type { TrayOpen } from './tray-status.js';

export type ReplyNoticeKind = 'replied' | 'done';

export interface ReplyNoticeDeps {
  show(spec: NoticeSpec, on: NoticeHandlers): { close(): void };
  /** The window is shown and focused, so the user sees the reply already. */
  windowInFront(): boolean;
  /** Whether the user asked to hear this kind, read when the reply ends. */
  wants(kind: ReplyNoticeKind): boolean;
  /** The chat's name as the chat list shows it. */
  chatName(chatId: string): Promise<string>;
  /** The scheduled chat's name; null when it is gone. */
  scheduleName(scheduleId: string): string | null;
  /** Another message goes out in this chat right after the reply that ends now; absent: never. */
  goesOn?(chatId: string): boolean;
  /** Masks secrets in a text the user wrote. */
  clean(text: string): string;
  open(target: TrayOpen): void;
}

export interface ReplyNotices {
  /** The user wrote to this chat from this computer; returns a way to take that back when the message did not go. */
  sentFromHere(chatId: string): () => void;
  /** Every chat event as it is saved. */
  chatEvent(chatId: string, event: ChatEvent): void;
}

export const REPLIED_TITLE = 'Your agent replied';
export const DONE_TITLE = 'Your agent is done';
const ERRORED = 'stopped with an error';
const FINISHED = 'finished';
const REPLY_ERRORED = 'The reply stopped with an error.';

const REMEMBERED_MAX = 500;
const NAME_MAX = 60;
const REPLY_MAX = 120;
/** Text kept per chat only needs to cover the start of a reply once it is tidied. */
const KEPT_TEXT_MAX = 600;

function boundedMap<V>(): { set(key: string, value: V): void; get(key: string): V | undefined; take(key: string): V | undefined; has(key: string): boolean; delete(key: string): void } {
  const items = new Map<string, V>();
  return {
    set(key, value) {
      items.delete(key);
      items.set(key, value);
      if (items.size > REMEMBERED_MAX) items.delete(items.keys().next().value as string);
    },
    get: (key) => items.get(key),
    take(key) {
      const value = items.get(key);
      items.delete(key);
      return value;
    },
    has: (key) => items.has(key),
    delete: (key) => void items.delete(key),
  };
}

const cut = (text: string, max: number): string => (text.length > max ? `${cutAtWord(text, max)}…` : text);

/** The start of a reply as plain words: markdown marks and line breaks removed, cut short. */
export function replyStart(markdown: string): string {
  const plain = markdown
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cut(plain, REPLY_MAX);
}

export function replyNotices(deps: ReplyNoticeDeps): ReplyNotices {
  const sent = boundedMap<true>();
  const runs = boundedMap<string>();
  const lastText = boundedMap<string>();

  const tell = (title: string, body: string, chatId: string): void => {
    const open = () => deps.open({ kind: 'chat', chatId });
    deps.show({ title, body, actions: [] }, { action: open, click: open });
  };

  const replied = async (chatId: string, outcome: 'done' | 'error', text: string | undefined): Promise<void> => {
    const name = cut(deps.clean(await deps.chatName(chatId)), NAME_MAX);
    const start = text === undefined ? '' : replyStart(text);
    if (outcome === 'error') return tell(REPLIED_TITLE, `${name}: ${REPLY_ERRORED}`, chatId);
    tell(REPLIED_TITLE, start === '' ? name : `${name}: ${start}`, chatId);
  };

  const finished = (chatId: string, scheduleId: string, outcome: 'done' | 'error'): void => {
    const name = deps.scheduleName(scheduleId);
    const named = cut(deps.clean(name ?? 'A scheduled chat'), NAME_MAX);
    tell(DONE_TITLE, `${named} ${outcome === 'error' ? ERRORED : FINISHED}.`, chatId);
  };

  const failed = (err: unknown): void => {
    console.warn('[tray] could not show a reply notification', { name: err instanceof Error ? err.name : 'Error' });
  };

  return {
    sentFromHere(chatId) {
      // A reply already running keeps its notice when a later message does not go.
      const marked = sent.has(chatId);
      sent.set(chatId, true);
      return () => {
        if (!marked) sent.delete(chatId);
      };
    },
    chatEvent(chatId, event) {
      if (event.type === 'scheduled_run') {
        runs.set(chatId, event.schedule_id);
        return;
      }
      if (event.type === 'user_message') {
        lastText.delete(chatId);
        return;
      }
      if (event.type === 'text_delta') {
        if (sent.has(chatId)) lastText.set(chatId, event.text.slice(0, KEPT_TEXT_MAX));
        return;
      }
      if (event.type !== 'turn_ended') return;
      const text = lastText.take(chatId);
      const scheduleId = runs.take(chatId);
      const kind: ReplyNoticeKind | null = scheduleId !== undefined ? 'done' : !deps.goesOn?.(chatId) && sent.take(chatId) ? 'replied' : null;
      if (kind === null || deps.windowInFront() || !deps.wants(kind)) return;
      try {
        if (scheduleId !== undefined) finished(chatId, scheduleId, event.outcome);
        else void replied(chatId, event.outcome, text).catch(failed);
      } catch (err) {
        failed(err);
      }
    },
  };
}
