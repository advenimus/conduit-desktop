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
const { generateIdentityKeyPair, storePrivateKey, generateVEK, unwrapVEK, wrapVEK } = await import('../../electron/services/vault/team-crypto.ts');
const { TeamVaultManager } = await import('../../electron/services/vault/team-vault-manager.ts');
const { createIdentityPinStore } = await import('../../electron/services/vault/identity-pin-store.ts');
const { ConduitVault } = await import('../../electron/services/vault/vault.ts');

const KEEP_COPY = 'The key of this vault changed. Your saved copy is kept. Ask a vault admin before you go on.';

let dir, world, mgr, oldKey, db, dropReply, loseRequest, refuseRotation, failEarlierKeys, account, keys, managerIn;
const user = u('alice');
const ALICE = { userId: user, name: 'Alice', email: 'alice@acme.test', fingerprint: '' };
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
  keys = generateIdentityKeyPair();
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
  dropReply = loseRequest = refuseRotation = failEarlierKeys = false;
  account = 'alice';
  db = new ConduitDb(async (raw) => {
    const req = JSON.parse(raw);
    if (req.fn === 'rotate_team_vault_key' && refuseRotation) return { status: 400, body: JSON.stringify({ error: { code: '54000', message: 'too large' } }) };
    if (req.fn === 'rotate_team_vault_key' && loseRequest) throw new Error('request lost');
    if (failEarlierKeys && req.table === 'vault_key_wraps' && req.filters.some((f) => f.op === 'lt')) throw new Error('offline');
    const res = await world.call(account, req);
    if (req.fn === 'rotate_team_vault_key' && dropReply && res.status === 200) throw new Error('reply lost');
    return { status: res.status, body: JSON.stringify(res.body) };
  });
  const auth = { getDb: () => db, getAuthState: () => ({ isAuthenticated: true, user: { id: u(account) }, profile: { is_team_member: true } }),
    getRealtimeOptions: () => ({ endpoint: 'http://localhost', projectId: 'p' }) };
  managerIn = (home) => {
    const pins = createIdentityPinStore({ source: () => ({ store: env.store, platform: 'darwin' }), dir: () => home });
    return new TeamVaultManager(auth, undefined, pins);
  };
  mgr = managerIn(dir);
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
  if (lost) await expect(mgr.rotateVEK(vaultId, [ALICE])).rejects.toThrow(/reopen/i);
  else await mgr.rotateVEK(vaultId, [ALICE]);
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

const savedCopy = (home) => path.join(home, 'team-vaults', `${vaultId}.conduit`);

/** Runs `use` as the same person's other computer: its own data folder and manager. */
async function onOtherComputer(use) {
  const home = path.join(dir, 'other-computer');
  fs.mkdirSync(home, { recursive: true });
  env.dir = home;
  const other = managerIn(home);
  try {
    await storePrivateKey(keys.privateDer, user);
    return await use(other, home);
  } finally {
    other.closeAllTeamVaults();
    env.dir = dir;
  }
}

/** The saved copy still opens with the key it was made with and holds the unsent entry. */
function expectKept(home, unsentId) {
  const copy = new ConduitVault(savedCopy(home));
  copy.unlockWithKey(oldKey);
  expect(copy.getEntry(unsentId).password).toBe('local-only');
  copy.lock();
}

async function giveKey(version, key) {
  const wrap = wrapVEK(key, keys.publicDer);
  await world.insert('vault_key_wraps', { team_vault_id: vaultId, user_id: user, key_version: version,
    ephemeral_public_key_b64: wrap.ephemeralPublicKeyB64, encrypted_vek_b64: wrap.encryptedVekB64 });
  await world.update('team_vaults', { key_version: version }, [{ column: 'id', op: 'eq', value: vaultId }]);
}

it.each(['closed', 'open'])('keeps the saved copy of another computer, %s during the rotation, and sends nothing from it', async (state) => {
  let unsent;
  await mgr.openTeamVault(vaultId);
  await onOtherComputer(async (other, home) => {
    const cache = await other.openTeamVault(vaultId);
    await vi.waitFor(() => expect(cache.getEntry(entryId).password).toBe('example'));
    unsent = cache.createEntry({ entry_type: 'credential', name: 'Unsent', password: 'local-only' });
    if (state === 'closed') other.closeTeamVault(vaultId);
    env.dir = dir;
    await mgr.rotateVEK(vaultId, [ALICE]);
    env.dir = home;
    if (state === 'open') {
      const sync = other.syncOf(vaultId);
      await sync.syncNow();
      expect(sync.getState().error).toBe(KEEP_COPY);
    }
    expect(other.openVaultIds()).toEqual([]);
    for (let i = 0; i < 2; i++) await expect(other.openTeamVault(vaultId)).rejects.toThrow(KEEP_COPY);
    expect(other.openVaultIds()).toEqual([]);
    expect(other.syncOf(vaultId)).toBeNull();
    expectKept(home, unsent.id);
  });
  expect(await world.row('vault_entries', { id: unsent.id })).toBeNull();
});

it.each([1, 2])('keeps a saved copy that the listed key of version %i does not open', async (version) => {
  const cache = await mgr.openTeamVault(vaultId);
  const unsent = cache.createEntry({ entry_type: 'credential', name: 'Unsent', password: 'local-only' });
  mgr.closeTeamVault(vaultId);
  await world.ok('service', { kind: 'query', op: 'delete', table: 'vault_key_wraps', filters: [{ column: 'team_vault_id', op: 'eq', value: vaultId }] });
  await giveKey(version, generateVEK());
  await expect(mgr.openTeamVault(vaultId)).rejects.toThrow(KEEP_COPY);
  expectKept(dir, unsent.id);
});

