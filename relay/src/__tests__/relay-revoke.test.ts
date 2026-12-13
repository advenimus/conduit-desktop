// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ids, oneLink, setUp, sleep } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink } from './relay-client.ts';
import { Issuer } from './token-issuer.ts';

const REMOVED = 4404;

function revoke(http: string, link: string, token?: string, method = 'POST'): Promise<number> {
  const headers: Record<string, string> = token === undefined ? {} : { authorization: `Bearer ${token}` };
  return fetch(`${http}/revoke?link=${encodeURIComponent(link)}`, { method, headers }).then((r) => r.status);
}

const within = <T>(p: Promise<T>, ms = 2_000) => Promise.race([p, new Promise<'still open'>((r) => setTimeout(() => r('still open'), ms))]);

describe('cutting a removed link at once', () => {
  it('closes both sides with 4404, and refuses a token from before the removal that still lists the link', async () => {
    const { issuer, base, http } = await setUp();
    const { user, token, host, link } = oneLink(issuer);
    const h = await mustOpen(base, { token, host, link, role: 'host' });
    const r = await mustOpen(base, { token, host, link, role: 'remote' });

    issuer.remove(user, link);
    issuer.clock = Date.now() + 1_000;
    expect(await revoke(http, link, issuer.token(user, link))).toBe(204);
    expect(await within(r.closed)).toMatchObject({ code: REMOVED });
    expect(await within(h.closed)).toMatchObject({ code: REMOVED });
    const again = await openLink(base, { token, host, link, role: 'remote' });
    expect(isOpen(again) ? 'open' : again.status).toBe(404);
  });

  it('cuts nothing while the link is live, and leaves other links of the user open', async () => {
    const { issuer, base, http } = await setUp();
    const { user, host, link } = ids();
    const other = randomUUID();
    issuer.user(user, { links: [{ id: link, host_id: host }, { id: other, host_id: host }] });
    const live = await mustOpen(base, { token: issuer.token(user, link), host, link, role: 'remote' });
    const kept = await mustOpen(base, { token: issuer.token(user, other), host, link: other, role: 'remote' });

    expect(await revoke(http, link, issuer.token(user, link))).toBe(409);
    issuer.remove(user, other);
    issuer.clock = Date.now() + 1_000;
    expect(await revoke(http, other, issuer.token(user, other))).toBe(204);
    expect(await within(kept.closed)).toMatchObject({ code: REMOVED });
    expect(await within(live.closed, 300)).toBe('still open');
    live.socket.close();
  });

  it('spares a socket that joined with a token issued after the one that asks, since that token listed the link', async () => {
    const { issuer, base, http } = await setUp();
    const { user, host, link } = ids();
    issuer.user(user, { links: [] });
    issuer.clock = Date.now() - 2_000;
    const stale = issuer.token(user, link);
    issuer.user(user, { links: [{ id: link, host_id: host }] });
    issuer.clock = Date.now();
    const newer = issuer.token(user, link);
    const r = await mustOpen(base, { token: newer, host, link, role: 'remote' });

    expect(await revoke(http, link, stale)).toBe(204);
    expect(await within(r.closed, 300)).toBe('still open');
    const h = await mustOpen(base, { token: newer, host, link, role: 'host' });
    h.socket.close();
    r.socket.close();
  });

  it("never lets one user cut another user's link with the same link id", async () => {
    const { issuer, base, http } = await setUp();
    const { user, token, host, link } = oneLink(issuer);
    const stranger = randomUUID();
    issuer.user(stranger, { links: [] });
    const r = await mustOpen(base, { token, host, link, role: 'remote' });

    expect(await revoke(http, link, issuer.token(stranger, link))).toBe(204);
    expect(await within(r.closed, 300)).toBe('still open');
    const again = await mustOpen(base, { token: issuer.token(user, link), host, link, role: 'host' });
    again.socket.close();
    r.socket.close();
  });

  it('asks for a valid token made for that link, and takes only POST', async () => {
    const { issuer, http } = await setUp();
    const { user, token, link } = oneLink(issuer);
    expect(await revoke(http, link)).toBe(401);
    expect(await revoke(http, link, new Issuer().user(user).token(user, link))).toBe(401);
    expect(await revoke(http, randomUUID(), token)).toBe(401);
    expect(await revoke(http, link, issuer.token(user, link, { lifetimeSeconds: 0 }))).toBe(401);
    expect(await revoke(http, 'not-a-link', token)).toBe(404);
    expect(await revoke(http, link, token, 'GET')).toBe(404);
  });

  it('limits how often one user asks', async () => {
    const { issuer, http } = await setUp();
    const { user, link } = ids();
    issuer.user(user);
    const token = issuer.token(user, link);
    const answers: number[] = [];
    for (let i = 0; i < 12; i++) answers.push(await revoke(http, link, token));
    expect(answers.slice(0, 10)).toEqual(Array(10).fill(204));
    expect(answers.slice(10)).toEqual([429, 429]);
    await sleep(0);
  });
});
