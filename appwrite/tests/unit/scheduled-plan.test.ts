import { describe, expect, it } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { World } from './harness.ts';

const ASK: ApiRequest = { kind: 'rpc', fn: 'scheduled_runs_allowed', args: {} };

describe('the paid plan gate for scheduled runs', () => {
  it('refuses runs on Free and allows them on Pro and Team', async () => {
    const w = await World.create();
    await w.mkUser('free', 'free');
    await w.mkUser('pro', 'pro');
    await w.mkUser('team', 'team');
    expect(await w.ok('free', ASK)).toEqual({ allowed: false });
    expect(await w.ok('pro', ASK)).toEqual({ allowed: true });
    expect(await w.ok('team', ASK)).toEqual({ allowed: true });
  });

  it('refuses once a paid plan ends and allows again on renewal', async () => {
    const w = await World.create();
    await w.mkUser('pro', 'pro');
    await w.setTier('pro', 'free');
    expect(await w.ok('pro', ASK)).toEqual({ allowed: false });
    await w.setTier('pro', 'pro');
    expect(await w.ok('pro', ASK)).toEqual({ allowed: true });
  });

  it('allows a team member whatever the tier row says', async () => {
    const w = await World.create();
    await w.mkUser('owner', 'team');
    const member = await w.mkUser('member', 'free');
    await w.mkTeam('acme', 'owner');
    await w.addMember('acme', 'member');
    expect((await w.row('user_profiles', { id: member }))?.is_team_member).toBe(true);
    expect(await w.ok('member', ASK)).toEqual({ allowed: true });
  });

  it('refuses on a tier that does not say scheduled chats are on', async () => {
    const w = await World.create();
    await w.mkUser('pro', 'pro');
    const [pro] = await w.rows('tiers', [{ column: 'name', op: 'eq', value: 'pro' }]);
    const { scheduled_chats_enabled: _dropped, ...rest } = pro.features as Record<string, unknown>;
    await w.update('tiers', { features: rest }, [{ column: 'id', op: 'eq', value: pro.id }]);
    expect(await w.ok('pro', ASK)).toEqual({ allowed: false });
    await w.update('tiers', { features: { ...rest, scheduled_chats_enabled: 'yes' } }, [{ column: 'id', op: 'eq', value: pro.id }]);
    expect(await w.ok('pro', ASK)).toEqual({ allowed: false });
  });

  it('refuses a caller who is not signed in, and one with no profile', async () => {
    const w = await World.create();
    expect(await w.err('anon', ASK)).toMatch(/^28000/);
    expect(await w.ok('ghost', ASK)).toEqual({ allowed: false });
  });

  it('cannot be raised by the caller: a user cannot set their own plan', async () => {
    const w = await World.create();
    const id = await w.mkUser('free', 'free');
    const pro = (await w.rows('tiers', [{ column: 'name', op: 'eq', value: 'pro' }]))[0].id;
    const res = await w.call('free', { kind: 'query', op: 'update', table: 'user_profiles', values: { tier_id: pro }, filters: [{ column: 'id', op: 'eq', value: id }] });
    expect(res.body.error?.code ?? 'no rows').toMatch(/^(42501|no rows)$/);
    const res2 = await w.call('free', { kind: 'query', op: 'update', table: 'user_profiles', values: { is_team_member: true }, filters: [{ column: 'id', op: 'eq', value: id }] });
    expect(res2.body.error?.code ?? 'no rows').toMatch(/^(42501|no rows)$/);
    expect(await w.ok('free', ASK)).toEqual({ allowed: false });
  });
});
