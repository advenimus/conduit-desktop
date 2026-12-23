import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { userDeleted } from '../../src/api/jobs.ts';
import { MAX_TX_OPS, type Write } from '../../src/api/store.ts';
import type { Row } from '../../src/api/filters.ts';
import { u, World } from './harness.ts';
import { teamsOfUser } from '../../src/runtime/services.ts';
import { FakeTeams } from './fake-teams.ts';

const company = u('team:company');
const sub = 'sub_company';
const eq = (column: string, value: unknown) => ({ column, op: 'eq' as const, value });
const seatGone: ApiRequest = { kind: 'query', op: 'delete', table: 'team_members', filters: [eq('team_id', company), eq('user_id', u('member'))], returning: true };
const planGone: ApiRequest = { kind: 'query', op: 'update', table: 'teams', values: { stripe_subscription_id: null }, filters: [eq('id', company)] };
const RIGHTS = [['team_vault_members', 'team_vault_id'], ['vault_key_wraps', 'team_vault_id'], ['vault_folder_permissions', 'vault_id']] as const;

let w: World;

beforeEach(async () => {
  w = await World.create();
  for (const who of ['owner', 'admin', 'member']) await w.mkUser(who, 'team');
  await w.mkTeam('company', 'owner', 200, sub);
  await w.addMember('company', 'owner', 'admin');
  await w.addMember('company', 'admin', 'admin');
  await w.addMember('company', 'member');
});

const vaultId = (i: number) => u(`tv:many ${i}`);
const wrapOf = (vault: string, who: string, version = 1) => ({ team_vault_id: vault, user_id: u(who), key_version: version, ephemeral_public_key_b64: 'k', encrypted_vek_b64: 'w' });

/** Shared vaults with the admin and `who` in each of them, `limits` folder limits for `who` in every one. */
async function shareVaults(count: number, who = 'member', limits = 1, role = 'editor'): Promise<string[]> {
  const ids = Array.from({ length: count }, (_, i) => vaultId(i));
  const each = (fn: (id: string) => Row[]) => ids.flatMap(fn);
  await w.insert('team_vaults', ids.map((id, i) => ({ id, team_id: company, name: `V${i}`, created_by: u('admin') })));
  await w.insert('team_vault_members', each((id) => [{ team_vault_id: id, user_id: u('admin'), role: 'admin' }, { team_vault_id: id, user_id: u(who), role }]));
  await w.insert('vault_key_wraps', each((id) => [wrapOf(id, 'admin'), wrapOf(id, who)]));
  await limitFolders(ids, who, limits);
  return ids;
}

async function limitFolders(ids: string[], who: string, count: number): Promise<void> {
  const folders = ids.flatMap((id) => Array.from({ length: count }, (_, n) => ({ id: u(`${id} folder ${n}`), vault_id: id, name: `F${n}` })));
  if (!folders.length) return;
  await w.insert('vault_folders', folders);
  await w.insert('vault_folder_permissions', folders.map((f) => ({ vault_id: f.vault_id, folder_id: f.id, user_id: u(who), role: 'viewer' })));
}

/** How many of someone's memberships, keys and limits each vault holds. */
async function rightsOf(who: string): Promise<Map<string, number[]>> {
  const held = new Map<string, number[]>();
  for (const [i, [table, column]] of RIGHTS.entries()) {
    for (const row of await w.rows(table, [eq('user_id', u(who))])) {
      const counts = held.get(row[column] as string) ?? [0, 0, 0];
      counts[i]! += 1;
      held.set(row[column] as string, counts);
    }
  }
  return held;
}

const seated = async (who = 'member') => (await w.rows('team_members', [eq('user_id', u(who))])).length === 1;
const saysTeamMember = async () => (await w.row('user_profiles', { id: u('member') }))!.is_team_member;
const needNewKey = async () => new Set((await w.rows('team_vaults')).filter((v) => v.rotation_pending).map((v) => v.id as string));
const readersOf = (ids: string[], who = 'member') => ids.filter((id) => u(who) in w.teams.readers(id));

/** Runs before the commit with this number, counted from now. */
function beforeCommit(number: number, run: () => Promise<unknown>): void {
  const commit = w.store.commit.bind(w.store);
  let seen = 0;
  vi.spyOn(w.store, 'commit').mockImplementation(async (writes, guards) => {
    if ((seen += 1) === number) await run();
    await commit(writes, guards);
  });
}

function sizesOfCommits(after?: () => Promise<unknown>): number[] {
  const sizes: number[] = [];
  const commit = w.store.commit.bind(w.store);
  vi.spyOn(w.store, 'commit').mockImplementation(async (writes: readonly Write[], guards) => {
    sizes.push(writes.length + guards.size);
    await commit(writes, guards);
    await after?.();
  });
  return sizes;
}

