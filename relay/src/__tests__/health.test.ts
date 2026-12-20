// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseProxyList } from '../client-address.ts';
import { readConfig } from '../config.ts';
import { oneLink, setUp } from './relay-fixture.ts';
import { mustOpen } from './relay-client.ts';
import vector from '../__vectors__/relay-token.json' with { type: 'json' };

const lag = vi.hoisted(() => ({ ns: 0, resets: 0, enabled: false, resolution: 0 }));
vi.mock('node:perf_hooks', async (original) => ({
  ...await original<typeof import('node:perf_hooks')>(),
  monitorEventLoopDelay: ({ resolution }: { resolution: number }) => {
    lag.resolution = resolution;
    return {
      enable() { lag.enabled = true; },
      disable() { lag.enabled = false; },
      percentile: (p: number) => (lag.enabled && p === 99 ? lag.ns : 0),
      reset() { lag.resets++; lag.ns = 0; },
    };
  },
}));

afterEach(() => {
  vi.useRealTimers();
  lag.ns = lag.resets = 0;
  lag.enabled = false;
});

async function statusOnly(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await response.json()).toEqual({ status: status === 200 ? 'ok' : 'unavailable' });
}

describe('public relay health', () => {
  it('does not report activity, resource usage, or reasons to public callers', async () => {
    const { http, issuer, base } = await setUp();
    const link = oneLink(issuer);
    const host = await mustOpen(base, { ...link, role: 'host' });
    await statusOnly(await fetch(http + '/health?details=1'), 200);
    const post = await fetch(http + '/health', { method: 'POST', signal: AbortSignal.timeout(2_000) });
    expect(post.status).toBe(404);
    expect((await fetch(http + '/diagnostics')).status).toBe(404);
    host.socket.close();
  });

  it('only samples on the timer and keeps the same result until the next window', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { http, stop } = await setUp({ unhealthyLagMs: 100, testDiagnostics: true });
    expect(lag.resolution).toBe(20);
    lag.ns = 250e6;
    await statusOnly(await fetch(http + '/health'), 200);
    expect(lag.resets).toBe(0);
    vi.advanceTimersByTime(5_000);
    await statusOnly(await fetch(http + '/health'), 503);
    await statusOnly(await fetch(http + '/health'), 503);
    const diagnostic = await fetch(http + '/diagnostics');
    expect(diagnostic.status).toBe(503);
    expect(await diagnostic.json()).toMatchObject({ status: 'lagging', eventLoopP99Ms: 230 });
    expect(lag.resets).toBe(1);
    lag.ns = 120e6; // Exactly 100 ms of lag above the 20 ms sampling resolution.
    vi.advanceTimersByTime(5_000);
    await statusOnly(await fetch(http + '/health'), 200);
    await stop();
    expect(lag.enabled).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(lag.resets).toBe(2);
  });

  it('reports no capacity without taking the container offline', async () => {
    const { issuer, base, http, relay } = await setUp({ maxSockets: 1 });
    const host = await mustOpen(base, { ...oneLink(issuer), role: 'host' });
    await statusOnly(await fetch(http + '/health'), 503);
    await statusOnly(await fetch(http + '/live'), 200);
    host.socket.close();
    await host.closed;
    // The client's close event can arrive before the relay removes its end of the link.
    await vi.waitFor(() => expect(relay.stats().sockets).toBe(0));
    await statusOnly(await fetch(http + '/health'), 200);
  });

  it('keeps HTTP rate limits separate from link admission and the internal liveness probe', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const log = vi.fn();
    const { issuer, base, http } = await setUp({ upgradeBurst: 1 }, log);
    for (let i = 0; i < 10; i++) await statusOnly(await fetch(http + '/health'), 200);
    const limited = await fetch(http + '/health', { headers: { 'x-forwarded-for': '198.51.100.4' } });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('1');
    expect(limited.headers.get('cache-control')).toBe('no-store');
    expect(await limited.text()).toBe('');
    await statusOnly(await fetch(http + '/live'), 200);
    expect(log).not.toHaveBeenCalledWith('request-failed', expect.anything());
    const host = await mustOpen(base, { ...oneLink(issuer), role: 'host' });
    vi.advanceTimersByTime(1000);
    await statusOnly(await fetch(http + '/health'), 200);
    host.socket.close();
  });

  it('separates clients behind the trusted proxy and bounds the total number of checks', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { http } = await setUp({ trustedProxies: parseProxyList('127.0.0.1') });
    const get = (n: number) => fetch(http + '/health', { headers: { 'x-forwarded-for': '198.51.100.' + n } });
    for (let n = 1; n <= 100; n++) await statusOnly(await get(n), 200);
    expect((await get(101)).status).toBe(429);
    vi.advanceTimersByTime(1000);
    await statusOnly(await get(101), 200);
  });

  it('requires explicit loopback-only test mode for diagnostics', async () => {
    const env = { RELAY_TOKEN_PUBLIC_KEY: vector.public_key, RELAY_TEST_DIAGNOSTICS: '1' };
    expect(readConfig({ RELAY_TOKEN_PUBLIC_KEY: vector.public_key })).toMatchObject({ host: '0.0.0.0', testDiagnostics: false });
    expect(() => readConfig(env)).toThrow(/loopback/);
    const config = readConfig({ ...env, RELAY_HOST: ' 127.0.0.1 ', RELAY_PORT: '0', RELAY_BASE_PATH: ' /probe/// ' });
    expect(config).toMatchObject({ host: '127.0.0.1', basePath: '/probe' });
    const log = vi.fn();
    const { relay } = await setUp(config, log);
    const http = 'http://127.0.0.1:' + relay.port + '/probe';
    const details = await fetch(http + '/diagnostics');
    expect(details.headers.get('cache-control')).toBe('no-store');
    const body = await details.json();
    expect(body).toEqual({ status: 'ok', sockets: 0, links: 0, rssMiB: expect.any(Number), eventLoopP99Ms: 0 });
    expect(Math.abs(body.rssMiB - process.memoryUsage.rss() / 1024 ** 2)).toBeLessThan(32);
    await statusOnly(await fetch(http + '/health'), 200);
    expect(log).not.toHaveBeenCalledWith('request-failed', expect.anything());
  });
});
