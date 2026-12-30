import { describe, expect, it, vi } from 'vitest';
import { checkDeletionQueue, reportPushFailure } from '../../src/runtime/operations.ts';
import { probeRelay } from '../../scripts/lib/relay-probe.ts';

const now = Date.parse('2026-12-18T00:00:00Z');
const row = (days: number) => ({ user_id: 'private-id', created_at: new Date(now - days * 86_400_000).toISOString() });

describe('service alerts', () => {
  it('reports queue age without disclosing who requested deletion', async () => {
    const warn = vi.fn();
    const list = vi.fn(async () => [row(1), row(25)]);
    expect(await checkDeletionQueue({ list }, now, warn)).toBe(2);
    expect(warn).toHaveBeenCalledWith({ event: 'deletion-queue', pending: 2, oldestDays: 25, dueSoon: 1 });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-id');
  });
  it('reports broken reads and malformed timestamps without disclosing row data or stopping maintenance', async () => {
    const warn = vi.fn();
    for (const list of [async () => { throw Error('secret'); }, async () => [{created_at:'invalid'}]]) {
      expect(await checkDeletionQueue({ list }, now, warn)).toBe(-1);
    }
    expect(warn.mock.calls).toEqual([[{ event: 'deletion-queue-check-failed' }], [{ event: 'deletion-queue-check-failed' }]]);
    expect(await checkDeletionQueue({ list: async () => [] }, now, warn)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it('distinguishes missing push configuration from delivery failure without logging the request', () => {
    const warn = vi.fn();
    reportPushFailure(true, warn);
    reportPushFailure(false, warn);
    expect(warn.mock.calls).toEqual([[{ event: 'push-delivery-failed' }], [{ event: 'push-not-configured' }]]);
  });
  it('checks the public readiness contract, including privacy and caching', async () => {
    const mock = (status: number, body: unknown, cache = 'no-store') => async () => Response.json(body, {status, headers:{'cache-control':cache}});
    const url = 'http://127.0.0.1:8080/v1/relay/health';
    await expect(probeRelay(url, mock(200, {status:'ok'}))).resolves.toBeUndefined();
    await expect(probeRelay(url, mock(200, {status:'ok', links:0}))).rejects.toThrow(/contract/);
    await expect(probeRelay(url, mock(200, {status:'ok'},'public'))).rejects.toThrow(/contract/);
    await expect(probeRelay(url, mock(429, {}))).rejects.toThrow(/throttled/);
    await expect(probeRelay(url, mock(503, {}))).rejects.toThrow(/unavailable/);
    await expect(probeRelay('http://remote.example/v1/relay/health', mock(200, {status:'ok'}))).rejects.toThrow(/HTTPS/);
  });
});
