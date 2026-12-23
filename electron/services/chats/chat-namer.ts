// Names a new chat after its first message, in the background, on the chat's own provider through the
// user's own program. Only chats started here are named, once, on the first message they save (scrubbed
// of secrets, as saved); a run of a scheduled chat keeps its name. A name that does not come, or is no
// use, leaves the chat titled by its first message; nothing is shown for it.

import type { ChatEvent, ChatProvider, ModelChoice } from './chat-events.js';
import { cleanTitle } from './chat-title.js';
import { WITHHELD } from './chat-redaction.js';
import { NamingStopped } from './chat-naming-run.js';

export interface NamingRequest {
  provider: ChatProvider;
  /** The chat's first message as it was saved. */
  text: string;
  /** The model the chat runs on, as it last said; null: the provider's default. */
  model: string | null;
  /** The models the chat's provider offers, as it last listed them; empty before it did. */
  choices: readonly ModelChoice[];
}

export interface ChatNamerDeps {
  /** Settings, "Name chats automatically". */
  on(): boolean;
  /** The provider's reply to the naming request; null when it gave none. Rejects when the run failed. */
  ask(request: NamingRequest): Promise<string | null>;
  /** The title with the open vaults' secret values replaced, as a name the user types is. */
  scrub(title: string): string;
  /** Names the saved chat, unless the user named it first; false when it did not. */
  save(chatId: string, title: string): Promise<boolean>;
  /** The chat's title changed: the list is read again here and on paired phones. */
  named(chatId: string): void;
}

export interface ChatNamer {
  /** A chat was started here: it is named after its first message. */
  started(chatId: string, provider: ChatProvider): void;
  /** The chat closed; one that never sent a message is not named. */
  ended(chatId: string): void;
  /** Each event as it is saved. */
  saved(chatId: string, event: ChatEvent): void;
  /** Settles once every naming started so far has ended. */
  idle(): Promise<void>;
}

interface Waiting {
  provider: ChatProvider;
  model: string | null;
  choices: readonly ModelChoice[];
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'Error');

export function chatNamer(deps: ChatNamerDeps): ChatNamer {
  const waiting = new Map<string, Waiting>();
  const running = new Set<Promise<void>>();

  const title = async (request: NamingRequest): Promise<string | null> => {
    const reply = await deps.ask(request);
    const cleaned = reply === null ? null : cleanTitle(reply);
    if (cleaned === null) {
      console.info('[chats] the provider gave no usable name; the chat keeps its first-message title', { provider: request.provider });
      return null;
    }
    const scrubbed = deps.scrub(cleaned);
    return scrubbed === WITHHELD ? null : scrubbed;
  };

  const name = async (chatId: string, request: NamingRequest): Promise<void> => {
    try {
      const made = await title(request);
      // Turned off while the name was being made: the chat keeps the title it has.
      if (made === null || !deps.on()) return;
      if (await deps.save(chatId, made)) {
        deps.named(chatId);
        console.info('[chats] named a chat after its first message', { provider: request.provider });
      } else {
        console.info('[chats] the chat had a name of its own before the made one came; the made one is dropped', { provider: request.provider });
      }
    } catch (err) {
      if (err instanceof NamingStopped) {
        console.warn('[chats] a naming run tried to use a tool, so it was stopped; the chat keeps its first-message title', { provider: request.provider, why: err.message });
        return;
      }
      console.warn('[chats] could not name a chat; it keeps its first-message title', { provider: request.provider, name: errName(err) });
    }
  };

  const firstMessage = (chatId: string, chat: Waiting, text: string): void => {
    waiting.delete(chatId);
    if (!deps.on() || text.trim() === '' || text === WITHHELD) return;
    const done = name(chatId, { provider: chat.provider, text, model: chat.model, choices: chat.choices });
    running.add(done);
    void done.finally(() => running.delete(done));
  };

  return {
    started: (chatId, provider) => {
      waiting.set(chatId, { provider, model: null, choices: [] });
    },
    ended: (chatId) => {
      waiting.delete(chatId);
    },
    saved: (chatId, event) => {
      const chat = waiting.get(chatId);
      if (!chat) return;
      if (event.type === 'scheduled_run') waiting.delete(chatId);
      else if (event.type === 'model') waiting.set(chatId, { ...chat, model: event.current, choices: event.choices });
      else if (event.type === 'conversation') waiting.set(chatId, { ...chat, model: event.model ?? chat.model });
      else if (event.type === 'user_message') firstMessage(chatId, chat, event.text);
    },
    idle: async () => {
      while (running.size > 0) await Promise.allSettled([...running]);
    },
  };
}
