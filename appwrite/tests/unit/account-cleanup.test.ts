import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rowIdFor } from '../../src/api/codec.ts';
import type { Row } from '../../src/api/filters.ts';
import { type NewUser, nightly, userCreated, userDeleted } from '../../src/api/jobs.ts';
import { TABLES, tableSpec } from '../../src/schema/tables.ts';
import { NO_ACCOUNT } from '../../src/schema/types.ts';
import { blockAccount, openAccountsSince } from '../../src/runtime/services.ts';
import { u, World } from './harness.ts';
import { affected, del, ins, sel, upd } from './requests.ts';

const company = u('team:company');
const office = u('tv:office');
const member = u('member');
const DAY_MS = 86_400_000;
const deps = (w: World) => ({ store: w.store, files: w.files, directory: w.directory, effects: w.fx, now: () => w.clock });

let w: World;
let logged: string[];

beforeEach(async () => {
  w = await World.create();
  logged = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => void logged.push(args.map(String).join(' ')));
  for (const who of ['owner', 'admin', 'member']) await w.mkUser(who, 'team');
  await w.mkTeam('company', 'owner', 5, 'sub_company');
  for (const who of ['owner', 'admin', 'member']) await w.addMember('company', who, who === 'member' ? 'member' : 'admin');
  await w.mkVault('company', 'office', 'admin');
  for (const who of ['owner', 'admin', 'member']) {
    await w.addVaultMember('office', who, who === 'admin' ? 'admin' : 'editor');
    await w.insert('vault_key_wraps', { team_vault_id: office, user_id: u(who), key_version: 1, ephemeral_public_key_b64: 'k', encrypted_vek_b64: 'w' });
  }
});

afterEach(() => vi.restoreAllMocks());

/** Everything an account can leave behind. */
async function fillAccount(who: string): Promise<void> {
  const id = u(who);
  await w.insert('user_public_keys', { user_id: id, device_id: 'd', public_key_b64: 'pk' });
  await w.insert('pairings', { id: u(`pairing:${who}`), user_id: id, host_id: u('host'), status: 'active' });
  await w.insert('pairing_push', { pairing_id: u(`pairing:${who}`), user_id: id, host_id: u('host'), device_token: 't', kinds: 'needs' });
  const file = { bucket: 'vaults', path: `${id}/v.conduit`, owner_id: id, file_id: `file-${who}`, size: 1, mime_type: null, created_at: w.nowIso, updated_at: w.nowIso };
  await w.store.commit([{ kind: 'create', spec: tableSpec('cloud_files'), rowId: rowIdFor(tableSpec('cloud_files'), file), row: file }], new Map());
  await w.live(who, 'home', 'laptop', 60);
  await w.insert('account_deletion_requests', { user_id: id });
}

/** The rows that name an account and must go with it, by table. */
async function leftOf(id: string): Promise<Record<string, number>> {
  const left: Record<string, number> = {};
  for (const spec of TABLES) {
    for (const fk of spec.foreignKeys ?? []) {
      if (fk.references !== 'users' || fk.onDelete === 'restrict') continue;
      const count = (await w.store.list(spec, [{ column: fk.column, op: 'eq', value: id }])).length;
      if (count) left[spec.name] = (left[spec.name] ?? 0) + count;
    }
  }
  return left;
}

