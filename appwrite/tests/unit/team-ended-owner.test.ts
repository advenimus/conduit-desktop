import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Ctx } from '../../src/api/context.ts';
import type { ApiRequest } from '../../src/api/handler.ts';
import { userDeleted } from '../../src/api/jobs.ts';
import { planAllows } from '../../src/api/rpc/plan-feature.ts';
import { UnitOfWork } from '../../src/api/uow.ts';
import { SEED_TIERS } from '../../src/schema/seed.ts';
import { tableSpec } from '../../src/schema/tables.ts';
import { memberArgs } from '../team-member.ts';
import { u, World } from './harness.ts';
import { affected, del, ins, sel, upd } from './requests.ts';

const company = u('team:company');
const office = u('tv:office');
const lab = u('tv:lab');
const sub = 'sub_company';
const PEOPLE = ['owner', 'admin', 'member'] as const;
const VAULT_ROWS = [
  ['team_vaults', 'id'], ['team_vault_members', 'team_vault_id'], ['vault_key_wraps', 'team_vault_id'], ['vault_entries', 'vault_id'],
  ['vault_folders', 'vault_id'], ['vault_password_history', 'vault_id'], ['vault_folder_permissions', 'vault_id'],
] as const;

const addTo = (vault: string, who: string, role: 'admin' | 'editor' = 'admin'): ApiRequest => ({
  kind: 'rpc', fn: 'add_team_vault_member', args: memberArgs(vault, u(who), role),
});
const save = (entry: string, vault: string, folder: string | null = null): ApiRequest => ({
  kind: 'rpc', fn: 'upsert_vault_entry_versioned',
  args: { p_key_version: 1, p_id: u(`entry:${entry}`), p_vault_id: vault, p_name: 'edited', p_entry_type: 'ssh', p_folder_id: folder },
});
const rowsOf = async (w: World, who: string, vault: string): Promise<Record<string, number>> =>
  Object.fromEntries(await Promise.all(VAULT_ROWS.map(async ([table, column]) => [table, await affected(w, who, sel(table, [[column, vault]]))])));
const nothing = Object.fromEntries(VAULT_ROWS.map(([table]) => [table, 0]));

/** The office holds the owner and a member; the lab only the other admin. */
async function setup(): Promise<World> {
  const w = await World.create();
  for (const who of [...PEOPLE, 'outsider']) await w.mkUser(who, who === 'outsider' ? 'free' : 'team');
  await w.mkTeam('company', 'owner', 5, sub);
  for (const who of PEOPLE) {
    await w.addMember('company', who, who === 'member' ? 'member' : 'admin');
    await w.update('user_profiles', { primary_team_id: company, stripe_subscription_id: sub }, [{ column: 'id', op: 'eq', value: u(who) }]);
  }
  for (const [name, admin] of [['office', 'owner'], ['lab', 'admin']] as const) {
    const vault = await w.mkVault('company', name, admin);
    await w.ok(admin, addTo(vault, admin));
    await w.insert('vault_folders', { id: u(`folder:${name}`), vault_id: vault, name: 'F' });
    await w.insert('vault_entries', { id: u(`entry:${name}`), vault_id: vault, name, entry_type: 'ssh' });
    await w.insert('vault_password_history', { vault_id: vault, entry_id: u(`entry:${name}`), username: 'root', changed_by: u(admin) });
    await w.insert('vault_folder_permissions', { vault_id: vault, folder_id: u(`folder:${name}`), user_id: u(admin), role: 'editor' });
  }
  await w.ok('owner', addTo(office, 'member', 'editor'));
  return w;
}

/** The website takes the rows out itself; the RPCs do it with the plan. */
const ENDINGS: Record<string, (w: World) => Promise<void>> = {
  'by the website': async (w) => {
    for (const who of PEOPLE) await w.ok('service', del('team_members', [['team_id', company], ['user_id', u(who)]]));
    await w.update('teams', { stripe_subscription_id: null }, [{ column: 'id', op: 'eq', value: company }]);
  },
  'by the RPCs': async (w) => {
    for (const seat of await w.rows('team_members', [{ column: 'team_id', op: 'eq', value: company }])) {
      await w.ok('service', {
        kind: 'rpc', fn: 'remove_team_member',
        args: { p_team_id: company, p_user_id: seat.user_id, p_member_id: seat.id, p_subscription_id: sub, p_admin_id: null },
      });
    }
    await w.ok('service', { kind: 'rpc', fn: 'finish_team_dissolution', args: { p_team_id: company, p_subscription_id: sub } });
  },
};

