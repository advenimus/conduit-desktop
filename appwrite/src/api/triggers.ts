import { tableSpec } from '../schema/tables.ts';
import { Ctx } from './context.ts';
import { UnitOfWork } from './uow.ts';
import { ApiError } from './errors.ts';
import type { Row } from './filters.ts';
import { guardVault, staleKey } from './vault-version.ts';

// Port of the prod triggers (pg_trigger, 2026-10-14). BEFORE hooks may change the row or throw;
// AFTER hooks run inside the same unit of work, so their writes commit together with the statement.

/** Things that happen outside the database once the write has committed. */
export interface Effects {
  hasVaultMemberships?(vaultId: string): Promise<boolean>;
  syncVaultMembership(vaultId: string, userId: string, role: string | null): Promise<void>;
  newUserProfile(userId: string): Promise<void>;
  feedbackSubmitted(row: Row): Promise<void>;
  /** Bytes of a cloud_files row that is gone (removed, replaced, or its owner deleted). */
  fileReleased(bucket: string, fileId: string): Promise<void>;
}

export interface Hooks {
  beforeInsert?: (row: Row, ctx: Ctx) => Promise<Row>;
  beforeUpdate?: (oldRow: Row, newRow: Row, ctx: Ctx) => Promise<Row>;
  afterInsert?: (row: Row, ctx: Ctx, fx: Effects) => Promise<void>;
  afterUpdate?: (oldRow: Row, newRow: Row, ctx: Ctx, fx: Effects) => Promise<void>;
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

/** Realtime team membership lives outside TablesDB. A slow notification can otherwise
 * re-add someone after a newer removal. Confirm the committed role after each delivery. */
export function syncVaultAccess(ctx: Ctx, fx: Effects, member: Row, role: string | null): void {
  const id = member.team_vault_id as string;
  const uid = member.user_id as string;
  ctx.uow.afterCommit(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await fx.syncVaultMembership(id, uid, role);
      const latest = new Ctx(ctx.caller, new UnitOfWork(ctx.uow.store), ctx.directory);
      const current = await latest.vaultRole(id, uid);
      if (role === current) return;
      role = current;
    }
    throw new Error('Vault membership changed repeatedly during Realtime sync.');
  }, new ApiError('58000', 'Membership changed, but Realtime access could not be confirmed. Contact support.', 503, null, 'vault_membership_sync_failed'));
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
  const vaultRole = await ctx.rawVaultRole(row.vault_id, row.user_id);
  if ((VAULT_RANK[String(row.role)] ?? 1) > (VAULT_RANK[vaultRole ?? ''] ?? 1)) {
    throw new ApiError('P0001', 'Folder permission cannot exceed vault role');
  }
  return row;
}

