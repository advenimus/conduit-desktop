// Which open vaults a chat can reach: every open vault (including vaults opened later), or the
// vaults the user chose. Pure: no Node or DOM imports, so the main process and the renderer share it.

import type { ChatEvent } from './chat-events.js';

export interface ReachVault {
  readonly id: string;
  readonly name: string;
}

export type VaultReach = { readonly kind: 'all' } | { readonly kind: 'chosen'; readonly vaults: readonly ReachVault[] };

export const ALL_OPEN_VAULTS: VaultReach = Object.freeze({ kind: 'all' });

/** What a damaged saved reach reads as: no vault, never more than the user chose. */
const NO_VAULT: VaultReach = Object.freeze({ kind: 'chosen', vaults: Object.freeze([]) });

/** More vaults than anyone keeps open; longer than any vault id or name. */
const VAULTS_MAX = 100;
const TEXT_MAX = 500;

const UNREADABLE = 'Say which vaults the chat can reach.';

export function reachesVault(reach: VaultReach, vaultId: string): boolean {
  return reach.kind === 'all' || reach.vaults.some((v) => v.id === vaultId);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= TEXT_MAX;
}

/**
 * The reach the user chose: "all", or the ids of open vaults, each named as `nameOf` names it now
 * (null: not a vault the chat may be given). Throws a message for the user.
 */
export function chosenReach(raw: unknown, nameOf: (id: string) => string | null): VaultReach {
  if (raw === 'all') return ALL_OPEN_VAULTS;
  if (!Array.isArray(raw) || raw.length > VAULTS_MAX || !raw.every(isText)) throw new Error(UNREADABLE);
  if (raw.length === 0) throw new Error('Choose at least one vault, or All open vaults.');
  const vaults: ReachVault[] = [];
  for (const id of new Set(raw)) {
    const name = nameOf(id);
    if (name === null) throw new Error('That vault is not open.');
    vaults.push({ id, name });
  }
  return { kind: 'chosen', vaults };
}

function isReachVault(raw: unknown): raw is ReachVault {
  const v = raw as { id?: unknown; name?: unknown } | null;
  return typeof v === 'object' && v !== null && isText(v.id) && typeof v.name === 'string' && v.name.length <= TEXT_MAX;
}

/** A reach as a saved chat or an event carries it. */
export function readReach(raw: unknown): VaultReach {
  const r = raw as { kind?: unknown; vaults?: unknown } | null;
  if (typeof r !== 'object' || r === null) return NO_VAULT;
  if (r.kind === 'all') return ALL_OPEN_VAULTS;
  if (r.kind !== 'chosen' || !Array.isArray(r.vaults) || r.vaults.length > VAULTS_MAX || !r.vaults.every(isReachVault)) return NO_VAULT;
  return { kind: 'chosen', vaults: r.vaults.map(({ id, name }) => ({ id, name })) };
}

/** The reach a saved chat ended with: its latest change, else every open vault. */
export function savedReach(events: readonly ChatEvent[]): VaultReach {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type === 'vault_reach') return readReach(event.reach);
  }
  return ALL_OPEN_VAULTS;
}

/** One row of the "Can reach" picker: a vault open now, or a chosen vault that is not open. */
export interface ReachRow {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
  readonly checked: boolean;
}

/** Every open vault, then the chosen vaults that are not open now. */
export function reachRows(reach: VaultReach, openVaults: readonly ReachVault[]): ReachRow[] {
  const chosen = (id: string) => reach.kind === 'all' || reach.vaults.some((v) => v.id === id);
  const open = openVaults.map((v) => ({ id: v.id, name: v.name, open: true, checked: chosen(v.id) }));
  const closed = reach.kind === 'chosen' ? reach.vaults.filter((v) => !openVaults.some((o) => o.id === v.id)) : [];
  return [...open, ...closed.map((v) => ({ id: v.id, name: v.name, open: false, checked: true }))];
}