describe.each(Object.keys(ENDINGS))('the owner of a team that ended %s', (how) => {
  let w: World;

  beforeEach(async () => {
    w = await setup();
    await ENDINGS[how]!(w);
  });

  it('still reads the team and the vaults they were in, with their own key', async () => {
    expect(await w.ok('owner', sel('teams'))).toMatchObject([{ id: company, stripe_subscription_id: null }]);
    expect(await w.ok('owner', sel('team_vaults'))).toMatchObject([{ id: office }]);
    expect(await rowsOf(w, 'owner', office)).toEqual({ ...Object.fromEntries(VAULT_ROWS.map(([table]) => [table, 1])), vault_folder_permissions: 0 });
    expect(await w.ok('owner', sel('vault_key_wraps'))).toMatchObject([{ team_vault_id: office, user_id: u('owner'), key_version: 1 }]);
    const listed = { ...sel('team_vault_members', [['user_id', u('owner')]]), select: '*, team_vaults(*)' } as ApiRequest;
    expect(await w.ok('owner', listed)).toMatchObject([{ role: 'admin', team_vaults: { id: office, team_id: company } }]);
  });

  it('is admin of the vaults they kept, whatever they were, and held back in no folder', async () => {
    for (const role of ['viewer', 'editor'] as const) {
      const w = await setup();
      await w.update('team_vault_members', { role }, [{ column: 'team_vault_id', op: 'eq', value: office }, { column: 'user_id', op: 'eq', value: u('owner') }]);
      await w.ok('service', del('vault_folder_permissions', [['vault_id', office]]));
      await w.insert('vault_folder_permissions', { vault_id: office, folder_id: u('folder:office'), user_id: u('owner'), role: 'viewer' });
      await ENDINGS[how]!(w);
      expect(await w.rows('team_vault_members')).toMatchObject([{ team_vault_id: office, user_id: u('owner'), role: 'admin' }]);
      expect(await w.rows('vault_folder_permissions', [{ column: 'user_id', op: 'eq', value: u('owner') }])).toEqual([]);
      expect(w.teams.readers(office)).toEqual({ [u('owner')]: 'admin' });
      expect(await w.ok('owner', save('office', office, u('folder:office')))).toEqual([{ success: true, current_version: 2 }]);
      expect(await affected(w, 'owner', { ...del('vault_entries', [['id', u('entry:office')]]), key_version: 1 } as ApiRequest)).toBe(1);
    }
  });

  it('edits and adds entries, and takes the lock their app needs', async () => {
    expect(await w.ok('owner', save('office', office))).toEqual([{ success: true, current_version: 2 }]);
    expect(await w.ok('owner', save('another', office))).toEqual([{ success: true, current_version: 1 }]);
    await w.ok('owner', ins('vault_locks', { vault_id: office, locked_by: u('owner'), expires_at: w.nowIso }));
  });

  it('leaves everybody else with nothing, vault admins of the team included', async () => {
    for (const who of ['member', 'admin', 'outsider']) {
      for (const vault of [office, lab]) expect({ who, rows: await rowsOf(w, who, vault) }).toEqual({ who, rows: nothing });
      expect(await w.ok(who, sel('teams'))).toEqual([]);
      expect(await w.err(who, save('office', office))).toMatch(/^42501/);
    }
  });

  it('gives them nothing in a vault they were never in', async () => {
    expect(await rowsOf(w, 'owner', lab)).toEqual(nothing);
    expect(await w.err('owner', save('lab', lab))).toMatch(/^42501/);
    expect(await w.err('owner', addTo(lab, 'owner'))).toMatch(/^42501/);
  });

  it('gives them no seat and no paid feature', async () => {
    expect(await w.rows('team_members')).toEqual([]);
    const free = SEED_TIERS.find((t) => t.name === 'free')!.id;
    await w.update('user_profiles', { tier_id: free }, [{ column: 'id', op: 'eq', value: u('owner') }]);
    expect(await w.row('user_profiles', { id: u('owner') })).toMatchObject({ is_team_member: false });
    const ctx = new Ctx(w.caller('owner'), new UnitOfWork(w.store, w.clock), w.directory);
    for (const feature of ['scheduled_chats_enabled', 'pairing_enabled', 'cloud_sync_enabled']) {
      expect([feature, await planAllows(ctx, u('owner'), feature)]).toEqual([feature, false]);
    }
  });

  it('lets them add nobody, not even someone on another team of theirs', async () => {
    await w.mkTeam('second', 'owner');
    await w.addMember('second', 'owner', 'admin');
    await w.addMember('second', 'outsider');
    for (const who of ['member', 'outsider']) expect(await w.err('owner', addTo(office, who))).toMatch(/^42501/);
    expect(await affected(w, 'owner', upd('team_vaults', { team_id: u('team:second') }, [['id', office]]))).toBe(0);
    expect(await w.err('service', ins('team_members', { team_id: company, user_id: u('owner'), role: 'admin' }))).toMatch(/^23514 team_inactive/);
  });

  it('lets them make, rename, delete or rekey no vault, and not rename the team', async () => {
    const { p_wrap } = memberArgs('', u('owner'), 'admin');
    expect(await w.err('owner', { kind: 'rpc', fn: 'create_team_vault', args: { p_team_id: company, p_name: 'New', p_description: null, p_wrap } })).toMatch(/^42501/);
    expect(await affected(w, 'owner', upd('team_vaults', { name: 'New' }, [['id', office]]))).toBe(0);
    expect(await affected(w, 'owner', upd('teams', { name: 'New' }, [['id', company]]))).toBe(0);
    await w.mkVault('company', 'empty', 'owner');
    await w.addVaultMember('empty', 'owner', 'admin');
    expect(await affected(w, 'owner', del('team_vaults', [['id', u('tv:empty')]]))).toBe(0);
    await w.update('app_config', { value: true }, [{ column: 'key', op: 'eq', value: 'team_vault_rotation' }]);
    const rekey: ApiRequest = { kind: 'rpc', fn: 'rotate_team_vault_key', args: { p_vault_id: office, p_expected_version: 1, p_wraps: [], p_entries: [], p_history: [] } };
    expect(await w.err('owner', rekey)).toMatch(/^42501/);
  });

  it('shows them no audit log, no invitations, no people, and lets them change no team switch', async () => {
    await w.insert('vault_audit_log', { team_id: company, actor_id: u('admin'), actor_email: 'admin@plan.test', action: 'entry_view' });
    await w.insert('team_invitations', { team_id: company, email: 'new@plan.test', invited_by: u('admin') });
    await w.insert('user_public_keys', { user_id: u('member'), device_id: 'd', public_key_b64: 'pk' });
    for (const table of ['vault_audit_log', 'team_invitations', 'team_members', 'user_public_keys']) expect([table, await w.ok('owner', sel(table))]).toEqual([table, []]);
    expect(await w.err('owner', ins('vault_audit_log', { team_id: company, actor_id: u('owner'), action: 'entry_view' }))).toMatch(/^42501/);
    expect(await w.ok('owner', { kind: 'rpc', fn: 'get_team_members_with_email', args: { p_team_id: company } })).toEqual([]);
    for (const fn of ['set_team_agent_trust', 'set_team_agent_memory']) {
      expect(await w.err('owner', { kind: 'rpc', fn, args: { p_team_id: company, p_allowed: true } })).toMatch(/^42501/);
    }
  });

  it('is the only one who receives live rows', async () => {
    expect([w.teams.readers(office), w.teams.readers(lab)]).toEqual([{ [u('owner')]: 'admin' }, {}]);
    await w.ok('service', { kind: 'rpc', fn: 'reconcile_vault_membership', args: { p_vault_id: office, p_user_id: u('owner') } });
    expect(w.teams.readers(office)).toEqual({ [u('owner')]: 'admin' });
  });

  it('shares the vault again once the team has a plan and they are back on it', async () => {
    await w.update('teams', { stripe_subscription_id: 'sub_new' }, [{ column: 'id', op: 'eq', value: company }]);
    await w.addMember('company', 'owner', 'admin');
    await w.addMember('company', 'member');
    expect(await rowsOf(w, 'member', office)).toMatchObject({ vault_entries: 0, vault_key_wraps: 0 });
    await w.ok('owner', addTo(office, 'member', 'editor'));
    expect(await rowsOf(w, 'member', office)).toMatchObject({ vault_entries: 1, vault_key_wraps: 1 });
    expect(w.teams.readers(office)).toEqual({ [u('owner')]: 'admin', [u('member')]: 'editor' });
  });

  it('leaves nothing of theirs behind when their account goes', async () => {
    w.users.delete(u('owner'));
    await userDeleted({ store: w.store, files: w.files, directory: w.directory, effects: w.fx }, u('owner'));
    for (const table of ['team_vault_members', 'vault_key_wraps', 'vault_folder_permissions']) expect([table, await w.rows(table)]).toEqual([table, []]);
  });
});

