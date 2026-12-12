// @vitest-environment node
// Undo of a forget makes the memory again as it was (spec M4.1: same text and metadata): who saved
// it, who changed it last and when, and whether a person kept it. Never "saved by you, now".
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_NAME, readMemory, readMemoryHistory, type MemoryEditor } from '../memory-model.js';
import { keepMemory } from '../memory-manage.js';
import { newMemoryConfig } from '../memory-seal.js';
import { forgetMemories, listMemories, MemoryError, saveMemory, undoMemoryChange } from '../memory-store.js';
import { agentTeamMemory, anyRole, makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude', person: 'Sam' };

afterEach(removeVaults);

const refused = (fn: () => unknown): MemoryError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof MemoryError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
};

describe('Undo of a forget', () => {
  it('brings back who saved it, who changed it last and when, and that it still waits for review', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const savedAt = clock.now;
    const id = agentTeamMemory(lab, 'Deploys on Fridays', claude, savedAt);
    const before = readMemory(lab.vault.getEntryMeta(id).config)!;
    clock.tick();
    const [forgotten] = forgetMemories(ports, { ids: [id] }, { kind: 'agent', name: 'Codex' });
    clock.tick();

    undoMemoryChange(ports, anyRole, forgotten);

    const [entry] = lab.vault.listEntries();
    expect(entry).toMatchObject({ name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [] });
    expect(readMemory(entry.config)).toEqual(before);
    expect('reviewed_at' in forgotten).toBe(false);
    expect('reviewed_at' in readMemory(entry.config)!).toBe(false);
    expect(readMemoryHistory(entry.config).map((r) => [r.at, r.author])).toEqual([[savedAt, claude]]);
    expect(listMemories(ports, {}).memories).toMatchObject([{ text: 'Deploys on Fridays', waiting_for_review: true }]);
  });

  it('keeps a memory a person kept as kept, with the time they kept it', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const id = agentTeamMemory(lab, 'Deploys on Fridays', claude, clock.now);
    clock.tick();
    keepMemory(ports, anyRole, { vaultId: lab.id, memoryId: id });
    const kept = readMemory(lab.vault.getEntryMeta(id).config)!;
    clock.tick();
    const [forgotten] = forgetMemories(ports, { ids: [id] }, claude);
    clock.tick();

    undoMemoryChange(ports, anyRole, forgotten);

    expect(readMemory(lab.vault.listEntries()[0].config)).toEqual(kept);
    expect(listMemories(ports, {}).memories).toMatchObject([{ waiting_for_review: false }]);
  });

  it('works from a note saved before notes held the last change: kept, by its author, now', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const id = agentTeamMemory(lab, 'Deploys on Fridays', claude, clock.now);
    const [forgotten] = forgetMemories(ports, { ids: [id] }, claude);
    const { last_editor: _gone, reviewed_at: _too, ...older } = forgotten;
    clock.tick();

    undoMemoryChange(ports, anyRole, older);

    expect(readMemory(lab.vault.listEntries()[0].config)).toEqual({ v: 1, about: 'vault', author: claude, last_editor: { ...claude, at: clock.now }, reviewed_at: clock.now });
    expect(listMemories(ports, {}).memories).toMatchObject([{ text: 'Deploys on Fridays', waiting_for_review: false }]);
  });

  it('refuses a memory whose text held a plaintext secret, which the note does not keep', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const id = crypto.randomUUID();
    const config = newMemoryConfig(home.vault, { text: 'Old Wi-Fi: !!hunter22-lab!!', about: 'you', editor: { kind: 'user', device: 'ios' }, at: '2026-12-01T10:00:00.000Z', kept: true });
    home.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });
    const [forgotten] = forgetMemories(ports, { ids: [id] }, claude);

    const problem = refused(() => undoMemoryChange(ports, anyRole, forgotten));

    expect(problem).toMatchObject({ code: 'SECRET_GONE', message: expect.stringContaining('a secret in plain text') });
    expect(home.vault.listEntries()).toEqual([]);
  });
});
