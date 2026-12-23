import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import { TablesDB, Teams, Users } from 'node-appwrite';
import { PROJECT_ID } from '../../scripts/setup-local.ts';
import { AppwriteStore } from '../../src/api/store.ts';
import { AppwriteDirectory } from '../../src/runtime/services.ts';
import { tableSpec } from '../../src/schema/tables.ts';
import { NO_ACCOUNT } from '../../src/schema/types.ts';
import { adminClient, cleanup, ENV, makeUser, service, teamToRemove } from './env.ts';

const users = new Users(adminClient());
const svc = service();
const soon = { timeout: 20_000, interval: 500 };

const createAccount = (userId: string) =>
  users.createBcryptUser({ userId, email: `live-new-${userId.slice(0, 8)}@example.com`, password: bcrypt.hashSync(randomUUID(), 4) });
const nobody = async (table: string, column: string, id: string) => (await svc.from<unknown[]>(table).select('*').eq(column, id)).data?.length === 0;

beforeAll(() => {
  expect(ENV.APPWRITE_PROJECT_ID).toBe(PROJECT_ID);
  expect(['127.0.0.1', 'localhost']).toContain(new URL(ENV.APPWRITE_ENDPOINT!).hostname);
});
afterAll(cleanup);

it('cleans up after a deleted account, and its team goes on without an owner', async () => {
  const owner = await makeUser('cleanup-owner', 'team');
  const member = await makeUser('cleanup-member', 'team');
  const team = teamToRemove();
  expect((await svc.from('teams').insert({ id: team, slug: `cleanup-${team.slice(0, 8)}`, name: 'Cleanup', owner_id: owner.id, stripe_subscription_id: `sub_test_${team}` })).error).toBeNull();
  for (const [who, role] of [[owner, 'admin'], [member, 'admin']] as const) {
    expect((await svc.from('team_members').insert({ team_id: team, user_id: who.id, role })).error).toBeNull();
  }
  expect((await svc.from('account_deletion_requests').insert({ user_id: owner.id })).error).toBeNull();
  const taken = await svc.from('teams').update({ stripe_subscription_id: null }).eq('id', team);
  expect(taken.error).toMatchObject({ code: '58000', hint: 'team_has_members' });

  await users.delete({ userId: owner.id });
  await vi.waitFor(async () => expect(await nobody('account_deletion_requests', 'user_id', owner.id)).toBe(true), soon);
  expect((await svc.from('teams').select('owner_id, stripe_subscription_id').eq('id', team).single()).data).toEqual({ owner_id: NO_ACCOUNT, stripe_subscription_id: `sub_test_${team}` });
  expect((await svc.from('team_members').select('user_id').eq('team_id', team)).data).toEqual([{ user_id: member.id }]);
  expect(await nobody('user_profiles', 'id', owner.id)).toBe(true);
  expect((await member.db.from('teams').select('id')).data).toEqual([{ id: team }]);

  const directory = new AppwriteDirectory(adminClient());
  expect([await directory.isGone(owner.id), await directory.isGone(member.id)]).toEqual([true, false]);
}, 90_000);

it('deletes the ended team of a deleted account with its vault when nobody else is on it', async () => {
  const owner = await makeUser('cleanup-ended', 'team');
  const team = teamToRemove();
  const vault = randomUUID();
  expect((await svc.from('teams').insert({ id: team, slug: `ended-${team.slice(0, 8)}`, name: 'Ended', owner_id: owner.id })).error).toBeNull();
  try {
    expect((await svc.from('team_vaults').insert({ id: vault, team_id: team, name: 'Ended', created_by: owner.id })).error).toBeNull();
    await users.delete({ userId: owner.id });
    await vi.waitFor(async () => expect(await nobody('user_profiles', 'id', owner.id)).toBe(true), soon);
    expect([await nobody('teams', 'id', team), await nobody('team_vaults', 'id', vault)]).toEqual([true, true]);
  } finally {
    await svc.from('team_vaults').delete().eq('id', vault);
    await new Teams(adminClient()).delete({ teamId: vault });
  }
}, 90_000);

it('takes no account ID that starts with an underscore', async () => {
  await expect(createAccount(NO_ACCOUNT)).rejects.toMatchObject({ code: 400 });
});

it('blocks a new account when an older profile has its ID, with its sessions, and no other new account', async () => {
  const other = await makeUser('cleanup-other');
  expect((await users.get({ userId: other.id })).status).toBe(true);

  const id = randomUUID();
  const profiles = tableSpec('user_profiles');
  const old = new Date(Date.now() - 3_600_000).toISOString();
  const row = (await svc.from<Record<string, unknown>>('user_profiles').select('*').eq('id', other.id).single()).data!;
  await new AppwriteStore(new TablesDB(adminClient())).commit([{ kind: 'create', spec: profiles, rowId: id, row: { ...row, id, display_name: 'older', created_at: old } }], new Map());
  try {
    const { $createdAt } = await createAccount(id);
    await users.createSession({ userId: id });
    await vi.waitFor(async () => expect((await users.get({ userId: id })).status).toBe(false), soon);
    await vi.waitFor(async () => expect((await users.listSessions({ userId: id })).total).toBe(0), soon);
    const open = (await new AppwriteDirectory(adminClient()).openSince(new Date(Date.parse($createdAt) - 60_000).toISOString())).map((a) => a.$id);
    expect([open.includes(other.id), open.includes(id)]).toEqual([true, false]);
    expect((await svc.from('user_profiles').select('display_name').eq('id', id).single()).data).toEqual({ display_name: 'older' });
  } finally {
    await users.delete({ userId: id });
    await vi.waitFor(async () => expect(await nobody('user_profiles', 'id', id)).toBe(true), soon);
  }
}, 90_000);
