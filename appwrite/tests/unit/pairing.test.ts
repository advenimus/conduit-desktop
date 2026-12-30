import { describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';

const HOST = u('host:studio');
const OTHER_HOST = u('host:laptop');
const LIFETIME_MS = 5 * 60_000;

const start = (host = HOST, name: unknown = 'Studio Mac'): ApiRequest => ({ kind: 'rpc', fn: 'pairing_start', args: { p_host_id: host, p_host_name: name } });
const confirm = (id: string, remote: unknown = "Sam's iPhone"): ApiRequest => ({ kind: 'rpc', fn: 'pairing_confirm', args: { p_id: id, p_remote_name: remote } });
const cancel = (id: string): ApiRequest => ({ kind: 'rpc', fn: 'pairing_cancel', args: { p_id: id } });
/** The links a relay token for `id` lists as live: that pairing with its host, or none. */
async function routed(w: World, who: string, id: string): Promise<unknown> {
  const { token } = (await w.ok(who, { kind: 'rpc', fn: 'relay_token', args: { p_id: id } })) as { token: string };
  return (JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8')) as { links: unknown }).links;
}

interface Started {
  id: string;
  host_id: string;
  expires_at: string;
  server_now: string;
}

describe('starting a pairing at a host', () => {
  it('creates a pending pairing for the caller only, lapsing a few minutes after the server time', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const started = (await w.ok('ann', start())) as Started;
    expect(started.host_id).toBe(HOST);
    expect(started.server_now).toBe(w.nowIso);
    expect(Date.parse(started.expires_at) - w.clock).toBe(LIFETIME_MS);
    const row = await w.row('pairings', { id: started.id });
    expect(row).toMatchObject({ user_id: u('ann'), host_id: HOST, host_name: 'Studio Mac', status: 'pending', remote_name: null });
    expect(await routed(w, 'ann', started.id)).toEqual([{ id: started.id, host_id: HOST }]);
  });

  it('takes no user id, expiry or status from the caller', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    const req: ApiRequest = {
      kind: 'rpc',
      fn: 'pairing_start',
      args: { p_host_id: HOST, p_host_name: 'Mac', p_user_id: u('bob'), p_expires_at: '2099-01-01T00:00:00Z', p_status: 'active' },
    };
    const started = (await w.ok('ann', req)) as Started;
    expect(await w.row('pairings', { id: started.id })).toMatchObject({ user_id: u('ann'), status: 'pending', expires_at: started.expires_at });
  });

  it('ends the earlier code still showing on the same host, and leaves other hosts and paired phones alone', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const first = (await w.ok('ann', start())) as Started;
    const elsewhere = (await w.ok('ann', start(OTHER_HOST))) as Started;
    const paired = (await w.ok('ann', start())) as Started;
    await w.ok('ann', confirm(paired.id));
    const again = (await w.ok('ann', start())) as Started;
    expect((await w.row('pairings', { id: first.id }))?.status).toBe('removed');
    expect((await w.row('pairings', { id: elsewhere.id }))?.status).toBe('pending');
    expect((await w.row('pairings', { id: paired.id }))?.status).toBe('active');
    expect((await w.row('pairings', { id: again.id }))?.status).toBe('pending');
  });

  it('refuses more than a few codes showing at once across hosts, and counts lapsed ones out', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    for (let i = 0; i < 5; i++) await w.ok('ann', start(u(`host:${i}`)));
    expect(await w.err('ann', start(u('host:5')))).toMatch(/^54000/);
    expect(await w.ok('ann', start(u('host:0')))).toMatchObject({ host_id: u('host:0') });
    w.clock += LIFETIME_MS;
    expect(await w.ok('ann', start(u('host:5')))).toMatchObject({ host_id: u('host:5') });
  });

  it('refuses a plan without pairing, a caller not signed in, and a bad host id or name', async () => {
    const w = await World.create();
    await w.mkUser('free', 'free');
    await w.mkUser('ann', 'pro');
    expect(await w.err('free', start())).toMatch(/^42501.*Pro and Team/);
    expect(await w.err('anon', start())).toMatch(/^28000/);
    expect(await w.err('ann', start('not-a-uuid'))).toMatch(/^22023/);
    expect(await w.err('ann', start(HOST, 7))).toMatch(/^22023/);
    expect(await w.err('ann', start(HOST, '   '))).toMatch(/^22023/);
    expect(await w.rows('pairings')).toEqual([]);
  });

  it('keeps a host name to one plain line of at most 100 characters', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const started = (await w.ok('ann', start(HOST, `  Mac\n${'x'.repeat(200)}`))) as Started;
    const name = (await w.row('pairings', { id: started.id }))?.host_name as string;
    expect(name.startsWith('Mac x')).toBe(true);
    expect(name).toHaveLength(100);
  });
});