describe('the owner of a living team without a seat in it', () => {
  it('uses the vault they are in, and changes nothing about who else is', async () => {
    const w = await setup();
    await w.ok('owner', addTo(office, 'admin'));
    await w.ok('service', del('team_members', [['team_id', company], ['user_id', u('owner')]]));
    const people = () => Promise.all(['team_vault_members', 'vault_key_wraps', 'vault_folder_permissions'].map((table) => w.rows(table)));
    const before = await people();
    const grant = { vault_id: office, folder_id: u('folder:office'), user_id: u('member'), role: 'viewer', granted_by: u('owner') };

    await w.ok('owner', save('office', office));
    expect(await w.err('owner', { kind: 'rpc', fn: 'remove_team_vault_member', args: { p_vault_id: office, p_user_id: u('admin') } })).toMatch(/^42501/);
    expect(await w.err('owner', ins('vault_folder_permissions', grant))).toMatch(/^42501/);
    expect(await affected(w, 'owner', upd('team_vault_members', { role: 'viewer' }, [['team_vault_id', office], ['user_id', u('admin')]]))).toBe(0);
    expect(await affected(w, 'owner', del('vault_folder_permissions', [['vault_id', office]]))).toBe(0);
    expect(await people()).toEqual(before);

    await w.addMember('company', 'outsider');
    expect(await w.err('owner', addTo(office, 'outsider'))).toMatch(/^42501/);

    await w.addMember('company', 'owner', 'admin');
    await w.ok('owner', { kind: 'rpc', fn: 'remove_team_vault_member', args: { p_vault_id: office, p_user_id: u('admin') } });
  });

  it('receives live rows for as long as they own the team, and the next owner from then on', async () => {
    const w = await setup();
    await w.insert('team_vault_members', { team_vault_id: office, user_id: u('outsider'), role: 'editor' });
    await w.ok('service', del('team_members', [['team_id', company], ['user_id', u('owner')]]));
    expect(w.teams.readers(office)).toEqual({ [u('owner')]: 'admin', [u('member')]: 'editor' });
    const rows = await w.rows('team_vault_members');
    const sync = vi.spyOn(w.fx, 'syncVaultMembership');
    await w.ok('service', upd('teams', { owner_id: u('outsider') }, [['id', company]]));
    expect(w.teams.readers(office)).toEqual({ [u('outsider')]: 'editor', [u('member')]: 'editor' });
    expect(await w.rows('team_vault_members')).toEqual(rows);
    expect(sync.mock.calls.map(([id]) => id)).toEqual([office]);
  });
});

