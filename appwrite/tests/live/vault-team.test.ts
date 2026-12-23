import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { Teams } from 'node-appwrite';
import { PROJECT_ID } from '../../scripts/setup-local.ts';
import { memberArgs } from '../team-member.ts';
import { adminClient, cleanupUsers, ENV, makeUser, service } from './env.ts';

afterAll(cleanupUsers);

it('keeps the Appwrite team of a vault to the members of that vault', async () => {
  expect(ENV.APPWRITE_PROJECT_ID).toBe(PROJECT_ID);
  expect(['127.0.0.1', 'localhost']).toContain(new URL(ENV.APPWRITE_ENDPOINT!).hostname);
  const admin = await makeUser('vault-team-admin', 'team');
  const outsider = await makeUser('vault-team-outsider');
  const svc = service();
  const teams = new Teams(adminClient());
  const outside = new Teams(outsider.client);
  const team = randomUUID();
  const taken = randomUUID();
  let made: string | undefined;
  const inTeam = async (teamId: string) => (await teams.listMemberships({ teamId })).memberships.map((m) => [m.userId, m.roles, m.confirm]);
  try {
    expect((await svc.from('teams').insert({
      id: team, slug: 'vault-team-' + team.slice(0, 8), name: 'Vault team', owner_id: admin.id, stripe_subscription_id: 'sub_test_' + team,
    })).error).toBeNull();
    expect((await svc.from('team_members').insert({ team_id: team, role: 'admin', user_id: admin.id })).error).toBeNull();

    await outside.create({ teamId: taken, name: 'taken' });
    expect(await inTeam(taken)).toEqual([[outsider.id, ['owner'], true]]);
    expect((await svc.from('team_vaults').insert({ id: taken, team_id: team, name: 'Taken', created_by: admin.id })).error).toBeNull();
    expect(await inTeam(taken)).toEqual([]);
    expect((await svc.from('team_vault_members').insert({ team_vault_id: taken, user_id: admin.id, role: 'admin' })).error).toBeNull();
    expect(await inTeam(taken)).toEqual([[admin.id, ['admin'], true]]);
    await expect(outside.listMemberships({ teamId: taken })).rejects.toMatchObject({ code: 404 });

    const created = await admin.db.rpc<{ id: string }>('create_team_vault', {
      p_team_id: team, p_name: 'Made', p_description: null, p_wrap: memberArgs('', admin.id, 'admin').p_wrap,
    });
    expect(created.error).toBeNull();
    made = created.data!.id;
    expect(await inTeam(made)).toEqual([[admin.id, ['admin'], true]]);
    await expect(outside.create({ teamId: made, name: 'made' })).rejects.toMatchObject({ code: 409 });
  } finally {
    await svc.from('teams').delete().eq('id', team);
    for (const id of [taken, made]) if (id) await teams.delete({ teamId: id }).catch(() => undefined);
  }
}, 60_000);
