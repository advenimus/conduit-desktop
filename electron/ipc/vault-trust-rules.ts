/**
 * Trusted vaults: which vaults agents may use without asking the user to unlock them. Trust is a
 * non-secret record per vault on this computer (its id, kind, file and when it was granted). Nothing
 * sealed or secret is ever stored for trust: the vault's key stays only in the running app's memory.
 */

import { samePassword } from './auto-unlock-enable.js';

export type TrustKind = 'personal' | 'team';

export interface TrustRecord {
  /** The open-vault id: a personal vault's lineage id, a team vault's id. */
  readonly vaultId: string;
  readonly kind: TrustKind;
  /** A personal vault's file when trust was granted; null for a team vault. */
  readonly path: string | null;
  readonly grantedAt: number;
}

/** A vault open in this app, as trust sees it. */
export interface TrustTarget {
  readonly vaultId: string;
  readonly kind: TrustKind;
  readonly path: string | null;
  readonly unlocked: boolean;
  /** The master password the app holds while the vault is unlocked. */
  heldPassword(): string | null;
}

export interface TrustDeps {
  read(): readonly TrustRecord[];
  write(records: readonly TrustRecord[]): void;
  now(): number;
  target(vaultId: string): TrustTarget | null;
  /** Whether the vault's team admin allows agent trust for it. */
  teamTrustAllowed(vaultId: string): boolean;
}

export interface GrantRequest {
  readonly vaultId: unknown;
  readonly password: unknown;
}

export const WRONG_PASSWORD_MESSAGE = "That password didn't work.";
export const NOT_OPEN_MESSAGE = 'Unlock this vault first, then trust it.';
export const TEAM_NEEDS_ADMIN_MESSAGE = 'A team vault can be trusted only when a team admin allows it.';
export const PASSWORD_REQUIRED_MESSAGE = "Type the vault's master password to trust it.";

function openTarget(deps: TrustDeps, vaultId: unknown): TrustTarget {
  const target = typeof vaultId === 'string' && vaultId !== '' ? deps.target(vaultId) : null;
  if (target === null) throw new Error(NOT_OPEN_MESSAGE);
  return target;
}

/** A team vault has no master password: it needs its team admin's allow and to be unlocked here. */
function checkTeamGrant(deps: TrustDeps, target: TrustTarget): void {
  if (!deps.teamTrustAllowed(target.vaultId)) throw new Error(TEAM_NEEDS_ADMIN_MESSAGE);
  if (!target.unlocked) throw new Error(NOT_OPEN_MESSAGE);
}

function checkPersonalGrant(target: TrustTarget, password: unknown): void {
  if (typeof password !== 'string' || password === '') throw new Error(PASSWORD_REQUIRED_MESSAGE);
  const held = target.unlocked ? target.heldPassword() : null;
  if (held === null) throw new Error(NOT_OPEN_MESSAGE);
  if (!samePassword(password, held)) throw new Error(WRONG_PASSWORD_MESSAGE);
}

/** Grants trust to an open vault: a personal vault after its master password is typed again. */
export function grantTrust(deps: TrustDeps, req: GrantRequest): TrustRecord {
  const target = openTarget(deps, req.vaultId);
  if (target.kind === 'team') checkTeamGrant(deps, target);
  else checkPersonalGrant(target, req.password);
  const record: TrustRecord = { vaultId: target.vaultId, kind: target.kind, path: target.path, grantedAt: deps.now() };
  deps.write([...deps.read().filter((r) => r.vaultId !== record.vaultId), record]);
  return record;
}

function parseRecord(raw: unknown): TrustRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.vaultId !== 'string' || r.vaultId === '') return null;
  if (typeof r.grantedAt !== 'number' || !Number.isFinite(r.grantedAt)) return null;
  if (r.kind === 'team' && r.path === null) return { vaultId: r.vaultId, kind: 'team', path: null, grantedAt: r.grantedAt };
  if (r.kind === 'personal' && (typeof r.path === 'string' || r.path === null)) {
    return { vaultId: r.vaultId, kind: 'personal', path: r.path, grantedAt: r.grantedAt };
  }
  return null;
}

/** The stored records: well-formed ones only, the first for each vault. */
export function parseTrustRecords(raw: unknown): TrustRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: TrustRecord[] = [];
  for (const item of raw) {
    const record = parseRecord(item);
    if (record !== null && !out.some((r) => r.vaultId === record.vaultId)) out.push(record);
  }
  return out;
}

/** A renamed vault file: its trust record follows it. */
export function withTrustPathMoved(records: readonly TrustRecord[], oldPath: string, newPath: string): TrustRecord[] {
  return records.map((r) => (r.path === oldPath ? { ...r, path: newPath } : r));
}

/** Ends trust for one vault, open or locked, with no password. True when it was trusted. */
export function removeTrust(deps: TrustDeps, vaultId: unknown): boolean {
  const records = deps.read();
  const kept = records.filter((r) => r.vaultId !== vaultId);
  if (kept.length === records.length) return false;
  deps.write(kept);
  return true;
}
