// @vitest-environment node
/**
 * A backup restores into the vault it came from, with several vaults open: the target is read
 * from the backup's own content, a whole-file replace locks only that vault, and no other open
 * vault is locked, closed or written.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';

vi.mock('../vault.js', () => ({ finishPersonalUnlock: vi.fn(async () => undefined), lockVaultFromMain: vi.fn() }));
vi.mock('../settings.js', () => ({ readSettings: () => ({ recent_vaults: [] }) }));

const { appRestoreHost, restoreTargetFor, RESTORE_AMBIGUOUS_MESSAGE, RESTORE_OTHER_VAULT_MESSAGE, RESTORE_UNREADABLE_MESSAGE } = await import('../backup-restore-app.js');
const { RESTORE_OPEN_VAULT_FIRST_MESSAGE } = await import('../backup-restore.js');
const { lockVaultFromMain } = await import('../vault.js');

let root: string;

beforeEach(() => {
  silenceConsole();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-restore-target-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function vaultBytes(vaultId: string, lineageId: string, entry = 'entry'): Buffer {
  const file = path.join(root, `bytes-${Math.random().toString(16).slice(2)}.conduit`);
  const db = new Database(file);
  db.exec('CREATE TABLE vault_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE note (v TEXT)');
  db.prepare("INSERT INTO vault_meta (key, value) VALUES ('vault_id', ?)").run(vaultId);
  db.prepare("INSERT INTO sync_state (key, value) VALUES ('lineage_id', ?)").run(lineageId);
  db.prepare('INSERT INTO note (v) VALUES (?)').run(entry);
  db.close();
  const bytes = fs.readFileSync(file);
  fs.rmSync(file);
  return bytes;
}

interface FakeVault {
  name: string;
  id: string;
  unlocked: boolean;
  isUnlocked(): boolean;
  lock(): void;
  peekVaultId(): string;
  setOnMutation(): void;
  getFilePath(): string;
}

function vault(name: string, file: string): FakeVault {
  const v: FakeVault = {
    name,
    id: `vault-${name}`,
    unlocked: true,
    isUnlocked: () => v.unlocked,
    lock: () => void (v.unlocked = false),
    peekVaultId: () => v.id,
    setOnMutation: () => undefined,
    getFilePath: () => file,
  };
  return v;
}

/** Vaults A and B open (both private, opened in place); B is selected unless `selected` says otherwise. */
function twoOpen(opts: { engine?: 'A' | 'B'; selected?: 'A' | 'B' } = {}) {
  const calls: string[] = [];
  const fileA = path.join(root, 'A.conduit');
  const fileB = path.join(root, 'B.conduit');
  fs.writeFileSync(fileA, vaultBytes('vault-A', 'lineage-A', 'A before'));
  fs.writeFileSync(fileB, vaultBytes('vault-B', 'lineage-B', 'B as it is'));
  const a = vault('A', fileA);
  const b = vault('B', fileB);
  const held = [
    { lineageId: 'lineage-A', vault: a, path: fileA },
    { lineageId: 'lineage-B', vault: b, path: fileB },
  ];
  const engineOf = (id: string) => (opts.engine !== undefined && id === `lineage-${opts.engine}` ? ({ engine: id } as never) : null);
  const state = {
    calls,
    a,
    b,
    fileA,
    fileB,
    vault: (opts.selected ?? 'B') === 'A' ? a : b,
    currentVaultPath: (opts.selected ?? 'B') === 'A' ? fileA : fileB,
    personalLockReason: null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    chatStore: { lock: () => undefined },
    cloudSync: { disable: () => undefined },
    localBackup: { disable: () => undefined },
    stopBackupsOf: (v: FakeVault) => void calls.push(`${v.name}.backups.stop`),
    closeSessionsOf: async (refs: unknown) => void calls.push(`sessions:${JSON.stringify(refs)}`),
    getDataDir: () => root,
    getDefaultVaultPath: () => path.join(root, 'default.conduit'),
    switchVault: (p: string) => void calls.push(`switchVault:${path.basename(p)}`),
    appSync: {
      heldVaults: () => held.filter((h) => h.vault.unlocked),
      hasSelectedSession: () => held.some((h) => h.vault === state.vault && h.vault.unlocked),
      engineVault: (id?: string) => {
        const e = engineOf(id ?? '');
        if (e === null) throw new Error('Sync is not running for this vault. Unlock it and try again.');
        return e;
      },
      isEngineManaged: (id?: string) => engineOf(id ?? '') !== null,
      syncsWhenOpened: async () => false,
      lock: async () => {
        calls.push('appSync.lock');
        state.vault.unlocked = false;
      },
      lockVault: async (id: string) => {
        calls.push(`appSync.lock:${id}`);
        for (const h of held) if (h.lineageId === id) h.vault.unlocked = false;
      },
      openPersonalVault: async (req: { path: string }) => {
        calls.push(`open:${path.basename(req.path)}`);
        return { lineageId: 'lineage-A' };
      },
    },
  };
  return state;
}

