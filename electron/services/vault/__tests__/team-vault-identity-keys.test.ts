// @vitest-environment node
// A team vault key is wrapped only to identity keys this computer trusts: opening a vault wraps it
// to nobody, adding someone needs the safety number that was shown, and a key that changed after it
// was trusted is refused, naming the person, until the user trusts the new one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
import { FakeKeysDb } from './team-keys-fake-db.js';

const env = vi.hoisted(() => ({
  dir: '', store: null as unknown, rekeys: 0,
  config: { environment: 'preview', appwriteEndpoint: 'http://localhost:8085/v1', appwriteProjectId: 'conduit-dev' },
}));
vi.mock('electron', () => ({ safeStorage: new Proxy({}, { get: (_t, k) => (env.store as Record<string | symbol, unknown>)[k] }) }));
vi.mock('../../env-config.js', () => ({ getDataDir: () => env.dir, getEnvConfig: () => env.config }));
vi.mock('../vault.js', () => ({
  ConduitVault: class {
    exists = () => true;
    unlockWithKey = () => undefined;
    initializeWithKey = () => undefined;
    setTeamVaultId = () => undefined;
    setOnMutation = () => undefined;
    lock = () => undefined;
    isUnlocked = () => true;
    getEncryptionKey = () => Buffer.alloc(32);
    rekey = () => void (env.rekeys += 1);
  },
}));
vi.mock('../team-sync.js', () => ({
  TeamSyncService: class {
    start = () => undefined;
    stop = () => undefined;
    onMutation = () => undefined;
    forceUploadAll = async () => undefined;
    syncNow = async () => undefined;
  },
}));

const { generateIdentityKeyPair, generateVEK, storePrivateKey, unwrapVEK, wrapVEK } = await import('../team-crypto.js');
const { identityFingerprint } = await import('../identity-codes.js');
const { createIdentityPinStore } = await import('../identity-pin-store.js');
const { IdentityKeyRefusedError } = await import('../identity-keys.js');
const { TeamVaultManager } = await import('../team-vault-manager.js');
type Notice = import('../team-vault-manager.js').IdentityNotice;

const ME = 'user-me';
const ALICE = 'user-alice';
const BOB = 'user-bob';
const me = generateIdentityKeyPair();
const alice = generateIdentityKeyPair();
const bob = generateIdentityKeyPair();
const b64 = (der: Buffer) => der.toString('base64');

let server: FakeKeysDb;
let mgr: InstanceType<typeof TeamVaultManager>;
let notices: Notice[];
const veks = new Map<string, Buffer>();

function addVault(id: string, name: string): void {
  const vek = generateVEK();
  veks.set(id, vek);
  server.add('team_vaults', { id, team_id: 'team-1', name, key_version: 1 });
  server.add('team_vault_members', { team_vault_id: id, user_id: ME, role: 'admin' });
  const w = wrapVEK(vek, me.publicDer);
  server.add('vault_key_wraps', { team_vault_id: id, user_id: ME, key_version: 1, ephemeral_public_key_b64: w.ephemeralPublicKeyB64, encrypted_vek_b64: w.encryptedVekB64 });
}

function setKey(userId: string, der: Buffer): void {
  const row = server.rows('user_public_keys').find((r) => r.user_id === userId);
  if (row) row.public_key_b64 = b64(der);
  else server.add('user_public_keys', { user_id: userId, device_id: `${userId}-mac`, public_key_b64: b64(der), is_active: true });
}

function unwrapFor(row: Record<string, unknown>, who: { privateDer: Buffer; publicDer: Buffer }): Buffer {
  return unwrapVEK({ ephemeralPublicKeyB64: row.ephemeral_public_key_b64 as string, encryptedVekB64: row.encrypted_vek_b64 as string }, who.privateDer, who.publicDer);
}