async function expectGone(ids: string[]): Promise<void> {
  expect(await seated()).toBe(false);
  expect(await saysTeamMember()).toBe(false);
  expect(await rightsOf('member')).toEqual(new Map());
  expect(await needNewKey()).toEqual(new Set(ids));
  expect(readersOf(ids)).toEqual([]);
  expect((await rightsOf('admin')).size).toBe(ids.length);
  expect(readersOf(ids, 'admin')).toHaveLength(ids.length);
}

describe('taking someone who is in many vaults off a team', () => {
  it.each([[24, 0], [25, 1], [30, 4], [100, 1], [300, 1]])('works with %i vaults and %i folder limits in each', async (count, limits) => {
    const ids = await shareVaults(count, 'member', limits);
    const sizes = sizesOfCommits();
    expect(await w.ok('service', seatGone)).toHaveLength(1);
    await expectGone(ids);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_TX_OPS);
  });

  it('takes the vaults, settles live access and then takes the seat, also when one transaction could hold it all', async () => {
    const ids = await shareVaults(10);
    const steps: unknown[] = [];
    const sizes = sizesOfCommits(async () => steps.push([(await rightsOf('member')).size, readersOf(ids).length, await seated()]));
    await w.ok('service', seatGone);
    expect(sizes).toHaveLength(2);
    expect(steps).toEqual([[0, 10, true], [0, 0, false]]);
    await expectGone(ids);
  });

  it('does not depend on how many vaults the team has that they are not in', async () => {
    await w.insert('team_vaults', Array.from({ length: 150 }, (_, i) => ({ id: vaultId(i), team_id: company, name: `V${i}`, created_by: u('admin') })));
    const sizes = sizesOfCommits();
    await w.ok('service', seatGone);
    expect(sizes).toHaveLength(1);
    expect(await seated()).toBe(false);
  });

  it('stops with the seat still there and whole vaults left, and the same call finishes it', async () => {
    const ids = await shareVaults(60);
    beforeCommit(3, async () => {
      throw new Error('connection lost');
    });
    expect((await w.call('service', seatGone)).status).toBe(500);
    expect([await seated(), await saysTeamMember()]).toEqual([true, true]);
    const left = await rightsOf('member');
    expect(left.size).toBeGreaterThan(0);
    expect(left.size).toBeLessThan(ids.length);
    expect([...left.values()].every((counts) => counts.join() === '1,1,1')).toBe(true);
    expect(await needNewKey()).toEqual(new Set(ids.filter((id) => !left.has(id))));
    await w.ok('service', seatGone);
    await expectGone(ids);
  });

  it('checks the request again before every part', async () => {
    const ids = await shareVaults(60);
    const [seat] = await w.rows('team_members', [eq('user_id', u('member'))]);
    beforeCommit(2, () => w.update('teams', { stripe_subscription_id: 'sub_next' }, [eq('id', company)]));
    expect(await w.err('service', { kind: 'rpc', fn: 'remove_team_member', args: {
      p_team_id: company, p_user_id: u('member'), p_member_id: seat!.id, p_subscription_id: sub, p_admin_id: u('admin'),
    } })).toMatch(/^40001/);
    expect(await seated()).toBe(true);
    expect((await rightsOf('member')).size).toBeGreaterThan(0);
    expect((await rightsOf('member')).size).toBeLessThan(ids.length);
  });

  it('goes on when their last vault row goes meanwhile', async () => {
    const ids = await shareVaults(1);
    const latestGuard = w.store.latestGuard.bind(w.store);
    vi.spyOn(w.store, 'latestGuard').mockImplementation(async (scope) => {
      if (!scope.startsWith('vault:')) return latestGuard(scope);
      vi.mocked(w.store.latestGuard).mockRestore();
      for (const [table] of RIGHTS) await w.ok('service', { kind: 'query', op: 'delete', table, filters: [eq('user_id', u('member'))] });
      return latestGuard(scope);
    });
    await w.ok('service', seatGone);
    await expectGone(ids);
  });

  it('settles the vaults of everybody before their seats go, when one request takes several', async () => {
    const ids = await shareVaults(3);
    const steps: unknown[] = [];
    sizesOfCommits(async () => steps.push([readersOf(ids).length + readersOf(ids, 'admin').length, await seated(), await seated('admin')]));
    await w.ok('service', { ...seatGone, filters: [eq('team_id', company)] } as ApiRequest);
    expect(steps.at(-1)).toEqual([0, false, false]);
    expect(steps.slice(0, -1).every((s) => (s as unknown[])[1] === true && (s as unknown[])[2] === true)).toBe(true);
    expect(await w.rows('team_vault_members')).toEqual([]);
  });

  it('goes on when a vault changes meanwhile', async () => {
    const ids = await shareVaults(60);
    beforeCommit(2, () => w.ok('service', { kind: 'query', op: 'update', table: 'team_vaults', values: { name: 'Renamed' }, filters: [{ column: 'id', op: 'in', value: ids }] }));
    await w.ok('service', seatGone);
    await expectGone(ids);
    expect((await w.rows('team_vaults')).every((v) => v.name === 'Renamed')).toBe(true);
  });

  it.each([1, 10, 60])('keeps the seat until nobody who left a vault receives its live rows, with %i vaults', async (count) => {
    const ids = await shareVaults(count);
    const sync = w.fx.syncVaultMembership;
    let broken = true;
    vi.spyOn(w.fx, 'syncVaultMembership').mockImplementation(async (id, members) => {
      if (broken && id === ids[0]) throw new Error('no answer');
      return sync(id, members);
    });
    expect(await w.err('service', seatGone)).toMatch(/^58000 They are still on the team/);
    expect([await seated(), await saysTeamMember()]).toEqual([true, true]);
    expect(readersOf(ids)).toContain(ids[0]);
    broken = false;
    await w.ok('service', seatGone);
    await expectGone(ids);
  });

  it('stops in time, and every new try gets further', async () => {
    const ids = await shareVaults(100);
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementation(async (writes, guards) => {
      await commit(writes, guards);
      w.clock += 11_000;
    });
    let left = ids.length;
    for (let tries = 0; tries < 10; tries++) {
      const res = await w.call('service', seatGone);
      if (res.status === 200) break;
      expect([res.status, res.body.error?.code]).toEqual([503, '57014']);
      expect(await seated()).toBe(true);
      const now = (await rightsOf('member')).size;
      expect(now).toBeLessThan(left);
      left = now;
    }
    await expectGone(ids);
  });

  it('works for one vault with more folder limits than a transaction holds: the membership and the key go first', async () => {
    const ids = await shareVaults(1, 'member', 250);
    beforeCommit(2, async () => {
      throw new Error('connection lost');
    });
    expect((await w.call('service', seatGone)).status).toBe(500);
    expect(await seated()).toBe(true);
    expect((await rightsOf('member')).get(ids[0]!)!.slice(0, 2)).toEqual([0, 0]);
    expect(readersOf(ids)).toEqual([]);
    await w.ok('service', seatGone);
    await expectGone(ids);
  });

  it('refuses a request for more seats than one transaction holds before it changes anything', async () => {
    await shareVaults(2);
    const names = Array.from({ length: 60 }, (_, i) => `extra ${i}`);
    for (const name of names) await w.mkUser(name, 'team');
    await w.insert('team_members', names.map((name) => ({ team_id: company, user_id: u(name) })));
    await w.insert('team_vault_members', names.map((name) => ({ team_vault_id: vaultId(0), user_id: u(name), role: 'viewer' })));
    const commits = w.store.commits;
    expect(await w.err('service', { ...seatGone, filters: [eq('team_id', company)] } as ApiRequest)).toMatch(/^54000/);
    expect(w.store.commits).toBe(commits);
  });
});