describe('cleaning up after a deleted account', () => {
  it('leaves nothing of it behind, also when live access to a vault cannot be updated', async () => {
    await fillAccount('member');
    expect(Object.keys(await leftOf(member)).length).toBeGreaterThan(8);
    vi.spyOn(w.fx, 'syncVaultMembership').mockRejectedValue(new Error('no answer'));
    vi.spyOn(w.fx, 'liveVaultsOf').mockRejectedValue(new Error('no answer'));
    w.users.delete(member);
    await userDeleted(deps(w), member);
    expect(await leftOf(member)).toEqual({});
    expect(w.effects).toContainEqual({ kind: 'file-released', args: ['vaults', 'file-member'] });
  });

  it('takes the profile and then the deletion request last, wherever it stops, and the nightly run finishes it', async () => {
    await fillAccount('member');
    w.users.delete(member);
    const commit = w.store.commit.bind(w.store);
    const stopAfterOneCommit = async () => {
      vi.spyOn(w.store, 'commit').mockImplementationOnce(commit).mockRejectedValueOnce(new Error('connection lost'));
      const stopped = await userDeleted(deps(w), member).then(() => false, () => true);
      vi.mocked(w.store.commit).mockRestore();
      return stopped;
    };
    let last: Record<string, number> = {};
    let stops = 0;
    while (await stopAfterOneCommit()) {
      stops += 1;
      last = await leftOf(member);
      const { account_deletion_requests: request, user_profiles: profile, ...others } = last;
      expect(request).toBe(1);
      if (Object.keys(others).length) expect(profile).toBe(1);
    }
    expect(stops).toBeGreaterThan(5);
    expect(last).toEqual({ account_deletion_requests: 1 });
    expect(await leftOf(member)).toEqual({});

    await fillAccount('admin');
    w.users.delete(u('admin'));
    vi.spyOn(w.store, 'commit').mockImplementationOnce(commit).mockRejectedValueOnce(new Error('connection lost'));
    await expect(userDeleted(deps(w), u('admin'))).rejects.toThrow('connection lost');
    expect(await nightly(deps(w))).toMatchObject({ accounts: 1 });
    expect(await leftOf(u('admin'))).toEqual({});
  });
});

describe('the nightly run', () => {
  it('cleans up after accounts that are gone, and leaves every other one as it is', async () => {
    await fillAccount('member');
    await fillAccount('admin');
    const before = await leftOf(u('admin'));
    w.users.delete(member);
    expect(await nightly(deps(w))).toMatchObject({ accounts: 1 });
    expect(await leftOf(member)).toEqual({});
    expect(await leftOf(u('admin'))).toEqual(before);
    expect(await nightly(deps(w))).toMatchObject({ accounts: 0 });
  });

  it('finds an account that is gone by its team, its seat or its request when it has no profile', async () => {
    for (const who of ['owner', 'member']) {
      await w.ok('service', del('user_profiles', [['id', u(who)]]));
      w.users.delete(u(who));
    }
    await w.mkUser('asked');
    await w.insert('account_deletion_requests', { user_id: u('asked') });
    await w.ok('service', del('user_profiles', [['id', u('asked')]]));
    w.users.delete(u('asked'));
    expect(await nightly(deps(w))).toMatchObject({ accounts: 3 });
    for (const who of ['owner', 'member', 'asked']) expect([who, await leftOf(u(who))]).toEqual([who, {}]);
  });

  it('touches nothing when it cannot read whether an account is gone, and goes on with the others', async () => {
    await fillAccount('member');
    const before = await leftOf(member);
    w.users.delete(member);
    w.users.delete(u('admin'));
    const isGone = w.directory.isGone.bind(w.directory);
    vi.spyOn(w.directory, 'isGone').mockImplementation(async (id) => {
      if (id === member) throw new Error('no answer');
      return isGone(id);
    });
    expect(await nightly(deps(w))).toMatchObject({ accounts: 1 });
    expect(await leftOf(member)).toEqual(before);
    expect(await leftOf(u('admin'))).toEqual({});
  });

  it('never takes an account for gone because a list did not name it', async () => {
    vi.spyOn(w.directory, 'emails').mockResolvedValue(new Map([[u('owner'), 'owner@plan.test']]));
    const before = await leftOf(member);
    expect(await nightly(deps(w))).toMatchObject({ accounts: 0 });
    expect(await leftOf(member)).toEqual(before);
  });

  const manyGone = async (count: number) => {
    const names = Array.from({ length: count }, (_, i) => `gone ${i}`);
    for (const name of names) await w.mkUser(name);
    for (const name of names) w.users.delete(u(name));
    return names;
  };
  const untouched = async (run: () => Promise<Record<string, number>>, held: number, ids: readonly string[]) => {
    const everything = async () => Promise.all(TABLES.map((spec) => w.store.list(spec, [])));
    const before = await everything();
    expect(await run()).toMatchObject({ accounts: 0, accounts_held: held });
    expect(await everything()).toEqual(before);
    const line = logged.find((l) => ids.every((id) => l.includes(id)));
    expect(line).toContain(String(held));
  };

  it('cleans up after five accounts in one night, and after none of them when there are more', async () => {
    const names = await manyGone(6);
    await untouched(() => nightly(deps(w)), 6, names.map(u));
    await w.ok('service', del('user_profiles', [['id', u(names[0]!)]]));
    expect(await nightly(deps(w))).toMatchObject({ accounts: 5, accounts_held: 0 });
  });

  it('counts an account it could not ask about as one that may be gone', async () => {
    const names = await manyGone(6);
    const isGone = w.directory.isGone.bind(w.directory);
    vi.spyOn(w.directory, 'isGone').mockImplementation(async (id) => {
      if (id === u(names[0]!)) throw new Error('no answer');
      return isGone(id);
    });
    await untouched(() => nightly(deps(w)), 6, names.map(u));
  });

  it('decides about none when there is no time to ask about all of them', async () => {
    const names = await manyGone(30);
    const isGone = w.directory.isGone.bind(w.directory);
    vi.spyOn(w.directory, 'isGone').mockImplementation(async (id) => {
      w.clock += 5_000;
      return isGone(id);
    });
    await untouched(() => nightly(deps(w)), 30, names.map(u));
  });

  it('touches nothing when Appwrite lists no account at all', async () => {
    w.users.clear();
    await untouched(() => nightly(deps(w)), 3, ['owner', 'admin', 'member'].map(u));
  });

  it('stops in time, and the next night does the rest', async () => {
    const names = await manyGone(5);
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementation(async (writes, guards) => {
      await commit(writes, guards);
      if (writes.length) w.clock += 4_000;
    });
    const first = (await nightly(deps(w))).accounts!;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(names.length);
    let cleaned = first;
    for (let night = 0; night < 10; night++) cleaned += (await nightly(deps(w))).accounts!;
    expect(cleaned).toBe(names.length);
  });

  it('makes a profile say again whether the person is on a team', async () => {
    await w.mkUser('alone');
    await w.update('user_profiles', { is_team_member: true }, [{ column: 'id', op: 'eq', value: u('alone') }]);
    await w.update('user_profiles', { is_team_member: false }, [{ column: 'id', op: 'eq', value: member }]);
    expect(await nightly(deps(w))).toMatchObject({ is_team_member: 2 });
    expect(await w.row('user_profiles', { id: u('alone') })).toMatchObject({ is_team_member: false });
    expect(await w.row('user_profiles', { id: member })).toMatchObject({ is_team_member: true });
    expect(await nightly(deps(w))).toMatchObject({ is_team_member: 0 });
  });
});

