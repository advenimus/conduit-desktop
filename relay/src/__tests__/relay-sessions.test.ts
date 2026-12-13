// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ids, oneLink, setUp, sleep } from './relay-fixture.ts';
import { mustOpen } from './relay-client.ts';
import { Issuer } from './token-issuer.ts';

const refresh = (token: string) => JSON.stringify({ type: 'refresh', token });

describe('the relay follows the relay token for as long as a link is open', () => {
  it('closes a link with 4401 once its token expires and no fresh one came', async () => {
    const { issuer, base } = await setUp({ expiryGraceMs: 100 });
    const { user, host, link } = oneLink(issuer);
    const h = await mustOpen(base, { token: issuer.token(user, link, { lifetimeSeconds: 2 }), host, link, role: 'host' });
    const { expiresAt } = await h.nextControl('session');
    expect(typeof expiresAt).toBe('number');
    const { code } = await h.closed;
    expect(code).toBe(4401);
    expect(Date.now()).toBeGreaterThanOrEqual((expiresAt as number) + 100);
  });

  it('keeps a link open past the old expiry when a fresh token is sent in time', async () => {
    const { issuer, base } = await setUp({ expiryGraceMs: 100 });
    const { user, host, link } = oneLink(issuer);
    const h = await mustOpen(base, { token: issuer.token(user, link, { lifetimeSeconds: 2 }), host, link, role: 'host' });
    const first = await h.nextControl('session');
    h.socket.send(refresh(issuer.token(user, link, { lifetimeSeconds: 60 })));
    const second = await h.nextControl('session');
    expect(second.expiresAt as number).toBeGreaterThan((first.expiresAt as number) + 30_000);
    await sleep(2_300);
    expect(h.socket.readyState).toBe(h.socket.OPEN);
    h.socket.close();
  });

  it("closes a link with 4401 whose refresh carries another user's or link's token, one signed by another key, or an Appwrite JWT", async () => {
    const { issuer, base } = await setUp();
    const mine = oneLink(issuer);
    const other = oneLink(issuer);
    const tries = [
      other.token,
      issuer.token(mine.user, other.link),
      new Issuer().user(mine.user, { links: [{ id: mine.link, host_id: mine.host }] }).token(mine.user, mine.link),
      'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ1In0.c2ln',
    ];
    for (const token of tries) {
      const h = await mustOpen(base, { token: mine.token, host: mine.host, link: mine.link, role: 'host' });
      h.socket.send(refresh(token));
      expect((await h.closed).code).toBe(4401);
    }
  });

  it('checks at most one refresh per link in the refresh interval and asks the client to wait', async () => {
    const { issuer, base } = await setUp({ refreshIntervalMs: 500 });
    const { user, token, host, link } = oneLink(issuer);
    const h = await mustOpen(base, { token, host, link, role: 'host' });
    await h.nextControl('session');
    h.socket.send(refresh(issuer.token(user, link)));
    await h.nextControl('session');
    for (let i = 0; i < 5; i++) h.socket.send(refresh('not a token'));
    const busy = await h.nextControl('busy');
    expect(busy.retryAfterMs as number).toBeGreaterThan(0);
    expect(busy.retryAfterMs as number).toBeLessThanOrEqual(500);
    await sleep(550);
    expect(h.socket.readyState).toBe(h.socket.OPEN);
    h.socket.send(refresh(issuer.token(user, link)));
    await h.nextControl('session');
    h.socket.close();
  });

  it('closes an open link whose fresh token says the plan lapsed (4403) or the link was removed (4404)', async () => {
    const { issuer, base } = await setUp();
    const lapsed = oneLink(issuer);
    const removed = oneLink(issuer);
    const a = await mustOpen(base, { token: lapsed.token, host: lapsed.host, link: lapsed.link, role: 'remote' });
    const b = await mustOpen(base, { token: removed.token, host: removed.host, link: removed.link, role: 'remote' });
    issuer.plans.set(lapsed.user, false);
    issuer.remove(removed.user, removed.link);
    a.socket.send(refresh(issuer.token(lapsed.user, lapsed.link)));
    b.socket.send(refresh(issuer.token(removed.user, removed.link)));
    expect((await a.closed).code).toBe(4403);
    expect((await b.closed).code).toBe(4404);
  });

  it('holds a link on one token for at most its session limit, and says so in the session message', async () => {
    const { issuer, base } = await setUp({ sessionMaxMs: 1_000, refreshIntervalMs: 0, expiryGraceMs: 100 });
    const { user, token, host, link } = oneLink(issuer);
    const opened = Date.now();
    const h = await mustOpen(base, { token, host, link, role: 'host' });
    const { expiresAt } = await h.nextControl('session');
    expect(expiresAt as number).toBeLessThanOrEqual(Date.now() + 1_000);
    expect(expiresAt as number).toBeGreaterThanOrEqual(opened + 900);
    h.socket.send(refresh(issuer.token(user, link)));
    await h.nextControl('session');
    const quiet = await mustOpen(base, { token, host, link, role: 'remote' });
    expect((await quiet.closed).code).toBe(4401);
    expect(Date.now() - opened).toBeLessThan(5_000);
    h.socket.close();
  });

  it('refuses a session limit under twice the refresh interval', async () => {
    const { readConfig } = await import('../config.ts');
    const key = new Issuer().publicKey;
    expect(() => readConfig({ RELAY_TOKEN_PUBLIC_KEY: key, RELAY_SESSION_MAX_MS: '15000' })).toThrow(/RELAY_SESSION_MAX_MS/);
    expect(readConfig({ RELAY_TOKEN_PUBLIC_KEY: key }).sessionMaxMs).toBe(300_000);
  });

  it("ends only the links of a user who can mint no fresh token, at their tokens' expiry", async () => {
    const { issuer, base } = await setUp({ expiryGraceMs: 100 });
    const ann = ids();
    const bob = ids();
    issuer.user(ann.user, { links: [{ id: ann.link, host_id: ann.host }] });
    issuer.user(bob.user, { links: [{ id: bob.link, host_id: bob.host }] });
    const annHost = await mustOpen(base, { token: issuer.token(ann.user, ann.link, { lifetimeSeconds: 1 }), host: ann.host, link: ann.link, role: 'host' });
    const bobHost = await mustOpen(base, { token: issuer.token(bob.user, bob.link, { lifetimeSeconds: 1 }), host: bob.host, link: bob.link, role: 'host' });
    bobHost.socket.send(refresh(issuer.token(bob.user, bob.link)));
    await bobHost.nextControl('session');
    await bobHost.nextControl('session');
    expect((await annHost.closed).code).toBe(4401);
    await sleep(200);
    expect(bobHost.socket.readyState).toBe(bobHost.socket.OPEN);
    bobHost.socket.close();
  });
});
