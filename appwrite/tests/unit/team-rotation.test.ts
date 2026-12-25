import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ApiRequest } from '../../src/api/handler.ts';
import { tableSpec } from '../../src/schema/tables.ts';
import { u, World } from './harness.ts';
import { del, ins, sel, upd } from './requests.ts';

const vault = u('tv:office');
const entryId = u('e');
const historyId = u('h');
const bytes = (n: number, size = 32) => Buffer.alloc(size, n).toString('base64');
const ephemeral = generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const wrap = (name: string) => ({ user_id: u(name), ephemeral_public_key_b64: ephemeral, encrypted_vek_b64: bytes(4, 60) });
const fields = (n: number) => ({
  password_encrypted: bytes(n), private_key_encrypted: null, totp_secret_encrypted: null, config_encrypted: bytes(n + 1), tags_encrypted: null,
});
const args = () => ({
  p_vault_id: vault, p_expected_version: 1,
  p_wraps: [wrap('admin'), wrap('member')],
  p_entries: [{ id: entryId, before: fields(1), after: fields(7) }],
  p_history: [{ id: historyId, before: { password_encrypted: bytes(5) }, after: { password_encrypted: bytes(6) } }],
});
const rotate = (over: Record<string, unknown> = {}): ApiRequest => ({ kind: 'rpc', fn: 'rotate_team_vault_key', args: { ...args(), ...over } });

const add = (name: string, version = 1): ApiRequest => ({
  kind: 'rpc', fn: 'add_team_vault_member', args: {
    p_vault_id: vault, p_expected_version: version, p_role: 'viewer', p_wrap: wrap(name),
  },
});
const remove = (name: string): ApiRequest => ({
  kind: 'rpc', fn: 'remove_team_vault_member', args: { p_vault_id: vault, p_user_id: u(name) },
});

async function setup(enabled = true) {
  const w = await World.create();
  if (enabled) await w.insert('app_config', { key: 'team_vault_rotation', value: true });
  for (const name of ['admin', 'member', 'outsider']) await w.mkUser(name, 'team');
  await w.mkTeam('company', 'admin');
  await w.addMember('company', 'admin', 'admin');
  await w.addMember('company', 'member');
  await w.mkVault('company', 'office', 'admin');
  await w.addVaultMember('office', 'admin', 'admin');
  await w.addVaultMember('office', 'member', 'editor');
  await w.insert('vault_key_wraps', ['admin', 'member'].map((name) => ({ ...wrap(name), team_vault_id: vault, key_version: 1, encrypted_vek_b64: bytes(2, 60) })));
  await w.insert('vault_entries', { id: entryId, vault_id: vault, name: 'Database', entry_type: 'ssh', updated_by: u('member'), ...fields(1) });
  await w.insert('vault_password_history', { id: historyId, vault_id: vault, entry_id: entryId, changed_by: u('member'), password_encrypted: bytes(5), deleted_at: w.ago(100) });
  await w.update('team_vaults', { rotation_pending: true }, [{ column: 'id', op: 'eq', value: vault }]);
  return w;
}

describe('team key rotation', () => {
  it('publishes every wrap and ciphertext including deleted history in the same commit as the version', async () => {
    const w = await setup();
    const before = w.store.commits;
    expect(await w.ok('admin', rotate())).toEqual({ key_version: 2 });
    expect(w.store.commits).toBe(before + 1);
    expect(await w.row('team_vaults', { id: vault })).toMatchObject({ key_version: 2, rotation_pending: false });
    expect(await w.row('vault_entries', { id: entryId })).toMatchObject({ ...fields(7), name: 'Database', updated_by: u('member') });
    expect(await w.row('vault_password_history', { id: historyId })).toMatchObject({ password_encrypted: bytes(6), changed_by: u('member'), deleted_at: w.ago(100) });
    expect(await w.rows('vault_key_wraps')).toHaveLength(4);
    const memberWraps = await w.ok('member', sel('vault_key_wraps', [['team_vault_id', vault]]));
    expect(memberWraps).toHaveLength(2);
    expect(memberWraps).toEqual(expect.arrayContaining([
      expect.objectContaining({ user_id: u('member'), key_version: 1, encrypted_vek_b64: bytes(2, 60) }),
      expect.objectContaining({ user_id: u('member'), key_version: 2, encrypted_vek_b64: bytes(4, 60) }),
    ]));
    for (const person of ['admin', 'member']) {
      expect(await w.rows('vault_key_wraps', [{ column: 'key_version', op: 'eq', value: 2 }])).toContainEqual(expect.objectContaining(wrap(person)));
    }
  });
});

