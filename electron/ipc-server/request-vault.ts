/**
 * The vault one socket request reaches: the vault it names, every open vault (a list or search
 * that names none), or the vault in front for requests that do not name vaults yet. The approval
 * question, the secret typing rule, notes masking and the action log all read it from here.
 */

import type { QuestionVault } from '../services/approval-queue.js';
import type { RecordVault } from '../services/action-log/action-record.js';
import { isUsable, type OpenVault, type OpenVaultKind } from '../services/open-vaults.js';
import { questionVaultOf, type QuestionVaultSource } from '../services/question-vault.js';
import { openVaultOf, type OpenVaultSource, type SessionRecord, type SessionVault } from '../services/session-record.js';
import { sameVault } from '../services/vault-lock-scope.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';
import { chooseVault, listedVaults, type VaultChoice, type VaultOption, type VaultUse } from './vault-choice.js';
import { hasConflict, lockedMessageOf, lockedResponse, vaultFailure, VAULT_LOCKED_CODE, type LockedReasonCode, type VaultGuardState } from './vault-guard.js';
import { entryIdsOf, vaultUseOf } from './vault-requests.js';

/** The slice of a vault every request vault reads. */
export interface ReachedVault {
  isUnlocked(): boolean;
  getFilePath(): string;
  getEntryMeta(id: string): unknown;
}

/** How a list result names the vault each item is in; agents pass the id or the name back as `vault`. */
export interface VaultLabel {
  readonly id: string;
  readonly name: string;
}

export interface RequestVault<V = unknown> {
  readonly kind: 'front' | 'named' | 'every';
  /** The one vault the request acts on, while it is unlocked; null for none or every vault. */
  unlocked(): V | null;
  /** Every vault the request reaches that is unlocked now, with its label (null in front: it has no registry id). */
  reached(): { readonly vault: V; readonly label: VaultLabel | null }[];
  /** Open vaults a list skips because they are locked, and why. */
  skipped(): { readonly id: string; readonly name: string; readonly reason: string }[];
  question(): QuestionVault | null;
  record(): RecordVault | null;
  /** The vault as a session records it. */
  ref(): SessionVault | null;
  locked(message: string): IpcResponse;
  hasConflict(entryId: string): boolean;
}

/** What the vault in front is read from (today's single-vault path). */
export type FrontVaultState = QuestionVaultSource & OpenVaultSource & Omit<VaultGuardState, 'vault'>;

export type RequestVaultState = Omit<FrontVaultState, 'openVaults' | 'appSync'> & {
  readonly openVaults: {
    list(kind?: OpenVaultKind): readonly OpenVault<unknown>[];
    get(id: string): OpenVault<unknown> | null;
  };
  readonly appSync?: { hasConflictForEntry(entryId: string, lineageId?: string): boolean };
  readonly mcpConnections: { get(sessionId: string): SessionRecord | undefined };
};

const TEAM_VAULT_NAME = 'Team vault';
const PERSONAL_VAULT_NAME = 'Vault';

/** The vault's name as the user sees it: a team vault's name, a personal vault's file name. */
export function vaultNameOf(open: Pick<OpenVault<unknown>, 'kind' | 'name' | 'vault'>): string {
  if (open.kind === 'team') return open.name || TEAM_VAULT_NAME;
  const file = (open.vault as ReachedVault).getFilePath().replace(/.*[/\\]/, '');
  return file.replace(/\.conduit$/, '') || PERSONAL_VAULT_NAME;
}

export function optionOf(open: OpenVault<unknown>): VaultOption {
  return { id: open.id, name: vaultNameOf(open), lockReason: open.lockReason as LockedReasonCode | null, unlocked: (open.vault as ReachedVault).isUnlocked() };
}

function isOpenNow(open: OpenVault<unknown>): boolean {
  return isUsable(open as OpenVault<ReachedVault>);
}

