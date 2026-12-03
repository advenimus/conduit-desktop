/**
 * Granting and removing trust from the window. The records live in the settings file and hold no
 * secret; a vault's key and master password stay only in this process's memory while it is open.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { isUsable } from '../services/open-vaults.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { readSettings, writeSettings } from './settings.js';
import { grantTrust, removeTrust, type TrustDeps, type TrustRecord, type TrustTarget } from './vault-trust-rules.js';
import type { TrustPolicy } from './trusted-stay-open.js';

export const VAULT_TRUST_CHANGED_EVENT = 'vault-trust:changed';

function trustTarget(state: AppState, vaultId: string): TrustTarget | null {
  const open = state.openVaults.get(vaultId);
  if (open === null) return null;
  const vault = open.vault as ConduitVault;
  const personal = open.kind === 'personal';
  return {
    vaultId,
    kind: open.kind,
    path: personal ? vault.getFilePath() : null,
    unlocked: isUsable(open as { lockReason: unknown; vault: ConduitVault }),
    heldPassword: () => (personal ? state.backupSlotOf(vault).currentMasterPassword : null),
  };
}

export function trustDeps(state: AppState): TrustDeps {
  return {
    read: trustedVaults,
    write: (records) => writeSettings({ ...readSettings(), trusted_vaults: [...records] }),
    now: () => Date.now(),
    target: (vaultId) => trustTarget(state, vaultId),
    teamTrustAllowed,
  };
}

/** Whether the vault's team admin allows agent trust for it. */
function teamTrustAllowed(_vaultId: string): boolean {
  // No team admin policy for agent trust exists yet, so no team vault can be trusted.
  return false;
}

/** The trust in force on this computer now, as the lock rules for stepping away read it. */
export function trustPolicy(): TrustPolicy {
  return { records: trustedVaults(), teamTrustAllowed };
}

/** The vaults trusted on this computer. */
export function trustedVaults(): readonly TrustRecord[] {
  return readSettings().trusted_vaults;
}

export function isVaultTrusted(vaultId: string): boolean {
  return trustedVaults().some((r) => r.vaultId === vaultId);
}

function record(args: unknown): Readonly<Record<string, unknown>> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

function announce(state: AppState): readonly TrustRecord[] {
  const records = trustedVaults();
  const win = state.getMainWindow();
  if (win && !win.isDestroyed()) win.webContents.send(VAULT_TRUST_CHANGED_EVENT, records);
  return records;
}

export function registerVaultTrustHandlers(): void {
  const state = AppState.getInstance();
  ipcMain.handle('vault_trust_list', () => trustedVaults());
  ipcMain.handle('vault_trust_grant', async (_e, args) => {
    const a = record(args);
    grantTrust(trustDeps(state), { vaultId: a.vaultId, password: a.password });
    console.info('[trust] vault trusted');
    return announce(state);
  });
  ipcMain.handle('vault_trust_remove', async (_e, args) => {
    if (removeTrust(trustDeps(state), record(args).vaultId)) console.info('[trust] vault trust removed');
    return announce(state);
  });
}