describe('atomic rotation limit', () => {
  // One application update, two guards, two wraps, one entry and one history row make seven.
  for (const additional of [93, 94]) {
    it(`handles ${additional + 7} operations without a partial commit`, async () => {
      const w = await setup();
      const extra = Array.from({ length: additional }, (_, i) => ({ id: u(`entry-${i}`), before: fields(1), after: fields(8) }));
      await w.insert('vault_entries', extra.map(({ id, before }) => ({ id, name: 'test', entry_type: 'ssh', vault_id: vault, ...before })));
      const empty = { password_encrypted: null, private_key_encrypted: null, totp_secret_encrypted: null, config_encrypted: null, tags_encrypted: null };
      await w.insert('vault_entries', { id: u('blank'), vault_id: vault, name: 'blank', entry_type: 'web' });
      const before = w.store.commits;
      const request = rotate({ p_entries: [...args().p_entries, ...extra, { id: u('blank'), before: empty, after: empty }] });
      if (additional === 93) {
        expect(await w.ok('admin', request)).toEqual({ key_version: 2 });
        expect(w.store.commits).toBe(before + 1);
      } else {
        expect(await w.err('admin', request)).toMatch(/^54000/);
        expect(w.store.commits).toBe(before);
        await unchanged(w);
      }
    });
  }
});

async function unchanged(w: World) {
  expect(await w.row('team_vaults', { id: vault })).toMatchObject({ key_version: 1, rotation_pending: true });
  expect(await w.rows('vault_key_wraps')).toHaveLength(2);
  expect(await w.row('vault_entries', { id: entryId })).toMatchObject(fields(1));
  expect(await w.row('vault_password_history', { id: historyId })).toMatchObject({ password_encrypted: bytes(5) });
}

