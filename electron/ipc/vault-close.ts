/**
 * The Vaults panel's per-vault actions in main: vault_close, vault_remove_from_list and
 * vault_reveal_file. The rules live in vault-close-rules.ts.
 */

import path from 'node:path';
import { ipcMain, shell } from 'electron';
import { AppState } from '../services/state.js';
import { lockOneVault } from './vault-locks.js';
import { forgetLastTeamVault, hideTeamVault, readSettings, removeRecentVaultFromSettings } from './settings.js';
import { stopOpeningAtStart } from './startup-vault.js';
import { endTrustOfRemoved } from './vault-trust.js';
import { closeVault, parseRemoveRequest, removeFromList, revealVaultFile, type CloseVaultDeps, type RemoveFromListDeps, type RevealFileDeps } from './vault-close-rules.js';

const VAULT_ID_REQUIRED_MESSAGE = 'Choose an open vault.';

function closeDeps(state: AppState): CloseVaultDeps {
  return {
    open: (vaultId) => {
      const open = state.openVaults.get(vaultId);
      if (open === null) return null;
      const filePath = open.kind === 'personal' ? (state.appSync.heldVaults().find((h) => h.lineageId === vaultId)?.path ?? null) : null;
      return { kind: open.kind, path: filePath };
    },
    lock: (vaultId) => lockOneVault(state, vaultId),
    stopOpeningAtStart,
    forgetLastTeamVault,
  };
}

function removeDeps(state: AppState): RemoveFromListDeps {
  return {
    ...closeDeps(state),
    removeRecent: removeRecentVaultFromSettings,
    hideTeamVault,
    endTeamTrust: (teamVaultId) => endTrustOfRemoved(state, { kind: 'team', teamVaultId }),
  };
}

function revealDeps(state: AppState): RevealFileDeps {
  return {
    isKnownFile: (filePath) => {
      const wanted = path.resolve(filePath);
      const known = [...state.appSync.heldVaults().map((h) => h.path), ...readSettings().recent_vaults];
      return known.some((p) => path.resolve(p) === wanted);
    },
    show: (filePath) => shell.showItemInFolder(filePath),
  };
}

export function registerVaultCloseHandlers(): void {
  const state = AppState.getInstance();
  ipcMain.handle('vault_close', async (_e, args) => {
    const id = (args as { vaultId?: unknown } | null | undefined)?.vaultId;
    if (typeof id !== 'string' || id === '') throw new Error(VAULT_ID_REQUIRED_MESSAGE);
    return closeVault(closeDeps(state), id);
  });
  ipcMain.handle('vault_remove_from_list', (_e, args) => removeFromList(removeDeps(state), parseRemoveRequest(args)));
  ipcMain.handle('vault_reveal_file', async (_e, args) => revealVaultFile(revealDeps(state), args));
}
