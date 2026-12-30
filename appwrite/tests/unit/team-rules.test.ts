import { describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { ConflictError } from '../../src/api/errors.ts';
import { memberArgs } from '../team-member.ts';
import { userDeleted } from '../../src/api/jobs.ts';
import { u, World } from './harness.ts';

// Port of supabase/tests/plan_enforcement_team.sql (T1-T17) plus the T4 seat race.

const ins = (table: string, rows: Record<string, unknown>): ApiRequest => ({ kind: 'query', op: 'insert', table, rows });
const upd = (table: string, values: Record<string, unknown>, filters: [string, unknown][]): ApiRequest => ({
  kind: 'query', op: 'update', table, values, ...(table === 'vault_entries' ? { key_version: 1 } : {}), filters: filters.map(([column, value]) => ({ column, op: 'eq', value })), returning: true,
});
const del = (table: string, filters: [string, unknown][]): ApiRequest => ({
  kind: 'query', op: 'delete', table, filters: filters.map(([column, value]) => ({ column, op: 'eq', value })), returning: true,
});
const sel = (table: string, filters: [string, unknown][] = []): ApiRequest => ({
  kind: 'query', op: 'select', table, filters: filters.map(([column, value]) => ({ column, op: 'eq', value })),
});
const addVaultMember = (vault: string, name: string, role: 'admin' | 'viewer'): ApiRequest => ({
  kind: 'rpc', fn: 'add_team_vault_member', args: memberArgs(u(`tv:${vault}`), u(name), role),
});
const upsertEntry = (entry: string, vault: string, folder: string | null = null, updatedBy: string | null = null): ApiRequest => ({
  kind: 'rpc',
  fn: 'upsert_vault_entry_versioned',
  args: {
    p_key_version: 1, p_id: u(`entry:${entry}`), p_vault_id: u(`tv:${vault}`), p_name: entry, p_entry_type: 'ssh',
    p_folder_id: folder ? u(`folder:${folder}`) : null, p_updated_by: updatedBy ? u(updatedBy) : null,
  },
});
const affected = async (w: World, who: string, req: ApiRequest) => ((await w.ok(who, req)) as unknown[]).length;

describe('team hardening', () => {
  it('T1, T2: nobody adds team members directly', async () => {
    const w = await World.create();
    await w.mkUser('t1_x');
    await w.mkUser('t1_owner', 'team');
    await w.mkTeam('t1', 't1_owner');
    expect(await w.err('t1_x', ins('team_members', { team_id: u('team:t1'), user_id: u('t1_x'), role: 'admin' }))).toMatch(/^42501/);
    await w.mkUser('t2_b');
    await w.addMember('t1', 't1_owner', 'admin');
    expect(await w.err('t1_owner', ins('team_members', { team_id: u('team:t1'), user_id: u('t2_b'), role: 'member' }))).toMatch(/^42501/);
  });

  it('T3: seats are enforced', async () => {
    const w = await World.create();
    await w.mkUser('t3_owner', 'team');
    for (let i = 1; i <= 4; i++) await w.mkUser(`t3_m${i}`);
    await w.mkTeam('t3', 't3_owner', 3);
    for (let i = 1; i <= 3; i++) await w.ok('service', ins('team_members', { team_id: u('team:t3'), user_id: u(`t3_m${i}`) }));
    expect(await w.err('service', ins('team_members', { team_id: u('team:t3'), user_id: u('t3_m4') }))).toMatch(/^23514 team_full/);
    expect(await w.rows('team_members', [{ column: 'team_id', op: 'eq', value: u('team:t3') }])).toHaveLength(3);
  });

  it('T4: parallel adds never pass the seat count', async () => {
    const w = await World.create();
    await w.mkUser('t4_owner', 'team');
    for (let i = 1; i <= 8; i++) await w.mkUser(`t4_m${i}`);
    await w.mkTeam('t4', 't4_owner', 3);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => w.call('service', ins('team_members', { team_id: u('team:t4'), user_id: u(`t4_m${i + 1}`) }))),
    );
    expect(results.filter((r) => r.body.error === null)).toHaveLength(3);
    expect(results.filter((r) => r.body.error?.message.startsWith('team_full'))).toHaveLength(5);
    expect(await w.rows('team_members', [{ column: 'team_id', op: 'eq', value: u('team:t4') }])).toHaveLength(3);
  });

  it('T5: member rows cannot move', async () => {
    const w = await World.create();
    await w.mkUser('t5_a', 'team');
    await w.mkUser('t5_m', 'team');
    await w.mkUser('t5_z');
    await w.mkTeam('t5', 't5_a');
    await w.mkTeam('t5b', 't5_a');
    await w.addMember('t5', 't5_a', 'admin');
    await w.addMember('t5', 't5_m');
    await w.addMember('t5b', 't5_a', 'admin');
    const where: [string, unknown][] = [['team_id', u('team:t5')], ['user_id', u('t5_m')]];
    expect(await w.err('service', upd('team_members', { team_id: u('team:t5b') }, where))).toMatch(/^42501/);
    expect(await w.err('service', upd('team_members', { user_id: u('t5_z') }, where))).toMatch(/^42501/);
    expect(await affected(w, 'service', upd('team_members', { role: 'admin' }, where))).toBe(1);
  });

  it('T5b: only the service changes a role or removes a member', async () => {
    const w = await World.create();
    for (const n of ['t5b_o', 't5b_a', 't5b_m']) await w.mkUser(n, 'team');
    await w.mkTeam('t5c', 't5b_o');
    await w.addMember('t5c', 't5b_o', 'admin');
    await w.addMember('t5c', 't5b_a', 'admin');
    await w.addMember('t5c', 't5b_m');
    const member = (name: string): [string, unknown][] => [['team_id', u('team:t5c')], ['user_id', u(name)]];
    const before = await w.rows('team_members');
    for (const [who, target] of [['t5b_a', 't5b_o'], ['t5b_a', 't5b_m'], ['t5b_o', 't5b_a'], ['t5b_m', 't5b_m']] as const) {
      for (const role of ['admin', 'member']) expect(await affected(w, who, upd('team_members', { role }, member(target)))).toBe(0);
      expect(await affected(w, who, del('team_members', member(target)))).toBe(0);
    }
    expect(await w.rows('team_members')).toEqual(before);
    expect(await affected(w, 'service', upd('team_members', { role: 'admin' }, member('t5b_m')))).toBe(1);
    expect(await affected(w, 'service', del('team_members', member('t5b_m')))).toBe(1);
  });

  it('T6: owners cannot change seats or billing', async () => {
    const w = await World.create();
    await w.mkUser('t6_o', 'team');
    await w.mkTeam('t6', 't6_o');
    await w.addMember('t6', 't6_o', 'admin');
    expect(await w.err('t6_o', upd('teams', { max_seats: 50 }, [['id', u('team:t6')]]))).toMatch(/^42501/);
    expect(await w.err('t6_o', upd('teams', { stripe_subscription_id: 'sub_other' }, [['id', u('team:t6')]]))).toMatch(/^42501/);
    expect(await affected(w, 't6_o', upd('teams', { name: 'Renamed' }, [['id', u('team:t6')]]))).toBe(1);
    expect((await w.rows('teams'))[0]!.max_seats).toBe(5);
  });

  it('T6b: only the service links a person to a Stripe customer', async () => {
    const w = await World.create();
    await w.mkUser('t6b_p');
    const mine: [string, unknown][] = [['id', u('t6b_p')]];
    expect(await w.err('t6b_p', upd('user_profiles', { stripe_customer_id: 'cus_other' }, mine))).toMatch(/^42501/);
    expect(await affected(w, 'service', upd('user_profiles', { stripe_customer_id: 'cus_own' }, mine))).toBe(1);
    expect(await affected(w, 't6b_p', upd('user_profiles', { display_name: 'New name' }, mine))).toBe(1);
  });

  it('T6c: only the service sets the team on a profile', async () => {
    const w = await World.create();
    await w.mkUser('t6c_a', 'team');
    await w.mkUser('t6c_p');
    const team = await w.mkTeam('t6c', 't6c_a');
    const mine: [string, unknown][] = [['id', u('t6c_p')]];
    expect(await w.err('t6c_p', upd('user_profiles', { primary_team_id: team }, mine))).toMatch(/^42501/);
    expect(await affected(w, 'service', upd('user_profiles', { primary_team_id: team }, mine))).toBe(1);
    expect(await w.err('t6c_p', upd('user_profiles', { primary_team_id: null }, mine))).toMatch(/^42501/);
    expect((await w.row('user_profiles', { id: u('t6c_p') }))!.primary_team_id).toBe(team);
  });

  it('T6d: the time a profile was made stays', async () => {
    const w = await World.create();
    await w.mkUser('t6d_p');
    const mine: [string, unknown][] = [['id', u('t6d_p')]];
    const made = (await w.row('user_profiles', { id: u('t6d_p') }))!.created_at;
    expect(await w.err('t6d_p', upd('user_profiles', { created_at: w.ago(60) }, mine))).toMatch(/^42501/);
    expect(await affected(w, 't6d_p', upd('user_profiles', { display_name: 'New name', created_at: made }, mine))).toBe(1);
    expect((await w.row('user_profiles', { id: u('t6d_p') }))!.created_at).toBe(made);
  });

  it('T7: outsiders cannot join a vault', async () => {
    const w = await World.create();
    await w.mkUser('t7_a', 'team');
    await w.mkUser('t7_n');
    await w.mkTeam('t7', 't7_a');
    await w.addMember('t7', 't7_a', 'admin');
    await w.mkVault('t7', 't7v', 't7_a');
    expect(await w.err('t7_n', addVaultMember('t7v', 't7_n', 'admin'))).toMatch(/^42501/);
  });

  it('T8: creating vaults and the bootstrap admin row', async () => {
    const w = await World.create();
    await w.mkUser('t8_a', 'team');
    await w.mkUser('t8_b', 'team');
    await w.mkTeam('t8', 't8_a');
    await w.addMember('t8', 't8_a', 'admin');
    await w.addMember('t8', 't8_b', 'admin');
    await w.ok('t8_a', ins('team_vaults', { id: u('tv:t8v'), team_id: u('team:t8'), name: 'V', created_by: u('t8_a') }));
    await w.ok('t8_a', addVaultMember('t8v', 't8_a', 'admin'));
    expect(await w.err('t8_a', ins('team_vaults', { id: u('tv:t8w'), team_id: u('team:t8'), name: 'W', created_by: u('t8_b') }))).toMatch(/^42501/);
    await w.mkVault('t8', 't8x', 't8_a');
    expect(await w.err('t8_b', addVaultMember('t8x', 't8_b', 'admin'))).toMatch(/^42501/);
  });

  it('T8b: a vault keeps its creator, so nobody else enters it once its members are gone', async () => {
    const w = await World.create();
    await w.mkUser('t8b_a', 'team');
    await w.mkUser('t8b_b', 'team');
    await w.mkTeam('t8b', 't8b_a');
    await w.addMember('t8b', 't8b_a', 'admin');
    await w.addMember('t8b', 't8b_b', 'admin');
    await w.mkVault('t8b', 't8bv', 't8b_b');
    await w.addVaultMember('t8bv', 't8b_b', 'admin');
    await w.ok('service', del('team_members', [['team_id', u('team:t8b')], ['user_id', u('t8b_b')]]));
    const vault: [string, unknown][] = [['id', u('tv:t8bv')]];
    expect(await w.err('t8b_a', upd('team_vaults', { created_by: u('t8b_a') }, vault))).toMatch(/^42501/);
    expect(await affected(w, 't8b_a', upd('team_vaults', { name: 'Renamed' }, vault))).toBe(1);
    expect(await w.err('t8b_a', addVaultMember('t8bv', 't8b_a', 'admin'))).toMatch(/^42501/);
  });

  it('T8b2: the creator is the first admin of a new and empty vault only', async () => {
    const w = await World.create();
    await w.mkUser('t8e_a', 'team');
    await w.mkTeam('t8e', 't8e_a');
    await w.addMember('t8e', 't8e_a', 'admin');
    for (const name of ['entry', 'deleted', 'folder', 'history', 'empty']) await w.mkVault('t8e', name, 't8e_a');
    await w.insert('vault_password_history', { vault_id: u('tv:history'), entry_id: u('entry:gone'), changed_by: u('t8e_a') });
    await w.insert('vault_entries', { id: u('entry:e1'), vault_id: u('tv:entry'), name: 'e1', entry_type: 'ssh' });
    await w.insert('vault_entries', { id: u('entry:e2'), vault_id: u('tv:deleted'), name: 'e2', entry_type: 'ssh', deleted_at: w.nowIso });
    await w.insert('vault_folders', { id: u('folder:f1'), vault_id: u('tv:folder'), name: 'f1' });
    for (const name of ['entry', 'deleted', 'folder', 'history']) expect(await w.err('t8e_a', addVaultMember(name, 't8e_a', 'admin')), name).toMatch(/^42501/);
    await w.ok('t8e_a', addVaultMember('empty', 't8e_a', 'admin'));
  });

  it('T8c: the creator takes back a vault that was just made; another team admin cannot', async () => {
    const w = await World.create();
    await w.mkUser('t8c_a', 'team');
    await w.mkUser('t8c_b', 'team');
    const team = await w.mkTeam('t8c', 't8c_a');
    await w.addMember('t8c', 't8c_a', 'admin');
    await w.addMember('t8c', 't8c_b', 'admin');
    const id = u('tv:t8cv');
    const vault: [string, unknown][] = [['id', id]];
    const make = () => w.ok('t8c_a', ins('team_vaults', { id, team_id: team, name: 'New', created_by: u('t8c_a') }));

    await make();
    expect(await affected(w, 't8c_b', del('team_vaults', vault))).toBe(0);
    expect(await affected(w, 't8c_a', del('team_vaults', vault))).toBe(1);

    await make();
    await w.ok('t8c_a', addVaultMember('t8cv', 't8c_a', 'admin'));
    await w.ok('t8c_a', addVaultMember('t8cv', 't8c_b', 'admin'));
    expect(await affected(w, 't8c_b', del('team_vaults', vault))).toBe(0);
    expect(await affected(w, 't8c_a', del('team_vaults', vault))).toBe(1);
    expect(await w.rows('team_vault_members', [{ column: 'team_vault_id', op: 'eq', value: id }])).toEqual([]);
  });

  it('T8d: a vault with anything in it is not the creator\'s to delete, nor is one of a team they no longer run', async () => {
    const w = await World.create();
    await w.mkUser('t8d_a', 'team');
    await w.mkUser('t8d_b', 'team');
    await w.mkTeam('t8d', 't8d_b');
    await w.addMember('t8d', 't8d_a', 'admin');
    for (const name of ['entry', 'deleted', 'folder', 'history', 'empty']) await w.mkVault('t8d', name, 't8d_a');
    await w.insert('vault_password_history', { vault_id: u('tv:history'), entry_id: u('entry:gone'), changed_by: u('t8d_b') });
    await w.insert('vault_entries', { id: u('entry:e1'), vault_id: u('tv:entry'), name: 'e1', entry_type: 'ssh', updated_by: u('t8d_b') });
    await w.insert('vault_entries', { id: u('entry:e2'), vault_id: u('tv:deleted'), name: 'e2', entry_type: 'ssh', updated_by: u('t8d_b'), deleted_at: w.nowIso });
    await w.insert('vault_folders', { id: u('folder:f1'), vault_id: u('tv:folder'), name: 'f1' });
    for (const name of ['entry', 'deleted', 'folder', 'history']) {
      expect(await affected(w, 't8d_a', del('team_vaults', [['id', u(`tv:${name}`)]])), name).toBe(0);
    }
    expect(await w.rows('vault_entries')).toHaveLength(2);

    await w.update('team_members', { role: 'member' }, [{ column: 'user_id', op: 'eq', value: u('t8d_a') }]);
    expect(await affected(w, 't8d_a', del('team_vaults', [['id', u('tv:empty')]]))).toBe(0);
    await w.update('team_members', { role: 'admin' }, [{ column: 'user_id', op: 'eq', value: u('t8d_a') }]);
    expect(await affected(w, 't8d_a', del('team_vaults', [['id', u('tv:empty')]]))).toBe(1);
  });

  it('T9: vault admins add team members only; rows cannot move', async () => {
    const w = await World.create();
    await w.mkUser('t9_a', 'team');
    await w.mkUser('t9_m', 'team');
    await w.mkUser('t9_out');
    await w.mkTeam('t9', 't9_a');
    await w.addMember('t9', 't9_a', 'admin');
    await w.addMember('t9', 't9_m');
    await w.mkVault('t9', 't9v', 't9_a');
    await w.addVaultMember('t9v', 't9_a', 'admin');
    expect(await w.err('t9_a', addVaultMember('t9v', 't9_out', 'viewer'))).toMatch(/^42501/);
    await w.ok('t9_a', addVaultMember('t9v', 't9_m', 'viewer'));
    const where: [string, unknown][] = [['team_vault_id', u('tv:t9v')], ['user_id', u('t9_m')]];
    expect(await w.err('t9_a', upd('team_vault_members', { user_id: u('t9_out') }, where))).toMatch(/^42501/);
    expect(await w.err('t9_a', upd('team_vault_members', { team_vault_id: crypto.randomUUID() }, where))).toMatch(/^42501/);
    expect(await affected(w, 't9_a', upd('team_vault_members', { role: 'editor' }, where))).toBe(1);
    const saved = await w.rows('team_vault_members');
    const older = '2026-01-01T00:00:00.000Z';
    for (const values of [{ created_at: older }, { added_by: u('t9_m') }, { role: 'viewer', created_at: older }]) {
      expect(await w.err('t9_a', upd('team_vault_members', values, where))).toMatch(/^42501/);
    }
    expect(await w.rows('team_vault_members')).toEqual(saved);
    expect(w.teams.readers(u('tv:t9v'))).toEqual({ [u('t9_a')]: 'admin', [u('t9_m')]: 'editor' });
  });

  it('T10: no seats without an active plan', async () => {
    const w = await World.create();
    await w.mkUser('t10_o', 'team');
    await w.mkTeam('t10', 't10_o', 5, null);
    expect(await w.err('service', ins('team_members', { team_id: u('team:t10'), user_id: u('t10_o'), role: 'admin' }))).toMatch(/^23514 team_inactive/);
  });

  it('T11: only current editors write entries, as themselves', async () => {
    const w = await World.create();
    for (const [n] of [['t11_a'], ['t11_e'], ['t11_v'], ['t11_r']]) await w.mkUser(n!, 'team');
    await w.mkUser('t11_out');
    await w.mkTeam('t11', 't11_a');
    await w.addMember('t11', 't11_a', 'admin');
    for (const n of ['t11_e', 't11_v', 't11_r']) await w.addMember('t11', n);
    await w.mkVault('t11', 't11v', 't11_a');
    await w.addVaultMember('t11v', 't11_a', 'admin');
    await w.addVaultMember('t11v', 't11_e', 'editor');
    await w.addVaultMember('t11v', 't11_v', 'viewer');
    await w.addVaultMember('t11v', 't11_r', 'editor');
    const tm = (await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u('t11_r') }]))[0]!;
    // Delete with the cleanup trigger off, like the SQL test: a leftover vault row from before it existed.
    await w.store.commit([{ kind: 'delete', spec: (await import('../../src/schema/tables.ts')).tableSpec('team_members'), rowId: tm.id as string, row: null }], new Map());
    expect(await w.err('t11_v', upsertEntry('e1', 't11v'))).toMatch(/^42501/);
    expect(await w.err('t11_r', upsertEntry('e1', 't11v'))).toMatch(/^42501/);
    expect(await w.err('t11_out', upsertEntry('e1', 't11v'))).toMatch(/^42501/);
    await w.ok('t11_e', upsertEntry('e1', 't11v', null, 't11_a'));
    expect(await w.ok('t11_e', upsertEntry('e1', 't11v', null, 't11_a'))).toEqual([{ success: true, current_version: 2 }]);
    const e = (await w.rows('vault_entries'))[0]!;
    expect(e).toMatchObject({ updated_by: u('t11_e'), version: 2 });
  });

  it('T11b: the RPC keeps an entry\'s linked credential, and an upsert without one leaves it as it was', async () => {
    const w = await World.create();
    await w.mkUser('t11b_a', 'team');
    await w.mkTeam('t11b', 't11b_a');
    await w.addMember('t11b', 't11b_a', 'admin');
    await w.mkVault('t11b', 't11bv', 't11b_a');
    await w.addVaultMember('t11bv', 't11b_a', 'admin');
    const linked = (credential: string | null | undefined): ApiRequest => {
      const req = upsertEntry('e1', 't11bv');
      const args = (req.kind === 'rpc' ? req.args : undefined) ?? {};
      if (credential !== undefined) args.p_credential_id = credential === null ? null : u(`entry:${credential}`);
      return req;
    };
    const credentialOf = async () => (await w.rows('vault_entries', [{ column: 'id', op: 'eq', value: u('entry:e1') }]))[0]!.credential_id;

    await w.ok('t11b_a', upsertEntry('cred', 't11bv'));
    await w.ok('t11b_a', linked('cred'));
    expect(await credentialOf()).toBe(u('entry:cred'));
    await w.ok('t11b_a', linked(undefined));
    expect(await credentialOf()).toBe(u('entry:cred'));
    await w.ok('t11b_a', linked(null));
    expect(await credentialOf()).toBeNull();
  });

  it('T11c: an entry links only to a credential of its own team vault', async () => {
    const w = await World.create();
    await w.mkUser('t11c_a', 'team');
    await w.mkTeam('t11c', 't11c_a');
    await w.addMember('t11c', 't11c_a', 'admin');
    for (const v of ['t11cv', 't11cw']) {
      await w.mkVault('t11c', v, 't11c_a');
      await w.addVaultMember(v, 't11c_a', 'admin');
    }
    await w.ok('t11c_a', upsertEntry('mine', 't11cv'));
    await w.ok('t11c_a', upsertEntry('theirs', 't11cw'));
    const rpc = (entry: string, credential: string): ApiRequest => {
      const req = upsertEntry(entry, 't11cv');
      if (req.kind === 'rpc' && req.args) req.args.p_credential_id = u(`entry:${credential}`);
      return req;
    };
    const direct = (entry: string, credential: string) => ins('vault_entries', {
      id: u(`entry:${entry}`), vault_id: u('tv:t11cv'), name: entry, entry_type: 'ssh', credential_id: u(`entry:${credential}`),
    });

    expect(await w.err('t11c_a', rpc('e1', 'theirs'))).toMatch(/^23503/);
    expect(await w.err('t11c_a', rpc('e1', 'nowhere'))).toMatch(/^23503/);
    expect(await w.err('t11c_a', direct('e2', 'theirs'))).toMatch(/^23503/);
    await w.ok('t11c_a', rpc('e1', 'mine'));
    expect(await w.err('t11c_a', upd('vault_entries', { credential_id: u('entry:theirs') }, [['id', u('entry:e1')]]))).toMatch(/^23503/);

    await w.ok('t11c_a', upd('vault_entries', { deleted_at: '2030-01-01T00:00:00.000Z' }, [['id', u('entry:mine')]]));
    await w.ok('t11c_a', upd('vault_entries', { name: 'renamed' }, [['id', u('entry:e1')]]));
    await w.ok('t11c_a', rpc('e3', 'mine'));
  });

  it('T12: folder grants restrict the RPC', async () => {
    const w = await World.create();
    await w.mkUser('t12_a', 'team');
    await w.mkUser('t12_e', 'team');
    await w.mkTeam('t12', 't12_a');
    await w.addMember('t12', 't12_a', 'admin');
    await w.addMember('t12', 't12_e');
    await w.mkVault('t12', 't12v', 't12_a');
    await w.addVaultMember('t12v', 't12_a', 'admin');
    await w.addVaultMember('t12v', 't12_e', 'editor');
    await w.insert('vault_folders', [
      { id: u('folder:ro'), vault_id: u('tv:t12v'), name: 'Read only' },
      { id: u('folder:rw'), vault_id: u('tv:t12v'), name: 'Open' },
    ]);
    await w.insert('vault_folder_permissions', { vault_id: u('tv:t12v'), folder_id: u('folder:ro'), user_id: u('t12_e'), role: 'viewer' });
    await w.insert('vault_entries', { id: u('entry:in-ro'), vault_id: u('tv:t12v'), name: 'in-ro', entry_type: 'ssh', folder_id: u('folder:ro') });
    expect(await w.err('t12_e', upsertEntry('new', 't12v', 'ro'))).toMatch(/^42501/);
    expect(await w.err('t12_e', upsertEntry('in-ro', 't12v', 'rw'))).toMatch(/^42501/);
    await w.ok('t12_e', upsertEntry('new', 't12v', 'rw'));
    expect((await w.row('vault_entries', { id: u('entry:in-ro') }))!.folder_id).toBe(u('folder:ro'));
  });

  it('T12b: folder grants restrict direct writes', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('e', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'e');
    await w.mkVault('t', 'v', 'a');
    await w.addVaultMember('v', 'a', 'admin');
    await w.addVaultMember('v', 'e', 'editor');
    await w.insert('vault_folders', [
      { id: u('folder:b-ro'), vault_id: u('tv:v'), name: 'Read only' },
      { id: u('folder:b-rw'), vault_id: u('tv:v'), name: 'Open' },
    ]);
    await w.insert('vault_folder_permissions', { vault_id: u('tv:v'), folder_id: u('folder:b-ro'), user_id: u('e'), role: 'viewer' });
    await w.insert('vault_entries', [
      { id: u('entry:b-ro'), vault_id: u('tv:v'), name: 'prod-db', entry_type: 'ssh', folder_id: u('folder:b-ro'), host: '10.0.0.5' },
      { id: u('entry:b-rw'), vault_id: u('tv:v'), name: 'web', entry_type: 'ssh', folder_id: u('folder:b-rw'), host: '10.0.0.6' },
    ]);
    expect(await affected(w, 'e', upd('vault_entries', { host: 'direct.example', updated_by: u('e') }, [['id', u('entry:b-ro')]]))).toBe(0);
    expect(await w.err('e', upd('vault_entries', { folder_id: u('folder:b-ro'), updated_by: u('e') }, [['id', u('entry:b-rw')]]))).toMatch(/^42501/);
    expect(await w.err('e', upd('vault_entries', { host: 'x.example', updated_by: u('a') }, [['id', u('entry:b-rw')]]))).toMatch(/^42501/);
    expect(await w.err('e', ins('vault_entries', { vault_id: u('tv:v'), name: 'new', entry_type: 'ssh', folder_id: u('folder:b-ro'), updated_by: u('e') }))).toMatch(/^42501/);
    expect(await w.err('e', ins('vault_entries', { vault_id: u('tv:v'), name: 'new', entry_type: 'ssh', folder_id: u('folder:b-rw'), updated_by: u('a') }))).toMatch(/^42501/);
    await w.ok('e', ins('vault_entries', { vault_id: u('tv:v'), name: 'new', entry_type: 'ssh', folder_id: u('folder:b-rw'), updated_by: u('e') }));
    expect(await affected(w, 'e', upd('vault_entries', { host: 'web2.internal', updated_by: u('e') }, [['id', u('entry:b-rw')]]))).toBe(1);
    expect(await w.row('vault_entries', { id: u('entry:b-ro') })).toMatchObject({ host: '10.0.0.5', updated_by: null });
  });

  it('T13: removing a member removes their vault access', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('m', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'm');
    await w.mkVault('t', 'v', 'a');
    await w.addVaultMember('v', 'a', 'admin');
    await w.addVaultMember('v', 'm', 'editor');
    await w.insert('vault_folders', { id: u('folder:t13'), vault_id: u('tv:v'), name: 'F' });
    await w.insert('vault_folder_permissions', { vault_id: u('tv:v'), folder_id: u('folder:t13'), user_id: u('m'), role: 'viewer' });
    await w.insert('vault_entries', { id: u('entry:t13'), vault_id: u('tv:v'), name: 'server', entry_type: 'ssh', host: 'db.internal' });
    await w.insert('vault_password_history', { vault_id: u('tv:v'), entry_id: u('entry:t13'), username: 'root', password_encrypted: 'enc', changed_by: u('a') });
    await w.insert('vault_key_wraps', { team_vault_id: u('tv:v'), user_id: u('m'), ephemeral_public_key_b64: 'pk', encrypted_vek_b64: 'vek' });
    expect(await w.ok('m', sel('vault_entries', [['vault_id', u('tv:v')]]))).toHaveLength(1);

    await w.ok('service', del('team_members', [['team_id', u('team:t')], ['user_id', u('m')]]));

    for (const [table, col] of [['vault_entries', 'vault_id'], ['vault_password_history', 'vault_id'], ['vault_key_wraps', 'team_vault_id'], ['vault_folder_permissions', 'vault_id']] as const) {
      expect(await w.ok('m', sel(table, [[col, u('tv:v')]]))).toHaveLength(0);
    }
    expect(await w.rows('team_vault_members', [{ column: 'user_id', op: 'eq', value: u('m') }])).toHaveLength(0);
    expect((await w.row('team_vaults', { id: u('tv:v') }))!.rotation_pending).toBe(true);
    expect((await w.row('user_profiles', { id: u('m') }))!.is_team_member).toBe(false);
    expect(w.teams.readers(u('tv:v'))).toEqual({ [u('a')]: 'admin' });
  });

  it('T13b: a vault needs a new key whichever way someone leaves it, and nothing is flagged when the vault goes', async () => {
    const leave: Record<string, (w: World, vault: string) => Promise<unknown>> = {
      'the account of the owner is deleted': (w) => {
        w.users.delete(u('a'));
        return userDeleted({ store: w.store, files: w.files, directory: w.directory, effects: w.fx }, u('a'));
      },
      'the account of a member is deleted': (w) => {
        w.users.delete(u('b'));
        return userDeleted({ store: w.store, files: w.files, directory: w.directory, effects: w.fx }, u('b'));
      },
      'a seat is taken': (w) => w.ok('service', del('team_members', [['user_id', u('b')]])),
      'the service takes the vault row': (w, vault) => w.ok('service', del('team_vault_members', [['team_vault_id', vault], ['user_id', u('b')]])),
      'a vault admin removes them': (w, vault) => w.ok('a', { kind: 'rpc', fn: 'remove_team_vault_member', args: { p_vault_id: vault, p_user_id: u('b') } }),
    };
    for (const [how, act] of Object.entries(leave)) {
      const w = await World.create();
      for (const who of ['a', 'b', 'c']) await w.mkUser(who, 'team');
      await w.mkTeam('t', 'a');
      for (const who of ['a', 'b', 'c']) await w.addMember('t', who, 'admin');
      const vault = await w.mkVault('t', 'v', 'c');
      for (const who of ['a', 'b', 'c']) await w.addVaultMember('v', who, 'admin');
      const other = await w.mkVault('t', 'other', 'c');
      await w.addVaultMember('other', 'c', 'admin');
      expect(await w.row('team_vaults', { id: vault })).toMatchObject({ rotation_pending: false });
      await act(w, vault);
      expect([how, (await w.row('team_vaults', { id: vault }))!.rotation_pending, (await w.row('team_vaults', { id: other }))!.rotation_pending]).toEqual([how, true, false]);
      await w.ok('service', del('team_vaults', [['id', vault]]));
      expect(await w.row('team_vaults', { id: vault })).toBeNull();
    }
  });

  it('T13c: whoever leaves is marked as gone also when the write stops half way and is tried again', async () => {
    const leave: Record<string, (w: World) => Promise<unknown>> = {
      'the account of the owner is deleted': (w) => {
        w.users.delete(u('a'));
        return userDeleted({ store: w.store, files: w.files, directory: w.directory, effects: w.fx }, u('a'));
      },
      'the seats are taken': (w) => w.ok('service', del('team_members', [['team_id', u('team:t')]])),
    };
    for (const [how, act] of Object.entries(leave)) {
      for (let landed = 0, total = 1; landed < total; landed++) {
        const w = await World.create();
        for (const who of ['a', 'b']) await w.mkUser(who, 'team');
        await w.mkTeam('t', 'a');
        for (const who of ['a', 'b']) await w.addMember('t', who, 'admin');
        for (const name of how.startsWith('the account') ? ['v1', 'v2', 'v3'] : []) {
          await w.mkVault('t', name, 'b');
          for (const who of ['a', 'b']) await w.addVaultMember(name, who, 'admin');
        }
        const commit = w.store.commit.bind(w.store);
        vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
          total = writes.length;
          await commit(writes.slice(0, landed), guards);
          throw new ConflictError('a later chunk failed');
        });
        await act(w);
        expect([how, landed, (await w.rows('team_vaults')).filter((v) => !v.rotation_pending)]).toEqual([how, landed, []]);
        const seated = new Set((await w.rows('team_members')).map((m) => m.user_id));
        expect([how, landed, (await w.rows('user_profiles')).filter((p) => p.is_team_member !== seated.has(p.id))]).toEqual([how, landed, []]);
      }
    }
  });

  it('T14: a former admin with a leftover vault row has no power', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('fa', 'team');
    await w.mkUser('x', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'fa', 'admin');
    await w.addMember('t', 'x');
    await w.mkVault('t', 'v', 'a');
    await w.addVaultMember('v', 'a', 'admin');
    await w.addVaultMember('v', 'fa', 'admin');
    await w.addVaultMember('v', 'x', 'editor');
    await w.insert('vault_key_wraps', { team_vault_id: u('tv:v'), user_id: u('x'), ephemeral_public_key_b64: 'pk', encrypted_vek_b64: 'vek' });
    await w.insert('vault_folders', { id: u('folder:t14'), vault_id: u('tv:v'), name: 'F' });
    await w.insert('vault_folder_permissions', { vault_id: u('tv:v'), folder_id: u('folder:t14'), user_id: u('x'), role: 'viewer' });
    await w.insert('vault_password_history', { vault_id: u('tv:v'), entry_id: crypto.randomUUID(), username: 'root', password_encrypted: 'enc', changed_by: u('a') });
    const tm = (await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u('fa') }]))[0]!;
    await w.store.commit([{ kind: 'delete', spec: (await import('../../src/schema/tables.ts')).tableSpec('team_members'), rowId: tm.id as string, row: null }], new Map());
    expect(await w.rows('team_vault_members', [{ column: 'user_id', op: 'eq', value: u('fa') }])).toHaveLength(1);

    expect(await w.err('fa', del('team_vault_members', [['team_vault_id', u('tv:v')], ['user_id', u('x')]]))).toMatch(/^42501/);
    expect(await w.err('fa', del('vault_key_wraps', [['team_vault_id', u('tv:v')], ['user_id', u('x')]]))).toMatch(/^42501/);
    expect(await w.ok('fa', sel('vault_password_history', [['vault_id', u('tv:v')]]))).toHaveLength(0);
    expect(await w.ok('fa', sel('vault_folder_permissions', [['vault_id', u('tv:v')]]))).toHaveLength(0);
    expect(await w.err('fa', ins('vault_password_history', { vault_id: u('tv:v'), entry_id: crypto.randomUUID(), username: 'u', changed_by: u('fa') }))).toMatch(/^42501/);
  });

  it('T14b: a vault row that outlived its seat opens no entry, folder, lock or grant', async () => {
    const w = await World.create();
    for (const who of ['a', 'left', 'x']) await w.mkUser(who, 'team');
    await w.mkTeam('t', 'a');
    for (const who of ['a', 'left', 'x']) await w.addMember('t', who, 'admin');
    const vault = await w.mkVault('t', 'v', 'a');
    for (const who of ['a', 'left']) await w.addVaultMember('v', who, 'admin');
    const folder = u('folder:t14b');
    await w.insert('vault_folders', { id: folder, vault_id: vault, name: 'F' });
    await w.insert('vault_entries', { id: u('entry:t14b'), vault_id: vault, name: 'e', entry_type: 'ssh', folder_id: folder });
    await w.insert('vault_locks', { vault_id: vault, locked_by: u('a'), expires_at: w.nowIso });
    const inVault: [string, unknown][] = [['vault_id', vault]];
    const tables = ['vault_entries', 'vault_folders', 'vault_locks'];
    for (const table of tables) expect([table, await affected(w, 'left', sel(table, inVault))]).toEqual([table, 1]);

    const seat = (await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u('left') }]))[0]!;
    await w.store.commit([{ kind: 'delete', spec: (await import('../../src/schema/tables.ts')).tableSpec('team_members'), rowId: seat.id as string, row: null }], new Map());
    for (const table of tables) expect([table, await affected(w, 'left', sel(table, inVault))]).toEqual([table, 0]);
    expect(await affected(w, 'left', upd('vault_folders', { name: 'New' }, inVault))).toBe(0);
    expect(await affected(w, 'left', del('vault_folders', inVault))).toBe(0);
    expect(await w.err('left', ins('vault_folders', { vault_id: vault, name: 'G' }))).toMatch(/^42501/);
    const grant = (who: string, role: string) => ins('vault_folder_permissions', { vault_id: vault, folder_id: folder, user_id: u(who), role });
    expect(await w.err('a', grant('left', 'editor'))).toMatch(/^P0001/);
    await w.ok('a', grant('a', 'editor'));
  });

  it('T14c: reading a large vault asks the database for the caller\'s role once, not once per row', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    const vault = await w.mkVault('t', 'v', 'a');
    await w.addVaultMember('v', 'a', 'admin');
    const reads = async () => {
      const spies = [vi.spyOn(w.store, 'list').mockClear(), vi.spyOn(w.store, 'get').mockClear()];
      await w.ok('a', sel('vault_entries', [['vault_id', vault]]));
      return spies.reduce((n, spy) => n + spy.mock.calls.length, 0);
    };
    const add = (from: number, to: number) =>
      w.insert('vault_entries', Array.from({ length: to - from }, (_, i) => ({ id: u(`many:${from + i}`), vault_id: vault, name: 'e', entry_type: 'ssh' })));
    await add(0, 1);
    const one = await reads();
    await add(1, 500);
    expect(await reads()).toBe(one);
  });

  it('T15: key wraps only for team members', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('m', 'team');
    await w.mkUser('out');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'm');
    await w.mkVault('t', 'v', 'a');
    await w.addVaultMember('v', 'a', 'admin');
    expect(await w.err('a', addVaultMember('v', 'out', 'viewer'))).toMatch(/^42501/);
    await w.ok('a', addVaultMember('v', 'm', 'viewer'));
  });

  it('T16: admins cannot insert invitations directly', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    expect(await w.err('a', ins('team_invitations', { team_id: u('team:t'), email: 'new@plan.test', invited_by: u('a') }))).toMatch(/^42501/);
  });

  it('T17: a team admin reads invitations; only the service changes one', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('p');
    const team = await w.mkTeam('t', 'a');
    const other = await w.mkTeam('t2', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t2', 'a', 'admin');
    const id = u('inv:pending');
    await w.insert('team_invitations', { id, team_id: team, email: 'p@plan.test', invited_by: u('a'), status: 'pending' });
    const before = (await w.row('team_invitations', { id }))!;
    const daysOff = (days: number) => new Date(Date.parse(String(before.expires_at)) + days * 86_400_000).toISOString();
    for (const values of [
      { email: 'a@plan.test' }, { role: 'admin' }, { invited_by: u('p') }, { team_id: other }, { token: 'another' },
      { expires_at: daysOff(30) }, { expires_at: daysOff(-3) }, { status: 'expired' }, { status: 'accepted' },
    ]) {
      expect(await affected(w, 'a', upd('team_invitations', values, [['id', id]]))).toBe(0);
    }
    expect(await w.row('team_invitations', { id })).toEqual(before);
    expect(await w.ok('a', sel('team_invitations'))).toHaveLength(1);
    expect(await affected(w, 'service', upd('team_invitations', { status: 'expired' }, [['id', id]]))).toBe(1);
  });

  it('T17b: the invited person may only decline, once, while the invitation is pending', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('p');
    const team = await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'p', 'admin');
    const other = await w.mkTeam('t2', 'a');
    const id = u('inv:pending');
    await w.insert('team_invitations', { id, team_id: team, email: 'p@plan.test', invited_by: u('a'), status: 'pending' });
    const before = (await w.row('team_invitations', { id }))!;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const declined = { status: 'declined', responded_at: new Date().toISOString() };
    for (const values of [
      { email: 'a@plan.test' }, { role: 'admin' }, { invited_by: u('p') }, { team_id: other }, { token: 'another' }, { expires_at: tomorrow },
    ]) {
      expect(await w.err('p', upd('team_invitations', { ...declined, ...values }, [['id', id]]))).toMatch(/^42501/);
    }
    for (const status of ['accepted', 'expired', 'pending']) {
      expect(await w.err('p', upd('team_invitations', { status }, [['id', id]]))).toMatch(/^42501/);
    }
    expect(await w.row('team_invitations', { id })).toEqual(before);
    expect(await affected(w, 'p', upd('team_invitations', declined, [['id', id]]))).toBe(1);
    expect(await w.err('p', upd('team_invitations', { status: 'pending' }, [['id', id]]))).toMatch(/^42501/);
    expect(await w.err('p', upd('team_invitations', declined, [['id', id]]))).toMatch(/^42501/);
  });
});

