/** Read-only view of the open-vault registry for the renderer. */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { OpenVaultKind, OpenVaultRegistry } from '../services/open-vaults.js';
import type { LockedReason } from '../services/vault-session/host.js';

export interface OpenVaultSummary {
  readonly id: string;
  readonly kind: OpenVaultKind;
  readonly name: string | null;
  readonly teamId: string | null;
  readonly lockReason: LockedReason | null;
}

export function listOpenVaults(registry: OpenVaultRegistry<unknown>): OpenVaultSummary[] {
  return registry.list().map(({ id, kind, name, teamId, lockReason }) => ({ id, kind, name, teamId, lockReason }));
}

export function registerOpenVaultHandlers(): void {
  const state = AppState.getInstance();
  ipcMain.handle('open_vaults_list', () => listOpenVaults(state.openVaults));
}
