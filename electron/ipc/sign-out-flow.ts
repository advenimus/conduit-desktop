/**
 * Explicit sign-out (spec 6.4 release points): every open vault locks and the personal vaults'
 * leases are released while the session can still reach the server, then the session is signed
 * out. After that the lease RPC has no session, so releasing afterwards would leave the lease to
 * expire instead.
 */

export interface SignOutDeps {
  /** Locks every open vault with its sessions; never throws (sign-out-lock.ts lockForSignOut). */
  lockEveryVault(): Promise<void>;
  /** AppSyncManager.signedOut: bounded, and a no-op when no vault is open. */
  releaseVault(): Promise<void>;
  signOut(): Promise<void>;
  /** Saved automatic unlocks on this computer go with the account (docs/AUTO_UNLOCK.md 3.7). */
  forgetSavedUnlocks?(): void;
  /** Trust of every vault on this computer ends with the sign-out, even one that failed. */
  endTrust?(): Promise<void>;
}

const LOG = '[vault-session]';

export async function signOutReleasingVault(deps: SignOutDeps): Promise<void> {
  await deps.lockEveryVault();
  try {
    await deps.releaseVault();
  } catch (err) {
    console.error(`${LOG} release before sign-out failed; the lease expires on its own`, {
      name: err instanceof Error ? err.name : 'Error',
    });
  }
  try {
    await deps.signOut();
    try {
      deps.forgetSavedUnlocks?.();
    } catch (err) {
      console.error('[auto-unlock] forgetting saved unlocks at sign-out failed', { name: err instanceof Error ? err.name : 'Error' });
    }
  } finally {
    await deps.endTrust?.().catch((err: unknown) => {
      console.error('[trust] ending trust at sign-out failed', { name: err instanceof Error ? err.name : 'Error' });
    });
  }
}
