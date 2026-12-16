/**
 * IPC handlers for password history. The window sees when and who; copying or restoring an old
 * password happens here in the main process.
 */

import { ipcMain } from 'electron';
import { secretClipboard } from '../services/secret-clipboard.js';
import { AppState } from '../services/state.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { ENTRY_TIER_LOCKED_MESSAGE, isEntryTierLockedIn } from '../services/tier-lock.js';
import { historyForWindow } from '../services/window-secrets.js';
import { logVaultAudit, vaultFor, type TargetVault } from './named-vault.js';

type Named<T> = T & { vaultId?: unknown };

export const HISTORY_GONE_MESSAGE = 'That password history entry is gone.';

export function registerPasswordHistoryHandlers(): void {
  const state = AppState.getInstance();

  /** The named vault's history row, refused when it is not there or the plan has locked its entry. */
  const historyRow = (args: Named<{ id: string }>) => {
    const target: TargetVault<ConduitVault> = vaultFor<ConduitVault>(state, args);
    const row = typeof args.id === 'string' ? target.vault.getPasswordHistoryEntry(args.id) : undefined;
    if (!row) throw new Error(HISTORY_GONE_MESSAGE);
    if (isEntryTierLockedIn(state, target, row.entry_id)) throw new Error(ENTRY_TIER_LOCKED_MESSAGE);
    return { target, row };
  };

  ipcMain.handle('password_history_list', async (_e, args: Named<{ entry_id: string; limit?: number }>) => {
    return vaultFor<ConduitVault>(state, args).vault.listPasswordHistory(args.entry_id, args.limit).map(historyForWindow);
  });

  /** Copies an old password. True when the row had one. */
  ipcMain.handle('password_history_copy', async (_e, args: Named<{ id: string }>) => {
    const { row } = historyRow(args);
    if (!row.password) return false;
    await secretClipboard().copy(row.password);
    return true;
  });

  /** Makes an old password the entry's password again; the current one goes into history. */
  ipcMain.handle('password_history_restore', async (_e, args: Named<{ id: string }>) => {
    const { target, row } = historyRow(args);
    if (!row.password) throw new Error('That history entry has no password to restore.');
    const current = target.vault.getEntry(row.entry_id);
    const changedBy = state.authService?.getAuthState()?.user?.email ?? null;
    target.vault.recordPasswordHistory(row.entry_id, current.username, current.password, changedBy);
    const entry = target.vault.updateEntry(row.entry_id, { password: row.password });
    logVaultAudit(state, target, {
      action: 'password_changed',
      targetType: 'entry',
      targetId: row.entry_id,
      targetName: entry.name,
      details: { fields_changed: ['password'], restored_from_history: row.id },
    });
  });

  ipcMain.handle('password_history_delete', async (_e, args: Named<{ id: string }>) => {
    const target = vaultFor(state, args);
    target.vault.deletePasswordHistory(args.id);
    logVaultAudit(state, target, {
      action: 'password_history_delete',
      targetType: 'password_history',
      targetId: args.id,
    });
  });
}