describe('rotation checks before publication', () => {
  it('requires both team and vault administrator roles', async () => {
    const w = await setup();
    expect(await w.err('outsider', rotate())).toMatch(/^42501/);
    expect(await w.err('member', rotate())).toMatch(/^42501/);
    await w.ok('admin', upd('team_vault_members', { role: 'admin' }, [['user_id', u('member')]]));
    expect(await w.err('member', rotate())).toMatch(/^42501/);
    await w.ok('admin', upd('team_vault_members', { role: 'editor' }, [['user_id', u('member')]]));
    await w.ok('service', upd('team_members', { role: 'admin' }, [['user_id', u('member')]]));
    expect(await w.err('member', rotate())).toMatch(/^42501/);
    await unchanged(w);
  });

  it('wraps the new key for an owner without a seat, and for nobody else without one', async () => {
    const w = await setup();
    const leave = async (who: string) => {
      const seat = (await w.rows('team_members', [{ column: 'user_id', op: 'eq', value: u(who) }]))[0]!;
      // A vault row that outlived its seat, as only the owner's normally does.
      await w.store.commit([{ kind: 'delete', spec: tableSpec('team_members'), rowId: seat.id as string, row: null }], new Map());
    };
    await leave('member');
    expect(await w.err('admin', rotate())).toMatch(/^40001/);
    await w.update('teams', { owner_id: u('member') }, [{ column: 'id', op: 'eq', value: u('team:company') }]);
    expect(await w.err('member', rotate())).toMatch(/^42501/);
    expect(await w.ok('admin', rotate())).toEqual({ key_version: 2 });
    expect(await w.rows('vault_key_wraps', [{ column: 'key_version', op: 'eq', value: 2 }])).toHaveLength(2);
    await leave('admin');
    for (const who of ['admin', 'member']) expect(await w.err(who, rotate({ p_expected_version: 2 }))).toMatch(/^42501/);
  });

  it('requires the exact current version, member IDs and original ciphertext, even for deleted rows', async () => {
    const w = await setup();
    const e = args().p_entries[0]!;
    for (const bad of [
      { p_expected_version: 2 },
      { p_wraps: [wrap('member')] },
      { p_wraps: [wrap('admin'), wrap('outsider')] },
      { p_entries: [] },
      { p_entries: [{ ...e, id: u('unknown') }] },
      { p_entries: [{ ...e, before: fields(2) }] },
      { p_history: [] },
      { p_history: [{ ...args().p_history[0], before: { password_encrypted: bytes(1) } }] },
    ]) expect(await w.err('admin', rotate(bad))).toMatch(/^40001/);
    await unchanged(w);
  });

  it('rejects malformed, incomplete and duplicate changes without modifying any row', async () => {
    const w = await setup();
    const e = args().p_entries[0]!;
    for (const bad of [
      { p_wraps: [wrap('admin'), wrap('admin')] },
      { p_wraps: [wrap('admin'), { ...wrap('member'), encrypted_vek_b64: '' }] },
      { p_wraps: [wrap('admin'), { ...wrap('member'), ephemeral_public_key_b64: bytes(7, 44) }] },
      { p_entries: [e, e] },
      { p_entries: [{ ...e, before: { password_encrypted: bytes(1) } }] },
      { p_entries: [{ ...e, after: { ...e.after, name: 'change' } }] },
      { p_entries: [{ ...e, after: { ...e.after, password_encrypted: null } }] },
      { p_entries: [{ ...e, after: { ...e.after, tags_encrypted: bytes(1) } }] },
      { p_entries: [{ ...e, after: e.before }] },
      { p_history: [{ ...args().p_history[0], after: { password_encrypted: 'invalid' } }] },
    ]) expect(await w.err('admin', rotate(bad))).toMatch(/^22023/);
    await unchanged(w);
  });

  it('does not let legacy clients activate a key or stage future wraps through ordinary writes', async () => {
    const w = await setup();
    expect(await w.err('admin', upd('team_vaults', { key_version: 2 }, [['id', vault]]))).toMatch(/^42501/);
    expect(await w.err('admin', ins('vault_key_wraps', { ...wrap('admin'), team_vault_id: vault, key_version: 2 }))).toMatch(/^42501/);
    await unchanged(w);
  });
});

const saveEntry = (version?: number): ApiRequest => ({
  kind: 'rpc', fn: 'upsert_vault_entry_versioned',
  args: { p_id: entryId, p_vault_id: vault, p_name: 'Database', p_entry_type: 'ssh', p_password_encrypted: bytes(42), p_key_version: version },
});
describe('writes using an outdated team vault key', () => {
  it('checks the key version in the entry RPC and refuses unversioned encrypted writes after rotation', async () => {
    const w = await setup();
    await w.ok('admin', rotate());
    for (const version of [undefined, 1, 3]) expect(await w.err('member', saveEntry(version))).toMatch(/^40001/);
    expect(await w.row('vault_entries', { id: entryId })).toMatchObject(fields(7));
    await w.ok('member', saveEntry(2));
    expect(await w.row('vault_entries', { id: entryId })).toMatchObject({ password_encrypted: bytes(42), updated_by: u('member') });
  });

  it.each(['vault_entries', 'vault_password_history'])('checks direct inserts, updates and upserts on %s', async (table) => {
    const w = await setup();
    await w.ok('admin', rotate());
    const row = table === 'vault_entries'
      ? { id: entryId, vault_id: vault, name: 'DB', entry_type: 'ssh', updated_by: u('member') }
      : { id: historyId, vault_id: vault, entry_id: entryId };
    const metadata = table === 'vault_entries' ? { updated_by: u('member') } : {};
    const writes = [
      { op: 'insert' as const, rows: { ...row, id: u('new'), password_encrypted: bytes(8) } },
      { op: 'upsert' as const, rows: { ...row, password_encrypted: bytes(7) } },
      { op: 'update' as const, filters: [{ column: 'id', op: 'eq', value: row.id }], values: { ...metadata, password_encrypted: null } },
    ];
    for (const write of writes) {
      const request = { kind: 'query' as const, table, ...write };
      expect(await w.err('member', request)).toMatch(/^40001/);
      expect(await w.err('member', { ...request, key_version: 1 })).toMatch(/^40001/);
      await w.ok('member', { ...request, key_version: 2 });
    }
    expect(await w.row(table, { id: row.id })).toMatchObject({ password_encrypted: null });
    await w.ok('member', { kind: 'query', op: 'update', table, key_version: 2, values: { ...metadata, deleted_at: w.nowIso },
      filters: [{ column: 'id', op: 'eq', value: row.id }] });
  });
});

