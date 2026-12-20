// @vitest-environment node
// Settings, Memory: what the page lists, grouped by vault, with the open vaults' opened text only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOAD_CAP as MEMORY_LOAD_CAP } from '../memory-rank.js';
import { memoryOverview, type VaultRoles } from '../memory-overview.js';
import { saveMemory } from '../memory-store.js';
import { agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const person = { kind: 'user' as const, device: 'desktop' as const };
const editorOfEverything: VaultRoles = () => 'editor';

afterEach(removeVaults);

describe('the Settings, Memory overview', () => {
  it('groups memories by open vault, each with its text, who saved it and when', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'Deploys happen on Fridays', about: 'vault', vault: 'Lab' }, person);

    const { vaults } = memoryOverview(ports, editorOfEverything);

    expect(vaults.map((v) => [v.name, v.kind, v.memories.map((m) => [m.text, m.about, m.author.kind, m.at])])).toEqual([
      ['Personal', 'personal', [['I like short answers', 'you', 'agent', '2026-12-12T10:00:00.000Z']]],
      ['Lab', 'team', [['Deploys happen on Fridays', 'vault', 'user', '2026-12-12T10:00:01.000Z']]],
    ]);
  });

  it('lists a locked vault with no memories, and reads nothing from it', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const ports = portsOf([personal, lab]);
    saveMemory(ports, { text: 'Deploys happen on Fridays', about: 'vault', vault: 'Lab' }, person);
    lab.locked = true;

    const lockedLab = memoryOverview(ports, editorOfEverything).vaults.find((v) => v.name === 'Lab')!;

    expect(lockedLab).toMatchObject({ locked: true, memories: [], unreadable: 0 });
  });

  it('sorts a vault newest change first and counts a memory no key opens instead of listing it', () => {
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    saveMemory(ports, { text: 'First', about: 'you' }, person);
    clock.tick();
    saveMemory(ports, { text: 'Second', about: 'you' }, person);
    const stranger = makeVault('Other');
    const unreadable = personal.vault.listEntries()[0];
    const foreign = stranger.vault.sealText('Sealed elsewhere', unreadable.id);
    personal.vault.updateEntry(unreadable.id, { config: { ...unreadable.config, memory_text: foreign } });

    const [group] = memoryOverview(ports, editorOfEverything).vaults;

    expect(group.memories.map((m) => m.text)).toEqual(['Second']);
    expect(group.unreadable).toBe(1);
  });

  it('lists a vault that cannot be read at all as locked, and offers no move into it', () => {
    const personal = makeVault('Personal');
    const broken = makeVault('Broken');
    vi.spyOn(broken.vault, 'listEntries').mockImplementation(() => {
      throw new Error('unreadable file');
    });

    const { vaults, moveTargets } = memoryOverview(portsOf([personal, broken]), editorOfEverything);

    expect(vaults.find((v) => v.name === 'Broken')).toMatchObject({ locked: true, canWrite: false, memories: [] });
    expect(moveTargets.map((v) => v.name)).toEqual(['Personal']);
  });

  it('marks a vault the user may only read: a team vault where they are a viewer', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const ports = portsOf([personal, lab]);
    const viewerInLab: VaultRoles = (v) => (v.kind === 'team' ? 'viewer' : null);

    const writable = Object.fromEntries(memoryOverview(ports, viewerInLab).vaults.map((v) => [v.name, v.canWrite]));

    expect(writable).toEqual({ Personal: true, Lab: false });
  });

  it('treats a team vault whose role is unknown as read only', () => {
    const lab = makeVault('Lab', 'team');
    const [group] = memoryOverview(portsOf([lab]), () => null).vaults;
    expect(group.canWrite).toBe(false);
  });

  it('offers a move only to the open, unlocked vaults the user can write', () => {
    const personal = makeVault('Personal');
    const second = makeVault('Second');
    const lab = makeVault('Lab', 'team');
    const reading = makeVault('Reading', 'team');
    const locked = makeVault('Locked');
    locked.locked = true;
    const roles: VaultRoles = (v) => (v.id === reading.id ? 'viewer' : 'admin');

    const { moveTargets } = memoryOverview(portsOf([personal, second, lab, reading, locked]), roles);

    expect(moveTargets.map((v) => v.name)).toEqual(['Personal', 'Second', 'Lab']);
  });
});

describe('the load cap warning', () => {
  const memoriesOf = (count: number, length: number) => Array.from({ length: count }, (_, i) => `${i}`.padEnd(length, 'x'));

  it('shows exactly when a vault keeps more than the cap in characters', () => {
    const exact = makeVault('Exact');
    const over = makeVault('Over');
    const ports = portsOf([exact, over]);
    const lengthEach = 250;
    const fits = MEMORY_LOAD_CAP / lengthEach;
    for (const text of memoriesOf(fits, lengthEach)) saveMemory(ports, { text, about: 'vault', vault: 'Exact' }, person);
    for (const text of memoriesOf(fits, lengthEach)) saveMemory(ports, { text, about: 'vault', vault: 'Over' }, person);
    saveMemory(ports, { text: 'y', about: 'vault', vault: 'Over' }, person);

    const groups = Object.fromEntries(memoryOverview(ports, editorOfEverything).vaults.map((v) => [v.name, [v.kept, v.overCap]]));

    expect(groups).toEqual({ Exact: [MEMORY_LOAD_CAP, false], Over: [MEMORY_LOAD_CAP + 1, true] });
  });

  it('does not count a team memory that waits for review', () => {
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([lab], clock);
    for (const text of memoriesOf(16, 250)) saveMemory(ports, { text, about: 'vault', vault: 'Lab' }, person);
    agentTeamMemory(lab, 'z'.repeat(250), claude, clock.tick());

    const [group] = memoryOverview(ports, editorOfEverything).vaults;

    expect(group).toMatchObject({ kept: 4000, overCap: false });
    expect(group.memories.find((m) => m.text.startsWith('zzz'))?.waitingForReview).toBe(true);
  });
});