describe('live access every night', () => {
  const lab = u('tv:lab');
  const vaultRows = async () => [await w.rows('team_vaults'), await w.rows('team_vault_members'), await w.rows('team_members')];

  beforeEach(async () => {
    await w.mkUser('outsider', 'team');
    await w.mkVault('company', 'lab', 'admin');
    await w.addVaultMember('lab', 'admin', 'admin');
  });

  it('is taken from whom no vault row backs, given to whom one does, and counted', async () => {
    const rows = await vaultRows();
    const right = [w.teams.readers(office), w.teams.readers(lab)];
    expect(await nightly(deps(w))).toMatchObject({ live_access: 0 });
    w.teams.join(office, u('outsider'), ['editor']);
    w.teams.forget(member);
    expect([w.teams.readers(office), w.teams.readers(lab)]).not.toEqual(right);
    expect(await nightly(deps(w))).toMatchObject({ live_access: 1 });
    expect([w.teams.readers(office), w.teams.readers(lab)]).toEqual(right);
    expect(await vaultRows()).toEqual(rows);
    expect(await nightly(deps(w))).toMatchObject({ live_access: 0 });
  });

  it('is not counted for an account that is gone and that Appwrite still lists', async () => {
    w.users.delete(member);
    vi.spyOn(w.directory, 'isGone').mockRejectedValue(new Error('no answer'));
    expect(await nightly(deps(w))).toMatchObject({ live_access: 0 });
  });

  it('goes on with the other vaults when one cannot be settled', async () => {
    for (const id of [office, lab]) w.teams.join(id, u('outsider'), ['editor']);
    const sync = w.fx.syncVaultMembership;
    vi.spyOn(w.fx, 'syncVaultMembership').mockImplementation(async (id, members) => {
      if (id === office) throw new Error('no answer');
      return sync(id, members);
    });
    expect(await nightly(deps(w))).toMatchObject({ live_access: 1 });
    expect(Object.keys(w.teams.readers(lab))).not.toContain(u('outsider'));
    expect(logged.some((line) => line.includes(office))).toBe(true);
  });

  it('is corrected also in a night when Appwrite does not list the accounts', async () => {
    w.teams.join(office, u('outsider'), ['editor']);
    vi.spyOn(w.directory, 'openSince').mockRejectedValue(new Error('no answer'));
    vi.spyOn(w.directory, 'emails').mockRejectedValue(new Error('no answer'));
    expect(await nightly(deps(w))).toMatchObject({ is_team_member: 0, live_access: 1, jobs_failed: 2 });
    expect(Object.keys(w.teams.readers(office))).not.toContain(u('outsider'));
    expect(logged.filter((line) => line.includes('not done: no answer'))).toHaveLength(2);
  });

  it('is looked at within the time of the function, and another night begins with other vaults', async () => {
    for (let i = 0; i < 40; i++) await w.mkVault('company', `more ${i}`, 'admin');
    const looked: string[] = [];
    vi.spyOn(w.fx, 'syncVaultMembership').mockImplementation(async (id) => {
      looked.push(id);
      w.clock += 1_500;
      return false;
    });
    await nightly(deps(w));
    const first = looked.splice(0);
    expect(first.length).toBeGreaterThan(9);
    expect(first.length).toBeLessThan(42);
    const seen = new Set(first);
    for (let night = 0; night < 20; night++) {
      w.clock += DAY_MS;
      await nightly(deps(w));
    }
    for (const id of looked) seen.add(id);
    expect(seen.size).toBe(42);
  });
});

