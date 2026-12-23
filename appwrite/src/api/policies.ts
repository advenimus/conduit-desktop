import { tableSpec } from '../schema/tables.ts';
import type { Ctx } from './context.ts';
import type { Filter, Row } from './filters.ts';
import { guardVault } from './vault-version.ts';

// Port of the prod RLS policies (pg_policies, 2026-10-14). A missing entry means no policy for that
// command, which Postgres treats as "deny" for signed-in users. The service caller skips all of this.

type Check = (row: Row, ctx: Ctx) => Promise<boolean>;
/** Alternatives of database filters, any of which a row may match. */
type Scope = (ctx: Ctx) => Promise<Filter[][]>;

export interface TablePolicy {
  select?: Check;
  insert?: Check;
  /** UPDATE ... USING, on the existing row. */
  update?: Check;
  /** UPDATE ... WITH CHECK, on the new row. Postgres reuses USING when a policy has none. */
  updateCheck?: Check;
  delete?: Check;
  /**
   * Narrows a signed-in caller's read (and the rows an update or delete looks at) in the database,
   * before the row rules run. Every row `select` shows matches at least one alternative; an empty
   * list means `select` shows nothing. No scope reads the whole table.
   */
  scope?: Scope;
}

const RANK: Record<string, number> = { admin: 3, editor: 2, viewer: 1 };
const rank = (role: string | null | undefined): number => (role ? (RANK[role] ?? 1) : 1);
const own = (column: string): Check => async (row, ctx) => ctx.uid !== null && row[column] === ctx.uid;
const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : null);

// Appwrite caps the values of one query; a longer list is split into alternatives.
const IN_CHUNK = 100;
const eq = (column: string, value: unknown): Filter => ({ column, op: 'eq', value });
const anyOf = (column: string, values: readonly unknown[]): Filter[][] => {
  const unique = [...new Set(values)];
  const sets: Filter[][] = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) sets.push([{ column, op: 'in', value: unique.slice(i, i + IN_CHUNK) }]);
  return sets;
};
const ownScope = (column: string): Scope => async (ctx) => (ctx.uid === null ? [] : [[eq(column, ctx.uid)]]);
const callerVaults = (column: string): Scope => async (ctx) => anyOf(column, await ctx.callerVaultIds());
const callerTeams = (column: string, adminOnly = false): Scope => async (ctx) => anyOf(column, await ctx.callerTeamIds(adminOnly));
const either = (...scopes: Scope[]): Scope => async (ctx) => {
  const out: Filter[][] = [];
  for (const scope of scopes) out.push(...(await scope(ctx)));
  return out;
};
/** Invitation addresses are stored in lower case (the team_invitations trigger). */
const invitedAs: Scope = async (ctx) => {
  const email = await ctx.callerEmail();
  return email ? anyOf('email', [email, email.toLowerCase()]) : [];
};
/** Accounts on a team the caller administers, the caller included. */
const adminTeammates: Scope = async (ctx) => {
  const teams = await ctx.callerTeamIds(true);
  if (teams.length === 0) return [];
  const members = await ctx.uow.list(tableSpec('team_members'), [{ column: 'team_id', op: 'in', value: teams }]);
  return anyOf('user_id', members.map((m) => m.user_id));
};
/** A storage path in the caller's own folder of a bucket. */
const inOwnFolder = (ctx: Ctx, path: unknown): boolean =>
  ctx.uid !== null && typeof path === 'string' && path.startsWith(`${ctx.uid}/`) && path.length > ctx.uid.length + 1;

/** public.user_can_access_folder: the folder grant (or the nearest ancestor's) can only lower the vault role. */
export async function folderRole(ctx: Ctx, vaultId: unknown, folderId: unknown, userId: unknown): Promise<string | null> {
  const vaultRole = await ctx.vaultRole(vaultId, userId);
  if (vaultRole === null) return null;
  const perms = tableSpec('vault_folder_permissions');
  const folders = tableSpec('vault_folders');
  const grant = async (fid: unknown) =>
    typeof fid === 'string'
      ? ((await ctx.uow.first(perms, [
          { column: 'vault_id', op: 'eq', value: vaultId },
          { column: 'folder_id', op: 'eq', value: fid },
          { column: 'user_id', op: 'eq', value: userId },
        ]))?.role as string | undefined) ?? null
      : null;
  let role = await grant(folderId);
  if (role === null && typeof folderId === 'string') {
    const seen = new Set<string>([folderId]);
    const start = await ctx.uow.get(folders, folderId);
    let parent = start && start.vault_id === vaultId ? (start.parent_id as string | null) : null;
    while (parent && !seen.has(parent) && role === null) {
      seen.add(parent);
      role = await grant(parent);
      if (role !== null) break;
      parent = ((await ctx.uow.get(folders, parent))?.parent_id as string | null) ?? null;
    }
  }
  if (role === null) return vaultRole;
  return rank(role) < rank(vaultRole) ? role : vaultRole;
}

