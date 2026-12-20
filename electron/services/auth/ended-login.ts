/**
 * A signed-in session the server has ended while the app runs (revoked, expired, account deleted
 * or blocked) is treated as a sign-out. Only the account check's definitive answer counts: being
 * offline, a timeout, a server error, a rate limit or a pending second sign-in step never does.
 */

import { AppwriteException } from 'node-appwrite';

export const SESSION_ENDED_REASON = 'You were signed out because your session ended. Sign in again to keep going.';

/** The server's answers to the account check that mean the login is gone. */
const ENDED_ANSWERS: ReadonlyArray<readonly [number, string]> = [
  // A session the server no longer knows makes the caller a guest, and a guest has no account.
  [401, 'general_unauthorized_scope'],
  [403, 'user_blocked'],
];

/** True when the account check's failure says the session or the account is gone. */
export function isEndedLoginAnswer(err: unknown): boolean {
  if (!(err instanceof AppwriteException)) return false;
  return ENDED_ANSWERS.some(([code, type]) => err.code === code && err.type === type);
}

/** Bounds how long an app with no server traffic (no vault open) keeps an ended login. */
export const CHECK_INTERVAL_MS = 5 * 60_000;
export const CHECK_TIMEOUT_MS = 10_000;
/** Refused calls repeat (heartbeats, retries); one check per gap is enough. */
export const SUSPECT_GAP_MS = 15_000;

export interface EndedLoginDeps {
  /** Reads the signed-in account; rejects with the server's answer. */
  checkAccount(): Promise<unknown>;
  /** The current login (its session secret), or null when signed out. */
  currentLogin(): string | null;
  /** The app's sign-out, with the ended-session reason. */
  endLogin(): Promise<void>;
}

const errName = (err: unknown): string => (err instanceof Error ? err.name : 'Error');

function withTimeout<T>(run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('account check timed out'), { name: 'TimeoutError' })), CHECK_TIMEOUT_MS);
  });
  return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
}

export class EndedLoginWatch {
  private inFlight: Promise<void> | null = null;
  private lastSuspectMs = Number.NEGATIVE_INFINITY;
  private interval: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: EndedLoginDeps) {}

  /** The scheduled check, for an app that makes no other calls. */
  start(): void {
    if (this.interval !== null) return;
    this.interval = setInterval(() => void this.check(), CHECK_INTERVAL_MS);
    this.interval.unref();
  }

  stop(): void {
    clearInterval(this.interval ?? undefined);
    this.interval = null;
  }

  /** A call was refused as signed out: confirm with the account check. */
  suspect(): Promise<void> {
    const now = Date.now();
    if (this.inFlight === null && now - this.lastSuspectMs < SUSPECT_GAP_MS) return Promise.resolve();
    this.lastSuspectMs = now;
    return this.check();
  }

  private check(): Promise<void> {
    this.inFlight ??= this.run().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async run(): Promise<void> {
    const login = this.deps.currentLogin();
    if (login === null) return;
    try {
      await withTimeout(this.deps.checkAccount());
      return;
    } catch (err) {
      if (!isEndedLoginAnswer(err)) {
        console.warn('[auth] The account check got no definitive answer', { name: errName(err) });
        return;
      }
    }
    if (this.deps.currentLogin() !== login) return;
    console.warn('[auth] The server ended this session; signing out');
    await this.deps.endLogin().catch((err: unknown) => {
      console.error('[auth] Signing out after the session ended failed', { name: errName(err) });
    });
  }
}
