// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ids, setUp, sleep } from './relay-fixture.ts';
import { mustOpen } from './relay-client.ts';

describe('the relay follows the session for as long as a link is open', () => {
  it('closes a link with 4401 once its session expires and no fresh one came', async () => {
    const { appwrite, base } = await setUp({ expiryGraceMs: 100 });
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }], expiresInSeconds: 2 });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });
    const { expiresAt } = await h.nextControl('session');
    expect(typeof expiresAt).toBe('number');
    const { code } = await h.closed;
    expect(code).toBe(4401);
    expect(Date.now()).toBeGreaterThanOrEqual((expiresAt as number) + 100);
  });

  it('keeps a link open past the old expiry when a fresh session is sent in time', async () => {
    const { appwrite, base } = await setUp({ expiryGraceMs: 100 });
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }], expiresInSeconds: 2 });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });
    const first = await h.nextControl('session');
    h.socket.send(JSON.stringify({ type: 'refresh', jwt: appwrite.jwtFor(user, 60) }));
    const second = await h.nextControl('session');
    expect(second.expiresAt as number).toBeGreaterThan((first.expiresAt as number) + 30_000);
    await sleep(2_300);
    expect(h.socket.readyState).toBe(h.socket.OPEN);
    h.socket.close();
  });

  it("closes a link whose refresh carries another user's session, or one Appwrite refuses", async () => {
    const { appwrite, base } = await setUp();
    const mine = ids();
    const other = ids();
    const jwt = appwrite.user(mine.user, { links: [{ id: mine.link, host_id: mine.host }] });
    const otherJwt = appwrite.user(other.user, { links: [{ id: other.link, host_id: other.host }] });
    const swapped = await mustOpen(base, { jwt, host: mine.host, link: mine.link, role: 'host' });
    swapped.socket.send(JSON.stringify({ type: 'refresh', jwt: otherJwt }));
    expect((await swapped.closed).code).toBe(4401);

    const refused = await mustOpen(base, { jwt: appwrite.jwtFor(mine.user), host: mine.host, link: mine.link, role: 'host' });
    const stale = appwrite.jwtFor(mine.user);
    appwrite.revoke(stale);
    refused.socket.send(JSON.stringify({ type: 'refresh', jwt: stale }));
    expect((await refused.closed).code).toBe(4401);
  });

  it("closes only the signed-out user's links when their session is revoked", async () => {
    const { appwrite, base } = await setUp({ recheckMs: 200 });
    const ann = ids();
    const bob = ids();
    const annJwt = appwrite.user(ann.user, { links: [{ id: ann.link, host_id: ann.host }] });
    const bobJwt = appwrite.user(bob.user, { links: [{ id: bob.link, host_id: bob.host }] });
    const annHost = await mustOpen(base, { jwt: annJwt, host: ann.host, link: ann.link, role: 'host' });
    const annRemote = await mustOpen(base, { jwt: annJwt, host: ann.host, link: ann.link, role: 'remote' });
    const bobHost = await mustOpen(base, { jwt: bobJwt, host: bob.host, link: bob.link, role: 'host' });

    appwrite.revoke(annJwt);
    expect((await annHost.closed).code).toBe(4401);
    expect((await annRemote.closed).code).toBe(4401);
    await sleep(400);
    expect(bobHost.socket.readyState).toBe(bobHost.socket.OPEN);
    bobHost.socket.close();
  });

  it('closes an open link when the plan lapses (4403) or the link is removed (4404)', async () => {
    const { appwrite, base } = await setUp({ recheckMs: 200, accessCacheMs: 0, accessMissRefreshMs: 0 });
    const lapsed = ids();
    const removed = ids();
    const lapsedJwt = appwrite.user(lapsed.user, { links: [{ id: lapsed.link, host_id: lapsed.host }] });
    const removedJwt = appwrite.user(removed.user, { links: [{ id: removed.link, host_id: removed.host }] });
    const a = await mustOpen(base, { jwt: lapsedJwt, host: lapsed.host, link: lapsed.link, role: 'remote' });
    const b = await mustOpen(base, { jwt: removedJwt, host: removed.host, link: removed.link, role: 'remote' });
    appwrite.plans.set(lapsed.user, false);
    appwrite.links.set(removed.user, []);
    expect((await a.closed).code).toBe(4403);
    expect((await b.closed).code).toBe(4404);
  });

  it('keeps open links when the backend is down at a re-check', async () => {
    const { appwrite, base } = await setUp({ recheckMs: 100 });
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });
    appwrite.down = true;
    const callsBefore = appwrite.requests;
    await sleep(500);
    expect(appwrite.requests).toBeGreaterThan(callsBefore);
    expect(h.socket.readyState).toBe(h.socket.OPEN);
    h.socket.close();
  });
});
