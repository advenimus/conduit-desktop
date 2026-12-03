// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { testJwt } from './fake-appwrite.ts';
import { ids, setUp } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink } from './relay-client.ts';

const REMOVED = 4404;

function revoke(http: string, link: string, jwt?: string, method = 'POST'): Promise<number> {
  const headers: Record<string, string> = jwt === undefined ? {} : { authorization: `Bearer ${jwt}` };
  return fetch(`${http}/revoke?link=${encodeURIComponent(link)}`, { method, headers }).then((r) => r.status);
}

const within = <T>(p: Promise<T>, ms = 2_000) => Promise.race([p, new Promise<'still open'>((r) => setTimeout(() => r('still open'), ms))]);

describe('cutting a removed link at once', () => {
  it('closes both sides with 4404 and refuses the phone at once, inside the time it reuses an answer', async () => {
    const { appwrite, base, http } = await setUp();
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const h = await mustOpen(base, { jwt, host, link, role: 'host' });
    const r = await mustOpen(base, { jwt, host, link, role: 'remote' });

    appwrite.links.set(user, []);
    expect(await revoke(http, link, jwt)).toBe(204);
    expect((await within(r.closed))).toMatchObject({ code: REMOVED });
    expect((await within(h.closed))).toMatchObject({ code: REMOVED });
    const again = await openLink(base, { jwt, host, link, role: 'remote' });
    expect(isOpen(again) ? 'open' : again.status).toBe(404);
  });

  it('cuts nothing while the backend still has the link, and leaves other links of the user open', async () => {
    const { appwrite, base, http } = await setUp();
    const { user, host, link } = ids();
    const other = randomUUID();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }, { id: other, host_id: host }] });
    const live = await mustOpen(base, { jwt, host, link, role: 'remote' });
    const kept = await mustOpen(base, { jwt, host, link: other, role: 'remote' });

    expect(await revoke(http, link, jwt)).toBe(409);
    appwrite.links.set(user, [{ id: link, host_id: host }]);
    expect(await revoke(http, other, jwt)).toBe(204);
    expect((await within(kept.closed))).toMatchObject({ code: REMOVED });
    expect(await within(live.closed, 300)).toBe('still open');
    live.socket.close();
  });

  it("never lets one user cut another user's link with the same link id", async () => {
    const { appwrite, base, http } = await setUp();
    const { user, host, link } = ids();
    const stranger = randomUUID();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const strangerJwt = appwrite.user(stranger, { links: [] });
    const r = await mustOpen(base, { jwt, host, link, role: 'remote' });

    expect(await revoke(http, link, strangerJwt)).toBe(204);
    expect(await within(r.closed, 300)).toBe('still open');
    const again = await mustOpen(base, { jwt, host, link, role: 'host' });
    again.socket.close();
    r.socket.close();
  });

  it('asks for a valid session and a link id, and takes only POST', async () => {
    const { appwrite, http } = await setUp();
    const { user, link } = ids();
    const jwt = appwrite.user(user);
    expect(await revoke(http, link)).toBe(401);
    expect(await revoke(http, link, testJwt(user))).toBe(401);
    expect(await revoke(http, link, appwrite.jwtFor(user, -5))).toBe(401);
    expect(await revoke(http, 'not-a-link', jwt)).toBe(404);
    expect(await revoke(http, link, jwt, 'GET')).toBe(404);
    expect(appwrite.accessCalls).toBe(0);
  });

  it('answers 503 when the backend is in trouble, and cuts nothing', async () => {
    const { appwrite, base, http } = await setUp();
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const r = await mustOpen(base, { jwt, host, link, role: 'remote' });
    appwrite.down = true;
    expect(await revoke(http, link, jwt)).toBe(503);
    expect(await within(r.closed, 300)).toBe('still open');
    r.socket.close();
  });

  it("limits how often one user asks, so asking cannot load the backend", async () => {
    const { appwrite, http } = await setUp();
    const { user, link } = ids();
    const jwt = appwrite.user(user);
    const answers: number[] = [];
    for (let i = 0; i < 12; i++) answers.push(await revoke(http, link, jwt));
    expect(answers.slice(0, 10)).toEqual(Array(10).fill(204));
    expect(answers.slice(10)).toEqual([429, 429]);
    expect(appwrite.accessCalls).toBe(10);
  });
});
