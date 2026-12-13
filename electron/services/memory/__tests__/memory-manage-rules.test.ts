// @vitest-environment node
// The rules behind Keep, Undo from review and moving a memory: who may, what each refusal says,
// and what a moved memory is afterwards.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { keepMemory, moveMemory, undoToKept } from '../memory-manage.js';
import { MEMORY_NAME, readMemory, type MemoryEditor } from '../memory-model.js';
import type { VaultRoles } from '../memory-overview.js';
import { newMemoryConfig } from '../memory-seal.js';
import { MemoryError, saveMemory } from '../memory-store.js';
import { agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude' };
const editorEverywhere: VaultRoles = () => 'editor';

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

const metaOf = (v: TestVault, id: string) => readMemory(v.vault.getEntryMeta(id).config)!;

/** Rewrites what a memory records about itself, as a change that arrived through sync could leave it. */
function rewrite(v: TestVault, id: string, change: (config: Record<string, unknown>) => Record<string, unknown>): void {
  v.vault.updateEntry(id, { config: change(v.vault.getEntryMeta(id).config) });
}

function memoryWithText(v: TestVault, text: string, kept = true): string {
  const id = crypto.randomUUID();
  const config = newMemoryConfig(v.vault, id, { text, about: 'vault', editor: claude, at: '2026-12-12T10:00:00.000Z', kept });
  v.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });
  return id;
}

describe('Keep from review', () => {
  it('refuses a memory that waits for nothing', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);

    const problem = refused(() => keepMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id }));

    expect(problem).toMatchObject({ code: 'NOT_WAITING', message: 'This memory is not waiting for review.' });
  });

  it('refuses once the memory changed again after the change the user was shown', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const id = agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);

    const problem = refused(() => keepMemory(portsOf([lab], clock), editorEverywhere, { vaultId: lab.id, memoryId: id, at: '2026-12-12T09:00:00.000Z' }));

    expect(problem.code).toBe('CHANGED_SINCE');
    expect(problem.message).toContain('Keep would keep a change you have not seen');
    expect(metaOf(lab, id).reviewed_at).toBeUndefined();
  });

  it('keeps the change the user was shown, and counts a use', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock);
    const id = agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);

    keepMemory(ports, editorEverywhere, { vaultId: lab.id, memoryId: id, at: clock.now });

    expect(metaOf(lab, id).reviewed_at).toBe(clock.now);
    expect(ports.uses.of(id)).toEqual({ count: 1, at: clock.now });
  });

  it('counts every revision as seen: the newest of the history and the last change, whichever is later', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock);
    const historyLater = agentTeamMemory(lab, 'History is newer', claude, '2026-12-12T10:00:05.000Z');
    rewrite(lab, historyLater, (c) => ({ ...c, memory: { ...(c.memory as object), last_editor: { ...claude, at: '2026-12-12T10:00:01.000Z' } } }));
    const changeLater = agentTeamMemory(lab, 'Change is newer', claude, '2026-12-12T10:00:02.000Z');
    rewrite(lab, changeLater, (c) => ({ ...c, memory: { ...(c.memory as object), last_editor: { ...claude, at: '2026-12-12T10:00:09.000Z' } } }));
    const noHistory = agentTeamMemory(lab, 'No history', claude, '2026-12-12T10:00:03.000Z');
    rewrite(lab, noHistory, (c) => ({ ...c, memory_history: [] }));

    for (const id of [historyLater, changeLater, noHistory]) keepMemory(ports, editorEverywhere, { vaultId: lab.id, memoryId: id });

    expect(metaOf(lab, historyLater).reviewed_at).toBe('2026-12-12T10:00:05.000Z');
    expect(metaOf(lab, changeLater).reviewed_at).toBe('2026-12-12T10:00:09.000Z');
    expect(metaOf(lab, noHistory).reviewed_at).toBe('2026-12-12T10:00:03.000Z');
  });
});

describe('Undo from review', () => {
  it('refuses a memory that waits for nothing', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);

    const problem = refused(() => undoToKept(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id }));

    expect(problem).toMatchObject({ code: 'NOT_WAITING', message: 'This memory is not waiting for review.' });
  });

  it('says a new memory has no kept text to go back to', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const id = agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);

    const problem = refused(() => undoToKept(portsOf([lab], clock), editorEverywhere, { vaultId: lab.id, memoryId: id }));

    expect(problem).toMatchObject({ code: 'NO_KEPT_TEXT' });
    expect(problem.message).toContain('Delete it instead.');
  });
});

