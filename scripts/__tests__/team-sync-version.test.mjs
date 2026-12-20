// @vitest-environment node
// Exercise both write shapes with the desktop client and in-memory Appwrite handler.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { World, u } from '../../appwrite/tests/unit/harness.ts';
import { ConduitDb } from '../../electron/services/backend/conduit-db.ts';
import { ConduitVault } from '../../electron/services/vault/vault.ts';
import { TeamSyncService } from '../../electron/services/vault/team-sync.ts';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

const user = u('alice');
const id = u('tv:office');
let dir, vault, sync, world, changed, errors, key;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  world = await World.create();
  await world.mkUser('alice', 'team');
  const team = await world.mkTeam('acme', 'alice');
  await world.addMember('acme', 'alice', 'admin');
  await world.insert('team_vaults', { id, team_id: team, name: 'Office', created_by: user, key_version: 2 });
  await world.addVaultMember('office', 'alice', 'admin');
  errors = [];
  const db = new ConduitDb(async (raw) => {
    const result = await world.call('alice', JSON.parse(raw));
    if (result.body.error) errors.push(result.body.error);
    return { status: result.status, body: JSON.stringify(result.body) };
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-team-version-'));
  key = randomBytes(32);
  vault = new ConduitVault(path.join(dir, 'office.conduit'));
  vault.initializeWithKey(key);
  changed = vi.fn();
  sync = new TeamSyncService({ getDb: () => db, getAuthState: () => ({ user: { id: user } }), getRealtimeOptions: () => null });
  vault.setOnMutation((mutation) => sync.onMutation(mutation));
});

afterEach(() => {
  sync?.stop();
  vault?.lock();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
});

it.each(['vault_entries', 'vault_password_history'])('retries a stale %s write only after reopening with the current version', async (table) => {
  const history = table === 'vault_password_history';
  sync.start(vault, key, id, true, history ? 2 : 1, changed);
  const entry = vault.createEntry({ name: 'Office', entry_type: 'ssh', password: 'example' });
  if (history) {
    await vi.advanceTimersByTimeAsync(3_000);
    expect(errors).toEqual([]);
    sync.stop();
    sync.start(vault, key, id, true, 1, changed);
    vault.recordPasswordHistory(entry.id, null, 'previous', user);
  }
  await vi.advanceTimersByTimeAsync(3_000);
  expect(errors).toEqual([expect.objectContaining({ code: '40001', hint: 'vault_key_stale' })]);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(await world.rows(table)).toHaveLength(0);
  sync.stop();
  sync.start(vault, key, id, false, 2, changed);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(errors).toHaveLength(1);
  expect(await world.rows(table)).toHaveLength(1);
});

it('closes during catchup when the user still belongs to the team but lost vault membership', async () => {
  sync.start(vault, key, id, true, 2, changed);
  await world.ok('service', { kind: 'query', op: 'delete', table: 'team_vault_members', filters: [{ column: 'user_id', op: 'eq', value: user }] });
  await sync.syncNow();
  expect(changed).toHaveBeenCalledTimes(1);
  expect(sync.needsReopen).toBe(true);
  expect(sync.getState().error).toMatch(/access/i);
});
