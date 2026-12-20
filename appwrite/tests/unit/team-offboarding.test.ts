import { describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { u, World } from './harness.ts';
import { AppwriteException, Client, Teams } from 'node-appwrite';
import { hasVaultMemberships } from '../../src/runtime/services.ts';

const team = u('team:company');
const vault = u('tv:office');
const sub = 'sub_company';
const where = (id: string) => [{ column: 'id', op: 'eq' as const, value: id }];

async function setup() {
  const w = await World.create();
  for (const who of ['owner', 'admin', 'member']) await w.mkUser(who, 'team');
  await w.mkTeam('company', 'owner', 5, sub);
  for (const who of ['owner', 'admin', 'member']) {
    await w.addMember('company', who, who === 'member' ? 'member' : 'admin');
    await w.update('user_profiles', { primary_team_id: team, stripe_subscription_id: sub, subscription_status: 'active' }, where(u(who)));
  }
  await w.mkVault('company', 'office', 'owner');
  await w.addVaultMember('office', 'member', 'editor');
  w.fx.hasVaultMemberships = async () => false;
  const members = await w.rows('team_members');
  const remove = (name: string, actor: string | null, overrides: Record<string, unknown> = {}): ApiRequest => ({
    kind: 'rpc', fn: 'remove_team_member', args: {
      p_team_id: team, p_user_id: u(name), p_member_id: members.find(m => m.user_id === u(name))!.id,
      p_subscription_id: sub, p_admin_id: actor === null ? null : u(actor), ...overrides,
    },
  });
  const finish: ApiRequest = { kind: 'rpc', fn: 'finish_team_dissolution', args: { p_team_id: team, p_subscription_id: sub } };
  const reconcile: ApiRequest = { kind: 'rpc', fn: 'reconcile_vault_membership', args: { p_vault_id: vault, p_user_id: u('member') } };
  return { w, remove, finish, reconcile };
}

function interleave(w: World, fn: () => Promise<unknown>) {
  const commit = w.store.commit.bind(w.store);
  vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
    await fn();
    await commit(writes, guards);
  });
}

describe('service-only team offboarding', () => {
  it('requires a service caller, matching subscription, exact membership and current admin authority', async () => {
    const { w, remove, finish, reconcile } = await setup();
    for (const req of [remove('member', 'admin'), finish, reconcile]) expect(await w.err('admin', req)).toMatch(/^42501/);
    for (const req of [remove('admin', 'admin'), remove('owner', 'admin'), remove('admin', 'member')]) {
      expect(await w.err('service', req)).toMatch(/^42501/);
    }
    for (const over of [{ p_member_id: u('unrelated') }, { p_subscription_id: 'sub_replaced' }]) {
      expect(await w.err('service', remove('member', 'owner', over))).toMatch(/^40001/);
    }
    expect(await w.rows('team_members')).toHaveLength(3);
  });

  it('removes only one exact membership, clears its team tier, and lets a service revoke stale Realtime rights repeatedly', async () => {
    const { w, remove, reconcile } = await setup();
    expect(await w.ok('service', reconcile)).toMatchObject({ role: 'editor' });
    expect(await w.ok('service', remove('member', 'admin'))).toMatchObject({ team_id: team, user_id: u('member'), id: expect.any(String) });
    expect(await w.row('user_profiles', { id: u('member') })).toMatchObject({ primary_team_id: null, stripe_subscription_id: null, subscription_status: null, is_team_member: false });
    expect(await w.err('service', remove('member', 'admin'))).toMatch(/^40001/);
    for (let i = 0; i < 2; i++) expect(await w.ok('service', reconcile)).toEqual({ team_vault_id: vault, user_id: u('member'), role: null });
    expect(w.effects.at(-1)?.args).toEqual([vault, u('member'), null]);
  });

  it('rereads a renewed subscription when deletion loses the commit race', async () => {
    const { w, remove } = await setup();
    interleave(w, () => w.update('teams', { stripe_subscription_id: 'sub_new' }, where(team)));
    expect(await w.err('service', remove('member', null))).toMatch(/^40001/);
    expect(await w.rows('team_members')).toHaveLength(3);
    expect(await w.rows('team_vault_members')).toHaveLength(1);
  });

  it('keeps a concurrent personal subscription when removing the team link', async () => {
    const { w, remove } = await setup();
    interleave(w, () => w.update('user_profiles', { stripe_subscription_id: 'sub_personal' }, where(u('member'))));
    await w.ok('service', remove('member', null));
    expect(await w.row('user_profiles', { id: u('member') })).toMatchObject({ primary_team_id: null, stripe_subscription_id: 'sub_personal', subscription_status: 'active' });
  });

  it('preserves a profile that switched its primary team', async () => {
    const { w, remove } = await setup();
    const other = await w.mkTeam('other', 'member');
    await w.update('user_profiles', { primary_team_id: other }, where(u('member')));
    await w.ok('service', remove('member', null));
    expect(await w.row('user_profiles', { id: u('member') })).toMatchObject({ primary_team_id: other, stripe_subscription_id: sub });
  });

  it('refuses to clear a subscription while seats or actual Realtime memberships remain, then expires invitations', async () => {
    const { w, remove, finish } = await setup();
    await w.insert('team_invitations', { team_id: team, invited_by: u('owner'), email: 'example@invalid.test' });
    expect(await w.err('service', finish)).toMatch(/^40001/);
    for (const who of ['member', 'admin', 'owner']) await w.ok('service', remove(who, null));
    expect(await w.row('user_profiles', { id: u('member') })).toMatchObject({ subscription_status: 'canceled' });
    w.fx.hasVaultMemberships = async () => true;
    expect(await w.err('service', finish)).toMatch(/^58000/);
    expect(await w.row('teams', { id: team })).toMatchObject({ stripe_subscription_id: sub });
    w.fx.hasVaultMemberships = async () => false;
    expect(await w.ok('service', finish)).toEqual({ team_id: team, stripe_subscription_id: null });
    expect(await w.rows('team_invitations')).toMatchObject([{ status: 'expired' }]);
    expect(await w.row('teams', { id: team })).toMatchObject({ stripe_subscription_id: null });
  });

  it('rejects finalization if someone rejoins after the last membership check', async () => {
    const { w, remove, finish } = await setup();
    for (const who of ['member', 'admin', 'owner']) await w.ok('service', remove(who, null));
    interleave(w, () => w.addMember('company', 'member'));
    expect(await w.err('service', finish)).toMatch(/^40001/);
    expect(await w.row('teams', { id: team })).toMatchObject({ stripe_subscription_id: sub });
  });
});


it('fails closed on Realtime service errors and distinguishes a missing team from an empty team', async () => {
  const client = new Client();
  const read = vi.spyOn(Teams.prototype, 'listMemberships');
  try {
    read.mockResolvedValueOnce({ memberships: [{}], total: 1 } as never);
    expect(await hasVaultMemberships(client, vault)).toBe(true);
    read.mockResolvedValueOnce({ memberships: [], total: 0 });
    expect(await hasVaultMemberships(client, vault)).toBe(false);
    read.mockRejectedValueOnce(new AppwriteException('missing', 404, 'team_not_found'));
    expect(await hasVaultMemberships(client, vault)).toBe(false);
    read.mockRejectedValueOnce(new AppwriteException('project missing', 404, 'project_not_found'));
    await expect(hasVaultMemberships(client, vault)).rejects.toThrow('project missing');
  } finally {
    read.mockRestore();
  }
});
