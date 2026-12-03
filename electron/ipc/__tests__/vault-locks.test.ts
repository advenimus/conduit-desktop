// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasVaultToLock, lockOneVault, lockOpenVaults, lockTeamVault } from '../vault-locks.js';
import { onPersonalLocked, type LockedEvent } from '../vault-events.js';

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

function fakeState(opts: { personal?: string[]; team?: string[]; publishFails?: boolean; closeFails?: boolean } = {}) {
  const calls: string[] = [];
  const personal = (opts.personal ?? ['mine']).map((n) => personalVault(n, calls));
  const team = [...(opts.team ?? ['tv-1'])];
  let front: string | null = team[team.length - 1] ?? null;
  const held = () => personal.filter((p) => p.unlocked);
  const none = personalVault('none', calls);
  none.unlocked = false;
  const s = {
    calls,
    personal,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    backupVault: null as unknown,
    vault: personal[0]?.vault ?? none.vault,
    chatStore: { lock: () => void calls.push('chat.lock') },
    cloudSync: { disable: () => void calls.push('cloud.disable') },
    localBackup: { disable: () => undefined },
    appSync: {
      hasSession: () => held().length > 0,
      hasSelectedSession: () => held().some((p) => p.vault === s.vault),
      heldVaults: () => held().map((p) => ({ lineageId: p.lineageId, vault: p.vault, path: p.path })),
      lock: async () => {
        calls.push('personal.lock');
        if (opts.publishFails) throw new Error('publish failed');
        for (const p of held()) if (p.vault === s.vault) p.unlocked = false;
      },
      lockAll: async () => {
        calls.push('personal.lockAll');
        if (opts.publishFails) throw new Error('publish failed');
        for (const p of held()) p.unlocked = false;
      },
      lockVault: async (id: string) => {
        calls.push(`personal.lock:${id}`);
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
      openVaultIds: () => [...team],
      getActiveVaultId: () => (front !== null && team.includes(front) ? front : null),
      closeTeamVault: (id: string | null = s.teamVaultManager.getActiveVaultId()) => {
        if (id === null || !team.includes(id)) return;
        calls.push(`team.close:${id}`);
        team.splice(team.indexOf(id), 1);
        if (front === id) front = null;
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
    expect(s.calls.filter((c) => !c.includes('setOnMutation') && c !== 'chat.lock' && c !== 'cloud.disable')).toEqual([
      sessions(P('A'), P('B')),
      'personal.lockAll',
      sessions(T('tv-1')),
      'team.close:tv-1',
      sessions(T('tv-2')),
      'team.close:tv-2',
    ]);
    expect(s.personal.map((p) => p.unlocked)).toEqual([false, false]);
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
    s.vault = s.personal[1].vault;
    expect(await lockOneVault(s as never, 'lineage-A')).toBe(true);
    expect(s.calls).toContain(sessions(P('A')));
    expect(s.calls).toContain('personal.lock:lineage-A');
    expect(s.personal.map((p) => p.unlocked)).toEqual([false, true]);
    expect(s.teamVaultManager.openVaultIds()).toEqual(['tv-1']);
  });

  it('a vault that does not keep the backups leaves them running; the one that does stops them', async () => {
    const s = fakeState({ personal: ['A', 'B'] });
    s.vault = s.personal[1].vault;
    s.backupVault = s.personal[1].vault;
    await lockOneVault(s as never, 'lineage-A');
    expect(s.calls).not.toContain('cloud.disable');
    expect(s.calls).not.toContain('chat.lock');
    expect(s.calls).toContain('A.setOnMutation(null)');
    s.calls.length = 0;
    await lockOneVault(s as never, 'lineage-B');
    expect(s.calls).toContain('cloud.disable');
    expect(s.calls).toContain('chat.lock');
  });

  it('locking the selected personal vault locks it as the lock button of one vault does', async () => {
    const s = fakeState({ personal: ['A', 'B'] });
    expect(await lockOneVault(s as never, 'lineage-A')).toBe(true);
    expect(s.calls).toContain('personal.lock');
    expect(s.personal.map((p) => p.unlocked)).toEqual([false, true]);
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
  it('closes the team vault in front and its sessions, or the one named', async () => {
    const s = fakeState({ team: ['tv-1', 'tv-2'] });
    expect(await lockTeamVault(s as never)).toBe(true);
    expect(s.calls).toEqual([sessions(T('tv-2')), 'team.close:tv-2']);
    expect(await lockTeamVault(s as never, 'tv-1')).toBe(true);
    expect(s.teamVaultManager.openVaultIds()).toEqual([]);
  });

  it('still closes the vault when a session fails to close, and logs only the error name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = fakeState({ closeFails: true });
    expect(await lockTeamVault(s as never)).toBe(true);
    expect(s.calls).toContain('team.close:tv-1');
    expect(logged.mock.calls).toEqual([['[team-vault] closing sessions before close failed', { name: 'Error' }]]);
  });

  it('logs a thrown value that is not an Error by a generic name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = fakeState();
    s.closeSessionsOf = async () => {
      throw 'secret detail';
    };
    await lockTeamVault(s as never);
    expect(logged.mock.calls).toEqual([['[team-vault] closing sessions before close failed', { name: 'Error' }]]);
  });

  it('does nothing with no team vault open', async () => {
    const s = fakeState({ team: [] });
    expect(await lockTeamVault(s as never)).toBe(false);
    expect(s.calls).toEqual([]);
  });
});

describe('something to lock', () => {
  const state = (unlocked: boolean, session: boolean, teams: string[]) => ({
    vault: { isUnlocked: () => unlocked },
    appSync: { hasSession: () => session },
    teamVaultManager: { openVaultIds: () => teams },
  });

  it('an unlocked personal vault, any personal vault opening, open or soft-locked, or any open team vault', () => {
    expect(hasVaultToLock(state(true, false, []) as never)).toBe(true);
    expect(hasVaultToLock(state(false, true, []) as never)).toBe(true);
    expect(hasVaultToLock(state(false, false, ['tv-2']) as never)).toBe(true);
    expect(hasVaultToLock(state(false, false, []) as never)).toBe(false);
  });
});