describe('confirming a pairing once both sides showed the same code', () => {
  it.each(['pairing_remove', 'pairing_cancel', 'pairing_start'])('never reactivates a code ended by %s while confirmation was in flight', async (fn) => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const { id } = (await w.ok('ann', start())) as Started;
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
      await w.ok('ann', fn === 'pairing_start' ? start() : { kind: 'rpc', fn, args: { p_id: id } });
      await commit(writes, guards);
    });
    expect(await w.err('ann', confirm(id))).toMatch(/^P0002/);
    expect(await w.row('pairings', { id })).toMatchObject({ status: 'removed' });
    expect(await routed(w, 'ann', id)).toEqual([]);
  });

  it('turns the pending pairing active with the phone name, for the same account only', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    const started = (await w.ok('ann', start())) as Started;
    expect(await w.err('bob', confirm(started.id))).toMatch(/^P0002/);
    expect((await w.row('pairings', { id: started.id }))?.status).toBe('pending');
    expect(await w.ok('ann', confirm(started.id))).toEqual({ id: started.id, status: 'active' });
    expect(await w.row('pairings', { id: started.id })).toMatchObject({ status: 'active', remote_name: "Sam's iPhone" });
  });

  it('is refused once the code has expired, and the pairing stays unpaired', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const started = (await w.ok('ann', start())) as Started;
    w.clock += LIFETIME_MS + 1;
    expect(await w.err('ann', confirm(started.id))).toMatch(/^P0001.*expired/);
    expect((await w.row('pairings', { id: started.id }))?.status).toBe('pending');
    expect(await routed(w, 'ann', started.id)).toEqual([]);
  });

  it('works up to the moment the code lapses', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const started = (await w.ok('ann', start())) as Started;
    w.clock += LIFETIME_MS - 1;
    expect(await w.ok('ann', confirm(started.id))).toMatchObject({ status: 'active' });
  });

  it('is refused for a pairing already active or ended', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const done = (await w.ok('ann', start())) as Started;
    await w.ok('ann', confirm(done.id));
    expect(await w.err('ann', confirm(done.id))).toMatch(/^P0002/);
    const ended = (await w.ok('ann', start(OTHER_HOST))) as Started;
    await w.ok('ann', cancel(ended.id));
    expect(await w.err('ann', confirm(ended.id))).toMatch(/^P0002/);
    expect(await w.err('ann', confirm('nope'))).toMatch(/^P0002/);
  });

  it('keeps a phone name to one plain line, or none', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const a = (await w.ok('ann', start())) as Started;
    await w.ok('ann', confirm(a.id, null));
    expect((await w.row('pairings', { id: a.id }))?.remote_name).toBeNull();
    const b = (await w.ok('ann', start(OTHER_HOST))) as Started;
    expect(await w.err('ann', confirm(b.id, 5))).toMatch(/^22023/);
  });
});

describe('cancelling a pairing that was not confirmed', () => {
  it("ends the caller's pending pairing, and leaves another user's and an active one as they were", async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    const anns = (await w.ok('ann', start())) as Started;
    const bobs = (await w.ok('bob', start())) as Started;
    const active = (await w.ok('ann', start(OTHER_HOST))) as Started;
    await w.ok('ann', confirm(active.id));
    expect(await w.ok('ann', cancel(anns.id))).toEqual({ id: anns.id, status: 'removed' });
    expect(await w.err('ann', cancel(bobs.id))).toMatch(/^P0002/);
    expect(await w.err('ann', cancel(active.id))).toMatch(/^P0002/);
    expect((await w.row('pairings', { id: bobs.id }))?.status).toBe('pending');
    expect((await w.row('pairings', { id: active.id }))?.status).toBe('active');
  });
});

describe('a paired phone and device slots', () => {
  it('takes no device slot: with one slot left, a desktop still opens its vault after phones are paired', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const pro = (await w.rows('tiers', [{ column: 'name', op: 'eq', value: 'pro' }]))[0]!;
    await w.update('tiers', { features: { ...(pro.features as object), account_max_active_devices: 2 } }, [{ column: 'name', op: 'eq', value: 'pro' }]);
    expect((await w.acq('ann', 'V1', 'mac')).granted).toBe(true);
    for (const host of [HOST, OTHER_HOST]) {
      const started = (await w.ok('ann', start(host))) as Started;
      await w.ok('ann', confirm(started.id));
    }
    const second = await w.acq('ann', 'V2', 'laptop');
    expect(second).toMatchObject({ granted: true, device_cap: 2 });
    expect(await w.hb('ann', 'V1', 'mac')).toMatchObject({ status: 'ok' });
  });
});

