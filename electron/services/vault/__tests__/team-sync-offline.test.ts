// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeTeamServer } from './team-sync-fake-server.js';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

// Realtime never delivers here: every server change reaches the vault through a full reconcile.
vi.mock('../../backend/realtime.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../backend/realtime.js')>();
  return {
    ...actual,
    watchRows: async () => ({ close: async () => undefined }),
  };
});

const { TeamSyncService } = await import('../team-sync.js');
const { KEY_CHANGED } = await import('../team-key-check.js');
const { encrypt } = await import('../crypto.js');
const { ConduitVault } = await import('../vault.js');

const ME = 'user-me';
const VAULT_ID = 'team-vault-1';
const vek = crypto.randomBytes(32);

let dir: string;
let vault: InstanceType<typeof ConduitVault>;
let server: FakeTeamServer;
let sync: InstanceType<typeof TeamSyncService>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-sync-off-'));
  vault = new ConduitVault(path.join(dir, 'team.conduit'));
  vault.initialize('pw');
  server = new FakeTeamServer();
  const db = server.db();
  const auth = {
    getAuthState: () => ({ user: { id: ME } }),
    getDb: () => db,
    getRealtimeOptions: () => ({ endpoint: 'http://localhost', projectId: 'p' }),
  };
  sync = new TeamSyncService(auth as never);
  vault.setOnMutation((m) => sync.onMutation(m));
  sync.start(vault, vek, VAULT_ID, true);
});

afterEach(() => {
  sync.stop();
  vault.lock();
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const hostOnServer = (id: string) => server.get('vault_entries', id)?.host;
const LINK_BACK_MS = 40_000;

describe('a team vault key change', () => {
  it('keeps journaling local edits while the manager holds a stale vault during rotation', async () => {
    const changed = vi.fn();
    sync.stop();
    sync.start(vault, vek, VAULT_ID, true, 1, changed);
    server.keyVersion = 2;
    await sync.syncNow();
    expect(sync.needsReopen).toBe(true);
    const last = vault.createEntry({ name: 'last', entry_type: 'ssh', host: 'before close' });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(server.calls).toEqual([]);
    expect(sync.getState().pendingChanges).toBe(1);
    sync.stop();
    sync.start(vault, crypto.randomBytes(32), VAULT_ID, false, 2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync.needsReopen).toBe(false);
    expect(hostOnServer(last.id)).toBe('before close');
  });

  it('leaves the vault open on an ordinary serialization conflict with no key change', async () => {
    const changed = vi.fn();
    sync.stop();
    const db = server.db();
    sync = new TeamSyncService({
      getAuthState: () => ({ user: { id: ME } }),
      getDb: () => ({ ...db, rpc: async () => ({ data: null, error: { code: '40001', hint: null, message: 'concurrent update' } }) }),
      getRealtimeOptions: () => null,
    } as never);
    sync.start(vault, vek, VAULT_ID, true, 1, changed);
    vault.createEntry({ name: 'a', entry_type: 'ssh' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(changed).not.toHaveBeenCalled();
    expect(sync.getState().error).not.toBe(KEY_CHANGED);
  });

  it('stops on a stale history write without discarding the pending password change', async () => {
    const entry = vault.createEntry({ name: 'login', entry_type: 'ssh' });
    await vi.advanceTimersByTimeAsync(5_000);
    const id = vault.recordPasswordHistory(entry.id, null, 'old', ME);
    server.keyVersion = 2;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync.getState()).toMatchObject({ status: 'error', pendingChanges: 1, error: KEY_CHANGED });
    expect(server.get('vault_password_history', id)).toBeUndefined();
    const rows = vault.getDatabase().raw().prepare('SELECT * FROM vault_sync_pending').all();
    expect(rows).toEqual([{ entity_type: 'password_history', entity_id: id }]);
  });

  it('sends its version with encrypted entry and history writes and their soft deletes', async () => {
    sync.stop();
    server.keyVersion = 4;
    sync.start(vault, vek, VAULT_ID, true, 4);
    const entry = vault.createEntry({ name: 'a', entry_type: 'ssh', password: 'example' });
    const history = vault.recordPasswordHistory(entry.id, null, 'old', ME);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.calls.find((c) => c.op === 'rpc')?.payload?.p_key_version).toBe(4);
    expect(server.calls.find((c) => c.table === 'vault_password_history')?.keyVersion).toBe(4);
    expect(server.get('vault_password_history', history)).not.toHaveProperty('key_version');
    vault.deleteEntry(entry.id);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.calls.filter((c) => c.op === 'update').map((c) => c.keyVersion)).toEqual([4, 4]);
  });

  it('holds the entire unsent batch on a stale key, then sends it once after reopening', async () => {
    const changed = vi.fn();
    sync.stop();
    sync.start(vault, vek, VAULT_ID, true, 1, changed);
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: 'one' });
    const b = vault.createEntry({ name: 'b', entry_type: 'ssh', host: 'two' });
    server.keyVersion = 2;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(sync.getState()).toMatchObject({ status: 'error', pendingChanges: 2, error: KEY_CHANGED });
    expect(server.calls).toHaveLength(1);
    expect(server.live('vault_entries')).toHaveLength(0);
    sync.stop();
    sync.start(vault, crypto.randomBytes(32), VAULT_ID, false, 2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect([hostOnServer(a.id), hostOnServer(b.id)]).toEqual(['one', 'two']);
    expect(server.calls).toHaveLength(3);
  });

  it('detects a rotation before applying the downloaded snapshot, even without pending uploads', async () => {
    server.put('vault_entries', { id: 'other', vault_id: VAULT_ID, name: 'new', entry_type: 'ssh' });
    server.keyVersion = 2;
    await sync.syncNow();
    expect(vault.listEntries()).toHaveLength(0);
    expect(sync.getState().error).toBe(KEY_CHANGED);
  });

  it('reports an interrupted full upload instead of reporting success', async () => {
    vault.createEntry({ name: 'a', entry_type: 'ssh' });
    server.afterNextWrite = () => sync.stop();
    await expect(sync.forceUploadAll()).rejects.toThrow(/stopped/i);
    expect(sync.getState().status).toBe('disconnected');
  });
});