describe('a team whose owner deleted their account', () => {
  const ownerLeaves = async () => {
    w.users.delete(u('owner'));
    await userDeleted(deps(w), u('owner'));
  };

  it('has an owner that no account can be, and goes on with its members, admins and plan', async () => {
    const seats = (await w.rows('team_members')).filter((m) => m.user_id !== u('owner'));
    await ownerLeaves();
    expect(await w.row('teams', { id: company })).toMatchObject({ owner_id: NO_ACCOUNT, stripe_subscription_id: 'sub_company' });
    expect(await w.rows('team_members')).toEqual(seats);
    expect(await affected(w, 'member', sel('vault_entries'))).toBe(0);
    expect(await w.ok('member', sel('team_vaults'))).toMatchObject([{ id: office }]);
    await w.mkUser('new', 'team');
    await w.addMember('company', 'new');
    await w.ok('service', del('team_members', [['user_id', u('new')]]));
  });

  it('is not owned by a new account with the ID of the old one', async () => {
    await ownerLeaves();
    await w.mkUser('owner');
    expect(await w.ok('owner', sel('teams'))).toEqual([]);
    expect(await w.ok('owner', sel('team_vaults'))).toEqual([]);
    expect(await affected(w, 'owner', upd('teams', { name: 'New' }, [['id', company]]))).toBe(0);
  });

  it('can still end', async () => {
    await ownerLeaves();
    await w.ok('service', del('team_members', [['team_id', company]]));
    await w.ok('service', { kind: 'rpc', fn: 'finish_team_dissolution', args: { p_team_id: company, p_subscription_id: 'sub_company' } });
    expect(await w.row('teams', { id: company })).toMatchObject({ owner_id: NO_ACCOUNT, stripe_subscription_id: null });
  });

  it('is named in the log while it has a plan, that day and every night', async () => {
    await ownerLeaves();
    const about = () => logged.filter((line) => line.includes(company));
    expect(about()).toHaveLength(1);
    await nightly(deps(w));
    expect(about()).toHaveLength(2);
    await w.ok('service', del('team_members', [['team_id', company]]));
    await w.ok('service', upd('teams', { stripe_subscription_id: null }, [['id', company]]));
    await nightly(deps(w));
    expect(about()).toHaveLength(2);
  });

  it('gets that owner from nobody but the server itself', async () => {
    const team: Row = { id: u('team:x'), name: 'x', slug: 'x', owner_id: NO_ACCOUNT };
    expect(await w.err('service', ins('teams', team))).toMatch(/^22P02/);
    expect(await w.err('service', upd('teams', { owner_id: NO_ACCOUNT }, [['id', company]]))).toMatch(/^22P02/);
  });
});

