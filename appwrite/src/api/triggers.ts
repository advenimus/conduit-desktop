import { DEVICE_REQUEST_SECONDS, tableSpec } from '../schema/tables.ts';
import { Ctx } from './context.ts';
import { UnitOfWork } from './uow.ts';
import { inBatches } from './batches.ts';
import { ApiError, ConflictError } from './errors.ts';
import type { Row } from './filters.ts';
import { guardVault, staleKey } from './vault-version.ts';

// Port of the prod triggers (pg_trigger, 2026-10-14). BEFORE hooks may change the row or throw;
// AFTER hooks run inside the same unit of work, so their writes commit together with the statement.

/** Things that happen outside the database once the write has committed. */
export interface Effects {
  /** Makes the vault's Realtime team hold exactly these members (user ID to role), read again as often as needed. Says whether it had to change one. */
  syncVaultMembership(vaultId: string, members: () => Promise<ReadonlyMap<string, string>>): Promise<boolean>;
  /** The vaults whose Realtime team holds this account now. */
  liveVaultsOf(userId: string): Promise<string[]>;
  newUserProfile(userId: string): Promise<void>;
  /** The account can no longer sign in, and its sessions are gone. */
  blockAccount(userId: string): Promise<void>;
  feedbackSubmitted(row: Row): Promise<void>;
  /** Bytes of a cloud_files row that is gone (removed, replaced, or its owner deleted). */
  fileReleased(bucket: string, fileId: string): Promise<void>;
}

export interface Hooks {
  beforeInsert?: (row: Row, ctx: Ctx) => Promise<Row>;
  beforeUpdate?: (oldRow: Row, newRow: Row, ctx: Ctx, fx: Effects) => Promise<Row>;
  afterInsert?: (row: Row, ctx: Ctx, fx: Effects) => Promise<void>;
  afterUpdate?: (oldRow: Row, newRow: Row, ctx: Ctx, fx: Effects) => Promise<void>;
  /** For what must be written before the row goes: a long write may stop in between, and a retry no longer finds the row. */
  beforeDelete?: (row: Row, ctx: Ctx, fx: Effects) => Promise<void>;
  afterDelete?: (row: Row, ctx: Ctx, fx: Effects) => Promise<void>;
}

/** Guard scopes taken before a write, so count-based rules can't be raced. */
export function insertScopes(table: string, row: Row): string[] {
  if (table === 'team_members' && typeof row.team_id === 'string') return [`team:${row.team_id}`];
  return [];
}

const changed = (a: Row, b: Row, cols: readonly string[]) => cols.some((c) => JSON.stringify(a[c] ?? null) !== JSON.stringify(b[c] ?? null));
const isUserRole = (ctx: Ctx) => ctx.caller.role === 'authenticated' || ctx.caller.role === 'anon';
const VAULT_RANK: Record<string, number> = { admin: 3, editor: 2 };

/** Realtime team membership lives outside TablesDB, so it follows the committed rows, not this unit's. */
export const committedMembers = (ctx: Ctx, vaultId: string) => () =>
  new Ctx(ctx.caller, new UnitOfWork(ctx.uow.store), ctx.directory).vaultMembers(vaultId);

export function syncVaultAccess(ctx: Ctx, fx: Effects, vaultId: string): void {
  ctx.uow.afterCommitOnce(
    `vault-team:${vaultId}`,
    async () => void (await fx.syncVaultMembership(vaultId, committedMembers(ctx, vaultId))),
    new ApiError('58000', 'Membership changed, but Realtime access could not be confirmed. Contact support.', 503, null, 'vault_membership_sync_failed'),
  );
}

/** For a write that rests on the vault's Realtime team: it waits for the team and is refused without it. */
export async function settleVaultTeam(ctx: Ctx, fx: Effects, vaultId: string, refused: ApiError): Promise<void> {
  try {
    await fx.syncVaultMembership(vaultId, committedMembers(ctx, vaultId));
  } catch (e) {
    console.error('[api] vault team not settled:', e instanceof Error ? e.message : e);
    throw refused;
  }
}

const vaultsOfTeam = (ctx: Ctx, teamId: unknown) => ctx.uow.list(tableSpec('team_vaults'), [{ column: 'team_id', op: 'eq', value: teamId }]);