const remove = (id: string, from: unknown = 'Studio Mac'): ApiRequest => ({ kind: 'rpc', fn: 'pairing_remove', args: { p_id: id, p_device_name: from } });
const touch = (id: string): ApiRequest => ({ kind: 'rpc', fn: 'pairing_touch', args: { p_id: id } });
const HOUR_MS = 60 * 60_000;

async function paired(w: World, who: string, host = HOST): Promise<string> {
  const started = (await w.ok(who, start(host))) as Started;
  await w.ok(who, confirm(started.id));
  return started.id;
}

describe('removing a paired phone', () => {
  it('ends the pairing for the same account at once, notes when and from which device, and the relay no longer routes it', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const id = await paired(w, 'ann');
    const kept = await paired(w, 'ann', OTHER_HOST);
    expect(await w.ok('ann', remove(id, 'Work Laptop'))).toEqual({ id, status: 'removed' });
    expect(await w.row('pairings', { id })).toMatchObject({ status: 'removed', removed_at: w.nowIso, removed_from: 'Work Laptop' });
    expect(await routed(w, 'ann', id)).toEqual([]);
    expect(await routed(w, 'ann', kept)).toEqual([{ id: kept, host_id: OTHER_HOST }]);
  });

  it("refuses another account's pairing and leaves it routable", async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    const id = await paired(w, 'ann');
    expect(await w.err('bob', remove(id))).toMatch(/^P0002/);
    expect(await w.err('anon', remove(id))).toMatch(/^28000/);
    expect(await w.err('ann', remove('nope'))).toMatch(/^P0002/);
    expect((await w.row('pairings', { id }))?.status).toBe('active');
    expect(await routed(w, 'ann', id)).toMatchObject([{ id }]);
  });

  it('works after the plan lapsed, ends a code still showing, and a second removal keeps the first record', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const id = await paired(w, 'ann');
    const showing = (await w.ok('ann', start(OTHER_HOST))) as Started;
    await w.setTier('ann', 'free');
    expect(await w.ok('ann', remove(id, 'Studio Mac'))).toEqual({ id, status: 'removed' });
    expect(await w.ok('ann', remove(showing.id))).toEqual({ id: showing.id, status: 'removed' });
    const first = await w.row('pairings', { id });
    w.clock += 60_000;
    expect(await w.ok('ann', remove(id, 'Other Mac'))).toEqual({ id, status: 'removed' });
    expect(await w.row('pairings', { id })).toMatchObject({ removed_at: first?.removed_at, removed_from: 'Studio Mac' });
  });

  it('keeps the device name to one plain line, or none, and refuses a name that is not text', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const a = await paired(w, 'ann');
    await w.ok('ann', remove(a, `  Mac\n${'y'.repeat(200)}`));
    expect(((await w.row('pairings', { id: a }))?.removed_from as string).length).toBe(100);
    const b = await paired(w, 'ann', OTHER_HOST);
    expect(await w.err('ann', remove(b, 7))).toMatch(/^22023/);
    expect((await w.row('pairings', { id: b }))?.status).toBe('active');
    await w.ok('ann', remove(b, null));
    expect(await w.row('pairings', { id: b })).toMatchObject({ status: 'removed', removed_from: null });
  });
});

describe('when a paired phone was last used', () => {
  it('starts unset, is noted on first use, and is written at most once an hour', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    const id = await paired(w, 'ann');
    expect((await w.row('pairings', { id }))?.last_used_at).toBeNull();
    const first = w.nowIso;
    expect(await w.ok('ann', touch(id))).toEqual({ id, last_used_at: first });
    w.clock += HOUR_MS - 1;
    expect(await w.ok('ann', touch(id))).toEqual({ id, last_used_at: first });
    expect((await w.row('pairings', { id }))?.last_used_at).toBe(first);
    w.clock += 1;
    expect(await w.ok('ann', touch(id))).toEqual({ id, last_used_at: w.nowIso });
    expect((await w.row('pairings', { id }))?.last_used_at).toBe(w.nowIso);
  });

  it("is refused for another account's pairing, one not yet confirmed, and a removed one", async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    const id = await paired(w, 'ann');
    const pending = (await w.ok('ann', start(OTHER_HOST))) as Started;
    expect(await w.err('bob', touch(id))).toMatch(/^P0002/);
    expect(await w.err('ann', touch(pending.id))).toMatch(/^P0002/);
    await w.ok('ann', remove(id));
    expect(await w.err('ann', touch(id))).toMatch(/^P0002/);
    expect((await w.row('pairings', { id }))?.last_used_at).toBeNull();
  });
});
