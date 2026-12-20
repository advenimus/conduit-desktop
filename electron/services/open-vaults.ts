/**
 * Every open vault, personal and team, keyed by vault id: a personal vault's sync lineage id (the
 * vault key its device lease uses), a team vault's id. A vault stays here while soft-locked, with
 * the reason it was locked. One vault (or none) is in front: the one the window shows. Every call
 * names the vault it acts on; none acts on the vault in front.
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

/**
 * One rule for whether a vault of the registry can be used now, for in-app screens and agent
 * tools alike: unlocked, and not soft-locked (taken over, another account's, an update needed).
 */
export function isUsable(open: { readonly lockReason: unknown; readonly vault: { isUnlocked(): boolean } }): boolean {
  return open.lockReason === null && open.vault.isUnlocked();
}

export class OpenVaultRegistry<V> {
  private readonly open_ = new Map<string, OpenVault<V>>();
  private active: string | null = null;
  private readonly listeners: (() => void)[] = [];

  /** Called after every change of the list, a lock reason, a name or the vault in front. */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  /** The vault in front of the user; null when none is (a locked vault's unlock screen, the hub). */
  activeId(): string | null {
    return this.active;
  }

  activate(id: string | null): void {
    if (id !== null && !this.open_.has(id)) throw new Error(NOT_OPEN_MESSAGE);
    this.active = id;
    this.changed();
  }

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
    this.active = entry.id;
    this.changed();
    return entry;
  }

  /** The vault that was open under `id`, or null when none was. */
  close(id: string): OpenVault<V> | null {
    const entry = this.get(id);
    if (entry === null) return null;
    this.open_.delete(id);
    if (this.active === id) this.active = null;
    this.changed();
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
    this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error('[vault] an open-vault listener failed', { name: err instanceof Error ? err.name : 'Error' });
      }
    }
  }

  /** In the order they were opened. */
  list(kind?: OpenVaultKind): OpenVault<V>[] {
    const all = [...this.open_.values()];
    return kind === undefined ? all : all.filter((o) => o.kind === kind);
  }
}
