// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { closeForVerdict, expiryDelay, parseControl, recheckDelay, refreshWait, refusalRetry, revokeStatus } from '../link-policy.ts';

describe('what an open link may say to the relay', () => {
  it('reads a refresh carrying a JWT and nothing else', () => {
    expect(parseControl(Buffer.from('{"type":"refresh","jwt":"a.b.c"}'))).toEqual({ type: 'refresh', jwt: 'a.b.c' });
    const others = ['hello', '{"type":"refresh"}', '{"type":"refresh","jwt":5}', '{"type":"peer","jwt":"a.b.c"}', 'null', '"refresh"', '[]'];
    for (const text of others) expect(parseControl(Buffer.from(text)), text).toBeNull();
  });

  it('ignores a control message over 8 KiB, and reads one of exactly 8 KiB', () => {
    const exact = JSON.stringify({ type: 'refresh', jwt: '' });
    const filler = 8 * 1024 - exact.length;
    expect(parseControl(Buffer.from(JSON.stringify({ type: 'refresh', jwt: 'x'.repeat(filler) })))).not.toBeNull();
    expect(parseControl(Buffer.from(JSON.stringify({ type: 'refresh', jwt: 'x'.repeat(filler + 1) })))).toBeNull();
  });
});

describe('how the relay ends a link that fails a re-check', () => {
  it('closes with 4401 for the session, 4403 for the plan and 4404 for the link, and keeps it otherwise', () => {
    expect(closeForVerdict({ ok: false, status: 401 })).toEqual({ code: 4401, reason: 'session ended' });
    expect(closeForVerdict({ ok: false, status: 403 })).toEqual({ code: 4403, reason: 'plan' });
    expect(closeForVerdict({ ok: false, status: 404 })).toEqual({ code: 4404, reason: 'link removed' });
    expect(closeForVerdict({ ok: false, status: 'unknown' })).toBeNull();
    expect(closeForVerdict({ ok: true })).toBeNull();
  });
});

describe('the timing of session checks', () => {
  it('ends a session at its expiry plus the grace, never in the past and never past the timer limit', () => {
    expect(expiryDelay(10_000, 500, 4_000)).toBe(6_500);
    expect(expiryDelay(1_000, 500, 4_000)).toBe(0);
    expect(expiryDelay(Number.MAX_SAFE_INTEGER, 0, 0)).toBe(2_147_483_647);
  });

  it('spreads re-checks from 75 to 125 percent of the interval', () => {
    expect(recheckDelay(1_000, () => 0)).toBe(750);
    expect(recheckDelay(1_000, () => 0.5)).toBe(1_000);
    expect(recheckDelay(1_000, () => 1)).toBe(1_250);
    expect(recheckDelay(1_000, () => 0.123)).toBe(812);
  });

  it('lets a refresh through once the interval since the last one has passed', () => {
    expect(refreshWait(-Infinity, 10_000, 5)).toBe(0);
    expect(refreshWait(1_000, 10_000, 5_000)).toBe(6_000);
    expect(refreshWait(1_000, 10_000, 11_000)).toBe(0);
    expect(refreshWait(1_000, 10_000, 12_000)).toBe(0);
  });
});

describe('what a refused upgrade tells the client', () => {
  it('asks the client to wait only when the relay is busy or the user has too many links', () => {
    expect([401, 403, 404, 429, 503].map((s) => refusalRetry(s, 7))).toEqual([undefined, undefined, undefined, 7, 7]);
  });
});

describe('the answer to a revoke', () => {
  it('is 204 once a removed link is cut, 409 when the link is still live, and the refusal otherwise', () => {
    expect(revokeStatus({ ok: true, userId: 'u', removed: true })).toBe(204);
    expect(revokeStatus({ ok: true, userId: 'u', removed: false })).toBe(409);
    expect(revokeStatus({ ok: false, status: 401, reason: 'session' })).toBe(401);
    expect(revokeStatus({ ok: false, status: 429, reason: 'user-limit' })).toBe(429);
    expect(revokeStatus({ ok: false, status: 503, reason: 'busy' })).toBe(503);
  });
});
