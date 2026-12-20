import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { tableSpec } from '../../src/schema/tables.ts';
import { u, World } from './harness.ts';

const HOST = u('host:studio');
const OTHER_HOST = u('host:laptop');
const REQUEST = u('request:1');
const CHAT = u('chat:1');
const TOKEN = 'ab'.repeat(32);
const OTHER_TOKEN = 'cd'.repeat(32);
const DAY_MS = 86_400_000;

const rpc = (fn: string, args: Record<string, unknown>): ApiRequest => ({ kind: 'rpc', fn, args });
const register = (id: string, token: unknown = TOKEN, kinds: unknown = ['needs', 'replied', 'done']) =>
  rpc('pairing_push_register', { p_id: id, p_device_token: token, p_kinds: kinds });
const send = (args: Record<string, unknown>) => rpc('push_send', { p_host_id: HOST, ...args });

async function paired(w: World, who = 'ann', host = HOST): Promise<string> {
  const started = (await w.ok(who, rpc('pairing_start', { p_host_id: host, p_host_name: 'Studio Mac' }))) as { id: string };
  await w.ok(who, rpc('pairing_confirm', { p_id: started.id, p_remote_name: 'Phone' }));
  return started.id;
}

async function world() {
  const w = await World.create();
  await w.mkUser('ann', 'pro');
  await w.mkUser('bob', 'pro');
  return w;
}

const bodies = (w: World) => w.apns.sent.map((s) => s.notification.payload.aps.alert.body);

