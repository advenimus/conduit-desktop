import { AppwriteException, type Models } from 'node-appwrite';
import type { ConduitDb } from '../../src/client/index.ts';
import { type VaultTeams, vaultTeamChanges, vaultTeamMemberships } from '../../src/runtime/services.ts';

export interface ReconcileOptions {
  /** Signed in as the service. */
  db: ConduitDb;
  teams: VaultTeams;
  apply: boolean;
  log: (line: string) => void;
}

/** The reconcile call answers with one person's role; the repair itself is for the whole vault. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

async function read<T>(db: ConduitDb, table: string, columns: string): Promise<T[]> {
  const { data, error } = await db.from(table).select(columns);
  if (error) throw new Error(`${table}: ${error.code} ${error.message}`);
  return data as T[];
}

async function memberships(teams: VaultTeams, vaultId: string): Promise<Models.Membership[] | null> {
  try {
    return await vaultTeamMemberships(teams, vaultId);
  } catch (e) {
    if (e instanceof AppwriteException && e.type === 'team_not_found') return null;
    throw e;
  }
}

/** What is wrong with one vault's team, by user ID. Accounts that are gone have none and cannot sign in. */
function whatIsWrong(current: Models.Membership[] | null, wanted: ReadonlyMap<string, string>): string | null {
  if (!current) return 'has no Appwrite team';
  const { others, changed, missing } = vaultTeamChanges(current.filter((m) => m.userId), wanted);
  const parts = [
    ['not a member', others.map((m) => m.userId)],
    ['wrong role', changed.map((m) => m.userId)],
    ['missing', missing.map(([userId]) => userId)],
  ] as const;
  return parts.filter(([, ids]) => ids.length > 0).map(([what, ids]) => `${what}: ${ids.join(', ')}`).join('; ') || null;
}

/** Compares the Appwrite team of every vault with its members and, with `apply`, has the server repair each one. */
export async function reconcileVaultTeams({ db, teams, apply, log }: ReconcileOptions): Promise<{ vaults: number; wrong: number; repaired: number; failed: number }> {
  const vaults = await read<{ id: string; team_id: string }>(db, 'team_vaults', 'id, team_id');
  const found = new Map<string, Models.Membership[] | null>();
  for (const vault of vaults) found.set(vault.id, await memberships(teams, vault.id));
  // Read after the teams, so someone added meanwhile is not reported.
  const rows = await read<{ team_vault_id: string; user_id: string; role: string }>(db, 'team_vault_members', 'team_vault_id, user_id, role');
  const seats = await read<{ team_id: string; user_id: string }>(db, 'team_members', 'team_id, user_id');
  const owners = await read<{ id: string; owner_id: string }>(db, 'teams', 'id, owner_id');
  // The same people as Ctx.vaultHolders.
  const holders = new Set([...seats.map((m) => `${m.team_id}/${m.user_id}`), ...owners.map((t) => `${t.id}/${t.owner_id}`)]);
  const result = { vaults: vaults.length, wrong: 0, repaired: 0, failed: 0 };
  for (const vault of vaults) {
    const members = rows.filter((m) => m.team_vault_id === vault.id && holders.has(`${vault.team_id}/${m.user_id}`));
    const wrong = whatIsWrong(found.get(vault.id)!, new Map(members.map((m) => [m.user_id, m.role])));
    if (wrong) {
      result.wrong++;
      log(`${vault.id} ${wrong}`);
    }
    if (!apply) continue;
    const { error } = await db.rpc('reconcile_vault_membership', { p_vault_id: vault.id, p_user_id: NOBODY });
    if (error) {
      result.failed++;
      log(`${vault.id} not repaired: ${error.code} ${error.hint ?? error.message}`);
    } else if (wrong) result.repaired++;
  }
  return result;
}
