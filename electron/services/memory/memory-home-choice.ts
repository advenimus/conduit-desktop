/**
 * Picking the memory home in Settings, Memory (spec M4.2, M4.7): the choices are the open personal
 * vaults, never a team vault, and the pick is kept per computer as a file and its lineage.
 */

import type { HomeVault } from './default-home.js';
import type { MemoryVaultRegistry } from './app-memory.js';
import { MemoryError, type MemoryPorts } from './memory-store.js';

export interface MemoryHomeView {
  /** The personal vaults the home can be. */
  choices: { id: string; name: string }[];
  /** The vault that holds "about you" memories now; null when the user has no personal vault. */
  current: { id: string | null; name: string; open: boolean } | null;
  /** The user picked it; otherwise it is the default. */
  chosen: boolean;
}

export function memoryHomeView(ports: MemoryPorts, chosen: boolean): MemoryHomeView {
  const home = ports.home();
  return {
    choices: ports.openVaults().filter((ref) => ref.kind === 'personal').map(({ id, name }) => ({ id, name })),
    current: home === null ? null : home.kind === 'open' ? { id: home.ref.id, name: home.ref.name, open: true } : { id: home.id, name: home.name, open: false },
    chosen,
  };
}

const filePathOf = (vault: unknown): string => (vault as { getFilePath(): string }).getFilePath();

/** The home to keep for a pick: null goes back to the default. Only an open personal vault can be picked. */
export function chooseMemoryHome(openVaults: MemoryVaultRegistry, vaultId: string | null): HomeVault | null {
  if (vaultId === null) return null;
  const open = openVaults.list().find((v) => v.id === vaultId);
  if (!open) throw new MemoryError('VAULT_NOT_OPEN', 'That vault is not open. Open it to pick it.');
  if (open.kind !== 'personal') throw new MemoryError('NOT_PERSONAL', 'Memories about you stay in a personal vault, never a team vault.');
  return { path: filePathOf(open.vault), lineageId: open.id };
}
