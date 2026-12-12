// @vitest-environment node
// The rules of saving, listing and undoing a memory that the first tests leave open: one id to
// edit, what a repeat save answers, what waits for review, which vaults are skipped, and what
// Undo refuses and brings back.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_NAME, readMemory, type MemoryChange, type MemoryEditor } from '../memory-model.js';
import { newMemoryConfig } from '../memory-seal.js';
import { chatMemories, forgetMemories, listMemories, MemoryError, memoryEntriesOf, saveMemory, undoMemoryChange } from '../memory-store.js';
import { agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude' };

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

describe('saving a memory', () => {
  it('edits one memory: two ids in replaces are refused and nothing is saved', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const a = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const b = saveMemory(ports, { text: 'I use fish', about: 'you' }, claude);

    const problem = refused(() => saveMemory(ports, { text: 'I use bash', about: 'you', replaces: [a.id, b.id] }, claude));

    expect(problem.code).toBe('INVALID_ARGUMENT');
    expect(problem.message).toContain('replaces takes one memory id');
    expect(listMemories(ports, {}).memories.map((m) => m.text).sort()).toEqual(['I use fish', 'I use zsh']);
  });

  it('answers a repeat save with no change, and keeps saying a team memory waits for review', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock, { team: { [lab.id]: 'allowed' } });
    const mine = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const team = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault', vault: 'Lab' }, claude);

    const again = saveMemory(ports, { text: 'I use zsh', about: 'you', replaces: [mine.id] }, claude);
    const teamAgain = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault', vault: 'Lab', replaces: [team.id] }, claude);

    expect(again).toMatchObject({ id: mine.id, status: 'saved', change: null });
    expect(teamAgain).toMatchObject({ id: team.id, status: 'waiting_for_review', change: null });
  });

  it('changes what a memory is about with the same text, and says nothing changed', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'you' }, claude);

    const again = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault', replaces: [saved.id] }, claude);

    expect(again).toMatchObject({ id: saved.id, about: 'vault', status: 'saved', change: null });
    expect(listMemories(ports, {}).memories.map((m) => m.about)).toEqual(['vault']);
  });

  it('marks an agent\'s change of a team memory as waiting for review, in the note too', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const team = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault', vault: 'Lab' }, claude);
    clock.tick();

    const edited = saveMemory(ports, { text: 'Deploys on Thursdays', about: 'vault', replaces: [team.id] }, claude);

    expect(edited.status).toBe('waiting_for_review');
    expect(edited.change).toMatchObject({ action: 'edited', before: 'Deploys on Fridays', waiting: true });
  });
});

describe('what is listed and loaded', () => {
  it('orders a vault\'s memories newest change first, whatever order they were written in', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const ids = ['10:00:03', '10:00:01', '10:00:02', '10:00:05', '10:00:04'].map((t) => agentTeamMemory(personal, `at ${t}`, claude, `2026-12-12T${t}.000Z`));

    const order = memoryEntriesOf(ports.vaults()[0], false).map(({ entry }) => ids.indexOf(entry.id));

    expect(order).toEqual([3, 4, 0, 2, 1]);
  });

  it('lists a locked vault of the chat\'s reach as skipped, and reads nothing from it', () => {
    const personal = makeVault('Personal');
    const parked = makeVault('Parked');
    saveMemory(portsOf([parked]), { text: 'I use zsh', about: 'you' }, claude);
    parked.locked = true;

    const list = listMemories(portsOf([personal, parked], tickingClock(), { home: personal }), {});

    expect(list.skipped_vaults).toEqual([{ id: parked.id, name: 'Parked', reason: 'locked' }]);
    expect(list.memories).toEqual([]);
  });

  it('skips a vault that cannot be read at all, counts it as locked, and still loads the others', () => {
    const personal = makeVault('Personal');
    const broken = makeVault('Broken');
    const ports = portsOf([personal, broken], tickingClock(), { home: personal });
    saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    broken.vault.listEntries = () => {
      throw new Error('file damaged');
    };

    const loaded = chatMemories(ports);

    expect(loaded).toMatchObject({ count: 1, locked: 1 });
    expect(loaded.vaults.map((v) => v.vault.name)).toEqual(['Personal']);
  });
});

