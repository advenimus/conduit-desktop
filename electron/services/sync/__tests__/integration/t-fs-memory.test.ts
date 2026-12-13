// @vitest-environment node
// A memory edited on two devices at once, end to end through the real SyncEngine on real files: the
// two versions resolve by themselves to the same value on both devices, nothing is sealed again, and
// no file the devices keep or share holds the memory's text.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cipherOfKey, newMemoryConfig, openMemoryText, openMemoryTexts, revisedMemoryConfig } from '../../../memory/memory-seal.js';
import { resealMemoriesAround } from '../../../memory/memory-key-change.js';
import { ringKeysOf } from '../../key-ring-port.js';
import { SyncHarness } from './sync-harness.js';
import { conflictLines, SCENARIO_TIMEOUT_MS } from './scenario-helpers.js';
import type { HarnessDevice } from './harness-device.js';

const HOUR = 60 * 60 * 1000;
let h: SyncHarness;

afterEach(async () => {
  expect(await h.dispose()).toEqual([]);
});

const cipherOf = (d: HarnessDevice) => cipherOfKey(d.replica.ring().current.kEpoch);
/** The device's vault as the app opens memory text: its current key, then the rest of its key ring. */
const ringCipherOf = (d: HarnessDevice) => cipherOfKey(d.replica.ring().current.kEpoch, ringKeysOf(d.replica));
const configOf = (d: HarnessDevice) => JSON.parse(d.row('m1')!.config as string) as Record<string, unknown>;
const entryOf = (d: HarnessDevice) => ({ id: 'm1', config: configOf(d) });
const iso = (d: HarnessDevice) => new Date(d.now()).toISOString();

function everyFileUnder(dir: string): string {
  const out: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const stat = fs.statSync(p);
    if (stat.isDirectory()) out.push(everyFileUnder(p));
    else out.push(fs.readFileSync(p).toString('latin1'));
  }
  return out.join('');
}

describe('a memory changed on two devices at once', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('resolves by itself to the newest edit on both devices, its sealed text copied, in no file as plain text', async () => {
    h = new SyncHarness('memory');
    const a = await h.create({ name: 'mac', start: false });
    const agent = { kind: 'agent' as const, name: 'Claude' };
    a.insert({ id: 'm1', name: 'Memory', entry_type: 'document', config: newMemoryConfig(cipherOf(a), 'm1', { text: 'I use zsh', about: 'you', editor: agent, at: iso(a), kept: true }) });
    await h.syncAll();
    const b = await h.join({ name: 'pc', start: false });
    await h.syncAll();

    await h.jump(HOUR);
    a.update('m1', { config: revisedMemoryConfig(cipherOf(a), entryOf(a), { text: 'I use fish on my Mac', editor: agent, at: iso(a), kept: true }) });
    await h.jump(HOUR);
    b.update('m1', { config: revisedMemoryConfig(cipherOf(b), entryOf(b), { text: 'I use bash at work', editor: { kind: 'user' }, at: iso(b), kept: true }) });
    const sealedOnB = configOf(b).memory_text;
    await h.syncAll();
    await h.syncAll();

    for (const d of [a, b]) {
      expect(conflictLines(d.conflicts())).toEqual([]);
      expect(openMemoryText(cipherOf(d), entryOf(d))).toBe('I use bash at work');
      expect(configOf(d).memory_text).toBe(sealedOnB);
      expect((configOf(d).memory_history as unknown[]).length).toBe(3);
    }
    expect(configOf(a)).toEqual(configOf(b));
    const raw = everyFileUnder(h.root);
    for (const text of ['I use zsh', 'fish on my Mac', 'bash at work']) expect(raw).not.toContain(text);
  });
});

/** The device that changes the password re-seals its memories around the change, as the app does. */
function changePasswordOn(d: HarnessDevice, to: string): Promise<void> {
  const vault = {
    listEntries: () => [{ id: 'm1', config: configOf(d) }],
    updateEntry: (id: string, input: { config: Record<string, unknown> }) => d.update(id, { config: input.config }),
    sealText: (text: string, id: string) => ringCipherOf(d).sealText(text, id),
    openText: (sealed: string, id: string) => ringCipherOf(d).openText(sealed, id),
  };
  return resealMemoriesAround(vault, async () => d.replica.changePassword('pw', to, false));
}

