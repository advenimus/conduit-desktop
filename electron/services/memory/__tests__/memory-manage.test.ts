// @vitest-environment node
// Settings, Memory: the user's own edit, delete and move of a memory.
import { afterEach, describe, expect, it } from 'vitest';
import { deleteMemory, editMemory, moveMemory } from '../memory-manage.js';
import { memoryOverview, type VaultRoles } from '../memory-overview.js';
import { readMemory, readMemoryHistory, readSealedText } from '../memory-model.js';
import { resealedMemoryConfig } from '../memory-seal.js';
import { listMemories, MemoryError, saveMemory } from '../memory-store.js';
import { agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const editorEverywhere: VaultRoles = () => 'editor';
const viewerOfTeams: VaultRoles = (v) => (v.kind === 'team' ? 'viewer' : null);

afterEach(removeVaults);

const memoriesIn = (v: TestVault) => v.vault.listEntries().filter((e) => readMemory(e.config) !== null);
const textsIn = (v: TestVault) => memoriesIn(v).map((e) => v.vault.openText(readSealedText(e.config)!, e.id));
const refused = (fn: () => unknown): MemoryError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof MemoryError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
};

describe('editing a memory in Settings', () => {
  it('changes the memory in the vault the page named, also when another open vault holds the same id', () => {
    const personal = makeVault('Personal');
    const copy = makeVault('Personal copy');
    const ports = portsOf([personal, copy]);
    const saved = saveMemory(ports, { text: 'I like long answers', about: 'you' }, claude);
    const original = personal.vault.getEntryMeta(saved.id);
    copy.vault.createEntry({ id: saved.id, name: original.name, entry_type: 'document', notes: null, tags: [], config: resealedMemoryConfig({ id: saved.id, config: original.config }, personal.vault, copy.vault)! });

    editMemory(ports, editorEverywhere, { vaultId: copy.id, memoryId: saved.id, text: 'I like short answers' });

    expect(textsIn(copy)).toEqual(['I like short answers']);
    expect(textsIn(personal)).toEqual(['I like long answers']);
  });

  it('writes the user\'s revision: the new text is current and the agent\'s text stays in the history', () => {
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    const saved = saveMemory(ports, { text: 'I like long answers', about: 'you' }, claude);
    clock.tick();

    editMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, text: 'I like short answers' });

    const [entry] = memoriesIn(personal);
    expect(personal.vault.openText(readSealedText(entry.config)!, entry.id)).toBe('I like short answers');
    expect(readMemory(entry.config)!.last_editor).toEqual({ kind: 'user', device: 'desktop', at: '2026-12-12T10:00:01.000Z' });
    expect(readMemoryHistory(entry.config).map((r) => [r.author.kind, personal.vault.openText(r.text, entry.id)])).toEqual([
      ['agent', 'I like long answers'],
      ['user', 'I like short answers'],
    ]);
  });

  it('keeps an agent\'s team memory once a person edits it, so it no longer waits for review', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock);
    const id = agentTeamMemory(lab, 'Deploys happen on Thursdays', claude, clock.now);
    clock.tick();

    editMemory(ports, editorEverywhere, { vaultId: lab.id, memoryId: id, text: 'Deploys happen on Fridays' });

    const [group] = memoryOverview(ports, editorEverywhere).vaults;
    expect(group.memories.map((m) => [m.text, m.waitingForReview])).toEqual([['Deploys happen on Fridays', false]]);
  });

  it('refuses a team viewer, a locked vault and a text that is not one short line', () => {
    const lab = makeVault('Lab', 'team');
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock);
    const inLab = agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);
    const mine = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);

    expect(refused(() => editMemory(ports, viewerOfTeams, { vaultId: lab.id, memoryId: inLab, text: 'Changed' })).code).toBe('READ_ONLY');
    expect(refused(() => editMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: mine.id, text: 'two\nlines' })).code).toBe('INVALID_ARGUMENT');
    personal.locked = true;
    expect(refused(() => editMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: mine.id, text: 'Changed' })).code).toBe('VAULT_LOCKED');
    expect(textsIn(lab)).toEqual(['Deploys happen on Fridays']);
  });

  it('refuses a text that holds a saved password in plain text', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'The lab Wi-Fi password is in the vault: !!hunter22-lab!!', about: 'you' }, claude);

    const problem = refused(() => editMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, text: 'The lab Wi-Fi password is hunter22-lab' }));

    expect(problem.code).toBe('SECRET_IN_MEMORY');
  });
});

