/**
 * Every open vault, personal and team, keyed by vault id: a personal vault's sync lineage id (the
 * vault key its device lease uses), a team vault's id. A vault stays here while soft-locked, with
 * the reason it was locked.
 */

import type { LockedReason } from './vault-session/host.js';

export const ALREADY_OPEN_MESSAGE = 'This vault is already open.';
const NO_ID_MESSAGE = 'An open vault needs an id.';
const NOT_OPEN_MESSAGE = 'This vault is not open.';

export type OpenVaultKind = 'personal' | 'team';

export interface OpenVault<V> {
  readonly id: string;
  readonly kind: OpenVaultKind;
  readonly vault: V;
  /** The team vault's name as the user sees it; null for personal vaults. */
  readonly name: string | null;
  readonly teamId: string | null;
  readonly lockReason: LockedReason | null;
}

export interface OpenVaultInput<V> {
  readonly id: string;
  readonly kind: OpenVaultKind;
  readonly vault: V;
  readonly name?: string | null;
  readonly teamId?: string | null;
  readonly lockReason?: LockedReason | null;
}

export class OpenVaultRegistry<V> {
  private readonly open_ = new Map<string, OpenVault<V>>();

  /** Refuses an id already open: two copies of one vault key on a device supersede each other's lease. */
  open(input: OpenVaultInput<V>): OpenVault<V> {
    if (!input.id) throw new Error(NO_ID_MESSAGE);
    if (this.open_.has(input.id)) throw new Error(ALREADY_OPEN_MESSAGE);
    const entry: OpenVault<V> = {
      id: input.id,
      kind: input.kind,
      vault: input.vault,
      name: input.name ?? null,
      teamId: input.teamId ?? null,
      lockReason: input.lockReason ?? null,
    };
    this.open_.set(entry.id, entry);
    return entry;
  }

  /** The vault that was open under `id`, or null when none was. */
  close(id: string): OpenVault<V> | null {
    const entry = this.get(id);
    this.open_.delete(id);
    return entry;
  }

  get(id: string): OpenVault<V> | null {
    return this.open_.get(id) ?? null;
  }

  lockReason(id: string): LockedReason | null {
    return this.get(id)?.lockReason ?? null;
  }

  setLockReason(id: string, reason: LockedReason | null): void {
    this.replace(id, (entry) => ({ ...entry, lockReason: reason }));
  }

  rename(id: string, name: string | null): void {
    this.replace(id, (entry) => ({ ...entry, name }));
  }

  private replace(id: string, change: (entry: OpenVault<V>) => OpenVault<V>): void {
    const entry = this.get(id);
    if (entry === null) throw new Error(NOT_OPEN_MESSAGE);
    this.open_.set(id, change(entry));
  }

  /** In the order they were opened. */
  list(kind?: OpenVaultKind): OpenVault<V>[] {
    const all = [...this.open_.values()];
    return kind === undefined ? all : all.filter((o) => o.kind === kind);
  }
}
