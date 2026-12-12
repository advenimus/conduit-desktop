// @vitest-environment node
// A Teams user with no personal vault has no memory home (spec M4.9): "about you" saves are refused
// with a result that tells the agent to say so once in the chat, in every way a save can need the home.
import { afterEach, describe, expect, it } from 'vitest';
import { saveMemory } from '../memory-store.js';
import { makeVault, portsOf, removeVaults } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };

afterEach(removeVaults);

const SAY_ONCE = /Tell the user once in this chat that you can't keep memories about them/;

describe('a save that needs the memory home when there is none', () => {
  it('is refused for a memory about the user, telling the agent to say so once', () => {
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([team], undefined, { home: null });

    expect(() => saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude))
      .toThrow(expect.objectContaining({ code: 'NO_MEMORY_HOME', message: expect.stringMatching(SAY_ONCE) }));
    expect(team.vault.listEntries()).toEqual([]);
  });

  it.each(['read_only', 'off', 'unknown'] as const)('is refused the same way for a team save the team may not get (%s)', (answer) => {
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([team], undefined, { home: null, team: { [team.id]: answer } });

    expect(() => saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude))
      .toThrow(expect.objectContaining({ code: 'NO_MEMORY_HOME', message: expect.stringMatching(SAY_ONCE) }));
    expect(team.vault.listEntries()).toEqual([]);
  });

  it('still lets a save about a team vault land there when the team may have it', () => {
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([team], undefined, { home: null, team: { [team.id]: 'allowed' } });

    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    expect(saved).toMatchObject({ vault: { id: team.id }, status: 'waiting_for_review' });
  });
});
