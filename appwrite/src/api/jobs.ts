import { TABLES, tableSpec } from '../schema/tables.ts';
import { NO_ACCOUNT, type TableSpec } from '../schema/types.ts';
import { inBatches } from './batches.ts';
import { type Caller, Ctx, type NewUser } from './context.ts';
import { Engine } from './engine.ts';
import { hashId } from './codec.ts';
import { ApiError, ConflictError, PartDone } from './errors.ts';
import type { Deps } from './handler.ts';
import type { Filter, Row } from './filters.ts';
import type { Store } from './store.ts';
import { committedMembers, leaveVaults, syncIsTeamMember } from './triggers.ts';
import { UnitOfWork } from './uow.ts';

const SERVICE: Caller = { role: 'service', uid: null, email: null };
const FREE_TIER = 'free';

async function inUnit<T>(deps: Deps, fn: (engine: Engine, ctx: Ctx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const uow = new UnitOfWork(deps.store, deps.now ? deps.now() : Date.now());
    const ctx = new Ctx(SERVICE, uow, deps.directory);
    try {
      const out = await fn(new Engine(ctx, deps.effects), ctx);
      await uow.commit();
      return out;
    } catch (e) {
      if (e instanceof PartDone) {
        attempt = 0;
        continue;
      }
      if (e instanceof ConflictError && attempt < 8) continue;
      throw e;
    }
  }
}

export type { NewUser };

const DAY = 86_400_000;
const PROFILES = tableSpec('user_profiles');
const TEAMS = tableSpec('teams');
const SEATS = tableSpec('team_members');
const VAULT_MEMBERS = tableSpec('team_vault_members');
const REQUESTS = tableSpec('account_deletion_requests');

/** The account has its time from Appwrite's clock and our rows from the function's, so a moment earlier is not older. */
const CLOCK_SLACK_MS = 60_000;

/** Where our records name an account: when each was made, and the team or vault it is about. */
const NAMING: readonly { spec: TableSpec; account: string; made: string; team?: string; vault?: string }[] = [
  { spec: PROFILES, account: 'id', made: 'created_at' },
  { spec: TEAMS, account: 'owner_id', made: 'created_at', team: 'id' },
  { spec: SEATS, account: 'user_id', made: 'joined_at', team: 'team_id' },
  { spec: VAULT_MEMBERS, account: 'user_id', made: 'created_at', vault: 'team_vault_id' },
];

interface AccountRecord {
  account: unknown;
  made: number;
  profile: boolean;
  team?: unknown;
  vault?: unknown;
}

/** What our records name of one account, or of every account. */
async function accountRecords(list: Store['list'], userId?: string): Promise<AccountRecord[]> {
  const found = await Promise.all(NAMING.map(async ({ spec, account, made, team, vault }) => {
    const rows = await list(spec, userId === undefined ? [] : [{ column: account, op: 'eq', value: userId }]);
    return rows.map((r) => ({ account: r[account], made: Date.parse(String(r[made])), profile: spec === PROFILES, team: team && r[team], vault: vault && r[vault] }));
  }));
  return found.flat();
}

const olderThan = (user: Pick<NewUser, '$createdAt'>, records: readonly AccountRecord[]) =>
  records.filter((r) => r.made < Date.parse(user.$createdAt) - CLOCK_SLACK_MS);

/** What records are about, by ID only. */
export function teamsAndVaults(records: readonly AccountRecord[]): string {
  const ids = (of: 'team' | 'vault') => [...new Set(records.map((r) => r[of]).filter(Boolean))].join(', ') || 'none';
  return `Teams: ${ids('team')}. Vaults: ${ids('vault')}.`;
}

/** Older records with the ID of a new account belong to somebody else. */
async function block(deps: Deps, userId: string, older: readonly AccountRecord[]): Promise<void> {
  console.error(`[jobs] new account ${userId} is blocked, because older records have its ID. Support has to look at what it did and delete it. ${teamsAndVaults(older)}`);
  await deps.effects.blockAccount(userId);
}