/** Today's behaviour: the vault in front. */
export function frontVault<V>(state: FrontVaultState): RequestVault<V> {
  const unlocked = (): V | null => {
    const vault = state.getActiveVault() as (V & { isUnlocked(): boolean }) | undefined;
    return vault && vault.isUnlocked() ? vault : null;
  };
  return {
    kind: 'front',
    unlocked,
    reached: () => {
      const vault = unlocked();
      return vault === null ? [] : [{ vault, label: null }];
    },
    skipped: () => [],
    question: () => questionVaultOf(state),
    record: () => {
      const q = questionVaultOf(state);
      if (q === null) return null;
      return { id: q.id, name: q.name, kind: state.teamVaultManager.getActiveVaultId() === q.id ? 'team' : 'personal' };
    },
    ref: () => openVaultOf(state),
    locked: (message) => lockedResponse(state, message),
    hasConflict: (entryId) => hasConflict(state as VaultGuardState, entryId),
  };
}

function questionOf(open: OpenVault<unknown>): QuestionVault {
  // Personal questions name their vault by file, so a lock of that file denies them.
  const id = open.kind === 'team' ? open.id : (open.vault as ReachedVault).getFilePath();
  return { id, name: vaultNameOf(open) };
}

/** One open vault of the registry. Every read checks it is still that vault and still open. */
export function namedVault<V>(state: RequestVaultState, chosen: OpenVault<unknown>): RequestVault<V> {
  const { id } = chosen;
  const current = (): OpenVault<unknown> | null => {
    const now = state.openVaults.get(id);
    return now !== null && now.vault === chosen.vault && isOpenNow(now) ? now : null;
  };
  const unlocked = (): V | null => (current()?.vault as V | undefined) ?? null;
  return {
    kind: 'named',
    unlocked,
    reached: () => {
      const open = current();
      return open === null ? [] : [{ vault: open.vault as V, label: { id, name: vaultNameOf(open) } }];
    },
    skipped: () => [],
    question: () => {
      const open = current();
      return open === null ? null : questionOf(open);
    },
    record: () => {
      const open = current();
      return open === null ? null : { ...questionOf(open), kind: open.kind };
    },
    ref: () => ({ kind: chosen.kind, vaultId: id }),
    locked: (message) => {
      const reason = state.openVaults.get(id)?.lockReason as LockedReasonCode | null | undefined;
      if (reason) return { type: 'Error', payload: { code: VAULT_LOCKED_CODE, message: lockedMessageOf(reason), reason } };
      return errorResponse(VAULT_LOCKED_CODE, message);
    },
    hasConflict: (entryId) => {
      if (chosen.kind !== 'personal' || current() === null || state.appSync === undefined) return false;
      try {
        return state.appSync.hasConflictForEntry(entryId, id);
      } catch (err) {
        console.warn('[sync] has_conflict lookup failed:', (err as Error)?.name ?? 'Error');
        return false;
      }
    },
  };
}

/** Every open vault: a list or search that names none. Its questions name every vault it reads. */
export function everyVault<V>(state: RequestVaultState): RequestVault<V> {
  const open = () => state.openVaults.list().filter(isOpenNow);
  return {
    kind: 'every',
    unlocked: () => null,
    reached: () => open().map((o) => ({ vault: o.vault as V, label: { id: o.id, name: vaultNameOf(o) } })),
    skipped: () =>
      state.openVaults.list().filter((o) => !isOpenNow(o)).map((o) => ({ id: o.id, name: vaultNameOf(o), reason: o.lockReason ?? 'locked' })),
    question: () => {
      const all = open().map(questionOf);
      if (all.length === 0) return null;
      return { id: all.map((q) => q.id).join('\n'), name: namesOf(all.map((q) => q.name)) };
    },
    record: () => null,
    ref: () => null,
    locked: (message) => {
      const locked = state.openVaults.list().filter((o) => !isOpenNow(o)).map((o) => `"${vaultNameOf(o)}"`);
      if (locked.length === 0) return errorResponse(VAULT_LOCKED_CODE, message);
      return errorResponse(VAULT_LOCKED_CODE, `Every open vault is locked: ${locked.join(', ')}. Ask the user to unlock one in Conduit.`);
    },
    hasConflict: () => false,
  };
}