describe("a paired phone's push registration", () => {
  it('abandons a registration when the pairing is removed before it commits', async () => {
    const w = await world();
    const id = await paired(w);
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
      await w.ok('ann', rpc('pairing_remove', { p_id: id }));
      await commit(writes, guards);
    });
    const result = await w.call('ann', register(id));
    expect(result.body.error?.code).toBe('P0002');
    expect(await w.rows('pairing_push')).toEqual([]);
  });

  it('keeps the device token and kinds for that pairing only, out of every client read', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    expect(await w.row('pairing_push', { pairing_id: id })).toMatchObject({ user_id: u('ann'), host_id: HOST, device_token: TOKEN, kinds: 'needs,replied,done' });
    expect(await w.ok('ann', { kind: 'query', op: 'select', table: 'pairing_push', filters: [] })).toEqual([]);
    expect(await w.err('ann', { kind: 'query', op: 'insert', table: 'pairing_push', rows: { pairing_id: id, user_id: u('ann'), host_id: HOST, device_token: TOKEN, kinds: 'needs' } })).toMatch(/^42501/);
  });

  it('hands back a lookup credential for that pairing, good for 30 days, signed by the server key', async () => {
    const w = await world();
    const key = generateKeyPairSync('ed25519');
    w.apns.lookupKey = key.privateKey;
    const id = await paired(w);
    const out = (await w.ok('ann', register(id))) as { lookup: { credential: string; expires_at: string } };
    const [payload, sig] = out.lookup.credential.split('.') as [string, string];
    expect(verify(null, Buffer.from(`conduit-lookup-v1.${payload}`), key.publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    expect(claims).toEqual({ u: u('ann'), h: HOST, l: id, exp: Math.floor((w.clock + 30 * DAY_MS) / 1000) });
    expect(out.lookup.expires_at).toBe(new Date(claims.exp * 1000).toISOString());
  });

  it('hands back no credential while the server has no signing key', async () => {
    const w = await world();
    const id = await paired(w);
    expect(await w.ok('ann', register(id))).toEqual({ lookup: null });
  });

  it("refuses another user's pairing, a pending or removed one, and a caller not signed in", async () => {
    const w = await world();
    const id = await paired(w);
    expect(await w.err('bob', register(id))).toMatch(/^P0002/);
    expect(await w.err('ann', register(u('pairing:none')))).toMatch(/^P0002/);
    expect(await w.err('ann', rpc('pairing_push_register', { p_id: 7, p_device_token: TOKEN, p_kinds: ['needs'] }))).toMatch(/^P0002/);
    expect(await w.err('ann', rpc('pairing_push_register', { p_device_token: TOKEN, p_kinds: ['needs'] }))).toMatch(/^P0002/);
    expect(await w.err('anon', register(id))).toMatch(/^28000/);
    const pending = (await w.ok('ann', rpc('pairing_start', { p_host_id: OTHER_HOST, p_host_name: 'Laptop' }))) as { id: string };
    expect(await w.err('ann', register(pending.id))).toMatch(/^P0002/);
    await w.ok('ann', rpc('pairing_remove', { p_id: id }));
    expect(await w.err('ann', register(id))).toMatch(/^P0002/);
    expect(await w.rows('pairing_push')).toEqual([]);
  });

  it('refuses a token that is not hex and kinds it does not know', async () => {
    const w = await world();
    const id = await paired(w);
    for (const token of ['xyz', 'ab', 'ab'.repeat(101), 'a'.repeat(65), 7, '']) expect(await w.err('ann', register(id, token))).toMatch(/^22023/);
    for (const kinds of [['needs', 'later'], 'needs', [7], null]) expect(await w.err('ann', register(id, TOKEN, kinds))).toMatch(/^22023/);
    expect(await w.rows('pairing_push')).toEqual([]);
  });

  it('takes a new token or kinds in place, and forgets the token when the phone turns notifications off', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    await w.ok('ann', register(id, OTHER_TOKEN.toUpperCase(), ['done', 'needs', 'done']));
    expect(await w.row('pairing_push', { pairing_id: id })).toMatchObject({ device_token: OTHER_TOKEN, kinds: 'needs,done' });
    await w.ok('ann', register(id, null, []));
    expect(await w.rows('pairing_push')).toEqual([]);
    expect(await w.ok('ann', register(id, null, []))).toEqual({ lookup: null });
  });

  it('belongs to one account: registering a token takes it from every other account, and leaves the caller own pairings alone', async () => {
    const w = await world();
    const annOne = await paired(w);
    const annTwo = await paired(w, 'ann', OTHER_HOST);
    const bobs = await paired(w, 'bob');
    await w.ok('ann', register(annOne));
    await w.ok('ann', register(annTwo));
    expect(await w.rows('pairing_push')).toHaveLength(2);
    await w.ok('bob', register(bobs));
    expect((await w.rows('pairing_push')).map((r) => [r.pairing_id, r.user_id])).toEqual([[bobs, u('bob')]]);
    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 0 });
    expect(await w.ok('bob', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 1 });
    expect(w.apns.sent.map((s) => s.token)).toEqual([TOKEN]);
  });

  it('keeps the same account\'s other pairings on the same token, and other accounts\' other tokens', async () => {
    const w = await world();
    const annOne = await paired(w);
    const annTwo = await paired(w, 'ann', OTHER_HOST);
    const bobs = await paired(w, 'bob');
    await w.ok('bob', register(bobs, OTHER_TOKEN));
    await w.ok('ann', register(annOne));
    await w.ok('ann', register(annTwo));
    expect((await w.rows('pairing_push')).map((r) => r.pairing_id).sort()).toEqual([annOne, annTwo, bobs].sort());
    await w.ok('ann', register(annOne, null, []));
    expect((await w.rows('pairing_push')).map((r) => r.pairing_id).sort()).toEqual([annTwo, bobs].sort());
  });

  it('is dropped when the pairing is removed', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    await w.ok('ann', rpc('pairing_remove', { p_id: id }));
    expect(await w.rows('pairing_push')).toEqual([]);
  });
});

