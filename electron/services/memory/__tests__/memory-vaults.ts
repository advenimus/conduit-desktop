// Vaults for memory tests: real vault files opened with a random key (no password stretching),
// listed through the memory module's port the way the app lists the open vaults a chat reaches.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConduitVault } from '../../vault/vault.js';
import { MEMORY_NAME, type MemoryEditor } from '../memory-model.js';
import { newMemoryConfig } from '../memory-seal.js';
import { inMemoryUses, type MemoryUses } from '../memory-uses.js';
import type { MemoryHome, MemoryPorts, MemoryVaultRef } from '../memory-store.js';
import type { TeamMemoryAnswer } from '../memory-reach.js';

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

/** Every call the memory module makes on a vault, by method name: a vault it may not read stays empty. */
const reads = new WeakMap<TestVault, string[]>();

export function readsOf(v: TestVault): readonly string[] {
  return reads.get(v) ?? [];
}

export function forgetReads(...vaults: TestVault[]): void {
  for (const v of vaults) reads.get(v)?.splice(0);
}

function recorded(v: TestVault): ConduitVault {
  if (!reads.has(v)) reads.set(v, []);
  const log = reads.get(v)!;
  return new Proxy(v.vault, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        log.push(String(key));
        return value.apply(target, args);
      };
    },
  });
}

const refOf = (v: TestVault): MemoryVaultRef => ({ id: v.id, name: v.name, kind: v.kind, vault: recorded(v), usable: !v.locked });

export interface PortsOptions {
  /** The vaults the chat reaches; every open vault by default. */
  reach?: readonly TestVault[];
  /** The memory home: a vault, the name of a home that is not open, or none. The first personal vault by default. */
  home?: TestVault | { closed: string; id?: string } | null;
  /** Vaults the chat chose that are not open. */
  unopened?: readonly { id: string; name: string }[];
  /** Whether this account's agents may save in each team vault, by vault id; 'unknown' (not read yet) by default. */
  team?: Readonly<Record<string, TeamMemoryAnswer>>;
  /** The account's name; none by default. */
  person?: string | null;
  /** The uses kept for the chat; empty by default. */
  uses?: MemoryUses;
}

export function portsOf(
  vaults: readonly TestVault[],
  clock: { now: string } = { now: '2026-12-12T10:00:00.000Z' },
  options: PortsOptions = {},
): MemoryPorts {
  const uses = options.uses ?? inMemoryUses();
  const home = options.home !== undefined ? options.home : (vaults.find((v) => v.kind === 'personal') ?? null);
  return {
    vaults: (): MemoryVaultRef[] => (options.reach ?? vaults).map(refOf),
    home: (): MemoryHome => {
      if (home === null) return null;
      return 'closed' in home ? { kind: 'closed', id: home.id ?? null, name: home.closed } : { kind: 'open', ref: refOf(home) };
    },
    unopened: () => options.unopened ?? [],
    openVaults: () => vaults.map(refOf),
    teamMemory: (vaultId) => options.team?.[vaultId] ?? 'unknown',
    person: () => options.person ?? null,
    uses,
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

/** A team memory an agent wrote, as it reaches this device from another team member. */
export function agentTeamMemory(v: TestVault, text: string, editor: MemoryEditor, at: string): string {
  const id = crypto.randomUUID();
  v.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config: newMemoryConfig(v.vault, id, { text, about: 'vault', editor, at, kept: false }) });
  return id;
}


/** The user may write every vault: a team editor everywhere. */
export const anyRole = (): 'editor' => 'editor';