describe('an ended team of a deleted account', () => {
  const ended = u('team:ended');
  const attic = u('tv:attic');

  beforeEach(async () => {
    await w.mkTeam('ended', 'owner');
    await w.addMember('ended', 'owner', 'admin');
    await w.mkVault('ended', 'attic', 'owner');
    await w.addVaultMember('attic', 'owner', 'admin');
    await w.insert('vault_entries', Array.from({ length: 120 }, (_, i) => ({ vault_id: attic, name: `e${i}`, entry_type: 'ssh' })));
    await w.insert('vault_audit_log', { team_id: ended, team_vault_id: attic, actor_id: u('owner'), actor_email: '', action: 'vault_create' });
  });

  const end = () => w.update('teams', { stripe_subscription_id: null }, [{ column: 'id', op: 'eq', value: ended }]);
  const takeSeat = (who: string) => w.ok('service', del('team_members', [['team_id', ended], ['user_id', u(who)]]));
  const ownerLeaves = async () => {
    w.users.delete(u('owner'));
    await userDeleted(deps(w), u('owner'));
  };
  const about = () => logged.filter((line) => line.includes(ended));

  it('goes with its vaults when nobody else is on it, and the other team stays', async () => {
    await takeSeat('owner');
    await end();
    for (const who of ['owner', 'admin']) await w.update('user_profiles', { primary_team_id: ended }, [{ column: 'id', op: 'eq', value: u(who) }]);
    await ownerLeaves();
    expect(await w.row('teams', { id: ended })).toBeNull();
    expect(await w.rows('team_vaults')).toMatchObject([{ id: office }]);
    for (const table of ['vault_entries', 'vault_audit_log']) expect([table, await w.rows(table)]).toEqual([table, []]);
    expect(await w.row('user_profiles', { id: u('admin') })).toMatchObject({ primary_team_id: null });
    expect(await w.row('teams', { id: company })).toMatchObject({ owner_id: NO_ACCOUNT });
    expect(about()).toHaveLength(1);
  });

  it('is found again when its clean-up stopped half way', async () => {
    await takeSeat('owner');
    await end();
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementation(async (writes, guards) => {
      await commit(writes.slice(0, 100), guards);
      if (writes.length > 100) throw new Error('connection lost');
    });
    w.users.delete(u('owner'));
    await expect(userDeleted(deps(w), u('owner'))).rejects.toThrow('connection lost');
    vi.mocked(w.store.commit).mockRestore();
    expect(await w.row('teams', { id: ended })).toMatchObject({ owner_id: u('owner') });
    await userDeleted(deps(w), u('owner'));
    expect(await w.row('teams', { id: ended })).toBeNull();
    expect(await w.rows('vault_entries')).toEqual([]);
  });

  it.each(['plan', 'seat', 'vault member'])('stays and is named in the log when it has a %s', async (left) => {
    if (left === 'seat') await w.addMember('ended', 'member');
    if (left === 'vault member') await w.addVaultMember('attic', 'member', 'viewer');
    if (left !== 'plan') {
      const team = tableSpec('teams');
      const row = (await w.row('teams', { id: ended }))!;
      await w.store.commit([{ kind: 'update', spec: team, rowId: rowIdFor(team, row), row: { ...row, stripe_subscription_id: null }, columns: ['stripe_subscription_id'] }], new Map());
    }
    await ownerLeaves();
    expect(await w.row('teams', { id: ended })).toMatchObject({ owner_id: NO_ACCOUNT });
    expect(await w.rows('vault_entries')).toHaveLength(120);
    expect(about()).toHaveLength(1);
  });

  it('stays when support gives it another owner while the clean-up runs', async () => {
    await takeSeat('owner');
    await end();
    const list = w.store.list.bind(w.store);
    let moved = false;
    vi.spyOn(w.store, 'list').mockImplementation(async (spec, filters) => {
      const rows = await list(spec, filters);
      if (!moved && spec.name === 'teams' && filters.some((f) => f.column === 'owner_id')) {
        moved = true;
        await w.update('teams', { owner_id: u('admin') }, [{ column: 'id', op: 'eq', value: ended }]);
      }
      return rows;
    });
    await ownerLeaves();
    expect(moved).toBe(true);
    expect(await w.row('teams', { id: ended })).toMatchObject({ owner_id: u('admin') });
    expect(await w.rows('vault_entries')).toHaveLength(120);
    expect(about()).toEqual([]);
  });
});

