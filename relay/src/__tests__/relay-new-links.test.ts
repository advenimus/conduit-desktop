// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { oneLink, setUp } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink } from './relay-client.ts';

describe('a link paired a moment ago', () => {
  it('opens at once with a token minted after the pairing, next to the links already open', async () => {
    const { issuer, base } = await setUp();
    const first = oneLink(issuer);
    const a = await mustOpen(base, { token: first.token, host: first.host, link: first.link, role: 'host' });

    const second = { host: randomUUID(), link: randomUUID() };
    issuer.links.get(first.user)!.push({ id: second.link, host_id: second.host });
    const b = await openLink(base, { token: issuer.token(first.user, second.link), host: second.host, link: second.link, role: 'host' });

    expect(isOpen(b) ? 'open' : b.status).toBe('open');
    if (isOpen(b)) b.socket.close();
    a.socket.close();
  });

  it('is refused with 404 on a token minted before the pairing', async () => {
    const { issuer, base } = await setUp();
    const first = oneLink(issuer);
    const next = { host: randomUUID(), link: randomUUID() };
    const early = issuer.token(first.user, next.link);
    issuer.links.get(first.user)!.push({ id: next.link, host_id: next.host });
    const r = await openLink(base, { token: early, host: next.host, link: next.link, role: 'host' });
    expect(isOpen(r) ? 'open' : r.status).toBe(404);
  });
});
