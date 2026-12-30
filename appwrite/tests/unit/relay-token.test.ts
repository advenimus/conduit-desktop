import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { ed25519SigningKey } from '../../src/api/push/keys.ts';
import { signRelayToken } from '../../src/api/relay-token.ts';
import { u, World } from './harness.ts';

const vector = JSON.parse(readFileSync(new URL('../../../relay/src/__vectors__/relay-token.json', import.meta.url), 'utf8')) as {
  private_key_pkcs8_base64: string;
  claims: { u: string; l: string; iat: number; exp: number; pairing_allowed: boolean; links: { id: string; host_id: string }[] };
  token: string;
  removed_claims: { links: [] };
  removed_token: string;
};

const ask = (id: string): ApiRequest => ({ kind: 'rpc', fn: 'relay_token', args: { p_id: id } });

async function link(w: World, name: string, owner: string, host: string, status: string, expiresInSeconds: number | null = null) {
  await w.insert('pairings', {
    id: u(`link:${name}`),
    user_id: u(owner),
    host_id: u(`host:${host}`),
    status,
    expires_at: expiresInSeconds === null ? null : new Date(w.clock + expiresInSeconds * 1000).toISOString(),
  });
}

/** The claims of a token the world's relay key signed; fails the test on a bad signature. */
function claimsOf(w: World, answer: unknown): Record<string, unknown> {
  const { token } = answer as { token: string };
  const [payload, sig] = token.split('.') as [string, string];
  expect(verify(null, Buffer.from(`conduit-relay-v1.${payload}`), createPublicKey(w.relayKey!), Buffer.from(sig, 'base64url'))).toBe(true);
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('the relay token the server signs', () => {
  it('is exactly the pinned vectors the relay checks', () => {
    const key = ed25519SigningKey(vector.private_key_pkcs8_base64)!;
    const c = vector.claims;
    const base = { userId: c.u, linkId: c.l, issuedAt: c.iat, expiresAt: c.exp, pairingAllowed: c.pairing_allowed };
    expect(signRelayToken({ ...base, links: c.links }, key)).toBe(vector.token);
    expect(signRelayToken({ ...base, links: [] }, key)).toBe(vector.removed_token);
  });
});

describe('relay_token: what the relay may connect for a signed-in user', () => {
  it('names the caller and the link, with the host while live, for five minutes, scoped to the relay', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await link(w, 'a', 'ann', 'mac', 'active');
    const answer = await w.ok('ann', ask(u('link:a')));
    const iat = Math.floor(w.clock / 1000);
    expect(claimsOf(w, answer)).toEqual({
      u: u('ann'), l: u('link:a'), scope: 'relay', iat, exp: iat + 300, pairing_allowed: true, links: [{ id: u('link:a'), host_id: u('host:mac') }],
    });
    expect((answer as { expires_at: string }).expires_at).toBe(new Date((iat + 300) * 1000).toISOString());
  });

  it('allows pairing on Pro and Team and refuses it on Free', async () => {
    const w = await World.create();
    for (const [who, tier] of [['free', 'free'], ['pro', 'pro'], ['team', 'team']] as const) {
      await w.mkUser(who, tier);
      await link(w, who, who, 'mac', 'active');
    }
    expect(claimsOf(w, await w.ok('free', ask(u('link:free'))))).toMatchObject({ pairing_allowed: false });
    expect(claimsOf(w, await w.ok('pro', ask(u('link:pro'))))).toMatchObject({ pairing_allowed: true });
    expect(claimsOf(w, await w.ok('team', ask(u('link:team'))))).toMatchObject({ pairing_allowed: true });
  });

  it('stops when a paid plan ends and allows again on renewal, keeping the pairing', async () => {
    const w = await World.create();
    await w.mkUser('pro', 'pro');
    await link(w, 'a', 'pro', 'mac', 'active');
    await w.setTier('pro', 'free');
    expect(claimsOf(w, await w.ok('pro', ask(u('link:a'))))).toMatchObject({ pairing_allowed: false, links: [{ id: u('link:a'), host_id: u('host:mac') }] });
    await w.setTier('pro', 'pro');
    expect(claimsOf(w, await w.ok('pro', ask(u('link:a'))))).toMatchObject({ pairing_allowed: true });
  });

  it('allows a team member whatever the tier row says, and refuses a tier without the key', async () => {
    const w = await World.create();
    await w.mkUser('owner', 'team');
    await w.mkUser('member', 'free');
    await w.mkTeam('acme', 'owner');
    await w.addMember('acme', 'member');
    await link(w, 'm', 'member', 'mac', 'active');
    expect(claimsOf(w, await w.ok('member', ask(u('link:m'))))).toMatchObject({ pairing_allowed: true });

    await w.mkUser('pro', 'pro');
    await link(w, 'p', 'pro', 'mac', 'active');
    const [pro] = await w.rows('tiers', [{ column: 'name', op: 'eq', value: 'pro' }]);
    const { pairing_enabled: _dropped, ...rest } = pro.features as Record<string, unknown>;
    await w.update('tiers', { features: rest }, [{ column: 'id', op: 'eq', value: pro.id }]);
    expect(claimsOf(w, await w.ok('pro', ask(u('link:p'))))).toMatchObject({ pairing_allowed: false });
    await w.update('tiers', { features: { ...rest, pairing_enabled: 'yes' } }, [{ column: 'id', op: 'eq', value: pro.id }]);
    expect(claimsOf(w, await w.ok('pro', ask(u('link:p'))))).toMatchObject({ pairing_allowed: false });
  });

  it('lists the link only while live: active, or pending with its code not expired', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await link(w, 'active', 'ann', 'mac', 'active');
    await link(w, 'pending', 'ann', 'mac', 'pending', 120);
    await link(w, 'stale', 'ann', 'mac', 'pending', -1);
    await link(w, 'removed', 'ann', 'mac', 'removed');
    const linksOf = async (name: string) => claimsOf(w, await w.ok('ann', ask(u(`link:${name}`)))).links;
    expect(await linksOf('active')).toEqual([{ id: u('link:active'), host_id: u('host:mac') }]);
    expect(await linksOf('pending')).toEqual([{ id: u('link:pending'), host_id: u('host:mac') }]);
    expect(await linksOf('stale')).toEqual([]);
    expect(await linksOf('removed')).toEqual([]);
  });

  it("gives no token for another user's pairing, an unknown one, or a malformed id", async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    await link(w, 'bobs', 'bob', 'mac', 'active');
    expect(await w.err('ann', ask(u('link:bobs')))).toMatch(/^P0002/);
    expect(await w.err('ann', ask(u('link:none')))).toMatch(/^P0002/);
    expect(await w.err('ann', ask('not-a-uuid'))).toMatch(/^22023/);
    expect(await w.err('ann', { kind: 'rpc', fn: 'relay_token', args: {} })).toMatch(/^22023/);
  });

  it('refuses a caller who is not signed in, and answers 55000 on a server without the relay key', async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await link(w, 'a', 'ann', 'mac', 'active');
    expect(await w.err('anon', ask(u('link:a')))).toMatch(/^28000/);
    w.relayKey = null;
    const r = await w.call('ann', ask(u('link:a')));
    expect([r.status, r.body.error?.code]).toEqual([503, '55000']);
  });

  it("lets a user read their own pairings but never another user's, and not write them directly", async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    await link(w, 'anns', 'ann', 'mac', 'active');
    await link(w, 'bobs', 'bob', 'mac', 'active');
    const seen = (await w.ok('ann', { kind: 'query', op: 'select', table: 'pairings' })) as { id: string }[];
    expect(seen.map((r) => r.id)).toEqual([u('link:anns')]);
    const insert = await w.call('ann', {
      kind: 'query', op: 'insert', table: 'pairings', rows: { id: u('link:new'), user_id: u('ann'), host_id: u('host:mac'), status: 'active' },
    });
    expect(insert.body.error?.code).toBe('42501');
    const revive = await w.call('bob', {
      kind: 'query', op: 'update', table: 'pairings', values: { status: 'active' }, filters: [{ column: 'id', op: 'eq', value: u('link:anns') }],
    });
    expect(revive.body.error?.code ?? 'no rows').toMatch(/^(42501|no rows)$/);
    expect((await w.row('pairings', { id: u('link:anns') }))?.user_id).toBe(u('ann'));
  });
});

