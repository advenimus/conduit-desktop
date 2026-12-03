/**
 * The start and its automatic tries, per vault (docs/AUTO_UNLOCK.md 4.3, 4.6). The plan runs once
 * per start. Each vault the plan opens with its saved unlock gets its own StartupAttempt: one first
 * try, retries only while that vault's try is open, and its own re-arm after a close.
 */

import { StartupAttempt } from './startup-vault-core.js';

export class StartupAttempts {
  private armed = true;
  private rearmed: ReadonlySet<string> | null = null;
  private planned: readonly string[] = [];
  private readonly byVault = new Map<string, StartupAttempt>();

  constructor(private readonly now: () => number) {}

  /** The plan's one-shot: null once used. `rearmed` limits a re-armed start to those vaults; null at a real start. */
  consume(): { readonly rearmed: ReadonlySet<string> | null } | null {
    if (!this.armed) return null;
    this.armed = false;
    const rearmed = this.rearmed;
    this.rearmed = null;
    return { rearmed };
  }

  /** The plan opens these vaults with their saved unlock: each gets a fresh first try. */
  begin(vaultIds: readonly string[]): void {
    this.planned = [...vaultIds];
    for (const id of vaultIds) {
      const attempt = new StartupAttempt(this.now);
      attempt.consume();
      this.byVault.set(id, attempt);
    }
  }

  /** The vault a request is for: the one it names when planned; with no id, the only vault planned, never one of several. */
  plannedId(vaultId: string | null): string | null {
    if (vaultId === null) return this.planned.length === 1 ? this.planned[0] : null;
    return this.planned.includes(vaultId) ? vaultId : null;
  }

  attemptFor(vaultId: string | null): StartupAttempt | null {
    const id = this.plannedId(vaultId);
    return id === null ? null : (this.byVault.get(id) ?? null);
  }

  /** One vault's try ends; with no id, every try does. */
  finish(vaultId?: string): void {
    if (vaultId !== undefined) this.byVault.get(vaultId)?.finish();
    else for (const attempt of this.byVault.values()) attempt.finish();
  }

  userUnlocked(vaultId: string): void {
    this.byVault.get(vaultId)?.userUnlocked();
  }

  /** These vaults locked; only the close handler's lock of a vault that opened by itself re-arms it. */
  locked(byWindowClose: boolean, vaultIds: readonly string[]): void {
    for (const id of vaultIds) this.byVault.get(id)?.locked(byWindowClose, true);
  }

  cancelRearm(): void {
    for (const attempt of this.byVault.values()) attempt.cancelRearm();
  }

  /** The window shows again: re-arms the start for the vaults whose close qualified. */
  shown(): boolean {
    const ids = [...this.byVault].filter(([, attempt]) => attempt.shown()).map(([id]) => id);
    if (ids.length === 0) return false;
    this.armed = true;
    this.rearmed = new Set(ids);
    return true;
  }
}
