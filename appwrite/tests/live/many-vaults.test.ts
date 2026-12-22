import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { Query, Teams, Users } from 'node-appwrite';
import { PROJECT_ID } from '../../scripts/setup-local.ts';
import { memberArgs } from '../team-member.ts';
import { adminClient, cleanup, ENV, makeUser, service, teamToRemove } from './env.ts';

const VAULTS = Number(process.env.CONDUIT_LIVE_VAULTS || 30);

afterAll(cleanup, 900_000);

it('takes a member who is in many vaults off the team, with every key, limit and live right', async () => {
  expect(ENV.APPWRITE_PROJECT_ID).toBe(PROJECT_ID);
  expect(['127.0.0.1', 'localhost']).toContain(new URL(ENV.APPWRITE_ENDPOINT!).hostname);
  const admin = await makeUser('many-admin', 'team');
  const member = await makeUser('many-member', 'team');
  const svc = service();
  const team = teamToRemove();
  expect((await svc.from('teams').insert({ id: team, slug: 'many-' + team.slice(0, 8), name: 'Many vaults', owner_id: admin.id, stripe_subscription_id: 'sub_test_' + team })).error).toBeNull();
  expect((await svc.from('team_members').insert([{ team_id: team, user_id: admin.id, role: 'admin' }, { team_id: team, user_id: member.id, role: 'member' }])).error).toBeNull();

  const vaults: string[] = [];
  for (let i = 0; i < VAULTS; i++) {
    const made = await admin.db.rpc<{ id: string }>('create_team_vault', {
      p_team_id: team, p_name: `Vault ${i}`, p_description: null, p_wrap: memberArgs('', admin.id, 'admin').p_wrap,
    });
    expect(made.error).toBeNull();
    const vault = made.data!.id;
    vaults.push(vault);
    expect((await admin.db.rpc('add_team_vault_member', memberArgs(vault, member.id, 'editor'))).error).toBeNull();
    const folder = randomUUID();
    expect((await svc.from('vault_folders').insert({ id: folder, vault_id: vault, name: 'F' })).error).toBeNull();
    expect((await svc.from('vault_folder_permissions').insert({ vault_id: vault, folder_id: folder, user_id: member.id, role: 'viewer' })).error).toBeNull();
  }
  const liveTeams = async () => (await new Users(adminClient()).listMemberships({ userId: member.id, queries: [Query.limit(5000)] })).memberships.length;
  expect(await liveTeams()).toBe(VAULTS);

  const remove = async () => {
    const started = performance.now();
    const answer = await svc.from('team_members').delete().eq('team_id', team).eq('user_id', member.id).select('user_id');
    console.log(`[many-vaults] ${VAULTS} vaults: ${Math.round(performance.now() - started)} ms, ${answer.error?.hint ?? 'done'}, ${await liveTeams()} left`);
    return answer;
  };
  let gone = await remove();
  // More vaults than one call has time for: the person keeps the seat and fewer vaults, and the same call goes on.
  for (let left = VAULTS; gone.error?.hint === 'part_done'; gone = await remove()) {
    expect((await svc.from('team_members').select('id').eq('team_id', team).eq('user_id', member.id)).data).toHaveLength(1);
    const now = await liveTeams();
    expect(now).toBeLessThan(left);
    left = now;
  }
  expect(gone).toMatchObject({ error: null, data: [{ user_id: member.id }] });

  for (const table of ['team_members', 'team_vault_members', 'vault_key_wraps', 'vault_folder_permissions']) {
    expect([table, (await svc.from(table).select('*').eq('user_id', member.id)).data]).toEqual([table, []]);
  }
  expect((await svc.from('user_profiles').select('is_team_member').eq('id', member.id).single()).data).toEqual({ is_team_member: false });
  expect((await svc.from('team_vaults').select('id').eq('team_id', team).eq('rotation_pending', true)).data).toHaveLength(VAULTS);
  expect(await liveTeams()).toBe(0);
  const first = await new Teams(adminClient()).listMemberships({ teamId: vaults[0]! });
  expect(first.memberships.map((m) => m.userId)).toEqual([admin.id]);
  expect((await member.db.from('vault_folders').select('id').eq('vault_id', vaults[0]!)).data).toEqual([]);
}, 1_200_000);