function beforeCommit(w: World, concurrent: () => Promise<unknown>): void {
  const commit = w.store.commit.bind(w.store);
  vi.spyOn(w.store, 'commit').mockImplementationOnce(async (writes, guards) => {
    await concurrent();
    await commit(writes, guards);
  });
}

describe('concurrent vault writes', () => {
  it.each([
    ['entry RPC', saveEntry(1)],
    ['direct history write', { kind: 'query', op: 'update', table: 'vault_password_history', key_version: 1,
      values: { password_encrypted: bytes(15) }, filters: [{ column: 'id', op: 'eq', value: historyId }] }],
    ['direct entry deletion', { kind: 'query', op: 'delete', table: 'vault_entries', key_version: 1, filters: [{ column: 'id', op: 'eq', value: entryId }] }],
    ['member removal', remove('member')],
    ['member added', add('outsider')],
  ] as const)('never publishes an outdated snapshot after a concurrent %s', async (_what, write) => {
    const w = await setup();
    await w.addMember('company', 'outsider');
    beforeCommit(w, () => w.ok('admin', write));
    expect(await w.err('admin', rotate())).toMatch(/^40001/);
    expect(await w.row('team_vaults', { id: vault })).toMatchObject({ key_version: 1, rotation_pending: true });
    expect(await w.rows('vault_key_wraps')).toHaveLength(_what === 'member removal' ? 1 : _what === 'member added' ? 3 : 2);
  });

  it('rechecks the team admin role when it was revoked before activation', async () => {
    const w = await setup();
    beforeCommit(w, () => w.ok('service', upd('team_members', { role: 'member' }, [['user_id', u('admin')]])));
    expect(await w.err('admin', rotate())).toMatch(/^40001/);
    expect(await w.err('admin', rotate())).toMatch(/^42501/);
    await unchanged(w);
  });

  it('refuses an older write already in progress when rotation commits', async () => {
    const w = await setup();
    beforeCommit(w, () => w.ok('admin', rotate()));
    const result = await w.call('member', saveEntry(1));
    expect(result.body.error).toMatchObject({ code: '40001', hint: 'vault_key_stale' });
    expect(await w.row('vault_entries', { id: entryId })).toMatchObject(fields(7));
  });

  it('refuses a direct history write already in progress when rotation commits', async () => {
    const w = await setup();
    beforeCommit(w, () => w.ok('admin', rotate()));
    const result = await w.call('member', { kind: 'query', op: 'update', table: 'vault_password_history', key_version: 1, values: { password_encrypted: bytes(12) }, filters: [{ column: 'id', op: 'eq', value: historyId }] });
    expect(result.body.error).toMatchObject({ code: '40001', hint: 'vault_key_stale' });
    expect(await w.row('vault_password_history', { id: historyId })).toMatchObject({ password_encrypted: bytes(6) });
  });

  it('never publishes an incomplete rotation after a failed commit', async () => {
    const w = await setup();
    vi.spyOn(w.store, 'commit').mockRejectedValueOnce(new Error('store offline'));
    expect((await w.call('admin', rotate())).status).toBe(500);
    await unchanged(w);
  });
});

