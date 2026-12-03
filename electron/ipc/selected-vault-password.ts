import type { AppState } from '../services/state.js';

/**
 * The selected vault's master password, for sealing it (Touch ID, automatic unlock). The password
 * held follows the vault unlocked last, so with several vaults open it may be another vault's:
 * then this is null and nothing is sealed.
 */
export function selectedVaultPassword(state: Pick<AppState, 'vault' | 'backupVault' | 'currentMasterPassword'>): string | null {
  return state.backupVault === state.vault ? state.currentMasterPassword : null;
}