/** handle_new_user: every account gets a Free profile. */
export async function userCreated(deps: Deps, user: NewUser): Promise<void> {
  const older = await inUnit(deps, async (engine, ctx) => {
    // Accounts that moved here have older records too, but none of them is new.
    if (ctx.uow.now - Date.parse(user.$createdAt) <= DAY) {
      const found = olderThan(user, await accountRecords((spec, filters) => ctx.uow.list(spec, filters), user.$id));
      if (found.length > 0) return found;
    }
    if (await ctx.uow.get(PROFILES, user.$id)) return [];
    const free = await ctx.uow.first(tableSpec('tiers'), [{ column: 'name', op: 'eq', value: FREE_TIER }]);
    const fromPrefs = typeof user.prefs?.display_name === 'string' ? user.prefs.display_name : null;
    const displayName = fromPrefs || user.name || (user.email ?? '').split('@')[0] || null;
    await engine.insertRow(PROFILES, { id: user.$id, display_name: displayName, tier_id: free?.id ?? null });
    return [];
  });
  if (older.length > 0) await block(deps, user.$id, older);
}

/** Its rows are committed by then, and an account that is gone receives nothing, so the clean-up goes on. */
async function goOnWithoutLive(step: Promise<void>): Promise<void> {
  try {
    await step;
  } catch (e) {
    if (!(e instanceof ApiError && e.hint === 'vault_membership_sync_failed')) throw e;
  }
}

/** Support has to move these: nobody can change or cancel the plan of a team without an owner. */
function reportPlanWithoutOwner(teamIds: readonly unknown[]): void {
  for (const id of teamIds) console.error(`[jobs] team ${String(id)} has a plan, but the account of its owner is deleted`);
}

/** An ended team with nobody on it but its owner. Without that account nobody can open its vaults any more. */
export async function endsWithOwner(list: Store['list'], team: Row): Promise<boolean> {
  if (team.stripe_subscription_id !== null) return false;
  const onlyOwner = (rows: readonly Row[]) => rows.every((r) => r.user_id === team.owner_id);
  if (!onlyOwner(await list(SEATS, [{ column: 'team_id', op: 'eq', value: team.id }]))) return false;
  for (const vault of await list(tableSpec('team_vaults'), [{ column: 'team_id', op: 'eq', value: team.id }])) {
    if (!onlyOwner(await list(VAULT_MEMBERS, [{ column: 'team_vault_id', op: 'eq', value: vault.id }]))) return false;
  }
  return true;
}

async function deleteTeam(team: Row, engine: Engine, ctx: Ctx): Promise<void> {
  for (const profile of await ctx.uow.list(PROFILES, [{ column: 'primary_team_id', op: 'eq', value: team.id }])) {
    await engine.updateRow(PROFILES, profile, { primary_team_id: null }, { asService: true });
  }
  await engine.deleteRow(TEAMS, team);
}

/** Deleting an Appwrite user replays the old ON DELETE rules for every table that pointed at auth.users. */
export async function userDeleted(deps: Deps, userId: string): Promise<void> {
  const ofUser = [{ column: 'user_id', op: 'eq' as const, value: userId }];
  const gone: Deps = { ...deps, effects: { ...deps.effects, liveVaultsOf: async () => [] } };
  const unit = (fn: (engine: Engine, ctx: Ctx) => Promise<void>) => goOnWithoutLive(inUnit(gone, fn));

  // Vaults and seats by themselves, so the many other rows of an account do not count against their transactions.
  await unit(async (_engine, ctx) => {
    const rows = await ctx.uow.list(VAULT_MEMBERS, ofUser);
    await leaveVaults(new Set(rows.map((r) => r.team_vault_id)), userId, ctx, gone.effects);
  });
  for (const { id } of await deps.store.list(SEATS, ofUser)) {
    await unit(async (engine, ctx) => {
      const seat = await ctx.uow.get(SEATS, id as string);
      if (seat) await engine.deleteRow(SEATS, seat);
    });
  }
  const owned = () => deps.store.list(TEAMS, [{ column: 'owner_id', op: 'eq', value: userId }]);
  for (const { id } of await owned()) {
    await unit(async (engine, ctx) => {
      // The guard of a new seat, so nobody joins meanwhile.
      await ctx.uow.guard(`team:${String(id)}`);
      const team = await ctx.uow.get(TEAMS, id as string);
      // Support can give the team to somebody else meanwhile.
      if (team?.owner_id === userId && (await endsWithOwner((spec, filters) => ctx.uow.list(spec, filters), team))) await deleteTeam(team, engine, ctx);
    });
    if ((await deps.store.get(TEAMS, id as string)) === null) console.error(`[jobs] team ${String(id)} had ended with nobody on it but its owner, and is deleted with their account`);
  }
  const staying = await owned();
  await unit((engine) => engine.forgetUser(userId, TEAMS));
  reportPlanWithoutOwner(staying.filter((t) => t.stripe_subscription_id !== null).map((t) => t.id));
  for (const t of staying.filter((s) => s.stripe_subscription_id === null)) {
    console.error(`[jobs] team ${String(t.id)} has ended and the account of its owner is deleted, but others still have a seat or a vault on it`);
  }
  // The profile and the request go last, because the nightly run finds an unfinished clean-up by them.
  const last = [PROFILES, REQUESTS];
  for (const spec of [...TABLES.filter((t) => !last.includes(t)), ...last]) await unit((engine) => engine.forgetUser(userId, spec));
}

