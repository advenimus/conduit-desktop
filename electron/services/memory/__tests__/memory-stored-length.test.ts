// @vitest-environment node
// The 300-character limit holds for the text as stored: a !!value!! span becomes a longer
// {{secret:<id>|label}} ref, so the check runs after that.
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_TEXT_MAX, type MemoryEditor } from '../memory-model.js';
import { MemoryError, saveMemory } from '../memory-store.js';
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

const NEARLY_FULL = `${'a'.repeat(MEMORY_TEXT_MAX - 20)} !!s3cret-v!!`;

describe('the stored text is at most 300 characters', () => {
  it('refuses a save whose ref makes it too long, and creates no secret', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    expect(Array.from(NEARLY_FULL).length).toBeLessThanOrEqual(MEMORY_TEXT_MAX);

    const problem = refused(() => saveMemory(ports, { text: NEARLY_FULL, about: 'you' }, claude));

    expect(problem.code).toBe('INVALID_ARGUMENT');
    expect(problem.message).toContain(`${MEMORY_TEXT_MAX} characters`);
    expect(home.vault.listEntries()).toEqual([]);
  });

  it('refuses an edit and a merge that would grow past it', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const a = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude).id;
    const b = saveMemory(ports, { text: 'I use the zsh shell', about: 'you' }, claude).id;

    expect(refused(() => saveMemory(ports, { text: NEARLY_FULL, about: 'you', replaces: [a] }, claude)).code).toBe('INVALID_ARGUMENT');
    expect(refused(() => tidyMemories(ports, { merge: [{ ids: [a, b], text: NEARLY_FULL }] }, claude)).code).toBe('INVALID_ARGUMENT');
    expect(home.vault.listEntries()).toHaveLength(2);
  });
});
