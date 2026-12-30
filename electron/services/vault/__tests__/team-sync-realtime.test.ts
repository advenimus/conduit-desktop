// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

type RowChange = { kind: 'INSERT' | 'UPDATE' | 'DELETE'; table: string; row: Record<string, unknown> };
let deliver: ((change: RowChange) => void) | null = null;

vi.mock('../../backend/realtime.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../backend/realtime.js')>();
  return {
    ...actual,
    watchRows: async (_opts: unknown, _tables: unknown, _eq: unknown, onChange: (c: RowChange) => void) => {
      deliver = onChange;
      return { close: async () => undefined };
    },
  };
});

const { TeamSyncService } = await import('../team-sync.js');
const { KEY_CHANGED } = await import('../team-key-check.js');
const { ConduitVault } = await import('../vault.js');
const { encrypt } = await import('../crypto.js');

const ME = 'user-me';
const VAULT_ID = 'team-vault-1';
const SERVER_LATER = '2099-01-01T00:00:00.000Z';

function chain(data: unknown): unknown {
  const result = Promise.resolve({ data, error: null });
  const target: Record<string, unknown> = { then: result.then.bind(result) };
  return new Proxy(target, { get: (t, k) => (k in t ? t[k as string] : () => chain(data)) });
}

function fakeDb() {
  const vaultRow = { id: VAULT_ID, key_version: 1 };
  const state = { member: true };
  return {
    vaultRow, state,
    rpc: vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: [{ success: true, current_version: 2 }], error: null })),
    from: vi.fn((table: string) => chain(table === 'team_vault_members' ? state.member ? { user_id: ME, team_vault_id: VAULT_ID, team_vaults: vaultRow } : null : table === 'team_vaults' ? vaultRow : [])),
  };
}

let dir: string;
let vault: InstanceType<typeof ConduitVault>;
let db: ReturnType<typeof fakeDb>;
let sync: InstanceType<typeof TeamSyncService>;
const vek = crypto.randomBytes(32);

const seal = (text: string) => encrypt(Buffer.from(text, 'utf-8'), vek).toString('base64');

function cloudEntry(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  const local = vault.getEntry(id);
  return {
    id,
    vault_id: VAULT_ID,
    name: local.name,
    entry_type: local.entry_type,
    folder_id: local.folder_id,
    parent_entry_id: local.parent_entry_id,
    sort_order: local.sort_order,
    host: local.host,
    port: local.port,
    username: local.username,
    domain: local.domain,
    icon: local.icon,
    color: local.color,
    notes: local.notes,
    password_encrypted: local.password ? seal(local.password) : null,
    private_key_encrypted: null,
    totp_secret_encrypted: null,
    config_encrypted: Object.keys(local.config).length > 0 ? seal(JSON.stringify(local.config)) : null,
    tags_encrypted: local.tags.length > 0 ? seal(JSON.stringify(local.tags)) : null,
    is_favorite: local.is_favorite,
    credential_type: local.credential_type,
    updated_by: ME,
    updated_at: SERVER_LATER,
    deleted_at: null,
    ...over,
  };
}

const push = (table: string, row: Record<string, unknown>, kind: RowChange['kind'] = 'UPDATE') => deliver!({ kind, table, row });
const settle = () => vi.advanceTimersByTimeAsync(0);
const uploadedEntryIds = () => db.rpc.mock.calls.filter(([n]) => n === 'upsert_vault_entry_versioned').map(([, a]) => a.p_id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-sync-rt-'));
  vault = new ConduitVault(path.join(dir, 'team.conduit'));
  vault.initialize('pw');
  db = fakeDb();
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
  vi.useRealTimers();
  deliver = null;
});

