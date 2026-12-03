// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createRemotes, type RemotesDeps } from '../remotes.js';

const HERE = '0b6f1c1e-6d0a-4a59-9d55-0a4f3c2b1a90';
const THERE = '7d1f6a62-2b0c-4b8e-9f3a-5c2d1e0f9a8b';

const row = (id: string, host: string, extra: Record<string, unknown> = {}) => ({
  id,
  host_id: host,
  host_name: host === HERE ? 'Studio Mac' : 'Work Laptop',
  remote_name: `Phone ${id}`,
  status: 'active',
  created_at: '2026-11-01T10:00:00.000Z',
  last_used_at: null,
  ...extra,
});

function remotes(over: Partial<RemotesDeps> = {}) {
  const calls: unknown[] = [];
  const deps: RemotesDeps = {
    account: () => 'user-a',
    hostId: async () => HERE,
    deviceName: () => 'Studio Mac',
    rows: async () => ({
      data: [
        row('p1', THERE, { last_used_at: '2026-12-02T09:00:00.000Z' }),
        row('p2', HERE),
        row('p3', HERE, { last_used_at: '2026-12-03T08:00:00.000Z' }),
      ],
      error: null,
    }),
    rpc: async (fn, args) => (calls.push(['rpc', fn, args]), { data: { status: 'removed' }, error: null }),
    revoke: async (id) => (calls.push(['revoke', id]), 204),
    afterRemove: async (id) => void calls.push(['after', id]),
    ...over,
  };
  return { r: createRemotes(deps), calls };
}

describe('the list of paired phones', () => {
  it("lists every phone of the account with when it was last used, this computer's first and most recently used first", async () => {
    const { r } = remotes();
    expect(await r.list()).toEqual({
      remotes: [
        { id: 'p3', hostId: HERE, hostName: 'Studio Mac', remoteName: 'Phone p3', pairedAt: Date.parse('2026-11-01T10:00:00.000Z'), lastUsedAt: Date.parse('2026-12-03T08:00:00.000Z'), thisHost: true },
        { id: 'p2', hostId: HERE, hostName: 'Studio Mac', remoteName: 'Phone p2', pairedAt: Date.parse('2026-11-01T10:00:00.000Z'), lastUsedAt: null, thisHost: true },
        { id: 'p1', hostId: THERE, hostName: 'Work Laptop', remoteName: 'Phone p1', pairedAt: Date.parse('2026-11-01T10:00:00.000Z'), lastUsedAt: Date.parse('2026-12-02T09:00:00.000Z'), thisHost: false },
      ],
    });
  });

  it('leaves out rows that are not active or not shaped like a pairing', async () => {
    const { r } = remotes({
      rows: async () => ({
        data: [row('p1', HERE, { status: 'removed' }), row('p2', HERE, { status: 'pending' }), { id: 5 }, null, row('p3', HERE, { remote_name: 7 }), row('p4', HERE, { remote_name: null, host_name: null })],
        error: null,
      }),
    });
    expect((await r.list()).remotes.map((x) => [x.id, x.remoteName, x.hostName])).toEqual([['p4', null, null]]);
  });

  it('says plainly when signed out or when the list cannot be read', async () => {
    await expect(remotes({ account: () => null }).r.list()).rejects.toThrow('Sign in to see your paired phones.');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(remotes({ rows: async () => ({ data: null, error: { code: '500', message: 'secret detail' } }) }).r.list()).rejects.toThrow(
      "Couldn't load your paired phones. Check your connection and try again.",
    );
    await expect(remotes({ rows: async () => Promise.reject(new TypeError('fetch failed')) }).r.list()).rejects.toThrow("Couldn't load your paired phones.");
    expect(warn).toHaveBeenCalledWith('[remote] could not list paired phones', { code: '500' });
    expect(warn).toHaveBeenCalledWith('[remote] could not list paired phones', { code: 'TypeError' });
    warn.mockRestore();
  });
});

describe('removing a paired phone', () => {
  it('removes it on the server naming this device, then has the relay cut it, then drops it here', async () => {
    const { r, calls } = remotes();
    await r.remove('p1');
    expect(calls).toEqual([
      ['rpc', 'pairing_remove', { p_id: 'p1', p_device_name: 'Studio Mac' }],
      ['revoke', 'p1'],
      ['after', 'p1'],
    ]);
  });

  it('stops when the server refuses, and the relay is not asked', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { r, calls } = remotes({ rpc: async () => ({ data: null, error: { code: 'P0002', message: 'no such pairing' } }) });
    await expect(r.remove('p1')).rejects.toThrow("Couldn't remove the phone. Check your connection and try again.");
    expect(calls).toEqual([]);
    const unreachable = remotes({ rpc: async () => Promise.reject(new TypeError('fetch failed')) });
    await expect(unreachable.r.remove('p1')).rejects.toThrow("Couldn't remove the phone.");
    expect(unreachable.calls).toEqual([]);
    await expect(remotes({ account: () => null }).r.remove('p1')).rejects.toThrow('Sign in to remove a paired phone.');
    warn.mockRestore();
  });

  it('still finishes when the relay cannot be reached or does not cut it, saying only the kind of failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = remotes({ revoke: async () => Promise.reject(new TypeError('fetch failed')) });
    await down.r.remove('p1');
    expect(down.calls.at(-1)).toEqual(['after', 'p1']);
    const kept = remotes({ revoke: async () => 409 });
    await kept.r.remove('p1');
    expect(kept.calls.at(-1)).toEqual(['after', 'p1']);
    expect(warn).toHaveBeenCalledWith('[remote] the relay did not cut a removed phone at once', { status: 'TypeError' });
    expect(warn).toHaveBeenCalledWith('[remote] the relay did not cut a removed phone at once', { status: 409 });
    warn.mockRestore();
  });
});
