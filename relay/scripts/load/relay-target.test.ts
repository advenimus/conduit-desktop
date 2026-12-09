// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { attachRelay } from './relay-target.ts';

const servers: http.Server[] = [];

async function healthServer(answer: { status: number; body: unknown }): Promise<string> {
  const server = http.createServer((req, res) => {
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
    const url = await healthServer({ status: 503, body: { status: 'lagging' } });
    await expect(attachRelay(url)).rejects.toThrow(/health check/);
  });
});