describe('deleting a vault with more rows than one transaction holds', () => {
  const deleteVault: ApiRequest = { kind: 'query', op: 'delete', table: 'team_vaults', filters: [eq('id', vaultId(0))], returning: true };
  const inVault = async () => Object.fromEntries(await Promise.all(
    [['team_vaults', 'id'], ['team_vault_members', 'team_vault_id'], ['vault_key_wraps', 'team_vault_id'], ['vault_entries', 'vault_id'], ['vault_password_history', 'vault_id']]
      .map(async ([table, column]) => [table, (await w.rows(table!, [eq(column!, vaultId(0))])).length])));

  beforeEach(async () => {
    await shareVaults(1);
    const entries = Array.from({ length: 150 }, (_, i) => ({ id: u(`entry ${i}`), vault_id: vaultId(0), name: `E${i}`, entry_type: 'ssh' }));
    await w.insert('vault_entries', entries);
    await w.insert('vault_password_history', entries.map((e) => ({ vault_id: vaultId(0), entry_id: e.id, username: 'root', changed_by: u('admin') })));
  });

  it('takes the vault last, so the same call finds what an earlier one left', async () => {
    const commit = w.store.commit.bind(w.store);
    // As the real store does it: one transaction after the other, and here the second one never comes.
    vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
      await commit(writes.slice(0, MAX_TX_OPS - guards.size), guards);
      throw new Error('connection lost');
    });
    const before = await inVault();
    expect((await w.call('service', deleteVault)).status).toBe(500);
    const left = await inVault();
    expect(left).not.toEqual(before);
    expect(left.team_vaults).toBe(1);
    expect(await w.ok('service', deleteVault)).toHaveLength(1);
    expect(new Set(Object.values(await inVault()))).toEqual(new Set([0]));
  });

  it('writes every row after the rows that belong to it, for a whole team too', async () => {
    const written: Write[] = [];
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementation(async (writes, guards) => {
      written.push(...writes);
      await commit(writes, guards);
    });
    await w.ok('service', deleteVault);
    expect(written.at(-1)).toMatchObject({ kind: 'delete', rowId: vaultId(0) });
    await w.insert('team_vaults', { id: vaultId(1), team_id: company, name: 'V1', created_by: u('admin') });
    for (const who of ['owner', 'admin', 'member']) await w.update('user_profiles', { primary_team_id: null }, [eq('id', u(who))]);
    written.length = 0;
    await w.ok('service', { kind: 'query', op: 'delete', table: 'teams', filters: [eq('id', company)] });
    expect(written.at(-1)).toMatchObject({ kind: 'delete', rowId: company });
  });
});

