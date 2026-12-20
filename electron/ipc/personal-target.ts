/**
 * The open personal vault a call names by `vaultId` (its lineage id, its registry id): the
 * backups, biometric, rename, password and sync screens act on that vault only, never on the
 * vault in front.
 */

import type { ConduitVault } from '../services/vault/vault.js';
import { VAULT_NOT_OPEN_MESSAGE } from './manual-session.js';
import { NO_VAULT_NAMED_MESSAGE } from './named-vault.js';

export const NOT_PERSONAL_MESSAGE = 'This is a team vault. Open a personal vault for this.';

export interface PersonalTarget {
  readonly lineageId: string;
  readonly vault: ConduitVault;
  /** The vault file as it is now. */
  readonly path: string;
}

export interface PersonalTargetState {
  readonly openVaults: { get(id: string): { readonly kind: 'personal' | 'team' } | null };
  readonly appSync: { heldVaults(): readonly { readonly lineageId: string; readonly vault: unknown; readonly path: string }[] };
}

function record(args: unknown): Readonly<Record<string, unknown>> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** The open (or soft-locked) personal vault of a lineage id; throws a message for the user. */
export function personalVaultOf(state: PersonalTargetState, lineageId: unknown): PersonalTarget {
  if (typeof lineageId !== 'string' || lineageId === '') throw new Error(NO_VAULT_NAMED_MESSAGE);
  if (state.openVaults.get(lineageId)?.kind === 'team') throw new Error(NOT_PERSONAL_MESSAGE);
  const held = state.appSync.heldVaults().find((h) => h.lineageId === lineageId);
  if (held === undefined) throw new Error(VAULT_NOT_OPEN_MESSAGE);
  return { lineageId, vault: held.vault as ConduitVault, path: held.path };
}

/** The personal vault `args.vaultId` names. */
export function personalTarget(state: PersonalTargetState, args: unknown): PersonalTarget {
  return personalVaultOf(state, record(args).vaultId);
}

/** The personal vault `args.vaultId` names, while it is unlocked. */
export function unlockedPersonalTarget(state: PersonalTargetState, args: unknown, what: string): PersonalTarget {
  const target = personalTarget(state, args);
  if (!target.vault.isUnlocked()) throw new Error(`Vault must be unlocked to ${what}`);
  return target;
}