describe("the host's own check of the pairing plan", () => {
  const PLAN: ApiRequest = { kind: 'rpc', fn: 'pairing_allowed', args: {} };

  it('answers whether the caller may be served by paired phones, as the relay decides, without listing links', async () => {
    const w = await World.create();
    await w.mkUser('free', 'free');
    await w.mkUser('pro', 'pro');
    await w.mkUser('team', 'team');
    await link(w, 'a', 'pro', 'mac', 'active');
    expect(await w.ok('free', PLAN)).toEqual({ allowed: false });
    expect(await w.ok('pro', PLAN)).toEqual({ allowed: true });
    expect(await w.ok('team', PLAN)).toEqual({ allowed: true });
  });

  it('says no once a paid plan ends and yes again on renewal', async () => {
    const w = await World.create();
    await w.mkUser('pro', 'pro');
    await w.setTier('pro', 'free');
    expect(await w.ok('pro', PLAN)).toEqual({ allowed: false });
    await w.setTier('pro', 'pro');
    expect(await w.ok('pro', PLAN)).toEqual({ allowed: true });
  });

  it('refuses a caller who is not signed in, and says no for one with no profile', async () => {
    const w = await World.create();
    expect(await w.err('anon', PLAN)).toMatch(/^28000/);
    expect(await w.ok('ghost', PLAN)).toEqual({ allowed: false });
  });
});
