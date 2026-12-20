import { createPublicKey } from 'node:crypto';
import { tableSpec } from '../../schema/tables.ts';
import type { TableSpec } from '../../schema/types.ts';
import { coerce } from '../codec.ts';
import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { ApiError } from '../errors.ts';
import type { Row } from '../filters.ts';
import { ENTRY_CIPHERS, HISTORY_CIPHERS, guardVault, staleKey, staleVault } from '../vault-version.ts';

const VAULTS = tableSpec('team_vaults');
const MEMBERS = tableSpec('team_vault_members');
const WRAPS = tableSpec('vault_key_wraps');
const ENVELOPE_BYTES = 12 + 16; // nonce and authentication tag
const WRAPPED_KEY_BYTES = ENVELOPE_BYTES + 32;

function invalid(): never {
  throw new ApiError('22023', 'Malformed team vault key change.');
}

function object(value: unknown, keys: readonly string[]): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  if (Object.keys(value).length !== keys.length || !keys.every((k) => Object.hasOwn(value, k))) invalid();
  return value as Row;
}

function indexed(raw: unknown, key: string, columns: readonly string[]): Map<string, Row> {
  if (!Array.isArray(raw)) invalid();
  const result = new Map<string, Row>();
  for (const value of raw) {
    const row = object(value, [key, ...columns]);
    const id = row[key];
    if (typeof id !== 'string' || result.has(id)) invalid();
    result.set(id, row);
  }
  return result;
}

function encoded(value: unknown, size?: number): string {
  if (typeof value !== 'string') invalid();
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || (size === undefined ? bytes.length < ENVELOPE_BYTES : bytes.length !== size)) invalid();
  return value;
}

function ephemeralKey(value: unknown): string {
  const key = encoded(value, 44);
  try {
    const parsed = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
    if (parsed.asymmetricKeyType === 'x25519') return key;
  } catch {
    return invalid();
  }
  return invalid();
}

/** The client supplies every row, including tombstones. Only encrypted columns may change. */
async function rewrite(engine: Engine, vaultId: string, table: TableSpec, columns: readonly string[], raw: unknown): Promise<void> {
  const changes = indexed(raw, 'id', ['before', 'after']);
  const rows = await engine.ctx.uow.list(table, [{ column: 'vault_id', op: 'eq', value: vaultId }]);
  if (changes.size !== rows.length) staleVault();
  for (const row of rows) {
    const change = changes.get(row.id as string);
    if (!change) staleVault();
    const before = object(change.before, columns);
    const after = object(change.after, columns);
    const patch: Row = {};
    for (const column of columns) {
      if (before[column] !== row[column]) staleVault();
      if (row[column] === null) {
        if (after[column] !== null) invalid();
      } else {
        if (after[column] === row[column]) invalid();
        patch[column] = encoded(after[column]);
      }
    }
    if (Object.keys(patch).length > 0) await engine.updateRow(table, row, patch);
  }
}

async function addWraps(engine: Engine, vault: Row, next: number, raw: unknown): Promise<void> {
  const ctx = engine.ctx;
  const wraps = indexed(raw, 'user_id', ['ephemeral_public_key_b64', 'encrypted_vek_b64']);
  const scope = [{ column: 'team_vault_id', op: 'eq' as const, value: vault.id }];
  const members = await ctx.uow.list(MEMBERS, scope);
  if (members.length !== wraps.size || await ctx.uow.exists(WRAPS, [...scope, { column: 'key_version', op: 'eq', value: next }])) staleVault();
  for (const member of members) {
    const wrap = wraps.get(member.user_id as string);
    if (!wrap || !(await ctx.isTeamMember(vault.team_id, member.user_id))) staleVault();
    await engine.insertRow(WRAPS, {
      team_vault_id: vault.id, key_version: next, user_id: member.user_id,
      ephemeral_public_key_b64: ephemeralKey(wrap.ephemeral_public_key_b64),
      encrypted_vek_b64: encoded(wrap.encrypted_vek_b64, WRAPPED_KEY_BYTES),
    });
  }
}

