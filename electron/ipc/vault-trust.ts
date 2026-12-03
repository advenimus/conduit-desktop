/**
 * Granting, removing and ending trust. The records live in the settings file and hold no secret; a
 * vault's key and master password stay only in this process's memory while it is open. Trust ends
 * by itself on sign-out, a master password change, lost rights and 30 days with no agent use
 * (vault-trust-rules.ts, trust-end-signals.ts); ending it clears the record and, with the window
 * closed to the tray, locks the vault as an untrusted one would have been.
 */

import path from 'node:path';
import { ipcMain, powerMonitor } from 'electron';
import { AppState } from '../services/state.js';
import { isUsable } from '../services/open-vaults.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { readSettings, writeSettings } from './settings.js';
import { lockOneVault } from './vault-locks.js';
import { startTrustReview } from './trust-review.js';
import { trustEndSignalOf, type TrustEndSignal } from './trust-end-signals.js';
import {
  endTrust,
  grantTrust,
  noteTrustUse,
  removeTrust,
  reviewTrust,
  trustEndCause,
  type ReviewContext,
  type TrustDeps,
  type TrustEndCause,
  type TrustRecord,
  type TrustTarget,
} from './vault-trust-rules.js';
import type { TrustPolicy } from './trusted-stay-open.js';

export const VAULT_TRUST_CHANGED_EVENT = 'vault-trust:changed';

const LOG = '[trust]';

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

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

// No team admin policy for agent trust exists yet, so no team vault can be trusted, and a team
// record found is ended as lost rights. The team admin policy replaces this answer.
const teamTrustAllowed = (_vaultId: string): boolean => false;

const store = {
  read: (): readonly TrustRecord[] => readSettings().trusted_vaults,
  write: (records: readonly TrustRecord[]): void => writeSettings({ ...readSettings(), trusted_vaults: [...records] }),
};

function accountOf(state: AppState): string | null {
  return state.authService.getAuthState().user?.id ?? null;
}

export function trustDeps(state: AppState): TrustDeps {
  return {
    ...store,
    now: () => Date.now(),
    accountId: () => accountOf(state),
    target: (vaultId) => trustTarget(state, vaultId),
    teamTrustAllowed,
  };
}

function reviewContext(state: AppState): ReviewContext {
  return { now: Date.now(), accountId: state.authService.hasInitialized() ? accountOf(state) : undefined, teamTrustAllowed };
}

/** The trust in force on this computer now, as the lock rules for stepping away read it. */
export function trustPolicy(): TrustPolicy {
  return { records: trustedVaults(), teamTrustAllowed };
}

/** The vaults trusted on this computer now: a record whose trust has ended is left out even before it is cleared. */
export function trustedVaults(): readonly TrustRecord[] {
  const ctx = reviewContext(AppState.getInstance());
  return store.read().filter((r) => trustEndCause(r, ctx) === null);
}

export function isVaultTrusted(vaultId: string): boolean {
  return trustedVaults().some((r) => r.vaultId === vaultId);
}

/** An agent acted on these open vaults: the 30 days without use start again for the trusted ones. */
export function noteAgentUse(vaultIds: readonly string[]): void {
  if (vaultIds.length === 0) return;
  try {
    noteTrustUse(store, vaultIds, Date.now());
  } catch (err) {
    console.warn(`${LOG} recording an agent use failed`, { name: errName(err) });
  }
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

function windowShown(state: AppState): boolean {
  const win = state.getMainWindow();
  return win !== null && !win.isDestroyed() && win.isVisible();
}

/** Clears the ended records' trust everywhere: the window is told, and with the window closed each vault locks. */
async function afterEnded(state: AppState, ended: readonly TrustRecord[], cause: TrustEndCause): Promise<void> {
  if (ended.length === 0) return;
  console.info(`${LOG} trust ended`, { cause, vaults: ended.length });
  announce(state);
  if (windowShown(state)) return;
  for (const r of ended) {
    try {
      // Locked as the close to the tray would have, so a startup vault re-arms its automatic unlock the same way.
      await lockOneVault(state, r.vaultId, 'window-close');
    } catch (err) {
      console.error(`${LOG} locking a vault whose trust ended failed`, { name: errName(err) });
    }
  }
}

/** Ends trust of every vault on this computer (sign-out). */
export async function endAllTrust(state: AppState, cause: TrustEndCause): Promise<void> {
  await afterEnded(state, endTrust(store, () => true), cause);
}

/** Ends trust of the vault a signal names: by its id, or the personal vault trusted at its file. */
export async function endTrustBy(state: AppState, signal: TrustEndSignal): Promise<void> {
  const file = signal.path === null ? null : path.resolve(signal.path);
  const match = (r: TrustRecord): boolean =>
    (signal.vaultId !== null && r.vaultId === signal.vaultId) || (file !== null && r.kind === 'personal' && r.path !== null && path.resolve(r.path) === file);
  await afterEnded(state, endTrust(store, match), signal.cause);
}

/** Ends every record whose trust has ended by itself. */
export async function reviewTrustNow(state: AppState): Promise<void> {
  const ended = reviewTrust(store, reviewContext(state));
  for (const cause of new Set(ended.map((e) => e.cause))) {
    await afterEnded(state, ended.filter((e) => e.cause === cause).map((e) => e.record), cause);
  }
}

/**
 * Starts every trust-ending trigger that runs on its own: the clock checks, the account watch, and
 * what sync learns about a vault's password and owner. Returns the stop function for before-quit.
 */
export function startTrustEnding(state: AppState): () => void {
  state.appSync.onVaultFact((fact) => {
    const signal = trustEndSignalOf(fact);
    if (signal !== null) endTrustBy(state, signal).catch((err: unknown) => console.error(`${LOG} ending trust failed`, { name: errName(err) }));
  });
  const review = (): void => {
    reviewTrustNow(state).catch((err: unknown) => console.error(`${LOG} trust review failed`, { name: errName(err) }));
  };
  let accountWatched = true;
  return startTrustReview({
    review,
    onResume: (cb) => {
      powerMonitor.on('resume', cb);
      return () => powerMonitor.removeListener('resume', cb);
    },
    onAccountChange: (cb) => {
      state.authService.onStateChange(() => {
        if (accountWatched) cb();
      });
      state.authService.onInitialized(() => {
        if (accountWatched) cb();
      });
      return () => {
        accountWatched = false;
      };
    },
  });
}

export function registerVaultTrustHandlers(): void {
  const state = AppState.getInstance();
  ipcMain.handle('vault_trust_list', async () => {
    await reviewTrustNow(state);
    return trustedVaults();
  });
  ipcMain.handle('vault_trust_grant', async (_e, args) => {
    const a = record(args);
    grantTrust(trustDeps(state), { vaultId: a.vaultId, password: a.password });
    console.info(`${LOG} vault trusted`);
    return announce(state);
  });
  ipcMain.handle('vault_trust_remove', async (_e, args) => {
    if (removeTrust(trustDeps(state), record(args).vaultId)) console.info(`${LOG} vault trust removed`);
    return announce(state);
  });
}