/** Whoever leaves has seen the vault key, so it needs a new one, unless the vault goes too. */
async function leavesVault(member: Row, ctx: Ctx, fx: Effects): Promise<void> {
  const vault = await ctx.teamVault(member.team_vault_id);
  if (vault) ctx.uow.stage('update', tableSpec('team_vaults'), { ...vault, rotation_pending: true, updated_at: ctx.uow.nowIso() }, undefined, vault);
  syncVaultAccess(ctx, fx, member.team_vault_id as string);
}

/** Guards the vaults whose changes fit in this transaction. The others follow when the operation runs again. */
async function takeVaults(ctx: Ctx, found: readonly unknown[]): Promise<Set<unknown>> {
  if (ctx.uow.hasMoreFirst) return new Set();
  const rows = new Map<unknown, number>();
  for (const id of found) rows.set(id, (rows.get(id) ?? 0) + 1);
  const taken = new Set<unknown>();
  let room = ctx.uow.roomInFirst;
  for (const [id, count] of rows) {
    const cost = count + 2;
    // One that is too large for any transaction goes alone, its limits last.
    if (cost > room && (!ctx.uow.firstIsEmpty || taken.size > 0)) {
      ctx.uow.leaveMoreForLater();
      break;
    }
    taken.add(id);
    room -= cost;
  }
  await Promise.all([...taken].map((id) => guardVault(ctx, id as string)));
  return taken;
}

async function stageWhileRoom(ctx: Ctx, writes: readonly (() => Promise<void> | void)[]): Promise<void> {
  await ctx.uow.stageFirst(async () => {
    for (const write of writes) {
      if (ctx.uow.roomInFirst <= 0) return ctx.uow.leaveMoreForLater();
      await write();
    }
  });
}

/**
 * Takes someone out of vaults: the membership, the keys and the limits of a vault together. What is
 * too much for one transaction leaves limits behind for the next, and those give no access.
 */
export async function leaveVaults(vaultIds: ReadonlySet<unknown>, userId: unknown, ctx: Ctx, fx: Effects): Promise<Set<unknown>> {
  const [members, wraps, grants] = [tableSpec('team_vault_members'), tableSpec('vault_key_wraps'), tableSpec('vault_folder_permissions')];
  const ofUser = [{ column: 'user_id', op: 'eq' as const, value: userId }];
  const held = async (ids: ReadonlySet<unknown>) => {
    const [m, k, g] = await Promise.all([members, wraps, grants].map((spec) => ctx.uow.list(spec, ofUser)));
    return {
      members: m!.filter((r) => ids.has(r.team_vault_id)),
      wraps: k!.filter((r) => ids.has(r.team_vault_id)),
      grants: g!.filter((r) => ids.has(r.vault_id)),
    };
  };
  const found = await held(vaultIds);
  const leaving = await takeVaults(ctx, [...found.members, ...found.wraps, ...found.grants].map((r) => r.team_vault_id ?? r.vault_id));
  const now = await held(leaving);
  await stageWhileRoom(ctx, [
    ...now.members.map((m) => async () => {
      await leavesVault(m, ctx, fx);
      ctx.uow.stage('delete', members, m);
    }),
    ...now.wraps.map((k) => () => ctx.uow.stage('delete', wraps, k)),
    ...now.grants.map((g) => () => ctx.uow.stage('delete', grants, g)),
  ]);
  return leaving;
}

/** An earlier try can have stopped after a vault and before its live rows, so the seat waits for those. */
async function settleLeftVaults(vaultIds: ReadonlySet<unknown>, leaving: ReadonlySet<unknown>, userId: string, ctx: Ctx, fx: Effects): Promise<void> {
  const refused = new ApiError('58000', 'They are still on the team, because their live access to its vaults could not be settled. Try again.', 503, null, 'vault_membership_sync_failed');
  let live: string[];
  try {
    live = await fx.liveVaultsOf(userId);
  } catch (e) {
    console.error('[api] live vaults not read:', e instanceof Error ? e.message : e);
    throw refused;
  }
  await inBatches(live.filter((id) => vaultIds.has(id) && !leaving.has(id)), (id) => settleVaultTeam(ctx, fx, id, refused));
}

