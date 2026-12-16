// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { closeVault, parseRemoveRequest, removeFromList, revealVaultFile, type RemoveFromListDeps } from '../vault-close-rules.js';
import { parseStartupVaults, withStartupRemoved, type StartupItem } from '../startup-plan.js';
import { withLastTeamVaultForgotten, withTeamVaultHidden, withTeamVaultShown } from '../hidden-team-vaults.js';

const WORK = '/v/Work.conduit';
const HOME = '/v/Home.conduit';

function setup(opts: { lockFails?: boolean; trustFails?: boolean; open?: Record<string, { kind: 'personal' | 'team'; path: string | null }> } = {}) {
  const calls: string[] = [];
  const open = opts.open ?? { L1: { kind: 'personal' as const, path: WORK }, 'tv-1': { kind: 'team' as const, path: null } };
  const startup: { list: StartupItem[] | null } = {
    list: [
      { kind: 'personal', path: WORK, lineageId: 'L1' },
      { kind: 'personal', path: HOME, lineageId: 'L2' },
      { kind: 'team', teamVaultId: 'tv-1' },
    ],
  };
  const deps: RemoveFromListDeps = {
    open: (id) => open[id] ?? null,
    lock: async (id) => {
      calls.push(`lock:${id}`);
      if (opts.lockFails) throw new Error('lock failed');
      return true;
    },
    stopOpeningAtStart: (item) => {
      calls.push(`startup:${item.kind === 'team' ? item.teamVaultId : item.path}`);
      startup.list = withStartupRemoved(startup.list, item) as StartupItem[];
    },
    forgetLastTeamVault: (id) => void calls.push(`last-team:${id}`),
    removeRecent: async (p) => {
      calls.push(`recent:${p}`);
      return [];
    },
    hideTeamVault: (id) => {
      calls.push(`hide:${id}`);
      return [id];
    },
    endTeamTrust: (id) => {
      calls.push(`trust-ends:${id}`);
      if (opts.trustFails) throw new Error('settings not written');
    },
  };
  return { deps, calls, startup };
}

describe('closeVault', () => {
  it('locks a personal vault by its id, then stops it opening at start; the others still open', async () => {
    const { deps, calls, startup } = setup();
    expect(await closeVault(deps, 'L1')).toBe(true);
    expect(calls).toEqual(['lock:L1', `startup:${WORK}`]);
    expect(startup.list?.map((v) => (v.kind === 'personal' ? v.path : v.teamVaultId))).toEqual([HOME, 'tv-1']);
  });

  it('a team vault locks, stops opening at start and is no longer the last team vault used', async () => {
    const { deps, calls } = setup();
    expect(await closeVault(deps, 'tv-1')).toBe(true);
    expect(calls).toEqual(['lock:tv-1', 'startup:tv-1', 'last-team:tv-1']);
  });

  it('leaves the start settings alone when the lock fails, so a vault still open keeps its place', async () => {
    const { deps, calls, startup } = setup({ lockFails: true });
    await expect(closeVault(deps, 'L1')).rejects.toThrow('lock failed');
    expect(calls).toEqual(['lock:L1']);
    expect(startup.list).toHaveLength(3);
  });

  it('does nothing for a vault that is not open', async () => {
    const { deps, calls } = setup();
    expect(await closeVault(deps, 'nope')).toBe(false);
    expect(calls).toEqual([]);
  });

  it('after the last open vault closes, a start no longer opens it', async () => {
    const { deps, startup } = setup({ open: { L1: { kind: 'personal', path: WORK } } });
    startup.list = [{ kind: 'personal', path: WORK, lineageId: 'L1' }];
    await closeVault(deps, 'L1');
    expect(startup.list).toEqual([]);
    expect(parseStartupVaults(startup.list)).toEqual([]);
  });
});