beforeEach(async () => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-keys-'));
  const store = fakeSecureStore();
  env.store = store;
  env.rekeys = 0;
  env.config = { environment: 'preview', appwriteEndpoint: 'http://localhost:8085/v1', appwriteProjectId: 'conduit-dev' };
  await storePrivateKey(me.privateDer, ME);
  server = new FakeKeysDb();
  server.rpcs.set('add_team_vault_member', (args) => {
    const wrap = args.p_wrap as Record<string, unknown>;
    const member = { team_vault_id: args.p_vault_id, user_id: wrap.user_id };
    const key = { ...member, key_version: args.p_expected_version, ...wrap };
    server.add('vault_key_wraps', key);
    server.add('team_vault_members', { ...member, role: args.p_role });
    server.writes.push({ op: 'insert', table: 'vault_key_wraps', payload: key });
    return key;
  });
  server.rpcs.set('rotate_team_vault_key', (args) => {
    const key_version = Number(args.p_expected_version) + 1;
    for (const wrap of args.p_wraps as Array<Record<string, unknown>>) {
      server.writes.push({ op: 'insert', table: 'vault_key_wraps', payload: { ...wrap, key_version } });
    }
    return { key_version };
  });
  server.rpcs.set('get_team_members_with_email', () => [
    { user_id: ME, user_display_name: 'Me' },
    { user_id: ALICE, user_display_name: 'Alice' },
    { user_id: BOB, user_display_name: 'Bob' },
  ]);
  server.add('team_members', { team_id: 'team-1', user_id: ME, role: 'admin' });
  server.add('team_members', { team_id: 'team-1', user_id: ALICE, role: 'admin' });
  server.add('team_members', { team_id: 'team-1', user_id: BOB, role: 'member' });
  setKey(ME, me.publicDer);
  setKey(ALICE, alice.publicDer);
  setKey(BOB, bob.publicDer);
  addVault('tv-1', 'Ops');
  addVault('tv-2', 'Billing');
  const auth = {
    getDb: () => server.db(),
    getAuthState: () => ({ isAuthenticated: true, user: { id: ME }, profile: { is_team_member: true } }),
  };
  const pins = createIdentityPinStore({ source: () => ({ store, platform: 'darwin' }), dir: () => env.dir });
  mgr = new TeamVaultManager(auth as never, undefined, pins);
  notices = [];
  mgr.onIdentityNotice((n) => notices.push(n));
});

afterEach(() => {
  mgr.closeAllTeamVaults();
  fs.rmSync(env.dir, { recursive: true, force: true });
});

describe('team vault administration on an older service', () => {
  beforeEach(() => {
    env.config = { environment: 'production', appwriteEndpoint: 'https://api.example.test/v1', appwriteProjectId: 'remote' };
  });

  it('preserves the open vault and refuses all six admin actions before any mutation or key work', async () => {
    server.add('team_vault_members', { team_vault_id: 'tv-1', user_id: ALICE, role: 'viewer' });
    const cache = await mgr.openTeamVault('tv-1');
    const add = vi.fn();
    const rotate = vi.fn();
    server.rpcs.set('add_team_vault_member', add);
    server.rpcs.set('rotate_team_vault_key', rotate);
    const paused = /temporarily unavailable/i;
    await expect(mgr.createTeamVault('New', 'team-1')).rejects.toThrow(paused);
    await expect(mgr.addMember('tv-1', BOB, 'viewer')).rejects.toThrow(paused);
    await expect(mgr.removeMember('tv-1', ALICE)).rejects.toThrow(paused);
    await expect(mgr.updateMemberRole('tv-1', ALICE, 'admin')).rejects.toThrow(paused);
    await expect(mgr.enrollAdminInAllVaults('team-1', ALICE)).rejects.toThrow(paused);
    await expect(mgr.rotateVEK('tv-1')).rejects.toThrow(paused);
    expect(server.writes).toEqual([]);
    expect(add).not.toHaveBeenCalled();
    expect(rotate).not.toHaveBeenCalled();
    expect(env.rekeys).toBe(0);
    expect(mgr.vaultOf('tv-1')).toBe(cache);
    expect(notices).toEqual([]);
    expect((await mgr.listMembers('tv-1')).map(m => m.user_id)).toContain(ALICE);
  });

  it('checks the server flag for each change and accepts only boolean true on the team tier', async () => {
    server.add('tiers', { name: 'free', features: { coordinated_vault_admin: true } });
    const team = server.add('tiers', { name: 'team', features: { coordinated_vault_admin: 'true' } });
    expect(await mgr.adminEnabled()).toBe(false);
    team.features = { coordinated_vault_admin: true };
    expect(await mgr.adminEnabled()).toBe(true);
    team.features = { coordinated_vault_admin: false };
    await expect(mgr.updateMemberRole('tv-1', ALICE, 'admin')).rejects.toThrow(/temporarily unavailable/i);
    expect(server.writes).toEqual([]);
  });

  it('does not advise a member to rotate keys while the upgrade is pending', async () => {
    server.tables.set('vault_key_wraps', []);
    await expect(mgr.openTeamVault('tv-1')).rejects.toThrow(/key for this vault is missing or outdated.*contact support/i);
  });

  it('limits the local exception to the preview project on loopback', async () => {
    env.config.appwriteEndpoint = 'http://127.0.0.1:59001/v1';
    env.config.appwriteProjectId = 'conduit-dev';
    expect(await mgr.adminEnabled()).toBe(false);
    env.config.environment = 'preview';
    expect(await mgr.adminEnabled()).toBe(true);
    env.config.appwriteProjectId = 'other-project';
    expect(await mgr.adminEnabled()).toBe(false);
    env.config.appwriteProjectId = 'conduit-dev';
    env.config.appwriteEndpoint = 'https://localhost.example.test/v1';
    expect(await mgr.adminEnabled()).toBe(false);
  });
});