/** One server-side transition. The client alone knows the old and new vault keys. */
export async function rotateTeamVaultKey(ctx: Ctx, engine: Engine, args: Row): Promise<{ key_version: number }> {
  const uid = ctx.requireUid();
  const id = coerce(VAULTS, 'id', args.p_vault_id);
  const version = args.p_expected_version;
  if (typeof id !== 'string' || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) invalid();
  await guardVault(ctx, id);
  const vault = await ctx.teamVault(id);
  if (vault) await ctx.uow.guard(`team:${vault.team_id}`);
  if (!vault || !(await ctx.isTeamAdmin(vault.team_id, uid)) || !(await ctx.isVaultAdmin(id, uid))) {
    throw new ApiError('42501', 'Rotating the key requires both team and vault admin rights.');
  }
  if ((await ctx.configValue('team_vault_rotation')) !== true) {
    throw new ApiError('55000', 'Team key rotation is paused. No keys were changed.', 409, null, 'vault_rotation_disabled');
  }
  if (version !== vault.key_version) staleKey();
  ctx.uow.requireSingleTransaction();
  const next = version + 1;
  await addWraps(engine, vault, next, args.p_wraps);
  await rewrite(engine, id, tableSpec('vault_entries'), ENTRY_CIPHERS, args.p_entries);
  await rewrite(engine, id, tableSpec('vault_password_history'), HISTORY_CIPHERS, args.p_history);
  await engine.updateRow(VAULTS, vault, { key_version: next, rotation_pending: false, updated_at: ctx.uow.nowIso() });
  return { key_version: next };
}

/** Serialize membership changes against both rotation and team removal. The caller's
 * own policy still checks bootstrap, vault administration and the recipient's team. */
async function membershipVault(ctx: Ctx, value: unknown): Promise<Row> {
  const id = coerce(VAULTS, 'id', value);
  if (typeof id !== 'string') invalid();
  await guardVault(ctx, id);
  const vault = await ctx.teamVault(id);
  if (!vault) throw new ApiError('42501', 'Cannot change this vault membership.');
  await ctx.uow.guard(`team:${vault.team_id}`);
  ctx.uow.requireSingleTransaction();
  return vault;
}

export async function addTeamVaultMember(ctx: Ctx, engine: Engine, args: Row): Promise<Row> {
  const uid = ctx.requireUid();
  const vault = await membershipVault(ctx, args.p_vault_id);
  const wrap = object(args.p_wrap, ['user_id', 'ephemeral_public_key_b64', 'encrypted_vek_b64']);
  const target = coerce(MEMBERS, 'user_id', wrap.user_id);
  const role = coerce(MEMBERS, 'role', args.p_role);
  if (typeof target !== 'string' || !['admin', 'editor', 'viewer'].includes(String(role))) invalid();
  if (vault.key_version !== args.p_expected_version) staleKey();
  const member = { team_vault_id: vault.id, user_id: target };
  await engine.insertRow(MEMBERS, { ...member, role, added_by: uid });
  await engine.insertRow(WRAPS, {
    ...member, key_version: vault.key_version,
    ephemeral_public_key_b64: ephemeralKey(wrap.ephemeral_public_key_b64),
    encrypted_vek_b64: encoded(wrap.encrypted_vek_b64, WRAPPED_KEY_BYTES),
  });
  return { ...member, key_version: vault.key_version };
}

/** An unsupported client request or a failed bootstrap cannot leave a half-created vault. */
export async function createTeamVault(ctx: Ctx, engine: Engine, args: Row): Promise<Row> {
  const uid = ctx.requireUid();
  const teamId = coerce(VAULTS, 'team_id', args.p_team_id);
  if (typeof teamId !== 'string') invalid();
  await ctx.uow.guard(`team:${teamId}`);
  const vault = await engine.insertRow(VAULTS, {
    team_id: teamId, created_by: uid,
    name: coerce(VAULTS, 'name', args.p_name), description: coerce(VAULTS, 'description', args.p_description),
  });
  await addTeamVaultMember(ctx, engine, {
    p_vault_id: vault.id, p_expected_version: 1, p_role: 'admin', p_wrap: args.p_wrap,
  });
  return vault;
}

export async function removeTeamVaultMember(ctx: Ctx, engine: Engine, args: Row): Promise<Row> {
  const uid = ctx.requireUid();
  const vault = await membershipVault(ctx, args.p_vault_id);
  const target = coerce(MEMBERS, 'user_id', args.p_user_id);
  if (typeof target !== 'string' || target === uid || !(await ctx.isVaultAdmin(vault.id, uid))) {
    throw new ApiError('42501', 'Only a vault admin can remove another vault member.');
  }
  const scope = (column: string) => [
    { column, op: 'eq' as const, value: vault.id },
    { column: 'user_id', op: 'eq' as const, value: target },
  ];
  const member = await ctx.uow.first(MEMBERS, scope('team_vault_id'));
  if (!member) staleVault();
  const grants = tableSpec('vault_folder_permissions');
  for (const row of await ctx.uow.list(grants, scope('vault_id'))) await engine.deleteRow(grants, row);
  for (const row of await ctx.uow.list(WRAPS, scope('team_vault_id'))) await engine.deleteRow(WRAPS, row);
  await engine.deleteRow(MEMBERS, member);
  await engine.updateRow(VAULTS, vault, { rotation_pending: true, updated_at: ctx.uow.nowIso() });
  return { team_vault_id: vault.id, user_id: target, key_version: vault.key_version };
}
