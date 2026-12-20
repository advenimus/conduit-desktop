import type { Ctx } from './context.ts';
import { ApiError } from './errors.ts';
import type { Row } from './filters.ts';

export const ENTRY_CIPHERS = ['password_encrypted', 'private_key_encrypted', 'totp_secret_encrypted', 'config_encrypted', 'tags_encrypted'] as const;
export const HISTORY_CIPHERS = ['password_encrypted'] as const;

export function staleVault(): never {
  throw new ApiError('40001', 'The team vault changed. Reload it and try again.', 409);
}

export function staleKey(): never {
  throw new ApiError('40001', 'The team vault key changed. Reopen the vault.', 409, null, 'vault_key_stale');
}

/** Take before reading the version, encrypted data, members or wraps that a write depends on. */
export function guardVault(ctx: Ctx, vaultId: string): Promise<void> {
  return ctx.uow.guard(`vault:${vaultId}`);
}

/** The legacy desktop rekeys locally even when its wrap and version writes were refused.
 * Its subsequent upload is indistinguishable from a legitimate version-one write. */
export async function requireCurrentKey(ctx: Ctx, vaultId: unknown, version: unknown): Promise<void> {
  if (version === undefined && !ctx.isService) {
    throw new ApiError('40001', 'Update Conduit before writing team vault data. Keep your local vault until it syncs.', 409, null, 'vault_client_update_required');
  }
  const vault = await ctx.teamVault(vaultId);
  if (version !== undefined && vault && vault.key_version !== version) staleKey();
}

/** Every writer of the rotation snapshot shares the same revision, including cascades. */
export async function guardVaultChange(ctx: Ctx, table: string, row: Row): Promise<void> {
  if (table === 'user_profiles' && typeof row.id === 'string') return ctx.uow.guard(`profile:${row.id}`);
  if (table === 'teams' && typeof row.id === 'string') return ctx.uow.guard(`team:${row.id}`);
  if (table === 'team_members' || table === 'team_invitations') {
    if (typeof row.team_id === 'string') await ctx.uow.guard(`team:${row.team_id}`);
    return;
  }
  const id = table === 'team_vaults' ? row.id
    : table === 'team_vault_members' || table === 'vault_key_wraps' ? row.team_vault_id
    : table === 'vault_entries' || table === 'vault_password_history' || table === 'vault_folder_permissions' ? row.vault_id : null;
  if (typeof id === 'string') await guardVault(ctx, id);
}

/** Direct updates may omit the version for metadata. Clearing encrypted data still writes it. */
export async function checkQueryKey(ctx: Ctx, table: string, row: Row, patch: Row | null, version: unknown): Promise<void> {
  const ciphers = table === 'vault_entries' ? ENTRY_CIPHERS : table === 'vault_password_history' ? HISTORY_CIPHERS : null;
  if (!ciphers) return;
  if (patch && Object.hasOwn(patch, 'vault_id') && row.vault_id !== patch.vault_id) {
    throw new ApiError('42501', 'Encrypted rows cannot move between team vaults.');
  }
  if (!patch || version !== undefined || Object.hasOwn(patch, 'deleted_at') || ciphers.some((col) => Object.hasOwn(patch, col))) {
    ctx.uow.requireSingleTransaction();
    await requireCurrentKey(ctx, row.vault_id, version);
  }
}
