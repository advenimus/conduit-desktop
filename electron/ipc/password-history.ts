/**
 * IPC handlers for password history operations.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { logVaultAudit, vaultFor } from './named-vault.js';

type Named<T> = T & { vaultId?: unknown };

export function registerPasswordHistoryHandlers(): void {
  const state = AppState.getInstance();

  ipcMain.handle('password_history_list', async (_e, args: Named<{ entry_id: string; limit?: number }>) => {
    return vaultFor(state, args, 'password_history_list').vault.listPasswordHistory(args.entry_id, args.limit);
  });

  ipcMain.handle('password_history_delete', async (_e, args: Named<{ id: string }>) => {
    const target = vaultFor(state, args, 'password_history_delete');
    target.vault.deletePasswordHistory(args.id);
    logVaultAudit(state, target, {
      action: 'password_history_delete',
      targetType: 'password_history',
      targetId: args.id,
    });
  });
}
