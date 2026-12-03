// Saves chats as they go: each chat the host starts is named in the store with the account that
// started it, and every event it publishes is saved scrubbed of secrets. The chat on screen is not
// scrubbed; only what is written down is. Streamed reply text is held until the reply moves on (a
// tool call, the turn's end, a quit) and scrubbed whole, so a secret split across two parts is
// still found; a crash loses only the reply text streaming at that moment.

import type { ChatEvent, ChatEventEnvelope, ChatProvider } from './chat-events.js';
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
  record(envelope: ChatEventEnvelope): void;
  /** Saves the reply text still streaming in every chat. */
  flushAll(): void;
  /**
   * Saves the reply text still streaming, then nothing more: call as the app quits, before it closes
   * the chats, so a chat that was working reads back after the restart as it was, the same as after a crash.
   */
  stop(): void;
}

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
  const streaming = new Map<string, string>();
  let stopped = false;

  // The store writes in the order events come and never rejects.
  const save = (chatId: string, event: ChatEvent) => {
    if (!stopped) void deps.store().append(chatId, redactChatEvent(event, scrubOrFail(deps)));
  };

  const flush = (chatId: string): void => {
    const text = streaming.get(chatId);
    if (text === undefined) return;
    streaming.delete(chatId);
    save(chatId, { type: 'text_delta', text });
  };

  const flushAll = (): void => {
    for (const chatId of [...streaming.keys()]) flush(chatId);
  };

  return {
    started: (chatId, provider) => {
      if (!stopped) deps.store().begin({ chatId, provider, ownerId: deps.ownerId(), createdAt: deps.now() });
    },
    record: ({ chatId, event }) => {
      if (stopped) return;
      if (event.type === 'text_delta') {
        streaming.set(chatId, (streaming.get(chatId) ?? '') + event.text);
        return;
      }
      flush(chatId);
      save(chatId, event);
    },
    flushAll,
    stop: () => {
      flushAll();
      stopped = true;
    },
  };
}
