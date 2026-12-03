/**
 * The open-vault registry for the renderer: read on request, and pushed after every change, so
 * every vault main holds open is shown as open. Also bringing an open vault to front and
 * locking one vault on its own.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { OpenVaultKind, OpenVaultRegistry } from '../services/open-vaults.js';
import type { LockedReason } from '../services/vault-session/host.js';
import { lockOneVault } from './vault-locks.js';
import { vaultLockWarning } from '../services/chats/app-vault-lock-pause.js';
import { vaultNameOf } from '../services/vault-name.js';

export const OPEN_VAULTS_CHANGED_EVENT = 'open-vaults:changed';
const VAULT_ID_REQUIRED_MESSAGE = 'Choose an open vault.';

export interface OpenVaultSummary {
  readonly id: string;
  readonly kind: OpenVaultKind;
  readonly name: string | null;
  readonly teamId: string | null;
  readonly lockReason: LockedReason | null;
}

export interface OpenVaultsReport {
  /** displayName: the name approval questions and agent tools use for the vault. */
  readonly vaults: readonly (OpenVaultSummary & { readonly path: string | null; readonly displayName: string })[];
  /** The vault in front of the user; null shows the selected personal vault's unlock screen or the hub. */
  readonly activeId: string | null;
}

export function listOpenVaults(registry: OpenVaultRegistry<unknown>): OpenVaultSummary[] {
  return registry.list().map(({ id, kind, name, teamId, lockReason }) => ({ id, kind, name, teamId, lockReason }));
}

export function openVaultsReport(registry: OpenVaultRegistry<{ getFilePath(): string }>): OpenVaultsReport {
  const vaults = registry.list().map(({ id, kind, name, teamId, lockReason, vault }) => ({
    id,
    kind,
    name,
    teamId,
    lockReason,
    path: kind === 'personal' ? vault.getFilePath() : null,
    displayName: vaultNameOf({ kind, name, vault }),
  }));
  return { vaults, activeId: registry.activeId() };
}

export function pushOpenVaults(registry: OpenVaultRegistry<{ getFilePath(): string }>, send: (channel: string, payload: OpenVaultsReport) => void): void {
  registry.onChange(() => send(OPEN_VAULTS_CHANGED_EVENT, openVaultsReport(registry)));
}

function requireVaultId(args: unknown): string {
  const id = (args as { vaultId?: unknown } | null | undefined)?.vaultId;
  if (typeof id !== 'string' || id === '') throw new Error(VAULT_ID_REQUIRED_MESSAGE);
  return id;
}

export function registerOpenVaultHandlers(): void {
  const state = AppState.getInstance();
  pushOpenVaults(state.openVaults, (channel, payload) => {
    const win = state.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  });
  ipcMain.handle('open_vaults_list', () => openVaultsReport(state.openVaults));
  ipcMain.handle('open_vaults_activate', (_e, args) => {
    state.selectOpenVault(requireVaultId(args));
    return openVaultsReport(state.openVaults);
  });
  ipcMain.handle('vault_lock_one', (_e, args) => lockOneVault(state, requireVaultId(args)));
  // Asked before a lock the user starts, so the window can warn about the chats it would pause.
  ipcMain.handle('vault_lock_chats_in_use', (_e, args) => vaultLockWarning(state, requireVaultId(args)));
}
