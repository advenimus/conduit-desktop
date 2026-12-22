import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { Teams } from 'node-appwrite';
import { PROJECT_ID } from '../../scripts/setup-local.ts';
import { memberArgs } from '../team-member.ts';
import { adminClient, cleanupUsers, ENV, makeUser, service } from './env.ts';

afterAll(cleanupUsers);

it('stops old writers before rekey, protects a current write and confirms access removal before dissolution', async () => {
  expect(ENV.APPWRITE_PROJECT_ID).toBe(PROJECT_ID);
  expect(['127.0.0.1', 'localhost']).toContain(new URL(ENV.APPWRITE_ENDPOINT!).hostname);
  const owner = await makeUser('upgrade-admin', 'team');
  const editor = await makeUser('upgrade-editor', 'team');
  const team = randomUUID();
  const sub = 'sub_test_' + team;
  const svc = service();
  const id = randomUUID();
  const teams = new Teams(adminClient());
  let vault: string | undefined;
  expect((await svc.from('teams').insert({
    id: team, slug: 'upgrade-' + team.slice(0, 8), name: 'Upgrade', owner_id: owner.id, stripe_subscription_id: sub,
  })).error).toBeNull();
  try {
    for (const [user, role] of [[owner, 'admin'], [editor, 'member']] as const) {
      expect((await svc.from('team_members').insert({ team_id: team, role, user_id: user.id })).error).toBeNull();
      expect((await svc.from('user_profiles').update({ primary_team_id: team }).eq('id', user.id)).error).toBeNull();
    }
    const created = await owner.db.rpc<{ id: string }>('create_team_vault', {
      p_team_id: team, p_name: 'Rollout', p_description: null, p_wrap: memberArgs('', owner.id, 'admin').p_wrap,
    });
    expect(created.error).toBeNull();
    vault = created.data!.id;
    expect((await owner.db.rpc('add_team_vault_member', memberArgs(vault, editor.id, 'editor'))).error).toBeNull();

    // 0.18.3 stops rotation before touching the local key if this query has no data.
    const legacy = await owner.db.from('team_vault_members').select('user_id').eq('team_vault_id', vault);
    expect(legacy.data).toBeNull();
    expect(legacy.error?.hint).toBe('vault_client_update_required');
    const entry = { p_id: id, p_vault_id: vault, p_name: 'active', p_entry_type: 'ssh', p_host: 'localhost', p_expected_version: 0 };
    expect((await editor.db.rpc('upsert_vault_entry_versioned', { ...entry, p_key_version: 1 })).error).toBeNull();
    const old = await owner.db.rpc('upsert_vault_entry_versioned', { ...entry, p_name: 'stale' });
    expect(old.error?.hint).toBe('vault_client_update_required');
    expect((await svc.from('vault_entries').select('name').eq('id', id).single()).data?.name).toBe('active');

    const membership = async (userId: string) => {
      const member = await svc.from('team_members').select('id').eq('team_id', team).eq('user_id', userId).single();
      expect(member.error).toBeNull();
      return { p_member_id: member.data!.id, p_team_id: team, p_user_id: userId, p_subscription_id: sub };
    };
    const args = { ...await membership(editor.id), p_admin_id: owner.id };
    expect((await owner.db.rpc('remove_team_member', args)).error?.code).toBe('42501');
    expect((await svc.rpc('remove_team_member', { ...args, p_subscription_id: 'stale' })).error?.code).toBe('40001');
    expect((await svc.rpc('remove_team_member', args)).error).toBeNull();
    expect((await svc.rpc('remove_team_member', args)).error?.code).toBe('40001');
    expect((await svc.rpc('reconcile_vault_membership', { p_vault_id: vault, p_user_id: editor.id })).error).toBeNull();
    const page = await teams.listMemberships({ teamId: vault });
    expect(page.memberships.map(m => m.userId)).toEqual([owner.id]);
    expect((await editor.db.from('vault_entries').select('id').eq('id', id)).data).toEqual([]);
    const finish = () => svc.rpc('finish_team_dissolution', { p_team_id: team, p_subscription_id: sub });
    expect((await finish()).error?.code).toBe('40001');
    expect((await svc.rpc('remove_team_member', { ...await membership(owner.id), p_admin_id: null })).error).toBeNull();
    expect((await finish()).error).toBeNull();
    expect((await teams.listMemberships({ teamId: vault })).memberships.map(m => m.userId)).toEqual([owner.id]);
    expect((await owner.db.from('vault_entries').select('id').eq('id', id)).data).toEqual([{ id }]);
    expect((await svc.from('teams').select('stripe_subscription_id').eq('id', team).single()).data?.stripe_subscription_id).toBeNull();
  } finally {
    await svc.from('user_profiles').update({ primary_team_id: null }).eq('primary_team_id', team);
    await svc.from('teams').delete().eq('id', team);
    if (vault) await teams.delete({ teamId: vault }).catch(() => undefined);
  }
}, 60_000);
