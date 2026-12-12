// @vitest-environment node
// A memory edited on two devices at once, end to end through the real SyncEngine on real files: the
// two versions resolve by themselves to the same value on both devices, nothing is sealed again, and
// no file the devices keep or share holds the memory's text.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encrypt, decrypt } from '../../../vault/crypto.js';
import { cipherOfKey, newMemoryConfig, openMemoryText, revisedMemoryConfig } from '../../../memory/memory-seal.js';
import { SyncHarness } from './sync-harness.js';
import { conflictLines, SCENARIO_TIMEOUT_MS } from './scenario-helpers.js';
import type { HarnessDevice } from './harness-device.js';

const HOUR = 60 * 60 * 1000;
let h: SyncHarness;

afterEach(async () => {
  expect(await h.dispose()).toEqual([]);
});

const cipherOf = (d: HarnessDevice) => cipherOfKey(d.replica.ring().current.kEpoch, { encrypt, decrypt });
const configOf = (d: HarnessDevice) => JSON.parse(d.row('m1')!.config as string) as Record<string, unknown>;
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
    a.insert({ id: 'm1', name: 'Memory', entry_type: 'document', config: newMemoryConfig(cipherOf(a), { text: 'I use zsh', about: 'you', editor: agent, at: iso(a), kept: true }) });
    await h.syncAll();
    const b = await h.join({ name: 'pc', start: false });
    await h.syncAll();

    await h.jump(HOUR);
    a.update('m1', { config: revisedMemoryConfig(cipherOf(a), configOf(a), { text: 'I use fish on my Mac', editor: agent, at: iso(a), kept: true }) });
    await h.jump(HOUR);
    b.update('m1', { config: revisedMemoryConfig(cipherOf(b), configOf(b), { text: 'I use bash at work', editor: { kind: 'user' }, at: iso(b), kept: true }) });
    const sealedOnB = configOf(b).memory_text;
    await h.syncAll();
    await h.syncAll();

    for (const d of [a, b]) {
      expect(conflictLines(d.conflicts())).toEqual([]);
      expect(openMemoryText(cipherOf(d), configOf(d))).toBe('I use bash at work');
      expect(configOf(d).memory_text).toBe(sealedOnB);
      expect((configOf(d).memory_history as unknown[]).length).toBe(3);
    }
    expect(configOf(a)).toEqual(configOf(b));
    const raw = everyFileUnder(h.root);
    for (const text of ['I use zsh', 'fish on my Mac', 'bash at work']) expect(raw).not.toContain(text);
  });
});
