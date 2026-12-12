// @vitest-environment node
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encrypt, decrypt } from '../../vault/crypto.js';
import { cipherOfKey, newMemoryConfig, openMemoryText, openMemoryTexts, resealedMemoryConfig, revisedMemoryConfig } from '../memory-seal.js';
import { readMemory } from '../memory-model.js';

const cipher = cipherOfKey(crypto.randomBytes(32), { encrypt, decrypt });
const other = cipherOfKey(crypto.randomBytes(32), { encrypt, decrypt });
const agent = { kind: 'agent' as const, name: 'Claude' };
const memory = (text: string) => newMemoryConfig(cipher, { text, about: 'you', editor: agent, at: '2026-12-12T10:00:00.000Z', kept: false });

describe('sealed memory text', () => {
  it('opens multi-byte text as it was written', () => {
    expect(openMemoryText(cipher, memory('Ich bevorzuge kurze Antworten, danke 👍'))).toBe('Ich bevorzuge kurze Antworten, danke 👍');
  });

  it('refuses to open or revise what is no memory, or a memory with no text', () => {
    const { memory_text: _gone, ...noText } = memory('x');
    expect(() => openMemoryText(cipher, noText)).toThrow('This memory has no text.');
    expect(() => revisedMemoryConfig(cipher, { content: 'x' }, { text: 'y', editor: agent, at: 'z', kept: true })).toThrow('This entry is not a memory.');
  });

  it('keeps an agent edit unreviewed in a vault that reviews, and marks a kept edit reviewed', () => {
    const waiting = revisedMemoryConfig(cipher, memory('a'), { text: 'b', editor: agent, at: '2026-12-12T10:01:00.000Z', kept: false });
    expect(readMemory(waiting)!.reviewed_at).toBeUndefined();
    const kept = revisedMemoryConfig(cipher, waiting, { text: 'c', editor: agent, at: '2026-12-12T10:02:00.000Z', kept: true });
    expect(readMemory(kept)!.reviewed_at).toBe('2026-12-12T10:02:00.000Z');
    const keptStill = revisedMemoryConfig(cipher, kept, { text: 'd', editor: agent, at: '2026-12-12T10:03:00.000Z', kept: false });
    expect(readMemory(keptStill)!.reviewed_at).toBe('2026-12-12T10:02:00.000Z');
  });

  it('reads and re-seals the history of a memory whose current text is missing', () => {
    const { memory_text: _gone, ...noText } = revisedMemoryConfig(cipher, memory('a'), { text: 'b', editor: agent, at: '2026-12-12T10:01:00.000Z', kept: true });
    expect(openMemoryTexts(cipher, noText)).toEqual(['a', 'b']);
    const moved = resealedMemoryConfig(noText, cipher, other)!;
    expect('memory_text' in moved).toBe(false);
    expect(openMemoryTexts(other, moved)).toEqual(['a', 'b']);
  });

  it('re-seals nothing that is no memory', () => {
    expect(resealedMemoryConfig({ content: 'x' }, cipher, other)).toBeNull();
  });
});

describe('opening through the key ring', () => {
  const oldKey = crypto.randomBytes(32);
  const newKey = crypto.randomBytes(32);
  const lost = crypto.randomBytes(32);
  const sealedOld = cipherOfKey(oldKey, { encrypt, decrypt }).sealText('I use zsh');

  it('opens text sealed under an older key the ring still holds, and seals only with the current key', () => {
    const ring = cipherOfKey(newKey, { encrypt, decrypt }, () => [newKey, oldKey]);
    expect(ring.openText(sealedOld)).toBe('I use zsh');
    expect(cipherOfKey(newKey, { encrypt, decrypt }).openText(ring.sealText('x'))).toBe('x');
  });

  it('cannot open text sealed under a key the ring no longer holds', () => {
    const ring = cipherOfKey(newKey, { encrypt, decrypt }, () => [lost]);
    expect(() => ring.openText(sealedOld)).toThrow('No key of the vault opens this memory text.');
    expect(() => cipherOfKey(newKey, { encrypt, decrypt }).openText(sealedOld)).toThrow('No key of the vault opens this memory text.');
  });
});
