/**
 * Backups per open personal vault: each vault has its own cloud backup, local backup, file
 * watcher (vaults opened in place) and the master password they encrypt with. Locking one
 * vault stops only its own backups.
 */

interface Disableable {
  disable(): void;
}

interface Stoppable {
  stop(): void;
}

export interface BackupServices<C extends Disableable, L extends Disableable> {
  readonly cloudSync: C;
  readonly localBackup: L;
}

/** One vault's backups. The password is held as a buffer so a stop can zero it. */
export class VaultBackupSlot<C extends Disableable, L extends Disableable, W extends Stoppable> {
  vaultWatcher: W | null = null;
  private passwordBuf: Buffer | null = null;

  constructor(
    readonly cloudSync: C,
    readonly localBackup: L,
  ) {}

  get currentMasterPassword(): string | null {
    return this.passwordBuf === null ? null : this.passwordBuf.toString('utf-8');
  }

  set currentMasterPassword(value: string | null) {
    this.passwordBuf?.fill(0);
    this.passwordBuf = value ? Buffer.from(value, 'utf-8') : null;
  }

  stop(): void {
    this.currentMasterPassword = null;
    this.vaultWatcher?.stop();
    this.vaultWatcher = null;
    this.cloudSync.disable();
    this.localBackup.disable();
  }
}

export class VaultBackupSet<V, C extends Disableable, L extends Disableable, W extends Stoppable = Stoppable> {
  private readonly slots = new Map<V, VaultBackupSlot<C, L, W>>();

  /** `stillOpen` says which vaults may keep a slot; the others are stopped when a new slot is made. */
  constructor(
    private readonly create: (vault: V) => BackupServices<C, L>,
    private readonly stillOpen: (vault: V) => boolean,
  ) {}

  /** The vault's backups, made (idle) on first use. */
  slotOf(vault: V): VaultBackupSlot<C, L, W> {
    const found = this.slots.get(vault);
    if (found !== undefined) return found;
    this.dropClosed();
    const { cloudSync, localBackup } = this.create(vault);
    const slot = new VaultBackupSlot<C, L, W>(cloudSync, localBackup);
    this.slots.set(vault, slot);
    return slot;
  }

  peek(vault: V): VaultBackupSlot<C, L, W> | null {
    return this.slots.get(vault) ?? null;
  }

  /** Stops one vault's backups and forgets them. */
  stop(vault: V): void {
    const slot = this.slots.get(vault);
    if (slot === undefined) return;
    this.slots.delete(vault);
    slot.stop();
  }

  stopAll(): void {
    for (const vault of [...this.slots.keys()]) this.stop(vault);
  }

  /** Vaults that have backups, in the order their slots were made. */
  vaults(): V[] {
    return [...this.slots.keys()];
  }

  private dropClosed(): void {
    for (const vault of [...this.slots.keys()]) {
      if (!this.stillOpen(vault)) this.stop(vault);
    }
  }
}
