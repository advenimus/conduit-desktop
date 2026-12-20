// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { attachRelay } from './relay-target.ts';
import { startRelayProcess } from './relay-process.ts';
import { makeTokenKey } from './tokens.ts';

const servers: http.Server[] = [];

async function healthServer(answer: { status: number; body: unknown }, requests: string[] = []): Promise<string> {
  const server = http.createServer((req, res) => {
    requests.push(req.url!);
    res.writeHead(req.url === '/v1/relay/health' ? answer.status : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(answer.body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}/v1/relay`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => { s.closeAllConnections(); s.close(() => resolve()); })));
});

describe('attachRelay', () => {
  it('uses only public health on a running relay and leaves unavailable metrics absent', async () => {
    const requests: string[] = [];
    const url = await healthServer({ status: 200, body: { status: 'ok' } }, requests);
    const relay = await attachRelay(url);
    try {
      expect(await relay.health()).toEqual({ status: 'ok' });
      expect(relay.memory()).toBeNull();
      expect(new Set(requests)).toEqual(new Set(['/v1/relay/health']));
    } finally {
      await relay.stop();
    }
  });

  it('drops stale RSS when an older relay switches to status-only health', async () => {
    const response = { status: 200, body: { status: 'ok', rssMiB: 64 } as Record<string, unknown> };
    const relay = await attachRelay(await healthServer(response));
    try {
      expect(relay.memory()).toEqual({ rss: 64 * 1024 * 1024 });
      response.body = { status: 'ok', sockets: 0, rssMiB: 'unknown', eventLoopP99Ms: -1 };
      expect(await relay.health()).toEqual({ status: 'ok', sockets: 0 });
      expect(relay.memory()).toBeNull();
    } finally {
      await relay.stop();
    }
  });

  it('reads the relay memory from its health answer and starts nothing', async () => {
    const url = await healthServer({ status: 200, body: { status: 'ok', sockets: 4, rssMiB: 70, eventLoopP99Ms: 1 } });
    const relay = await attachRelay(url);
    expect(relay.pid).toBeNull();
    expect(relay.base).toBe(url);
    expect(relay.memory()?.rss).toBe(70 * 1024 * 1024);
    expect((await relay.health())?.sockets).toBe(4);
    expect(await relay.stop()).toBeNull();
  });

  it('refuses to run against an address that does not answer health', async () => {
    const url = await healthServer({ status: 503, body: { status: 'unavailable' } });
    await expect(attachRelay(url)).rejects.toThrow(/health check/);
  });

  it('refuses an unexpected success body', async () => {
    const url = await healthServer({ status: 200, body: { status: 'unavailable' } });
    await expect(attachRelay(url)).rejects.toThrow(/health check/);
  });
});

describe('startRelayProcess', () => {
  it('enables diagnostics only on the loopback child and keeps its public health minimal', async () => {
    const relay = await startRelayProcess({
      RELAY_TOKEN_PUBLIC_KEY: makeTokenKey().publicKey, RELAY_HOST: '0.0.0.0', RELAY_TEST_DIAGNOSTICS: '0',
    }, 0, 0);
    try {
      const res = await fetch(`http://127.0.0.1:${relay.port}/v1/relay/health`);
      expect(await res.json()).toEqual({ status: 'ok' });
      expect(await relay.health()).toMatchObject({ status: 'ok', sockets: 0, links: 0, rssMiB: expect.any(Number) });
    } finally {
      await relay.stop();
    }
  }, 20_000);
});
