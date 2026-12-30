// @vitest-environment node
// A chat note never carries a plaintext !!value!! span that an older writer left in a memory: the
// note shows it as [SECRET_n], the way an agent reads it, and Undo takes the real text from the vault.
import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { MEMORY_NAME, type MemoryEditor } from '../memory-model.js';
import { newMemoryConfig } from '../memory-seal.js';
import { forgetMemories, saveMemory, undoMemoryChange } from '../memory-store.js';
import { tidyMemories } from '../memory-tidy.js';
import { anyRole, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude: MemoryEditor = { kind: 'agent', name: 'Claude' };
const OLD_TEXT = 'Old Wi-Fi: !!hunter22-lab!!';

afterEach(removeVaults);

/** A memory as an app from before the no-secrets rule wrote it: a plaintext span in the text. */
function olderMemory(v: TestVault, text = OLD_TEXT): string {
  const id = crypto.randomUUID();
  const config = newMemoryConfig(v.vault, id, { text, about: 'you', editor: { kind: 'user', device: 'ios' }, at: '2026-12-01T10:00:00.000Z', kept: true });
  v.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });
  return id;
}

const opened = (v: TestVault, id: string) => v.vault.openText(v.vault.getEntryMeta(id).config.memory_text as string, id);

describe('memory notes are masked', () => {
  it('a forget note shows the span as [SECRET_1]', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const id = olderMemory(home);

    const [note] = forgetMemories(ports, { ids: [id] }, claude);

    expect(note.text).toBe('Old Wi-Fi: [SECRET_1]');
    expect(JSON.stringify(note)).not.toContain('hunter22');
  });

  it('an edit note keeps the span out of its before, and Undo brings the real text back', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const id = olderMemory(home);
    clock.tick();

    const { change } = saveMemory(ports, { text: 'The Wi-Fi moved to the vault', about: 'you', replaces: [id] }, claude);

    expect(change).toMatchObject({ action: 'edited', before: 'Old Wi-Fi: [SECRET_1]' });
    expect(JSON.stringify(change)).not.toContain('hunter22');
    clock.tick();
    undoMemoryChange(ports, anyRole, change!);
    expect(opened(home, id)).toBe(OLD_TEXT);
  });

  it('refuses Undo of an edit whose earlier text left the history, and changes nothing', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    clock.tick();
    const { change } = saveMemory(ports, { text: 'I use fish', about: 'you', replaces: [saved.id] }, claude);
    const config = home.vault.getEntryMeta(saved.id).config;
    home.vault.updateEntry(saved.id, { config: { ...config, memory_history: (config.memory_history as unknown[]).slice(-1) } });

    expect(() => undoMemoryChange(ports, anyRole, change!)).toThrowError(expect.objectContaining({ code: 'NO_EARLIER_TEXT', message: expect.stringContaining('no longer in its history') }));
    expect(opened(home, saved.id)).toBe('I use fish');
  });

  it('a tidy note masks its dropped and merged parts', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const first = olderMemory(home, 'Router: !!hunter22-lab!!');
    const second = olderMemory(home, 'The router is in the hall');
    const third = olderMemory(home, 'Spare key: !!under-the-mat-7!!');

    const change = tidyMemories(ports, { merge: [{ ids: [second, first], text: 'The router is in the hall' }], forget: [third] }, claude);

    expect(JSON.stringify(change)).not.toMatch(/hunter22|under-the-mat/);
  });
});