describe('team sync while the link to the server is down', () => {
  it('uploads every edit of a batch the lost link interrupted once the link returns', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    const b = vault.createEntry({ name: 'b', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect([hostOnServer(a.id), hostOnServer(b.id)]).toEqual(['10.0.0.1', '10.0.0.1']);

    server.offline = true;
    vault.updateEntry(a.id, { host: '10.0.0.2' });
    vault.updateEntry(b.id, { host: '10.0.0.3' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync.getState().status).toBe('offline');

    server.offline = false;
    await vi.advanceTimersByTimeAsync(LINK_BACK_MS);
    expect([hostOnServer(a.id), hostOnServer(b.id)]).toEqual(['10.0.0.2', '10.0.0.3']);
  });

  it('uploads a delete made while the link was down once it returns', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    server.offline = true;
    vault.deleteEntry(a.id);
    await vi.advanceTimersByTimeAsync(5_000);
    server.offline = false;
    await vi.advanceTimersByTimeAsync(LINK_BACK_MS);

    expect(server.get('vault_entries', a.id)?.deleted_at).not.toBeNull();
  });

  it('uploads a folder rename made while the link was down once it returns', async () => {
    const f = vault.createFolder({ name: 'Servers' });
    await vi.advanceTimersByTimeAsync(5_000);

    server.offline = true;
    vault.updateFolder(f.id, { name: 'Prod' });
    await vi.advanceTimersByTimeAsync(5_000);
    server.offline = false;
    await vi.advanceTimersByTimeAsync(LINK_BACK_MS);

    expect(server.get('vault_folders', f.id)?.name).toBe('Prod');
  });

  it('uploads an edit made after the link came back without waiting for the next full sync', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    server.offline = true;
    vault.updateEntry(a.id, { host: '10.0.0.2' });
    await vi.advanceTimersByTimeAsync(5_000);
    server.offline = false;
    await vi.advanceTimersByTimeAsync(LINK_BACK_MS);

    vault.updateEntry(a.id, { host: '10.0.0.4' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(hostOnServer(a.id)).toBe('10.0.0.4');
  });
});

const entryRowOnServer = (id: string) => ({ ...server.get('vault_entries', id)! });

describe('team sync full reconcile and rows deleted on the server', () => {
  it('imports a fresh cache’s entry before the password history referencing it', async () => {
    server.put('vault_entries', { id: 'login', vault_id: VAULT_ID, name: 'Login', entry_type: 'ssh' });
    server.put('vault_password_history', {
      id: 'old', vault_id: VAULT_ID, entry_id: 'login', username: 'admin',
      changed_at: server.serverNow(), changed_by: ME, password_encrypted: encrypt(Buffer.from('old value'), vek).toString('base64'),
    });
    await sync.syncNow();
    expect(vault.getPasswordHistoryEntry('old')?.password).toBe('old value');
  });

  it('downloads live children left under a removed folder without writing over their server grants', async () => {
    const removed = 'removed';
    server.put('vault_folders', { vault_id: VAULT_ID, id: removed, name: 'Removed', deleted_at: server.serverNow() });
    server.put('vault_folders', { vault_id: VAULT_ID, id: 'private', name: 'Private', parent_id: removed });
    server.put('vault_entries', { vault_id: VAULT_ID, id: 'file', name: 'Keep', entry_type: 'ssh', folder_id: removed });
    server.put('vault_entries', { vault_id: VAULT_ID, id: 'inside', name: 'Web', entry_type: 'web', folder_id: 'private' });

    await sync.syncNow();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(vault.listFolders()).toMatchObject([{ id: 'private', parent_id: null }]);
    expect(vault.getEntry('file').folder_id).toBeNull();
    expect(vault.getEntry('inside').folder_id).toBe('private');
    expect(server.calls).toEqual([]);
  });

  it('keeps a pending credential when another device removes its folder before upload', async () => {
    const folder = vault.createFolder({ name: 'Shared' });
    await vi.advanceTimersByTimeAsync(5_000);
    const entry = vault.createEntry({ name: 'New', entry_type: 'credential', folder_id: folder.id, password: 'new secret' });
    server.put('vault_folders', { id: folder.id, deleted_at: server.serverNow() });

    await sync.syncNow();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(vault.listFolders()).toEqual([]);
    expect(vault.getEntry(entry.id)).toMatchObject({ folder_id: null, password: 'new secret' });
    expect(server.get('vault_entries', entry.id)).toMatchObject({ folder_id: null, deleted_at: null });
  });

  it('removes an entry another device deleted while Realtime missed it', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    server.put('vault_entries', { ...entryRowOnServer(a.id), deleted_at: server.serverNow() });
    await sync.syncNow();

    expect(vault.listEntries().map((e) => e.id)).not.toContain(a.id);
  });

  it('removes a folder and a password history row deleted on the server', async () => {
    const f = vault.createFolder({ name: 'Servers' });
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22, password: 'one' });
    const historyId = vault.recordPasswordHistory(a.id, null, 'one', ME);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.get('vault_password_history', historyId)).toBeDefined();

    server.put('vault_folders', { ...server.get('vault_folders', f.id)!, deleted_at: server.serverNow() });
    server.put('vault_password_history', { ...server.get('vault_password_history', historyId)!, deleted_at: server.serverNow() });
    await sync.syncNow();

    expect(vault.listFolders().map((x) => x.id)).not.toContain(f.id);
    expect(vault.getPasswordHistoryEntry(historyId)).toBeUndefined();
  });

  it('keeps a local edit waiting to upload when the server deleted the entry, then follows the server', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    server.put('vault_entries', { ...entryRowOnServer(a.id), deleted_at: server.serverNow() });

    vault.updateEntry(a.id, { host: '10.0.0.9' });
    await sync.syncNow();
    expect(vault.getEntry(a.id).host).toBe('10.0.0.9');

    await vi.advanceTimersByTimeAsync(5_000);
    await sync.syncNow();
    expect(vault.listEntries().map((e) => e.id)).not.toContain(a.id);
  });

  it('does not bring back an entry deleted here while the delete waits to upload', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    vault.deleteEntry(a.id);
    await sync.syncNow();
    expect(vault.listEntries().map((e) => e.id)).not.toContain(a.id);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.get('vault_entries', a.id)?.deleted_at).not.toBeNull();
  });
});