it('requires a new snapshot if an existing wrap is removed while rotating', async () => {
  const w = await setup();
  beforeCommit(w, () => w.ok('service', del('vault_key_wraps', [['user_id', u('member')]])));
  expect(await w.err('admin', rotate())).toMatch(/^40001/);
  expect(await w.row('team_vaults', { id: vault })).toMatchObject({ key_version: 1 });
  expect(await w.rows('vault_key_wraps')).toHaveLength(1);
});

describe('team vault rollout', () => {
  it('defaults to off, enables only on a true service flag, and can pause without relaxing key checks', async () => {
    const w = await setup(false);
    const flag = 'team_vault_rotation';
    expect((await w.call('admin', rotate())).body.error?.hint).toBe('vault_rotation_disabled');
    expect(await w.err('admin', ins('app_config', { key: flag, value: true }))).toMatch(/^42501/);
    await w.insert('app_config', { key: flag, value: 'true' });
    expect((await w.call('admin', rotate())).body.error?.hint).toBe('vault_rotation_disabled');
    await unchanged(w);
    const set = (value: boolean) => w.update('app_config', { value }, [{ column: 'key', op: 'eq', value: flag }]);
    await set(true);
    await w.ok('admin', rotate());
    await set(false);
    expect((await w.call('admin', rotate({ p_expected_version: 2 }))).body.error?.hint).toBe('vault_rotation_disabled');
    expect(await w.err('admin', saveEntry())).toMatch(/^40001/);
    expect(await w.err('admin', saveEntry(1))).toMatch(/^40001/);
    await w.ok('admin', saveEntry(2));
  });

  it.each([false, true])('prevents the legacy desktop from rekeying locally or force-uploading into v1 (enabled=%s)', async (enabled) => {
    const w = await setup(enabled);
    const preflight: ApiRequest = {
      kind: 'query', op: 'select', table: 'team_vault_members', select: 'user_id',
      filters: [{ column: 'team_vault_id', op: 'eq', value: vault }],
    };
    // The old manager aborts before local rekey when the member read returns no data.
    expect((await w.call('admin', preflight)).body).toMatchObject({ data: null, error: { hint: 'vault_client_update_required' } });
    expect(await w.ok('admin', { ...preflight, select: 'user_id, role' })).toHaveLength(2);
    // An old client already past preflight ignores failed wrap/version replies, then uploads anyway.
    expect((await w.call('admin', ins('vault_key_wraps', { ...wrap('admin'), team_vault_id: vault, key_version: 2 }))).body.error).toBeTruthy();
    expect((await w.call('admin', upd('team_vaults', { key_version: 2 }, [['id', vault]]))).body.error).toBeTruthy();
    for (const write of [
      saveEntry(), upd('vault_entries', { ...fields(9), updated_by: u('admin') }, [['id', entryId]]),
      upd('vault_password_history', { password_encrypted: bytes(9) }, [['id', historyId]]),
    ]) expect((await w.call('admin', write)).body.error?.hint).toBe('vault_client_update_required');
    await unchanged(w);
    await w.ok('admin', saveEntry(1));
  });
});

