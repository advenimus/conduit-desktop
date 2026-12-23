import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rowIdFor } from '../../src/api/codec.ts';
import { tableSpec } from '../../src/schema/tables.ts';
import { memberArgs } from '../team-member.ts';
import { World, u } from './harness.ts';
import { del, ins } from './requests.ts';

const vault = u('tv:office');
const readers = (roles: Record<string, string>) => Object.fromEntries(Object.entries(roles).map(([who, role]) => [u(who), role]));

describe('who receives the live rows of a team vault', () => {
  let w: World;

  beforeEach(async () => {
    w = await World.create();
    for (const who of ['admin', 'editor', 'outsider']) await w.mkUser(who, 'team');
    await w.mkTeam('company', 'admin');
    await w.addMember('company', 'admin', 'admin');
    await w.addMember('company', 'editor');
  });

  it('is only its members, whoever made its Appwrite team', async () => {
    w.teams.makeAs(u('outsider'), vault);
    await w.mkVault('company', 'office', 'admin');
    await w.addVaultMember('office', 'admin', 'admin');
    expect(w.teams.readers(vault)).toEqual(readers({ admin: 'admin' }));
  });

  it('counts a member whose invitation was never confirmed as missing', async () => {
    await w.mkVault('company', 'office', 'admin');
    w.teams.join(vault, u('admin'), ['admin'], false);
    await w.addVaultMember('office', 'admin', 'admin');
    expect(w.teams.readers(vault)).toEqual(readers({ admin: 'admin' }));
  });

  it('stays right when two changes to the vault reach Appwrite at the same moment', async () => {
    await w.mkVault('company', 'office', 'admin');
    w.teams.beforeAdd = () => w.addVaultMember('office', 'admin', 'admin');
    await w.addVaultMember('office', 'editor', 'editor');
    expect(w.teams.readers(vault)).toEqual(readers({ admin: 'admin', editor: 'editor' }));
  });

  it('does not wait for an account that no longer exists', async () => {
    await w.mkVault('company', 'office', 'admin');
    await w.addVaultMember('office', 'editor', 'editor');
    w.users.delete(u('editor'));
    await w.addVaultMember('office', 'admin', 'admin');
    await w.ok('service', del('team_vault_members', [['user_id', u('editor')]]));
    expect(w.teams.readers(vault)).toMatchObject(readers({ admin: 'admin' }));
  });

  it('still follows every change while Appwrite lists accounts that were deleted', async () => {
    await w.mkVault('company', 'office', 'admin');
    await w.addMember('company', 'outsider');
    for (const who of ['editor', 'outsider']) {
      await w.addVaultMember('office', who, 'editor');
      w.users.delete(u(who));
      await w.ok('service', del('team_vault_members', [['user_id', u(who)]]));
    }
    await w.mkUser('stranger');
    w.teams.join(vault, u('stranger'), ['owner']);
    await w.addVaultMember('office', 'admin', 'admin');
    const read = Object.entries(w.teams.readers(vault)).filter(([id]) => w.users.has(id));
    expect(Object.fromEntries(read)).toEqual(readers({ admin: 'admin' }));
  });

  it('adds the others when the row of a deleted account is still there', async () => {
    await w.mkVault('company', 'office', 'admin');
    await w.addVaultMember('office', 'editor', 'editor');
    w.users.delete(u('editor'));
    w.teams.forget(u('editor'));
    await w.addVaultMember('office', 'admin', 'admin');
    expect(w.teams.readers(vault)).toEqual(readers({ admin: 'admin' }));
  });

  it('is settled before anyone can see the vault: its Appwrite team is taken by then', async () => {
    let taken: boolean | null = null;
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
      taken = w.teams.exists(vault);
      await commit(writes, guards);
    });
    await w.mkVault('company', 'office', 'admin');
    expect(taken).toBe(true);
  });

  it('has no vault to protect when Appwrite cannot take its team', async () => {
    w.teams.down = true;
    const { p_wrap } = memberArgs('', u('admin'), 'admin');
    const answer = await w.call('admin', { kind: 'rpc', fn: 'create_team_vault', args: { p_team_id: u('team:company'), p_name: 'Office', p_description: null, p_wrap } });
    expect(answer.body.error).toMatchObject({ code: '58000', hint: 'vault_team_unavailable' });
    expect(await w.rows('team_vaults')).toEqual([]);
  });

  it('is repaired in place by a reconcile, and the real members keep receiving meanwhile', async () => {
    await w.mkVault('company', 'office', 'admin');
    await w.addVaultMember('office', 'admin', 'admin');
    await w.addVaultMember('office', 'editor', 'editor');
    for (let i = 0; i < 120; i++) w.teams.join(vault, u(`stranger ${i}`), ['viewer']);
    for (let i = 0; i < 120; i++) w.users.set(u(`stranger ${i}`), `s${i}@plan.test`);
    w.teams.history.length = 0;
    await w.ok('service', { kind: 'rpc', fn: 'reconcile_vault_membership', args: { p_vault_id: vault, p_user_id: u('admin') } });
    expect(w.teams.readers(vault)).toEqual(readers({ admin: 'admin', editor: 'editor' }));
    for (const during of w.teams.history) expect(during).toMatchObject(readers({ admin: 'admin', editor: 'editor' }));
  });

  it('includes everyone in a vault with more members than one page of Appwrite holds', async () => {
    const names = Array.from({ length: 101 }, (_, i) => `member ${i}`);
    for (const name of names) await w.mkUser(name, 'team');
    await w.update('teams', { max_seats: 200 }, [{ column: 'id', op: 'eq', value: u('team:company') }]);
    await w.insert('team_members', names.map((name) => ({ team_id: u('team:company'), user_id: u(name), role: 'member' })));
    await w.mkVault('company', 'office', 'admin');
    await w.insert('team_vault_members', names.map((name) => ({ team_vault_id: vault, user_id: u(name), role: 'viewer' })));
    expect(Object.keys(w.teams.readers(vault))).toHaveLength(101);
  });

  it('is settled once per vault when a whole team leaves in one request', async () => {
    const names = Array.from({ length: 10 }, (_, i) => `member ${i}`);
    for (const name of names) await w.mkUser(name, 'team');
    await w.update('teams', { max_seats: 12 }, [{ column: 'id', op: 'eq', value: u('team:company') }]);
    for (const name of names) await w.addMember('company', name);
    for (const name of ['office', 'lab']) {
      await w.mkVault('company', name, 'admin');
      for (const who of ['admin', 'editor', ...names]) await w.addVaultMember(name, who, 'editor');
    }
    const sync = vi.spyOn(w.fx, 'syncVaultMembership');
    await w.ok('service', del('team_members', [['team_id', u('team:company')]]));
    expect(sync.mock.calls.map(([id]) => id).sort()).toEqual([vault, u('tv:lab')].sort());
    const owner = readers({ admin: 'editor' });
    expect([w.teams.readers(vault), w.teams.readers(u('tv:lab'))]).toEqual([owner, owner]);
  });

  it('leaves out a vault row whose person is no longer on the team', async () => {
    await w.mkVault('company', 'office', 'admin');
    await w.addVaultMember('office', 'editor', 'editor');
    const seat = (await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u('editor') }]))[0]!;
    await w.store.commit([{ kind: 'delete', spec: tableSpec('team_members'), rowId: rowIdFor(tableSpec('team_members'), seat), row: null }], new Map());
    await w.addVaultMember('office', 'admin', 'admin');
    expect(w.teams.readers(vault)).toEqual(readers({ admin: 'admin' }));
  });

  it('is reported as unconfirmed while someone else is still in it', async () => {
    await w.mkVault('company', 'office', 'admin');
    w.teams.join(vault, u('outsider'), ['owner']);
    vi.spyOn(w.teams.service, 'deleteMembership').mockResolvedValue({});
    expect(await w.err('service', ins('team_vault_members', { team_vault_id: vault, user_id: u('admin'), role: 'admin' }))).toMatch(/^58000/);
  });
});
