// @vitest-environment node
// A key change the sync engine makes re-encrypts the vault's secrets but not its config: memories
// are opened with the old key before it, and sealed again with the new key after it.
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cipherOfKey, newMemoryConfig, openMemoryText, revisedMemoryConfig } from '../memory-seal.js';
import { resealMemoriesAround } from '../memory-key-change.js';
import { readMemoryHistory } from '../memory-model.js';

/** A vault whose key the test swaps, the way the engine's password change does, leaving config alone. */
function keyedVault() {
  let key = crypto.randomBytes(32);
  const rows = new Map<string, { id: string; entry_type: string; config: Record<string, unknown> }>();
  const cipher = () => cipherOfKey(key);
  return {
    rows,
    swapKey: async () => {
      key = crypto.randomBytes(32);
    },
    listEntries: () => [...rows.values()],
    getEntryMeta: (id: string) => rows.get(id)!,
    updateEntry: (id: string, input: { config: Record<string, unknown> }) => rows.set(id, { ...rows.get(id)!, config: input.config }),
    sealText: (t: string, id: string) => cipher().sealText(t, id),
    openText: (s: string, id: string) => cipher().openText(s, id),
  };
}

const agent = { kind: 'agent' as const, name: 'Claude' };

describe('a key change made by the sync engine', () => {
  it('leaves every memory openable with the new key: its text and every revision', async () => {
    const vault = keyedVault();
    const first = newMemoryConfig(vault, 'm1', { text: 'I use zsh', about: 'you', editor: agent, at: '2026-12-12T10:00:00.000Z', kept: true });
    vault.rows.set('m1', { id: 'm1', entry_type: 'document', config: revisedMemoryConfig(vault, { id: 'm1', config: first }, { text: 'I use fish', editor: agent, at: '2026-12-12T10:01:00.000Z', kept: true }) });
    vault.rows.set('e1', { id: 'e1', entry_type: 'ssh', config: { port: 22 } });

    await resealMemoriesAround(vault, vault.swapKey);

    const config = vault.getEntryMeta('m1').config;
    expect(openMemoryText(vault, vault.getEntryMeta('m1'))).toBe('I use fish');
    expect(readMemoryHistory(config).map((r) => vault.openText(r.text, 'm1'))).toEqual(['I use zsh', 'I use fish']);
    expect(vault.getEntryMeta('e1').config).toEqual({ port: 22 });
  });

  it('never stops the change for a memory the old key cannot open, and leaves that one as it is', async () => {
    const vault = keyedVault();
    const unreadable = { memory: { v: 1, about: 'you', author: agent, last_editor: { ...agent, at: 'x' } }, memory_text: Buffer.alloc(40).toString('base64'), memory_history: [], embedded: {} };
    const updated: string[] = [];
    const update = vault.updateEntry;
    vault.updateEntry = (id, input) => (updated.push(id), update(id, input));
    vault.rows.set('m0', { id: 'm0', entry_type: 'document', config: unreadable });
    vault.rows.set('m1', { id: 'm1', entry_type: 'document', config: newMemoryConfig(vault, 'm1', { text: 'I use zsh', about: 'you', editor: agent, at: '2026-12-12T10:00:00.000Z', kept: true }) });
    await resealMemoriesAround(vault, vault.swapKey);
    expect(vault.getEntryMeta('m0').config).toBe(unreadable);
    expect(updated).toEqual(['m1']);
    expect(openMemoryText(vault, vault.getEntryMeta('m1'))).toBe('I use zsh');
  });

  it('changes no memory when the key change fails', async () => {
    const vault = keyedVault();
    vault.rows.set('m1', { id: 'm1', entry_type: 'document', config: newMemoryConfig(vault, 'm1', { text: 'I use zsh', about: 'you', editor: agent, at: '2026-12-12T10:00:00.000Z', kept: true }) });
    const before = vault.getEntryMeta('m1').config;
    await expect(resealMemoriesAround(vault, async () => { throw new Error('Invalid master password'); })).rejects.toThrow('Invalid master password');
    expect(vault.getEntryMeta('m1').config).toBe(before);
  });
});
