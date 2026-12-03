/**
 * After a sync flow changed the vault password (spec 4.8: the new password entered after a
 * change on another device, a legacy change adopted, concurrent changes resolved), the rest of
 * the app follows: the password held for backups, the chat store key, the backup services, the
 * stored biometric password and the saved automatic unlock. Each step is best effort and logged; the vault itself already
 * opens with the new password.
 */

import type { AppState } from '../services/state.js';
import { resolveBiometricKeys, restoreBiometricAfterPasswordChange } from './biometric-lineage.js';
import { wireBackupServices } from './vault.js';
import { resealAfterPasswordChange, savedUnlockAt } from './auto-unlock-lifecycle.js';
import { lifecycleDeps } from './startup-vault.js';
import { personalVaultOf, type PersonalTarget } from './personal-target.js';

const LOG = '[sync]';

function errName(err: unknown): string {
  return (err as Error)?.name ?? 'Error';
}

/** The chat store follows the vault unlocked last; another vault's password change leaves it alone. */
function rekeyChatStore(state: AppState, target: PersonalTarget, previous: string | null, next: string): void {
  if (state.chatStoreVault !== target.vault) return;
  const chat = state.chatStore;
  try {
    if (chat.isUnlocked() && previous !== null) chat.changePassword(previous, next);
    else if (!chat.isUnlocked() && chat.exists()) chat.unlock(next);
  } catch (err) {
    console.warn(`${LOG} chat store did not take the new vault password`, { name: errName(err) });
  }
}

function rewireBackups(state: AppState, target: PersonalTarget, next: string): void {
  try {
    wireBackupServices(state, target, next);
  } catch (err) {
    console.error(`${LOG} backups could not restart with the new vault password`, { name: errName(err) });
  }
}

/** The vault of `lineageId` now opens with `next`. */
export async function applyVaultPasswordChange(state: AppState, lineageId: string, next: string): Promise<void> {
  const target = personalVaultOf(state, lineageId);
  const slot = state.backupSlotOf(target.vault);
  const previous = slot.currentMasterPassword;
  if (previous === next) return;
  // A synced vault keeps its lineage across a password change, so these are the keys in use now.
  const biometricKeys = await resolveBiometricKeys(state, target.path);
  const autoUnlock = lifecycleDeps(state);
  const autoUnlockBefore = savedUnlockAt(autoUnlock, target.path);
  rekeyChatStore(state, target, previous, next);
  slot.currentMasterPassword = next;
  rewireBackups(state, target, next);
  await restoreBiometricAfterPasswordChange(state, target, biometricKeys, next);
  await resealAfterPasswordChange(autoUnlock, target, autoUnlockBefore, next);
  console.info(`${LOG} app follow-up after a vault password change done`);
}