describe('unique keys under races', () => {
  it('parallel inserts of the same pair: one wins, the rest get 23505', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('m', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'm');
    await w.mkVault('t', 'v', 'a');
    const res = await Promise.all(
      Array.from({ length: 5 }, () => w.call('service', ins('team_vault_members', { team_vault_id: u('tv:v'), user_id: u('m'), role: 'viewer' }))),
    );
    expect(res.filter((r) => r.body.error === null)).toHaveLength(1);
    expect(res.filter((r) => r.body.error?.code === '23505')).toHaveLength(4);
  });

  it('an entry saved while the creator deletes the empty vault is kept, and so is the vault', async () => {
    const w = await World.create();
    await w.mkUser('a', 'team');
    await w.mkUser('m', 'team');
    await w.mkTeam('t', 'a');
    await w.addMember('t', 'a', 'admin');
    await w.addMember('t', 'm', 'admin');
    await w.mkVault('t', 'v', 'a');
    await w.addVaultMember('v', 'm', 'admin');
    const latestGuard = w.store.latestGuard.bind(w.store);
    vi.spyOn(w.store, 'latestGuard').mockImplementationOnce(async (scope) => {
      await w.ok('m', upsertEntry('e', 'v'));
      return latestGuard(scope);
    });
    expect(await affected(w, 'a', del('team_vaults', [['id', u('tv:v')]]))).toBe(0);
    expect(await w.rows('team_vaults')).toHaveLength(1);
    expect(await w.rows('vault_entries')).toHaveLength(1);
  });

  it('parallel upserts on the conflict target converge on one row', async () => {
    const w = await World.create();
    await w.mkUser('k');
    const res = await Promise.all(
      ['pk1', 'pk2', 'pk3'].map((key) =>
        w.call('k', { kind: 'query', op: 'upsert', table: 'user_public_keys', onConflict: 'user_id, device_id', rows: { user_id: u('k'), device_id: 'dev-1', public_key_b64: key } }),
      ),
    );
    expect(res.every((r) => r.body.error === null)).toBe(true);
    expect(await w.rows('user_public_keys')).toHaveLength(1);
  });
});