async function syncIsTeamMember(userId: unknown, ctx: Ctx): Promise<void> {
  if (typeof userId !== 'string') return;
  const profiles = tableSpec('user_profiles');
  const profile = await ctx.uow.get(profiles, userId);
  if (!profile) return;
  const member = await ctx.uow.exists(tableSpec('team_members'), [{ column: 'user_id', op: 'eq', value: userId }]);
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
    afterDelete: async (row, ctx, fx) => {
      await syncIsTeamMember(row.user_id, ctx);
      // cleanup_removed_team_member: drop the user's vault rights in this team and flag key rotation.
      const vaults = await ctx.uow.list(tableSpec('team_vaults'), [{ column: 'team_id', op: 'eq', value: row.team_id }]);
      const vaultIds = vaults.map((v) => v.id as string);
      if (vaultIds.length === 0) return;
      ctx.uow.requireSingleTransaction();
      for (const id of vaultIds) await guardVault(ctx, id);
      const byUser = (column: string) => [
        { column, op: 'in' as const, value: vaultIds },
        { column: 'user_id', op: 'eq' as const, value: row.user_id },
      ];
      for (const p of await ctx.uow.list(tableSpec('vault_folder_permissions'), byUser('vault_id'))) {
        ctx.uow.stage('delete', tableSpec('vault_folder_permissions'), p);
      }
      for (const w of await ctx.uow.list(tableSpec('vault_key_wraps'), byUser('team_vault_id'))) {
        ctx.uow.stage('delete', tableSpec('vault_key_wraps'), w);
      }
      const gone = await ctx.uow.list(tableSpec('team_vault_members'), byUser('team_vault_id'));
      for (const m of gone) {
        ctx.uow.stage('delete', tableSpec('team_vault_members'), m);
        syncVaultAccess(ctx, fx, m, null);
      }
      for (const v of vaults.filter((v) => gone.some((m) => m.team_vault_id === v.id))) {
        ctx.uow.stage('update', tableSpec('team_vaults'), { ...v, rotation_pending: true, updated_at: ctx.uow.nowIso() }, undefined, v);
      }
    },
  },
  teams: {
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (isUserRole(ctx) && changed(oldRow, newRow, ['id', 'slug', 'owner_id', 'max_seats', 'stripe_subscription_id', 'stripe_customer_id', 'created_at', 'agent_trust_allowed', 'agent_memory_allowed'])) {
        throw new ApiError('42501', 'protected column');
      }
      return newRow;
    },
  },
  user_profiles: {
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (
        isUserRole(ctx) &&
        (changed(oldRow, newRow, [
          'tier_id', 'is_team_member', 'subscription_status', 'subscription_period_end', 'cancel_at_period_end',
          'trial_ends_at', 'has_used_trial', 'stripe_subscription_id', 'abuse_score', 'is_suspended',
          'suspended_reason', 'registration_ip', 'registration_fingerprint',
        ]) ||
          (changed(oldRow, newRow, ['stripe_customer_id']) && oldRow.stripe_customer_id !== null))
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
    beforeUpdate: async (oldRow, newRow, ctx) => lowerEmail(await invitationUpdate(oldRow, newRow, ctx)),
  },
  team_vaults: {
    beforeInsert: async (row, ctx) => {
      if (isUserRole(ctx) && row.key_version !== 1) throw new ApiError('42501', 'a team vault starts at key version 1');
      return row;
    },
    beforeUpdate: async (oldRow, newRow, ctx) => {
      if (isUserRole(ctx) && changed(oldRow, newRow, ['team_id', 'key_version', 'rotation_pending'])) {
        throw new ApiError('42501', 'a team vault cannot move or activate a key through an update');
      }
      return newRow;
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
      if (isUserRole(ctx) && oldRow.user_id === ctx.uid && oldRow.role !== newRow.role) {
        throw new ApiError('42501', 'Cannot change your own vault role.');
      }
      return newRow;
    },
    afterInsert: async (row, ctx, fx) => {
      syncVaultAccess(ctx, fx, row, row.role as string);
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
      syncVaultAccess(ctx, fx, newRow, newRow.role as string);
    },
    afterDelete: async (row, ctx, fx) => {
      syncVaultAccess(ctx, fx, row, null);
    },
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
      return { ...row, actor_email: (await ctx.callerEmail()) ?? '' };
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

/** An admin closes or edits an invitation; the invitee only accepts or declines a pending one. */
async function invitationUpdate(oldRow: Row, newRow: Row, ctx: Ctx): Promise<Row> {
  if (ctx.caller.role !== 'authenticated') return newRow;
  if (changed(oldRow, newRow, ['team_id', 'id'])) throw new ApiError('42501', 'an invitation cannot move to another team');
  if (await ctx.isTeamAdmin(oldRow.team_id, ctx.uid)) {
    if (
      Date.parse(String(newRow.expires_at)) > Date.parse(String(oldRow.expires_at)) ||
      changed(oldRow, newRow, ['token']) ||
      (oldRow.status !== 'pending' && newRow.status === 'pending')
    ) {
      throw new ApiError('42501', 'an invitation cannot be extended or reopened');
    }
    return newRow;
  }
  if (changed(oldRow, newRow, ['email', 'invited_by', 'role', 'token', 'expires_at', 'created_at'])) {
    throw new ApiError('42501', 'only the invitation status can be changed');
  }
  if (oldRow.status !== 'pending' || !['accepted', 'declined'].includes(String(newRow.status))) {
    throw new ApiError('42501', 'only a pending invitation can be accepted or declined');
  }
  return newRow;
}

const lowerEmail = (row: Row): Row => (typeof row.email === 'string' ? { ...row, email: row.email.toLowerCase() } : row);

export function hooksFor(table: string): Hooks {
  return Object.hasOwn(HOOKS, table) ? HOOKS[table]! : {};
}