type SomeVaults = (ids: ReadonlySet<unknown>) => Promise<ReadonlySet<unknown>>;

const withoutAdminOnTeam = (team: Row, ctx: Ctx): SomeVaults => async (ids) => {
  const seats = new Set((await ctx.uow.list(tableSpec('team_members'), [{ column: 'team_id', op: 'eq', value: team.id }])).map((s) => s.user_id));
  const without = new Set<unknown>();
  await inBatches([...ids], async (id) => {
    const admins = await ctx.uow.list(tableSpec('team_vault_members'), [{ column: 'team_vault_id', op: 'eq', value: id }, { column: 'role', op: 'eq', value: 'admin' }]);
    if (!admins.some((m) => seats.has(m.user_id))) without.add(id);
  });
  return without;
};

/** The owner becomes admin of these vaults they are in, held back in no folder, because no admin could widen their role later. */
async function ownerRunsVaults(team: Row, which: SomeVaults, ctx: Ctx, fx: Effects): Promise<void> {
  const members = tableSpec('team_vault_members');
  const grants = tableSpec('vault_folder_permissions');
  const ofOwner = [{ column: 'user_id', op: 'eq' as const, value: team.owner_id }];
  const limits = async (ids: ReadonlySet<unknown>) => {
    const roles = (await ctx.uow.list(members, ofOwner)).filter((m) => ids.has(m.team_vault_id) && m.role !== 'admin');
    const held = (await ctx.uow.list(grants, ofOwner)).filter((g) => ids.has(g.vault_id));
    const wanted = await which(new Set([...roles.map((m) => m.team_vault_id), ...held.map((g) => g.vault_id)]));
    return { roles: roles.filter((m) => wanted.has(m.team_vault_id)), held: held.filter((g) => wanted.has(g.vault_id)) };
  };
  const found = await limits(new Set((await vaultsOfTeam(ctx, team.id)).map((v) => v.id)));
  const { roles, held } = await limits(await takeVaults(ctx, [...found.roles.map((m) => m.team_vault_id), ...found.held.map((g) => g.vault_id)]));
  await stageWhileRoom(ctx, [
    ...roles.map((m) => () => {
      ctx.uow.stage('update', members, { ...m, role: 'admin' }, undefined, m);
      syncVaultAccess(ctx, fx, m.team_vault_id as string);
    }),
    ...held.map((g) => () => ctx.uow.stage('delete', grants, g)),
  ]);
}

/** The seats go first, because a team without a plan is never looked at again. Guarded, so none can be given meanwhile. */
async function seatsAreGone(team: Row, ctx: Ctx): Promise<void> {
  await ctx.uow.guard(`team:${String(team.id)}`);
  if (await ctx.uow.exists(tableSpec('team_members'), [{ column: 'team_id', op: 'eq', value: team.id }])) {
    throw new ApiError('58000', 'The plan stays on the team, because members are still on it. Take them out and try again.', 503, null, 'team_has_members');
  }
}

async function settleTeamVaults(team: Row, ctx: Ctx, fx: Effects): Promise<void> {
  const refused = new ApiError('58000', 'The plan stays on the team, because live access to its vaults could not be settled. Try again.', 503, null, 'vault_membership_sync_failed');
  await inBatches(await vaultsOfTeam(ctx, team.id), (v) => settleVaultTeam(ctx, fx, v.id as string, refused));
}

/** The longest a vault lock may run ahead; the desktop asks for 60 seconds and renews every 30. */
export const MAX_LOCK_SECONDS = 300;

/**
 * Audit actions the apps write themselves. The rest (vault_delete, invitation_sent, the team switch
 * changes) are written only by the server.
 */
const CLIENT_AUDIT_ACTIONS: ReadonlySet<unknown> = new Set([
  'entry_create', 'entry_update', 'entry_delete', 'entry_view', 'folder_create', 'folder_update', 'folder_delete',
  'member_add', 'member_remove', 'member_role_change', 'vault_create', 'vault_access', 'permission_grant', 'permission_revoke',
  'invitation_accepted', 'invitation_declined', 'vault_trust_granted', 'vault_trust_removed',
]);

