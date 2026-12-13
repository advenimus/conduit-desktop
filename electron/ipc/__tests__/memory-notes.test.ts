// @vitest-environment node
// Undo on a chat's memory note: the user's own action, read from the saved chat, so it works after a restart.
import { afterEach, describe, expect, it } from 'vitest';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import { keepMemory } from '../../services/memory/memory-manage.js';
import { chatMemories, forgetMemories, saveMemory } from '../../services/memory/memory-store.js';
import { isMemoryEntry } from '../../services/memory/memory-model.js';
import { makeVault, portsOf, removeVaults } from '../../services/memory/__tests__/memory-vaults.js';
import { keepMemoryNote, registerMemoryNoteHandlers, undoMemoryNote, type MemoryNoteDeps } from '../memory-notes.js';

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
    roles: async () => () => 'editor',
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

  it('brings a forgotten memory back once when Undo is clicked twice before the first finishes', async () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, { kind: 'agent', name: 'Claude' });
    const [forgotten] = forgetMemories(ports, { ids: [home.vault.listEntries()[0]!.id] }, { kind: 'agent', name: 'Claude' });
    const { deps } = setUp();
    const events: ChatEvent[] = [{ type: 'memory_changed', id: 'note-3', change: forgotten! }];
    // The saved chat gets the undone mark only after both clicks have read it.
    const slow: MemoryNoteDeps = {
      ...deps,
      saved: { read: async () => ({ header: { chatId: CHAT, provider: 'claude', ownerId: 'me', createdAt: 0 }, events, skipped: 0 }) },
      ports: () => ports,
      note: () => undefined,
    };
    const claims = new Set<string>();

    const results = await Promise.allSettled([undoMemoryNote(slow, { chatId: CHAT, noteId: 'note-3' }, claims), undoMemoryNote(slow, { chatId: CHAT, noteId: 'note-3' }, claims)]);

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(home.vault.listEntries().filter(isMemoryEntry)).toHaveLength(1);
  });

  it('brings a forgotten memory back once when the window and a paired phone click Undo together, sharing one set of claims', async () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, { kind: 'agent', name: 'Claude' });
    const [forgotten] = forgetMemories(ports, { ids: [home.vault.listEntries()[0]!.id] }, { kind: 'agent', name: 'Claude' });
    const { deps } = setUp();
    const events: ChatEvent[] = [{ type: 'memory_changed', id: 'note-4', change: forgotten! }];
    const both: MemoryNoteDeps = {
      ...deps,
      saved: { read: async () => ({ header: { chatId: CHAT, provider: 'claude', ownerId: 'me', createdAt: 0 }, events, skipped: 0 }) },
      ports: () => ports,
      note: () => undefined,
    };
    const claims = new Set<string>();
    const handlers = new Map<string, (event: unknown, raw: unknown) => unknown>();
    registerMemoryNoteHandlers(() => both, { handle: (channel, listener) => void handlers.set(channel, listener) }, claims);
    const results = await Promise.allSettled([
      handlers.get('memory_undo')!(null, { chatId: CHAT, noteId: 'note-4' }) as Promise<void>,
      undoMemoryNote(both, { chatId: CHAT, noteId: 'note-4' }, claims),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(home.vault.listEntries().filter(isMemoryEntry)).toHaveLength(1);
  });

  it('follows the vault role: a team viewer cannot undo, and the note stays as it was', async () => {
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([team], undefined, { team: { [team.id]: 'allowed' }, home: null });
    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault' }, { kind: 'agent', name: 'Claude' });
    const { deps, events, told } = setUp();
    events.push({ type: 'memory_changed', id: 'note-2', change: saved.change! });

    await expect(undoMemoryNote({ ...deps, ports: () => ports, roles: async () => () => 'viewer' }, { chatId: CHAT, noteId: 'note-2' })).rejects.toThrow(/only read/);

    expect(team.vault.getEntryMeta(saved.id).id).toBe(saved.id);
    expect(told).toEqual([]);
  });
});

describe('Keep on a memory note', () => {
  function waiting() {
    const home = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');
    const clock = { now: '2026-12-12T10:00:00.000Z' };
    const ports = portsOf([home, team], clock, { team: { [team.id]: 'allowed' }, person: 'Chris' });
    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, { kind: 'agent', name: 'Claude' });
    const events: ChatEvent[] = [{ type: 'memory_changed', id: 'note-1', change: saved.change! }];
    const told: { chatId: string; event: ChatEvent }[] = [];
    const deps: MemoryNoteDeps = {
      saved: { read: async (chatId, viewer) => (chatId === CHAT && viewer === 'me' ? { header: { chatId, provider: 'claude', ownerId: 'me', createdAt: 0 }, events, skipped: 0 } : null) },
      viewerId: () => 'me',
      ports: () => ports,
      roles: async () => () => 'editor',
      note: (chatId, event) => void told.push({ chatId, event }),
    };
    return { team, ports, clock, saved, events, told, deps };
  }

  it('keeps the memory for the whole team and marks the note kept', async () => {
    const { ports, told, deps } = waiting();
    expect(chatMemories(ports).count).toBe(0);

    await keepMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' });

    expect(chatMemories(ports).count).toBe(1);
    expect(told).toEqual([{ chatId: CHAT, event: { type: 'memory_kept', id: 'note-1' } }]);
  });

  it('marks the note kept when the memory was kept elsewhere already', async () => {
    const { team, ports, saved, told, deps } = waiting();
    keepMemory(ports, () => 'editor', { vaultId: team.id, memoryId: saved.id });

    await keepMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' });

    expect(told).toEqual([{ chatId: CHAT, event: { type: 'memory_kept', id: 'note-1' } }]);
  });

  it('refuses once the memory changed again, a note kept or undone already, and a viewer', async () => {
    const { team, ports, clock, saved, events, deps } = waiting();
    clock.now = '2026-12-12T10:05:00.000Z';
    saveMemory(ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [saved.id] }, { kind: 'agent', name: 'Claude' });
    await expect(keepMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' })).rejects.toThrow(/changed since this note/);
    expect(chatMemories(ports).count).toBe(0);

    await expect(keepMemoryNote({ ...deps, roles: async () => () => 'viewer' }, { chatId: CHAT, noteId: 'note-1' })).rejects.toThrow(/only read the vault/);
    events.push({ type: 'memory_kept', id: 'note-1' });
    await expect(keepMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' })).rejects.toThrow(/kept already/);
    events.splice(1, 1, { type: 'memory_undone', id: 'note-1' });
    await expect(keepMemoryNote(deps, { chatId: CHAT, noteId: 'note-1' })).rejects.toThrow(/undone/);
    void team;
  });
});
