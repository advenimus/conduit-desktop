/**
 * The personal vaults the app holds open, each with its file and its ConduitVault object
 * (spec 6.3, 6.4). The single-vault screens act on the selected vault (AppState.vault), found
 * here by object. Opens go into the selected vault, so a lock of it also cancels an open in
 * progress. Locking one vault leaves the others open; a vault that leaves is locked (a private
 * vault opened in place has no working copy that would lock it). Quit closes every vault at once
 * within one total budget: their releases queue one at a time behind the device's lease calls,
 * and a vault still waiting when the budget ends keeps its lease until the server expires it
 * after 90 s, as after a crash.
 */

import path from 'node:path';
import type { SyncLogger, Timers } from './host.js';
import { raceTimeout } from './sync-engine-timers.js';
import { VaultSlots, type SlotItem } from './app-sync-slot.js';

export interface LockableVault {
  lock(): void;
}

export interface HeldVault<V, O extends SlotItem> extends SlotItem {
  readonly opened: O;
  /** The vault file as the user opened it (path.resolve). */
  readonly path: string;
  readonly vault: V;
}

export class PersonalVaults<V extends LockableVault, O extends SlotItem> {
  private readonly slots: VaultSlots<HeldVault<V, O>>;
  private openingVault: V | null = null;

  constructor(
    private readonly logger: SyncLogger,
    private readonly timers: Timers,
    onChange: (lineageId: string, held: HeldVault<V, O> | null) => void = () => {},
  ) {
    this.slots = new VaultSlots<HeldVault<V, O>>(logger, onChange);
  }

  /** Opens into `vault`; the result is held once the open succeeds. */
  async open(vault: V, file: string, run: () => Promise<O>): Promise<HeldVault<V, O>> {
    const opening = this.slots.open(async () => {
      this.openingVault = vault;
      const opened = await run();
      return { lineageId: opened.lineageId, runtime: opened.runtime, opened, path: path.resolve(file), vault };
    });
    try {
      return await opening;
    } catch (err) {
      if (!this.list().some((h) => h.vault === vault)) this.lockObject(vault);
      throw err;
    } finally {
      this.openingVault = null;
    }
  }

  selected(vault: V): HeldVault<V, O> | null {
    return this.list().find((h) => h.vault === vault) ?? null;
  }

  forPath(file: string): HeldVault<V, O> | null {
    const target = path.resolve(file);
    return this.list().find((h) => h.path === target) ?? null;
  }

  get(lineageId: string): HeldVault<V, O> | null {
    return this.slots.get(lineageId);
  }

  list(): HeldVault<V, O>[] {
    return this.slots.list();
  }

  isHeldOpen(lineageId: string): boolean {
    return this.slots.isHeldOpen(lineageId);
  }

  isOpening(): boolean {
    return this.slots.isOpening();
  }

  isBusy(): boolean {
    return this.slots.isBusy();
  }

  cancelRequested(): Promise<void> {
    return this.slots.cancelRequested();
  }

  /** The selected vault: an open into it is cancelled, and the vault it holds is closed. */
  async lockSelected(vault: V): Promise<void> {
    if (this.openingVault === vault) await this.slots.cancelOpen('lock');
    const held = this.selected(vault);
    if (held !== null) await this.lock(held.lineageId);
  }

  async lock(lineageId: string): Promise<void> {
    const held = this.slots.get(lineageId);
    await this.slots.close(lineageId, 'lock');
    if (held !== null) this.lockObject(held.vault);
  }

  async lockAll(): Promise<void> {
    const held = this.list();
    await this.slots.closeAll('lock');
    for (const h of held) this.lockObject(h.vault);
  }

  /** Closes every vault within `capMs` in all; 'cap' when the budget ran out first. */
  async quit(capMs: number): Promise<'done' | 'cap'> {
    if (!this.slots.isBusy()) return 'done';
    const res = await raceTimeout(this.slots.closeAll('quit'), capMs, this.timers);
    return res.kind === 'done' ? 'done' : 'cap';
  }

  private lockObject(vault: V): void {
    try {
      vault.lock();
    } catch (err) {
      this.logger.error('[sync] locking a closed vault failed', { name: err instanceof Error ? err.name : 'Error' });
    }
  }
}