describe('ending a team', () => {
  const takePlanOff = upd('teams', { stripe_subscription_id: null }, [['id', company]]);
  const stillOn = { code: '58000', message: expect.stringContaining('members are still on it'), hint: 'team_has_members' };

  it('keeps the plan while anyone is still on the team, and changes nothing of the vaults', async () => {
    const w = await setup();
    await w.ok('service', upd('team_vault_members', { role: 'viewer' }, [['team_vault_id', office], ['user_id', u('owner')]]));
    await w.ok('service', del('team_members', [['team_id', company], ['user_id', u('admin')]]));
    await w.ok('service', del('team_members', [['team_id', company], ['user_id', u('owner')]]));
    const everything = () => Promise.all([...VAULT_ROWS.map(([table]) => table), 'teams', 'team_members'].map((table) => w.rows(table)));
    const before = await everything();
    const sync = vi.spyOn(w.fx, 'syncVaultMembership');
    const answer = await w.call('service', takePlanOff);
    expect([answer.status, answer.body.error]).toMatchObject([503, stillOn]);
    expect(await everything()).toEqual(before);
    expect(sync).not.toHaveBeenCalled();
    await w.ok('service', del('team_members', [['team_id', company]]));
    await w.ok('service', takePlanOff);
    expect(await w.row('teams', { id: company })).toMatchObject({ stripe_subscription_id: null });
  });

  it.each(['the seat', 'the end'])('never leaves a member on a team without a plan when both come at once and %s is first', async (first) => {
    const w = await setup();
    await w.ok('service', del('team_members', [['team_id', company]]));
    const give = ins('team_members', { team_id: company, user_id: u('member') });
    const [slow, quick] = first === 'the seat' ? [takePlanOff, give] : [give, takePlanOff];
    const commit = w.store.commit.bind(w.store);
    let quickAnswer: Awaited<ReturnType<World['call']>> | undefined;
    vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
      quickAnswer = await w.call('service', quick);
      await commit(writes, guards);
    });
    const slowAnswer = await w.call('service', slow);
    expect(quickAnswer?.body.error).toBeNull();
    if (first === 'the seat') expect(slowAnswer.body.error).toMatchObject(stillOn);
    else expect(slowAnswer.body.error?.message).toMatch(/^team_inactive/);
    const plan = (await w.row('teams', { id: company }))!.stripe_subscription_id;
    expect([plan, (await w.rows('team_members')).length]).toEqual(first === 'the seat' ? [sub, 1] : [null, 0]);
  });

  it('waits until nobody who left receives live rows, whoever takes the plan off', async () => {
    const w = await setup();
    await w.ok('service', del('team_members', [['team_id', company]]));
    for (const [vault, who] of [[office, 'member'], [lab, 'admin']] as const) w.teams.join(vault, u(who), ['editor']);
    const release = upd('teams', { stripe_subscription_id: null }, [['id', company]]);
    w.teams.down = true;
    expect(await w.err('service', release)).toMatch(/^58000/);
    expect(await w.row('teams', { id: company })).toMatchObject({ stripe_subscription_id: sub });
    w.teams.down = false;
    await w.ok('service', release);
    expect(await w.row('teams', { id: company })).toMatchObject({ stripe_subscription_id: null });
    expect([w.teams.readers(office), w.teams.readers(lab)]).toEqual([{ [u('owner')]: 'admin' }, {}]);
  });

  it('settles live access only when a plan ends, not when it changes or starts', async () => {
    const w = await setup();
    const sync = vi.spyOn(w.fx, 'syncVaultMembership');
    for (const values of [{ max_seats: 6 }, { stripe_subscription_id: 'sub_next' }]) await w.ok('service', upd('teams', values, [['id', company]]));
    expect(sync).not.toHaveBeenCalled();
    await w.ok('service', del('team_members', [['team_id', company]]));
    sync.mockClear();
    await w.ok('service', upd('teams', { stripe_subscription_id: null }, [['id', company]]));
    expect(sync.mock.calls.map(([id]) => id).sort()).toEqual([office, lab].sort());
    await w.ok('service', upd('teams', { stripe_subscription_id: 'sub_again' }, [['id', company]]));
    expect(sync).toHaveBeenCalledTimes(2);
  });

  describe('when one plan takes the place of another', () => {
    const next = upd('teams', { stripe_subscription_id: 'sub_next' }, [['id', company]]);
    const officeRoles = async (w: World) => Object.fromEntries((await w.rows('team_vault_members', [{ column: 'team_vault_id', op: 'eq', value: office }])).map((m) => [m.user_id, m.role]));
    const limitsInOffice = async (w: World) => (await w.rows('vault_folder_permissions', [{ column: 'vault_id', op: 'eq', value: office }])).length;

    /** The other admin runs the office, and the owner only edits it, held back in one folder. */
    async function ownerEdits(): Promise<World> {
      const w = await setup();
      await w.ok('owner', addTo(office, 'admin'));
      await w.ok('service', upd('team_vault_members', { role: 'editor' }, [['team_vault_id', office], ['user_id', u('owner')]]));
      expect([await officeRoles(w), await limitsInOffice(w)]).toEqual([{ [u('owner')]: 'editor', [u('admin')]: 'admin', [u('member')]: 'editor' }, 1]);
      return w;
    }

    it('makes the owner admin of a vault without an admin on the team, held back in no folder', async () => {
      const w = await ownerEdits();
      await w.ok('service', del('team_members', [['team_id', company]]));
      await w.ok('service', next);
      expect([await officeRoles(w), await limitsInOffice(w)]).toEqual([{ [u('owner')]: 'admin' }, 0]);
      expect(w.teams.readers(office)).toEqual({ [u('owner')]: 'admin' });
      expect(await w.rows('team_vault_members', [{ column: 'team_vault_id', op: 'eq', value: lab }])).toEqual([]);
    });

    it('changes nothing in a vault that still has one', async () => {
      const w = await ownerEdits();
      const before = [await w.rows('team_vault_members'), await w.rows('vault_folder_permissions')];
      const sync = vi.spyOn(w.fx, 'syncVaultMembership');
      await w.ok('service', next);
      expect([await w.rows('team_vault_members'), await w.rows('vault_folder_permissions')]).toEqual(before);
      expect(sync).not.toHaveBeenCalled();
    });

    it('does not count an admin whose seat is gone', async () => {
      const w = await ownerEdits();
      const seat = (await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u('admin') }]))[0]!;
      await w.store.commit([{ kind: 'delete', spec: tableSpec('team_members'), rowId: seat.id as string, row: null }], new Map());
      await w.ok('service', next);
      expect(await officeRoles(w)).toMatchObject({ [u('owner')]: 'admin' });
    });

    it('brings the team back also while live access cannot be settled', async () => {
      const w = await ownerEdits();
      await w.ok('service', del('team_members', [['team_id', company]]));
      vi.spyOn(w.fx, 'syncVaultMembership').mockRejectedValue(new Error('no answer'));
      expect((await w.call('service', next)).body.error?.hint).toBe('vault_membership_sync_failed');
      expect(await w.row('teams', { id: company })).toMatchObject({ stripe_subscription_id: 'sub_next' });
      expect(await officeRoles(w)).toEqual({ [u('owner')]: 'admin' });
    });
  });

  it('leaves the team on the profile of its owner only', async () => {
    const w = await setup();
    await ENDINGS['by the RPCs']!(w);
    for (const who of PEOPLE) {
      expect(await w.row('user_profiles', { id: u(who) })).toMatchObject({
        primary_team_id: who === 'owner' ? company : null, tier_id: SEED_TIERS.find((t) => t.name === 'free')!.id,
        stripe_subscription_id: null, subscription_status: 'canceled', is_team_member: false,
      });
    }
  });

  it('names the other team someone is still on, for the owner as for anyone', async () => {
    const w = await setup();
    const second = await w.mkTeam('second', 'outsider', 5, 'sub_second');
    for (const who of ['owner', 'member']) await w.addMember('second', who);
    const third = await w.mkTeam('third', 'outsider', 5, 'sub_third');
    await w.addMember('third', 'admin');
    await w.update('user_profiles', { primary_team_id: third }, [{ column: 'id', op: 'eq', value: u('admin') }]);
    await ENDINGS['by the RPCs']!(w);
    const named = async (who: string) => (await w.row('user_profiles', { id: u(who) }))!;
    for (const [who, team] of [['owner', second], ['member', second], ['admin', third]] as const) {
      expect([who, await named(who)]).toMatchObject([who, { primary_team_id: team, is_team_member: true }]);
    }
    expect(await affected(w, 'owner', sel('vault_entries'))).toBe(1);
  });

  it.each(['the team they leave', 'their own ended team'])('names their own ended team when an owner leaves another team, with %s on the profile', async (named) => {
    const w = await setup();
    await ENDINGS['by the RPCs']!(w);
    const second = await w.mkTeam('second', 'outsider', 5, 'sub_second');
    await w.addMember('second', 'owner');
    await w.update('user_profiles', { primary_team_id: named === 'the team they leave' ? second : company }, [{ column: 'id', op: 'eq', value: u('owner') }]);
    const [seat] = await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u('owner') }]);
    await w.ok('service', {
      kind: 'rpc', fn: 'remove_team_member',
      args: { p_team_id: second, p_user_id: u('owner'), p_member_id: seat!.id, p_subscription_id: 'sub_second', p_admin_id: null },
    });
    expect(await w.row('user_profiles', { id: u('owner') })).toMatchObject({ primary_team_id: company, is_team_member: false });
  });

  it('keeps the vaults of an owner without a profile', async () => {
    const w = await setup();
    await w.ok('service', del('user_profiles', [['id', u('owner')]]));
    await ENDINGS['by the RPCs']!(w);
    expect(await affected(w, 'owner', sel('vault_entries'))).toBe(1);
    const ctx = new Ctx(w.caller('owner'), new UnitOfWork(w.store, w.clock), w.directory);
    expect(await planAllows(ctx, u('owner'), 'pairing_enabled')).toBe(false);
  });

  it('is not finished while anyone but the owner is still in a vault', async () => {
    const w = await setup();
    await w.ok('service', del('team_members', [['team_id', company]]));
    await w.insert('team_vault_members', { team_vault_id: office, user_id: u('admin'), role: 'viewer' });
    const finish: ApiRequest = { kind: 'rpc', fn: 'finish_team_dissolution', args: { p_team_id: company, p_subscription_id: sub } };
    expect(await w.err('service', finish)).toMatch(/^40001/);
    await w.ok('service', del('team_vault_members', [['user_id', u('admin')]]));
    await w.ok('service', finish);
  });

  it('changes no role while the team lives, and none in another team of the same owner', async () => {
    const w = await setup();
    await w.mkTeam('second', 'owner', 5, 'sub_second');
    await w.addMember('second', 'owner', 'admin');
    await w.mkVault('second', 'attic', 'owner');
    await w.addVaultMember('attic', 'owner', 'viewer');
    await w.addMember('second', 'admin', 'admin');
    await w.addVaultMember('attic', 'admin', 'admin');
    await w.insert('vault_folders', { id: u('folder:attic'), vault_id: u('tv:attic'), name: 'F' });
    await w.insert('vault_folder_permissions', { vault_id: u('tv:attic'), folder_id: u('folder:attic'), user_id: u('owner'), role: 'viewer' });
    await w.ok('service', upd('teams', { stripe_subscription_id: 'sub_next', max_seats: 9 }, [['id', u('team:second')]]));
    await ENDINGS['by the website']!(w);
    expect((await w.rows('team_vault_members', [{ column: 'team_vault_id', op: 'eq', value: u('tv:attic') }])).find((m) => m.user_id === u('owner'))).toMatchObject({ role: 'viewer' });
    expect(await w.rows('vault_folder_permissions', [{ column: 'vault_id', op: 'eq', value: u('tv:attic') }])).toHaveLength(1);
  });

  it('ends a team whose vaults need more changes than one transaction holds, also when the commit stops half way', async () => {
    const w = await setup();
    await w.ok('service', del('team_members', [['team_id', company]]));
    const vaults = Array.from({ length: 60 }, (_, i) => ({ id: u(`tv:${i}`), team_id: company, name: `V${i}`, created_by: u('owner') }));
    await w.insert('team_vaults', vaults);
    await w.insert('team_vault_members', vaults.map((v) => ({ team_vault_id: v.id, user_id: u('owner'), role: 'viewer' })));
    const commit = w.store.commit.bind(w.store);
    const plan = async () => (await w.row('teams', { id: company }))!.stripe_subscription_id;
    vi.spyOn(w.store, 'commit').mockImplementationOnce(commit).mockRejectedValueOnce(new Error('connection lost'));
    const end = upd('teams', { stripe_subscription_id: null }, [['id', company]]);
    expect((await w.call('service', end)).status).toBe(500);
    expect([await plan(), new Set((await w.rows('team_vault_members')).map((m) => m.role))]).toEqual([sub, new Set(['admin', 'viewer'])]);
    await w.ok('service', end);
    expect(await w.row('teams', { id: company })).toMatchObject({ stripe_subscription_id: null });
    expect((await w.rows('team_vault_members')).filter((m) => m.role !== 'admin')).toEqual([]);
  });

  it('takes the vaults of one team from someone who owns another', async () => {
    const w = await setup();
    await w.mkTeam('second', 'member', 5, null);
    await ENDINGS['by the website']!(w);
    expect(await rowsOf(w, 'member', office)).toEqual(nothing);
    expect((await w.ok('member', sel('teams')) as { id: string }[]).map((t) => t.id)).toEqual([u('team:second')]);
  });

  it('takes the vault rows of the owner too when the team itself is deleted', async () => {
    const w = await setup();
    for (const who of PEOPLE) await w.update('user_profiles', { primary_team_id: null }, [{ column: 'id', op: 'eq', value: u(who) }]);
    await w.ok('service', del('teams', [['id', company]]));
    for (const table of ['team_vaults', 'team_vault_members', 'vault_key_wraps']) expect([table, await w.rows(table)]).toEqual([table, []]);
  });
});
