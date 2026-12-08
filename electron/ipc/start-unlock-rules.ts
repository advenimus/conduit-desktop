/**
 * Start unlock: once per app start, a person opens the trusted vaults. One system prompt (Touch ID on
 * macOS, Windows Hello on Windows) opens every listed vault that has its own entry for it; the others
 * ask for their master password. Nothing is
 * stored for this: each vault opens from the entry it already has, and trust itself stays a
 * non-secret record.
 */

import { vaultDisplayName } from './startup-vault-core.js';
import type { TrustRecord } from './vault-trust-rules.js';
import { BiometricCancelledError } from '../services/vault/biometric-gate.js';

/** A trusted vault on the start unlock prompt. */
export interface StartUnlockVault {
  readonly vaultId: string;
  readonly name: string;
  readonly path: string;
  /** It has a Touch ID (or Windows Hello) entry of its own. */
  readonly touchId: boolean;
  readonly open: boolean;
}

export interface StartUnlockDeps {
  /** What the system prompt is called here: "Touch ID" or "Windows Hello". */
  readonly biometricName: string;
  records(): readonly TrustRecord[];
  fileExists(path: string): boolean;
  /** The id of the vault in the file at `path`, read without its password. */
  lineageAt(path: string): Promise<string | null>;
  isOpen(vaultId: string): boolean;
  hasTouchId(vaultId: string): boolean;
  /** One system prompt, then each vault's own stored password; a vault whose entry cannot be read is left out. */
  readTouchIdPasswords(vaultIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** Opens the vault file as an unlock by a person; resolves to the id of the vault that opened. */
  open(req: { readonly path: string; readonly password: string; readonly how: 'touch-id' | 'password' }): Promise<string>;
  lock(vaultId: string): Promise<void>;
}

export interface StartUnlockResult {
  readonly vaultId: string;
  readonly opened: boolean;
  readonly error: string | null;
}

export const noBiometricMessage = (name: string): string => `No vault on the list unlocks with ${name}.`;
export const biometricUnreadableMessage = (name: string): string => `${name} could not open this vault. Type its master password.`;
export const FILE_CHANGED_MESSAGE = 'This vault file changed. Open it from the vault list.';
export const NOT_LISTED_MESSAGE = 'That vault is not on the list of trusted vaults to unlock.';
export const PASSWORD_REQUIRED_MESSAGE = 'Type the master password.';
export const NOT_ASKING_MESSAGE = 'Conduit is not asking to unlock trusted vaults now.';

type Phase ='ready' | 'asking' | 'ended';

export class StartUnlock {
  private phase: Phase = 'ready';
  private listed: readonly StartUnlockVault[] = [];

  constructor(private readonly deps: StartUnlockDeps) {}

  /** The trusted vaults to unlock, once per app start; null when already asked or nothing is trusted here. */
  async begin(): Promise<readonly StartUnlockVault[] | null> {
    if (this.phase !== 'ready') return null;
    this.phase = 'asking';
    this.listed = await this.find();
    if (this.listed.length === 0) this.phase = 'ended';
    return this.phase === 'asking' ? this.listed : null;
  }

  /** Unlocked, or skipped: the prompt is over for this app run. */
  end(): void {
    this.phase = 'ended';
    this.listed = [];
  }

  private requireAsking(): void {
    if (this.phase !== 'asking') throw new Error(NOT_ASKING_MESSAGE);
  }

  /** The listed vaults as they are now. */
  vaults(): readonly StartUnlockVault[] {
    return this.listed.map((v) => ({ ...v, open: this.deps.isOpen(v.vaultId) }));
  }

  /**
   * One system prompt for every listed vault still locked that has its own entry. A cancel rejects,
   * so the person can try again; any other failure leaves each of those vaults to its password.
   */
  async withTouchId(): Promise<StartUnlockResult[]> {
    this.requireAsking();
    const targets = this.vaults().filter((v) => v.touchId && !v.open);
    if (targets.length === 0) throw new Error(noBiometricMessage(this.deps.biometricName));
    const unreadable = biometricUnreadableMessage(this.deps.biometricName);
    let passwords: ReadonlyMap<string, string>;
    try {
      passwords = await this.deps.readTouchIdPasswords(targets.map((v) => v.vaultId));
    } catch (err) {
      if (err instanceof BiometricCancelledError) throw err;
      const reason = err instanceof Error && err.message !== '' ? err.message : unreadable;
      return targets.map((v) => ({ vaultId: v.vaultId, opened: false, error: reason }));
    }
    const results: StartUnlockResult[] = [];
    for (const v of targets) {
      const password = passwords.get(v.vaultId);
      if (password === undefined) results.push({ vaultId: v.vaultId, opened: false, error: unreadable });
      else results.push(await this.openOne(v, password, 'touch-id'));
    }
    return results;
  }

  /** A listed vault with its master password. Already open: nothing to do. */
  async withPassword(vaultId: unknown, password: unknown): Promise<StartUnlockResult> {
    this.requireAsking();
    const v = this.vaults().find((l) => l.vaultId === vaultId);
    if (v === undefined) throw new Error(NOT_LISTED_MESSAGE);
    if (typeof password !== 'string' || password === '') throw new Error(PASSWORD_REQUIRED_MESSAGE);
    if (v.open) return { vaultId: v.vaultId, opened: true, error: null };
    return this.openOne(v, password, 'password');
  }

  private async openOne(v: StartUnlockVault, password: string, how: 'touch-id' | 'password'): Promise<StartUnlockResult> {
    const failed = (error: string): StartUnlockResult => ({ vaultId: v.vaultId, opened: false, error });
    if (!(await this.holds(v.path, v.vaultId))) return failed(FILE_CHANGED_MESSAGE);
    let opened: string;
    try {
      opened = await this.deps.open({ path: v.path, password, how });
    } catch (err) {
      return failed(err instanceof Error ? err.message : String(err));
    }
    if (opened === v.vaultId) return { vaultId: v.vaultId, opened: true, error: null };
    await this.deps.lock(opened);
    return failed(FILE_CHANGED_MESSAGE);
  }

  private async find(): Promise<StartUnlockVault[]> {
    const out: StartUnlockVault[] = [];
    for (const r of this.deps.records()) {
      // A trusted team vault is not listed: it has no master password or Touch ID entry and opens from the vault list.
      if (r.kind !== 'personal' || r.path === null || !(await this.holds(r.path, r.vaultId))) continue;
      out.push({ vaultId: r.vaultId, name: vaultDisplayName(r.path), path: r.path, touchId: this.deps.hasTouchId(r.vaultId), open: this.deps.isOpen(r.vaultId) });
    }
    return out;
  }

  /** Another vault file can sit at a trusted vault's path: only the vault itself counts. */
  private async holds(path: string, vaultId: string): Promise<boolean> {
    if (!this.deps.fileExists(path)) return false;
    try {
      return (await this.deps.lineageAt(path)) === vaultId;
    } catch {
      return false;
    }
  }
}
