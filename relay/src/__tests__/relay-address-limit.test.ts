// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseProxyList } from '../client-address.ts';
import { readConfig } from '../config.ts';
import tokenVector from '../__vectors__/relay-token.json' with { type: 'json' };
import { oneLink, setUp } from './relay-fixture.ts';
import { isOpen, openLink } from './relay-client.ts';

const status = (r: Awaited<ReturnType<typeof openLink>>) => (isOpen(r) ? 'open' : r.status);
const forwardedFor = (address: string) => ({ 'x-forwarded-for': address });

describe('the upgrade limit per client address', () => {
  it('answers 429 with Retry-After before the upgrade once one address is past its burst, whoever the token is for', async () => {
    const { issuer, relay, base } = await setUp({ upgradeBurst: 3, upgradeRefillMs: 60_000, retryAfterSeconds: 7 });
    const answers = [];
    for (let i = 0; i < 6; i++) {
      const l = oneLink(issuer);
      answers.push(await openLink(base, { token: l.token, host: l.host, link: l.link, role: 'host' }));
    }
    expect(answers.map(status)).toEqual(['open', 'open', 'open', 429, 429, 429]);
    expect((answers[3] as { retryAfter: string }).retryAfter).toBe('7');
    expect(relay.stats().sockets).toBe(3);
    for (const a of answers) if (isOpen(a)) a.socket.close();
  });

  it('limits an upgrade that has no token or a bad one, so token checks cannot be driven faster', async () => {
    const { issuer, base } = await setUp({ upgradeBurst: 2, upgradeRefillMs: 60_000 });
    const l = oneLink(issuer);
    const target = { host: l.host, link: l.link, role: 'host' as const };
    expect(status(await openLink(base, target))).toBe(401);
    expect(status(await openLink(base, { ...target, token: 'nope' }))).toBe(401);
    expect(status(await openLink(base, { ...target, token: l.token }))).toBe(429);
  });

  it('lets the address back in as its tokens refill', async () => {
    const { issuer, base } = await setUp({ upgradeBurst: 1, upgradeRefillMs: 150 });
    const l = oneLink(issuer);
    const target = { token: l.token, host: l.host, link: l.link };
    const first = await openLink(base, { ...target, role: 'host' });
    expect(status(first)).toBe('open');
    expect(status(await openLink(base, { ...target, role: 'remote' }))).toBe(429);
    await new Promise((r) => setTimeout(r, 200));
    const again = await openLink(base, { ...target, role: 'remote' });
    expect(status(again)).toBe('open');
    for (const a of [first, again]) if (isOpen(a)) a.socket.close();
  });

  it('does not count requests to other paths', async () => {
    const { issuer, http, base } = await setUp({ upgradeBurst: 1, upgradeRefillMs: 60_000 });
    for (let i = 0; i < 5; i++) expect((await fetch(`${http}/health`)).status).toBe(200);
    const l = oneLink(issuer);
    const r = await openLink(base, { token: l.token, host: l.host, link: l.link, role: 'host' });
    expect(status(r)).toBe('open');
    if (isOpen(r)) r.socket.close();
  });

  it('ignores X-Forwarded-For when the socket is not a trusted proxy', async () => {
    const { issuer, base } = await setUp({ upgradeBurst: 2, upgradeRefillMs: 60_000 });
    const out = [];
    for (let i = 0; i < 4; i++) {
      const l = oneLink(issuer);
      out.push(await openLink(base, { token: l.token, host: l.host, link: l.link, role: 'host' }, forwardedFor(`198.51.100.${i}`)));
    }
    expect(out.map(status)).toEqual(['open', 'open', 429, 429]);
    for (const a of out) if (isOpen(a)) a.socket.close();
  });

  it('keeps addresses apart behind a trusted proxy, by the address the proxy saw', async () => {
    const { issuer, base } = await setUp({ upgradeBurst: 1, upgradeRefillMs: 60_000, trustedProxies: parseProxyList('127.0.0.1') });
    const open = async (from: string, extra = '') => {
      const l = oneLink(issuer);
      return openLink(base, { token: l.token, host: l.host, link: l.link, role: 'host' }, forwardedFor(`${extra}${from}`));
    };
    const a = await open('198.51.100.1');
    expect(status(a)).toBe('open');
    expect(status(await open('198.51.100.1'))).toBe(429);
    const b = await open('198.51.100.2');
    expect(status(b)).toBe('open');
    expect(status(await open('198.51.100.1', '203.0.113.77, '))).toBe(429);
    for (const o of [a, b]) if (isOpen(o)) o.socket.close();
  });

  it('is on by default, with a burst that covers a user at their socket cap', () => {
    const config = readConfig({ RELAY_TOKEN_PUBLIC_KEY: tokenVector.public_key });
    expect(config.upgradeBurst).toBeGreaterThanOrEqual(config.maxSocketsPerUser);
    expect(config.upgradeRefillMs).toBeGreaterThan(0);
    expect(config.trustedProxies.isEmpty).toBe(true);
  });

  it('reads its settings from the environment', () => {
    const config = readConfig({
      RELAY_TOKEN_PUBLIC_KEY: tokenVector.public_key,
      RELAY_UPGRADE_BURST: '12',
      RELAY_UPGRADE_REFILL_MS: '500',
      RELAY_TRUSTED_PROXIES: '10.1.0.0/16',
    });
    expect(config).toMatchObject({ upgradeBurst: 12, upgradeRefillMs: 500 });
    expect(config.trustedProxies.has('10.1.2.3')).toBe(true);
    expect(() => readConfig({ RELAY_TOKEN_PUBLIC_KEY: tokenVector.public_key, RELAY_TRUSTED_PROXIES: 'nope' })).toThrow(/RELAY_TRUSTED_PROXIES/);
    expect(() => readConfig({ RELAY_TOKEN_PUBLIC_KEY: tokenVector.public_key, RELAY_UPGRADE_BURST: '0' })).toThrow(/RELAY_UPGRADE_BURST/);
  });
});
