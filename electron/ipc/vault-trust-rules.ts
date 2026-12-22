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
  /** The account signed in when trust was granted; null in local mode. */
  readonly accountId: string | null;
  /** The last agent use recorded for the vault; null before the first. */
  readonly usedAt: number | null;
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
  /** Ends trust the settings file keeps for a later start (endKeptTrust in settings.ts); `read` does not give it. */
  endKept(match: (record: TrustRecord) => boolean): void;
  now(): number;
  /** The signed-in account; null in local mode. */
  accountId(): string | null;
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
  const record: TrustRecord = {
    vaultId: target.vaultId,
    kind: target.kind,
    path: target.path,
    grantedAt: deps.now(),
    accountId: deps.accountId(),
    usedAt: null,
  };
  deps.write([...deps.read().filter((r) => r.vaultId !== record.vaultId), record]);
  return record;
}

const isTime = (v: unknown): v is number => Number.isFinite(v);

function parseRecord(raw: unknown): TrustRecord | null {
  // Object() reads null, undefined and other values as an object with none of the fields.
  const r = Object(raw) as Record<string, unknown>;
  if (typeof r.vaultId !== 'string' || r.vaultId === '' || !isTime(r.grantedAt)) return null;
  if (!(typeof r.accountId === 'string' || r.accountId === null)) return null;
  if (!(isTime(r.usedAt) || r.usedAt === null)) return null;
  const base = { vaultId: r.vaultId, grantedAt: r.grantedAt, accountId: r.accountId, usedAt: r.usedAt };
  if (r.kind === 'team' && r.path === null) return { ...base, kind: 'team', path: null };
  if (r.kind === 'personal' && (typeof r.path === 'string' || r.path === null)) return { ...base, kind: 'personal', path: r.path };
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

/** Ends trust for every record `match` picks, in one write. Returns the ended records. */
export function endTrust(deps: Pick<TrustDeps, 'read' | 'write' | 'endKept'>, match: (record: TrustRecord) => boolean): TrustRecord[] {
  deps.endKept(match);
  const records = deps.read();
  const ended = records.filter(match);
  if (ended.length > 0) deps.write(records.filter((r) => !match(r)));
  return ended;
}

/** Ends trust for one vault, open or locked, with no password. True when it was trusted. */
export function removeTrust(deps: TrustDeps, vaultId: unknown): boolean {
  return endTrust(deps, (r) => r.vaultId === vaultId).length > 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Trust ends after this long with no agent using the vault. */
export const UNUSED_LIMIT_MS = 30 * DAY_MS;
/** A clock that reads this much before the last use was set back: the time is unclear. */
export const CLOCK_BACK_LIMIT_MS = DAY_MS;

export type TrustEndCause = 'sign-out' | 'password-change' | 'lost-rights' | 'unused';

export interface ReviewContext {
  readonly now: number;
  /** The signed-in account (null in local mode); undefined while the sign-in is still starting. */
  readonly accountId: string | null | undefined;
}

/** The last time that counts as use: the last agent use, or the grant when that came later. */
function lastUseOf(record: TrustRecord): number {
  return Math.max(record.usedAt ?? 0, record.grantedAt);
}

/**
 * Why a trusted vault's trust has ended by itself; null while it lasts. A team admin's block is not
 * read here: it ends trust only once the team setting has been read (vault-trust.ts).
 */
export function trustEndCause(record: TrustRecord, ctx: ReviewContext): TrustEndCause | null {
  if (ctx.accountId !== undefined && record.accountId !== ctx.accountId) return 'sign-out';
  const since = ctx.now - lastUseOf(record);
  if (since >= UNUSED_LIMIT_MS || since < -CLOCK_BACK_LIMIT_MS) return 'unused';
  return null;
}

/** A use is written at most this often for a vault, so trust may end up to this much early. */
export const USE_RECORD_STEP_MS = 60 * 60 * 1000;

export interface EndedTrust {
  readonly record: TrustRecord;
  readonly cause: TrustEndCause;
}

/** Ends every record whose trust has ended by itself, in one write. */
export function reviewTrust(deps: Pick<TrustDeps, 'read' | 'write' | 'endKept'>, ctx: ReviewContext): EndedTrust[] {
  // A kept vault that is only unused is found again at the start that reads it, and ends alone there.
  deps.endKept((r) => trustEndCause(r, ctx) === 'sign-out');
  const ended: EndedTrust[] = [];
  for (const record of deps.read()) {
    const cause = trustEndCause(record, ctx);
    if (cause !== null) ended.push({ record, cause });
  }
  endTrust(deps, (r) => ended.some((e) => e.record.vaultId === r.vaultId));
  return ended;
}

/** Records that an agent used these vaults at `now`. True when a record changed. */
export function noteTrustUse(deps: Pick<TrustDeps, 'read' | 'write'>, vaultIds: readonly string[], now: number): boolean {
  let changed = false;
  const records = deps.read().map((r) => {
    const since = now - lastUseOf(r);
    if (!vaultIds.includes(r.vaultId) || since < USE_RECORD_STEP_MS || since >= UNUSED_LIMIT_MS) return r;
    changed = true;
    return { ...r, usedAt: now };
  });
  if (changed) deps.write(records);
  return changed;
}
