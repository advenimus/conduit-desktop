/**
 * The memory module's port over the app's open vaults: the vaults a chat reaches, the memory home
 * and every open vault. Until the memory home can be picked, it is the first open personal vault.
 */

import { isUsable, type OpenVault } from '../open-vaults.js';
import { vaultNameOf } from '../vault-name.js';
import { reachesVault, type VaultReach } from '../chats/vault-reach.js';
import type { MemoryPorts, MemoryVault, MemoryVaultRef } from './memory-store.js';

export interface MemoryVaultRegistry {
  list(): readonly OpenVault<unknown>[];
}

function refOf(open: OpenVault<unknown>): MemoryVaultRef {
  const vault = open.vault as MemoryVault;
  return { id: open.id, name: vaultNameOf(open), kind: open.kind, vault, usable: isUsable({ lockReason: open.lockReason, vault }) };
}

/** `reach` null: every open vault, as for the user's own Undo. */
export function appMemoryPorts(openVaults: MemoryVaultRegistry, reach: VaultReach | null, now: () => string = () => new Date().toISOString()): MemoryPorts {
  const all = () => openVaults.list().map(refOf);
  return {
    vaults: () => all().filter((ref) => reach === null || reachesVault(reach, ref.id)),
    home: () => all().find((ref) => ref.kind === 'personal') ?? null,
    openVaults: all,
    now,
  };
}