describe('Settings, Memory refusals', () => {
  it('say which vault is not open or locked, and that a memory is gone', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const target = { vaultId: personal.id, memoryId: 'nope' };

    expect(refused(() => keepMemory(ports, editorEverywhere, { ...target, vaultId: 'other' }))).toMatchObject({ code: 'VAULT_NOT_OPEN', message: 'That vault is not open. Open it first.' });
    expect(refused(() => keepMemory(ports, editorEverywhere, target))).toMatchObject({ code: 'NOT_FOUND', message: 'This memory is gone already.' });
    personal.locked = true;
    expect(refused(() => keepMemory(ports, editorEverywhere, target))).toMatchObject({ code: 'VAULT_LOCKED', message: 'The vault "Personal" is locked. Unlock it first.' });
  });
});

describe('moving a memory', () => {
  it('says the memory is in that vault already', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);

    const problem = refused(() => moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: personal.id }));

    expect(problem).toMatchObject({ code: 'INVALID_ARGUMENT', message: 'This memory is in that vault already.' });
  });

  it('is kept in the target: a memory moved into a team vault waits for no review, and has no tags or notes', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const ports = portsOf([personal, lab]);
    const saved = saveMemory(ports, { text: 'Deploys happen on Fridays', about: 'vault', vault: 'Personal' }, claude);

    const moved = moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: lab.id });

    const entry = lab.vault.getEntryMeta(moved.id);
    expect(metaOf(lab, moved.id).reviewed_at).toBeDefined();
    expect(entry).toMatchObject({ name: 'Memory', entry_type: 'document', notes: null, tags: [] });
    expect(moved.vault).toEqual({ id: lab.id, name: 'Lab' });
  });

  it('makes a memory about its new vault when there is no memory home, or the home is not open', () => {
    const first = makeVault('First');
    const second = makeVault('Second');
    for (const home of [null, { closed: 'Away' }]) {
      const ports = portsOf([first, second], tickingClock(), { home });
      const saved = saveMemory(portsOf([first, second], tickingClock(), { home: first }), { text: `I like tea ${home === null ? 'a' : 'b'}`, about: 'you' }, claude);

      const moved = moveMemory(ports, editorEverywhere, { vaultId: first.id, memoryId: saved.id, targetVaultId: second.id });

      expect(metaOf(second, moved.id).about).toBe('vault');
    }
  });

  it('refuses a memory whose text points at a secret it does not own, or one still pending', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const ports = portsOf([personal, second]);
    const stranger = personal.vault.createEntry({ name: 'Stranger', entry_type: 'credential', password: 'pw' });
    const ofOthers = memoryWithText(personal, `Lab Wi-Fi {{secret:${stranger.id}|Lab}}`);
    const pending = memoryWithText(personal, `Lab Wi-Fi {{secret:${crypto.randomUUID()}.pending|Lab}}`);

    for (const memoryId of [ofOthers, pending]) {
      const problem = refused(() => moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId, targetVaultId: second.id }));
      expect(problem.code).toBe('REF_CANNOT_MOVE');
      expect(problem.message).toContain('points to another entry of its vault');
    }
    expect(second.vault.listEntries()).toEqual([]);
    expect(personal.vault.getEntryMeta(ofOthers)).toBeDefined();
  });

  it('keeps a memory secret\'s value when it moves', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const ports = portsOf([personal, second]);
    const saved = saveMemory(ports, { text: 'Lab Wi-Fi: !!hunter22-lab!! and !!other-secret-9!!', about: 'vault', vault: 'Personal' }, claude);

    moveMemory(ports, editorEverywhere, { vaultId: personal.id, memoryId: saved.id, targetVaultId: second.id });

    const values = second.vault.listEntries().filter((e) => e.entry_type === 'credential').map((e) => second.vault.getEntry(e.id).password).sort();
    expect(values).toEqual(['hunter22-lab', 'other-secret-9']);
  });
});
