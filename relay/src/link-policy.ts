import type { Revocation, Verdict } from './admission.ts';

export const MAX_CONTROL_BYTES = 8 * 1024;
const MAX_TIMER_MS = 2_147_483_647;

export const CLOSE = {
  restart: 1012,
  policy: 1008,
  session: 4401,
  plan: 4403,
  link: 4404,
} as const;

/** Revokes one user may ask for: a burst, then one per refill; and how long a cut link is remembered. */
export const REVOKE = { burst: 10, refillMs: 3_000, rememberMs: 60 * 60_000 } as const;

/** The HTTP answer to a revoke: 204 cut, 409 the link is still live so nothing was cut, else the refusal. */
export function revokeStatus(r: Revocation): number {
  if (!r.ok) return r.status;
  return r.removed ? 204 : 409;
}

/** The one control message a client may send: a fresh JWT. Anything else is null. */
export function parseControl(data: Buffer): { type: 'refresh'; jwt: string } | null {
  if (data.length > MAX_CONTROL_BYTES) return null;
  let msg: { type?: unknown; jwt?: unknown } | null;
  try {
    msg = JSON.parse(data.toString('utf8')) as { type?: unknown; jwt?: unknown } | null;
  } catch {
    return null;
  }
  return msg?.type === 'refresh' && typeof msg.jwt === 'string' ? { type: 'refresh', jwt: msg.jwt } : null;
}

/** How a failed re-check ends a link; null keeps it (passed, or the backend could not say). */
export function closeForVerdict(verdict: Verdict): { code: number; reason: string } | null {
  if (verdict.ok || verdict.status === 'unknown') return null;
  if (verdict.status === 401) return { code: CLOSE.session, reason: 'session ended' };
  if (verdict.status === 403) return { code: CLOSE.plan, reason: 'plan' };
  return { code: CLOSE.link, reason: 'link removed' };
}

/** Ms until a session ends: its expiry plus the grace, from now. */
export function expiryDelay(expiresAt: number, graceMs: number, now: number): number {
  return Math.min(MAX_TIMER_MS, Math.max(0, expiresAt + graceMs - now));
}

/** A re-check interval spread over 75 to 125 percent, so links checked together drift apart. */
export function recheckDelay(recheckMs: number, random: () => number): number {
  return Math.round(recheckMs * (0.75 + random() / 2));
}

/** Ms a refresh must still wait after the last one; 0 when it may be checked now. */
export function refreshWait(lastRefreshAt: number, intervalMs: number, now: number): number {
  return Math.max(0, lastRefreshAt + intervalMs - now);
}

/** Retry-After for a refused upgrade: only when trying again later can help. */
export function refusalRetry(status: number, retryAfterSeconds: number): number | undefined {
  return status === 503 || status === 429 ? retryAfterSeconds : undefined;
}
