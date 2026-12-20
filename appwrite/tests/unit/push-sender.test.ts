import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apnsSender } from '../../src/api/push/apns-sender.ts';
import { apnsNotification } from '../../src/api/push/notification.ts';

const TOKEN = 'a'.repeat(64);
const HOST = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const REQUEST = '7d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5';

interface Seen {
  path: string;
  headers: http2.IncomingHttpHeaders;
  body: unknown;
}

const servers: http2.Http2Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

/** A stand-in for APNs over cleartext HTTP/2 that answers each request with `reply`. */
async function fakeApns(reply: (seen: Seen) => { status: number; reason?: string }) {
  const seen: Seen[] = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let text = '';
    stream.on('data', (c) => (text += c));
    stream.on('end', () => {
      const s = { path: String(headers[':path']), headers, body: JSON.parse(text) };
      seen.push(s);
      const { status, reason } = reply(s);
      stream.respond({ ':status': status });
      stream.end(reason ? JSON.stringify({ reason }) : '');
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

const tokens = () => {
  const t = {
    refusedCount: 0,
    askedAt: [] as number[],
    current: (nowSeconds: number) => {
      t.askedAt.push(nowSeconds);
      return 'provider-token';
    },
    refused: () => void (t.refusedCount += 1),
  };
  return t;
};
const notification = apnsNotification({ kind: 'needs', hostId: HOST, requestId: REQUEST }, 1_800_000_000);

describe('sending a push to APNs', () => {
  it("posts the notification to the device's path with the topic, the provider token and its own headers", async () => {
    const apns = await fakeApns(() => ({ status: 200 }));
    const t = tokens();
    const sender = apnsSender({ origin: apns.origin, topic: 'com.example.app', tokens: t, now: () => 1_800_000_000_123 });
    expect(await sender.send(TOKEN, notification)).toBe('sent');
    sender.close();
    expect(t.askedAt).toEqual([1_800_000_000]);
    expect(apns.seen).toHaveLength(1);
    expect(apns.seen[0]!.path).toBe(`/3/device/${TOKEN}`);
    expect(apns.seen[0]!.headers).toMatchObject({
      ':method': 'POST',
      authorization: 'bearer provider-token',
      'apns-topic': 'com.example.app',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-collapse-id': notification.headers['apns-collapse-id'],
    });
    expect(apns.seen[0]!.body).toEqual(notification.payload);
  });

  it('says a device token is gone when APNs no longer knows it', async () => {
    const replies = [{ status: 410, reason: 'Unregistered' }, { status: 410 }, { status: 400, reason: 'BadDeviceToken' }, { status: 400, reason: 'DeviceTokenNotForTopic' }, { status: 400, reason: 'BadCollapseId' }, { status: 500 }];
    const apns = await fakeApns(() => replies.shift()!);
    const t = tokens();
    const sender = apnsSender({ origin: apns.origin, topic: 't', tokens: t, now: () => 0 });
    const got = [];
    for (let i = 0; i < 6; i++) got.push(await sender.send(TOKEN, notification));
    sender.close();
    expect(got).toEqual(['gone', 'gone', 'gone', 'gone', 'failed', 'failed']);
    expect(t.refusedCount).toBe(0);
  });

  it('makes a fresh provider token after APNs refused one', async () => {
    const replies = [{ status: 403, reason: 'ExpiredProviderToken' }, { status: 403, reason: 'InvalidProviderToken' }];
    const apns = await fakeApns(() => replies.shift()!);
    const t = tokens();
    const sender = apnsSender({ origin: apns.origin, topic: 't', tokens: t, now: () => 0 });
    expect([await sender.send(TOKEN, notification), await sender.send(TOKEN, notification)]).toEqual(['failed', 'failed']);
    sender.close();
    expect(t.refusedCount).toBe(2);
  });

  it('closes without having sent anything', () => {
    expect(() => apnsSender({ origin: 'http://127.0.0.1:1', topic: 't', tokens: tokens(), now: () => 0 }).close()).not.toThrow();
  });

  it('fails without throwing when APNs cannot be reached, and says so in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const sender = apnsSender({ origin: 'http://127.0.0.1:1', topic: 't', tokens: tokens(), now: () => 0 });
      expect(await sender.send(TOKEN, notification)).toBe('failed');
      sender.close();
      expect(warn).toHaveBeenCalledWith('[push] could not reach APNs', { code: 'ECONNREFUSED' });
    } finally {
      warn.mockRestore();
    }
  });
});
