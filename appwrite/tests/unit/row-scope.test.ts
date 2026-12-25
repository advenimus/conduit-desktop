import { describe, expect, it, vi } from 'vitest';
import { rowIdFor } from '../../src/api/codec.ts';
import { Ctx } from '../../src/api/context.ts';
import type { Filter, Row } from '../../src/api/filters.ts';
import { POLICIES, policyFor } from '../../src/api/policies.ts';
import { UnitOfWork } from '../../src/api/uow.ts';
import { tableSpec } from '../../src/schema/tables.ts';
import type { TableSpec } from '../../src/schema/types.ts';
import { u, World } from './harness.ts';
import { sel, upd } from './requests.ts';

const PEOPLE = ['a1', 'a2', 'm1', 'v1', 'x', 'former', 'outsider', 'invitee', 'founder'] as const;

/** Two teams, a vault in each, a former member left with a vault row, a team that ended with its owner in one of its two vaults, and rows of every table kind. */
async function richWorld(): Promise<World> {
  const w = await World.create();
  for (const p of PEOPLE) await w.mkUser(p, 'team');
  await w.mkTeam('acme', 'a1');
  await w.mkTeam('other', 'x');
  await w.addMember('acme', 'a1', 'admin');
  await w.addMember('acme', 'a2', 'admin');
  await w.addMember('acme', 'm1');
  await w.addMember('acme', 'v1');
  await w.addMember('other', 'x', 'admin');
  await w.addMember('other', 'm1');
  await w.mkVault('acme', 'av', 'a1');
  await w.mkVault('other', 'ov', 'x');
  await w.addVaultMember('av', 'a1', 'admin');
  await w.addVaultMember('av', 'm1', 'editor');
  await w.addVaultMember('av', 'v1', 'viewer');
  await w.addVaultMember('av', 'former', 'editor');
  await w.addVaultMember('ov', 'x', 'admin');
  await w.addVaultMember('ov', 'm1', 'viewer');
  await w.mkTeam('ended', 'founder', 5, null);
  await w.mkVault('ended', 'ev', 'founder');
  await w.mkVault('ended', 'ew', 'x');
  await w.addVaultMember('ev', 'founder', 'editor');
  await w.addVaultMember('ev', 'former', 'admin');

  for (const [vault, admin, member] of [['av', 'a1', 'm1'], ['ov', 'x', 'm1']] as const) {
    const vid = u(`tv:${vault}`);
    await w.insert('vault_key_wraps', [admin, member].map((who) => ({ team_vault_id: vid, user_id: u(who), ephemeral_public_key_b64: 'pk', encrypted_vek_b64: 'vek' })));
    await w.insert('vault_folders', { id: u(`folder:${vault}`), vault_id: vid, name: 'F' });
    await w.insert('vault_folder_permissions', { vault_id: vid, folder_id: u(`folder:${vault}`), user_id: u(member), role: 'viewer' });
    await w.insert('vault_entries', [
      { id: u(`entry:${vault}:1`), vault_id: vid, name: 'one', entry_type: 'ssh', folder_id: u(`folder:${vault}`) },
      { id: u(`entry:${vault}:2`), vault_id: vid, name: 'two', entry_type: 'web' },
    ]);
    await w.insert('vault_password_history', { vault_id: vid, entry_id: u(`entry:${vault}:2`), username: 'root', changed_by: u(admin) });
    await w.insert('vault_locks', { vault_id: vid, locked_by: u(admin), expires_at: w.ago(-60), user_email: `${admin}@plan.test` });
  }
  for (const team of ['acme', 'other']) {
    await w.insert('vault_audit_log', { team_id: u(`team:${team}`), actor_id: u('m1'), actor_email: 'm1@plan.test', action: 'entry_view' });
  }
  await w.insert('team_invitations', [
    { team_id: u('team:acme'), email: 'invitee@plan.test', invited_by: u('a1') },
    { team_id: u('team:other'), email: 'm1@plan.test', invited_by: u('x') },
    { team_id: u('team:other'), email: 'nobody@plan.test', invited_by: u('x') },
  ]);
  for (const who of ['a1', 'm1', 'x', 'outsider']) {
    await w.insert('user_public_keys', { user_id: u(who), device_id: `d-${who}`, public_key_b64: 'pk' });
    await w.insert('user_key_backups', { user_id: u(who), encrypted_private_key_b64: 'k', kdf_salt_b64: 's' });
    await w.insert('device_auth_requests', { user_id: u(who), requesting_device_id: 'd', requesting_device_name: 'n', requesting_public_key_b64: 'pk' });
    await w.insert('feedback_submissions', { user_id: u(who), user_email: `${who}@plan.test`, type: 'bug', title: 't', description: 'd' });
    await w.insert('personal_vault_owners', { vault_key: u(`pv:${who}`), owner_id: u(who) });
    await w.insert('pairings', { user_id: u(who), host_id: u(`host:${who}`) });
    await w.live(who, `pv:${who}`, `dev:${who}`, 10);
  }
  return w;
}