describe('atomic team vault membership', () => {
  it('adds a member with its current wrap and removes all historical wraps in a single commit', async () => {
    const w = await setup();
    await w.ok('admin', rotate());
    const count = w.store.commits;
    expect(await w.ok('admin', remove('member'))).toMatchObject({ user_id: u('member'), key_version: 2 });
    expect(w.store.commits).toBe(count + 1);
    expect(await w.rows('vault_key_wraps')).toHaveLength(2);
    expect(await w.rows('team_vault_members')).toHaveLength(1);
    expect(await w.row('team_vaults', { id: vault })).toMatchObject({ rotation_pending: true });
    expect(await w.err('admin', add('member'))).toMatch(/^40001/);
    expect(await w.ok('admin', add('member', 2))).toMatchObject({ user_id: u('member'), key_version: 2 });
    expect(w.store.commits).toBe(count + 2);
    expect(await w.rows('team_vault_members')).toHaveLength(2);
    expect(await w.rows('vault_key_wraps')).toContainEqual(expect.objectContaining({ user_id: u('member'), key_version: 2 }));
  });

  it('denies self removal, non-admin changes, outsiders, and split membership or wrap mutations', async () => {
    const w = await setup();
    expect(await w.err('admin', remove('admin'))).toMatch(/^42501/);
    expect(await w.err('member', remove('admin'))).toMatch(/^42501/);
    expect(await w.err('admin', add('outsider'))).toMatch(/^42501/);
    await w.addMember('company', 'outsider');
    expect(await w.err('member', add('outsider'))).toMatch(/^42501/);
    for (const table of ['team_vault_members', 'vault_key_wraps']) {
      expect(await w.err('admin', del(table, [['user_id', u('member')]]))).toMatch(/^42501/);
      expect(await w.err('admin', ins(table, { team_vault_id: vault, ...wrap('outsider') }))).toMatch(/^42501/);
    }
    await unchanged(w);
  });

  it('refuses stale additions when a rotation commits first', async () => {
    const w = await setup();
    await w.addMember('company', 'outsider');
    beforeCommit(w, () => w.ok('admin', rotate()));
    expect(await w.err('admin', add('outsider'))).toMatch(/^40001/);
    expect(await w.rows('team_vault_members')).toHaveLength(2);
    expect(await w.rows('vault_key_wraps')).toHaveLength(4);
  });

  it('does not leave a new wrap for a removed member when rotation commits first', async () => {
    const w = await setup();
    beforeCommit(w, () => w.ok('admin', rotate()));
    await w.ok('admin', remove('member'));
    expect(await w.rows('team_vault_members')).toHaveLength(1);
    expect(await w.rows('vault_key_wraps', [{ column: 'user_id', op: 'eq', value: u('member') }])).toHaveLength(0);
  });

  it('takes the membership first when a removal needs more than one transaction, and the same call finishes it', async () => {
    const w = await setup();
    await w.insert('vault_key_wraps', Array.from({ length: 100 }, (_, i) => ({ ...wrap('member'), team_vault_id: vault, key_version: i + 2 })));
    const commit = w.store.commit.bind(w.store);
    vi.spyOn(w.store, 'commit').mockImplementationOnce(commit).mockRejectedValueOnce(new Error('connection lost'));
    expect((await w.call('admin', remove('member'))).status).toBe(500);
    expect(await w.rows('team_vault_members')).toHaveLength(1);
    expect(await w.row('team_vaults', { id: vault })).toMatchObject({ rotation_pending: true });
    await w.ok('admin', remove('member'));
    expect(await w.rows('vault_key_wraps')).toHaveLength(1);
  });
});

describe('vault access after a membership change', () => {
  it('rolls back a partially staged membership if validation of its wrap fails', async () => {
    const w = await setup();
    await w.addMember('company', 'outsider');
    const request = add('outsider');
    if (request.kind !== 'rpc') throw new Error('expected rpc');
    const old = w.store.commits;
    const effects = w.effects.length;
    expect(await w.err('admin', { ...request, args: { ...request.args, p_wrap: { ...wrap('outsider'), encrypted_vek_b64: 'bad' } } })).toMatch(/^22023/);
    expect(w.store.commits).toBe(old);
    expect(w.effects).toHaveLength(effects);
    expect(await w.rows('team_vault_members')).toHaveLength(2);
    await unchanged(w);
  });

  it('reports a failed Realtime revocation separately from the completed removal, without replaying it', async () => {
    const w = await setup();
    const old = w.store.commits;
    vi.spyOn(w.fx, 'syncVaultMembership').mockRejectedValueOnce(new Error('delivery failed'));
    const res = await w.call('admin', remove('member'));
    expect(res.body.error?.hint).toBe('vault_membership_sync_failed');
    expect(w.store.commits).toBe(old + 1);
    expect(await w.rows('team_vault_members')).toHaveLength(1);
    expect(await w.rows('vault_key_wraps')).toHaveLength(1);
  });

  it('takes someone out of Realtime again when they were removed while they were being added', async () => {
    const w = await setup();
    await w.addMember('company', 'outsider');
    w.teams.beforeAdd = () => w.ok('admin', remove('outsider')).then(() => undefined);
    await w.ok('admin', add('outsider'));
    expect(await w.rows('team_vault_members')).toHaveLength(2);
    expect(w.teams.readers(vault)).toEqual({ [u('admin')]: 'admin', [u('member')]: 'editor' });
  });

  it('prunes obsolete folder grants inside the role transaction and refuses self demotion', async () => {
    const w = await setup();
    await w.insert('vault_folders', { id: u('f'), vault_id: vault, name: 'Work' });
    await w.insert('vault_folder_permissions', { vault_id: vault, folder_id: u('f'), user_id: u('member'), role: 'editor' });
    const old = w.store.commits;
    await w.ok('admin', upd('team_vault_members', { role: 'viewer' }, [['user_id', u('member')]]));
    expect(w.store.commits).toBe(old + 1);
    expect(await w.rows('vault_folder_permissions')).toHaveLength(0);
    expect(await w.err('admin', upd('team_vault_members', { role: 'viewer' }, [['user_id', u('admin')]]))).toMatch(/^42501/);
  });
});