function namesOf(names: readonly string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export type VaultResolution<V> =
  | { readonly kind: 'reached'; readonly vault: RequestVault<V> }
  | { readonly kind: 'refused'; readonly response: IpcResponse };

interface VaultRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

function refusalOf({ kind: _kind, ...payload }: Extract<VaultChoice, { kind: 'refused' }>): IpcResponse {
  return { type: 'Error', payload };
}

/** Which vault the request reaches, from the registry alone: nothing is read from any vault. */
export function chooseRequestVault<V>(request: VaultRequest, state: RequestVaultState): VaultResolution<V> {
  return resolveVault(request.payload?.vault, vaultUseOf(request), state);
}

/** The vault a request reaches from the `vault` it names and what it needs; null: the vault in front, as before. */
export function resolveVault<V>(requested: unknown, use: VaultUse | null, state: RequestVaultState): VaultResolution<V> {
  if (use === null) return { kind: 'reached', vault: frontVault(state) };
  return resolveChoice(chooseVault(requested, use, state.openVaults.list().map(optionOf)), state);
}

export function resolveChoice<V>(choice: VaultChoice, state: RequestVaultState): VaultResolution<V> {
  switch (choice.kind) {
    case 'refused': return { kind: 'refused', response: refusalOf(choice) };
    case 'named': return { kind: 'reached', vault: namedVault(state, state.openVaults.get(choice.id) as OpenVault<unknown>) };
    case 'every': return { kind: 'reached', vault: everyVault(state) };
    default: return { kind: 'reached', vault: frontVault(state) };
  }
}

function labelOfVault(state: RequestVaultState, ref: SessionVault): string {
  const open = state.openVaults.get(ref.vaultId);
  return open === null ? 'a vault that is not open' : `the vault ${listedVaults([optionOf(open)])}`;
}

/** A session id named with a vault other than the one the session was opened from. */
export function wrongVaultResponse(state: RequestVaultState, sessionId: string, opened: SessionVault, named: string): IpcResponse {
  return errorResponse('WRONG_VAULT', `Session ${sessionId} was opened from ${labelOfVault(state, opened)}, not from "${named}". Name the vault the session came from.`);
}

/**
 * Refuses a request whose entries are not in the vault it names: an entry id the vault does not
 * hold, or a session opened from another vault. Copies of a vault share entry ids, so a session
 * id is checked against the vault it was opened from, not only by its entry id.
 */
export function pairingRefusal(request: VaultRequest, state: RequestVaultState, reached: RequestVault<ReachedVault>): IpcResponse | null {
  if (reached.kind !== 'named') return null;
  const [reach] = reached.reached();
  if (reach === undefined) return reached.locked('The vault is locked. Ask the user to unlock it in Conduit.');
  const { vault } = reach;
  const label = reach.label as VaultLabel;
  const ref = reached.ref() as SessionVault;
  for (const id of entryIdsOf(request)) {
    const session = state.mcpConnections.get(id);
    if (session?.origin.vault && !sameVault(session.origin.vault, ref)) return wrongVaultResponse(state, id, session.origin.vault, label.name);
    const entryId = session?.origin.entryId ?? id;
    try {
      vault.getEntryMeta(entryId);
    } catch (e) {
      const failure = vaultFailure('NOT_FOUND', e);
      if ((failure.payload as { code: string }).code === VAULT_LOCKED_CODE) return failure;
      return errorResponse(
        'NOT_FOUND',
        `No entry with id ${entryId} in the vault "${label.name}" (id ${label.id}). List and search results say which vault each entry is in; name that vault.`,
      );
    }
  }
  return null;
}
