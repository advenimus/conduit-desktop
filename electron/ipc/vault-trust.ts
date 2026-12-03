/**
 * Granting and removing trust from the window. The records live in the settings file and hold no
 * secret; a vault's key and master password stay only in this process's memory while it is open.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { isUsable } from '../services/open-vaults.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { logAudit } from '../services/audit.js';
import { readSettings, writeSettings } from './settings.js';
import { grantTrust, removeTrust, type TrustDeps, type TrustRecord, type TrustTarget } from './vault-trust-rules.js';
import type { TrustPolicy } from './trusted-stay-open.js';
import { teamTrust } from './team-trust-ipc.js';

export const VAULT_TRUST_CHANGED_EVENT = 'vault-trust:changed';
export const TEAM_TRUST_UNCHECKED_MESSAGE = "Conduit couldn't check your team's agent trust setting. Check your connection and try again.";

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

/** Whether the vault's team admin allows agent trust for it, as last read for this account. */
function teamTrustAllowed(vaultId: string): boolean {
  return teamTrust().allowed(vaultId);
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

function auditTeamTrust(state: AppState, trusted: TrustRecord, action: 'vault_trust_granted' | 'vault_trust_removed'): void {
  if (trusted.kind !== 'team') return;
  const teamId = teamTrust().teamIdOf(trusted.vaultId) ?? undefined;
  logAudit(state, { action, targetType: 'vault', targetId: trusted.vaultId, teamVaultId: trusted.vaultId, teamId });
}

/** A team vault's grant reads its team admin's setting again first, so it never rests on an old answer. */
async function grantFromWindow(state: AppState, args: unknown): Promise<void> {
  const a = record(args);
  const open = typeof a.vaultId === 'string' ? state.openVaults.get(a.vaultId) : null;
  if (open?.kind === 'team' && !(await teamTrust().refresh())) throw new Error(TEAM_TRUST_UNCHECKED_MESSAGE);
  const granted = grantTrust(trustDeps(state), { vaultId: a.vaultId, password: a.password });
  console.info('[trust] vault trusted');
  auditTeamTrust(state, granted, 'vault_trust_granted');
}

/** Lost rights: the team admin turned agent trust off, so trust of that team's vaults ends here. */
function endBlockedTeamTrust(state: AppState): void {
  const ended = teamTrust().blocked(trustedVaults());
  if (ended.length === 0) return;
  for (const r of ended) removeTrust(trustDeps(state), r.vaultId);
  console.info('[trust] a team admin turned agent trust off; trust ended', { vaults: ended.length });
  announce(state);
}

export function registerVaultTrustHandlers(): void {
  const state = AppState.getInstance();
  teamTrust().onRefreshed(() => endBlockedTeamTrust(state));
  ipcMain.handle('vault_trust_list', () => trustedVaults());
  ipcMain.handle('vault_trust_grant', async (_e, args) => {
    await grantFromWindow(state, args);
    return announce(state);
  });
  ipcMain.handle('vault_trust_remove', async (_e, args) => {
    const vaultId = record(args).vaultId;
    const trusted = trustedVaults().find((r) => r.vaultId === vaultId);
    if (trusted && removeTrust(trustDeps(state), vaultId)) {
      console.info('[trust] vault trust removed');
      auditTeamTrust(state, trusted, 'vault_trust_removed');
    }
    return announce(state);
  });
}
