// @vitest-environment node
// Memory text is sealed with the vault key (spec M4.1): these tests read the raw storage, never
// the module's own view of it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ConduitVault } from '../../vault/vault.js';
import { memoryBlock } from '../memory-block.js';
import { chatMemories, listMemories, saveMemory } from '../memory-store.js';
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

describe('memory text is sealed only for its own memory', () => {
  const routerPassword = 'Tr0ub4dor-router-77';

  /** A memory whose text was replaced in the file by another value of the same vault. */
  function memoryHolding(sealed: (home: TestVault, memoryId: string) => string): { home: TestVault; ports: ReturnType<typeof portsOf> } {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const config = home.vault.getEntryMeta(saved.id).config;
    home.vault.updateEntry(saved.id, { config: { ...config, memory_text: sealed(home, saved.id) } });
    return { home, ports };
  }

  it('never opens a saved password copied into a memory, so no chat or memory list reads it', () => {
    const { ports } = memoryHolding((home) => {
      const login = home.vault.createEntry({ name: 'Router', entry_type: 'credential', password: routerPassword });
      return home.vault.getDatabase().getEntry(login.id)!.password_encrypted!.toString('base64');
    });

    const loaded = chatMemories(ports);
    expect(memoryBlock(loaded) ?? '').not.toContain(routerPassword);
    expect(loaded.unreadable).toBe(1);
    expect(JSON.stringify(listMemories(ports, {}))).not.toContain(routerPassword);
  });

  it('never opens the text of another memory copied into this one', () => {
    const { ports } = memoryHolding((home) => {
      const other = saveMemory(portsOf([home]), { text: 'Deploys need a change ticket', about: 'you' }, claude);
      return readSealedText(home.vault.getEntryMeta(other.id).config)!;
    });

    const loaded = chatMemories(ports);
    expect(loaded.unreadable).toBe(1);
    expect(loaded.vaults.flatMap((v) => v.memories.map((m) => m.text))).toEqual(['Deploys need a change ticket']);
  });
});

describe('memory text a chat loads', () => {
  it('shows a saved password of its vault as the entry, never the value, even when a writer put it in plain text', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    home.vault.createEntry({ name: 'Router', entry_type: 'credential', password: 'Tr0ub4dor-router-77' });
    const saved = saveMemory(ports, { text: 'placeholder', about: 'you' }, claude);
    const config = home.vault.getEntryMeta(saved.id).config;
    home.vault.updateEntry(saved.id, { config: { ...config, memory_text: home.vault.sealText('The router password is Tr0ub4dor-router-77', saved.id) } });

    expect(chatMemories(ports).vaults[0].memories[0].text).toBe('The router password is [credential: Router]');
    expect(JSON.stringify(listMemories(ports, {}))).not.toContain('Tr0ub4dor');
  });
});

describe('a key rotation', () => {
  it('leaves a memory no key opens as it is, and seals every other memory again', () => {
    const home = makeVault('Acme Ops');
    const ports = portsOf([home]);
    const kept = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault' }, claude);
    const junk = saveMemory(ports, { text: 'placeholder', about: 'vault' }, claude);
    const junkConfig = { ...home.vault.getEntryMeta(junk.id).config, memory_text: Buffer.from('not a sealed text at all').toString('base64') };
    home.vault.updateEntry(junk.id, { config: junkConfig });

    home.vault.rekey(crypto.randomBytes(32));

    expect(home.vault.getEntryMeta(junk.id).config).toEqual(junkConfig);
    const loaded = chatMemories(ports);
    expect(loaded.unreadable).toBe(1);
    expect(loaded.vaults[0].memories.map((m) => [m.id, m.text])).toEqual([[kept.id, 'Restart servers only after 6 pm']]);
  });
});
