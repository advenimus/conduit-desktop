import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';

const ASK: ApiRequest = { kind: 'rpc', fn: 'relay_access', args: {} };

async function link(w: World, name: string, owner: string, host: string, status: string, expiresInSeconds: number | null = null) {
  await w.insert('pairings', {
    id: u(`link:${name}`),
    user_id: u(owner),
    host_id: u(`host:${host}`),
    status,
    expires_at: expiresInSeconds === null ? null : new Date(w.clock + expiresInSeconds * 1000).toISOString(),
  });
}

describe('what the relay may connect for a signed-in user', () => {
  it('allows pairing on Pro and Team and refuses it on Free', async () => {
    const w = await World.create();
    await w.mkUser('free', 'free');
    await w.mkUser('pro', 'pro');
    await w.mkUser('team', 'team');
    expect(await w.ok('free', ASK)).toMatchObject({ pairing_allowed: false });
    expect(await w.ok('pro', ASK)).toMatchObject({ pairing_allowed: true });
    expect(await w.ok('team', ASK)).toMatchObject({ pairing_allowed: true });
  });

  it('stops when a paid plan ends and allows again on renewal, keeping the pairings', async () => {
    const w = await World.create();
    await w.mkUser('pro', 'pro');
    await link(w, 'a', 'pro', 'mac', 'active');
    await w.setTier('pro', 'free');
    expect(await w.ok('pro', ASK)).toEqual({ pairing_allowed: false, links: [{ id: u('link:a'), host_id: u('host:mac') }] });
    await w.setTier('pro', 'pro');
    expect(await w.ok('pro', ASK)).toMatchObject({ pairing_allowed: true });
  });

  it('allows a team member whatever the tier row says, and refuses a tier without the key', async () => {
    const w = await World.create();
    await w.mkUser('owner', 'team');
    await w.mkUser('member', 'free');
    await w.mkTeam('acme', 'owner');
    await w.addMember('acme', 'member');
    expect(await w.ok('member', ASK)).toMatchObject({ pairing_allowed: true });

    await w.mkUser('pro', 'pro');
    const [pro] = await w.rows('tiers', [{ column: 'name', op: 'eq', value: 'pro' }]);
    const { pairing_enabled: _dropped, ...rest } = pro.features as Record<string, unknown>;
    await w.update('tiers', { features: rest }, [{ column: 'id', op: 'eq', value: pro.id }]);
    expect(await w.ok('pro', ASK)).toMatchObject({ pairing_allowed: false });
    await w.update('tiers', { features: { ...rest, pairing_enabled: 'yes' } }, [{ column: 'id', op: 'eq', value: pro.id }]);
    expect(await w.ok('pro', ASK)).toMatchObject({ pairing_allowed: false });
  });

  it("lists only the caller's live links: active ones and pairings whose code has not expired", async () => {
    const w = await World.create();
    await w.mkUser('ann', 'pro');
    await w.mkUser('bob', 'pro');
    await link(w, 'active', 'ann', 'mac', 'active');
    await link(w, 'pending', 'ann', 'mac', 'pending', 120);
    await link(w, 'stale', 'ann', 'mac', 'pending', -1);
    await link(w, 'removed', 'ann', 'mac', 'removed');
    await link(w, 'bobs', 'bob', 'mac', 'active');
    const { links } = (await w.ok('ann', ASK)) as { links: { id: string; host_id: string }[] };
    expect(links.map((l) => l.id).sort()).toEqual([u('link:active'), u('link:pending')].sort());
    expect(links.every((l) => l.host_id === u('host:mac'))).toBe(true);
  });

  it('refuses a caller who is not signed in, and has nothing for one with no profile', async () => {
    const w = await World.create();
    expect(await w.err('anon', ASK)).toMatch(/^28000/);
    expect(await w.ok('ghost', ASK)).toEqual({ pairing_allowed: false, links: [] });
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