/** The nightly run starts no other account after this, because the function has 30 seconds for all of its work. */
const ACCOUNTS_UNTIL_MS = 14_000;

/** Accounts are deleted, or made with an ID that is taken, one by one. Many at once mean that Appwrite is not whole, for example halfway through a restore. */
export const MAX_ACCOUNTS_IN_ONE_NIGHT = 5;

export interface DeletedAccounts {
  /** Appwrite says that no account has this ID. */
  gone: string[];
  /** Not listed, but Appwrite did not say so for this ID. */
  unsure: string[];
  /** Rows that name an account that is gone, by table. */
  rows: Record<string, number>;
}

type AccountColumns = readonly (readonly [TableSpec, readonly string[]])[];

/** Every account has a row in one of these for as long as its clean-up is not finished. */
const NIGHTLY_COLUMNS: AccountColumns = [[PROFILES, ['id']], [TEAMS, ['owner_id']], [SEATS, ['user_id']], [REQUESTS, ['user_id']]];

/** Every column that a deleted account leaves. A "restrict" one only says who did something, and stays. */
export const ALL_ACCOUNT_COLUMNS: AccountColumns = TABLES.map((spec) =>
  [spec, (spec.foreignKeys ?? []).filter((fk) => fk.references === 'users' && fk.onDelete !== 'restrict').map((fk) => fk.column)] as const,
).filter(([, columns]) => columns.length > 0);

/** The IDs our records still name although their account seems to be deleted. Reads only. */
export async function findDeletedAccounts(
  deps: Pick<Deps, 'store' | 'directory'>,
  { columns = NIGHTLY_COLUMNS, inTime = () => true }: { columns?: AccountColumns; inTime?: () => boolean } = {},
): Promise<DeletedAccounts> {
  const named = await Promise.all(columns.map(async ([spec, of]) => ({ table: spec.name, rows: (await deps.store.list(spec, [])).map((r) => of.map((c) => r[c] as string | null)) })));
  const ids = [...new Set(named.flatMap((n) => n.rows.flat()))].filter((id): id is string => id !== null && id !== NO_ACCOUNT);
  const listed = await deps.directory.emails(ids);
  if (listed.size === 0) return { gone: [], unsure: ids, rows: {} };
  const found: DeletedAccounts = { gone: [], unsure: [], rows: {} };
  await inBatches(ids.filter((id) => !listed.has(id)), async (id) => {
    if (!inTime()) return void found.unsure.push(id);
    try {
      // The list only narrows it down. Nothing goes unless Appwrite says so for this ID.
      if (await deps.directory.isGone(id)) found.gone.push(id);
    } catch (e) {
      console.error(`[jobs] account ${id} not read:`, e instanceof Error ? e.message : e);
      found.unsure.push(id);
    }
  });
  const gone = new Set<string | null>(found.gone);
  for (const { table, rows } of named) {
    const count = rows.filter((r) => r.some((id) => gone.has(id))).length;
    if (count > 0) found.rows[table] = count;
  }
  return found;
}

