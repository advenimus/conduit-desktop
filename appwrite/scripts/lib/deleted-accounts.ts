import type { Deps } from '../../src/api/handler.ts';
import { ALL_ACCOUNT_COLUMNS, endsWithOwner, findDeletedAccounts, findUnfinished, MAX_ACCOUNTS_IN_ONE_NIGHT, teamsAndVaults, userDeleted } from '../../src/api/jobs.ts';
import type { Row } from '../../src/api/filters.ts';
import { tableSpec } from '../../src/schema/tables.ts';

export interface FinishOptions {
  deps: Deps;
  apply: boolean;
  log: (line: string) => void;
}

/** Lists the accounts that are gone with what our records still hold of each and of all by table, and, with `apply`, finishes their clean-up. Then the new accounts with the ID of older records and those without a profile, which it only lists. */
export async function finishDeletedAccounts({ deps, apply, log }: FinishOptions): Promise<{ gone: number; unsure: number; cleaned: number; failed: number; reused: number; toCheck: number; noProfile: number }> {
  const { gone, unsure, rows } = await findDeletedAccounts(deps, { columns: ALL_ACCOUNT_COLUMNS });
  const result = { gone: gone.length, unsure: unsure.length, cleaned: 0, failed: 0, reused: 0, toCheck: 0, noProfile: 0 };
  const held = (table: string, column: string, id: string): Promise<Row[]> => deps.store.list(tableSpec(table), [{ column, op: 'eq', value: id }]);
  const list: Deps['store']['list'] = (spec, filters) => deps.store.list(spec, filters);
  for (const id of gone) {
    const [vaults, seats, teams, files] = await Promise.all([
      held('team_vault_members', 'user_id', id), held('team_members', 'user_id', id), held('teams', 'owner_id', id), held('cloud_files', 'owner_id', id),
    ]);
    const withPlan = teams.filter((t) => t.stripe_subscription_id !== null).length;
    const ended = (await Promise.all(teams.map((t) => endsWithOwner(list, t)))).filter(Boolean).length;
    log(`${id}: ${vaults.length} vaults, ${seats.length} seats, ${teams.length} owned teams, ${withPlan} of them with a plan, ${ended} to be deleted, ${files.length} cloud files`);
    if (!apply) continue;
    try {
      await userDeleted(deps, id);
      result.cleaned++;
    } catch (e) {
      result.failed++;
      log(`${id} not finished: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  for (const [table, count] of Object.entries(rows)) log(`${table}: ${count} rows`);
  const { reused, toCheck, noProfile } = await findUnfinished(deps);
  for (const { id, older } of reused) log(`${id}: new account, would be blocked by the nightly run, because older records have its ID. ${teamsAndVaults(older)}`);
  if (reused.length > MAX_ACCOUNTS_IN_ONE_NIGHT) log(`${reused.length} are too many for one night, so the nightly run would block none of them`);
  for (const { id, older } of toCheck) log(`${id}: new account with its own profile and older records. The nightly run leaves it alone, so somebody has to check once that these records are really theirs. ${teamsAndVaults(older)}`);
  for (const { $id } of noProfile) log(`${$id}: account without a profile, the nightly run makes one`);
  result.reused = reused.length;
  result.toCheck = toCheck.length;
  result.noProfile = noProfile.length;
  return result;
}
