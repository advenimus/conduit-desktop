// @vitest-environment node
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encrypt } from '../../vault/crypto.js';
import { cipherOfKey, MEMORY_SEAL_PREFIX, newMemoryConfig, openMemoryText, openMemoryTexts, resealedIfOpens, resealedMemoryConfig, revisedMemoryConfig } from '../memory-seal.js';
import { readMemory, readSealedText } from '../memory-model.js';

const vaultKey = crypto.randomBytes(32);
const cipher = cipherOfKey(vaultKey);
const other = cipherOfKey(crypto.randomBytes(32));
const agent = { kind: 'agent' as const, name: 'Claude' };
const ID = 'b6c1d2e3-0000-4000-8000-000000000001';
const memory = (text: string, id = ID) => ({ id, config: newMemoryConfig(cipher, id, { text, about: 'you', editor: agent, at: '2026-12-12T10:00:00.000Z', kept: false }) });

describe('sealed memory text', () => {
  it('opens multi-byte text as it was written', () => {
    expect(openMemoryText(cipher, memory('Ich bevorzuge kurze Antworten, danke 👍'))).toBe('Ich bevorzuge kurze Antworten, danke 👍');
  });

  it('starts with the format prefix and holds nonce, ciphertext and tag', () => {
    const sealed = readSealedText(memory('abc').config)!;
    expect(sealed.startsWith(MEMORY_SEAL_PREFIX)).toBe(true);
    expect(Buffer.from(sealed.slice(MEMORY_SEAL_PREFIX.length), 'base64')).toHaveLength(12 + 3 + 16);
  });

  it('opens only for the memory it was sealed for', () => {
    const sealed = readSealedText(memory('I use zsh').config)!;
    expect(() => cipher.openText(sealed, 'b6c1d2e3-0000-4000-8000-000000000002')).toThrow('No key of the vault opens this memory text.');
  });

  it('never opens a value the vault key sealed directly, as passwords are', () => {
    const password = encrypt(Buffer.from('hunter22-router'), vaultKey).toString('base64');
    expect(() => cipher.openText(password, ID)).toThrow('No key of the vault opens this memory text.');
    expect(() => cipher.openText(MEMORY_SEAL_PREFIX + password, ID)).toThrow('No key of the vault opens this memory text.');
  });

  it('refuses to open or revise what is no memory, or a memory with no text', () => {
    const { memory_text: _gone, ...noText } = memory('x').config;
    expect(() => openMemoryText(cipher, { id: ID, config: noText })).toThrow('This memory has no text.');
    expect(() => revisedMemoryConfig(cipher, { id: ID, config: { content: 'x' } }, { text: 'y', editor: agent, at: 'z', kept: true })).toThrow('This entry is not a memory.');
  });

  it('keeps an agent edit unreviewed in a vault that reviews, and marks a kept edit reviewed', () => {
    const waiting = revisedMemoryConfig(cipher, memory('a'), { text: 'b', editor: agent, at: '2026-12-12T10:01:00.000Z', kept: false });
    expect(readMemory(waiting)!.reviewed_at).toBeUndefined();
    const kept = revisedMemoryConfig(cipher, { id: ID, config: waiting }, { text: 'c', editor: agent, at: '2026-12-12T10:02:00.000Z', kept: true });
    expect(readMemory(kept)!.reviewed_at).toBe('2026-12-12T10:02:00.000Z');
    const keptStill = revisedMemoryConfig(cipher, { id: ID, config: kept }, { text: 'd', editor: agent, at: '2026-12-12T10:03:00.000Z', kept: false });
    expect(readMemory(keptStill)!.reviewed_at).toBe('2026-12-12T10:02:00.000Z');
  });

  it('reads and re-seals the history of a memory whose current text is missing', () => {
    const { memory_text: _gone, ...noText } = revisedMemoryConfig(cipher, memory('a'), { text: 'b', editor: agent, at: '2026-12-12T10:01:00.000Z', kept: true });
    expect(openMemoryTexts(cipher, { id: ID, config: noText })).toEqual(['a', 'b']);
    const moved = resealedMemoryConfig({ id: ID, config: noText }, cipher, other)!;
    expect('memory_text' in moved).toBe(false);
    expect(openMemoryTexts(other, { id: ID, config: moved })).toEqual(['a', 'b']);
  });

  it('re-seals nothing that is no memory', () => {
    expect(resealedMemoryConfig({ id: ID, config: { content: 'x' } }, cipher, other)).toBeNull();
  });

  it('leaves a memory the old key does not open for a key change to keep as it is', () => {
    const foreign = { id: ID, config: newMemoryConfig(other, ID, { text: 'x', about: 'you', editor: agent, at: '2026-12-12T10:00:00.000Z', kept: true }) };
    expect(() => resealedMemoryConfig(foreign, cipher, other)).toThrow();
    expect(resealedIfOpens(foreign, cipher, other)).toBeNull();
  });
});

describe('opening through the key ring', () => {
  const oldKey = crypto.randomBytes(32);
  const newKey = crypto.randomBytes(32);
  const lost = crypto.randomBytes(32);
  const sealedOld = cipherOfKey(oldKey).sealText('I use zsh', ID);

  it('opens text sealed under an older key the ring still holds, and seals only with the current key', () => {
    const ring = cipherOfKey(newKey, () => [newKey, oldKey]);
    expect(ring.openText(sealedOld, ID)).toBe('I use zsh');
    expect(cipherOfKey(newKey).openText(ring.sealText('x', ID), ID)).toBe('x');
  });

  it('cannot open text sealed under a key the ring no longer holds', () => {
    const ring = cipherOfKey(newKey, () => [lost]);
    expect(() => ring.openText(sealedOld, ID)).toThrow('No key of the vault opens this memory text.');
    expect(() => cipherOfKey(newKey).openText(sealedOld, ID)).toThrow('No key of the vault opens this memory text.');
  });
});
