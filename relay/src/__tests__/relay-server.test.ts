// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { testJwt } from './fake-appwrite.ts';
import { ids, setUp } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink } from './relay-client.ts';

describe('the relay refuses a link without a valid session', () => {
  it('refuses with 401 when there is no session, a session Appwrite does not know, or an expired one', async () => {
    const { appwrite, base } = await setUp();
    const { user, host, link } = ids();
    appwrite.user(user, { links: [{ id: link, host_id: host }] });

    const none = await openLink(base, { host, link, role: 'host' });
    const unknown = await openLink(base, { jwt: testJwt(user), host, link, role: 'host' });
    const expired = await openLink(base, { jwt: appwrite.jwtFor(user, -5), host, link, role: 'host' });

    expect([none, unknown, expired].map((r) => (isOpen(r) ? 'open' : r.status))).toEqual([401, 401, 401]);
  });

  it('opens the link for a signed-in user on a paired link', async () => {
    const { appwrite, base } = await setUp();
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const opened = await mustOpen(base, { jwt, host, link, role: 'host' });
    opened.socket.close();
  });
});

describe("frames pass unchanged between one user's remote and host, and never cross users", () => {
  it('forwards binary frames byte for byte both ways and tells each side when the other is up or down', async () => {
    const { appwrite, base } = await setUp();
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });
    const r = await mustOpen(base, { jwt, host, link, role: 'remote' });
    expect(await h.nextControl('peer')).toEqual({ type: 'peer', state: 'up' });
    expect(await r.nextControl('peer')).toEqual({ type: 'peer', state: 'up' });

    const ask = randomBytes(65_544);
    ask[0] = 3;
    r.socket.send(ask);
    expect((await h.nextFrame()).equals(ask)).toBe(true);
    const reply = Buffer.from([3, 0, 0, 0, 0, 0, 0, 0, 1, 9, 9]);
    h.socket.send(reply);
    expect((await r.nextFrame()).equals(reply)).toBe(true);

    r.socket.close();
    expect(await h.nextControl('peer')).toEqual({ type: 'peer', state: 'down' });
    h.socket.close();
  });

  it("never connects a user to another user's link, even with the same host and link ids", async () => {
    const { appwrite, base } = await setUp();
    const { user, host, link } = ids();
    const stranger = randomUUID();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const strangerJwt = appwrite.user(stranger, { links: [{ id: randomUUID(), host_id: host }] });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });

    const intruder = await openLink(base, { jwt: strangerJwt, host, link, role: 'remote' });
    expect(isOpen(intruder) ? 'open' : intruder.status).toBe(404);
    await new Promise((r) => setTimeout(r, 50));
    expect(h.controls).toEqual([expect.objectContaining({ type: 'session' })]);
    h.socket.close();
  });

  it("keeps two users' links apart when the backend hands both the same link and host ids", async () => {
    const { appwrite, base } = await setUp();
    const { user, host, link } = ids();
    const other = randomUUID();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const otherJwt = appwrite.user(other, { links: [{ id: link, host_id: host }] });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });
    const theirRemote = await mustOpen(base, { jwt: otherJwt, host, link, role: 'remote' });

    theirRemote.socket.send(Buffer.from([3, 1, 2, 3]));
    h.socket.send(Buffer.from([3, 4, 5, 6]));
    await new Promise((r) => setTimeout(r, 100));
    expect(h.frames).toEqual([]);
    expect(theirRemote.frames).toEqual([]);
    expect(h.controls.some((c) => c.type === 'peer')).toBe(false);
    h.socket.close();
    theirRemote.socket.close();
  });

  it('refuses a plan without pairing (403), and a link that is removed or belongs to another host (404)', async () => {
    const { appwrite, base } = await setUp({ accessCacheMs: 0, accessMissRefreshMs: 0 });
    const free = ids();
    const freeJwt = appwrite.user(free.user, { pairing: false, links: [{ id: free.link, host_id: free.host }] });
    const paid = ids();
    const paidJwt = appwrite.user(paid.user, { links: [{ id: paid.link, host_id: paid.host }] });

    const plan = await openLink(base, { jwt: freeJwt, host: free.host, link: free.link, role: 'remote' });
    const otherHost = await openLink(base, { jwt: paidJwt, host: randomUUID(), link: paid.link, role: 'remote' });
    const unknownLink = await openLink(base, { jwt: paidJwt, host: paid.host, link: randomUUID(), role: 'remote' });
    appwrite.links.set(paid.user, []);
    const removed = await openLink(base, { jwt: paidJwt, host: paid.host, link: paid.link, role: 'remote' });

    expect([plan, otherHost, unknownLink, removed].map((r) => (isOpen(r) ? 'open' : r.status))).toEqual([403, 404, 404, 404]);
  });
});
