/**
 * The vault an in-app screen's call acts on: the open vault it names by id. A named vault must be
 * open, unlocked and not taken over by another device; otherwise the call is refused and never
 * falls back to another vault.
 */

import { logAudit, type AuditEvent } from '../services/audit.js';
import { isUsable, type OpenVaultKind } from '../services/open-vaults.js';
import type { AppState } from '../services/state.js';
import { VAULT_NOT_OPEN_MESSAGE } from './manual-session.js';

export const NO_VAULT_NAMED_MESSAGE = 'Open a vault first.';

export interface TargetVault<V> {
  /** The registry id. */
  readonly id: string;
  readonly kind: OpenVaultKind;
  readonly teamId: string | null;
  readonly vault: V;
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

function openAndUnlocked<V extends { isUnlocked(): boolean }>(state: NamedVaultState<V>, vaultId: string): Registered<V> | null {
  const open = state.openVaults.get(vaultId);
  return open !== null && isUsable(open) ? open : null;
}

export function namedVault<V extends { isUnlocked(): boolean }>(state: NamedVaultState<V>, vaultId: unknown): TargetVault<V> {
  if (typeof vaultId !== 'string' || vaultId === '') throw new Error(NO_VAULT_NAMED_MESSAGE);
  const open = openAndUnlocked(state, vaultId);
  if (open === null) throw new Error(VAULT_NOT_OPEN_MESSAGE);
  return { id: vaultId, kind: open.kind, teamId: open.teamId, vault: open.vault };
}

/** The vault a list call reads; null (an empty list) when the named vault is not open, or none is named. */
export function listedVault<V extends { isUnlocked(): boolean }>(state: NamedVaultState<V>, args: { vaultId?: unknown } | null | undefined): V | null {
  const vaultId = args?.vaultId;
  return typeof vaultId === 'string' ? (openAndUnlocked(state, vaultId)?.vault ?? null) : null;
}

/** Writes a change to the team audit log of the vault it was made in; personal vaults have none. */
export function logVaultAudit(state: AppState, target: Pick<TargetVault<unknown>, 'id' | 'kind' | 'teamId'>, event: AuditEvent): void {
  if (target.kind !== 'team' || target.teamId === null) return;
  logAudit(state, { ...event, teamVaultId: target.id, teamId: target.teamId });
}

/** The open vault a call names by `vaultId`; refused when it names none or that vault is not usable. */
export function vaultFor<V extends { isUnlocked(): boolean }>(state: NamedVaultState<V>, args: { vaultId?: unknown } | null | undefined): TargetVault<V> {
  return namedVault(state, args?.vaultId);
}