describe('opening a team vault', () => {
  it('wraps the vault key to nobody, and tells a vault admin which team admins wait to be added', async () => {
    await mgr.openTeamVault('tv-1');
    expect(server.inserts('vault_key_wraps')).toEqual([]);
    expect(server.inserts('team_vault_members')).toEqual([]);
    await vi.waitFor(() => expect(notices).toHaveLength(1));
    expect(notices[0]).toEqual({ kind: 'admins-waiting', teamVaultId: 'tv-1', vaultName: 'Ops', names: ['Alice'] });
  });
});

describe('adding a member', () => {
  it('never falls back to separate writes if the server lacks the membership operation', async () => {
    server.rpcs.delete('add_team_vault_member');
    await expect(mgr.addMember('tv-1', BOB, 'viewer', identityFingerprint(bob.publicDer))).rejects.toThrow(/membership/i);
    expect(server.inserts('vault_key_wraps')).toEqual([]);
    expect(server.inserts('team_vault_members')).toEqual([]);
  });

  it('refuses an unconfirmed removal and leaves the old wraps alone', async () => {
    server.rpcs.set('remove_team_vault_member', () => ({}));
    await expect(mgr.removeMember('tv-1', BOB)).rejects.toThrow(/remov/i);
    expect(server.writes).toEqual([]);
  });

  it('needs the safety number that was shown for a key seen for the first time', async () => {
    await expect(mgr.addMember('tv-1', BOB, 'editor')).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    await expect(mgr.addMember('tv-1', BOB, 'editor', identityFingerprint(alice.publicDer))).rejects.toThrow("Compare Bob's safety number");
    expect(server.inserts('vault_key_wraps')).toEqual([]);

    await mgr.addMember('tv-1', BOB, 'editor', identityFingerprint(bob.publicDer));
    const [wrap] = server.inserts('vault_key_wraps');
    expect(wrap.user_id).toBe(BOB);
    expect(unwrapFor(wrap, bob)).toEqual(veks.get('tv-1'));
  });

  it('is refused, naming the person, when their key changed after it was trusted', async () => {
    await mgr.addMember('tv-1', BOB, 'editor', identityFingerprint(bob.publicDer));
    const evil = generateIdentityKeyPair();
    setKey(BOB, evil.publicDer);
    const wrapsBefore = server.inserts('vault_key_wraps').length;

    await expect(mgr.addMember('tv-2', BOB, 'editor', identityFingerprint(evil.publicDer))).rejects.toThrow("Bob's identity key changed");
    expect(server.inserts('vault_key_wraps')).toHaveLength(wrapsBefore);
    expect(notices.at(-1)).toEqual({ kind: 'refused', message: expect.stringContaining("Bob's identity key changed") });
  });

  it('uses the new key once the user compared it and trusted it', async () => {
    await mgr.addMember('tv-1', BOB, 'editor', identityFingerprint(bob.publicDer));
    const fresh = generateIdentityKeyPair();
    setKey(BOB, fresh.publicDer);
    expect(await mgr.identityKeyStatuses([BOB])).toEqual([{ userId: BOB, state: 'changed', fingerprint: identityFingerprint(fresh.publicDer) }]);

    await expect(mgr.trustIdentityKey('team-1', BOB, identityFingerprint(bob.publicDer))).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    await mgr.trustIdentityKey('team-1', BOB, identityFingerprint(fresh.publicDer));
    await mgr.addMember('tv-2', BOB, 'viewer', identityFingerprint(fresh.publicDer));
    expect(unwrapFor(server.inserts('vault_key_wraps').at(-1)!, fresh)).toEqual(veks.get('tv-2'));
  });

  it('enrolls a promoted admin in every vault only with the key that was shown', async () => {
    await expect(mgr.enrollAdminInAllVaults('team-1', ALICE)).rejects.toBeInstanceOf(IdentityKeyRefusedError);
    expect(server.inserts('vault_key_wraps')).toEqual([]);
    await mgr.enrollAdminInAllVaults('team-1', ALICE, identityFingerprint(alice.publicDer));
    expect(server.inserts('vault_key_wraps').map((w) => w.team_vault_id)).toEqual(['tv-1', 'tv-2']);
  });
});