describe('team sync Realtime rows from the same account', () => {
  it('drops queued Realtime changes and shuts down on confirmed membership loss', async () => {
    const entry = vault.createEntry({ name: 'a', entry_type: 'ssh', host: 'keep' });
    await vi.advanceTimersByTimeAsync(5_000);
    db.state.member = false;
    push('vault_entries', cloudEntry(entry.id, { host: 'revoked' }));
    await settle();
    expect(vault.getEntry(entry.id).host).toBe('keep');
    expect(sync.needsReopen).toBe(true);
    expect(sync.getState().error).toMatch(/access/i);
  });

  it('checks the vault once for a burst and drops stale events before mutating the cache', async () => {
    const entry = vault.createEntry({ name: 'a', entry_type: 'ssh', host: 'keep' });
    await vi.advanceTimersByTimeAsync(5_000);
    db.vaultRow.key_version = 2;
    push('vault_entries', cloudEntry(entry.id, { host: 'skip' }));
    push('vault_entries', cloudEntry(entry.id, { deleted_at: SERVER_LATER }));
    await settle();
    expect(vault.getEntry(entry.id).host).toBe('keep');
    expect(db.from.mock.calls.filter(([table]) => table === 'team_vault_members')).toHaveLength(1);
    expect(sync.getState().error).toBe(KEY_CHANGED);
  });

  it('applies an edit from another device on the same account without waiting for the reconcile', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    push('vault_entries', cloudEntry(entry.id, { host: '10.0.0.2', password_encrypted: seal('from-phone') }));
    await settle();

    const now = vault.getEntry(entry.id);
    expect(now.host).toBe('10.0.0.2');
    expect(now.password).toBe('from-phone');
  });

  it('leaves the row untouched when this device receives its own write back', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22, password: 'pw-1' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(uploadedEntryIds()).toEqual([entry.id]);
    const before = vault.getEntry(entry.id);
    const mutations: string[] = [];
    vault.setOnMutation((m) => { mutations.push(m.id); sync.onMutation(m); });

    vi.setSystemTime(new Date('2030-01-01T00:01:00.000Z'));
    push('vault_entries', cloudEntry(entry.id), 'INSERT');
    await vi.advanceTimersByTimeAsync(5_000);

    expect(vault.getEntry(entry.id).updated_at).toBe(before.updated_at);
    expect(mutations).toEqual([]);
    expect(uploadedEntryIds()).toEqual([entry.id]);
  });

  it('keeps a newer local edit that is waiting to upload when an older write of its own comes back', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const sent = cloudEntry(entry.id);

    vault.updateEntry(entry.id, { host: '10.0.0.9' });
    push('vault_entries', sent);
    await settle();
    expect(vault.getEntry(entry.id).host).toBe('10.0.0.9');

    await vi.advanceTimersByTimeAsync(5_000);
    const last = db.rpc.mock.calls.at(-1)![1];
    expect([last.p_id, last.p_host]).toEqual([entry.id, '10.0.0.9']);
  });

  it('keeps a local edit whose upload is under way when a row for it arrives', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const older = cloudEntry(entry.id);
    let release!: () => void;
    db.rpc.mockImplementationOnce(async () => {
      await new Promise<void>((r) => { release = r; });
      return { data: [{ success: true, current_version: 3 }], error: null };
    });

    vault.updateEntry(entry.id, { host: '10.0.0.9' });
    await vi.advanceTimersByTimeAsync(2_500);
    push('vault_entries', older);
    await settle();
    release();
    await settle();

    expect(vault.getEntry(entry.id).host).toBe('10.0.0.9');
  });

  it('keeps an edit made after an upload was sent when that upload comes back, then uploads the edit', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    let release!: () => void;
    db.rpc.mockImplementationOnce(async () => {
      await new Promise<void>((r) => { release = r; });
      return { data: [{ success: true, current_version: 3 }], error: null };
    });

    vault.updateEntry(entry.id, { host: '10.0.0.2' });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(db.rpc.mock.calls.at(-1)![1].p_host).toBe('10.0.0.2');
    vault.updateEntry(entry.id, { host: '10.0.0.3' });
    const echo = cloudEntry(entry.id, { host: '10.0.0.2' });
    release();
    await settle();
    push('vault_entries', echo);
    await settle();
    expect(vault.getEntry(entry.id).host).toBe('10.0.0.3');

    await vi.advanceTimersByTimeAsync(5_000);
    expect(db.rpc.mock.calls.at(-1)![1].p_host).toBe('10.0.0.3');
  });

  it('ends on the last write the server took when an older write of its own comes back late, without uploading', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    vault.updateEntry(entry.id, { host: '10.0.0.2' });
    await vi.advanceTimersByTimeAsync(5_000);
    const first = cloudEntry(entry.id);
    vault.updateEntry(entry.id, { host: '10.0.0.3' });
    await vi.advanceTimersByTimeAsync(5_000);
    const second = cloudEntry(entry.id);
    const uploads = db.rpc.mock.calls.length;

    push('vault_entries', first);
    await settle();
    push('vault_entries', second);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(vault.getEntry(entry.id).host).toBe('10.0.0.3');
    expect(db.rpc.mock.calls.length).toBe(uploads);
  });

  it('does not bring back an entry deleted here while the delete waits to upload', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const row = cloudEntry(entry.id, { host: '10.0.0.2' });

    vault.deleteEntry(entry.id);
    push('vault_entries', row);
    await settle();

    expect(vault.listEntries().map((e) => e.id)).not.toContain(entry.id);
  });

  it('applies a delete from another device on the same account', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    push('vault_entries', cloudEntry(entry.id, { deleted_at: SERVER_LATER }));
    await settle();

    expect(vault.listEntries().map((e) => e.id)).not.toContain(entry.id);
  });

  it('keeps a local edit waiting to upload when a delete arrives for it', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    vault.updateEntry(entry.id, { host: '10.0.0.9' });
    push('vault_entries', cloudEntry(entry.id, { deleted_at: SERVER_LATER }));
    await settle();

    expect(vault.getEntry(entry.id).host).toBe('10.0.0.9');
  });

  it('adds an entry created on another device on the same account', async () => {
    const seed = vault.createEntry({ name: 'seed', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const row = { ...cloudEntry(seed.id), id: '6b1f0a52-3c1e-4c8e-9f50-000000000001', name: 'from phone', host: '10.0.0.5' };

    push('vault_entries', row, 'INSERT');
    await settle();

    expect(vault.getEntry(row.id as string).host).toBe('10.0.0.5');
  });
});

