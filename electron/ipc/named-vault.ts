/**
 * The vault an in-app screen's call acts on: the open vault it names by id. A named vault must be
 * open, unlocked and not taken over by another device; otherwise the call is refused and never
 * falls back to another vault.
 */

import { logAudit, type AuditEvent } from '../services/audit.js';
import type { OpenVaultKind } from '../services/open-vaults.js';
import type { AppState } from '../services/state.js';
import { VAULT_NOT_OPEN_MESSAGE } from './manual-session.js';

export const NO_VAULT_NAMED_MESSAGE = 'Open a vault first.';

export interface TargetVault<V> {
  /** The registry id; null only for a caller that named no vault and had none in front. */
  readonly id: string | null;
  readonly kind: OpenVaultKind;
  readonly teamId: string | null;
  readonly vault: V;
}

export interface NamedVault<V> extends TargetVault<V> {
  readonly id: string;
}

interface Registered<V> {
  readonly kind: OpenVaultKind;
  readonly vault: V;
  readonly teamId: string | null;
  readonly lockReason: unknown;
}

export interface NamedVaultState<V> {
  readonly openVaults: { get(id: string): Registered<V> | null };
}

export interface VaultForState<V> extends NamedVaultState<V> {
  readonly openVaults: { get(id: string): Registered<V> | null; activeId(): string | null };
  getActiveVault(): V;
}

function openAndUnlocked<V extends { isUnlocked(): boolean }>(state: NamedVaultState<V>, vaultId: string): Registered<V> | null {
  const open = state.openVaults.get(vaultId);
  return open !== null && open.lockReason === null && open.vault.isUnlocked() ? open : null;
}

export function namedVault<V extends { isUnlocked(): boolean }>(state: NamedVaultState<V>, vaultId: unknown): NamedVault<V> {
  if (typeof vaultId !== 'string' || vaultId === '') throw new Error(NO_VAULT_NAMED_MESSAGE);
  const open = openAndUnlocked(state, vaultId);
  if (open === null) throw new Error(VAULT_NOT_OPEN_MESSAGE);
  return { id: vaultId, kind: open.kind, teamId: open.teamId, vault: open.vault };
}

/** The vault a list call reads; null (an empty list) when the named vault is not open. */
export function listedVault<V extends { isUnlocked(): boolean }>(
  state: VaultForState<V>,
  args: { vaultId?: unknown } | null | undefined,
  channel?: string,
): V | null {
  if (args?.vaultId !== undefined) {
    return typeof args.vaultId === 'string' ? (openAndUnlocked(state, args.vaultId)?.vault ?? null) : null;
  }
  const front = vaultFor(state, args, channel).vault;
  return front.isUnlocked() ? front : null;
}

/** Writes a change to the team audit log of the vault it was made in; personal vaults have none. */
export function logVaultAudit(state: AppState, target: Pick<TargetVault<unknown>, 'id' | 'kind' | 'teamId'>, event: AuditEvent): void {
  if (target.kind !== 'team' || target.id === null || target.teamId === null) return;
  logAudit(state, { ...event, teamVaultId: target.id, teamId: target.teamId });
}

/**
 * The named vault; a caller that sends no `vaultId` key at all (an older caller) gets the vault in
 * front, as before vaults were named.
 */
export function vaultFor<V extends { isUnlocked(): boolean }>(
  state: VaultForState<V>,
  args: { vaultId?: unknown } | null | undefined,
  channel = 'a vault call',
): TargetVault<V> {
  if (args?.vaultId !== undefined) return namedVault(state, args.vaultId);
  console.warn(`[vault] ${channel} named no vault; using the vault in front`);
  const id = state.openVaults.activeId();
  const front = id === null ? null : state.openVaults.get(id);
  return { id, kind: front?.kind ?? 'personal', teamId: front?.teamId ?? null, vault: state.getActiveVault() };
}
