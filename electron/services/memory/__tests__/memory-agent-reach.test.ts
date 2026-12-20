// @vitest-environment node
// An agent touches only memories its chat may load: the reach, plus the memory home's "about you"
// memories. A memory id from outside that is not found, for edit, forget and tidy alike.
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryEditor } from '../memory-model.js';
import { forgetMemories, listMemories, MemoryError, saveMemory } from '../memory-store.js';
import { tidyMemories } from '../memory-tidy.js';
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

function homeOutsideReach() {
  const home = makeVault('Personal');
  const work = makeVault('Work');
  const everywhere = portsOf([home, work]);
  const aboutHome = saveMemory(everywhere, { text: 'The NAS backs up at night', about: 'vault', vault: 'Personal' }, claude).id;
  const aboutYou = saveMemory(everywhere, { text: 'I use zsh', about: 'you' }, claude).id;
  const chat = portsOf([home, work], undefined, { reach: [work], home });
  return { everywhere, chat, aboutHome, aboutYou };
}

describe('an agent reaches only memories its chat may load', () => {
  it('cannot edit a memory about the home vault from a chat that does not reach it', () => {
    const { everywhere, chat, aboutHome } = homeOutsideReach();

    const problem = refused(() => saveMemory(chat, { text: 'The NAS backs up at noon', about: 'vault', replaces: [aboutHome] }, claude));

    expect(problem.code).toBe('NOT_FOUND');
    expect(listMemories(everywhere, {}).memories.find((m) => m.id === aboutHome)?.text).toBe('The NAS backs up at night');
  });

  it('cannot forget it, and nothing else in the same call is forgotten', () => {
    const { everywhere, chat, aboutHome, aboutYou } = homeOutsideReach();

    expect(refused(() => forgetMemories(chat, { ids: [aboutYou, aboutHome] }, claude)).code).toBe('NOT_FOUND');
    expect(listMemories(everywhere, {}).memories.map((m) => m.id).sort()).toEqual([aboutHome, aboutYou].sort());
  });

  it('cannot tidy it away', () => {
    const { everywhere, chat, aboutHome } = homeOutsideReach();

    expect(refused(() => tidyMemories(chat, { forget: [aboutHome] }, claude)).code).toBe('NOT_FOUND');
    expect(listMemories(everywhere, {}).memories.some((m) => m.id === aboutHome)).toBe(true);
  });

  it('still edits and forgets the home memories about the user', () => {
    const { chat, aboutYou } = homeOutsideReach();

    expect(saveMemory(chat, { text: 'I use fish', about: 'you', replaces: [aboutYou] }, claude).change?.action).toBe('edited');
    expect(forgetMemories(chat, { ids: [aboutYou] }, claude).map((c) => c.memory_id)).toEqual([aboutYou]);
  });
});
