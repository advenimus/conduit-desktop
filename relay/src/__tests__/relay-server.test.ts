// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ids, oneLink, setUp } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink } from './relay-client.ts';
import { Issuer, signClaims } from './token-issuer.ts';

const status = (r: Awaited<ReturnType<typeof openLink>>) => (isOpen(r) ? 'open' : r.status);

describe('the relay refuses a link without a valid relay token', () => {
  it('refuses with 401 without a token, an Appwrite JWT, one signed by another key, an expired one, or one without the relay scope', async () => {
    const { issuer, base } = await setUp();
    const { user, host, link } = oneLink(issuer);
    const jwtShaped = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ userId: user, exp: 9e9 })).toString('base64url')}.c2ln`;
    const foreign = new Issuer().user(user, { links: [{ id: link, host_id: host }] }).token(user, link);
    const iat = Math.floor(Date.now() / 1000) - 400;
    const claims = { u: user, l: link, scope: 'relay', iat, exp: iat + 300, pairing_allowed: true, links: [{ id: link, host_id: host }] };
    const expired = signClaims(claims, issuer.key.privateKey);
    const unscoped = signClaims({ ...claims, scope: 'account', iat: iat + 200, exp: iat + 500 }, issuer.key.privateKey);

    const tries = [undefined, jwtShaped, foreign, expired, unscoped];
    const answers = await Promise.all(tries.map((token) => openLink(base, { token, host, link, role: 'host' })));
    expect(answers.map(status)).toEqual([401, 401, 401, 401, 401]);
  });

  it('opens the link with a token for it', async () => {
    const { issuer, base } = await setUp();
    const { token, host, link } = oneLink(issuer);
    const opened = await mustOpen(base, { token, host, link, role: 'host' });
    opened.socket.close();
  });
});

describe("frames pass unchanged between one user's remote and host, and never cross users", () => {
  it('forwards binary frames byte for byte both ways and tells each side when the other is up or down', async () => {
    const { issuer, base } = await setUp();
    const { token, host, link } = oneLink(issuer);
    const h = await mustOpen(base, { token, host, link, role: 'host' });
    const r = await mustOpen(base, { token, host, link, role: 'remote' });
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
    const { issuer, base } = await setUp();
    const { user, token, host, link } = oneLink(issuer);
    const stranger = randomUUID();
    issuer.user(stranger, { links: [{ id: randomUUID(), host_id: host }] });
    const h = await mustOpen(base, { token, host, link, role: 'host' });

    const intruder = await openLink(base, { token: issuer.token(stranger, link), host, link, role: 'remote' });
    expect(status(intruder)).toBe(404);
    expect(user).not.toBe(stranger);
    await new Promise((r) => setTimeout(r, 50));
    expect(h.controls).toEqual([expect.objectContaining({ type: 'session' })]);
    h.socket.close();
  });

  it("keeps two users' links apart when the server signs both the same link and host ids", async () => {
    const { issuer, base } = await setUp();
    const { token, host, link } = oneLink(issuer);
    const other = randomUUID();
    issuer.user(other, { links: [{ id: link, host_id: host }] });
    const h = await mustOpen(base, { token, host, link, role: 'host' });
    const theirRemote = await mustOpen(base, { token: issuer.token(other, link), host, link, role: 'remote' });

    theirRemote.socket.send(Buffer.from([3, 1, 2, 3]));
    h.socket.send(Buffer.from([3, 4, 5, 6]));
    await new Promise((r) => setTimeout(r, 100));
    expect(h.frames).toEqual([]);
    expect(theirRemote.frames).toEqual([]);
    expect(h.controls.some((c) => c.type === 'peer')).toBe(false);
    h.socket.close();
    theirRemote.socket.close();
  });

  it('refuses a plan without pairing (403), a token for another link (401), and a link that is removed or belongs to another host (404)', async () => {
    const { issuer, base } = await setUp();
    const free = ids();
    issuer.user(free.user, { pairing: false, links: [{ id: free.link, host_id: free.host }] });
    const paid = oneLink(issuer);

    const plan = await openLink(base, { token: issuer.token(free.user, free.link), host: free.host, link: free.link, role: 'remote' });
    const otherHost = await openLink(base, { token: paid.token, host: randomUUID(), link: paid.link, role: 'remote' });
    const otherLink = await openLink(base, { token: paid.token, host: paid.host, link: randomUUID(), role: 'remote' });
    const unknown = randomUUID();
    const unknownLink = await openLink(base, { token: issuer.token(paid.user, unknown), host: paid.host, link: unknown, role: 'remote' });
    issuer.remove(paid.user, paid.link);
    const removed = await openLink(base, { token: issuer.token(paid.user, paid.link), host: paid.host, link: paid.link, role: 'remote' });

    expect([plan, otherHost, otherLink, unknownLink, removed].map(status)).toEqual([403, 404, 401, 404, 404]);
  });
});