async function memoryPair(label: string): Promise<[HarnessDevice, HarnessDevice]> {
  h = new SyncHarness(label);
  const a = await h.create({ name: 'mac', start: false });
  a.insert({ id: 'm1', name: 'Memory', entry_type: 'document', config: newMemoryConfig(cipherOf(a), 'm1', { text: 'I use zsh', about: 'you', editor: { kind: 'agent', name: 'Claude' }, at: iso(a), kept: true }) });
  await h.syncAll();
  const b = await h.join({ name: 'pc', start: false });
  await h.syncAll();
  return [a, b];
}

/** A publishes its new epoch; B, offline until now, gets it and enters the new password. */
async function bAdoptsNewPassword(a: HarnessDevice, b: HarnessDevice): Promise<void> {
  expect((await a.sync()).kind).toBe('published');
  h.cloud.upload('mac');
  h.cloud.download('pc');
  expect(await b.sync()).toEqual({ kind: 'paused', reason: 'epoch-newer' });
  expect((await b.engine.enterNewPassword('pw2')).ok).toBe(true);
  await h.idle();
  await h.syncAll();
  await h.syncAll();
}

describe('a memory across a master password change', { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it('only the changing device re-seals; the other, offline with old-key text, merges cleanly and both open it', async () => {
    const [a, b] = await memoryPair('memory-epoch');
    const bBefore = configOf(b).memory_text;
    await h.jump(HOUR);
    await changePasswordOn(a, 'pw2');
    const resealed = configOf(a).memory_text;
    expect(resealed).not.toBe(bBefore);
    expect(cipherOf(a).openText(resealed as string, 'm1')).toBe('I use zsh');

    await bAdoptsNewPassword(a, b);
    for (const d of [a, b]) {
      expect(conflictLines(d.conflicts())).toEqual([]);
      expect(configOf(d).memory_text).toBe(resealed);
      expect(openMemoryTexts(ringCipherOf(d), entryOf(d))).toEqual(['I use zsh']);
    }
    expect(configOf(a)).toEqual(configOf(b));
  });

  it('a memory edited offline under the old key still opens on both devices after the change, through the key ring', async () => {
    const [a, b] = await memoryPair('memory-epoch-edit');
    await h.jump(HOUR);
    await changePasswordOn(a, 'pw2');
    await h.jump(HOUR);
    b.update('m1', { config: revisedMemoryConfig(cipherOf(b), entryOf(b), { text: 'I use fish now', editor: { kind: 'user' }, at: iso(b), kept: true }) });
    const sealedUnderOldKey = configOf(b).memory_text;

    await bAdoptsNewPassword(a, b);
    for (const d of [a, b]) {
      expect(conflictLines(d.conflicts())).toEqual([]);
      expect(configOf(d).memory_text).toBe(sealedUnderOldKey);
      expect(() => cipherOf(d).openText(sealedUnderOldKey as string, 'm1')).toThrow();
      expect(openMemoryText(ringCipherOf(d), entryOf(d))).toBe('I use fish now');
      expect(openMemoryTexts(ringCipherOf(d), entryOf(d)).sort()).toEqual(['I use fish now', 'I use zsh']);
    }
    expect(configOf(a)).toEqual(configOf(b));
  });
  it('a password change by a device that knows nothing of memories leaves the text sealed under the old key, and both devices still open it through the key ring', async () => {
    const [a, b] = await memoryPair('memory-epoch-older-app');
    const sealed = configOf(a).memory_text;
    await h.jump(HOUR);
    a.replica.changePassword('pw', 'pw2', false);
    expect(configOf(a).memory_text).toBe(sealed);

    await bAdoptsNewPassword(a, b);
    for (const d of [a, b]) {
      expect(conflictLines(d.conflicts())).toEqual([]);
      expect(configOf(d).memory_text).toBe(sealed);
      expect(() => cipherOf(d).openText(sealed as string, 'm1')).toThrow();
      expect(openMemoryText(ringCipherOf(d), entryOf(d))).toBe('I use zsh');
    }
  });
});
