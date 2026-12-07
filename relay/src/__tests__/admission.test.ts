// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createAccessCache } from '../access-cache.ts';
import { createGate } from '../admission.ts';
import { type Access, type Backend, BackendError, UNAUTHORIZED } from '../appwrite.ts';
import { createCallLimiter } from '../call-limiter.ts';
import type { LinkRequest } from '../link-request.ts';
import { testJwt } from './fake-appwrite.ts';

const HOST = 'h1';
const LINK = 'l1';

function gate(opts: { account?: Backend['account']; access?: Backend['access']; sockets?: number; queue?: number; budget?: boolean } = {}) {
  const calls: string[] = [];
  const backend: Backend = {
    account: opts.account ?? (async (jwt) => (calls.push('account'), { userId: JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()).userId })),
    access: opts.access ?? (async () => (calls.push('access'), { pairingAllowed: true, links: new Map([[LINK, HOST]]) } satisfies Access)),
  };
  const limiter = createCallLimiter(1, opts.queue ?? 10);
  const cache = createAccessCache({ ttlMs: 0, missRefreshMs: 0, missBurst: 1, now: Date.now, load: (jwt) => limiter.run(() => backend.access(jwt)) });
  const g = createGate({ backend, limiter, cache, now: Date.now, socketsOf: () => opts.sockets ?? 0, maxSocketsPerUser: 3, takeRevoke: () => opts.budget ?? true });
  return { g, calls, limiter };
}

const req = (jwt: string | null, linkId = LINK, hostId = HOST): LinkRequest => ({ hostId, linkId, role: 'host', jwt });

describe('deciding a link upgrade', () => {
  it('admits a valid session of a user with pairing on their own link, with its expiry', async () => {
    const jwt = testJwt('u1', { expiresInSeconds: 60 });
    const out = await gate().g.admit(req(jwt));
    expect(out).toMatchObject({ ok: true, userId: 'u1', jwt });
    expect(out.ok && Math.abs(out.expiresAt - (Date.now() + 60_000)) < 1_500).toBe(true);
  });

  it('refuses without asking when there is no session or it has already expired', async () => {
    const { g, calls } = gate();
    expect(await g.admit(req(null))).toEqual({ ok: false, status: 401, reason: 'session' });
    expect(await g.admit(req(testJwt('u1', { expiresInSeconds: -1 })))).toEqual({ ok: false, status: 401, reason: 'session' });
    expect(await g.admit(req('a.b.c'))).toEqual({ ok: false, status: 401, reason: 'session' });
    expect(calls).toEqual([]);
  });

  it('takes a JWT as expired from the very moment it says it expires', async () => {
    const jwt = testJwt('u1', { expiresInSeconds: 60 });
    const expiresAt = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()).exp * 1000;
    const backend: Backend = { account: async () => ({ userId: 'u1' }), access: async () => ({ pairingAllowed: true, links: new Map([[LINK, HOST]]) }) };
    const at = (t: number) =>
      createGate({
        backend,
        limiter: createCallLimiter(1, 1),
        cache: createAccessCache({ ttlMs: 0, missRefreshMs: 0, missBurst: 1, now: () => t, load: backend.access }),
        now: () => t,
        socketsOf: () => 0,
        maxSocketsPerUser: 3,
        takeRevoke: () => true,
      });
    expect(await at(expiresAt).admit(req(jwt))).toMatchObject({ ok: false, status: 401 });
    expect(await at(expiresAt - 1).admit(req(jwt))).toMatchObject({ ok: true });
  });

  it('refuses a JWT Appwrite rejects, or one that Appwrite says belongs to someone else than it claims', async () => {
    expect(await gate({ account: async () => UNAUTHORIZED }).g.admit(req(testJwt('u1')))).toMatchObject({ status: 401 });
    expect(await gate({ account: async () => ({ userId: 'u2' }) }).g.admit(req(testJwt('u1')))).toMatchObject({ status: 401 });
  });

  it('refuses past the per-user cap before asking about links', async () => {
    const { g, calls } = gate({ sockets: 3 });
    expect(await g.admit(req(testJwt('u1')))).toEqual({ ok: false, status: 429, reason: 'user-limit' });
    expect(calls).toEqual(['account']);
    expect(await gate({ sockets: 2 }).g.admit(req(testJwt('u1')))).toMatchObject({ ok: true });
  });

  it('refuses a plan without pairing, a link the user does not have, and one on another host', async () => {
    const jwt = testJwt('u1');
    expect(await gate({ access: async () => ({ pairingAllowed: false, links: new Map([[LINK, HOST]]) }) }).g.admit(req(jwt))).toEqual({ ok: false, status: 403, reason: 'plan' });
    expect(await gate().g.admit(req(jwt, 'other'))).toEqual({ ok: false, status: 404, reason: 'link' });
    expect(await gate().g.admit(req(jwt, LINK, 'h2'))).toEqual({ ok: false, status: 404, reason: 'link' });
    expect(await gate({ access: async () => UNAUTHORIZED }).g.admit(req(jwt))).toEqual({ ok: false, status: 401, reason: 'session' });
  });

  it('answers busy when the backend is in trouble or the queue is full, and passes other errors on', async () => {
    const jwt = testJwt('u1');
    const down = async () => Promise.reject(new BackendError('down'));
    expect(await gate({ account: down }).g.admit(req(jwt))).toEqual({ ok: false, status: 503, reason: 'busy' });
    expect(await gate({ access: down }).g.admit(req(jwt))).toEqual({ ok: false, status: 503, reason: 'busy' });
    const stuck = gate({ queue: 0, account: () => new Promise(() => {}) });
    void stuck.g.admit(req(jwt));
    expect(await stuck.g.admit(req(jwt))).toEqual({ ok: false, status: 503, reason: 'busy' });
    await expect(gate({ account: async () => Promise.reject(new Error('bug')) }).g.admit(req(jwt))).rejects.toThrow('bug');
    await expect(gate({ access: async () => Promise.reject(new Error('bug')) }).g.admit(req(jwt))).rejects.toThrow('bug');
  });
});

