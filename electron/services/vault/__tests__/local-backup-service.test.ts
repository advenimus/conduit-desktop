// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SnapshotWriter } from '../backup-snapshot.js';
import { snapshotOf } from './key-being-made.js';

vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { LocalBackupService } = await import('../local-backup.js');
const { decryptFromLocalBackup } = await import('../local-backup-crypto.js');

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-local-backup-test-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('LocalBackupService', () => {
  it('backs up a snapshot of the working copy when one is given', async () => {
    const backupPath = path.join(root, 'backups');
    const vaultPath = path.join(root, 'shared.conduit');
    fs.writeFileSync(vaultPath, 'shared file');
    const service = new LocalBackupService();
    service.configure({
      masterPassword: 'pw',
      vaultPath,
      enabled: true,
      backupPath,
      retentionDays: 30,
      snapshot: async (t) => fs.writeFileSync(t, 'working copy'),
    });
    await service.backupNow();
    const [backup] = service.listBackups();
    expect((await decryptFromLocalBackup(fs.readFileSync(backup.fullPath), 'pw')).toString()).toBe('working copy');
    service.disable();
  });

  it('reads the vault file for vaults opened in place', async () => {
    const backupPath = path.join(root, 'backups');
    const vaultPath = path.join(root, 'private.conduit');
    fs.writeFileSync(vaultPath, 'private file');
    const service = new LocalBackupService();
    service.configure({ masterPassword: 'pw', vaultPath, enabled: true, backupPath, retentionDays: 30 });
    await service.backupNow();
    const [backup] = service.listBackups();
    expect((await decryptFromLocalBackup(fs.readFileSync(backup.fullPath), 'pw')).toString()).toBe('private file');
    service.disable();
  });
});

describe('a local backup while its key is being made', () => {
  const backupPath = () => path.join(root, 'backups');
  const configure = (service: InstanceType<typeof LocalBackupService>, masterPassword: string, snapshot: SnapshotWriter) =>
    service.configure({ masterPassword, vaultPath: path.join(root, 'v.conduit'), enabled: true, backupPath: backupPath(), retentionDays: 30, snapshot });

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('is not written when the vault locks, and backup stays off', async () => {
    const service = new LocalBackupService();
    const { snapshot, keyBeingMade } = snapshotOf('x');
    configure(service, 'pw', snapshot);
    const done = service.backupNow();
    await keyBeingMade();
    service.disable();
    await done;
    expect(fs.readdirSync(backupPath())).toEqual([]);
    expect(service.getState()).toMatchObject({ enabled: false, status: 'disabled' });
  });

  it('is made again under the new password when it changes', async () => {
    const service = new LocalBackupService();
    const { snapshot, keyBeingMade } = snapshotOf('x');
    configure(service, 'pw', snapshot);
    const done = service.backupNow();
    await keyBeingMade();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      configure(service, 'new-pw', snapshot);
      await done;
      expect(service.listBackups()).toEqual([]);
      vi.advanceTimersByTime(6_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => expect(service.listBackups()).toHaveLength(1));
    const [backup] = service.listBackups();
    expect((await decryptFromLocalBackup(fs.readFileSync(backup.fullPath), 'new-pw')).toString()).toBe('x');
    service.disable();
  });
});

describe('several backups of one vault at once', () => {
  it('leave the newest one in the file they share', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const service = new LocalBackupService();
      let reads = 0;
      const snapshot: SnapshotWriter = async (t) => fs.writeFileSync(t, `read ${(reads += 1)}`);
      service.configure({ masterPassword: 'pw', vaultPath: path.join(root, 'v.conduit'), enabled: true, backupPath: path.join(root, 'backups'), retentionDays: 30, snapshot });
      for (let round = 0; round < 4; round += 1) {
        await Promise.all([service.backupNow(), service.backupNow(), service.backupNow()]);
        const [backup, ...others] = service.listBackups();
        expect(others).toEqual([]);
        expect((await decryptFromLocalBackup(fs.readFileSync(backup.fullPath), 'pw')).toString()).toBe(`read ${reads}`);
      }
      service.disable();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('local backups of several open vaults in one folder', () => {
  function serviceFor(vaultId: string, backupPath: string, content: string) {
    const vaultPath = path.join(root, `${vaultId}.conduit`);
    fs.writeFileSync(vaultPath, content);
    const service = new LocalBackupService(() => undefined);
    service.configure({ masterPassword: `pw-${vaultId}`, vaultId, vaultPath, enabled: true, backupPath, retentionDays: 30 });
    return service;
  }

  it('two vaults backing up in the same second each keep their own file, and each lists only its own', async () => {
    const backupPath = path.join(root, 'backups');
    const a = serviceFor('vault-a', backupPath, 'vault A');
    const b = serviceFor('vault-b', backupPath, 'vault B');
    await Promise.all([a.backupNow(), b.backupNow()]);
    expect(fs.readdirSync(backupPath).filter((n) => n.endsWith('.enc'))).toHaveLength(2);
    const [ofA] = a.listBackups();
    const [ofB] = b.listBackups();
    expect(a.listBackups()).toHaveLength(1);
    expect((await decryptFromLocalBackup(fs.readFileSync(ofA.fullPath), 'pw-vault-a')).toString()).toBe('vault A');
    expect((await decryptFromLocalBackup(fs.readFileSync(ofB.fullPath), 'pw-vault-b')).toString()).toBe('vault B');
    a.disable();
    b.disable();
  });

  it('backups made before vaults were named in the file stay listed for every vault', () => {
    const backupPath = path.join(root, 'backups');
    fs.mkdirSync(backupPath, { recursive: true });
    fs.writeFileSync(path.join(backupPath, 'conduit-vault-2026-01-01_10-00-00.enc'), 'old');
    const a = serviceFor('vault-a', backupPath, 'vault A');
    expect(a.listBackups().map((e) => e.name)).toEqual(['conduit-vault-2026-01-01_10-00-00.enc']);
    a.disable();
  });

  it('a backup cut short (the app quit while writing) leaves no backup file that could be restored', async () => {
    const backupPath = path.join(root, 'backups');
    const a = serviceFor('vault-a', backupPath, 'vault A');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('quit');
    });
    await a.backupNow();
    rename.mockRestore();
    expect(a.listBackups()).toEqual([]);
    expect(fs.readdirSync(backupPath).every((n) => n.endsWith('.tmp'))).toBe(true);
    expect(a.getState().status).toBe('error');
    a.disable();
  });

  it('pruning old backups removes only this vault\'s', async () => {
    const backupPath = path.join(root, 'backups');
    fs.mkdirSync(backupPath, { recursive: true });
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    const ofA = path.join(backupPath, 'conduit-vault-vault-a-2026-01-01_10-00-00.enc');
    const ofB = path.join(backupPath, 'conduit-vault-vault-b-2026-01-01_10-00-00.enc');
    for (const file of [ofA, ofB]) {
      fs.writeFileSync(file, 'old');
      fs.utimesSync(file, old, old);
    }
    const a = serviceFor('vault-a', backupPath, 'vault A');
    await vi.waitFor(() => expect(fs.existsSync(ofA)).toBe(false));
    expect(fs.existsSync(ofB)).toBe(true);
    a.disable();
  });
});