describe('team sync full reconcile and the server clock', () => {
  const tenMinutes = 10 * 60 * 1000;

  it('applies another device\'s edit when the server clock runs behind this computer', async () => {
    server.serverNow = () => new Date(Date.now() - tenMinutes).toISOString();
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    await sync.syncNow();

    await vi.advanceTimersByTimeAsync(60_000);
    server.put('vault_entries', { ...entryRowOnServer(a.id), host: '10.0.0.7', updated_at: server.serverNow() });
    await sync.syncNow();

    expect(vault.getEntry(a.id).host).toBe('10.0.0.7');
  });

  it('applies another device\'s folder rename when the server clock runs behind this computer', async () => {
    const f = vault.createFolder({ name: 'Servers' });
    await vi.advanceTimersByTimeAsync(5_000);
    await sync.syncNow();

    await vi.advanceTimersByTimeAsync(60_000);
    server.put('vault_folders', { ...server.get('vault_folders', f.id)!, name: 'Prod', updated_at: new Date(Date.now() - tenMinutes).toISOString() });
    await sync.syncNow();

    expect(vault.listFolders().find((x) => x.id === f.id)?.name).toBe('Prod');
  });

  it('takes the server copy of a row it holds no record of when the two differ', async () => {
    server.serverNow = () => new Date(Date.now() - tenMinutes).toISOString();
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    server.put('vault_entries', { ...entryRowOnServer(a.id), host: '10.0.0.8', updated_at: server.serverNow() });
    await sync.syncNow();

    expect(vault.getEntry(a.id).host).toBe('10.0.0.8');
  });
});

