// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { lockPersonalVaultOf, lockPersonalVaults, softLockVault, type LockFlowState } from '../vault-lock-flow.js';
import { ACCESS_NOT_READY_MESSAGE, VaultAccessProxy } from '../../services/vault/vault-access-proxy.js';

interface FakeFlags {
  /** Vaults held by the sync manager, open or soft-locked. */
  held?: string[];
  opening?: boolean;
  closeFails?: boolean;
}

function fakeVault(name: string, calls: string[]) {
  const v = {
    name,
    unlocked: true,
    isUnlocked: () => v.unlocked,
    lock: () => {
      calls.push(`${name}.lock`);
      v.unlocked = false;
    },
    setOnMutation: (cb: unknown) => calls.push(cb === null ? `${name}.setOnMutation(null)` : `${name}.setOnMutation`),
  };
  return v;
}

function fakeState(flags: FakeFlags = {}) {
  const calls: string[] = [];
  const vaults = { A: fakeVault('A', calls), B: fakeVault('B', calls) };
  let held = (flags.held ?? ['A']).map((n) => ({ lineageId: `lin-${n}`, vault: vaults[n as 'A' | 'B'], path: `/vaults/${n}.conduit` }));
  const reasons: [unknown, string | null][] = [];
  const state = {
    calls,
    vaults,
    reasons,
    chatStoreVault: vaults.A as unknown,
    chatStore: { lock: () => calls.push('chat.lock') },
    stopBackupsOf: (v: { name: string }) => calls.push(`${v.name}.backups.stop`),
    setPersonalLockReasonOf: (v: unknown, r: string | null) => void reasons.push([v, r]),
    appSync: {
      hasSession: () => held.length > 0 || (flags.opening ?? false),
      heldVaults: () => held,
      lockVault: async (id: string) => {
        calls.push(`appSync.lockVault:${id}`);
        const h = held.find((x) => x.lineageId === id);
        held = held.filter((x) => x.lineageId !== id);
        h?.vault.lock();
      },
      lockAll: async () => {
        calls.push('appSync.lockAll');
        for (const h of held) h.vault.lock();
        held = [];
      },
    },
    closeSessionsOf: async (refs: unknown[]) => {
      calls.push(`closeSessionsOf:${JSON.stringify(refs)}`);
      if (flags.closeFails) throw new Error('rdp stuck');
    },
  };
  return state;
}

const asFlow = (s: ReturnType<typeof fakeState>) => s as unknown as LockFlowState;

describe('soft lock (displaced by another device)', () => {
  it('keeps open sessions, clears that vault\'s key and backups, and records the reason on it', () => {
    const s = fakeState({ held: ['A', 'B'] });
    softLockVault(asFlow(s), s.vaults.A as never, 'open_elsewhere');
    expect(s.calls.some((c) => c.startsWith('closeSessionsOf'))).toBe(false);
    expect(s.calls).toEqual(['A.setOnMutation(null)', 'A.backups.stop', 'chat.lock', 'A.lock']);
    expect(s.reasons).toEqual([[s.vaults.A, 'open_elsewhere']]);
  });

  it('on Free, another device taking vault A leaves vault B open with its backups and no lock reason', () => {
    const s = fakeState({ held: ['A', 'B'] });
    s.chatStoreVault = s.vaults.B;
    softLockVault(asFlow(s), s.vaults.A as never, 'open_elsewhere');
    expect(s.vaults.B.isUnlocked()).toBe(true);
    expect(s.calls).toEqual(['A.setOnMutation(null)', 'A.backups.stop', 'A.lock']);
    expect(s.reasons).toEqual([[s.vaults.A, 'open_elsewhere']]);
  });
});

describe('manual lock of one vault', () => {
  it('closes that vault\'s sessions, stops its backups, then releases and locks it; the other stays open', async () => {
    const s = fakeState({ held: ['A', 'B'] });
    expect(await lockPersonalVaultOf(asFlow(s), 'lin-A')).toBe(true);
    expect(s.calls).toEqual([
      'closeSessionsOf:[{"kind":"personal","vaultId":"lin-A"}]',
      'A.setOnMutation(null)',
      'A.backups.stop',
      'chat.lock',
      'appSync.lockVault:lin-A',
      'A.lock',
    ]);
    expect(s.vaults.B.isUnlocked()).toBe(true);
    expect(s.chatStoreVault).toBeNull();
  });

  it('does nothing for a vault that is not open', async () => {
    const s = fakeState();
    expect(await lockPersonalVaultOf(asFlow(s), 'lin-B')).toBe(false);
    expect(s.calls).toEqual([]);
  });

  it('still locks when closing a session fails', async () => {
    const s = fakeState({ closeFails: true });
    await lockPersonalVaultOf(asFlow(s), 'lin-A');
    expect(s.calls).toContain('A.lock');
    expect(s.calls).toContain('appSync.lockVault:lin-A');
  });
});

