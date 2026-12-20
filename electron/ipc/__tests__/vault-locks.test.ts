// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasVaultToLockWhenAway, lockOneVault, lockOpenVaults, lockTeamVault, lockWhenAway } from '../vault-locks.js';
import type { TrustPolicy } from '../trusted-stay-open.js';
import { onPersonalLocked, onVaultsLocking, type LockedEvent } from '../vault-events.js';

afterEach(() => vi.restoreAllMocks());

interface FakePersonal {
  readonly lineageId: string;
  readonly path: string;
  unlocked: boolean;
  readonly vault: { isUnlocked(): boolean; lock(): void; setOnMutation(cb: unknown): void; getFilePath(): string };
}

function personalVault(name: string, calls: string[]): FakePersonal {
  const p: FakePersonal = {
    lineageId: `lineage-${name}`,
    path: `/vaults/${name}.conduit`,
    unlocked: true,
    vault: {
      isUnlocked: () => p.unlocked,
      lock: () => void (p.unlocked = false),
      setOnMutation: (cb: unknown) => void calls.push(`${name}.setOnMutation(${cb === null ? 'null' : 'cb'})`),
      getFilePath: () => p.path,
    },
  };
  return p;
}

function fakeState(opts: { personal?: string[]; team?: string[]; publishFails?: boolean; closeFails?: boolean; opening?: boolean } = {}) {
  const calls: string[] = [];
  let opening = opts.opening ?? false;
  const personal = (opts.personal ?? ['mine']).map((n) => personalVault(n, calls));
  const team = [...(opts.team ?? ['tv-1'])];
  const held = () => personal.filter((p) => p.unlocked);
  const none = personalVault('none', calls);
  none.unlocked = false;
  const s = {
    calls,
    teamOpensStopped: 0,
    personal,
    stopBackupsOf: (v: unknown) => void calls.push(`backups.stop:${personal.find((p) => p.vault === v)?.lineageId ?? '?'}`),
    setPersonalLockReasonOf: () => undefined,
    appSync: {
      hasSession: () => opening || held().length > 0,
      isOpening: () => opening,
      cancelOpening: async () => {
        calls.push('personal.cancelOpening');
        opening = false;
      },
      heldVaults: () => held().map((p) => ({ lineageId: p.lineageId, vault: p.vault, path: p.path })),
      lockAll: async () => {
        calls.push('personal.lockAll');
        if (opts.publishFails) throw new Error('publish failed');
        for (const p of held()) p.unlocked = false;
      },
      lockVault: async (id: string) => {
        calls.push(`personal.lock:${id}`);
        if (opts.publishFails) throw new Error('publish failed');
        for (const p of held()) if (p.lineageId === id) p.unlocked = false;
      },
    },
    closeSessionsOf: async (locked: unknown) => {
      calls.push(`sessions:${JSON.stringify(locked)}`);
      if (opts.closeFails) throw new Error('stuck');
    },
    openVaults: {
      get: (id: string) => {
        if (team.includes(id)) return { id, kind: 'team' };
        const p = held().find((h) => h.lineageId === id);
        return p ? { id, kind: 'personal', vault: p.vault } : null;
      },
    },
    teamVaultManager: {
      cancelOpening: () => void (s.teamOpensStopped += 1),
      openVaultIds: () => [...team],
      closeTeamVault: (id: string) => {
        if (!team.includes(id)) return;
        calls.push(`team.close:${id}`);
        team.splice(team.indexOf(id), 1);
      },
    },
  };
  return s;
}

const sessions = (...refs: object[]) => `sessions:${JSON.stringify(refs)}`;
const P = (name: string) => ({ kind: 'personal', vaultId: `lineage-${name}` });
const T = (id: string) => ({ kind: 'team', vaultId: id });