/** The delete event comes once at most, so what it did not finish is finished here. */
async function finishDeletedAccounts(deps: Deps, inTime: () => boolean): Promise<{ accounts: number; accounts_held: number }> {
  const { gone, unsure } = await findDeletedAccounts(deps, { inTime });
  const tooMany = gone.length + unsure.length > MAX_ACCOUNTS_IN_ONE_NIGHT;
  const held = tooMany ? [...gone, ...unsure] : unsure;
  if (held.length > 0) console.error(`[jobs] ${held.length} accounts may be deleted and nothing of them was touched: ${held.join(', ')}`);
  let finished = 0;
  for (const id of tooMany ? [] : gone) {
    if (!inTime()) break;
    try {
      await userDeleted(deps, id);
      finished++;
    } catch (e) {
      console.error(`[jobs] clean-up of deleted account ${id} not finished:`, e instanceof Error ? e.message : e);
    }
  }
  return { accounts: finished, accounts_held: held.length };
}

/** Accounts that moved here in October 2026 were made after their own records. Nobody who moved is ever blocked. */
const MOVED_UNTIL = '2026-10-18T00:00:00.000Z';

export interface AccountWithOlder {
  id: string;
  older: AccountRecord[];
}

export interface NewAccounts {
  /** Older records have their ID. */
  reused: AccountWithOlder[];
  /** The same, but with a profile of their own. They can hold the records by right, so only a person can tell. */
  toCheck: AccountWithOlder[];
  noProfile: NewUser[];
}

/** What the create event can have left undone for the open accounts. Reads only. */
export async function findUnfinished(deps: Pick<Deps, 'store' | 'directory'>): Promise<NewAccounts> {
  const accounts = await deps.directory.openSince(MOVED_UNTIL);
  const records = new Map<unknown, AccountRecord[]>(accounts.map((a) => [a.$id, []]));
  for (const r of await accountRecords((spec, filters) => deps.store.list(spec, filters))) records.get(r.account)?.push(r);
  const found: NewAccounts = { reused: [], toCheck: [], noProfile: [] };
  for (const a of accounts) {
    const all = records.get(a.$id)!;
    const older = olderThan(a, all);
    const ownProfile = all.some((r) => r.profile && !older.includes(r));
    if (older.length > 0) found[ownProfile ? 'toCheck' : 'reused'].push({ id: a.$id, older });
    else if (!ownProfile) found.noProfile.push(a);
  }
  return found;
}

/** The create event comes once at most, so what it did not finish is finished here. */
async function finishNewAccounts(deps: Deps, inTime: () => boolean): Promise<Record<string, number>> {
  const { reused, noProfile } = await findUnfinished(deps);
  return { ...(await blockAll(deps, reused, inTime)), ...(await makeProfiles(deps, noProfile, inTime)) };
}

/** Without a profile nobody can buy a plan. */
async function makeProfiles(deps: Deps, users: readonly NewUser[], inTime: () => boolean): Promise<{ profiles_made: number; profiles_not_made: number }> {
  let made = 0;
  for (const user of users) {
    if (!inTime()) break;
    try {
      await userCreated(deps, user);
      made++;
    } catch (e) {
      console.error(`[jobs] profile of account ${user.$id} not made:`, e instanceof Error ? e.message : e);
    }
  }
  return { profiles_made: made, profiles_not_made: users.length - made };
}

async function blockAll(deps: Deps, found: readonly AccountWithOlder[], inTime: () => boolean): Promise<{ accounts_blocked: number; accounts_not_blocked: number }> {
  if (found.length > MAX_ACCOUNTS_IN_ONE_NIGHT) {
    console.error(`[jobs] ${found.length} new accounts have the ID of older records and none was blocked: ${found.map((a) => a.id).join(', ')}`);
    return { accounts_blocked: 0, accounts_not_blocked: found.length };
  }
  let blocked = 0;
  for (const { id, older } of found) {
    if (!inTime()) break;
    try {
      await block(deps, id, older);
      blocked++;
    } catch (e) {
      console.error(`[jobs] new account ${id} not blocked:`, e instanceof Error ? e.message : e);
    }
  }
  return { accounts_blocked: blocked, accounts_not_blocked: found.length - blocked };
}

async function correctIsTeamMember(deps: Deps, inTime: () => boolean): Promise<number> {
  const [profiles, seats] = await Promise.all([deps.store.list(PROFILES, []), deps.store.list(SEATS, [])]);
  const seated = new Set(seats.map((s) => s.user_id));
  let corrected = 0;
  for (const { id } of profiles.filter((p) => p.is_team_member !== seated.has(p.id))) {
    if (!inTime()) break;
    await inUnit(deps, async (_engine, ctx) => {
      await ctx.uow.guard(`profile:${String(id)}`);
      await syncIsTeamMember(id, ctx);
    });
    corrected++;
  }
  return corrected;
}

