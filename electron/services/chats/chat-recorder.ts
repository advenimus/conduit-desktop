// Saves chats as they go: each chat the host starts is named in the store with the account that
// started it, and every event it publishes is saved scrubbed of secrets. The chat on screen is not
// scrubbed; only what is written down is. Streamed reply and thinking text is held until the reply
// moves on (other text, a tool call, the turn's end, a quit) and scrubbed whole, so a secret split
// across two parts is still found; a crash loses only the text streaming at that moment.

import { isSavedEvent, type ChatEvent, type ChatEventEnvelope, type ChatProvider } from './chat-events.js';
import { redactChatEvent } from './chat-redaction.js';
import type { SavedChats } from './saved-chats.js';
import type { Scrub } from '../action-log/action-redaction.js';

export interface ChatRecorderDeps {
  /** Called on first use, so nothing is opened until a chat starts. */
  store(): Pick<SavedChats, 'begin' | 'append'>;
  /** The signed-in account; null in local mode. */
  ownerId(): string | null;
  /** Scrubs the secret values of every usable open vault; null when none is open. */
  scrub(): Scrub | null;
  now(): number;
}

export interface ChatRecorder {
  started(chatId: string, provider: ChatProvider): void;
  /** Records the event; returns its number in its chat, counted from 1 over this run of the app. */
  record(envelope: ChatEventEnvelope): number;
  /**
   * The number of the chat's last event recorded, and the reply text it still holds unsaved, scrubbed:
   * a read of the chat asked of the store at once, with that text after it, is the chat up to that number.
   * The text stays unsaved, so a secret split across what streamed before and after is still found.
   */
  unsaved(chatId: string): { seq: number; streaming: ChatEvent | null };
  /** The chat was deleted: nothing of it stays here, and the reply text still streaming is not saved. */
  forget(chatId: string): void;
  /** Saves the reply text still streaming in every chat. */
  flushAll(): void;
  /**
   * Saves the reply text still streaming, then nothing more: call as the app quits, before it closes
   * the chats, so a chat that was working reads back after the restart as it was, the same as after a crash.
   */
  stop(): void;
}

type StreamedText = Extract<ChatEvent, { type: 'text_delta' | 'thinking_delta' }>;

function scrubOrFail(deps: ChatRecorderDeps): Scrub | null {
  try {
    return deps.scrub();
  } catch (err) {
    return () => {
      throw err;
    };
  }
}

export function chatRecorder(deps: ChatRecorderDeps): ChatRecorder {
  const streaming = new Map<string, StreamedText>();
  const counted = new Map<string, number>();
  let stopped = false;

  // The store writes in the order events come and never rejects.
  const save = (chatId: string, event: ChatEvent) => {
    if (!stopped) void deps.store().append(chatId, redactChatEvent(event, scrubOrFail(deps)));
  };

  const flush = (chatId: string): void => {
    const held = streaming.get(chatId);
    if (held === undefined) return;
    streaming.delete(chatId);
    save(chatId, held);
  };

  const flushAll = (): void => {
    for (const chatId of [...streaming.keys()]) flush(chatId);
  };

  return {
    started: (chatId, provider) => deps.store().begin({ chatId, provider, ownerId: deps.ownerId(), createdAt: deps.now() }),
    record: ({ chatId, event: shown, saveAs }) => {
      const event = saveAs ?? shown;
      const seq = (counted.get(chatId) ?? 0) + 1;
      counted.set(chatId, seq);
      // The store is also what paired phones are sent, and those in use do not know this one.
      if (!isSavedEvent(event)) return seq;
      if (event.type === 'text_delta' || event.type === 'thinking_delta') {
        const held = streaming.get(chatId);
        if (held && held.type !== event.type) flush(chatId);
        streaming.set(chatId, { type: event.type, text: (streaming.get(chatId)?.text ?? '') + event.text });
        return seq;
      }
      flush(chatId);
      save(chatId, event);
      return seq;
    },
    unsaved: (chatId) => {
      const held = streaming.get(chatId);
      return { seq: counted.get(chatId) ?? 0, streaming: held === undefined ? null : redactChatEvent(held, scrubOrFail(deps)) };
    },
    forget: (chatId) => {
      streaming.delete(chatId);
      counted.delete(chatId);
    },
    flushAll,
    stop: () => {
      flushAll();
      stopped = true;
    },
  };
}
