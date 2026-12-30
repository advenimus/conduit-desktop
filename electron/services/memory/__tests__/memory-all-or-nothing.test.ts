// @vitest-environment node
// A forget or a tidy checks every memory it names before it writes anything: one memory no key
// opens refuses the whole call and changes nothing.
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryEditor } from '../memory-model.js';
import { forgetMemories, MemoryError, saveMemory } from '../memory-store.js';
import { tidyMemories } from '../memory-tidy.js';
import { makeVault, portsOf, removeVaults, type TestVault } from './memory-vaults.js';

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

/** A memory whose text was sealed with a key this vault does not hold. */
function unreadableIn(v: TestVault, ports: ReturnType<typeof portsOf>): string {
  const id = saveMemory(ports, { text: 'Sealed elsewhere', about: 'you' }, claude).id;
  const stranger = makeVault('Stranger');
  const config = v.vault.getEntryMeta(id).config;
  v.vault.updateEntry(id, { config: { ...config, memory_text: stranger.vault.sealText('Sealed elsewhere', id) } });
  return id;
}

function setUp() {
  const home = makeVault('Personal');
  const ports = portsOf([home]);
  const a = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude).id;
  const b = saveMemory(ports, { text: 'I use the zsh shell', about: 'you' }, claude).id;
  const bad = unreadableIn(home, ports);
  const snapshot = () => JSON.stringify(home.vault.listEntries().map((e) => [e.id, e.config]).sort());
  return { home, ports, a, b, bad, snapshot };
}

describe('all or nothing', () => {
  it('a forget with one unreadable memory forgets none', () => {
    const { ports, a, bad, snapshot } = setUp();
    const before = snapshot();

    expect(refused(() => forgetMemories(ports, { ids: [a, bad] }, claude))).toMatchObject({
      code: 'UNREADABLE',
      message: `No key of the vault "Personal" opens the memory ${bad}, so nothing was changed. Leave it out and try again.`,
    });
    expect(snapshot()).toBe(before);
  });

  it('a tidy that drops an unreadable memory merges nothing', () => {
    const { ports, a, b, bad, snapshot } = setUp();
    const before = snapshot();

    expect(refused(() => tidyMemories(ports, { merge: [{ ids: [a, b], text: 'I use zsh' }], forget: [bad] }, claude)).code).toBe('UNREADABLE');
    expect(snapshot()).toBe(before);
  });

  it('a tidy that merges an unreadable memory changes nothing', () => {
    const { ports, a, bad, snapshot } = setUp();
    const before = snapshot();

    expect(refused(() => tidyMemories(ports, { merge: [{ ids: [a, bad], text: 'I use zsh' }] }, claude)).code).toBe('UNREADABLE');
    expect(refused(() => tidyMemories(ports, { merge: [{ ids: [bad, a], text: 'I use zsh' }] }, claude)).code).toBe('UNREADABLE');
    expect(snapshot()).toBe(before);
  });

  it('a forget that names a memory twice forgets it once', () => {
    const { ports, a } = setUp();

    expect(forgetMemories(ports, { ids: [a, a] }, claude).map((c) => c.memory_id)).toEqual([a]);
  });
});