describe('locking every open vault', () => {
  it('locks every personal vault and every team vault, each with its own sessions', async () => {
    const s = fakeState({ personal: ['A', 'B'], team: ['tv-1', 'tv-2'] });
    expect(await lockOpenVaults(s as never)).toBe(true);
    expect(s.calls.filter((c) => !c.includes('setOnMutation') && !c.startsWith('backups.stop'))).toEqual([
      sessions(P('A'), P('B')),
      'personal.lockAll',
      sessions(T('tv-1')),
      'team.close:tv-1',
      sessions(T('tv-2')),
      'team.close:tv-2',
    ]);
    expect(s.personal.map((p) => p.unlocked)).toEqual([false, false]);
  });

  it('stops every team vault still opening', async () => {
    const s = fakeState({ personal: [], team: [] });
    await lockOpenVaults(s as never);
    expect(s.teamOpensStopped).toBe(1);
  });

  it('reports a lock when only personal vaults were open', async () => {
    const s = fakeState({ team: [] });
    expect(await lockOpenVaults(s as never)).toBe(true);
    expect(s.calls).toContain('personal.lockAll');
  });

  it('reports a lock when only a team vault was open', async () => {
    expect(await lockOpenVaults(fakeState({ personal: [] }) as never)).toBe(true);
  });

  it('tells listeners once, with the cause and every personal vault file that locked', async () => {
    const seen: LockedEvent[] = [];
    const stop = onPersonalLocked((e) => void seen.push(e));
    try {
      await lockOpenVaults(fakeState({ personal: ['A', 'B'] }) as never);
      await lockOpenVaults(fakeState() as never, 'window-close');
    } finally {
      stop();
    }
    expect(seen).toEqual([
      { cause: 'other', paths: ['/vaults/A.conduit', '/vaults/B.conduit'] },
      { cause: 'window-close', paths: ['/vaults/mine.conduit'] },
    ]);
  });

  it('reports nothing when nothing was open', async () => {
    const s = fakeState({ personal: [], team: [] });
    expect(await lockOpenVaults(s as never)).toBe(false);
    expect(s.calls).toEqual([]);
  });

  it('a personal lock that fails part way still closes every team vault, and the failure is reported', async () => {
    const s = fakeState({ publishFails: true, team: ['tv-1', 'tv-2'] });
    await expect(lockOpenVaults(s as never)).rejects.toThrow('publish failed');
    expect(s.teamVaultManager.openVaultIds()).toEqual([]);
  });
});

describe('locking one vault', () => {
  it('locking personal vault A leaves personal vault B and the team vault open', async () => {
    const s = fakeState({ personal: ['A', 'B'] });
    expect(await lockOneVault(s as never, 'lineage-A')).toBe(true);
    expect(s.calls).toContain(sessions(P('A')));
    expect(s.calls).toContain('personal.lock:lineage-A');
    expect(s.personal.map((p) => p.unlocked)).toEqual([false, true]);
    expect(s.teamVaultManager.openVaultIds()).toEqual(['tv-1']);
  });

  it('each vault stops only its own backups', async () => {
    const s = fakeState({ personal: ['A', 'B'] });
    await lockOneVault(s as never, 'lineage-A');
    expect(s.calls).toContain('backups.stop:lineage-A');
    expect(s.calls).not.toContain('backups.stop:lineage-B');
    expect(s.calls).toContain('A.setOnMutation(null)');
    s.calls.length = 0;
    await lockOneVault(s as never, 'lineage-B');
    expect(s.calls).toContain('backups.stop:lineage-B');
  });

  it('locking a team vault closes only it and its sessions', async () => {
    const s = fakeState({ team: ['tv-1', 'tv-2'] });
    expect(await lockOneVault(s as never, 'tv-1')).toBe(true);
    expect(s.calls).toEqual([sessions(T('tv-1')), 'team.close:tv-1']);
    expect(s.teamVaultManager.openVaultIds()).toEqual(['tv-2']);
    expect(s.personal[0].unlocked).toBe(true);
  });

  it('a vault that is not open locks nothing', async () => {
    const s = fakeState();
    expect(await lockOneVault(s as never, 'nope')).toBe(false);
    expect(s.calls).toEqual([]);
  });
});

describe('locking the team vault', () => {
  it('closes the team vault named and its sessions; the other stays open', async () => {
    const s = fakeState({ team: ['tv-1', 'tv-2'] });
    expect(await lockTeamVault(s as never, 'tv-2')).toBe(true);
    expect(s.calls).toEqual([sessions(T('tv-2')), 'team.close:tv-2']);
    expect(s.teamVaultManager.openVaultIds()).toEqual(['tv-1']);
    expect(await lockTeamVault(s as never, 'tv-1')).toBe(true);
    expect(s.teamVaultManager.openVaultIds()).toEqual([]);
  });

  it('tells the chats using it first, while its sessions are still open', async () => {
    const s = fakeState({ team: ['tv-1', 'tv-2'] });
    const stop = onVaultsLocking(({ vaults, cause }) => void s.calls.push(`locking:${cause}:${vaults.map((v) => `${v.kind}/${v.vaultId}`).join(',')}`));
    await lockTeamVault(s as never, 'tv-2');
    stop();
    expect(s.calls).toEqual(['locking:locked:team/tv-2', sessions(T('tv-2')), 'team.close:tv-2']);
  });

  it('still closes the vault when a session fails to close, and logs only the error name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = fakeState({ closeFails: true });
    expect(await lockTeamVault(s as never, 'tv-1')).toBe(true);
    expect(s.calls).toContain('team.close:tv-1');
    expect(logged.mock.calls).toEqual([['[team-vault] closing sessions before close failed', { name: 'Error' }]]);
  });

  it('logs a thrown value that is not an Error by a generic name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = fakeState();
    s.closeSessionsOf = async () => {
      throw 'secret detail';
    };
    await lockTeamVault(s as never, 'tv-1');
    expect(logged.mock.calls).toEqual([['[team-vault] closing sessions before close failed', { name: 'Error' }]]);
  });

  it('does nothing when the team vault named is not open', async () => {
    const s = fakeState({ team: [] });
    expect(await lockTeamVault(s as never, 'tv-1')).toBe(false);
    expect(s.calls).toEqual([]);
  });
});