describe('the same number of vaults elsewhere', () => {
  it('refuses to delete a whole team that does not fit in one transaction before it changes anything', async () => {
    await shareVaults(40);
    const commits = w.store.commits;
    expect(await w.err('service', { kind: 'query', op: 'delete', table: 'teams', filters: [eq('id', company)] })).toMatch(/^54000/);
    expect(w.store.commits).toBe(commits);
  });

  it('takes someone out of one vault with more folder limits than a transaction holds', async () => {
    const ids = await shareVaults(1, 'member', 250);
    const remove: ApiRequest = { kind: 'rpc', fn: 'remove_team_vault_member', args: { p_vault_id: ids[0], p_user_id: u('member') } };
    expect(await w.ok('admin', remove)).toEqual({ team_vault_id: ids[0], user_id: u('member'), key_version: 1 });
    expect(await rightsOf('member')).toEqual(new Map());
    expect(await needNewKey()).toEqual(new Set(ids));
    expect(readersOf(ids)).toEqual([]);
    expect(await w.err('admin', remove)).toMatch(/^40001/);
  });

  it('reports a failed live revocation also when the removal took more than one transaction', async () => {
    const ids = await shareVaults(1, 'member', 250);
    vi.spyOn(w.fx, 'syncVaultMembership').mockRejectedValue(new Error('no answer'));
    const res = await w.call('admin', { kind: 'rpc', fn: 'remove_team_vault_member', args: { p_vault_id: ids[0], p_user_id: u('member') } });
    expect(res.body.error?.hint).toBe('vault_membership_sync_failed');
  });

  it('deletes an account that is in many vaults and has many other rows', async () => {
    const ids = await shareVaults(60);
    await w.insert('user_public_keys', Array.from({ length: 120 }, (_, i) => ({ user_id: u('member'), device_id: `d${i}`, public_key_b64: 'k', is_active: true })));
    w.users.delete(u('member'));
    await userDeleted({ store: w.store, files: w.files, directory: w.directory, effects: w.fx }, u('member'));
    expect(await rightsOf('member')).toEqual(new Map());
    for (const table of ['team_members', 'user_public_keys']) expect([table, await w.rows(table, [eq('user_id', u('member'))])]).toEqual([table, []]);
    expect(await w.row('user_profiles', { id: u('member') })).toBeNull();
    expect(await needNewKey()).toEqual(new Set(ids));
  });

  it.each(['by the website', 'by the RPC'])('ends the plan of an owner who keeps 150 vaults, %s', async (how) => {
    const ids = await shareVaults(150, 'owner');
    for (const who of ['admin', 'member', 'owner']) {
      await w.ok('service', { ...seatGone, filters: [eq('team_id', company), eq('user_id', u(who))] } as ApiRequest);
    }
    const plans: unknown[] = [];
    const sizes = sizesOfCommits(async () => plans.push((await w.row('teams', { id: company }))!.stripe_subscription_id));
    await w.ok('service', how === 'by the RPC' ? { kind: 'rpc', fn: 'finish_team_dissolution', args: { p_team_id: company, p_subscription_id: sub } } : planGone);
    expect(plans.slice(0, -1).every((plan) => plan === sub)).toBe(true);
    expect(plans.at(-1)).toBeNull();
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_TX_OPS);
    const members = await w.rows('team_vault_members');
    expect(members).toHaveLength(ids.length);
    expect(members.every((m) => m.role === 'admin' && m.user_id === u('owner'))).toBe(true);
    expect(await w.rows('vault_folder_permissions')).toEqual([]);
  });
});

it('reads every live vault of a person who is in more than a hundred', async () => {
  const teams = new FakeTeams({ has: () => true });
  const ids = Array.from({ length: 230 }, (_, i) => `vault-${i}`);
  for (const id of ids) teams.makeAs('person', id);
  expect(await teamsOfUser(teams.users, 'person')).toEqual(ids);
});