const ids = (spec: TableSpec, rows: Row[]) => rows.map((r) => rowIdFor(spec, r)).sort();

/** What the row rules alone show the caller, read over the whole table. */
async function ruleView(w: World, who: string, spec: TableSpec): Promise<string[]> {
  const ctx = new Ctx(w.caller(who), new UnitOfWork(w.store, w.clock), w.directory);
  const check = policyFor(spec.name).select!;
  const shown: Row[] = [];
  for (const r of await w.rows(spec.name)) if (await check(r, ctx)) shown.push(r);
  return ids(spec, shown);
}

describe('reads are narrowed in the database before the row rules run', () => {
  it('every caller sees exactly the rows the row rules show, in every table', async () => {
    const w = await richWorld();
    w.unverified.add('outsider');
    let shownSomewhere = 0;
    for (const table of Object.keys(POLICIES).filter((t) => POLICIES[t]!.select)) {
      const spec = tableSpec(table);
      for (const who of [...PEOPLE, 'anon']) {
        const expected = await ruleView(w, who, spec);
        const got = ids(spec, (await w.ok(who, sel(table))) as Row[]);
        expect({ table, who, rows: got }).toEqual({ table, who, rows: expected });
        shownSomewhere += expected.length;
      }
    }
    expect(shownSomewhere).toBeGreaterThan(100);
    expect(await ruleView(w, 'founder', tableSpec('teams'))).toEqual([u('team:ended')]);
    expect(await ruleView(w, 'founder', tableSpec('team_vaults'))).toEqual([u('tv:ev')]);
    expect(await ruleView(w, 'former', tableSpec('team_vaults'))).toEqual([]);
  });

  it('a caller\'s read loads only rows of their own vaults, and none from tables they cannot read', async () => {
    const w = await richWorld();
    const loaded: { table: string; rows: Row[] }[] = [];
    const list = w.store.list.bind(w.store);
    vi.spyOn(w.store, 'list').mockImplementation(async (spec: TableSpec, filters: readonly Filter[], opts) => {
      const rows = await list(spec, filters, opts);
      loaded.push({ table: spec.name, rows });
      return rows;
    });
    const from = (table: string) => loaded.filter((l) => l.table === table).flatMap((l) => l.rows);

    await w.ok('v1', sel('vault_entries'));
    expect(from('vault_entries').map((r) => r.vault_id)).toEqual([u('tv:av'), u('tv:av')]);
    await w.ok('outsider', upd('vault_entries', { name: 'x' }, []));
    await w.ok('outsider', sel('vault_audit_log'));
    expect(from('vault_entries')).toHaveLength(2);
    expect(from('vault_audit_log')).toHaveLength(0);

    loaded.length = 0;
    for (const table of ['device_fingerprints', 'abuse_flags', 'app_config', 'rate_limits', 'pairing_push', 'personal_vault_guest_grace']) {
      expect(await w.ok('m1', sel(table))).toEqual([]);
    }
    expect(loaded).toEqual([]);
  });

  it("a team's long audit log still reads a page at a time, as every released app asks for it", async () => {
    const w = await richWorld();
    const spec = tableSpec('vault_audit_log');
    const table = w.store.tables.get('vault_audit_log')!;
    const template = (await w.rows('vault_audit_log', [{ column: 'team_id', op: 'eq', value: u('team:acme') }]))[0]!;
    for (let i = 0; i < 60_000; i++) {
      const row = { ...template, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` };
      table.set(rowIdFor(spec, row), row);
    }
    const page = { ...sel('vault_audit_log', [['team_id', u('team:acme')]]), order: [{ column: 'created_at', ascending: false }], limit: 50, offset: 0 };
    expect(await w.ok('a1', page)).toHaveLength(50);
  });
});
