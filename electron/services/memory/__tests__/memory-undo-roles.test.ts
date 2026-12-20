// @vitest-environment node
// Undo is the user's own change, so it follows the same who-may-change rule as Keep, edit and
// delete: in a team vault only an editor or admin undoes, from a chat note or the Home card.
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryEditor } from '../memory-model.js';
import { undoHomeMemory } from '../memory-home.js';
import type { VaultRoles } from '../memory-overview.js';
import { forgetMemories, listMemories, MemoryError, saveMemory, undoMemoryChange } from '../memory-store.js';
import { makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude' };
const viewer: VaultRoles = (v) => (v.kind === 'team' ? 'viewer' : null);
const unknownRole: VaultRoles = () => null;
const editor: VaultRoles = () => 'editor';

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

function teamVault() {
  const lab = makeVault('Lab', 'team');
  const clock = tickingClock();
  const ports = portsOf([lab], clock, { team: { [lab.id]: 'allowed' }, home: null });
  return { lab, clock, ports };
}

const texts = (ports: ReturnType<typeof portsOf>) => listMemories(ports, {}).memories.map((m) => m.text);

describe('Undo in a team vault needs an editor or admin', () => {
  it('a viewer cannot undo a save, and the memory stays', () => {
    const { ports } = teamVault();
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault' }, claude);

    expect(refused(() => undoMemoryChange(ports, viewer, saved.change!)).code).toBe('READ_ONLY');
    expect(refused(() => undoMemoryChange(ports, unknownRole, saved.change!)).code).toBe('READ_ONLY');
    expect(texts(ports)).toEqual(['Deploys on Fridays']);
  });

  it('a viewer cannot bring back a forgotten team memory', () => {
    const { ports } = teamVault();
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault' }, claude);
    const [forgotten] = forgetMemories(ports, { ids: [saved.id] }, claude);

    expect(refused(() => undoMemoryChange(ports, viewer, forgotten)).code).toBe('READ_ONLY');
    expect(texts(ports)).toEqual([]);
  });

  it('a viewer cannot undo an edit from the Home card', () => {
    const { clock, ports } = teamVault();
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault' }, claude);
    clock.tick();
    const edited = saveMemory(ports, { text: 'Deploys on Thursdays', about: 'vault', replaces: [saved.id] }, claude);

    const problem = refused(() => undoHomeMemory(ports, viewer, { vaultId: edited.vault.id, memoryId: saved.id, at: clock.now }));

    expect(problem.code).toBe('READ_ONLY');
    expect(texts(ports)).toEqual(['Deploys on Thursdays']);
  });

  it('an editor undoes, and personal memories need no role', () => {
    const { ports } = teamVault();
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault' }, claude);
    undoMemoryChange(ports, editor, saved.change!);
    expect(texts(ports)).toEqual([]);

    const home = makeVault('Personal');
    const mine = portsOf([home]);
    const note = saveMemory(mine, { text: 'I use zsh', about: 'you' }, claude);
    undoMemoryChange(mine, unknownRole, note.change!);
    expect(texts(mine)).toEqual([]);
  });
});
