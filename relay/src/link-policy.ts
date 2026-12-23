import type { Renewal, Revocation } from './admission.ts';

export const MAX_CONTROL_BYTES = 8 * 1024;
const MAX_TIMER_MS = 2_147_483_647;

export const CLOSE = {
  restart: 1012,
  policy: 1008,
  session: 4401,
  plan: 4403,
  link: 4404,
} as const;

/**
 * Revokes one user may ask for: a burst, then one per refill. A cut link is remembered for longer
 * than any token the relay takes lives (relay-token.ts), and at most `max` of them.
 */
export const REVOKE = { burst: 10, refillMs: 3_000, rememberMs: 15 * 60_000, max: 100_000 } as const;

/**
 * Text messages one socket may send: a burst, then one per refresh interval (at least `minRefillMs`).
 * A client sends one refresh per interval, so only a flood runs out, and is closed with 1008.
 */
export const CONTROL = { burst: 3, minRefillMs: 1_000 } as const;

export function controlRefillMs(refreshIntervalMs: number): number {
  return Math.max(CONTROL.minRefillMs, refreshIntervalMs);
}

/** The HTTP answer to a revoke: 204 cut, 409 the link is still live so nothing was cut, else the refusal. */
export function revokeStatus(r: Revocation): number {
  if (!r.ok) return r.status;
  return r.removed ? 204 : 409;
}

/** The one control message a client may send: a fresh relay token. Anything else is null. */
export function parseControl(data: Buffer): { type: 'refresh'; token: string } | null {
  if (data.length > MAX_CONTROL_BYTES) return null;
  let msg: { type?: unknown; token?: unknown } | null;
  try {
    msg = JSON.parse(data.toString('utf8')) as { type?: unknown; token?: unknown } | null;
  } catch {
    return null;
  }
  return msg?.type === 'refresh' && typeof msg.token === 'string' ? { type: 'refresh', token: msg.token } : null;
}

/** How a refused refresh ends a link: 4401 for the token, 4403 for the plan, 4404 for the link. */
export function closeForRenewal(renewal: Extract<Renewal, { ok: false }>): { code: number; reason: string } {
  if (renewal.status === 401) return { code: CLOSE.session, reason: 'session refused' };
  if (renewal.status === 403) return { code: CLOSE.plan, reason: 'plan' };
  return { code: CLOSE.link, reason: 'link removed' };
}

/** Ms until a session ends: its expiry plus the grace, from now. */
export function expiryDelay(expiresAt: number, graceMs: number, now: number): number {
  return Math.min(MAX_TIMER_MS, Math.max(0, expiresAt + graceMs - now));
}

/** Ms a refresh must still wait after the last one; 0 when it may be checked now. */
export function refreshWait(lastRefreshAt: number, intervalMs: number, now: number): number {
  return Math.max(0, lastRefreshAt + intervalMs - now);
}

/** Retry-After for a refused upgrade: only when trying again later can help. */
export function refusalRetry(status: number, retryAfterSeconds: number): number | undefined {
  return status === 503 || status === 429 ? retryAfterSeconds : undefined;
}