describe('rotating the vault key', () => {
  it('keeps the vault open when the server has no rotation operation', async () => {
    await mgr.openTeamVault('tv-1');
    server.rpcs.delete('rotate_team_vault_key');
    await expect(mgr.rotateVEK('tv-1')).rejects.toThrow(/server.*update/i);
    expect(env.rekeys).toBe(0);
    expect(server.rows('team_vaults')[0].key_version).toBe(1);
    expect(server.inserts('vault_key_wraps')).toEqual([]);
    expect(mgr.openVaultIds()).toEqual(['tv-1']);
  });

  it('stops a vault admin without the team role needed to activate the rotation', async () => {
    await mgr.openTeamVault('tv-1');
    server.rows('team_members')[0].role = 'member';
    await expect(mgr.rotateVEK('tv-1')).rejects.toThrow(/team admin/i);
    expect(server.inserts('vault_key_wraps')).toEqual([]);
    expect(env.rekeys).toBe(0);
  });

  it('stops before saving keys when another computer already rotated the vault', async () => {
    await mgr.openTeamVault('tv-1');
    server.rows('team_vaults')[0].key_version = 2;
    await expect(mgr.rotateVEK('tv-1')).rejects.toThrow(/reopen/i);
    expect(env.rekeys).toBe(0);
    expect(server.inserts('vault_key_wraps')).toEqual([]);
  });

  it('stops before re-encrypting anything when a member key changed after it was trusted', async () => {
    await mgr.addMember('tv-1', BOB, 'editor', identityFingerprint(bob.publicDer));
    await mgr.openTeamVault('tv-1');
    setKey(BOB, generateIdentityKeyPair().publicDer);
    const wrapsBefore = server.inserts('vault_key_wraps').length;

    await expect(mgr.rotateVEK('tv-1')).rejects.toThrow("Bob's identity key changed");
    expect(env.rekeys).toBe(0);
    expect(server.inserts('vault_key_wraps')).toHaveLength(wrapsBefore);
  });

  it('wraps your own copy to your own identity key, whatever key the server lists for you', async () => {
    await mgr.openTeamVault('tv-1');
    setKey(ME, generateIdentityKeyPair().publicDer);

    await mgr.rotateVEK('tv-1');
    expect(env.rekeys).toBe(1);
    const mine = server.inserts('vault_key_wraps').filter((w) => w.user_id === ME && w.key_version === 2);
    expect(mine).toHaveLength(1);
    expect(unwrapFor(mine[0], me)).toHaveLength(32);
  });
});

describe('your own safety number', () => {
  it('is the number of your own identity key', async () => {
    expect(await mgr.ownFingerprint()).toBe(identityFingerprint(me.publicDer));
  });
});

it('requires atomic creation before writing anything to an older server', async () => {
  await expect(mgr.createTeamVault('No partial vault', 'team-1')).rejects.toThrow(/server.*update/i);
  expect(server.writes).toEqual([]);
});