describe('checking an open link again', () => {
  it('accepts a fresh session of the same user and gives its expiry', async () => {
    const jwt = testJwt('u1', { expiresInSeconds: 120 });
    const out = await gate().g.refresh('u1', jwt);
    expect(out.ok && Math.abs(out.expiresAt - (Date.now() + 120_000)) < 1_500).toBe(true);
    expect(await gate().g.refresh('u2', jwt)).toEqual({ ok: false, status: 401 });
    expect(await gate({ account: async () => UNAUTHORIZED }).g.refresh('u1', jwt)).toEqual({ ok: false, status: 401 });
    expect(await gate({ account: async () => Promise.reject(new BackendError('down')) }).g.refresh('u1', jwt)).toEqual({ ok: false, status: 'unknown' });
    await expect(gate({ account: async () => Promise.reject(new Error('bug')) }).g.refresh('u1', jwt)).rejects.toThrow('bug');
  });

  it('re-checks the session, then the plan and the link, and keeps the link when the backend cannot say', async () => {
    const jwt = testJwt('u1');
    expect(await gate().g.recheck('u1', jwt, HOST, LINK)).toEqual({ ok: true });
    expect(await gate().g.recheck('u2', jwt, HOST, LINK)).toEqual({ ok: false, status: 401 });
    expect(await gate({ account: async () => UNAUTHORIZED }).g.recheck('u1', jwt, HOST, LINK)).toEqual({ ok: false, status: 401 });
    expect(await gate({ access: async () => ({ pairingAllowed: false, links: new Map() }) }).g.recheck('u1', jwt, HOST, LINK)).toEqual({ ok: false, status: 403 });
    expect(await gate().g.recheck('u1', jwt, HOST, 'gone')).toEqual({ ok: false, status: 404 });
    const down = async () => Promise.reject(new BackendError('down'));
    expect(await gate({ account: down }).g.recheck('u1', jwt, HOST, LINK)).toEqual({ ok: false, status: 'unknown' });
    expect(await gate({ access: down }).g.recheck('u1', jwt, HOST, LINK)).toEqual({ ok: false, status: 'unknown' });
    await expect(gate({ account: async () => Promise.reject(new Error('bug')) }).g.recheck('u1', jwt, HOST, LINK)).rejects.toThrow('bug');
  });
});

describe('deciding whether a link was removed', () => {
  it("says removed only when the backend's fresh answer for the caller no longer has the link", async () => {
    const jwt = testJwt('u1');
    expect(await gate().g.revoke(jwt, LINK)).toEqual({ ok: true, userId: 'u1', removed: false });
    expect(await gate().g.revoke(jwt, 'gone')).toEqual({ ok: true, userId: 'u1', removed: true });
    const k = gate();
    await k.g.revoke(jwt, LINK);
    await k.g.revoke(jwt, LINK);
    expect(k.calls).toEqual(['account', 'access', 'account', 'access']);
  });

  it('refuses without a valid session, past the budget, and when the backend cannot say', async () => {
    const jwt = testJwt('u1');
    expect(await gate().g.revoke(null, LINK)).toEqual({ ok: false, status: 401, reason: 'session' });
    expect(await gate().g.revoke(testJwt('u1', { expiresInSeconds: -1 }), LINK)).toEqual({ ok: false, status: 401, reason: 'session' });
    expect(await gate({ account: async () => UNAUTHORIZED }).g.revoke(jwt, LINK)).toEqual({ ok: false, status: 401, reason: 'session' });
    expect(await gate({ access: async () => UNAUTHORIZED }).g.revoke(jwt, LINK)).toEqual({ ok: false, status: 401, reason: 'session' });
    const spent = gate({ budget: false });
    expect(await spent.g.revoke(jwt, LINK)).toEqual({ ok: false, status: 429, reason: 'user-limit' });
    expect(spent.calls).toEqual(['account']);
    const down = async () => Promise.reject(new BackendError('down'));
    expect(await gate({ access: down }).g.revoke(jwt, LINK)).toEqual({ ok: false, status: 503, reason: 'busy' });
    await expect(gate({ access: async () => Promise.reject(new Error('bug')) }).g.revoke(jwt, LINK)).rejects.toThrow('bug');
  });
});
