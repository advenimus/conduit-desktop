// @vitest-environment node
// The Home "Agent learnings" card's memories: what agents recently saved in open vaults, and Undo for them.
import { afterEach, describe, expect, it } from 'vitest';
import { recentAgentMemories, undoHomeMemory } from '../memory-home.js';
import { listMemories, saveMemory } from '../memory-store.js';
import { anyRole, agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const codex = { kind: 'agent' as const, name: 'Codex' };
const person = { kind: 'user' as const, device: 'desktop' as const };

afterEach(removeVaults);

describe('the memories the Home card lists', () => {
  it('lists agent saves from every open vault, newest first, and leaves out memories people saved', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'I wrote this myself', about: 'you' }, person);
    clock.tick();
    agentTeamMemory(lab, 'Deploys happen on Fridays', codex, clock.now);

    const listed = recentAgentMemories(ports, 10);

    expect(listed.map((m) => [m.text, m.vault.name, m.agent, m.at])).toEqual([
      ['Deploys happen on Fridays', 'Lab', 'Codex', '2026-12-12T10:00:02.000Z'],
      ['I like short answers', 'Personal', 'Claude', '2026-12-12T10:00:00.000Z'],
    ]);
  });

  it('leaves out locked vaults and a memory a person changed after the agent', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock);
    const mine = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.tick());
    clock.tick();
    saveMemory(ports, { text: 'I like short answers, always', about: 'you', replaces: [mine.id] }, person);

    lab.locked = true;
    expect(recentAgentMemories(ports, 10)).toEqual([]);
  });

  it('marks a team memory an agent wrote that nobody has kept yet, and never a personal one', () => {
    const personal = makeVault('Personal');
    const lab = makeVault('Lab', 'team');
    const clock = tickingClock();
    const ports = portsOf([personal, lab], clock);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    agentTeamMemory(lab, 'Deploys happen on Fridays', claude, clock.now);

    const waiting = Object.fromEntries(recentAgentMemories(ports, 10).map((m) => [m.vault.name, m.waitingForReview]));

    expect(waiting).toEqual({ Personal: false, Lab: true });
  });

  it('cuts the list to the limit, newest kept', () => {
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    for (const text of ['one', 'two', 'three']) {
      saveMemory(ports, { text, about: 'you' }, claude);
      clock.tick();
    }
    expect(recentAgentMemories(ports, 2).map((m) => m.text)).toEqual(['three', 'two']);
  });
});

describe('Undo from the Home card', () => {
  it('deletes a memory an agent saved, so the card and the next chat no longer have it', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal], tickingClock());
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const [row] = recentAgentMemories(ports, 10);

    undoHomeMemory(ports, anyRole, { vaultId: row.vault.id, memoryId: row.id, at: row.at });

    expect(recentAgentMemories(ports, 10)).toEqual([]);
    expect(listMemories(ports, {}).memories).toEqual([]);
  });

  it("names the person whose agent saved a team memory, and no one for a personal memory", () => {
    const personal = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([personal, team], tickingClock(), { team: { [team.id]: 'allowed' }, person: 'Chris' });
    saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault', vault: 'Acme Ops' }, claude);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);

    const rows = Object.fromEntries(recentAgentMemories(ports, 10).map((m) => [m.vault.name, m]));
    expect(rows['Acme Ops']).toMatchObject({ agent: 'Claude', person: 'Chris' });
    expect(rows.Personal).not.toHaveProperty('person');
  });

  it('gives an edited memory its previous text back as the person\'s own revision', () => {
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    const first = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'I like long answers', about: 'you', replaces: [first.id] }, codex);
    const [row] = recentAgentMemories(ports, 10);
    expect(row).toMatchObject({ text: 'I like long answers', agent: 'Codex' });

    undoHomeMemory(ports, anyRole, { vaultId: row.vault.id, memoryId: row.id, at: row.at });

    expect(listMemories(ports, {}).memories.map((m) => m.text)).toEqual(['I like short answers']);
    expect(recentAgentMemories(ports, 10)).toEqual([]);
  });

  it('refuses when the memory changed since the card showed it, and keeps it', () => {
    const personal = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([personal], clock);
    const first = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const [row] = recentAgentMemories(ports, 10);
    clock.tick();
    saveMemory(ports, { text: 'I like long answers', about: 'you', replaces: [first.id] }, claude);

    expect(() => undoHomeMemory(ports, anyRole, { vaultId: row.vault.id, memoryId: row.id, at: row.at })).toThrow(/changed since/);
    expect(listMemories(ports, {}).memories.map((m) => m.text)).toEqual(['I like long answers']);
  });

  it('refuses a memory a person saved, one that is gone and a vault that is locked', () => {
    const personal = makeVault('Personal');
    const ports = portsOf([personal], tickingClock());
    const mine = saveMemory(ports, { text: 'I wrote this myself', about: 'you' }, person);
    const theirs = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const at = '2026-12-12T10:00:00.000Z';

    expect(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: mine.id, at })).toThrow(/did not write this memory last/);
    expect(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: 'nope', at })).toThrow(/gone/);
    personal.locked = true;
    expect(() => undoHomeMemory(ports, anyRole, { vaultId: personal.id, memoryId: theirs.id, at })).toThrow(/locked/);
  });
});
