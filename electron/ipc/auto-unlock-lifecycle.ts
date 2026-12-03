/**
 * What happens to a saved unlock when the rest of the app changes (docs/AUTO_UNLOCK.md 3.6, 3.7):
 * password changes re-seal that vault's, sign-out and any change of account forget them all, release
 * and Make my own copy move or drop that vault's. Other vaults that open at start keep theirs. Everything here is best effort: it logs, tells the renderer, and never
 * throws into the flow that called it.
 */

import type { AutoUnlockStore } from '../services/vault/auto-unlock-store.js';
import { vaultDisplayName } from './startup-vault-core.js';
import { encodeStartupVaults, parseStartupVaults, savedUnlockLineages, type StartupItem, type StartupVaults, type StoredStartup } from './startup-plan.js';

export type ForgetReason = 'sign-out' | 'account' | 'release' | 'own-copy';

export type AutoUnlockEvent =
  | { readonly kind: 'forgotten'; readonly reason: ForgetReason; readonly name: string | null }
  | { readonly kind: 'resealed'; readonly name: string }
  | { readonly kind: 'reseal-failed'; readonly name: string };

export interface LifecycleDeps {
  readonly store: AutoUnlockStore;
  /** settings.startup_vault as stored. */
  readStartup(): StoredStartup;
  writeStartup(next: StoredStartup): void;
  notify(event: AutoUnlockEvent): void;
  lineageForPath(vaultPath: string): Promise<string | null>;
  userId(): string | null;
}

const LOG = '[auto-unlock]';

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

type PersonalItem = Extract<StartupItem, { readonly kind: 'personal' }>;

function readList(deps: LifecycleDeps): StartupVaults {
  return parseStartupVaults(deps.readStartup());
}

function writeList(deps: LifecycleDeps, list: StartupVaults): void {
  deps.writeStartup(encodeStartupVaults(list));
}

function itemAt(list: StartupVaults, vaultPath: string): PersonalItem | null {
  return (list ?? []).find((o): o is PersonalItem => o.kind === 'personal' && o.path === vaultPath) ?? null;
}

/** The vault at `vaultPath` opens at start and has a saved unlock. */
function savedAt(deps: LifecycleDeps, vaultPath: string): PersonalItem | null {
  const item = itemAt(readList(deps), vaultPath);
  return item !== null && item.lineageId !== null && deps.store.hasEntry(item.lineageId) ? item : null;
}

/** Forgets one vault's saved unlock; true when it had one. */
function forgetItem(deps: LifecycleDeps, item: PersonalItem | null): boolean {
  return item?.lineageId != null && deps.store.removeEntry(item.lineageId);
}

/** Captured before a password change: the vault at `vaultPath` has a saved unlock. */
export function savedUnlockAt(deps: LifecycleDeps, vaultPath: string): boolean {
  try {
    return savedAt(deps, vaultPath) !== null;
  } catch (err) {
    console.warn(`${LOG} could not check the saved unlock`, { name: errName(err) });
    return false;
  }
}

/** The vault's lineage now (a private vault's follows its salt), else the lineage it opened with. */
async function lineageNow(deps: LifecycleDeps, vault: ChangedVault): Promise<string> {
  try {
    return (await deps.lineageForPath(vault.path)) ?? vault.lineageId;
  } catch {
    return vault.lineageId;
  }
}

/** The open vault whose password changed: its file and the lineage it is open under. */
export interface ChangedVault {
  readonly path: string;
  readonly lineageId: string;
}

/**
 * After a password change on this device or learned through sync: seal the new password under
 * the vault's current lineage (a private vault's lineage follows its salt) and move the startup
 * vault to it. A refused seal forgets the old entry and says so.
 */
export async function resealAfterPasswordChange(deps: LifecycleDeps, vault: ChangedVault, wasOn: boolean, next: string): Promise<void> {
  if (!wasOn) return;
  const vaultPath = vault.path;
  const name = vaultDisplayName(vaultPath);
  const list = readList(deps);
  const before = itemAt(list, vaultPath);
  try {
    const lineageId = await lineageNow(deps, vault);
    const others = savedUnlockLineages((list ?? []).filter((o) => o !== before));
    const sealed = await deps.store.sealPassword(lineageId, deps.userId(), next, others);
    if (!sealed.ok) throw new Error(`seal refused: ${sealed.reason}`);
    const moved: StartupItem = { kind: 'personal', path: vaultPath, lineageId };
    writeList(deps, (list ?? [moved]).map((o) => (o === before ? moved : o)));
    console.info(`${LOG} saved unlock updated after a password change`);
    deps.notify({ kind: 'resealed', name });
  } catch (err) {
    forgetItem(deps, before);
    console.warn(`${LOG} saved unlock could not follow the password change; forgotten`, { name: errName(err), message: err instanceof Error ? err.message : '' });
    deps.notify({ kind: 'reseal-failed', name });
  }
}

/** Sign-out or an account change: every saved unlock goes. True when one existed. */
export function forgetAll(deps: LifecycleDeps, reason: 'sign-out' | 'account'): boolean {
  try {
    const removed = deps.store.removeAll();
    if (removed === 0) return false;
    console.info(`${LOG} saved unlock forgotten`, { reason });
    deps.notify({ kind: 'forgotten', reason, name: null });
    return true;
  } catch (err) {
    console.warn(`${LOG} forgetting saved unlocks failed`, { reason, name: errName(err) });
    return false;
  }
}

/** The open vault was released: it stops opening at startup here and its saved unlock goes. */
export function afterRelease(deps: LifecycleDeps, releasedPath: string): void {
  try {
    const list = readList(deps);
    const item = itemAt(list, releasedPath);
    if (item === null) return;
    forgetItem(deps, item);
    writeList(deps, (list ?? []).filter((o) => o !== item));
    deps.notify({ kind: 'forgotten', reason: 'release', name: vaultDisplayName(releasedPath) });
  } catch (err) {
    console.warn(`${LOG} release follow-up failed`, { name: errName(err) });
  }
}

/** Make my own copy of the startup vault: the copy opens at startup instead, with no saved unlock. */
export function afterOwnCopy(deps: LifecycleDeps, originalPath: string, copy: { readonly path: string; readonly lineageId: string }): void {
  try {
    const list = readList(deps);
    const item = itemAt(list, originalPath);
    if (item === null) return;
    const hadSaved = forgetItem(deps, item);
    const mine: StartupItem = { kind: 'personal', path: copy.path, lineageId: copy.lineageId };
    writeList(deps, (list ?? []).map((o) => (o === item ? mine : o)));
    if (hadSaved) deps.notify({ kind: 'forgotten', reason: 'own-copy', name: vaultDisplayName(originalPath) });
  } catch (err) {
    console.warn(`${LOG} own copy follow-up failed`, { name: errName(err) });
  }
}

export interface AccountSource {
  onInitialized(cb: () => void): void;
  onStateChange(cb: () => void): void;
  hasInitialized(): boolean;
}

/**
 * Any change of signed-in user id after sign-in settled (A to null, A to B, null to A) forgets
 * every saved unlock. Changes while auth is still starting are the session being restored.
 */
export function watchAccountChange(auth: AccountSource, deps: LifecycleDeps): void {
  let baseline: string | null | undefined;
  auth.onInitialized(() => {
    baseline ??= deps.userId();
  });
  auth.onStateChange(() => {
    if (!auth.hasInitialized() || baseline === undefined) return;
    const next = deps.userId();
    if (next === baseline) return;
    const reason = next === null ? 'sign-out' : 'account';
    baseline = next;
    forgetAll(deps, reason);
  });
}
