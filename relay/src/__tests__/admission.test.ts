// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGate } from '../admission.ts';
import type { LinkRequest } from '../link-request.ts';
import { createRevokedLinks } from '../revoked-links.ts';
import { ed25519PublicKey } from '../signed-token.ts';
import { Issuer } from './token-issuer.ts';

const USER = randomUUID();
const HOST = randomUUID();
const LINK = randomUUID();
const T0 = 1_800_000_000_000;

function gate(opts: { sockets?: number; budget?: boolean } = {}) {
  const issuer = new Issuer().user(USER, { links: [{ id: LINK, host_id: HOST }] });
  issuer.clock = T0;
  let now = T0;
  const revoked = createRevokedLinks({ keepMs: 60_000, max: 100, now: () => now });
  const g = createGate({
    key: ed25519PublicKey(issuer.publicKey)!,
    now: () => now,
    revoked,
    socketsOf: () => opts.sockets ?? 0,
    maxSocketsPerUser: 3,
    takeRevoke: () => opts.budget ?? true,
  });
  return { g, issuer, revoked, at: (ms: number) => (now = ms) };
}

const req = (token: string | null, linkId = LINK, hostId = HOST): LinkRequest => ({ hostId, linkId, role: 'host', token });
const place = { userId: USER, hostId: HOST, linkId: LINK };

describe('deciding a link upgrade', () => {
  it("admits a token for the user's own live link at its host, with its times, asking no one", () => {
    const { g, issuer } = gate();
    expect(g.admit(req(issuer.token(USER, LINK)))).toMatchObject({ ok: true, token: { userId: USER, linkId: LINK, hostId: HOST, issuedAt: T0, expiresAt: T0 + 300_000 } });
  });

  it('refuses with 401 without a token, an expired one, or one made for another link', () => {
    const { g, issuer, at } = gate();
    const other = randomUUID();
    issuer.user(USER, { links: [{ id: LINK, host_id: HOST }, { id: other, host_id: HOST }] });
    expect(g.admit(req(null))).toMatchObject({ ok: false, status: 401 });
    expect(g.admit(req(issuer.token(USER, other)))).toMatchObject({ ok: false, status: 401 });
    const token = issuer.token(USER, LINK);
    at(T0 + 300_000);
    expect(g.admit(req(token))).toMatchObject({ ok: false, status: 401 });
  });

  it('refuses past the per-user cap with 429', () => {
    const { g, issuer } = gate({ sockets: 3 });
    expect(g.admit(req(issuer.token(USER, LINK)))).toMatchObject({ ok: false, status: 429 });
  });

  it('refuses a plan without pairing with 403, and a link no longer live or on another host with 404', () => {
    const { g, issuer } = gate();
    expect(g.admit(req(issuer.token(USER, LINK), LINK, randomUUID()))).toMatchObject({ ok: false, status: 404 });
    issuer.user(USER, { pairing: false, links: [{ id: LINK, host_id: HOST }] });
    expect(g.admit(req(issuer.token(USER, LINK)))).toMatchObject({ ok: false, status: 403 });
    issuer.user(USER, { links: [] });
    expect(g.admit(req(issuer.token(USER, LINK)))).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses a token issued no later than the one that proved the link removed, and takes a newer one', () => {
    const { g, issuer, revoked } = gate();
    const before = issuer.token(USER, LINK);
    issuer.clock = T0 + 1_000;
    const same = issuer.token(USER, LINK);
    revoked.add(USER, LINK, T0 + 1_000);
    expect(g.admit(req(before))).toMatchObject({ ok: false, status: 404 });
    expect(g.admit(req(same))).toMatchObject({ ok: false, status: 404 });
    issuer.clock = T0 + 2_000;
    expect(g.admit(req(issuer.token(USER, LINK)))).toMatchObject({ ok: true });
  });
});

describe('a fresh token on an open link', () => {
  it('is taken for the same user, link and host, with its new expiry', () => {
    const { g, issuer } = gate();
    issuer.clock = T0 + 60_000;
    expect(g.refresh(place, issuer.token(USER, LINK))).toMatchObject({ ok: true, token: { expiresAt: T0 + 360_000 } });
  });

  it("ends the link: 401 for a bad token or another user's or link's, 403 when the plan lapsed, 404 when the link went", () => {
    const { g, issuer } = gate();
    const stranger = randomUUID();
    issuer.user(stranger, { links: [{ id: LINK, host_id: HOST }] });
    expect(g.refresh(place, 'x.y')).toEqual({ ok: false, status: 401 });
    expect(g.refresh(place, issuer.token(stranger, LINK))).toEqual({ ok: false, status: 401 });
    expect(g.refresh({ ...place, linkId: randomUUID() }, issuer.token(USER, LINK))).toEqual({ ok: false, status: 401 });
    expect(g.refresh({ ...place, hostId: randomUUID() }, issuer.token(USER, LINK))).toEqual({ ok: false, status: 404 });
    issuer.user(USER, { pairing: false, links: [{ id: LINK, host_id: HOST }] });
    expect(g.refresh(place, issuer.token(USER, LINK))).toEqual({ ok: false, status: 403 });
    issuer.user(USER, { links: [] });
    expect(g.refresh(place, issuer.token(USER, LINK))).toEqual({ ok: false, status: 404 });
  });
});

describe('deciding whether a link was removed', () => {
  it('says removed only when a token made for that link no longer lists it', () => {
    const { g, issuer } = gate();
    expect(g.revoke(issuer.token(USER, LINK), LINK)).toMatchObject({ ok: true, removed: false });
    issuer.remove(USER, LINK);
    expect(g.revoke(issuer.token(USER, LINK), LINK)).toMatchObject({ ok: true, removed: true, token: { userId: USER, issuedAt: T0 } });
  });

  it('refuses without a valid token, with one made for another link, and past the budget', () => {
    const { g, issuer } = gate();
    const other = randomUUID();
    expect(g.revoke(null, LINK)).toMatchObject({ ok: false, status: 401 });
    expect(g.revoke(issuer.token(USER, other), LINK)).toMatchObject({ ok: false, status: 401 });
    expect(gate({ budget: false }).g.revoke(issuer.token(USER, LINK), LINK)).toMatchObject({ ok: false, status: 401 });
    const spent = gate({ budget: false });
    expect(spent.g.revoke(spent.issuer.token(USER, LINK), LINK)).toMatchObject({ ok: false, status: 429 });
  });
});
