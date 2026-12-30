// A stand-in host's openSaved: reads the chat as the real one does, then hands it to the mocks a test
// checks, `resume` for a message by itself or none, `resumeWith` for one that takes held ones along.

import type { ChatHost, SavedChatSource, Submitted } from '../../services/chats/chat-host.js';

type Words = Parameters<ChatHost['openSaved']>[2];
type Read = Awaited<ReturnType<SavedChatSource['read']>>;

export function openSavedThrough(mocks: {
  resume?: (chatId: string, provider: Read['provider'], point: Read['point'], saved: Read['saved'], ownWords: string | null) => Promise<void>;
  resumeWith?: (chatId: string, provider: Read['provider'], point: Read['point'], saved: Read['saved'], words: Words) => Promise<unknown>;
}): ChatHost['openSaved'] {
  return async (chatId, source, words) => {
    const { provider, point, saved } = await source.read();
    if (source.still?.() === false) throw new Error('This chat was closed.');
    if (words !== null && !('alone' in words)) return (await mocks.resumeWith!(chatId, provider, point, saved, words)) as Submitted;
    await mocks.resume!(chatId, provider, point, saved, words?.alone ?? null);
    return { outcome: 'sent' };
  };
}
