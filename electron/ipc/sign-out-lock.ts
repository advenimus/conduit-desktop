/**
 * Signing out locks every open vault, personal and team, each with its sessions; questions waiting
 * on them are denied by the lock itself (approval.ts). It runs for the Sign out button and for every
 * other end of the signed-in account: a forced sign-out or another account taking over. Local mode
 * (never signed in) is not an account ending, so its vaults stay open.
 */

import { lockOpenVaults, type LockAllState } from './vault-locks.js';
import { signOutReleasingVault } from './sign-out-flow.js';
import { LOCKED_BY_SYSTEM_EVENT } from './window-close-lock.js';
import type { LockCause } from './vault-events.js';

export const SIGNED_OUT_REASON = 'signed-out';

/** The signed-in account ended: it signed out, or another account took its place. */
export function accountEnded(before: string | null, after: string | null): boolean {
  return before !== null && after !== before;
}

interface LockedWindow {
  isDestroyed(): boolean;
  readonly webContents: { send(channel: string, payload: unknown): void };
}

export interface SignOutLockDeps {
  /** lockOpenVaults: true when any vault was locked. */
  lockEveryVault(cause: LockCause): Promise<boolean>;
  getMainWindow(): LockedWindow | null;
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** Never throws: sign-out goes on, and the account watcher locks again once the account is gone. */
export async function lockForSignOut(deps: SignOutLockDeps): Promise<void> {
  let locked = false;
  try {
    locked = await deps.lockEveryVault('other');
  } catch (err) {
    console.error('[vault] locking the vaults at sign-out failed', { name: errName(err) });
  }
  const win = deps.getMainWindow();
  if (locked && win !== null && !win.isDestroyed()) win.webContents.send(LOCKED_BY_SYSTEM_EVENT, { reason: SIGNED_OUT_REASON });
}

export interface AccountSource {
  getAuthState(): { readonly user: { readonly id: string } | null };
  onStateChange(cb: () => void): void;
}

const userIdOf = (auth: AccountSource): string | null => auth.getAuthState().user?.id ?? null;

/** Calls onEnded with the account that follows (null when signed out) each time the account ends. */
export function watchAccountEnd(auth: AccountSource, onEnded: (next: string | null) => Promise<void>): void {
  let previous = userIdOf(auth);
  auth.onStateChange(() => {
    const next = userIdOf(auth);
    const ended = accountEnded(previous, next);
    previous = next;
    if (!ended) return;
    onEnded(next).catch((err: unknown) => {
      console.error('[vault] locking the vaults when the account ended failed', { name: errName(err) });
    });
  });
}

export type SignOutState = LockAllState & {
  readonly chatHost: { closeAll(): void };
  readonly terminalManager: { closeAgentTerminals(): void };
  readonly appSync: LockAllState['appSync'] & { signedOut(): Promise<void> };
  readonly authService: AccountSource & { signOut(): Promise<void> };
  getMainWindow(): LockedWindow | null;
};

function lockDepsOf(state: SignOutState): SignOutLockDeps {
  return { lockEveryVault: (cause) => lockOpenVaults(state, cause), getMainWindow: () => state.getMainWindow() };
}

/** The Sign out button: lock, release, sign out, forget saved unlocks, then end trust. */
export async function signOutOfApp(state: SignOutState, forgetSavedUnlocks?: () => void, endTrust?: () => Promise<void>): Promise<void> {
  await signOutReleasingVault({
    lockEveryVault: () => lockForSignOut(lockDepsOf(state)),
    releaseVault: () => state.appSync.signedOut(),
    signOut: () => state.authService.signOut(),
    forgetSavedUnlocks,
    endTrust,
  });
}

/**
 * Every end of the account, the Sign out button included (by then nothing is left to lock). On
 * sign-out the leases switch to owner claims first; a lease release no longer reaches the server.
 */
export function lockWhenAccountEnds(state: SignOutState): void {
  watchAccountEnd(state.authService, async (next) => {
    // End all provider sessions before awaiting cleanup. A chat that has not used a vault yet
    // would survive the vault lock and keep its agent token under the next account.
    state.chatHost.closeAll();
    state.terminalManager.closeAgentTerminals();
    if (next === null) {
      await state.appSync.signedOut().catch((err: unknown) => {
        console.error('[vault-session] sign-out release failed', { name: errName(err) });
      });
    }
    await lockForSignOut(lockDepsOf(state));
  });
}
