/**
 * IPC handlers for folder CRUD. Each call names the open vault it acts on.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { listedVault, logVaultAudit, vaultFor } from './named-vault.js';

type Named<T> = T & { vaultId?: unknown };

export function registerFolderHandlers(): void {
  const state = AppState.getInstance();

  // ── folder_list ──────────────────────────────────────────────
  ipcMain.handle('folder_list', async (_e, args?: Named<object>) => {
    return listedVault(state, args, 'folder_list')?.listFolders() ?? [];
  });

  // ── folder_create ────────────────────────────────────────────
  ipcMain.handle('folder_create', async (_e, args: Named<{ name: string; parent_id?: string | null; icon?: string | null; color?: string | null }>) => {
    const target = vaultFor(state, args, 'folder_create');
    const folder = target.vault.createFolder({
      name: args.name,
      parent_id: args.parent_id,
      icon: args.icon,
      color: args.color,
    });

    logVaultAudit(state, target, {
      action: 'folder_create', targetType: 'folder',
      targetId: folder.id, targetName: folder.name,
      details: { parent_id: args.parent_id ?? null },
    });

    return folder;
  });

  // ── folder_update ────────────────────────────────────────────
  ipcMain.handle('folder_update', async (_e, args: Named<{
    id: string;
    name?: string;
    parent_id?: string | null;
    sort_order?: number;
    icon?: string | null;
    color?: string | null;
  }>) => {
    const target = vaultFor(state, args, 'folder_update');
    const { id, vaultId: _vaultId, ...input } = args;

    let previousName: string | undefined;
    try { previousName = target.vault.listFolders().find(f => f.id === id)?.name; } catch {}

    const result = target.vault.updateFolder(id, input);

    logVaultAudit(state, target, {
      action: 'folder_update', targetType: 'folder',
      targetId: id, targetName: result.name,
      details: {
        changed_fields: Object.keys(input),
        ...(previousName && previousName !== result.name ? { previous_name: previousName } : {}),
      },
    });

    return result;
  });

  // ── folder_delete ────────────────────────────────────────────
  ipcMain.handle('folder_delete', async (_e, args: Named<{ id: string }>) => {
    const target = vaultFor(state, args, 'folder_delete');
    let folderName: string | undefined;
    try { folderName = target.vault.listFolders().find(f => f.id === args.id)?.name; } catch {}

    target.vault.deleteFolder(args.id);

    logVaultAudit(state, target, {
      action: 'folder_delete', targetType: 'folder',
      targetId: args.id, targetName: folderName,
    });
  });

  // ── folder_move ──────────────────────────────────────────────
  ipcMain.handle('folder_move', async (_e, args: Named<{ id: string; parent_id: string | null }>) => {
    const target = vaultFor(state, args, 'folder_move');
    let folderMeta: { name?: string; parent_id?: string | null } = {};
    try {
      const f = target.vault.listFolders().find(f => f.id === args.id);
      if (f) folderMeta = { name: f.name, parent_id: f.parent_id };
    } catch {}

    const result = target.vault.updateFolder(args.id, { parent_id: args.parent_id });

    logVaultAudit(state, target, {
      action: 'folder_update', targetType: 'folder',
      targetId: args.id, targetName: folderMeta.name,
      details: {
        changed_fields: ['parent_id'],
        previous_parent_id: folderMeta.parent_id ?? null,
        new_parent_id: args.parent_id,
      },
    });

    return result;
  });
}
