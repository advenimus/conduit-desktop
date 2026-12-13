/**
 * The memory module's port over the app's open vaults: the vaults a chat reaches, the memory home
 * and every open vault. The home is found among the open personal vaults, never the team vaults.
 */

import { isUsable, type OpenVault } from '../open-vaults.js';
import { vaultFileName, vaultNameOf } from '../vault-name.js';
import { reachesVault, type VaultReach } from '../chats/vault-reach.js';
import type { MemoryHome, MemoryPorts, MemoryVault, MemoryVaultRef, TeamMemoryAnswer } from './memory-store.js';
import type { HomeVault } from './default-home.js';
import type { MemoryUses } from './memory-uses.js';

/** The team switch reader (read with agent trust) and the signed-in account's name. */
export interface TeamMemoryReader {
  agentMemory(vaultId: string): TeamMemoryAnswer;
  person(): string | null;
}

export interface MemoryVaultRegistry {
  list(): readonly OpenVault<unknown>[];
}

function refOf(open: OpenVault<unknown>): MemoryVaultRef {
  const vault = open.vault as MemoryVault;
  return { id: open.id, name: vaultNameOf(open), kind: open.kind, vault, usable: isUsable({ lockReason: open.lockReason, vault }) };
}

/** The file of an open personal vault: how the settings name the memory home. */
export const vaultFilePath = (vault: unknown): string => (vault as { getFilePath(): string }).getFilePath();

function homeAmong(opened: readonly OpenVault<unknown>[], home: HomeVault | null): MemoryHome {
  if (home === null) return null;
  const personal = opened.filter((open) => open.kind === 'personal');
  const open = personal.find((o) => o.id === home.lineageId) ?? personal.find((o) => vaultFilePath(o.vault) === home.path);
  return open ? { kind: 'open', ref: refOf(open) } : { kind: 'closed', id: home.lineageId, name: vaultFileName(home.path) };
}

/**
 * `reach` null: every open vault, as for the user's own Undo. `home`: the memory home as the
 * settings name it. `uses`: the uses kept on this computer. `team`: whether agents may save in each team vault, and who the user is.
 */
export function appMemoryPorts(
  openVaults: MemoryVaultRegistry,
  reach: VaultReach | null,
  home: () => HomeVault | null,
  uses: MemoryUses,
  team: TeamMemoryReader,
  now: () => string = () => new Date().toISOString(),
): MemoryPorts {
  const all = () => openVaults.list().map(refOf);
  return {
    vaults: () => all().filter((ref) => reach === null || reachesVault(reach, ref.id)),
    unopened: () => (reach?.kind === 'chosen' ? reach.vaults.filter((v) => !openVaults.list().some((o) => o.id === v.id)) : []),
    home: () => homeAmong(openVaults.list(), home()),
    openVaults: all,
    teamMemory: (vaultId) => team.agentMemory(vaultId),
    person: () => team.person(),
    uses,
    now,
  };
}
