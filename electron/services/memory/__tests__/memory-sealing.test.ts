// @vitest-environment node
// Memory text is sealed with the vault key (spec M4.1): these tests read the raw storage, never
// the module's own view of it.
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ConduitVault } from '../../vault/vault.js';
import { chatMemories, saveMemory } from '../memory-store.js';
import { readSealedText } from '../memory-model.js';
import { makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };

afterEach(removeVaults);

/** Every byte the vault keeps on disk: the file and its write-ahead log. */
function rawStorage(v: TestVault): string {
  v.vault.save();
  return [v.file, `${v.file}-wal`].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f).toString('latin1')).join('');
}

function passwordVault(): TestVault {
  const v = makeVault('Personal');
  v.vault.lock();
  fs.rmSync(v.file);
  const vault = new ConduitVault(v.file);
  vault.initialize('first-password');
  return { ...v, vault };
}

describe('memory text on disk', () => {
  it('never appears in plain text in the vault file, after a save and an edit', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'I deploy on Fridays only', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'I never deploy on Fridays', about: 'you', replaces: [saved.id] }, claude);

    const raw = rawStorage(home);
    expect(raw).toContain(saved.id);
    expect(raw).not.toContain('deploy on Fridays');
    expect(raw).not.toContain('never deploy');
  });

  it('is never sealed again while unchanged', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const before = home.vault.getEntryMeta(saved.id).config;
    clock.tick();
    chatMemories(ports);
    const again = saveMemory(ports, { text: 'I use zsh', about: 'you', replaces: [saved.id] }, claude);

    expect(again.change).toBeNull();
    expect(home.vault.getEntryMeta(saved.id).config).toEqual(before);
  });

  it('still opens after a master password change, sealed again under the new key and absent from the file', () => {
    const home = passwordVault();
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'My laptop is a MacBook Pro', about: 'you' }, claude);
    const sealedBefore = readSealedText(home.vault.getEntryMeta(saved.id).config);

    home.vault.changePassword('first-password', 'second-password');
    home.vault.lock();
    home.vault.unlock('second-password');

    expect(chatMemories(ports).vaults[0].memories[0].text).toBe('My laptop is a MacBook Pro');
    const config = home.vault.getEntryMeta(saved.id).config;
    expect(readSealedText(config)).not.toBe(sealedBefore);
    expect((config.memory_history as { text: string }[])[0].text).toBe(readSealedText(config));
    expect(rawStorage(home)).not.toContain('MacBook');
  });
});