async function restrictOnly(row: Row, ctx: Ctx): Promise<Row> {
  const vaultRole = await ctx.vaultRole(row.vault_id, row.user_id);
  if ((VAULT_RANK[String(row.role)] ?? 1) > (VAULT_RANK[vaultRole ?? ''] ?? 1)) {
    throw new ApiError('P0001', 'Folder permission cannot exceed vault role');
  }
  return row;
}

export async function syncIsTeamMember(userId: unknown, ctx: Ctx, leaving?: Row): Promise<void> {
  if (typeof userId !== 'string') return;
  const profiles = tableSpec('user_profiles');
  const profile = await ctx.uow.get(profiles, userId);
  if (!profile) return;
  const seats = await ctx.uow.list(tableSpec('team_members'), [{ column: 'user_id', op: 'eq', value: userId }]);
  const member = seats.some((s) => s.id !== leaving?.id);
  if (profile.is_team_member !== member) ctx.uow.stage('update', profiles, { ...profile, is_team_member: member }, undefined, profile);
}

export const HOOKS: Record<string, Hooks> = {
  team_members: {
    beforeInsert: async (row, ctx) => {
      const team = await ctx.uow.get(tableSpec('teams'), String(row.team_id));
      if (!team) throw new ApiError('23503', 'team not found');
      if (team.stripe_subscription_id === null) throw new ApiError('23514', 'team_inactive: this team has no active plan');
      const count = (await ctx.uow.list(tableSpec('team_members'), [{ column: 'team_id', op: 'eq', value: row.team_id }])).length;
      if (count >= Number(team.max_seats)) throw new ApiError('23514', `team_full: all ${String(team.max_seats)} seats are in use`);
      return row;
    },
    beforeUpdate: async (oldRow, newRow) => {
      if (changed(oldRow, newRow, ['id', 'team_id', 'user_id'])) throw new ApiError('42501', 'a team member row cannot move');
      return newRow;
    },
    afterInsert: async (row, ctx) => syncIsTeamMember(row.user_id, ctx),
    beforeDelete: async (row, ctx) => syncIsTeamMember(row.user_id, ctx, row),
    afterDelete: async (row, ctx, fx) => {
      if (await ctx.mayHoldVaults(row.team_id, row.user_id)) return;
      // cleanup_removed_team_member: drop the user's vault rights in this team, all of them before the seat.
      const vaultIds = new Set((await vaultsOfTeam(ctx, row.team_id)).map((v) => v.id));
      if (vaultIds.size === 0) return;
      ctx.uow.requireSingleTransaction();
      const leaving = await leaveVaults(vaultIds, row.user_id, ctx, fx);
      // Without the seat a second try would find nothing to finish. A team that goes takes its vaults with it.
      if (await ctx.uow.get(tableSpec('teams'), row.team_id as string)) ctx.uow.sendFirstAlone();
      if (!ctx.uow.hasMoreFirst) await settleLeftVaults(vaultIds, leaving, row.user_id as string, ctx, fx);
    },
  },
  teams: {
    beforeUpdate: async (oldRow, newRow, ctx, fx) => {
      if (isUserRole(ctx) && changed(oldRow, newRow, ['id', 'slug', 'owner_id', 'max_seats', 'stripe_subscription_id', 'stripe_customer_id', 'created_at', 'agent_trust_allowed', 'agent_memory_allowed'])) {
        throw new ApiError('42501', 'protected column');
      }
      // Before the team row, so a commit that stops half way still finds a plan to end when it is tried again.
      if (oldRow.stripe_subscription_id !== null && newRow.stripe_subscription_id === null) {
        await seatsAreGone(newRow, ctx);
        await ownerRunsVaults(newRow, async (ids) => ids, ctx, fx);
        if (!ctx.uow.hasMoreFirst) await settleTeamVaults(newRow, ctx, fx);
      } else if (oldRow.stripe_subscription_id !== null && oldRow.stripe_subscription_id !== newRow.stripe_subscription_id) {
        // The old plan can have ended without a chance to say so, so its members and admins may be gone.
        await ownerRunsVaults(newRow, withoutAdminOnTeam(newRow, ctx), ctx, fx);
      }
      return newRow;
    },
    // An owner may hold vaults without a seat, so live access goes with the team.
    afterUpdate: async (oldRow, newRow, ctx, fx) => {
      if (oldRow.owner_id === newRow.owner_id) return;
      const ofTeam = new Set((await vaultsOfTeam(ctx, newRow.id)).map((v) => v.id));
      const held = await ctx.uow.list(tableSpec('team_vault_members'), [{ column: 'user_id', op: 'in', value: [oldRow.owner_id, newRow.owner_id] }]);
      for (const m of held) if (ofTeam.has(m.team_vault_id)) syncVaultAccess(ctx, fx, m.team_vault_id as string);
    },
  },
  user_profiles: {
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (
        isUserRole(ctx) &&
        changed(oldRow, newRow, [
          'tier_id', 'is_team_member', 'subscription_status', 'subscription_period_end', 'cancel_at_period_end',
          'trial_ends_at', 'has_used_trial', 'stripe_subscription_id', 'stripe_customer_id', 'abuse_score', 'is_suspended',
          'suspended_reason', 'registration_ip', 'registration_fingerprint', 'primary_team_id', 'created_at',
        ])
      ) {
        throw new ApiError('42501', 'protected column');
      }
      return newRow;
    },
    afterInsert: async (row, ctx, fx) => {
      ctx.uow.afterCommit(() => fx.newUserProfile(row.id as string));
    },
  },
  team_invitations: {
    beforeInsert: async (row) => lowerEmail(row),
    beforeUpdate: async (oldRow, newRow, ctx) => lowerEmail(invitationUpdate(oldRow, newRow, ctx)),
  },
  team_vaults: {
    beforeInsert: async (row, ctx) => {
      if (isUserRole(ctx) && row.key_version !== 1) throw new ApiError('42501', 'a team vault starts at key version 1');
      return row;
    },
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (isUserRole(ctx) && changed(oldRow, newRow, ['team_id', 'created_by', 'key_version', 'rotation_pending'])) {
        throw new ApiError('42501', 'a team vault cannot move, change its creator or activate a key through an update');
      }
      return newRow;
    },
    // Before the commit, so the vault's ID is never known while its Realtime team is still free to take.
    afterInsert: async (row, ctx, fx) => {
      await settleVaultTeam(ctx, fx, row.id as string,
        new ApiError('58000', 'The vault was not created, because its Realtime access could not be set up. Try again.', 503, null, 'vault_team_unavailable'));
    },
  },
  vault_key_wraps: {
    beforeInsert: async (row, ctx) => {
      if (isUserRole(ctx) && row.key_version !== (await ctx.teamVault(row.team_vault_id))?.key_version) staleKey();
      return row;
    },
  },
  team_vault_members: {
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (changed(oldRow, newRow, ['id', 'team_vault_id', 'user_id'])) throw new ApiError('42501', 'a team vault member row cannot move');
      if (isUserRole(ctx) && changed(oldRow, newRow, ['created_at', 'added_by'])) throw new ApiError('42501', 'protected column');
      if (isUserRole(ctx) && oldRow.user_id === ctx.uid && oldRow.role !== newRow.role) {
        throw new ApiError('42501', 'Cannot change your own vault role.');
      }
      return newRow;
    },
    afterInsert: async (row, ctx, fx) => {
      syncVaultAccess(ctx, fx, row.team_vault_id as string);
    },
    afterUpdate: async (oldRow, newRow, ctx, fx) => {
      if (oldRow.role !== newRow.role && newRow.role !== 'admin') {
        ctx.uow.requireSingleTransaction();
        const grants = tableSpec('vault_folder_permissions');
        for (const row of await ctx.uow.list(grants, [
          { column: 'vault_id', op: 'eq', value: newRow.team_vault_id },
          { column: 'user_id', op: 'eq', value: newRow.user_id },
        ])) {
          if ((VAULT_RANK[String(row.role)] ?? 1) > (VAULT_RANK[String(newRow.role)] ?? 1)) ctx.uow.stage('delete', grants, row);
        }
      }
      syncVaultAccess(ctx, fx, newRow.team_vault_id as string);
    },
    beforeDelete: leavesVault,
  },
  vault_entries: {
    beforeInsert: async (row, ctx) => linksInVault('vault_entries', ENTRY_LINKS, row, null, ctx),
    beforeUpdate: async (oldRow, newRow, ctx) => linksInVault('vault_entries', ENTRY_LINKS, newRow, oldRow, ctx),
  },
  vault_folders: {
    beforeInsert: async (row, ctx) => linksInVault('vault_folders', FOLDER_LINKS, row, null, ctx),
    beforeUpdate: async (oldRow, newRow, ctx) => linksInVault('vault_folders', FOLDER_LINKS, newRow, oldRow, ctx),
  },
  vault_folder_permissions: {
    beforeInsert: async (row, ctx) => restrictOnly(await linksInVault('vault_folder_permissions', FOLDER_LINKS_OF_GRANT, row, null, ctx), ctx),
    beforeUpdate: async (oldRow, newRow, ctx) => restrictOnly(await linksInVault('vault_folder_permissions', FOLDER_LINKS_OF_GRANT, newRow, oldRow, ctx), ctx),
  },
  vault_password_history: {
    beforeInsert: async (row, ctx) => {
      const linked = await linksInVault('vault_password_history', HISTORY_LINKS, row, null, ctx);
      return isUserRole(ctx) ? { ...linked, changed_by: ctx.uid } : linked;
    },
    beforeUpdate: async (oldRow, newRow, ctx) => {
      const linked = await linksInVault('vault_password_history', HISTORY_LINKS, newRow, oldRow, ctx);
      return isUserRole(ctx) ? { ...linked, changed_by: oldRow.changed_by } : linked;
    },
  },
  vault_audit_log: {
    beforeInsert: async (row, ctx) => {
      if (!isUserRole(ctx)) return row;
      if (!CLIENT_AUDIT_ACTIONS.has(row.action)) throw new ApiError('42501', `the server writes "${String(row.action)}" audit rows`);
      if (row.team_vault_id !== null && row.team_vault_id !== undefined && (await ctx.teamVault(row.team_vault_id))?.team_id !== row.team_id) {
        throw new ApiError('42501', 'an audit row names a vault of its own team');
      }
      if (row.action === 'vault_trust_granted' && (await ctx.uow.get(tableSpec('teams'), row.team_id as string))?.agent_trust_allowed !== true) {
        throw new ApiError('42501', 'the team does not allow agent trust');
      }
      return { ...row, created_at: ctx.uow.nowIso(), actor_email: (await ctx.callerEmail()) ?? '' };
    },
  },
  vault_locks: {
    beforeInsert: async (row, ctx) => (isUserRole(ctx) ? lockAsCaller(row, ctx) : row),
    beforeUpdate: async (_oldRow, newRow, ctx) => (isUserRole(ctx) ? lockAsCaller(newRow, ctx) : newRow),
  },
  personal_vault_owners: {
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (newRow.owner_id === null && oldRow.owner_id !== null) {
        return { ...newRow, owner_since: null, released_at: newRow.released_at ?? ctx.uow.nowIso(), updated_at: ctx.uow.nowIso() };
      }
      return newRow;
    },
  },
  cloud_files: {
    afterUpdate: async (oldRow, newRow, ctx, fx) => {
      if (oldRow.file_id !== newRow.file_id) ctx.uow.afterCommit(() => fx.fileReleased(oldRow.bucket as string, oldRow.file_id as string));
    },
    afterDelete: async (row, ctx, fx) => {
      ctx.uow.afterCommit(() => fx.fileReleased(row.bucket as string, row.file_id as string));
    },
  },
  device_auth_requests: {
    // Overwritten and not refused, because an app may send its own.
    beforeInsert: async (row, ctx) => ({ ...row, status: 'pending', created_at: ctx.uow.nowIso(), expires_at: ctx.uow.nowIso(DEVICE_REQUEST_SECONDS) }),
    beforeUpdate: answerDeviceRequest,
  },
  feedback_submissions: {
    beforeInsert: async (row, ctx) => (isUserRole(ctx) ? { ...row, user_email: (await ctx.callerEmail()) ?? '' } : row),
    afterInsert: async (row, ctx, fx) => {
      ctx.uow.afterCommit(() => fx.feedbackSubmitted(row));
    },
  },
};