describe('team sync Realtime rows of another team vault', () => {
  it('never writes them into this vault, whatever the subscription lets through', async () => {
    const seed = vault.createEntry({ name: 'seed', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const other = 'team-vault-2';
    const entryId = '6b1f0a52-3c1e-4c8e-9f50-000000000002';
    const folderId = '6b1f0a52-3c1e-4c8e-9f50-000000000003';

    push('vault_entries', { ...cloudEntry(seed.id), id: entryId, vault_id: other, name: 'not mine' }, 'INSERT');
    push('vault_folders', { id: folderId, vault_id: other, name: 'Not mine', parent_id: null, sort_order: 0, icon: null, color: null, updated_by: ME, updated_at: SERVER_LATER, deleted_at: null }, 'INSERT');
    push('vault_entries', cloudEntry(seed.id, { vault_id: other, host: '10.9.9.9' }));
    await settle();

    expect(vault.listEntries().map((e) => e.id)).toEqual([seed.id]);
    expect(vault.listFolders()).toEqual([]);
    expect(vault.getEntry(seed.id).host).toBe('10.0.0.1');
  });
});

describe('team sync Realtime folder rows from the same account', () => {
  const folderRow = (id: string, over: Record<string, unknown> = {}) => {
    const f = vault.listFolders().find((x) => x.id === id)!;
    return { id, vault_id: VAULT_ID, name: f.name, parent_id: f.parent_id, sort_order: f.sort_order, icon: f.icon, color: f.color, updated_by: ME, updated_at: SERVER_LATER, deleted_at: null, ...over };
  };

  it('applies a rename from another device on the same account', async () => {
    const folder = vault.createFolder({ name: 'Servers' });
    await vi.advanceTimersByTimeAsync(5_000);

    push('vault_folders', folderRow(folder.id, { name: 'Prod servers' }));
    await settle();

    expect(vault.listFolders().find((f) => f.id === folder.id)?.name).toBe('Prod servers');
  });

  it('leaves the folder untouched when this device receives its own write back', async () => {
    const folder = vault.createFolder({ name: 'Servers' });
    await vi.advanceTimersByTimeAsync(5_000);
    const before = vault.listFolders().find((f) => f.id === folder.id)!;

    vi.setSystemTime(new Date('2030-01-01T00:01:00.000Z'));
    push('vault_folders', folderRow(folder.id), 'INSERT');
    await settle();

    expect(vault.listFolders().find((f) => f.id === folder.id)?.updated_at).toBe(before.updated_at);
  });

  it('keeps a folder rename that is waiting to upload when an older write comes back', async () => {
    const folder = vault.createFolder({ name: 'Servers' });
    await vi.advanceTimersByTimeAsync(5_000);
    const older = folderRow(folder.id);

    vault.updateFolder(folder.id, { name: 'Renamed here' });
    push('vault_folders', older);
    await settle();

    expect(vault.listFolders().find((f) => f.id === folder.id)?.name).toBe('Renamed here');
  });
});

describe('team sync Realtime password history rows from the same account', () => {
  it('adds a password history row written by another device on the same account', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const id = '6b1f0a52-3c1e-4c8e-9f50-0000000000a1';

    push('vault_password_history', {
      id, vault_id: VAULT_ID, entry_id: entry.id, username: 'root', password_encrypted: seal('old-pw'),
      changed_at: SERVER_LATER, changed_by: ME, deleted_at: null,
    }, 'INSERT');
    await settle();

    expect(vault.getPasswordHistoryEntry(id)?.password).toBe('old-pw');
  });
});

describe('team sync Realtime rows of another vault', () => {
  it('drops an entry row that names another vault and logs only its table and id', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    push('vault_entries', cloudEntry(entry.id, { vault_id: 'another-vault', host: '10.9.9.9', name: 'secret-name' }));
    await settle();

    expect(vault.getEntry(entry.id).host).toBe('10.0.0.1');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not of this vault'), { table: 'vault_entries', id: entry.id });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-name');
  });

  it('drops a row that carries no vault id', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const row = cloudEntry(entry.id, { host: '10.9.9.9' });
    delete row.vault_id;
    push('vault_entries', row);
    await settle();

    expect(vault.getEntry(entry.id).host).toBe('10.0.0.1');
  });

  it('drops a folder row that names another vault', async () => {
    const folder = vault.createFolder({ name: 'Servers' });
    await vi.advanceTimersByTimeAsync(5_000);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    push('vault_folders', { id: folder.id, vault_id: 'another-vault', name: 'Renamed', parent_id: null, sort_order: 0, icon: null, color: null, updated_by: ME, updated_at: SERVER_LATER, deleted_at: null });
    await settle();

    expect(vault.listFolders().find((f) => f.id === folder.id)?.name).toBe('Servers');
  });

  it('still applies a row of this vault', async () => {
    const entry = vault.createEntry({ name: 'web01', entry_type: 'ssh', host: '10.0.0.1', port: 22 });
    await vi.advanceTimersByTimeAsync(5_000);

    push('vault_entries', cloudEntry(entry.id, { host: '10.0.0.2' }));
    await settle();

    expect(vault.getEntry(entry.id).host).toBe('10.0.0.2');
  });
});