describe('a new account', () => {
  const account = (who: string, madeAgo = 5_000): NewUser => ({ $id: u(who), email: `${who}@plan.test`, $createdAt: new Date(w.clock - madeAgo).toISOString() });
  const ageRow = (table: string, column: string, created: string, ageMs: number, who: string) =>
    w.update(table, { [created]: new Date(w.clock - ageMs).toISOString() }, [{ column, op: 'eq', value: u(who) }]);

  it.each([['profile', 'member'], ['team', 'owner'], ['seat', 'member']])('is blocked when a %s from before it has its ID, and gets nothing', async (what, who) => {
    await ageRow('user_profiles', 'id', 'created_at', DAY_MS, who);
    await ageRow('teams', 'owner_id', 'created_at', DAY_MS, 'owner');
    await ageRow('team_members', 'user_id', 'joined_at', DAY_MS, who);
    if (what !== 'profile') await w.ok('service', del('user_profiles', [['id', u(who)]]));
    const before = await leftOf(u(who));
    await userCreated(deps(w), account(who));
    expect(w.blocked).toEqual([u(who)]);
    expect(logged.some((line) => line.includes(u(who)))).toBe(true);
    expect(await leftOf(u(who))).toEqual(before);
  });

  it.each([['teams', 'owner_id', 'created_at', 'owner'], ['team_members', 'user_id', 'joined_at', 'member'], ['team_vault_members', 'user_id', 'created_at', 'member']])(
    'is blocked when a row of %s from before it has its ID, also when its profile is new', async (table, column, made, who) => {
    for (const [t, c, m] of [['user_profiles', 'id', 'created_at'], ['teams', 'owner_id', 'created_at'], ['team_members', 'user_id', 'joined_at'], ['team_vault_members', 'user_id', 'created_at']] as const) {
      await ageRow(t, c, m, 1_000, t === 'teams' ? 'owner' : who);
    }
    await ageRow(table, column, made, DAY_MS, who);
    await userCreated(deps(w), account(who));
    expect(w.blocked).toEqual([u(who)]);
  });

  it('is named in the log with the teams and vaults of the older records, for support', async () => {
    await ageRow('team_members', 'user_id', 'joined_at', DAY_MS, 'member');
    await ageRow('team_vault_members', 'user_id', 'created_at', DAY_MS, 'member');
    await w.mkVault('company', 'lab', 'admin');
    await w.addVaultMember('lab', 'member', 'editor');
    await userCreated(deps(w), account('member'));
    const [line, ...more] = logged.filter((l) => l.includes(member));
    expect(more).toEqual([]);
    expect(line).toContain(company);
    expect(line).toContain(office);
    expect(line).not.toContain(u('tv:lab'));
    expect(line).toMatch(/support/i);
    expect(line).not.toMatch(/@/);
  });

  it('is not blocked when its event comes twice, with a team bought in between', async () => {
    w.users.set(u('buyer'), 'buyer@plan.test');
    await userCreated(deps(w), account('buyer'));
    await w.mkTeam('bought', 'buyer');
    await w.addMember('bought', 'buyer', 'admin');
    w.clock += 60_000;
    await userCreated(deps(w), account('buyer', 65_000));
    expect(w.blocked).toEqual([]);
    expect(await w.row('user_profiles', { id: u('buyer') })).toMatchObject({ display_name: 'buyer' });
  });

  it.each([[1_000, false], [61_000, true]])('with a profile written %i ms before it by our clock is blocked: %s', async (before, blocked) => {
    await ageRow('user_profiles', 'id', 'created_at', 5_000 + before, 'member');
    await userCreated(deps(w), account('member'));
    expect(w.blocked).toEqual(blocked ? [u('member')] : []);
  });

  it.each([['team', 'owner'], ['seat', 'member']])('is not blocked by a %s written a second before it by our clock', async (_what, who) => {
    await ageRow('teams', 'owner_id', 'created_at', 6_000, 'owner');
    await ageRow('team_members', 'user_id', 'joined_at', 6_000, who);
    await w.ok('service', del('user_profiles', [['id', u(who)]]));
    await userCreated(deps(w), account(who));
    expect(w.blocked).toEqual([]);
  });

  it('is not blocked when it was moved here with older rows', async () => {
    await ageRow('user_profiles', 'id', 'created_at', 200 * DAY_MS, 'member');
    await userCreated(deps(w), account('member', 60 * DAY_MS));
    expect(w.blocked).toEqual([]);
  });
});

