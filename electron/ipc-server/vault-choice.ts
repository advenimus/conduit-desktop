/**
 * Which open vault a request reaches, from the `vault` it names (an open vault's id or its name).
 * Never guesses: vault copies can share entry ids, so an id is never looked up across vaults.
 */

import { lockedMessageOf, VAULT_LOCKED_CODE, type LockedReasonCode } from './vault-guard.js';

/** A chat limited to chosen vaults named an open vault outside them. */
export const OUT_OF_REACH_CODE = 'VAULT_OUT_OF_REACH';
export const ADD_TO_REACH = 'Ask the user to add the vault to this chat in Conduit, from the Can reach chips in the chat header.';

export interface VaultOption {
  readonly id: string;
  readonly name: string;
  /** Why the vault is soft-locked (open on another device, another account, an update needed). */
  readonly lockReason: LockedReasonCode | null;
  readonly unlocked: boolean;
}

/** What a request needs: one vault, every open vault (a list or search), or a vault only if it names one. */
export type VaultUse = 'one' | 'every' | 'optional';

export type VaultChoice =
  /** No vault is open, or the request needs none and names none: it reaches no vault. */
  | { readonly kind: 'none' }
  | { readonly kind: 'named'; readonly id: string }
  | { readonly kind: 'every' }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string; readonly reason?: LockedReasonCode };

/** How a refusal lists vaults, so the agent can copy an id or a name. */
export function listedVaults(vaults: readonly VaultOption[]): string {
  return vaults.map((v) => `"${v.name}" (id ${v.id})`).join(', ');
}

function refused(code: string, message: string): VaultChoice {
  return { kind: 'refused', code, message };
}

const NONE: VaultChoice = { kind: 'none' };

export function chooseVault(requested: unknown, use: VaultUse, open: readonly VaultOption[]): VaultChoice {
  if (requested !== undefined && requested !== null && typeof requested !== 'string') {
    return refused('INVALID_ARGUMENT', 'vault must be the id or name of an open vault, as text.');
  }
  const value = requested?.trim() ?? '';
  if (value !== '') return chooseNamed(value, open);
  if (use === 'optional' || open.length === 0) return NONE;
  if (open.length === 1) return chooseOpenVault(open[0]);
  if (use === 'every') return { kind: 'every' };
  return refused('VAULT_REQUIRED', `Several vaults are open, so say which one with vault (its id or name). Open vaults: ${listedVaults(open)}.`);
}

function chooseNamed(requested: string, open: readonly VaultOption[]): VaultChoice {
  const matches = open.filter((v) => v.id === requested || v.name === requested);
  if (matches.length === 0) {
    const listed = open.length === 0 ? 'No vault is open.' : `Open vaults: ${listedVaults(open)}.`;
    return refused('VAULT_NOT_OPEN', `No open vault has the id or name "${requested}". ${listed} If the vault is locked or closed, ask the user to open it in Conduit.`);
  }
  if (matches.length > 1) {
    return refused('VAULT_AMBIGUOUS', `More than one open vault is called "${requested}", so name it by its id: ${listedVaults(matches)}.`);
  }
  return chooseOpenVault(matches[0]);
}

/** The one open vault given, refused while it is locked or soft-locked. */
export function chooseOpenVault(vault: VaultOption): VaultChoice {
  if (vault.lockReason !== null) return { kind: 'refused', code: VAULT_LOCKED_CODE, message: lockedMessageOf(vault.lockReason), reason: vault.lockReason };
  if (!vault.unlocked) return refused(VAULT_LOCKED_CODE, `The vault "${vault.name}" is locked. Ask the user to unlock it in Conduit.`);
  return { kind: 'named', id: vault.id };
}
