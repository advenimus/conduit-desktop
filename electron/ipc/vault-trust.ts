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
import { logAudit, recordAudit, type AuditEvent } from '../services/audit.js';
import type { RulesNote } from '../services/agent-rules-seal.js';
import { changeAgentRules, endKeptTrust, leaveRulesNote, readSettings, writeSettings, type AppSettings } from './settings.js';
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
  TEAM_NEEDS_ADMIN_MESSAGE,
  type ReviewContext,
  type TrustDeps,
  type TrustEndCause,
  type TrustRecord,
  type TrustTarget,
} from './vault-trust-rules.js';
import type { TrustPolicy } from './trusted-stay-open.js';
import { teamTrust } from './team-trust-ipc.js';

export const VAULT_TRUST_CHANGED_EVENT = 'vault-trust:changed';
/** Trust ended by itself: the window shows one notice per vault, with the cause. */
export const VAULT_TRUST_ENDED_EVENT = 'vault-trust:ended';

export interface TrustEndedNotice {
  readonly cause: TrustEndCause;
  readonly vaults: readonly Pick<TrustRecord, 'vaultId' | 'kind' | 'path'>[];
}
export const TEAM_TRUST_UNCHECKED_MESSAGE = "Conduit couldn't check your team's agent trust setting. Check your connection and try again.";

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

const store = {
  read: (): readonly TrustRecord[] => readSettings().trusted_vaults,
  write: (records: readonly TrustRecord[]): void => writeSettings({ ...readSettings(), trusted_vaults: [...records] }),
  endKept: (match: (record: TrustRecord) => boolean): void => endKeptTrust(match),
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
  return { now: Date.now(), accountId: state.authService.hasInitialized() ? accountOf(state) : undefined };
}