/** Rotates with the reply lost before or after the server took it, or refused; answers the key made for it. */
async function tryRotation(outcome) {
  dropReply = outcome === 'lost';
  loseRequest = outcome === 'never arrived';
  refuseRotation = outcome === 'refused';
  const send = vi.spyOn(db, 'rpc');
  await expect(mgr.rotateVEK(vaultId, [ALICE])).rejects.toThrow();
  const { p_wraps: [wrap] } = send.mock.calls.find(([fn]) => fn === 'rotate_team_vault_key')[1];
  send.mockRestore();
  dropReply = loseRequest = refuseRotation = false;
  mgr.closeTeamVault(vaultId);
  return unwrapVEK({ ephemeralPublicKeyB64: wrap.ephemeral_public_key_b64, encryptedVekB64: wrap.encrypted_vek_b64 }, keys.privateDer, keys.publicDer);
}

it.each(['lost', 'refused'])('after a %s rotation accepts no other key than the one made here', async (outcome) => {
  const cache = await mgr.openTeamVault(vaultId);
  const unsent = cache.createEntry({ entry_type: 'credential', name: 'Unsent', password: 'local-only' });
  const made = await tryRotation(outcome);
  await giveKey(3, outcome === 'lost' ? generateVEK() : made);
  await expect(mgr.openTeamVault(vaultId)).rejects.toThrow(KEEP_COPY);
  expectKept(dir, unsent.id);
});

it.each(['first', 'second'])('after two tries from the same key accepts the %s one, whichever the server took', async (taken) => {
  const cache = await mgr.openTeamVault(vaultId);
  const unsent = cache.createEntry({ entry_type: 'credential', name: 'Unsent', password: 'local-only' });
  const first = await tryRotation('never arrived');
  await mgr.openTeamVault(vaultId);
  const second = await tryRotation('never arrived');
  await mgr.openTeamVault(vaultId);
  await tryRotation('refused');
  const next = taken === 'first' ? first : second;
  await giveKey(2, next);
  const reopened = await mgr.openTeamVault(vaultId);
  expect(reopened.getEncryptionKey().equals(next)).toBe(true);
  expect(reopened.getEntry(unsent.id).password).toBe('local-only');
});

it('a confirmed rotation leaves no other try accepted', async () => {
  await mgr.openTeamVault(vaultId);
  const earlier = await tryRotation('never arrived');
  await mgr.openTeamVault(vaultId);
  await mgr.rotateVEK(vaultId, [ALICE]);
  mgr.closeTeamVault(vaultId);
  await giveKey(3, earlier);
  await expect(mgr.openTeamVault(vaultId)).rejects.toThrow(KEEP_COPY);
});

it('accepts a key made here only for the account that rotated', async () => {
  await mgr.openTeamVault(vaultId);
  const made = await tryRotation('never arrived');
  await world.mkUser('bob', 'team');
  await world.addMember('acme', 'bob');
  await world.addVaultMember('office', 'bob', 'editor');
  const bob = generateIdentityKeyPair();
  await storePrivateKey(bob.privateDer, u('bob'));
  for (const [version, key] of [[1, oldKey], [2, made]]) {
    const wrap = wrapVEK(key, bob.publicDer);
    await world.insert('vault_key_wraps', { team_vault_id: vaultId, user_id: u('bob'), key_version: version,
      ephemeral_public_key_b64: wrap.ephemeralPublicKeyB64, encrypted_vek_b64: wrap.encryptedVekB64 });
  }
  await giveKey(2, made);
  account = 'bob';
  await expect(mgr.openTeamVault(vaultId)).rejects.toThrow(KEEP_COPY);
  account = 'alice';
  expect((await mgr.openTeamVault(vaultId)).getEncryptionKey().equals(made)).toBe(true);
});

it('sends no rotation when the new key cannot be remembered first', async () => {
  const cache = await mgr.openTeamVault(vaultId);
  vi.spyOn(cache.getDatabase(), 'setMeta').mockImplementation(() => { throw new Error('disk full'); });
  const send = vi.spyOn(db, 'rpc');
  await expect(mgr.rotateVEK(vaultId, [ALICE])).rejects.toThrow('disk full');
  expect(send.mock.calls.some(([fn]) => fn === 'rotate_team_vault_key')).toBe(false);
  expect(cache.getEncryptionKey().equals(oldKey)).toBe(true);
  expect(mgr.openVaultIds()).toEqual([vaultId]);
});

it('keeps the copy as it is and asks to try again when the earlier keys cannot be read', async () => {
  const cache = await mgr.openTeamVault(vaultId);
  const unsent = cache.createEntry({ entry_type: 'credential', name: 'Unsent', password: 'local-only' });
  mgr.closeTeamVault(vaultId);
  await giveKey(2, generateVEK());
  failEarlierKeys = true;
  await expect(mgr.openTeamVault(vaultId)).rejects.toThrow("The earlier keys of this vault couldn't be read. Your saved copy is kept. Try again.");
  expectKept(dir, unsent.id);
});

it('leaves the current vault usable when rotation is paused on the server', async () => {
  await world.update('app_config', { value: false }, [{ column: 'key', op: 'eq', value: 'team_vault_rotation' }]);
  const cache = await mgr.openTeamVault(vaultId);
  await vi.waitFor(() => expect(cache.getEntry(entryId).password).toBe('example'));
  await expect(mgr.rotateVEK(vaultId, [ALICE])).rejects.toThrow(/paused/i);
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
  await expect(mgr.rotateVEK(vaultId, [ALICE])).rejects.toThrow(/too large/i);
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