const target = (s: ReturnType<typeof twoOpen>, bytes: Buffer, fallback: string) => restoreTargetFor(s as never, bytes, fallback, root);

describe('restoring a backup of vault A with vault B open', () => {
  it('targets vault A while B is the vault in front, never B\'s file', async () => {
    const s = twoOpen({ selected: 'B' });
    expect(await target(s, vaultBytes('vault-A', 'lineage-A'), s.fileB)).toBe(s.fileA);
  });

  it('targets vault A when A is the vault in front', async () => {
    const s = twoOpen({ selected: 'A' });
    expect(await target(s, vaultBytes('vault-A', 'lineage-A'), s.fileA)).toBe(s.fileA);
  });

  it('a whole-file replace of vault A locks only A; vault B stays open and its file is untouched', async () => {
    const s = twoOpen({ selected: 'B' });
    const bBefore = fs.readFileSync(s.fileB);
    const restored = vaultBytes('vault-A', 'lineage-A', 'A from the backup');
    await appRestoreHost(s as never).replaceAndOpen({ bytes: restored, vaultPath: s.fileA, password: 'pw', source: 'local_backup_restore' });
    expect(lockVaultFromMain).not.toHaveBeenCalled();
    expect(s.calls).toContain('appSync.lock:lineage-A');
    expect(s.calls).toContain('A.backups.stop');
    expect(s.calls).not.toContain('appSync.lock');
    expect(s.calls.filter((c) => c.startsWith('B.'))).toEqual([]);
    expect(s.b.unlocked).toBe(true);
    expect(fs.readFileSync(s.fileB).equals(bBefore)).toBe(true);
    expect(fs.readFileSync(s.fileA).equals(restored)).toBe(true);
    expect(s.calls.slice(-2)).toEqual(['switchVault:A.conduit', 'open:A.conduit']);
  });

  it('a synced vault A behind the one in front is restored through A\'s own sync engine', () => {
    const s = twoOpen({ engine: 'A', selected: 'B' });
    const host = appRestoreHost(s as never);
    expect(host.engineVaultFor(s.fileA)).toEqual({ engine: 'lineage-A' });
    expect(host.engineVaultFor(s.fileB)).toBeNull();
  });
});

describe('a restore never writes over another vault', () => {
  it('a backup of a vault that is not open is refused when the file it names is another open vault', async () => {
    const s = twoOpen({ selected: 'B' });
    await expect(target(s, vaultBytes('vault-C', 'lineage-C'), s.fileB)).rejects.toThrow(RESTORE_OTHER_VAULT_MESSAGE);
  });

  it('a backup of a vault that is not open is refused when the file it names is a closed vault of another id', async () => {
    const s = twoOpen();
    const other = path.join(root, 'C.conduit');
    fs.writeFileSync(other, vaultBytes('vault-D', 'lineage-D'));
    await expect(target(s, vaultBytes('vault-C', 'lineage-C'), other)).rejects.toThrow(RESTORE_OTHER_VAULT_MESSAGE);
    expect(await target(s, vaultBytes('vault-C', 'lineage-C'), path.join(root, 'new.conduit'))).toBe(path.join(root, 'new.conduit'));
  });

  it('a vault another device took (soft-locked) must be opened first', async () => {
    const s = twoOpen();
    s.appSync.heldVaults = () => [{ lineageId: 'lineage-A', vault: { ...s.a, unlocked: false, isUnlocked: () => false }, path: s.fileA }] as never;
    await expect(target(s, vaultBytes('vault-A', 'lineage-A'), s.fileA)).rejects.toThrow(RESTORE_OPEN_VAULT_FIRST_MESSAGE);
  });

  it('two open vaults with the backup\'s vault id and neither in front: refused', async () => {
    const s = twoOpen({ selected: 'B' });
    s.a.id = 'vault-X';
    s.b.id = 'vault-X';
    const ambiguous = vaultBytes('vault-X', 'lineage-X');
    s.vault = vault('C', path.join(root, 'C.conduit'));
    await expect(target(s, ambiguous, s.fileA)).rejects.toThrow(RESTORE_AMBIGUOUS_MESSAGE);
  });

  it('bytes that are not a vault are refused before anything is written', async () => {
    const s = twoOpen();
    await expect(target(s, Buffer.from('garbage'), s.fileA)).rejects.toThrow(RESTORE_UNREADABLE_MESSAGE);
  });
});