/** The nightly run looks at no other vault after this, so the function has time left for its last jobs. */
const VAULTS_UNTIL_MS = 20_000;

/** Makes the Realtime team of every vault hold exactly the vault's members. It writes no row. */
async function correctLiveAccess(deps: Deps, now: number, inTime: () => boolean): Promise<number> {
  const night = Math.floor(now / DAY);
  // Another order every night, so that each vault has its turn when there are too many for one.
  const order = (id: string) => hashId(`${night}:${id}`);
  const vaults = (await deps.store.list(tableSpec('team_vaults'), [])).map((v) => v.id as string).sort((a, b) => (order(a) < order(b) ? -1 : 1));
  const ctx = new Ctx(SERVICE, new UnitOfWork(deps.store, now), deps.directory);
  let corrected = 0;
  let left = 0;
  await inBatches(vaults, async (id) => {
    if (!inTime()) return void left++;
    try {
      if (await deps.effects.syncVaultMembership(id, committedMembers(ctx, id))) corrected++;
    } catch (e) {
      console.error(`[jobs] live access to vault ${id} not settled:`, e instanceof Error ? e.message : e);
    }
  });
  if (corrected + left > 0) console.error(`[jobs] live access corrected for ${corrected} of ${vaults.length} vaults, ${left} not looked at`);
  return corrected;
}

/** One that cannot be done tonight keeps none of the others from its work. */
export function jobsInto(counts: Record<string, number>) {
  return async (name: string, run: () => Promise<Record<string, number>>): Promise<void> => {
    try {
      Object.assign(counts, await run());
    } catch (e) {
      console.error(`[jobs] ${name} not done:`, e instanceof Error ? e.message : e);
      counts.jobs_failed = (counts.jobs_failed ?? 0) + 1;
    }
  };
}

/** The two pg_cron jobs, and what other work left undone. `now` is when the function started, because its time counts from there. */
export async function nightly(deps: Deps, now = (deps.now ?? Date.now)(), counts: Record<string, number> = {}): Promise<Record<string, number>> {
  const clock = deps.now ?? Date.now;
  const before = (ms: number) => () => clock() - now < ms;
  const inTime = before(ACCOUNTS_UNTIL_MS);
  const job = jobsInto(counts);
  const purge = (table: string, column: string, before: number, only: readonly Filter[] = []) => job(`clean-up of ${table}`, async () => {
    const spec = tableSpec(table);
    const rows = await deps.store.list(spec, [...only, { column, op: 'lt', value: new Date(before).toISOString() }]);
    for (let i = 0; i < rows.length; i += 90) {
      await inUnit(deps, async (engine) => {
        for (const r of rows.slice(i, i + 90)) await engine.deleteRow(spec, r);
      });
    }
    return { [table]: rows.length };
  });
  await purge('vault_audit_log', 'created_at', now - 730 * DAY);
  await purge('personal_vault_sessions', 'heartbeat_at', now - 30 * DAY);
  await purge('rate_limits', 'updated_at', now - DAY);
  await purge('device_auth_requests', 'created_at', now - DAY);
  await purge('pairings', 'expires_at', now, [{ column: 'status', op: 'eq', value: 'pending' }]);
  await job('is_team_member', async () => ({ is_team_member: await correctIsTeamMember(deps, inTime) }));
  await job('report of teams without an owner', async () => {
    const unowned = await deps.store.list(TEAMS, [{ column: 'owner_id', op: 'eq', value: NO_ACCOUNT }, { column: 'stripe_subscription_id', op: 'isnot', value: null }]);
    reportPlanWithoutOwner(unowned.map((t) => t.id));
    return {};
  });
  await job('check of new accounts', () => finishNewAccounts(deps, inTime));
  await job('clean-up of deleted accounts', () => finishDeletedAccounts(deps, inTime));
  await job('live access', async () => ({ live_access: await correctLiveAccess(deps, now, before(VAULTS_UNTIL_MS)) }));
  return counts;
}