/** public.team_vault_folder_writable */
export async function folderWritable(ctx: Ctx, vaultId: unknown, folderId: unknown): Promise<boolean> {
  if (folderId === null || folderId === undefined) return true;
  const role = (await folderRole(ctx, vaultId, folderId, ctx.uid)) ?? 'viewer';
  return role === 'admin' || role === 'editor';
}

const vaultEditor = async (vaultId: unknown, ctx: Ctx) => {
  const role = await ctx.vaultRole(vaultId, ctx.uid);
  return role === 'admin' || role === 'editor';
};

/** A password history row is written as its entry is: in a folder the caller may write. */
const historyWritable: Check = async (row, ctx) => {
  if (!(await ctx.isVaultMember(row.vault_id, ctx.uid)) || !(await vaultEditor(row.vault_id, ctx))) return false;
  const entry = typeof row.entry_id === 'string' ? await ctx.uow.get(tableSpec('vault_entries'), row.entry_id) : null;
  return folderWritable(ctx, row.vault_id, entry && entry.vault_id === row.vault_id ? entry.folder_id : null);
};

const ownLock: Check = async (row, ctx) => ctx.uid !== null && row.locked_by === ctx.uid && (await ctx.isVaultMember(row.vault_id, ctx.uid));

/** Desktop 0.18 takes back a vault it could not finish making. Nothing is saved in it by then. */
const ownEmptyVault: Check = async (row, ctx) => {
  if (row.created_by !== ctx.uid || !(await ctx.isTeamAdmin(row.team_id, ctx.uid))) return false;
  await guardVault(ctx, String(row.id));
  return !(await ctx.vaultHasContent(row.id));
};

/** Only the server's clock says when a request nobody answered has run out. */
const ownAndInTime: Check = async (row, ctx) =>
  (await own('user_id')(row, ctx)) && (row.status !== 'pending' || Date.parse(String(row.expires_at)) > ctx.uow.now);