describe('Undo of a note', () => {
  const edit = (id: string, vault: { id: string; name: string }, at: string, before = 'old'): MemoryChange => ({ action: 'edited', vault, memory_id: id, text: 'new', at, before });

  it('says which vault is not open or locked, that the memory is gone, and that it changed since', () => {
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const change = saved.change!;
    const inPersonal = { id: personal.id, name: 'Personal' };

    expect(refused(() => undoMemoryChange(ports, { ...change, vault: { id: 'elsewhere', name: 'Elsewhere' } }))).toMatchObject({ code: 'VAULT_NOT_OPEN', message: 'The vault "Elsewhere" is not open. Open it to undo this.' });
    expect(refused(() => undoMemoryChange(ports, edit('missing', inPersonal, clock.now)))).toMatchObject({ code: 'NOT_FOUND', message: 'This memory is gone already.' });
    expect(refused(() => undoMemoryChange(ports, edit(saved.id, inPersonal, '2026-12-12T09:00:00.000Z')))).toMatchObject({ code: 'CHANGED_SINCE', message: expect.stringContaining('Change it in Settings, Memory instead.') });
    personal.locked = true;
    expect(refused(() => undoMemoryChange(ports, change))).toMatchObject({ code: 'VAULT_LOCKED', message: 'The vault "Personal" is locked. Unlock it to undo this.' });
  });

  it('cannot bring back a memory whose secret went with it', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!!', about: 'you' }, claude);
    const [forgotten] = forgetMemories(ports, { ids: [saved.id] }, claude);

    const problem = refused(() => undoMemoryChange(ports, forgotten));

    expect(problem.code).toBe('SECRET_GONE');
    expect(problem.message).toContain('Save it again.');
    expect(listMemories(ports, {}).memories).toEqual([]);
  });

  it('brings a forgotten memory back when its secret is still there', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!!', about: 'you' }, claude);
    const secretId = personal.vault.listEntries().find((e) => e.entry_type === 'credential')!.id;
    const [forgotten] = forgetMemories(ports, { ids: [saved.id] }, claude);
    personal.vault.createEntry({ id: secretId, name: 'Lab Wi-Fi', entry_type: 'credential', password: 'hunter22-lab' });

    undoMemoryChange(ports, forgotten);

    expect(listMemories(ports, {}).memories.map((m) => m.text)).toEqual([`Lab Wi-Fi: {{secret:${secretId}|${personal.vault.getEntryMeta(secretId).name}}}`]);
  });

  it('brings a forgotten team memory back kept, by the user, with its first author and no tags', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const id = agentTeamMemory(lab, 'Deploys on Fridays', claude, clock.now);
    const [forgotten] = forgetMemories(ports, { ids: [id] }, claude);
    clock.tick();

    undoMemoryChange(ports, forgotten);

    const [entry] = lab.vault.listEntries();
    expect(entry).toMatchObject({ name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [] });
    expect(readMemory(entry.config)).toMatchObject({ author: claude, last_editor: { kind: 'user', device: 'desktop', at: clock.now }, reviewed_at: clock.now });
    expect(listMemories(ports, {}).memories.map((m) => m.waiting_for_review)).toEqual([false]);
  });

  it('puts the earlier text back as a kept revision by the user', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
    const team = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault', vault: 'Lab' }, claude);
    clock.tick();
    const edited = saveMemory(ports, { text: 'Deploys on Thursdays', about: 'vault', replaces: [team.id] }, claude);
    clock.tick();

    undoMemoryChange(ports, edited.change!);

    const [listed] = listMemories(ports, {}).memories;
    expect(listed).toMatchObject({ text: 'Deploys on Fridays', waiting_for_review: false });
    expect(readMemory(lab.vault.getEntryMeta(team.id).config)!.last_editor).toMatchObject({ kind: 'user' });
  });
});

describe('a memory text opened by one key only', () => {
  it('leaves a memory no key opens out of the list and counts it', () => {
    const personal = makeVault('Personal');
    const other = makeVault('Other');
    const id = crypto.randomUUID();
    const config = newMemoryConfig(other.vault, { text: 'Sealed elsewhere', about: 'you', editor: claude, at: '2026-12-12T10:00:00.000Z', kept: true });
    personal.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });

    const list = listMemories(portsOf([personal]), {});

    expect(list).toMatchObject({ memories: [], unreadable: 1 });
  });
});