describe('legacy admin cutoff and destructive operations', () => {
  it('rejects the legacy role-only precondition before an ignored removal, while allowing ordinary member reads', async () => {
    const w = await setup();
    const request: ApiRequest = {
      kind: 'query', op: 'select', table: 'team_vault_members', select: 'role', single: 'one',
      filters: [{ column: 'team_vault_id', op: 'eq', value: vault }, { column: 'user_id', op: 'eq', value: u('admin') }],
    };
    expect((await w.call('admin', request)).body).toMatchObject({ data: null, error: { hint: 'vault_client_update_required' } });
    expect(await w.ok('admin', { ...request, select: 'user_id, role' })).toMatchObject({ role: 'admin' });
  });

  it.each(['vault_entries', 'vault_password_history'])('requires the active key for tombstones, restores, and hard deletes of %s', async (table) => {
    const w = await setup();
    const id = table === 'vault_entries' ? entryId : historyId;
    const filters = [{ column: 'id', op: 'eq', value: id }];
    const writes = [
      { op: 'update' as const, values: { deleted_at: w.nowIso, ...(table === 'vault_entries' ? { updated_by: u('admin') } : {}) } },
      { op: 'update' as const, values: { deleted_at: null, ...(table === 'vault_entries' ? { updated_by: u('admin') } : {}) } },
      { op: 'delete' as const },
    ];
    for (const write of writes) expect(await w.err('admin', { kind: 'query', table, filters, ...write })).toMatch(/^40001/);
    await unchanged(w);
    await w.ok('admin', rotate());
    for (const write of writes) {
      const request = { kind: 'query' as const, table, filters, ...write };
      expect(await w.err('admin', { ...request, key_version: 1 })).toMatch(/^40001/);
      await w.ok('admin', { ...request, key_version: 2 });
    }
    expect(await w.row(table, { id })).toBeNull();
  });
});

it('creates the team vault, its initial authority and the first wrap in one transaction', async () => {
  const w = await setup();
  const request = (key: string): ApiRequest => ({
    kind: 'rpc', fn: 'create_team_vault', args: {
      p_team_id: u('team:company'), p_name: 'New', p_description: 'A vault',
      p_wrap: { ...wrap('admin'), encrypted_vek_b64: key },
    },
  });
  const before = w.store.commits;
  expect(await w.err('admin', request('bad'))).toMatch(/^22023/);
  expect(await w.err('member', request(bytes(4, 60)))).toMatch(/^42501/);
  expect(w.store.commits).toBe(before);
  const created = await w.ok('admin', request(bytes(4, 60))) as { id: string };
  expect(w.store.commits).toBe(before + 1);
  expect(await w.row('team_vaults', { id: created.id })).toMatchObject({ name: 'New', created_by: u('admin') });
  expect(await w.rows('team_vault_members')).toContainEqual(expect.objectContaining({ team_vault_id: created.id, user_id: u('admin'), role: 'admin' }));
  expect(await w.rows('vault_key_wraps')).toContainEqual(expect.objectContaining({ team_vault_id: created.id, user_id: u('admin'), key_version: 1 }));
});