describe('team sync and a change the server refuses', () => {
  it('lets the server copy replace a refused change and stops sending it', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    server.refused.add(a.id);

    vault.updateEntry(a.id, { host: '10.0.0.9' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(hostOnServer(a.id)).toBe('10.0.0.1');
    await sync.syncNow();
    expect(vault.getEntry(a.id).host).toBe('10.0.0.1');

    const sent = server.calls.filter((c) => c.op === 'rpc').length;
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(server.calls.filter((c) => c.op === 'rpc').length).toBe(sent);
  });

  it('holds a new edit made after a refusal like any change waiting to upload', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    server.refused.add(a.id);
    vault.updateEntry(a.id, { host: '10.0.0.9' });
    await vi.advanceTimersByTimeAsync(5_000);

    server.refused.delete(a.id);
    vault.updateEntry(a.id, { host: '10.0.0.5' });
    await sync.syncNow();
    expect(vault.getEntry(a.id).host).toBe('10.0.0.5');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(hostOnServer(a.id)).toBe('10.0.0.5');
  });

  it('keeps retrying a change the server could not take because the link was down', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    server.offline = true;
    vault.updateEntry(a.id, { host: '10.0.0.9' });
    await vi.advanceTimersByTimeAsync(5_000);
    await sync.syncNow();
    expect(vault.getEntry(a.id).host).toBe('10.0.0.9');
  });
});