/** `orMissing`: the column has no foreign key, so it may name a row that does not exist. */
type Link = { column: string; table: string; orMissing?: boolean };
const ENTRY_LINKS: readonly Link[] = [
  { column: 'credential_id', table: 'vault_entries' },
  { column: 'folder_id', table: 'vault_folders' },
  { column: 'parent_entry_id', table: 'vault_entries' },
];
const FOLDER_LINKS: readonly Link[] = [{ column: 'parent_id', table: 'vault_folders' }];
const FOLDER_LINKS_OF_GRANT: readonly Link[] = [{ column: 'folder_id', table: 'vault_folders' }];
const HISTORY_LINKS: readonly Link[] = [{ column: 'entry_id', table: 'vault_entries', orMissing: true }];

/** Each link names a row of the same team vault (checked when it is set or changed). */
async function linksInVault(table: string, links: readonly Link[], row: Row, oldRow: Row | null, ctx: Ctx): Promise<Row> {
  for (const { column, table: target, orMissing } of links) {
    const id = row[column];
    if (id === null || id === undefined) continue;
    if (oldRow && oldRow[column] === id && oldRow.vault_id === row.vault_id) continue;
    const linked = await ctx.uow.get(tableSpec(target), String(id));
    if (linked ? linked.vault_id !== row.vault_id : !orMissing) {
      throw new ApiError('23503', `insert or update on table "${table}" violates foreign key constraint "${table}_${column}_fkey"`);
    }
  }
  return row;
}

