// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { VaultBackupSet } from '../vault-backup-set.js';

function fakeServices(log: string[]) {
  return (vault: string) => ({
    cloudSync: { disable: () => void log.push(`${vault}.cloud.disable`) },
    localBackup: { disable: () => void log.push(`${vault}.local.disable`) },
  });
}

describe('backups per open vault', () => {
  it('each open vault backs up with its own services', () => {
    const set = new VaultBackupSet(fakeServices([]), () => true);
    const a = set.slotOf('A');
    const b = set.slotOf('B');
    expect(a.cloudSync).not.toBe(b.cloudSync);
    expect(a.localBackup).not.toBe(b.localBackup);
    expect(set.slotOf('A')).toBe(a);
  });

  it('stopping vault A stops only its backups; vault B keeps backing up', () => {
    const log: string[] = [];
    const set = new VaultBackupSet(fakeServices(log), () => true);
    const a = set.slotOf('A');
    const b = set.slotOf('B');
    a.currentMasterPassword = 'pw-a';
    b.currentMasterPassword = 'pw-b';
    set.stop('A');
    expect(log).toEqual(['A.cloud.disable', 'A.local.disable']);
    expect(a.currentMasterPassword).toBeNull();
    expect(b.currentMasterPassword).toBe('pw-b');
    expect(set.vaults()).toEqual(['B']);
  });

  it('each private vault has its own file watcher; stopping one vault stops only its watcher', () => {
    const log: string[] = [];
    const set = new VaultBackupSet(fakeServices([]), () => true);
    set.slotOf('A').vaultWatcher = { stop: () => void log.push('A.watcher.stop') };
    set.slotOf('B').vaultWatcher = { stop: () => void log.push('B.watcher.stop') };
    set.stop('A');
    expect(log).toEqual(['A.watcher.stop']);
    expect(set.slotOf('B').vaultWatcher).not.toBeNull();
  });

  it('stopping every vault stops each one once, and a vault with no backups stops nothing', () => {
    const log: string[] = [];
    const set = new VaultBackupSet(fakeServices(log), () => true);
    set.slotOf('A');
    set.slotOf('B');
    set.stop('C');
    expect(log).toEqual([]);
    set.stopAll();
    expect(log).toEqual(['A.cloud.disable', 'A.local.disable', 'B.cloud.disable', 'B.local.disable']);
    expect(set.vaults()).toEqual([]);
    expect(set.peek('A')).toBeNull();
  });

  it('a vault that is no longer open loses its backups when another vault starts backing up', () => {
    const log: string[] = [];
    const open = new Set(['A', 'B']);
    const set = new VaultBackupSet(fakeServices(log), (v: string) => open.has(v));
    set.slotOf('A');
    set.slotOf('B');
    open.delete('A');
    set.slotOf('B');
    expect(log).toEqual([]);
    set.slotOf('C');
    expect(log).toEqual(['A.cloud.disable', 'A.local.disable']);
    expect(set.vaults()).toEqual(['B', 'C']);
  });

  it('a new master password zeroes the one held before, and the password is per vault', () => {
    const set = new VaultBackupSet(fakeServices([]), () => true);
    const a = set.slotOf('A');
    a.currentMasterPassword = 'first';
    const held = (a as unknown as { passwordBuf: Buffer }).passwordBuf;
    a.currentMasterPassword = 'second';
    expect(held.every((byte) => byte === 0)).toBe(true);
    expect(a.currentMasterPassword).toBe('second');
    expect(set.slotOf('B').currentMasterPassword).toBeNull();
    a.currentMasterPassword = '';
    expect(a.currentMasterPassword).toBeNull();
  });
});