describe('manual lock of every personal vault', () => {
  it('closes every vault\'s sessions, stops each one\'s backups, and locks them all and the chat store', async () => {
    const s = fakeState({ held: ['A', 'B'] });
    expect(await lockPersonalVaults(asFlow(s))).toBe(true);
    expect(s.calls[0]).toBe('closeSessionsOf:[{"kind":"personal","vaultId":"lin-A"},{"kind":"personal","vaultId":"lin-B"}]');
    expect(s.calls).toEqual(expect.arrayContaining(['A.backups.stop', 'B.backups.stop', 'appSync.lockAll', 'A.lock', 'B.lock', 'chat.lock']));
    expect(s.calls.indexOf('B.backups.stop')).toBeLessThan(s.calls.indexOf('appSync.lockAll'));
  });

  it('runs while an unlock is still in progress (the sync manager cancels and closes it)', async () => {
    const s = fakeState({ held: [], opening: true });
    expect(await lockPersonalVaults(asFlow(s))).toBe(true);
    expect(s.calls).toContain('appSync.lockAll');
  });

  it('does nothing when no personal vault is open or opening', async () => {
    const s = fakeState({ held: [] });
    expect(await lockPersonalVaults(asFlow(s))).toBe(false);
    expect(s.calls).toEqual([]);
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

describe('the chats are told before a vault locks, while its sessions are still open', () => {
  async function told(run: (s: ReturnType<typeof fakeState>) => unknown, flags: FakeFlags = {}) {
    const { onVaultsLocking } = await import('../vault-events.js');
    const s = fakeState(flags);
    const stop = onVaultsLocking(({ vaults, cause }) => void s.calls.push(`locking:${cause}:${vaults.map((v) => `${v.kind}/${v.vaultId}`).join(',')}`));
    try {
      await run(s);
    } finally {
      stop();
    }
    return s.calls;
  }

  it('a manual lock of one vault tells them first, naming only that vault', async () => {
    const calls = await told((s) => lockPersonalVaultOf(asFlow(s), 'lin-A'), { held: ['A', 'B'] });
    expect(calls.slice(0, 2)).toEqual(['locking:locked:personal/lin-A', 'closeSessionsOf:[{"kind":"personal","vaultId":"lin-A"}]']);
  });

  it('a lock of every personal vault tells them first, naming each', async () => {
    const calls = await told((s) => lockPersonalVaults(asFlow(s)), { held: ['A', 'B'] });
    expect(calls[0]).toBe('locking:locked:personal/lin-A,personal/lin-B');
  });

  it('another device taking a vault tells them why, before the key goes, and closes no session', async () => {
    const calls = await told((s) => softLockVault(asFlow(s), s.vaults.B as never, 'open_elsewhere'), { held: ['A', 'B'] });
    expect(calls).toEqual(['locking:open_elsewhere:personal/lin-B', 'B.setOnMutation(null)', 'B.backups.stop', 'B.lock']);
  });
});

describe('lock result and notice (docs/AUTO_UNLOCK.md 4.6)', () => {
  it('returns whether it locked something and tells listeners with the cause and the files', async () => {
    const { onPersonalLocked } = await import('../vault-events.js');
    const seen: [string, readonly string[]][] = [];
    const stop = onPersonalLocked(({ cause, paths }) => seen.push([cause, paths]));
    expect(await lockPersonalVaultOf(asFlow(fakeState()), 'lin-A', 'window-close')).toBe(true);
    expect(await lockPersonalVaults(asFlow(fakeState({ held: [] })))).toBe(false);
    expect(await lockPersonalVaults(asFlow(fakeState({ held: ['A', 'B'] })))).toBe(true);
    stop();
    expect(seen).toEqual([['window-close', ['/vaults/A.conduit']], ['other', ['/vaults/A.conduit', '/vaults/B.conduit']]]);
  });
});