/** A lock names its holder's confirmed address and runs at most MAX_LOCK_SECONDS ahead. */
async function lockAsCaller(row: Row, ctx: Ctx): Promise<Row> {
  const latest = ctx.uow.nowIso(MAX_LOCK_SECONDS);
  const expires = Date.parse(String(row.expires_at));
  return {
    ...row,
    expires_at: Number.isNaN(expires) || expires > Date.parse(latest) ? latest : row.expires_at,
    user_email: await ctx.callerEmail(),
  };
}

const REQUEST_ANSWER = ['status', 'encrypted_private_key_b64', 'ephemeral_public_key_b64'];
const REQUEST_KEPT = Object.keys(tableSpec('device_auth_requests').columns).filter((c) => !REQUEST_ANSWER.includes(c));

/** A request is approved or denied once, and an answer changes nothing else in it. */
async function answerDeviceRequest(oldRow: Row, newRow: Row, ctx: Ctx): Promise<Row> {
  if (oldRow.status !== 'pending' || (newRow.status !== 'approved' && newRow.status !== 'denied') || changed(oldRow, newRow, REQUEST_KEPT)) {
    throw new ApiError('42501', 'a pending device request can only be approved or denied');
  }
  // Two devices can answer at once, so the second one has to look again.
  await ctx.uow.guard(`device-request:${String(oldRow.id)}`);
  const now = await ctx.uow.get(tableSpec('device_auth_requests'), oldRow.id as string);
  if (now?.status !== 'pending') throw new ConflictError('the device request was answered meanwhile');
  return newRow;
}

/** The invited person may decline a pending invitation; the service writes everything else. */
function invitationUpdate(oldRow: Row, newRow: Row, ctx: Ctx): Row {
  if (!isUserRole(ctx)) return newRow;
  if (changed(oldRow, newRow, ['id', 'team_id', 'email', 'invited_by', 'role', 'token', 'expires_at', 'created_at'])) {
    throw new ApiError('42501', 'only the invitation status can be changed');
  }
  if (oldRow.status !== 'pending' || newRow.status !== 'declined') {
    throw new ApiError('42501', 'only a pending invitation can be declined');
  }
  return newRow;
}

const lowerEmail = (row: Row): Row => (typeof row.email === 'string' ? { ...row, email: row.email.toLowerCase() } : row);

export function hooksFor(table: string): Hooks {
  return Object.hasOwn(HOOKS, table) ? HOOKS[table]! : {};
}
