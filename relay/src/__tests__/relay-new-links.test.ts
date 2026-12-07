// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ids, setUp } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink } from './relay-client.ts';

describe('a link paired after the relay last asked for the user', () => {
  it('opens a second computer paired just after the first connected', async () => {
    const { appwrite, base } = await setUp();
    const first = ids();
    const second = { host: randomUUID(), link: randomUUID() };
    const jwt = appwrite.user(first.user, { links: [{ id: first.link, host_id: first.host }] });
    const a = await mustOpen(base, { jwt, host: first.host, link: first.link, role: 'host' });

    appwrite.links.get(first.user)!.push({ id: second.link, host_id: second.host });
    const b = await openLink(base, { jwt, host: second.host, link: second.link, role: 'host' });

    expect(isOpen(b) ? 'open' : b.status).toBe('open');
    if (isOpen(b)) b.socket.close();
    a.socket.close();
  });

  it('opens each of several pairings made one after another on the same account', async () => {
    const { appwrite, base } = await setUp();
    const user = randomUUID();
    const jwt = appwrite.user(user, { links: [] });
    const opened = [];
    for (let i = 0; i < 3; i += 1) {
      const next = { host: randomUUID(), link: randomUUID() };
      appwrite.links.get(user)!.push({ id: next.link, host_id: next.host });
      opened.push(await openLink(base, { jwt, host: next.host, link: next.link, role: 'host' }));
    }
    expect(opened.map((o) => (isOpen(o) ? 'open' : o.status))).toEqual(['open', 'open', 'open']);
    for (const o of opened) if (isOpen(o)) o.socket.close();
  });

  it('still refuses an unknown link with 404 once it has asked afresh', async () => {
    const { appwrite, base } = await setUp();
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const a = await mustOpen(base, { jwt, host, link, role: 'host' });
    const unknown = await openLink(base, { jwt, host, link: randomUUID(), role: 'host' });
    expect(isOpen(unknown) ? 'open' : unknown.status).toBe(404);
    expect(appwrite.accessCalls).toBe(2);
    a.socket.close();
  });

  it('asks the backend about unknown links only a few times per user, and answers busy past that', async () => {
    const { appwrite, base } = await setUp({ accessMissRefreshMs: 60_000, accessMissBurst: 2, retryAfterSeconds: 7 });
    const { user, host, link } = ids();
    const jwt = appwrite.user(user, { links: [{ id: link, host_id: host }] });
    const a = await mustOpen(base, { jwt, host, link, role: 'host' });
    const flood = [];
    for (let i = 0; i < 6; i += 1) flood.push(await openLink(base, { jwt, host, link: randomUUID(), role: 'host' }));

    expect(flood.map((o) => (isOpen(o) ? 'open' : [o.status, o.retryAfter]))).toEqual([
      [404, null],
      [404, null],
      [503, '7'],
      [503, '7'],
      [503, '7'],
      [503, '7'],
    ]);
    expect(appwrite.accessCalls).toBe(3);
    const known = await mustOpen(base, { jwt, host, link, role: 'remote' });
    expect(appwrite.accessCalls).toBe(3);
    known.socket.close();
    a.socket.close();
  });
});
