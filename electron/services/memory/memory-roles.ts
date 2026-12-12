/** The user's role in each open team vault, as the server lists the vault's members (spec M4.7). */

import type { MemoryVaultRegistry } from './app-memory.js';
import type { VaultRole } from './memory-overview-model.js';
import type { VaultRoles } from './memory-overview.js';

type Members = (teamVaultId: string) => Promise<readonly { user_id: string; role: VaultRole }[]>;

/** A vault the server cannot answer for, or that the user is not a member of, has no role: read only. */
export async function vaultRolesOf(openVaults: MemoryVaultRegistry, listMembers: Members, userId: string | null): Promise<VaultRoles> {
  const known = new Map<string, VaultRole>();
  if (userId !== null) {
    await Promise.all(
      openVaults.list().filter((v) => v.kind === 'team').map(async (v) => {
        try {
          const mine = (await listMembers(v.id)).find((m) => m.user_id === userId);
          if (mine) known.set(v.id, mine.role);
        } catch (err) {
          console.warn('[memory] could not read the members of a team vault; it stays read only', { name: err instanceof Error ? err.name : 'Error' });
        }
      }),
    );
  }
  return (vault) => known.get(vault.id) ?? null;
}