describe('removeFromList', () => {
  it('an open personal vault closes first, then leaves the recent list; the file is not touched', async () => {
    const { deps, calls } = setup();
    const res = await removeFromList(deps, { vaultId: 'L1', path: WORK, teamVaultId: null });
    expect(calls).toEqual(['lock:L1', `startup:${WORK}`, `recent:${WORK}`]);
    expect(res).toEqual({ recentVaults: [], hiddenTeamVaults: null });
  });

  it('a locked personal row only leaves the recent list', async () => {
    const { deps, calls } = setup();
    await removeFromList(deps, { vaultId: null, path: HOME, teamVaultId: null });
    expect(calls).toEqual([`recent:${HOME}`]);
  });

  it('a team vault closes if open, stops opening at start, is no longer trusted and is hidden on this computer', async () => {
    const { deps, calls } = setup();
    const res = await removeFromList(deps, { vaultId: 'tv-1', path: null, teamVaultId: 'tv-1' });
    expect(calls).toEqual(['lock:tv-1', 'startup:tv-1', 'last-team:tv-1', 'startup:tv-1', 'last-team:tv-1', 'trust-ends:tv-1', 'hide:tv-1']);
    expect(res).toEqual({ recentVaults: null, hiddenTeamVaults: ['tv-1'] });
  });

  it('a team vault whose trust cannot be cleared stays on the list and the removal fails', async () => {
    const { deps, calls } = setup({ trustFails: true });
    await expect(removeFromList(deps, { vaultId: null, path: null, teamVaultId: 'tv-9' })).rejects.toThrow('settings not written');
    expect(calls).not.toContain('hide:tv-9');
  });

  it('a locked team row is hidden without a lock', async () => {
    const { deps, calls } = setup();
    await removeFromList(deps, { vaultId: null, path: null, teamVaultId: 'tv-9' });
    expect(calls).not.toContain('lock:tv-9');
    expect(calls).toContain('hide:tv-9');
  });

  it('needs a file or a team vault', async () => {
    const { deps } = setup();
    await expect(removeFromList(deps, { vaultId: null, path: null, teamVaultId: null })).rejects.toThrow('Choose a vault file.');
  });

  it('reads the request from IPC arguments', () => {
    expect(parseRemoveRequest({ vaultId: 'L1', path: WORK, teamVaultId: 5 })).toEqual({ vaultId: 'L1', path: WORK, teamVaultId: null });
    expect(parseRemoveRequest(null)).toEqual({ vaultId: null, path: null, teamVaultId: null });
  });
});

describe('revealVaultFile', () => {
  it('shows a file Conduit lists, and refuses any other path', () => {
    const show = vi.fn();
    const deps = { isKnownFile: (p: string) => p === WORK, show };
    revealVaultFile(deps, { path: WORK });
    expect(show).toHaveBeenCalledWith(WORK);
    expect(() => revealVaultFile(deps, { path: '/etc/passwd' })).toThrow('Conduit does not know this vault file.');
    expect(() => revealVaultFile(deps, {})).toThrow('Choose a vault file.');
    expect(show).toHaveBeenCalledTimes(1);
  });
});

describe('hidden team vaults and the last team vault rule', () => {
  const base = { hidden_team_vaults: undefined as string[] | undefined, last_vault_type: 'team' as 'team' | 'personal' | null, last_team_vault_id: 'tv-1' as string | null };

  it('hides once, shows again when opened', () => {
    const hidden = withTeamVaultHidden(base, 'tv-1');
    expect(hidden.hidden_team_vaults).toEqual(['tv-1']);
    expect(withTeamVaultHidden(hidden, 'tv-1')).toBe(hidden);
    expect(withTeamVaultShown(hidden, 'tv-1').hidden_team_vaults).toEqual([]);
    expect(withTeamVaultShown(base, 'tv-1')).toBe(base);
  });

  it('forgets the last team vault only when it is that vault', () => {
    expect(withLastTeamVaultForgotten(base, 'tv-1')).toMatchObject({ last_vault_type: null, last_team_vault_id: null });
    expect(withLastTeamVaultForgotten(base, 'tv-2')).toBe(base);
  });
});
