// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { lockPersonalVault, softLockPersonalVault, softLockVault, type LockFlowState } from '../vault-lock-flow.js';
import { ACCESS_NOT_READY_MESSAGE, VaultAccessProxy } from '../../services/vault/vault-access-proxy.js';

interface FakeFlags {
  unlocked?: boolean;
  open?: boolean;
  softLocked?: boolean;
  opening?: boolean;
  closeFails?: boolean;
}

function fakeState(flags: FakeFlags = {}) {
  const calls: string[] = [];
  let unlocked = flags.unlocked ?? true;
  const watcher = { stop: () => calls.push('watcher.stop') };
  const state = {
    calls,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: watcher as unknown,
    vault: {
      isUnlocked: () => unlocked,
      lock: () => {
        calls.push('vault.lock');
        unlocked = false;
      },
      setOnMutation: (cb: unknown) => calls.push(cb === null ? 'vault.setOnMutation(null)' : 'vault.setOnMutation'),
      getFilePath: () => '/vaults/mine.conduit',
    },
    openVaults: { list: () => [{ id: 'lin-1', kind: 'personal' as const }] },
    chatStore: { lock: () => calls.push('chat.lock') },
    cloudSync: { disable: () => calls.push('cloud.disable') },
    localBackup: { disable: () => calls.push('local.disable') },
    appSync: {
      hasSelectedSession: () => (flags.open ?? true) || (flags.softLocked ?? false) || (flags.opening ?? false),
      heldVaults: () => [{ lineageId: 'lin-1', vault: state.vault, path: '/vaults/mine.conduit' }],
      lock: async () => {
        calls.push('appSync.lock');
      },
    },
    closeAllSessions: async () => {
      calls.push('closeAllSessions');
      if (flags.closeFails) throw new Error('rdp stuck');
    },
    // No other vault is open, so a lock of this one closes every session.
    closeSessionsOf: async () => state.closeAllSessions(),
  };
  return state;
}

const asFlow = (s: ReturnType<typeof fakeState>) => s as unknown as LockFlowState;

describe('soft lock (displaced by another device)', () => {
  it('keeps open sessions, clears the key and backups, and records the reason', () => {
    const s = fakeState();
    softLockPersonalVault(asFlow(s), 'open_elsewhere');
    expect(s.calls).not.toContain('closeAllSessions');
    expect(s.calls).not.toContain('appSync.lock');
    expect(s.calls).toEqual(expect.arrayContaining(['watcher.stop', 'cloud.disable', 'local.disable', 'vault.setOnMutation(null)', 'chat.lock', 'vault.lock']));
    expect(s.currentMasterPassword).toBeNull();
    expect(s.vaultWatcher).toBeNull();
    expect(s.personalLockReason).toBe('open_elsewhere');
  });

  it('on Free, another device taking vault A leaves the selected vault B open with its backups and lock reason', () => {
    const s = fakeState();
    const reasons: [unknown, string | null][] = [];
    const a = { locked: false, lock: () => void (a.locked = true), setOnMutation: (cb: unknown) => void s.calls.push(cb === null ? 'A.setOnMutation(null)' : 'A.cb') };
    const flow = { ...asFlow(s), backupVault: s.vault, setPersonalLockReasonOf: (v: unknown, r: string | null) => void reasons.push([v, r]) } as unknown as LockFlowState;
    softLockVault(flow, a as never, 'open_elsewhere');
    expect(a.locked).toBe(true);
    expect(reasons).toEqual([[a, 'open_elsewhere']]);
    expect(s.vault.isUnlocked()).toBe(true);
    expect(s.calls).toEqual(['A.setOnMutation(null)']);
    expect(s.currentMasterPassword).toBe('pw');
    expect(s.personalLockReason).toBeNull();
  });
});

describe('manual lock', () => {
  it('closes sessions, releases through the sync manager, then locks and clears the reason', async () => {
    const s = fakeState();
    s.personalLockReason = 'open_elsewhere';
    await lockPersonalVault(asFlow(s));
    expect(s.calls[0]).toBe('closeAllSessions');
    expect(s.calls.indexOf('appSync.lock')).toBeLessThan(s.calls.indexOf('vault.lock'));
    expect(s.calls.indexOf('cloud.disable')).toBeLessThan(s.calls.indexOf('appSync.lock'));
    expect(s.personalLockReason).toBeNull();
    expect(s.currentMasterPassword).toBeNull();
  });

  it('also runs for a soft-locked vault (the lease and working copy still need closing)', async () => {
    const s = fakeState({ unlocked: false, open: false, softLocked: true });
    await lockPersonalVault(asFlow(s));
    expect(s.calls).toContain('appSync.lock');
  });

  it('runs while an unlock is still in progress (the sync manager cancels and closes it)', async () => {
    const s = fakeState({ unlocked: false, open: false, softLocked: false, opening: true });
    await lockPersonalVault(asFlow(s));
    expect(s.calls).toEqual(expect.arrayContaining(['closeAllSessions', 'appSync.lock', 'vault.lock']));
  });

  it('does nothing when no personal vault is open', async () => {
    const s = fakeState({ unlocked: false, open: false, softLocked: false });
    await lockPersonalVault(asFlow(s));
    expect(s.calls).toEqual([]);
  });

  it('still locks when closing a session fails', async () => {
    const s = fakeState({ closeFails: true });
    await lockPersonalVault(asFlow(s));
    expect(s.calls).toContain('vault.lock');
    expect(s.calls).toContain('appSync.lock');
  });
});

describe('vault access proxy', () => {
  it('refuses calls before the vault IPC module installs its handlers, then forwards them for the one vault it was made for', async () => {
    const proxy = new VaultAccessProxy<string>();
    const a = proxy.for('A');
    const b = proxy.for('B');
    expect(() => a.softLock('open_elsewhere')).toThrow(ACCESS_NOT_READY_MESSAGE);
    const seen: string[] = [];
    proxy.set({
      blockAccess: (v, r) => void seen.push(`${v} block:${r}`),
      softLock: (v, r) => void seen.push(`${v} soft:${r}`),
      openPrivateInPlace: async (v, p) => void seen.push(`${v} open:${p}`),
      createPrivateInPlace: async (v, p) => void seen.push(`${v} create:${p}`),
    });
    a.blockAccess('open_elsewhere');
    b.softLock('not_owner');
    await a.openPrivateInPlace('/a.conduit', 'pw');
    await b.createPrivateInPlace('/b.conduit', 'pw');
    expect(seen).toEqual(['A block:open_elsewhere', 'B soft:not_owner', 'A open:/a.conduit', 'B create:/b.conduit']);
  });
});

describe('lock result and notice (docs/AUTO_UNLOCK.md 4.6)', () => {
  it('returns whether it locked something and tells listeners with the cause', async () => {
    const { onPersonalLocked } = await import('../vault-events.js');
    const causes: string[] = [];
    const stop = onPersonalLocked(({ cause }) => causes.push(cause));
    expect(await lockPersonalVault(asFlow(fakeState()), 'window-close')).toBe(true);
    expect(await lockPersonalVault(asFlow(fakeState({ unlocked: false, open: false })))).toBe(false);
    expect(await lockPersonalVault(asFlow(fakeState()))).toBe(true);
    stop();
    expect(causes).toEqual(['window-close', 'other']);
  });
});