describe('team sync and an entry\'s linked credential', () => {
  it('uploads the linked credential and the credential type', async () => {
    const cred = vault.createEntry({ name: 'admin', entry_type: 'credential', username: 'root', password: 'pw', credential_type: 'password' });
    const ssh = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22, credential_id: cred.id });
    await vi.advanceTimersByTimeAsync(5_000);

    expect(server.get('vault_entries', ssh.id)?.credential_id).toBe(cred.id);
    expect(server.get('vault_entries', cred.id)?.credential_type).toBe('password');
  });

  it('applies a link and a credential type changed on another device', async () => {
    const cred = vault.createEntry({ name: 'admin', entry_type: 'credential', username: 'root', password: 'pw' });
    const ssh = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    await sync.syncNow();

    await vi.advanceTimersByTimeAsync(1_000);
    server.put('vault_entries', { ...server.get('vault_entries', ssh.id)!, credential_id: cred.id, updated_at: server.serverNow() });
    server.put('vault_entries', { ...server.get('vault_entries', cred.id)!, credential_type: 'ssh_key', updated_at: server.serverNow() });
    await sync.syncNow();

    expect(vault.getEntry(ssh.id).credential_id).toBe(cred.id);
    expect(vault.getEntry(cred.id).credential_type).toBe('ssh_key');
  });

  it('brings in an entry and the credential it links to whatever order the server lists them', async () => {
    const seed = vault.createEntry({ name: 'seed', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const row = server.get('vault_entries', seed.id)!;
    const sshId = '6b1f0a52-3c1e-4c8e-9f50-0000000000b1';
    const credId = '6b1f0a52-3c1e-4c8e-9f50-0000000000b2';
    server.put('vault_entries', { ...row, id: sshId, name: 'web02', credential_id: credId });
    server.put('vault_entries', { ...row, id: credId, name: 'shared admin', entry_type: 'credential', host: null, port: null });
    await sync.syncNow();

    expect(vault.getEntry(sshId).credential_id).toBe(credId);
  });

  it('links an entry once the credential it names arrives later', async () => {
    const seed = vault.createEntry({ name: 'seed', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const row = server.get('vault_entries', seed.id)!;
    const sshId = '6b1f0a52-3c1e-4c8e-9f50-0000000000c1';
    const credId = '6b1f0a52-3c1e-4c8e-9f50-0000000000c2';
    server.put('vault_entries', { ...row, id: sshId, name: 'web03', credential_id: credId });
    await sync.syncNow();
    expect(vault.getEntry(sshId).credential_id).toBeNull();

    server.put('vault_entries', { ...row, id: credId, name: 'late admin', entry_type: 'credential', host: null, port: null });
    await sync.syncNow();
    expect(vault.getEntry(sshId).credential_id).toBe(credId);
  });
});

describe('team sync upload order', () => {
  it('sends a credential before an entry that links to it, whatever order they changed in', async () => {
    const ssh = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    vault.updateEntry(ssh.id, { host: '10.0.0.2' });
    const cred = vault.createEntry({ name: 'admin', entry_type: 'credential', username: 'root', password: 'pw' });
    vault.updateEntry(ssh.id, { credential_id: cred.id });
    await vi.advanceTimersByTimeAsync(5_000);

    expect(server.get('vault_entries', ssh.id)?.credential_id).toBe(cred.id);
  });
});

describe('team sync and deletes that take other rows with them', () => {
  it('reports a partial delete and recovers the read-only subtree on the next sync', async () => {
    const folder = vault.createFolder({ name: 'Top' });
    const child = vault.createFolder({ name: 'Restricted', parent_id: folder.id });
    const entry = vault.createEntry({ name: 'Locked', entry_type: 'credential', folder_id: child.id, password: 'kept' });
    await vi.advanceTimersByTimeAsync(5_000);
    server.refused.add(child.id);
    server.refused.add(entry.id);

    vault.deleteFolder(folder.id);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync.getState().status).toBe('error');
    await sync.syncNow();
    expect(vault.listFolders()).toMatchObject([{ id: child.id, parent_id: null }]);
    expect(vault.getEntry(entry.id)).toMatchObject({ folder_id: child.id, password: 'kept' });
  });

  const isDeleted = (table: string, id: string) => server.get(table, id)?.deleted_at !== null && server.get(table, id) !== undefined;

  it('deletes on the server every folder, entry and history row a folder delete removed here', async () => {
    const top = vault.createFolder({ name: 'Top' });
    const sub = vault.createFolder({ name: 'Sub', parent_id: top.id });
    const inTop = vault.createEntry({ name: 'in top', entry_type: 'ssh', host: '10.0.0.1', port: 22, folder_id: top.id, password: 'one' });
    const inSub = vault.createEntry({ name: 'in sub', entry_type: 'ssh', host: '10.0.0.2', port: 22, folder_id: sub.id });
    const outside = vault.createEntry({ name: 'outside', entry_type: 'ssh', host: '10.0.0.3', port: 22 });
    const history = vault.recordPasswordHistory(inTop.id, null, 'one', ME);
    await vi.advanceTimersByTimeAsync(5_000);

    vault.deleteFolder(top.id);
    await vi.advanceTimersByTimeAsync(5_000);

    expect([top.id, sub.id].map((id) => isDeleted('vault_folders', id))).toEqual([true, true]);
    expect([inTop.id, inSub.id].map((id) => isDeleted('vault_entries', id))).toEqual([true, true]);
    expect(isDeleted('vault_password_history', history)).toBe(true);
    expect(server.get('vault_entries', outside.id)?.deleted_at).toBeNull();
  });

  it('sends the new place of entries an entry delete moved up', async () => {
    const folder = vault.createFolder({ name: 'Servers' });
    const parent = vault.createEntry({ name: 'parent', entry_type: 'ssh', host: '10.0.0.1', port: 22, folder_id: folder.id });
    const child = vault.createEntry({ name: 'child', entry_type: 'ssh', host: '10.0.0.2', port: 22, parent_entry_id: parent.id });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.get('vault_entries', child.id)?.parent_entry_id).toBe(parent.id);

    vault.deleteEntry(parent.id);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(server.get('vault_entries', child.id)).toMatchObject({ parent_entry_id: null, folder_id: folder.id, deleted_at: null });
  });
});

