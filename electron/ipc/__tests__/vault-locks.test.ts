// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasVaultToLock, lockOpenVaults, lockTeamVault } from '../vault-locks.js';
import { onPersonalLocked, type LockedEvent } from '../vault-events.js';

afterEach(() => vi.restoreAllMocks());

function fakeState(opts: { personal?: boolean; team?: boolean; publishFails?: boolean; closeFails?: boolean } = {}) {
  const calls: string[] = [];
  let personal = opts.personal ?? true;
  let team = opts.team ?? true;
  const s = {
    calls,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    vault: {
      isUnlocked: () => personal,
      lock: () => void (personal = false),
      setOnMutation: () => undefined,
      getFilePath: () => '/vaults/mine.conduit',
    },
    openVaults: { list: () => (personal ? [{ id: 'lin-1', kind: 'personal' as const }] : []) },
    chatStore: { lock: () => undefined },
    cloudSync: { disable: () => undefined },
    localBackup: { disable: () => undefined },
    appSync: {
      hasSession: () => personal,
      lock: async () => {
        calls.push('personal.publish');
        if (opts.publishFails) throw new Error('publish failed');
      },
    },
    closeSessionsOf: async (locked: unknown) => {
      calls.push(`sessions:${JSON.stringify(locked)}`);
      if (opts.closeFails) throw new Error('stuck');
    },
    teamVaultManager: {
      getActiveVaultId: () => (team ? 'tv-1' : null),
      closeTeamVault: () => {
        calls.push('team.close');
        team = false;
      },
    },
  };
  return s;
}

const PERSONAL = 'sessions:[{"kind":"personal","vaultId":"lin-1"}]';
const TEAM = 'sessions:[{"kind":"team","vaultId":"tv-1"}]';

describe('locking every open vault', () => {
  it('locks the personal vault and the team vault, each with its own sessions', async () => {
    const s = fakeState();
    expect(await lockOpenVaults(s as never)).toBe(true);
    expect(s.calls).toEqual([PERSONAL, 'personal.publish', TEAM, 'team.close']);
  });

  it('reports a lock when only the personal vault was open', async () => {
    const s = fakeState({ team: false });
    expect(await lockOpenVaults(s as never)).toBe(true);
    expect(s.calls).toEqual([PERSONAL, 'personal.publish']);
  });

  it('reports a lock when only the team vault was open', async () => {
    expect(await lockOpenVaults(fakeState({ personal: false }) as never)).toBe(true);
  });

  it('the personal lock carries the cause: window close, or other by default', async () => {
    const seen: LockedEvent[] = [];
    const stop = onPersonalLocked((e) => void seen.push(e));
    try {
      await lockOpenVaults(fakeState() as never);
      await lockOpenVaults(fakeState() as never, 'window-close');
    } finally {
      stop();
    }
    expect(seen).toEqual([{ cause: 'other' }, { cause: 'window-close' }]);
  });

  it('reports nothing when nothing was open', async () => {
    const s = fakeState({ personal: false, team: false });
    expect(await lockOpenVaults(s as never)).toBe(false);
    expect(s.calls).toEqual([]);
  });

  it('a personal lock that fails part way still closes the team vault, and the failure is reported', async () => {
    const s = fakeState({ publishFails: true });
    await expect(lockOpenVaults(s as never)).rejects.toThrow('publish failed');
    expect(s.calls).toContain('team.close');
    expect(s.teamVaultManager.getActiveVaultId()).toBeNull();
  });
});

describe('locking the team vault', () => {
  it('closes its sessions, then the vault', async () => {
    const s = fakeState();
    expect(await lockTeamVault(s as never)).toBe(true);
    expect(s.calls).toEqual([TEAM, 'team.close']);
  });

  it('still closes the vault when a session fails to close, and logs only the error name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = fakeState({ closeFails: true });
    expect(await lockTeamVault(s as never)).toBe(true);
    expect(s.calls).toContain('team.close');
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
    const s = fakeState({ team: false });
    expect(await lockTeamVault(s as never)).toBe(false);
    expect(s.calls).toEqual([]);
  });
});

describe('something to lock', () => {
  const state = (unlocked: boolean, session: boolean, team: boolean) => ({
    vault: { isUnlocked: () => unlocked },
    appSync: { hasSession: () => session },
    teamVaultManager: { getActiveVaultId: () => (team ? 'tv-1' : null) },
  });

  it('an unlocked personal vault, a personal vault opening or soft-locked, or an open team vault', () => {
    expect(hasVaultToLock(state(true, false, false) as never)).toBe(true);
    expect(hasVaultToLock(state(false, true, false) as never)).toBe(true);
    expect(hasVaultToLock(state(false, false, true) as never)).toBe(true);
    expect(hasVaultToLock(state(false, false, false) as never)).toBe(false);
  });
});