/** Whether the vault's team admin allows agent trust for it, as last read for this account. */
function teamTrustAllowed(vaultId: string): boolean {
  return teamTrust().allowed(vaultId);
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

function tellEnded(state: AppState, ended: readonly TrustRecord[], cause: TrustEndCause): void {
  const win = state.getMainWindow();
  if (!win || win.isDestroyed()) return;
  const notice: TrustEndedNotice = { cause, vaults: ended.map((r) => ({ vaultId: r.vaultId, kind: r.kind, path: r.path })) };
  win.webContents.send(VAULT_TRUST_ENDED_EVENT, notice);
}

/**
 * Clears the ended records' trust everywhere: the window is told (with a notice per vault when trust
 * ended by itself, not on a sign-out the user chose), and with the window closed each vault locks.
 */
async function afterEnded(state: AppState, ended: readonly TrustRecord[], cause: TrustEndCause, notify = true): Promise<void> {
  if (ended.length === 0) return;
  console.info(`${LOG} trust ended`, { cause, vaults: ended.length });
  announce(state);
  if (notify) tellEnded(state, ended, cause);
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

/** Ends trust of every vault on this computer (a sign-out the user chose, so no notice). */
export async function endAllTrust(state: AppState, cause: TrustEndCause): Promise<void> {
  await afterEnded(state, endTrust(store, () => true), cause, false);
}

/** Ends trust of the vault a signal names: by its id, or the personal vault trusted at its file. */
export async function endTrustBy(state: AppState, signal: TrustEndSignal): Promise<void> {
  const file = signal.path === null ? null : path.resolve(signal.path);
  const match = (r: TrustRecord): boolean =>
    (signal.vaultId !== null && r.vaultId === signal.vaultId) || (file !== null && r.kind === 'personal' && r.path !== null && path.resolve(r.path) === file);
  await afterEnded(state, endTrust(store, match), signal.cause);
}

/** A vault the user took off the list: the personal vault at a file (null: every personal vault), or a team vault. */
export type LeftTheList = { readonly kind: 'personal'; readonly path: string | null } | { readonly kind: 'team'; readonly teamVaultId: string };

/**
 * Trust of a vault the user took off the list ends in the same step, so it is no longer offered at
 * start or used by agents. No notice (the user chose it) and no lock (a vault is closed before it
 * leaves the list). Throws when the record cannot be cleared, so the removal fails with it.
 */
export function endTrustOfRemoved(state: AppState, left: LeftTheList): void {
  const file = left.kind === 'personal' && left.path !== null ? path.resolve(left.path) : null;
  const match = (r: TrustRecord): boolean =>
    left.kind === 'team'
      ? r.kind === 'team' && r.vaultId === left.teamVaultId
      : r.kind === 'personal' && (file === null || (r.path !== null && path.resolve(r.path) === file));
  const ended = endTrust(store, match);
  if (ended.length === 0) return;
  console.info(`${LOG} trust removed with the vault leaving the list`, { vaults: ended.length });
  for (const r of ended) if (r.kind === 'team') logAudit(state, teamTrustAudit(r, 'vault_trust_removed'));
  announce(state);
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

type TrustChange = (deps: TrustDeps) => unknown;

/** The settings as `change` would leave them, saving nothing. Throws when the change is refused. */
function tryTrustChange(state: AppState, change: TrustChange): AppSettings {
  let asked = readSettings();
  change({ ...trustDeps(state), endKept: () => {}, write: (records) => { asked = { ...asked, trusted_vaults: [...records] }; } });
  return asked;
}

/** A change of trust the user asks for, tried without saving first: a refused one leaves the saved agent settings alone. */
async function changeTrust(state: AppState, change: TrustChange): Promise<RulesNote | null> {
  return changeAgentRules(tryTrustChange(state, change), () => { change(trustDeps(state)); });
}

function teamTrustAudit(trusted: Pick<TrustRecord, 'vaultId'>, action: 'vault_trust_granted' | 'vault_trust_removed'): AuditEvent {
  const teamId = teamTrust().teamIdOf(trusted.vaultId) ?? undefined;
  return { action, targetType: 'vault', targetId: trusted.vaultId, teamVaultId: trusted.vaultId, teamId };
}

/**
 * A team vault's grant reads its team admin's setting again first, so it never rests on an old answer,
 * and is written only once the server took its audit row: the server refuses that row while the team
 * blocks agent trust. A grant that then fails here is told to the team's log as removed.
 */
async function grantFromWindow(state: AppState, args: unknown): Promise<RulesNote | null> {
  const a = record(args);
  const open = typeof a.vaultId === 'string' ? state.openVaults.get(a.vaultId) : null;
  if (open?.kind === 'team' && !(await teamTrust().refresh())) throw new Error(TEAM_TRUST_UNCHECKED_MESSAGE);
  const grant: TrustChange = (deps) => grantTrust(deps, { vaultId: a.vaultId, password: a.password });
  if (open?.kind === 'team') {
    tryTrustChange(state, grant);
    try {
      await recordAudit(state, teamTrustAudit({ vaultId: open.id }, 'vault_trust_granted'));
    } catch (err) {
      console.warn(`${LOG} the server did not take a team vault's trust grant`, { code: (err as { code?: unknown }).code ?? errName(err) });
      throw new Error((err as { code?: unknown }).code === '42501' ? TEAM_NEEDS_ADMIN_MESSAGE : TEAM_TRUST_UNCHECKED_MESSAGE);
    }
  }
  try {
    const note = await changeTrust(state, grant);
    console.info(`${LOG} vault trusted`);
    return note;
  } catch (err) {
    if (open?.kind === 'team') logAudit(state, teamTrustAudit({ vaultId: open.id }, 'vault_trust_removed'));
    throw err;
  }
}

/**
 * Lost rights: the team admin turned agent trust off, or the account left the team or was removed
 * from it, so trust of those team vaults ends here.
 */
function endLostTeamTrust(state: AppState): void {
  // Only a read that worked for this account answers: a setting not read yet, or a failed read, ends nothing.
  const ctx = reviewContext(state);
  const lost = (r: TrustRecord): boolean => trustEndCause(r, ctx) === null && teamTrust().lost([r]).length > 0;
  afterEnded(state, endTrust(store, lost), 'lost-rights').catch((err: unknown) =>
    console.error(`${LOG} ending lost team trust failed`, { name: errName(err) }),
  );
}

export function registerVaultTrustHandlers(): void {
  const state = AppState.getInstance();
  teamTrust().onRefreshed(() => endLostTeamTrust(state));
  ipcMain.handle('vault_trust_list', async () => {
    await reviewTrustNow(state);
    return trustedVaults();
  });
  ipcMain.handle('vault_trust_grant', async (_e, args) => {
    leaveRulesNote(await grantFromWindow(state, args));
    return announce(state);
  });
  ipcMain.handle('vault_trust_remove', async (_e, args) => {
    const vaultId = record(args).vaultId;
    const trusted = trustedVaults().find((r) => r.vaultId === vaultId);
    if (trusted) {
      leaveRulesNote(await changeTrust(state, (deps) => removeTrust(deps, vaultId)));
      console.info(`${LOG} vault trust removed`);
      if (trusted.kind === 'team') logAudit(state, teamTrustAudit(trusted, 'vault_trust_removed'));
    }
    return announce(state);
  });
}
