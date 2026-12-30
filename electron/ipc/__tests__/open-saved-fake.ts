// The message entries of a stand-in host, over the mocks a test checks: each gets the plain text of the
// words. `openSaved` reads the chat as the real one does, then calls `resume` for a message by itself
// or none, `resumeWith` for any other.

import { ChatQueue } from '../../services/chats/chat-queue.js';
import type { ChatHost, SavedChatSource, Submitted } from '../../services/chats/chat-host.js';
import type { TypedWords } from '../../services/chats/typed-words.js';

type Words = Parameters<ChatHost['openSaved']>[2];
type Read = Awaited<ReturnType<SavedChatSource['read']>>;

/** Words with no secret in them. */
export const typed = (text: string): TypedWords => new ChatQueue().typed(text);

interface Mocks {
  send?: (chatId: string, text: string) => Promise<void>;
  submit?: (chatId: string, text: string) => Promise<Submitted>;
  resume?: (chatId: string, provider: Read['provider'], point: Read['point'], saved: Read['saved'], ownWords: string | null) => Promise<void>;
  resumeWith?: (chatId: string, provider: Read['provider'], point: Read['point'], saved: Read['saved'], words: Words) => Promise<unknown>;
}

export function messagesThrough(mocks: Mocks): Pick<ChatHost, 'typed' | 'send' | 'submit' | 'openSaved'> {
  return {
    typed,
    send: (chatId, words) => mocks.send!(chatId, words.text),
    submit: (chatId, words) => mocks.submit!(chatId, words.text),
    openSaved: async (chatId, source, words) => {
      const { provider, point, saved } = await source.read();
      if (source.still?.() === false) throw new Error('This chat was closed.');
      if (words !== null && !('alone' in words)) return (await mocks.resumeWith!(chatId, provider, point, saved, words)) as Submitted;
      await mocks.resume!(chatId, provider, point, saved, words?.alone.text ?? null);
      return { outcome: 'sent' };
    },
  };
}
