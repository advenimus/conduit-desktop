// Vaults for memory tests: real vault files opened with a random key (no password stretching),
// listed through the memory module's port the way the app lists the open vaults a chat reaches.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConduitVault } from '../../vault/vault.js';
import type { MemoryPorts, MemoryVaultRef } from '../memory-store.js';

export interface TestVault {
  readonly id: string;
  readonly name: string;
  readonly kind: 'personal' | 'team';
  readonly vault: ConduitVault;
  readonly file: string;
  locked: boolean;
}

const dirs: string[] = [];

export function makeVault(name: string, kind: 'personal' | 'team' = 'personal'): TestVault {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-memory-'));
  dirs.push(dir);
  const file = path.join(dir, 'v.conduit');
  const vault = new ConduitVault(file);
  vault.initializeWithKey(crypto.randomBytes(32));
  return { id: `${name.toLowerCase().replace(/\s+/g, '-')}-id`, name, kind, vault, file, locked: false };
}

export function removeVaults(): void {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

const refOf = (v: TestVault): MemoryVaultRef => ({ id: v.id, name: v.name, kind: v.kind, vault: v.vault, usable: !v.locked });

export function portsOf(vaults: readonly TestVault[], clock: { now: string } = { now: '2026-12-12T10:00:00.000Z' }): MemoryPorts {
  return {
    vaults: (): MemoryVaultRef[] => vaults.map(refOf),
    home: () => {
      const home = vaults.find((v) => v.kind === 'personal');
      return home ? refOf(home) : null;
    },
    openVaults: () => vaults.map(refOf),
    now: () => clock.now,
  };
}

/** Moves a test clock on by one second each call, so every change has its own time. */
export function tickingClock(start = '2026-12-12T10:00:00.000Z'): { now: string; tick(): string } {
  const clock = {
    now: start,
    tick() {
      clock.now = new Date(Date.parse(clock.now) + 1000).toISOString();
      return clock.now;
    },
  };
  return clock;
}
