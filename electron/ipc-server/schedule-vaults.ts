/**
 * The vaults a scheduled chat an agent sets up reaches, from the `vaults` it names: "all", or open
 * vaults by id or name. Never guessed. A chat that reaches only chosen vaults can set up a
 * scheduled chat that reaches only vaults it reaches itself, never every open vault. Pure.
 */

import { reachesVault, type VaultReach } from '../services/chats/vault-reach.js';
import { OUT_OF_REACH_CODE } from './chat-vault-reach.js';

export interface ScheduleVaultOption {
  readonly id: string;
  readonly name: string;
}

export type ScheduleVaults =
  /** The call left `vaults` out. */
  | { readonly kind: 'unnamed' }
  | { readonly kind: 'all' }
  | { readonly kind: 'chosen'; readonly ids: readonly string[] }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string };

/** `open`: every open vault; `reach`: the asking chat's reach, null outside any chat. */
export function scheduleVaults(requested: unknown, open: readonly ScheduleVaultOption[], reach: VaultReach | null): ScheduleVaults {
  if (requested === undefined) return { kind: 'unnamed' };
  const outside = reach?.kind === 'chosen' ? refused(OUT_OF_REACH_CODE, `This chat reaches only ${namesOf(reach.vaults)}, ${ONLY_THOSE}`) : null;
  if (requested === 'all') return outside ?? { kind: 'all' };
  if (!Array.isArray(requested) || requested.length > VAULTS_MAX || !requested.every(isName)) return refused(INVALID, UNREADABLE);
  if (requested.length === 0) return refused(INVALID, 'Name at least one vault, or "all".');
  const ids: string[] = [];
  for (const name of requested) {
    const id = matchOf(name.trim(), open);
    if (typeof id !== 'string') return id;
    if (reach !== null && !reachesVault(reach, id)) return outside as ScheduleVaults;
    if (!ids.includes(id)) ids.push(id);
  }
  return { kind: 'chosen', ids };
}

/** More vaults than anyone keeps open. */
const VAULTS_MAX = 100;
const INVALID = 'INVALID_ARGUMENT';
const UNREADABLE = 'vaults must be "all" or a list of open vaults\' ids or names.';

const isName = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** The id of the one open vault with this id or name, or why there is none. */
function matchOf(name: string, open: readonly ScheduleVaultOption[]): string | ScheduleVaults {
  const matches = open.filter((v) => v.id === name || v.name === name);
  if (matches.length > 1) return { kind: 'refused', code: 'VAULT_AMBIGUOUS', message: `More than one open vault is called "${name}", so name it by its id: ${listed(matches)}.` };
  if (matches.length === 1) return matches[0].id;
  const listedOpen = open.length === 0 ? 'No vault is open.' : `Open vaults: ${listed(open)}.`;
  return { kind: 'refused', code: 'VAULT_NOT_OPEN', message: `No open vault has the id or name "${name}". ${listedOpen} If the vault is locked or closed, ask the user to open it in Conduit.` };
}

function listed(vaults: readonly ScheduleVaultOption[]): string {
  return vaults.map((v) => `"${v.name}" (id ${v.id})`).join(', ');
}

const ONLY_THOSE = 'so a scheduled chat it sets up can reach only those vaults. Name them in vaults.';

function refused(code: string, message: string): ScheduleVaults {
  return { kind: 'refused', code, message };
}

function namesOf(vaults: readonly ScheduleVaultOption[]): string {
  return vaults.map((v) => `"${v.name}"`).join(', ');
}