describe('team sync across a quit', () => {
  const restart = async () => {
    sync.stop();
    vault.lock();
    vault = new ConduitVault(path.join(dir, 'team.conduit'));
    vault.unlock('pw');
    const db = server.db();
    sync = new TeamSyncService({
      getAuthState: () => ({ user: { id: ME } }),
      getDb: () => db,
      getRealtimeOptions: () => ({ endpoint: 'http://localhost', projectId: 'p' }),
    } as never);
    vault.setOnMutation((m) => sync.onMutation(m));
    sync.start(vault, vek, VAULT_ID);
    await vi.advanceTimersByTimeAsync(5_000);
  };

  it('sends an edit that could not reach the server before the quit', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    server.offline = true;
    vault.updateEntry(a.id, { host: '10.0.0.2' });
    await vi.advanceTimersByTimeAsync(5_000);

    server.offline = false;
    await restart();

    expect(hostOnServer(a.id)).toBe('10.0.0.2');
    expect(vault.getEntry(a.id).host).toBe('10.0.0.2');
  });

  it('sends an edit and a delete made just before the quit', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    const b = vault.createEntry({ name: 'b', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    vault.updateEntry(a.id, { host: '10.0.0.3' });
    vault.deleteEntry(b.id);

    await restart();

    expect(hostOnServer(a.id)).toBe('10.0.0.3');
    expect(server.get('vault_entries', b.id)?.deleted_at).not.toBeNull();
  });

  it('sends nothing again once a change reached the server', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const sent = server.calls.length;

    await restart();

    expect(server.calls.length).toBe(sent);
    expect(hostOnServer(a.id)).toBe('10.0.0.1');
  });

  it('keeps only ids and kinds of unsent changes in the vault file', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22, password: 'hunter2-secret' });
    const rows = vault.getDatabase().raw().prepare('SELECT * FROM vault_sync_pending').all();
    expect(rows).toEqual([{ entity_type: 'entry', entity_id: a.id }]);
  });
});

describe('team sync reading the vault to upload', () => {
  it('never sends a delete for a row it could not read because the vault was locked', async () => {
    const a = vault.createEntry({ name: 'a', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    const b = vault.createEntry({ name: 'b', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    vault.updateEntry(a.id, { host: '10.0.0.2' });
    vault.updateEntry(b.id, { host: '10.0.0.2' });
    server.afterNextWrite = () => vault.lock();
    await vi.advanceTimersByTimeAsync(5_000);
    vault.unlock('pw');

    expect([a.id, b.id].map((id) => server.get('vault_entries', id)?.deleted_at)).toEqual([null, null]);
  });
});