export const POLICIES: Record<string, TablePolicy> = {
  tiers: {
    select: async (_row, ctx) => ctx.caller.role === 'authenticated',
  },
  user_profiles: {
    scope: ownScope('id'),
    select: own('id'),
    update: own('id'),
  },
  teams: {
    scope: either(callerTeams('id'), ownScope('owner_id')),
    select: async (row, ctx) => (await own('owner_id')(row, ctx)) || (await ctx.isTeamMember(row.id, ctx.uid)),
    update: async (row, ctx) => (await own('owner_id')(row, ctx)) && (await ctx.isTeamMember(row.id, ctx.uid)),
  },
  // Read only: a change also moves the person's plan and the team's billing, which the website's server does.
  team_members: {
    scope: callerTeams('team_id'),
    select: async (row, ctx) => ctx.isTeamMember(row.team_id, ctx.uid),
  },
  team_invitations: {
    scope: either(callerTeams('team_id', true), invitedAs),
    select: async (row, ctx) =>
      (await ctx.isTeamAdmin(row.team_id, ctx.uid)) || (lower(row.email) !== null && lower(row.email) === lower(await ctx.callerEmail())),
    update: async (row, ctx) => lower(row.email) !== null && lower(row.email) === lower(await ctx.callerEmail()),
  },
  team_vaults: {
    scope: either(callerTeams('team_id'), callerVaults('id')),
    select: async (row, ctx) => (await ctx.isTeamMember(row.team_id, ctx.uid)) || (await ctx.isVaultMember(row.id, ctx.uid)),
    insert: async (row, ctx) => row.created_by === ctx.uid && (await ctx.isTeamAdmin(row.team_id, ctx.uid)),
    update: async (row, ctx) => ctx.isTeamAdmin(row.team_id, ctx.uid),
    delete: ownEmptyVault,
  },
  team_vault_members: {
    scope: either(ownScope('user_id'), callerVaults('team_vault_id')),
    select: async (row, ctx) => row.user_id === ctx.uid || (await ctx.isVaultMember(row.team_vault_id, ctx.uid)),
    insert: async (row, ctx) => {
      const vault = await ctx.teamVault(row.team_vault_id);
      if (!vault || !(await ctx.isTeamMember(vault.team_id, row.user_id))) return false;
      if (await ctx.managesVault(row.team_vault_id, ctx.uid)) return true;
      return (
        !(await ctx.vaultHasMembers(row.team_vault_id)) &&
        !(await ctx.vaultHasContent(row.team_vault_id)) &&
        row.user_id === ctx.uid &&
        row.role === 'admin' &&
        vault.created_by === ctx.uid &&
        (await ctx.isTeamAdmin(vault.team_id, ctx.uid))
      );
    },
    update: async (row, ctx) => ctx.managesVault(row.team_vault_id, ctx.uid),
    delete: async (row, ctx) => ctx.managesVault(row.team_vault_id, ctx.uid),
  },
  vault_key_wraps: {
    scope: either(ownScope('user_id'), callerVaults('team_vault_id')),
    select: async (row, ctx) => row.user_id === ctx.uid || (await ctx.isVaultAdmin(row.team_vault_id, ctx.uid)),
    insert: async (row, ctx) => {
      if (!(await ctx.managesVault(row.team_vault_id, ctx.uid))) return false;
      const vault = await ctx.teamVault(row.team_vault_id);
      return vault !== null && (await ctx.isTeamMember(vault.team_id, row.user_id));
    },
    delete: async (row, ctx) => ctx.managesVault(row.team_vault_id, ctx.uid),
  },
  vault_entries: {
    scope: callerVaults('vault_id'),
    select: async (row, ctx) => (await ctx.vaultRole(row.vault_id, ctx.uid)) !== null,
    insert: async (row, ctx) =>
      (await vaultEditor(row.vault_id, ctx)) && row.updated_by === ctx.uid && (await folderWritable(ctx, row.vault_id, row.folder_id)),
    update: async (row, ctx) => (await vaultEditor(row.vault_id, ctx)) && (await folderWritable(ctx, row.vault_id, row.folder_id)),
    updateCheck: async (row, ctx) =>
      (await vaultEditor(row.vault_id, ctx)) && row.updated_by === ctx.uid && (await folderWritable(ctx, row.vault_id, row.folder_id)),
    delete: async (row, ctx) => (await ctx.vaultRole(row.vault_id, ctx.uid)) === 'admin',
  },
  vault_folders: {
    scope: callerVaults('vault_id'),
    select: async (row, ctx) => (await ctx.vaultRole(row.vault_id, ctx.uid)) !== null,
    insert: async (row, ctx) => (await vaultEditor(row.vault_id, ctx)) && (await folderWritable(ctx, row.vault_id, row.parent_id)),
    // A folder's grant covers the folder itself: moving, renaming or deleting it needs write access there,
    // and it may only move into a folder the caller can write.
    update: async (row, ctx) => (await vaultEditor(row.vault_id, ctx)) && (await folderWritable(ctx, row.vault_id, row.id)),
    updateCheck: async (row, ctx) => (await vaultEditor(row.vault_id, ctx)) && (await folderWritable(ctx, row.vault_id, row.parent_id)),
    delete: async (row, ctx) => (await ctx.vaultRole(row.vault_id, ctx.uid)) === 'admin',
  },
  vault_folder_permissions: {
    scope: callerVaults('vault_id'),
    select: async (row, ctx) => ctx.isVaultMember(row.vault_id, ctx.uid),
    insert: async (row, ctx) => ctx.managesVault(row.vault_id, ctx.uid),
    update: async (row, ctx) => ctx.managesVault(row.vault_id, ctx.uid),
    delete: async (row, ctx) => ctx.managesVault(row.vault_id, ctx.uid),
  },
  vault_password_history: {
    scope: callerVaults('vault_id'),
    select: async (row, ctx) => ctx.isVaultMember(row.vault_id, ctx.uid),
    insert: historyWritable,
    update: historyWritable,
    delete: async (row, ctx) => ctx.isVaultAdmin(row.vault_id, ctx.uid),
  },
  vault_audit_log: {
    scope: callerTeams('team_id', true),
    select: async (row, ctx) => ctx.isTeamAdmin(row.team_id, ctx.uid),
    insert: async (row, ctx) => row.actor_id === ctx.uid && (await ctx.isTeamMember(row.team_id, ctx.uid)),
  },
  vault_locks: {
    scope: callerVaults('vault_id'),
    select: async (row, ctx) => (await ctx.vaultRole(row.vault_id, ctx.uid)) !== null,
    insert: ownLock,
    update: ownLock,
    delete: async (row, ctx) =>
      row.locked_by === ctx.uid || (typeof row.expires_at === 'string' && Date.parse(row.expires_at) < ctx.uow.now),
  },
  user_public_keys: {
    scope: either(ownScope('user_id'), adminTeammates),
    select: async (row, ctx) => row.user_id === ctx.uid || (await ctx.sharesTeamAsAdmin(ctx.uid, row.user_id)),
    insert: own('user_id'),
    update: own('user_id'),
    delete: own('user_id'),
  },
  user_key_backups: {
    scope: ownScope('user_id'),
    select: own('user_id'),
    insert: own('user_id'),
    update: own('user_id'),
  },
  device_auth_requests: {
    scope: ownScope('user_id'),
    select: ownAndInTime,
    insert: own('user_id'),
    update: ownAndInTime,
  },
  feedback_submissions: {
    scope: ownScope('user_id'),
    select: own('user_id'),
    insert: async (row, ctx) =>
      (await own('user_id')(row, ctx)) &&
      (row.log_file_path === null || row.log_file_path === undefined || inOwnFolder(ctx, row.log_file_path)) &&
      (row.screenshot_paths === null || row.screenshot_paths === undefined ||
        (Array.isArray(row.screenshot_paths) && row.screenshot_paths.every((p) => inOwnFolder(ctx, p)))),
  },
  personal_vault_sessions: {
    scope: ownScope('user_id'),
    select: own('user_id'),
  },
  personal_vault_owners: {
    scope: ownScope('owner_id'),
    select: own('owner_id'),
  },
  pairings: {
    scope: ownScope('user_id'),
    select: own('user_id'),
  },
};

export function policyFor(table: string): TablePolicy {
  return Object.hasOwn(POLICIES, table) ? POLICIES[table]! : {};
}
