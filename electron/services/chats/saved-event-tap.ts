// Every chat event as it is saved (scrubbed, reply text whole), told to whoever listens at the moment
// it is handed to the store. The store takes its calls in order, so a read asked for after a listener
// starts holds exactly the events handed over before it: nothing is missed or told twice.

import type { ChatEvent } from './chat-events.js';
import type { SavedChats } from './saved-chats.js';

export type SavedEventListener = (chatId: string, event: ChatEvent) => void;

export interface SavedEventTap<S> {
  readonly store: S;
  onSaved(listener: SavedEventListener): () => void;
}

export function savedEventTap<S extends Pick<SavedChats, 'append'>>(inner: S): SavedEventTap<S> {
  const listeners = new Set<SavedEventListener>();
  const store: S = {
    ...inner,
    append: (chatId: string, event: ChatEvent) => {
      const done = inner.append(chatId, event);
      for (const listener of [...listeners]) {
        try {
          listener(chatId, event);
        } catch (err) {
          console.warn('[chats] a saved event listener failed', { name: err instanceof Error ? err.name : 'Error' });
        }
      }
      return done;
    },
  };
  return {
    store,
    onSaved(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