const trusting = (...ids: string[]): TrustPolicy => ({
  records: ids.map((id) => (id.startsWith('tv-') ? { vaultId: id, kind: 'team', path: null, grantedAt: 1, accountId: null, usedAt: null } : { vaultId: `lineage-${id}`, kind: 'personal', path: `/vaults/${id}.conduit`, grantedAt: 1, accountId: null, usedAt: null })),
  teamTrustAllowed: () => true,
});

describe('locking when the user steps away', () => {
  it('a trusted vault stays open with its sessions; every untrusted vault locks with its own', async () => {
    const s = fakeState({ personal: ['A', 'B'], team: ['tv-1'] });
    expect(await lockWhenAway(s as never, trusting('B'), 'window-close')).toEqual({ locked: true, keptOpen: 1 });
    expect(s.personal.map((p) => p.unlocked)).toEqual([false, true]);
    expect(s.teamVaultManager.openVaultIds()).toEqual([]);
    expect(s.calls).toContain(sessions(P('A')));
    expect(s.calls).toContain('personal.lock:lineage-A');
    expect(s.calls).toContain(sessions(T('tv-1')));
    expect(s.calls.filter((c) => c.includes('lineage-B') || c.startsWith('B.'))).toEqual([]);
    expect(s.calls).not.toContain('personal.lockAll');
  });

  it('with nothing trusted, every vault locks at once as before', async () => {
    const s = fakeState({ personal: ['A', 'B'], team: ['tv-1'] });
    expect(await lockWhenAway(s as never, trusting(), 'window-close')).toEqual({ locked: true, keptOpen: 0 });
    expect(s.calls).toContain('personal.lockAll');
    expect(s.teamVaultManager.openVaultIds()).toEqual([]);
  });

  it('with only trusted vaults open, nothing locks and their sessions stay', async () => {
    const s = fakeState({ personal: ['A'], team: ['tv-1'] });
    expect(await lockWhenAway(s as never, trusting('A', 'tv-1'), 'other')).toEqual({ locked: false, keptOpen: 2 });
    expect(s.calls).toEqual([]);
  });

  it('an unlock still in progress is stopped while the trusted vaults stay open', async () => {
    const s = fakeState({ personal: ['A'], team: [], opening: true });
    expect(await lockWhenAway(s as never, trusting('A'), 'window-close')).toEqual({ locked: true, keptOpen: 1 });
    expect(s.calls).toEqual(['personal.cancelOpening']);
    expect(s.personal[0].unlocked).toBe(true);
  });

  it('a team vault still opening is stopped while the trusted vaults stay open', async () => {
    const s = fakeState({ personal: ['A'], team: ['tv-1'] });
    await lockWhenAway(s as never, trusting('A', 'tv-1'), 'window-close');
    expect(s.teamOpensStopped).toBe(1);
    expect(s.teamVaultManager.openVaultIds()).toEqual(['tv-1']);
  });

  it('a vault that fails to lock does not stop the others from locking, and the failure is reported', async () => {
    const s = fakeState({ personal: ['A', 'B', 'C'], team: ['tv-1'], publishFails: true });
    await expect(lockWhenAway(s as never, trusting('C'), 'window-close')).rejects.toThrow('publish failed');
    expect(s.calls).toContain('personal.lock:lineage-A');
    expect(s.calls).toContain('personal.lock:lineage-B');
    expect(s.teamVaultManager.openVaultIds()).toEqual([]);
    expect(s.calls).not.toContain('personal.lock:lineage-C');
  });
});

describe('something to lock when the user steps away', () => {
  it('an untrusted vault open, or an unlock in progress; never only trusted vaults', () => {
    expect(hasVaultToLockWhenAway(fakeState({ personal: ['A'], team: ['tv-1'] }) as never, trusting('A', 'tv-1'))).toBe(false);
    expect(hasVaultToLockWhenAway(fakeState({ personal: ['A', 'B'], team: [] }) as never, trusting('A'))).toBe(true);
    expect(hasVaultToLockWhenAway(fakeState({ personal: ['A'], team: ['tv-1'] }) as never, trusting('A'))).toBe(true);
    expect(hasVaultToLockWhenAway(fakeState({ personal: ['A'], team: [], opening: true }) as never, trusting('A'))).toBe(true);
    expect(hasVaultToLockWhenAway(fakeState({ personal: [], team: [], opening: true }) as never, trusting())).toBe(true);
    expect(hasVaultToLockWhenAway(fakeState({ personal: [], team: [] }) as never, trusting('A'))).toBe(false);
  });
});
