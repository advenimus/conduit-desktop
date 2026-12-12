// @vitest-environment node
// Undo on a chat's memory note: the user's own action, read from the saved chat, so it works after a restart.
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import { saveMemory } from '../../services/memory/memory-store.js';
import { makeVault, portsOf, removeVaults } from '../../services/memory/__tests__/memory-vaults.js';
import { undoMemoryNote, type MemoryNoteDeps } from '../memory-notes.js';

afterEach(removeVaults);

const CHAT = '11111111-2222-4333-8444-555555555555';

function setUp() {
  const home = makeVault('Personal');
  const ports = portsOf([home]);
  const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, { kind: 'agent', name: 'Claude' });
  const events: ChatEvent[] = [{ type: 'user_message', text: 'remember that I like short answers' }, { type: 'memory_changed', id: 'note-1', change: saved.change! }];
  const told: { chatId: string; event: ChatEvent }[] = [];
  const deps: MemoryNoteDeps = {
    saved: { read: async (chatId, viewer) => (chatId === CHAT && viewer === 'me' ? { header: { chatId, provider: 'claude', ownerId: 'me', createdAt: 0 }, events, skipped: 0 } : null) },
    viewerId: () => 'me',
    ports: () => ports,
    note: (chatId, event) => void told.push({ chatId, event }),
  };
  return { home, saved, events, told, deps };
}

describe('Undo on a memory note', () => {
  it('reverses the change the saved chat recorded, and marks the note undone', async () => {
    const { home, saved, told, deps } = setUp();
    await undoMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' });
    expect(() => home.vault.getEntryMeta(saved.id)).toThrow();
    expect(told).toEqual([{ chatId: CHAT, event: { type: 'memory_undone', id: 'note-1' } }]);
  });

  it('refuses a note that was undone already, or that the chat does not hold', async () => {
    const { events, deps } = setUp();
    events.push({ type: 'memory_undone', id: 'note-1' });
    await expect(undoMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' })).rejects.toThrow(/undone already/);
    await expect(undoMemoryNote(deps, { chatId: CHAT, noteId: 'note-9' })).rejects.toThrow(/not in this chat/);
    await expect(undoMemoryNote({ ...deps, viewerId: () => 'someone-else' }, { chatId: CHAT, noteId: 'note-1' })).rejects.toThrow(/not in this chat/);
  });
});