describe('a host sending a push', () => {
  it('reports only failed pairings and retries without alerting an already reached phone again', async () => {
    const w = await world();
    const reached = await paired(w);
    const failed = await paired(w);
    await w.ok('ann', register(reached, TOKEN));
    await w.ok('ann', register(failed, OTHER_TOKEN));
    w.apns.deliveries.set(OTHER_TOKEN, 'failed');
    const event = { p_kind: 'needs', p_request_id: REQUEST };
    const result = await w.call('ann', send(event));
    expect(result).toMatchObject({ status: 503, body: { error: { code: '55000', details: JSON.stringify([failed]) } } });
    w.apns.deliveries.clear();
    expect(await w.ok('ann', send({ ...event, p_pairing_ids: [failed] }))).toEqual({ devices: 1 });
    expect(w.apns.sent.map((s) => s.token)).toEqual([TOKEN, OTHER_TOKEN, OTHER_TOKEN]);
    expect(await w.ok('ann', send({ ...event, p_pairing_ids: [] }))).toEqual({ devices: 0 });
    expect(await w.err('ann', send({ ...event, p_pairing_ids: ['bad'] }))).toMatch(/^22023/);
  });

  it("reaches each of the caller's phones paired to that host that want it, with only the fixed text", async () => {
    const w = await world();
    const one = await paired(w);
    const two = await paired(w);
    const elsewhere = await paired(w, 'ann', OTHER_HOST);
    const bobs = await paired(w, 'bob');
    await w.ok('ann', register(one, TOKEN));
    await w.ok('ann', register(two, OTHER_TOKEN, ['replied']));
    await w.ok('ann', register(elsewhere, 'ef'.repeat(32)));
    await w.ok('bob', register(bobs, '12'.repeat(32)));

    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 1 });
    expect(w.apns.sent.map((s) => s.token)).toEqual([TOKEN]);
    expect(w.apns.sent[0]!.notification.headers['apns-expiration']).toBe(String(Math.floor(w.clock / 1000) + 86_400));
    expect(w.apns.sent[0]!.notification.payload.conduit).toEqual({ v: 1, k: 'needs', h: HOST, r: REQUEST });
    expect(await w.ok('ann', send({ p_kind: 'replied', p_chat_id: CHAT }))).toEqual({ devices: 2 });
    expect(await w.ok('ann', send({ p_kind: 'done', p_chat_id: CHAT }))).toEqual({ devices: 1 });
    expect(bodies(w)).toEqual(['Your agent needs you', 'Your agent replied', 'Your agent replied', 'Your agent is done']);
    expect(w.apns.closed).toBe(w.apns.opened);
  });

  it("carries the host's count of waiting questions for the app icon, from 0 to a small bound", async () => {
    const w = await world();
    await w.ok('ann', register(await paired(w), TOKEN));
    await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST, p_badge: 2 }));
    await w.ok('ann', send({ p_kind: 'answered', p_request_id: REQUEST, p_badge: 0 }));
    await w.ok('ann', send({ p_kind: 'replied', p_chat_id: CHAT, p_badge: 999 }));
    await w.ok('ann', send({ p_kind: 'done', p_chat_id: CHAT }));
    expect(w.apns.sent.map((s) => s.notification.payload.aps.badge)).toEqual([2, 0, 999, undefined]);
    for (const badge of [-1, 1000, 1.5, '2', null, Number.NaN, true]) {
      expect(await w.err('ann', send({ p_kind: 'needs', p_request_id: REQUEST, p_badge: badge }))).toMatch(/^22023/);
    }
    expect(w.apns.sent).toHaveLength(4);
  });

  it('tells an answered question only to the phones that were told it waited', async () => {
    const w = await world();
    const wants = await paired(w);
    const quiet = await paired(w);
    await w.ok('ann', register(wants, TOKEN, ['needs']));
    await w.ok('ann', register(quiet, OTHER_TOKEN, ['done']));
    expect(await w.ok('ann', send({ p_kind: 'answered', p_request_id: REQUEST }))).toEqual({ devices: 1 });
    expect(w.apns.sent.map((s) => [s.token, s.notification.payload.conduit.k])).toEqual([[TOKEN, 'answered']]);
  });

  it('drops a device token APNs no longer takes', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    w.apns.deliveries.set(TOKEN, 'gone');
    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 0 });
    expect(await w.rows('pairing_push')).toEqual([]);
  });

  it("never drops a token the phone registered while APNs was refusing the one before", async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    w.apns.deliveries.set(TOKEN, 'gone');
    w.apns.duringSend = async () => {
      w.apns.duringSend = null;
      await w.ok('ann', register(id, OTHER_TOKEN));
    };
    await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }));
    expect((await w.rows('pairing_push')).map((r) => r.device_token)).toEqual([OTHER_TOKEN]);
  });

  it('keeps a token replaced during cleanup without replaying already sent notifications', async () => {
    const w = await world();
    const first = await paired(w);
    const second = await paired(w);
    await w.ok('ann', register(first, TOKEN));
    await w.ok('ann', register(second, OTHER_TOKEN));
    const replacement = 'ef'.repeat(32);
    w.apns.deliveries.set(OTHER_TOKEN, 'gone');
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementationOnce(commit).mockImplementationOnce(async (writes, guards) => {
      await w.ok('ann', register(second, replacement));
      await commit(writes, guards);
    });
    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 1 });
    expect(w.apns.sent.map((s) => s.token)).toEqual([TOKEN, OTHER_TOKEN]);
    expect(await w.row('pairing_push', { pairing_id: second })).toMatchObject({ device_token: replacement });
  });

  it('reports a transient APNs failure after commit and keeps the token for retry', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    w.apns.deliveries.set(TOKEN, 'failed');
    const request = send({ p_kind: 'needs', p_request_id: REQUEST });
    const before = w.store.commits;
    expect(await w.call('ann', request)).toMatchObject({ status: 503, body: { error: { code: '55000' } } });
    expect(w.store.commits).toBe(before + 1);
    expect(await w.rows('pairing_push')).toHaveLength(1);
    w.apns.deliveries.clear();
    expect(await w.ok('ann', request)).toEqual({ devices: 1 });
  });

  it('sends nothing for a removed pairing, or without APNs set up', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    w.apns.configured = false;
    expect(await w.err('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toMatch(/^55000/);
    expect(w.apns.sent).toEqual([]);
    w.apns.configured = true;
    await w.update('pairings', { status: 'removed' }, [{ column: 'id', op: 'eq', value: id }]);
    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 0 });
    expect(w.apns.sent).toEqual([]);
    expect(w.apns.opened).toBe(0);
  });

  it('sends nothing for a push row whose pairing is gone', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    await w.store.commit([{ kind: 'delete', spec: tableSpec('pairings'), rowId: id, row: null }], new Map());
    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 0 });
  });

  it('refuses a plan without pairing, a caller not signed in, and anything but a known kind with its id', async () => {
    const w = await world();
    await w.mkUser('free', 'free');
    expect(await w.err('free', send({ p_kind: 'needs', p_request_id: REQUEST }))).toMatch(/^42501/);
    expect(await w.err('anon', send({ p_kind: 'needs', p_request_id: REQUEST }))).toMatch(/^28000/);
    for (const args of [
      { p_kind: 'hello', p_request_id: REQUEST },
      { p_kind: 'needs' },
      { p_kind: 'needs', p_chat_id: CHAT },
      { p_kind: 'answered', p_request_id: 'x' },
      { p_kind: 'replied', p_request_id: REQUEST },
      { p_kind: 'done', p_chat_id: CHAT.toUpperCase() },
      { p_kind: 'needs', p_request_id: REQUEST, p_host_id: 'not-a-host' },
      { p_kind: 'needs', p_request_id: [REQUEST] },
      { p_kind: 'needs', p_request_id: REQUEST, p_chat_id: CHAT },
      { p_kind: 'done', p_chat_id: CHAT, p_request_id: REQUEST },
      { p_kind: 'hello', p_chat_id: CHAT },
    ]) {
      expect(await w.err('ann', send(args))).toMatch(/^22023/);
    }
    expect(w.apns.sent).toEqual([]);
  });

  it('refuses past a burst of pushes a minute for one account', async () => {
    const w = await world();
    const id = await paired(w);
    await w.ok('ann', register(id));
    for (let i = 0; i < 60; i++) await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }));
    expect(await w.err('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toMatch(/^54000/);
    expect(w.apns.sent).toHaveLength(60);
    const bobs = await paired(w, 'bob');
    await w.ok('bob', register(bobs, OTHER_TOKEN));
    expect(await w.ok('bob', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 1 });
    w.clock += 60_000;
    expect(await w.ok('ann', send({ p_kind: 'needs', p_request_id: REQUEST }))).toEqual({ devices: 1 });
  });
});
