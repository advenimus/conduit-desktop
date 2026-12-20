// @vitest-environment node
// Drive the desktop manager through the real query transport and Appwrite handler.
// Drop only the response to a successful commit to model a network interruption.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { World, u } from '../../appwrite/tests/unit/harness.ts';
import { fakeSecureStore } from '../../electron/services/secure-store/__tests__/fake-secure-store.ts';
import { ConduitDb } from '../../electron/services/backend/conduit-db.ts';
import { decrypt, encrypt } from '../../electron/services/vault/crypto.ts';
import { cipherOfKey, newMemoryConfig, openMemoryText } from '../../electron/services/memory/memory-seal.ts';

const env = vi.hoisted(() => ({ dir: '', store: null }));
vi.mock('electron', () => ({
  safeStorage: new Proxy({}, { get: (_, k) => env.store[k] }),
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('../../electron/services/env-config.js', () => ({
  getDataDir: () => env.dir,
  getEnvConfig: () => ({ environment: 'preview', appwriteEndpoint: 'http://localhost:8085/v1', appwriteProjectId: 'conduit-dev' }),
}));
vi.mock('../../electron/services/backend/realtime.js', () => ({ watchRows: async () => ({ close: async () => undefined }) }));
const { generateIdentityKeyPair, storePrivateKey, generateVEK, wrapVEK } = await import('../../electron/services/vault/team-crypto.ts');
const { TeamVaultManager } = await import('../../electron/services/vault/team-vault-manager.ts');
const { createIdentityPinStore } = await import('../../electron/services/vault/identity-pin-store.ts');

let dir, world, mgr, oldKey, db, dropReply;
const user = u('alice');
const vaultId = u('tv:office');
const entryId = u('login');
const historyId = u('old-password');
const seal = (value) => encrypt(Buffer.from(value), oldKey).toString('base64');

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-rotation-'));
  env.dir = dir;
  env.store = fakeSecureStore();
  world = await World.create();
  await world.insert('app_config', { key: 'team_vault_rotation', value: true });
  await world.mkUser('alice', 'team');
  await world.mkTeam('acme', 'alice');
  await world.addMember('acme', 'alice', 'admin');
  await world.mkVault('acme', 'office', 'alice');
  await world.addVaultMember('office', 'alice', 'admin');
  const keys = generateIdentityKeyPair();
  await storePrivateKey(keys.privateDer, user);
  oldKey = generateVEK();
  const wrap = wrapVEK(oldKey, keys.publicDer);
  await world.insert('vault_key_wraps', { team_vault_id: vaultId, user_id: user, key_version: 1,
    ephemeral_public_key_b64: wrap.ephemeralPublicKeyB64, encrypted_vek_b64: wrap.encryptedVekB64 });
  const memory = newMemoryConfig(cipherOfKey(oldKey), entryId, {
    text: 'Use the staging server', about: 'you', editor: { kind: 'agent', name: 'Claude' }, at: '2026-12-12T10:00:00.000Z', kept: false,
  });
  await world.insert('vault_entries', { vault_id: vaultId, id: entryId, entry_type: 'document', name: 'Runbook',
    password_encrypted: seal('example'), config_encrypted: seal(JSON.stringify(memory)), updated_by: user });
  await world.insert('vault_password_history', { id: historyId, vault_id: vaultId, entry_id: entryId,
    password_encrypted: seal('previous'), changed_by: user });
  dropReply = false;
  db = new ConduitDb(async (raw) => {
    const req = JSON.parse(raw);
    const res = await world.call('alice', req);
    if (req.fn === 'rotate_team_vault_key' && dropReply && res.status === 200) throw new Error('reply lost');
    return { status: res.status, body: JSON.stringify(res.body) };
  });
  const auth = { getDb: () => db, getAuthState: () => ({ isAuthenticated: true, user: { id: user }, profile: { is_team_member: true } }),
    getRealtimeOptions: () => ({ endpoint: 'http://localhost', projectId: 'p' }) };
  const pins = createIdentityPinStore({ source: () => ({ store: env.store, platform: 'darwin' }), dir: () => dir });
  mgr = new TeamVaultManager(auth, undefined, pins);
});

afterEach(() => {
  mgr?.closeAllTeamVaults();
  fs.rmSync(dir, { recursive: true, force: true });
});

it.each([false, true])('recovers an older cache with local edits and retains server history and nested memory (lost reply %s)', async (lost) => {
  const cache = await mgr.openTeamVault(vaultId);
  await vi.waitFor(() => expect(cache.getEntry(entryId).password).toBe('example'));
  const pending = cache.createEntry({ entry_type: 'credential', name: 'Unsent', password: 'local-only' });
  dropReply = lost;
  if (lost) await expect(mgr.rotateVEK(vaultId)).rejects.toThrow(/reopen/i);
  else await mgr.rotateVEK(vaultId);
  mgr.closeTeamVault(vaultId);
  const reopened = await mgr.openTeamVault(vaultId);
  expect(reopened.getEntry(pending.id).password).toBe('local-only');
  const key = reopened.getEncryptionKey();
  expect(key.equals(oldKey)).toBe(false);
  const { data: row } = await db.from('vault_entries').select('*').eq('id', entryId).single();
  const read = (s) => decrypt(Buffer.from(s, 'base64'), key).toString();
  expect(read(row.password_encrypted)).toBe('example');
  const config = JSON.parse(read(row.config_encrypted));
  expect(openMemoryText(cipherOfKey(key), { id: entryId, config })).toBe('Use the staging server');
  const { data: history } = await db.from('vault_password_history').select('*').eq('id', historyId).single();
  expect(read(history.password_encrypted)).toBe('previous');
});


it('leaves the current vault usable when rotation is paused on the server', async () => {
  await world.update('app_config', { value: false }, [{ column: 'key', op: 'eq', value: 'team_vault_rotation' }]);
  const cache = await mgr.openTeamVault(vaultId);
  await vi.waitFor(() => expect(cache.getEntry(entryId).password).toBe('example'));
  await expect(mgr.rotateVEK(vaultId)).rejects.toThrow(/paused/i);
  expect(cache.getEncryptionKey().equals(oldKey)).toBe(true);
  expect(mgr.openVaultIds()).toContain(vaultId);
});

it('creates the admin membership with its wrap, then revokes a member and all their wraps', async () => {
  const created = await mgr.createTeamVault('Test', u('team:acme'));
  const forVault = [{ column: 'team_vault_id', op: 'eq', value: created.id }];
  expect(await world.rows('team_vault_members', forVault)).toMatchObject([{ user_id: user, role: 'admin' }]);
  expect(await world.rows('vault_key_wraps', forVault)).toMatchObject([{ user_id: user, key_version: 1 }]);
  await world.mkUser('bob', 'team');
  await world.addMember('acme', 'bob');
  await world.addVaultMember('office', 'bob', 'editor');
  await world.insert('vault_key_wraps', { team_vault_id: vaultId, user_id: u('bob'), key_version: 1,
    ephemeral_public_key_b64: 'test', encrypted_vek_b64: 'test' });
  await mgr.removeMember(vaultId, u('bob'));
  const forBob = [{ column: 'user_id', op: 'eq', value: u('bob') }];
  expect(await world.rows('team_vault_members', forBob)).toHaveLength(0);
  expect(await world.rows('vault_key_wraps', forBob)).toHaveLength(0);
  expect(await world.row('team_vaults', { id: vaultId })).toMatchObject({ rotation_pending: true });
});

it('stops the older desktop before it changes the local key and rejects any already-started upload', async () => {
  const { data: vaultRow } = await db.from('team_vaults').select('key_version').eq('id', vaultId).single();
  expect(vaultRow.key_version).toBe(1);
  const members = await db.from('team_vault_members').select('user_id').eq('team_vault_id', vaultId);
  expect(members.data).toBeNull();
  expect(members.error?.hint).toBe('vault_client_update_required');
  const save = await db.rpc('upsert_vault_entry_versioned', {
    p_id: entryId, p_vault_id: vaultId, p_name: 'Old upload', p_entry_type: 'ssh', p_password_encrypted: seal('late'),
  });
  expect(save.error?.hint).toBe('vault_client_update_required');
  expect(await world.row('vault_entries', { id: entryId })).toMatchObject({ name: 'Runbook' });
});

it('does not submit oversized rotations or change the open key', async () => {
  const cache = await mgr.openTeamVault(vaultId);
  await vi.waitFor(() => expect(cache.getEntry(entryId).password).toBe('example'));
  const extra = Array.from({ length: 95 }, (_, i) => ({ vault_id: vaultId, id: u('extra-' + i), entry_type: 'ssh',
    name: 'Device', password_encrypted: seal('extra'), updated_by: user }));
  await world.insert('vault_entries', extra);
  const calls = vi.spyOn(db, 'rpc');
  await expect(mgr.rotateVEK(vaultId)).rejects.toThrow(/too large/i);
  expect(calls.mock.calls.some(([fn]) => fn === 'rotate_team_vault_key')).toBe(false);
  expect(cache.getEncryptionKey().equals(oldKey)).toBe(true);
});

it('reports failed Realtime propagation and does not silently report a missing role update as success', async () => {
  await world.mkUser('bob', 'team');
  await world.addMember('acme', 'bob');
  await expect(mgr.updateMemberRole(vaultId, u('bob'), 'editor')).rejects.toThrow(/role/i);
  await world.addVaultMember('office', 'bob', 'editor');
  await mgr.updateMemberRole(vaultId, u('bob'), 'viewer');
  const members = await world.rows('team_vault_members', [{ column: 'user_id', op: 'eq', value: u('bob') }]);
  expect(members).toMatchObject([{ role: 'viewer' }]);
  vi.spyOn(world.fx, 'syncVaultMembership').mockRejectedValueOnce(new Error('delivery failed'));
  await expect(mgr.removeMember(vaultId, u('bob'))).rejects.toThrow(/Realtime/i);
  expect(await world.rows('team_vault_members')).toHaveLength(1);
});