describe('deleting a memory in Settings', () => {
  it('removes the memory and the secrets it owns', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!!', about: 'you' }, claude);
    expect(personal.vault.listEntries().filter((e) => e.entry_type === 'credential')).toHaveLength(1);

    deleteMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id });

    expect(personal.vault.listEntries()).toEqual([]);
  });

  it('refuses a team viewer', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const id = agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);

    expect(refused(() => deleteMemory(portsOf([lab], clock), viewerOfTeams, { vaultId: lab.id, memoryId: id })).code).toBe('READ_ONLY');
    expect(memoriesIn(lab)).toHaveLength(1);
  });

  it('says so when the memory is gone already', () => {
    const personal = makeVault('Personal');
    expect(refused(() => deleteMemory(portsOf([personal]), editorEverywhere, { vaultId: personal.id, memoryId: 'nope' })).code).toBe('NOT_FOUND');
  });
});

describe('moving a memory to another vault', () => {
  it('recreates it in the target sealed with the target\'s key and removes it from the source', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock);
    const saved = saveMemory(ports, { text: 'Deploys happen on Fridays', about: 'vault', vault: 'Personal' }, claude);
    clock.tick();

    const moved = moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: lab.id });

    expect(memoriesIn(personal)).toEqual([]);
    const [entry] = memoriesIn(lab);
    expect(entry.id).toBe(moved.id);
    expect(entry.id).not.toBe(saved.id);
    const sealed = readSealedText(entry.config)!;
    expect(lab.vault.openText(sealed, entry.id)).toBe('Deploys happen on Fridays');
    expect(() => personal.vault.openText(sealed, entry.id)).toThrow();
    expect(JSON.stringify(entry.config)).not.toContain('Fridays');
    expect(readMemory(entry.config)!.author).toEqual(claude);
    expect(readMemory(entry.config)!.last_editor).toEqual({ ...claude, at: '2026-12-12T10:00:00.000Z' });
  });

  it('keeps the account\'s name on who saved it only in a team vault', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const ports = portsOf([personal, lab], undefined, { team: { [lab.id]: 'allowed' }, person: 'Chris' });
    const team = saveMemory(ports, { text: 'Deploys happen on Fridays', about: 'vault', vault: 'Lab' }, claude);
    const mine = saveMemory(ports, { text: 'Tickets go to the ops queue', about: 'vault', vault: 'Personal' }, claude);

    const home = moveMemory(ports, editorEverywhere, { vaultId: lab.id, memoryId: team.id, targetVaultId: personal.id });
    const away = moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: mine.id, targetVaultId: lab.id });

    const metaOf = (v: TestVault, id: string) => readMemory(v.vault.getEntryMeta(id).config)!;
    expect([metaOf(personal, home.id).author, metaOf(personal, home.id).last_editor.person]).toEqual([claude, undefined]);
    expect([metaOf(lab, away.id).author, metaOf(lab, away.id).last_editor.person]).toEqual([{ ...claude, person: 'Chris' }, 'Chris']);
  });

  it('moves the memory\'s secrets with it under new ids and rewrites the refs', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const ports = portsOf([personal, second]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!!', about: 'vault', vault: 'Personal' }, claude);
    const oldSecret = personal.vault.listEntries().find((e) => e.entry_type === 'credential')!;

    const moved = moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: second.id });

    expect(personal.vault.listEntries()).toEqual([]);
    const newSecret = second.vault.listEntries().find((e) => e.entry_type === 'credential')!;
    expect(newSecret.id).not.toBe(oldSecret.id);
    expect(newSecret.parent_entry_id).toBe(moved.id);
    expect(second.vault.getEntry(newSecret.id).password).toBe('hunter22-lab');
    const [memory] = listMemories(portsOf([second]), {}).memories;
    expect(memory.text).toBe(`Lab Wi-Fi: {{secret:${newSecret.id}|${oldSecret.name}}}`);
    expect(memory.text).not.toContain(oldSecret.id);
  });

  it('makes a memory about its new vault, and keeps "about you" only when it lands in the memory home', () => {
    const oldHome = makeVault('Old home');
    const newHome = makeVault('New home');
    const other = makeVault('Other');
    const clock = tickingClock();
    const vaults = [oldHome, newHome, other];
    const saved = saveMemory(portsOf(vaults, clock, { home: oldHome }), { text: 'I like short answers', about: 'you' }, claude);
    const ports = portsOf(vaults, clock, { home: newHome });

    const inOther = moveMemory(ports, editorEverywhere, { vaultId: oldHome.id, memoryId: saved.id, targetVaultId: other.id });
    const home = moveMemory(ports, editorEverywhere, { vaultId: other.id, memoryId: inOther.id, targetVaultId: newHome.id });

    expect(readMemory(memoriesIn(newHome).find((e) => e.id === home.id)!.config)!.about).toBe('vault');
    const fresh = saveMemory(portsOf(vaults, clock, { home: oldHome }), { text: 'I like tea', about: 'you' }, claude);
    const kept = moveMemory(ports, editorEverywhere, { vaultId: oldHome.id, memoryId: fresh.id, targetVaultId: newHome.id });
    expect(readMemory(memoriesIn(newHome).find((e) => e.id === kept.id)!.config)!.about).toBe('you');
  });

  it('refuses a target the user cannot write, a locked one, the same vault and an unknown one, and leaves the memory', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const parked = makeVault('Parked');
    const ports = portsOf([personal, lab, parked]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    parked.locked = true;
    const move = (targetVaultId: string, roles: VaultRoles = editorEverywhere) =>
      refused(() => moveMemory(ports, roles, { vaultId: personal.id, memoryId: saved.id, targetVaultId })).code;

    expect(move(lab.id, viewerOfTeams)).toBe('READ_ONLY');
    expect(move(lab.id, () => null)).toBe('READ_ONLY');
    expect(move(parked.id)).toBe('VAULT_LOCKED');
    expect(move(personal.id)).toBe('INVALID_ARGUMENT');
    expect(move('missing')).toBe('VAULT_NOT_OPEN');
    expect(textsIn(personal)).toEqual(['I like short answers']);
    expect(memoriesIn(lab)).toEqual([]);
  });

  it('refuses to move out of a vault the user can only read', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const id = agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);

    const problem = refused(() => moveMemory(portsOf([personal, lab], clock), viewerOfTeams, { vaultId: lab.id, memoryId: id, targetVaultId: personal.id }));

    expect(problem.code).toBe('READ_ONLY');
    expect(memoriesIn(lab)).toHaveLength(1);
  });

  it('refuses a memory that points at another entry of its vault, which could not resolve in the target', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const ports = portsOf([personal, second]);
    const server = personal.vault.createEntry({ name: 'Server', entry_type: 'credential', password: 'pw' });
    const saved = saveMemory(ports, { text: `Use {{cred:${server.id}.password}} for the lab`, about: 'vault', vault: 'Personal' }, claude);

    const problem = refused(() => moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: second.id }));

    expect(problem.code).toBe('REF_CANNOT_MOVE');
    expect(memoriesIn(personal)).toHaveLength(1);
    expect(memoriesIn(second)).toEqual([]);
  });

  it('leaves the target as it was when the move fails part way', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const ports = portsOf([personal, second]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!!', about: 'vault', vault: 'Personal' }, claude);
    const original = second.vault.createEntry.bind(second.vault);
    let calls = 0;
    second.vault.createEntry = ((input: Parameters<typeof original>[0]) => {
      if (++calls === 2) throw new Error('disk full');
      return original(input);
    }) as typeof original;

    expect(() => moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: second.id })).toThrow('disk full');

    expect(second.vault.listEntries()).toEqual([]);
    expect(textsIn(personal)).toHaveLength(1);
  });
});
