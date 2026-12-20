// @vitest-environment node
// The Home card's memory rows and Undo: which memories show, in what order, who is named, and what
// Undo says when it cannot go ahead.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { recentAgentMemories, undoHomeMemory } from '../memory-home.js';
import { MEMORY_NAME, type MemoryEditor } from '../memory-model.js';
import { newMemoryConfig } from '../memory-seal.js';
import { MemoryError, saveMemory } from '../memory-store.js';
import { anyRole, agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude' };
const person: MemoryEditor = { kind: 'user', device: 'desktop' };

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

function write(v: TestVault, text: string, editor: MemoryEditor, at: string): string {
  const id = crypto.randomUUID();
  const config = newMemoryConfig(v.vault, id, { text, about: 'vault', editor, at, kept: true });
  v.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });
  return id;
}

describe('the rows of the Home card', () => {
  it('list the newest change first across vaults, whatever order they were written in', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const ports = portsOf([personal, second]);
    for (const [v, t] of [[personal, 3], [second, 1], [personal, 5], [second, 2], [second, 4]] as const) write(v, `at ${t}`, claude, `2026-12-12T10:00:0${t}.000Z`);

    expect(recentAgentMemories(ports, 10).map((m) => m.text)).toEqual(['at 5', 'at 4', 'at 3', 'at 2', 'at 1']);
  });

  it('leave out a memory a person changed after the agent, in a vault that is open', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    write(personal, 'An agent wrote this', claude, '2026-12-12T10:00:01.000Z');
    write(personal, 'A person wrote this', person, '2026-12-12T10:00:02.000Z');

    expect(recentAgentMemories(ports, 10).map((m) => m.text)).toEqual(['An agent wrote this']);
  });

  it('name an agent that has no name, and name a person only in a team vault that has one', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const ports = portsOf([personal, lab]);
    write(personal, 'Personal, with a person on record', { kind: 'agent', person: 'Chris' }, '2026-12-12T10:00:01.000Z');
    write(lab, 'Team, with a person', { kind: 'agent', name: 'Claude', person: 'Chris' }, '2026-12-12T10:00:02.000Z');
    write(lab, 'Team, with none', claude, '2026-12-12T10:00:03.000Z');

    const rows = Object.fromEntries(recentAgentMemories(ports, 10).map((m) => [m.text, m]));

    expect(rows['Personal, with a person on record']).toMatchObject({ agent: 'An agent' });
    expect(rows['Personal, with a person on record']).not.toHaveProperty('person');
    expect(rows['Team, with a person']).toMatchObject({ person: 'Chris' });
    expect(rows['Team, with none']).not.toHaveProperty('person');
  });
});

describe('Undo from the Home card', () => {
  it('says which vault is not open or locked, that the memory is gone, and that an agent did not write it last', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const at = '2026-12-12T10:00:00.000Z';
    const mine = write(personal, 'A person wrote this', person, at);
    const theirs = write(personal, 'An agent wrote this', claude, at);

    expect(refused(() => undoHomeMemory(ports, anyRole, { vaultId: 'elsewhere', memoryId: theirs, at }))).toMatchObject({ code: 'VAULT_NOT_OPEN', message: 'That vault is not open. Open it to undo this.' });
    expect(refused(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: 'nope', at }))).toMatchObject({ code: 'NOT_FOUND', message: 'This memory is gone already.' });
    expect(refused(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: mine, at }))).toMatchObject({ code: 'NOT_AGENT', message: 'An agent did not write this memory last, so there is nothing to undo here.' });
    expect(refused(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: theirs, at: '2026-12-12T09:00:00.000Z' }))).toMatchObject({ code: 'CHANGED_SINCE', message: expect.stringContaining('Change it in Settings, Memory instead.') });
    personal.locked = true;
    expect(refused(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: theirs, at }))).toMatchObject({ code: 'VAULT_LOCKED', message: 'The vault "Personal" is locked. Unlock it to undo this.' });
  });

  it('says an earlier text no key opens cannot be given back, and changes nothing', () => {
    const personal = makeVault('Personal');
    const other = makeVault('Other');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'I like long answers', about: 'you', replaces: [saved.id] }, claude);
    const sealedElsewhere = other.vault.sealText('I like short answers', saved.id);
    const entry = personal.vault.getEntryMeta(saved.id);
    const history = (entry.config.memory_history as { text: string }[]).map((r, i) => (i === 0 ? { ...r, text: sealedElsewhere } : r));
    personal.vault.updateEntry(saved.id, { config: { ...entry.config, memory_history: history } });
    const [row] = recentAgentMemories(ports, 10);

    const problem = refused(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: row.id, at: row.at }));

    expect(problem).toMatchObject({ code: 'UNREADABLE', message: 'The earlier text of this memory cannot be opened, so Undo cannot give it back.' });
    expect(recentAgentMemories(ports, 10).map((m) => m.text)).toEqual(['I like long answers']);
  });

  it('deletes a team memory an agent saved, like any new one', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock);
    const id = agentTeamMemory(lab, 'Deploys on Fridays', claude, clock.now);

    undoHomeMemory(ports, anyRole, { vaultId: lab.id, memoryId: id, at: clock.now });

    expect(lab.vault.listEntries()).toEqual([]);
  });
});