describe('new accounts every night', () => {
  const AFTER_THE_MOVE = Date.parse('2026-12-01T12:00:00.000Z');
  /** An account made now, whose profile is a day older. */
  const withOlderProfile = async (who: string) => {
    if (!w.users.has(u(who))) await w.mkUser(who);
    await w.update('user_profiles', { created_at: new Date(w.clock - DAY_MS).toISOString() }, [{ column: 'id', op: 'eq', value: u(who) }]);
    w.made.set(u(who), w.clock);
  };

  beforeEach(() => void (w.clock = AFTER_THE_MOVE));

  it('are checked as when they were made, however long ago that was, and blocked once', async () => {
    await withOlderProfile('member');
    w.made.set(u('admin'), Date.parse('2026-10-14T00:00:00.000Z'));
    w.clock += 40 * DAY_MS;
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 1, accounts_not_blocked: 0 });
    expect(w.blocked).toEqual([member]);
    expect(logged.some((line) => line.includes(member) && line.includes(company))).toBe(true);
    logged = [];
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 0 });
    expect(logged.some((line) => line.includes(member))).toBe(false);
  });

  it('are left alone with records of their own, and when they moved here', async () => {
    await w.mkUser('newer');
    w.made.set(u('newer'), w.clock - 1_000);
    for (const who of ['owner', 'admin', 'member']) w.made.set(u(who), Date.parse('2026-10-17T00:00:00.000Z'));
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 0, accounts_not_blocked: 0 });
    expect(w.blocked).toEqual([]);
  });

  const made = (table: string, column: string, created: string, who: string, ago: number) =>
    w.update(table, { [created]: new Date(w.clock - ago).toISOString() }, [{ column, op: 'eq', value: u(who) }]);

  it('are left alone with a profile of their own, whatever the date of their other records', async () => {
    w.made.set(u('admin'), w.clock);
    w.made.set(member, w.clock);
    await made('user_profiles', 'id', 'created_at', 'admin', 0);
    await made('user_profiles', 'id', 'created_at', 'member', 1_000);
    // Support gave admin a team that is older than their account.
    await w.update('teams', { owner_id: u('admin') }, [{ column: 'id', op: 'eq', value: company }]);
    await made('team_vault_members', 'user_id', 'created_at', 'member', 30 * DAY_MS);
    await made('team_members', 'user_id', 'joined_at', 'member', 30 * DAY_MS);
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 0, accounts_not_blocked: 0 });
    expect(w.blocked).toEqual([]);
  });

  it.each(['an older profile', 'no profile'])('are blocked for older records with %s', async (which) => {
    await withOlderProfile('member');
    await made('team_vault_members', 'user_id', 'created_at', 'member', DAY_MS);
    if (which === 'no profile') await w.ok('service', del('user_profiles', [['id', member]]));
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 1, accounts_not_blocked: 0 });
    expect(w.blocked).toEqual([member]);
  });

  describe('that have no profile, because their create event got lost', () => {
    const unfinished = (who: string, ago = 20 * DAY_MS) => {
      w.users.set(u(who), `${who}@plan.test`);
      w.made.set(u(who), w.clock - ago);
    };

    it('get the one they would have got then, once', async () => {
      unfinished('newer');
      w.effects.length = 0;
      expect(await nightly(deps(w))).toMatchObject({ profiles_made: 1, profiles_not_made: 0, accounts_blocked: 0 });
      const free = (await w.rows('tiers')).find((t) => t.name === 'free')!;
      expect(await w.row('user_profiles', { id: u('newer') })).toMatchObject({ tier_id: free.id, display_name: 'newer', is_team_member: false });
      expect(w.effects.filter(({ kind }) => kind === 'new-profile')).toHaveLength(1);
      expect(await nightly(deps(w))).toMatchObject({ profiles_made: 0, profiles_not_made: 0 });
    });

    it('do not keep each other waiting when one cannot get it', async () => {
      for (const who of ['first', 'second']) unfinished(who);
      vi.spyOn(w.store, 'commit').mockRejectedValueOnce(new Error('connection lost'));
      expect(await nightly(deps(w))).toMatchObject({ profiles_made: 1, profiles_not_made: 1 });
      expect(await w.row('user_profiles', { id: u('second') })).not.toBeNull();
      expect(logged.some((line) => line.includes(u('first')))).toBe(true);
      expect(await nightly(deps(w)), 'and the next night does the rest').toMatchObject({ profiles_made: 1, profiles_not_made: 0 });
    });

    it('get none when older records have their ID, because then they are blocked', async () => {
      await withOlderProfile('member');
      await made('team_vault_members', 'user_id', 'created_at', 'member', DAY_MS);
      await w.ok('service', del('user_profiles', [['id', member]]));
      expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 1, profiles_made: 0 });
      expect(await w.row('user_profiles', { id: member })).toBeNull();
    });
  });

  it('are blocked up to five in one night, and none of them when there are more', async () => {
    const names = Array.from({ length: 6 }, (_, i) => `new ${i}`);
    for (const name of names) await withOlderProfile(name);
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 0, accounts_not_blocked: 6 });
    expect(w.blocked).toEqual([]);
    expect(logged.some((line) => names.every((name) => line.includes(u(name))))).toBe(true);
    w.made.delete(u(names[0]!));
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 5, accounts_not_blocked: 0 });
  });

  it('are blocked also when one of them cannot be', async () => {
    for (const who of ['admin', 'member']) await withOlderProfile(who);
    const blockOne = w.fx.blockAccount;
    vi.spyOn(w.fx, 'blockAccount').mockImplementation(async (id) => {
      if (id === u('admin')) throw new Error('no answer');
      return blockOne(id);
    });
    expect(await nightly(deps(w))).toMatchObject({ accounts_blocked: 1, accounts_not_blocked: 1 });
    expect(w.blocked).toEqual([member]);
  });

  it('are listed page by page, without the ones that are blocked already', async () => {
    const all = Array.from({ length: 250 }, (_, i) => ({ $id: `a${i}`, $createdAt: w.nowIso, status: true }));
    const asked: string[][] = [];
    const users = {
      list: async ({ queries }: { queries: string[] }) => {
        asked.push(queries);
        const cursor = queries.map((q) => JSON.parse(q)).find((q) => q.method === 'cursorAfter')?.values[0];
        const from = cursor ? all.findIndex((a) => a.$id === cursor) + 1 : 0;
        return { users: all.slice(from, from + 100) };
      },
    };
    expect((await openAccountsSince(users as never, w.nowIso)).map((a) => a.$id)).toEqual(all.map((a) => a.$id));
    expect(asked).toHaveLength(3);
    for (const queries of asked) {
      const parsed = queries.map((q) => JSON.parse(q));
      expect(parsed).toContainEqual({ method: 'equal', attribute: 'status', values: [true] });
      expect(parsed).toContainEqual({ method: 'greaterThanEqual', attribute: '$createdAt', values: [w.nowIso] });
    }
  });
});

describe('blocking an account', () => {
  it('ends its sessions once it can make no new one', async () => {
    const steps: unknown[] = [];
    await blockAccount({
      updateStatus: async (args: unknown) => void steps.push(args),
      deleteSessions: async (args: unknown) => void steps.push(['sessions', args]),
    } as never, member);
    expect(steps).toEqual([{ userId: member, status: false }, ['sessions', { userId: member }]]);
  });
});
