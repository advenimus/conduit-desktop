// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RemoteChatNotFound } from '../remote-chats.js';
import { linkWorld } from './host-link-world.js';

describe("a paired phone's chat actions: Continue, marks, Switch back, search and memory answers", () => {
  it('hands each to the chats, answers with its result, and logs it under its own name with its chat', async () => {
    const w = linkWorld();
    w.chats.search.mockResolvedValueOnce([{ chatId: 'c2', snippet: '…the backups ran…' }]);
    await w.connect();
    expect(await w.ask('chat.continue', { chatId: 'c1' }, 'a')).toEqual([{ v: 1, re: 'a', ok: true, result: {} }]);
    expect(w.chats.continue).toHaveBeenCalledWith('c1');
    expect(await w.ask('chat.mark', { chatId: 'c1', name: 'Backups', pinned: true }, 'b')).toEqual([{ v: 1, re: 'b', ok: true, result: {} }]);
    expect(w.chats.mark).toHaveBeenCalledWith('c1', { name: 'Backups', pinned: true });
    expect(await w.ask('chat.switch_back', { chatId: 'c1', part: 'p1' }, 'c')).toEqual([{ v: 1, re: 'c', ok: true, result: {} }]);
    expect(w.chats.switchBack).toHaveBeenCalledWith('c1', 'p1');
    expect(await w.ask('chats.search', { query: 'backups' }, 'd')).toEqual([{ v: 1, re: 'd', ok: true, result: { hits: [{ chatId: 'c2', snippet: '…the backups ran…' }] } }]);
    expect(w.chats.search).toHaveBeenCalledWith('backups');
    expect(await w.ask('memory.undo', { chatId: 'c1', noteId: 'n1' }, 'e')).toEqual([{ v: 1, re: 'e', ok: true, result: {} }]);
    expect(w.chats.memoryUndo).toHaveBeenCalledWith('c1', 'n1');
    expect(await w.ask('memory.keep', { chatId: 'c1', noteId: 'n2' }, 'f')).toEqual([{ v: 1, re: 'f', ok: true, result: {} }]);
    expect(w.chats.memoryKeep).toHaveBeenCalledWith('c1', 'n2');
    expect(await w.ask('memory.offer_decline', { chatId: 'c1', offerId: 'o1' }, 'g')).toEqual([{ v: 1, re: 'g', ok: true, result: {} }]);
    expect(w.chats.declineMemoryOffer).toHaveBeenCalledWith('c1', 'o1');
    expect(w.logged.map((e) => [e.request, e.chatId, e.result])).toEqual([
      ['chat.continue', 'c1', 'ran'],
      ['chat.mark', 'c1', 'ran'],
      ['chat.switch_back', 'c1', 'ran'],
      ['chats.search', null, 'ran'],
      ['memory.undo', 'c1', 'ran'],
      ['memory.keep', 'c1', 'ran'],
      ['memory.offer_decline', 'c1', 'ran'],
    ]);
  });

  it('acts once on each change sent again under the same id, and answers it the same', async () => {
    const w = linkWorld();
    await w.connect();
    const changes = [
      ['chat.continue', { chatId: 'c1' }],
      ['chat.mark', { chatId: 'c1', archived: true }],
      ['chat.switch_back', { chatId: 'c1', part: 'p1' }],
      ['memory.undo', { chatId: 'c1', noteId: 'n1' }],
      ['memory.keep', { chatId: 'c1', noteId: 'n1' }],
      ['memory.offer_decline', { chatId: 'c1', offerId: 'o1' }],
    ] as const;
    for (const [t, args] of changes) {
      const first = await w.ask(t, args, `once-${t}`);
      expect(await w.ask(t, args, `once-${t}`)).toEqual(first);
    }
    for (const fn of [w.chats.continue, w.chats.mark, w.chats.switchBack, w.chats.memoryUndo, w.chats.memoryKeep, w.chats.declineMemoryOffer]) {
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });

  it("passes on the chat's own refusal, and a chat of another account as not found", async () => {
    const w = linkWorld();
    w.chats.continue.mockRejectedValueOnce(new Error('This chat cannot continue. Start a new chat to carry on.'));
    w.chats.memoryUndo.mockRejectedValueOnce(new RemoteChatNotFound());
    await w.connect();
    expect(await w.ask('chat.continue', { chatId: 'c1' }, 'a')).toEqual([
      { v: 1, re: 'a', ok: false, error: { code: 'failed', message: 'This chat cannot continue. Start a new chat to carry on.' } },
    ]);
    expect(await w.ask('memory.undo', { chatId: 'theirs', noteId: 'n1' }, 'b')).toEqual([{ v: 1, re: 'b', ok: false, error: { code: 'not_found', message: 'This chat was not found.' } }]);
  });

  it('asks the providers to be checked again only when the phone says so', async () => {
    const w = linkWorld();
    w.chats.info.mockResolvedValue({});
    await w.connect();
    await w.ask('host.info');
    await w.ask('host.info', { recheck: true });
    expect(w.chats.info.mock.calls).toEqual([[false], [true]]);
  });
});
