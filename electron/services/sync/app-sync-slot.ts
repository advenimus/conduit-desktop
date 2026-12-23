/**
 * The personal vaults AppSyncManager holds (spec 6.3, 6.4), keyed by lineage id (the lease's
 * vault key). Opening a vault never closes another. One open runs at a time; a lock or quit that
 * arrives during it cancels its waits and closes whatever it opened (the open then fails, so
 * nothing reports the vault unlocked), and a new open waits for locks that are still flushing.
 * One vault is never held twice: a second open of a held vault is closed again and refused. A
 * soft-locked vault (displaced) is replaced by a re-open of it, and kept when that re-open fails.
 */

import { ALREADY_OPEN_MESSAGE } from '../open-vaults.js';
import { OPEN_CANCELLED_MESSAGE } from '../vault-session/open-errors.js';
import { SYNC_LOG_PREFIX, type SyncLogger } from './host.js';

export const VAULT_ALREADY_OPEN_MESSAGE = ALREADY_OPEN_MESSAGE;
export const OPEN_IN_PROGRESS_MESSAGE = 'The vault is still opening. Wait for it to finish.';

export type CloseKind = 'lock' | 'quit';

/** What a slot holds: the open vault's lineage and runtime are all it needs. */
export interface SlotItem {
  readonly lineageId: string;
  readonly runtime: {
    isSoftLocked(): boolean;
    lock(): Promise<unknown>;
    quit(): Promise<unknown>;
  };
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

export class VaultSlots<T extends SlotItem> {
  private readonly held = new Map<string, T>();
  private readonly closing = new Map<string, Promise<void>>();
  private opening: Promise<void> | null = null;
  private closeAfterOpen: CloseKind | null = null;
  private cancelWaiters: (() => void)[] = [];

  constructor(
    private readonly logger: SyncLogger,
    /** Told each vault that now holds `lineageId`, or null when it left (the open-vault registry follows it). */
    private readonly onChange: (lineageId: string, current: T | null) => void = () => {},
  ) {}

  get(lineageId: string): T | null {
    return this.held.get(lineageId) ?? null;
  }

  /** Open and soft-locked vaults, in the order they were opened. */
  list(): T[] {
    return [...this.held.values()];
  }

  /** Held and not soft-locked: another open of this vault must be refused before it takes a lease. */
  isHeldOpen(lineageId: string): boolean {
    const item = this.held.get(lineageId);
    return item !== undefined && !item.runtime.isSoftLocked();
  }

  isOpening(): boolean {
    return this.opening !== null;
  }

  /** Opening, closing, open or soft-locked: a lease may still need a flush and release. */
  isBusy(): boolean {
    return this.opening !== null || this.closing.size > 0 || this.held.size > 0;
  }

  /** Resolves when a lock or quit arrives during the current open (OpenProgress.cancelRequested). */
  cancelRequested(): Promise<void> {
    if (this.closeAfterOpen !== null) return Promise.resolve();
    return new Promise<void>((resolve) => this.cancelWaiters.push(resolve));
  }

  /** Runs `run` as the only open; its result is held once it succeeds. */
  async open(run: () => Promise<T>): Promise<T> {
    if (this.opening !== null) throw new Error(OPEN_IN_PROGRESS_MESSAGE);
    let settle!: () => void;
    this.opening = new Promise<void>((resolve) => (settle = resolve));
    this.closeAfterOpen = null;
    try {
      await Promise.all(this.closing.values());
      if (this.closeAfterOpen !== null) throw new Error(OPEN_CANCELLED_MESSAGE);
      const item = await run();
      const kind = this.closeAfterOpen;
      if (kind !== null) {
        this.logger.info(`${SYNC_LOG_PREFIX} a ${kind} arrived while the vault was opening; closing it again`);
        await this.closeItem(item, kind);
        throw new Error(OPEN_CANCELLED_MESSAGE);
      }
      if (this.isHeldOpen(item.lineageId)) {
        this.logger.warn(`${SYNC_LOG_PREFIX} the vault opened is already open; closing the second copy`);
        await this.closeItem(item, 'lock');
        throw new Error(VAULT_ALREADY_OPEN_MESSAGE);
      }
      this.hold(item.lineageId, item);
      return item;
    } finally {
      this.opening = null;
      this.closeAfterOpen = null;
      this.releaseCancelWaiters();
      settle();
    }
  }

  /** An open in progress closes itself (with `kind`) and fails; resolves once it has. */
  async cancelOpen(kind: CloseKind): Promise<void> {
    const opening = this.opening;
    if (opening === null) return;
    if (this.closeAfterOpen !== 'quit') this.closeAfterOpen = kind;
    this.releaseCancelWaiters();
    await opening;
  }

  /** Lock or quit one vault; concurrent calls share one close. */
  close(lineageId: string, kind: CloseKind): Promise<void> {
    const running = this.closing.get(lineageId);
    if (running !== undefined) return running;
    const item = this.held.get(lineageId);
    if (item === undefined) return Promise.resolve();
    this.hold(lineageId, null);
    const closing = this.closeItem(item, kind).finally(() => this.closing.delete(lineageId));
    this.closing.set(lineageId, closing);
    return closing;
  }

  /** Every vault at once (their lease calls queue one at a time), and an open in progress is cancelled. */
  async closeAll(kind: CloseKind): Promise<void> {
    const closeHeld = () => Promise.all([...this.held.keys(), ...this.closing.keys()].map((id) => this.close(id, kind)));
    await Promise.all([closeHeld(), this.cancelOpen(kind)]);
    await closeHeld();
  }

  private hold(lineageId: string, item: T | null): void {
    if (item === null) this.held.delete(lineageId);
    else {
      this.held.delete(lineageId);
      this.held.set(lineageId, item);
    }
    try {
      this.onChange(lineageId, item);
    } catch (err) {
      this.logger.error(`${SYNC_LOG_PREFIX} a slot change listener failed`, { name: errName(err) });
    }
  }

  private async closeItem(item: T, kind: CloseKind): Promise<void> {
    try {
      await (kind === 'quit' ? item.runtime.quit() : item.runtime.lock());
    } catch (err) {
      this.logger.error(`${SYNC_LOG_PREFIX} ${kind} did not finish cleanly`, { name: errName(err) });
    }
  }

  private releaseCancelWaiters(): void {
    const waiters = this.cancelWaiters;
    this.cancelWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
