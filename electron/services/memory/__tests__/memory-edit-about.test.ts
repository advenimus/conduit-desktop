// @vitest-environment node
// An edit keeps what a memory is about ("about you" memories live only in the memory home), so an
// edit never moves a memory into chats it did not load in before.
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryEditor } from '../memory-model.js';
import { listMemories, MemoryError, saveMemory } from '../memory-store.js';
import { makeVault, portsOf, removeVaults } from './memory-vaults.js';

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

const shown = (ports: ReturnType<typeof portsOf>) => listMemories(ports, {}).memories.map(({ text, about }) => ({ text, about }));

describe('an edit keeps what a memory is about', () => {
  it('refuses to make a memory about a vault into one about the user outside the home', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const ports = portsOf([home, work]);
    const saved = saveMemory(ports, { text: 'Deploys on Fridays', about: 'vault', vault: 'Work' }, claude);

    const problem = refused(() => saveMemory(ports, { text: 'Deploys on Thursdays', about: 'you', replaces: [saved.id] }, claude));

    expect(problem).toMatchObject({
      code: 'INVALID_ARGUMENT',
      message: 'This memory is about its vault, and an edit keeps that. To change what it is about, forget it with memory_forget and save a new memory.',
    });
    expect(shown(ports)).toEqual([{ text: 'Deploys on Fridays', about: 'vault' }]);
  });

  it('refuses to widen a memory about the home vault into one every chat loads', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'The NAS backs up at night', about: 'vault' }, claude);

    expect(refused(() => saveMemory(ports, { text: 'The NAS backs up at night', about: 'you', replaces: [saved.id] }, claude)).code).toBe('INVALID_ARGUMENT');
    expect(shown(ports)).toEqual([{ text: 'The NAS backs up at night', about: 'vault' }]);
  });

  it('refuses a change the other way too, and changes nothing', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);

    expect(refused(() => saveMemory(ports, { text: 'I use fish', about: 'vault', replaces: [saved.id] }, claude)).message).toMatch(/^This memory is about the user, and an edit keeps that\./);
    expect(shown(ports)).toEqual([{ text: 'I use zsh', about: 'you' }]);
  });

  it('edits the text when about matches', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);

    expect(saveMemory(ports, { text: 'I use fish', about: 'you', replaces: [saved.id] }, claude)).toMatchObject({ about: 'you', status: 'saved' });
    expect(shown(ports)).toEqual([{ text: 'I use fish', about: 'you' }]);
  });
});
