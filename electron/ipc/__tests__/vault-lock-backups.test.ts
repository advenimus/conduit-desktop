// @vitest-environment node
/**
 * Backups per open vault through the lock flows: locking or soft-locking one vault stops only
 * that vault's backups; the chat store follows the vault unlocked last.
 */
import { describe, expect, it } from 'vitest';
import { lockPersonalVaultOf, lockPersonalVaults, softLockVault, type LockFlowState } from '../vault-lock-flow.js';

function vaultNamed(name: string, calls: string[]) {
  let unlocked = true;
  return {
    name,
    isUnlocked: () => unlocked,
    lock: () => void (unlocked = false),
    setOnMutation: (cb: unknown) => void calls.push(`${name}.setOnMutation(${cb === null ? 'null' : 'cb'})`),
    getFilePath: () => `/vaults/${name}.conduit`,
  };
}

/** Vault B is selected (its backups are AppState's own fields); vault A is open behind it. */
function twoVaults() {
  const calls: string[] = [];
  const a = vaultNamed('A', calls);
  const b = vaultNamed('B', calls);
  const held = [
    { lineageId: 'lineage-A', vault: a, path: '/vaults/A.conduit' },
    { lineageId: 'lineage-B', vault: b, path: '/vaults/B.conduit' },
  ];
  const s = {
    calls,
    a,
    b,
    vault: b,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw-b' as string | null,
    vaultWatcher: { stop: () => void calls.push('B.watcher.stop') } as unknown,
    chatStoreVault: b as unknown,
    chatStore: { lock: () => void calls.push('chat.lock') },
    cloudSync: { disable: () => void calls.push('B.cloud.disable') },
    localBackup: { disable: () => void calls.push('B.local.disable') },
    stopBackupsOf: (v: { name: string }) => void calls.push(`${v.name}.backups.stop`),
    setPersonalLockReasonOf: () => undefined,
    appSync: {
      hasSession: () => held.length > 0,
      hasSelectedSession: () => held.some((h) => h.vault === s.vault),
      heldVaults: () => [...held],
      lock: async () => void calls.push('appSync.lock'),
      lockAll: async () => void calls.push('appSync.lockAll'),
      lockVault: async (id: string) => void calls.push(`appSync.lock:${id}`),
    },
    closeSessionsOf: async () => undefined,
  };
  return s;
}

const flow = (s: ReturnType<typeof twoVaults>) => s as unknown as LockFlowState;

describe('backups per open vault', () => {
  it('locking vault A stops only vault A\'s backups; selected vault B keeps backing up', async () => {
    const s = twoVaults();
    await lockPersonalVaultOf(flow(s), 'lineage-A');
    expect(s.calls).toContain('A.backups.stop');
    expect(s.calls).toContain('A.setOnMutation(null)');
    expect(s.calls.filter((c) => c.startsWith('B.'))).toEqual([]);
    expect(s.currentMasterPassword).toBe('pw-b');
    expect(s.calls).not.toContain('chat.lock');
  });

  it('locking selected vault B stops its own backups and leaves vault A\'s running', async () => {
    const s = twoVaults();
    await lockPersonalVaultOf(flow(s), 'lineage-B');
    expect(s.calls).toEqual(expect.arrayContaining(['B.watcher.stop', 'B.cloud.disable', 'B.local.disable', 'B.setOnMutation(null)', 'B.backups.stop']));
    expect(s.calls.filter((c) => c.startsWith('A.'))).toEqual([]);
    expect(s.currentMasterPassword).toBeNull();
    expect(s.vaultWatcher).toBeNull();
  });

  it('another device taking vault A (soft lock) stops only vault A\'s backups', () => {
    const s = twoVaults();
    softLockVault(flow(s), s.a as never, 'open_elsewhere');
    expect(s.calls).toEqual(['A.setOnMutation(null)', 'A.backups.stop']);
    expect(s.currentMasterPassword).toBe('pw-b');
  });

  it('locking every vault stops every vault\'s backups', async () => {
    const s = twoVaults();
    await lockPersonalVaults(flow(s));
    expect(s.calls).toEqual(expect.arrayContaining(['A.backups.stop', 'B.backups.stop', 'B.cloud.disable', 'A.setOnMutation(null)', 'B.setOnMutation(null)']));
    expect(s.currentMasterPassword).toBeNull();
  });
});

describe('the chat store follows the vault unlocked last', () => {
  it('locks when that vault locks, and stays open when another vault locks', async () => {
    const s = twoVaults();
    s.chatStoreVault = s.a;
    await lockPersonalVaultOf(flow(s), 'lineage-B');
    expect(s.calls).not.toContain('chat.lock');
    await lockPersonalVaultOf(flow(s), 'lineage-A');
    expect(s.calls).toContain('chat.lock');
    expect(s.chatStoreVault).toBeNull();
  });
});
