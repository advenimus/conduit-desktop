// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTeamTrust, startTeamTrustWatch, TEAM_TRUST_CHECK_EVERY_MS } from '../team-trust.js';

interface World {
  account: string | null;
  rows: { teams: unknown; vaults: unknown };
  fail: boolean;
  reads: number;
}

let w: World;

const rowsWith = (allowed: boolean) => ({
  teams: [{ id: 'acme', agent_trust_allowed: allowed }],
  vaults: [{ id: 'tv-1', team_id: 'acme' }, { id: 'tv-2', team_id: 'acme' }],
});

function trust() {
  return createTeamTrust({
    account: () => w.account,
    readRows: async () => {
      w.reads++;
      if (w.fail) throw new Error('offline');
      return w.rows;
    },
  });
}

beforeEach(() => {
  w = { account: 'me', rows: rowsWith(true), fail: false, reads: 0 };
});

describe("reading the team admin's agent trust setting", () => {
  it('nothing is allowed until the rows are read; then the answer follows them', async () => {
    const t = trust();
    expect(t.allowed('tv-1')).toBe(false);
    expect(await t.refresh()).toBe(true);
    expect(t.allowed('tv-1')).toBe(true);
    expect(t.allowedVaultIds()).toEqual(['tv-1', 'tv-2']);
    expect(t.teamIdOf('tv-2')).toBe('acme');
    w.rows = rowsWith(false);
    await t.refresh();
    expect(t.answer('tv-1')).toBe('blocked');
    expect(t.allowedVaultIds()).toEqual([]);
    const tv1 = { vaultId: 'tv-1', kind: 'team' as const, path: null, grantedAt: 1, accountId: null, usedAt: null };
    const home = { vaultId: 'home', kind: 'personal' as const, path: '/v/home.conduit', grantedAt: 1, accountId: null, usedAt: null };
    expect(t.lost([tv1, home])).toEqual([tv1]);
    w.account = 'other';
    expect(t.lost([tv1, home])).toEqual([]);
  });

  it('a failed read keeps the last answer and says it failed', async () => {
    const t = trust();
    await t.refresh();
    w.fail = true;
    expect(await t.refresh()).toBe(false);
    expect(t.allowed('tv-1')).toBe(true);
  });

  it('a check whose account cannot be read says it failed instead of throwing, and keeps the last answer', async () => {
    let broken = false;
    const t = createTeamTrust({
      account: () => {
        if (broken) throw new Error('no auth');
        return w.account;
      },
      readRows: async () => w.rows,
    });
    await t.refresh();
    broken = true;
    await expect(t.refresh()).resolves.toBe(false);
    broken = false;
    expect(t.allowed('tv-1')).toBe(true);
  });

  it('signing out forgets the answer, so signing in again as the same account reads it afresh', async () => {
    const t = trust();
    await t.refresh();
    w.account = null;
    expect(await t.refresh()).toBe(false);
    w.account = 'me';
    expect(t.answer('tv-1')).toBe('unknown');
  });

  it('logs only the kind of failure: of a read, of a listener, or of a thrown non-error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const t = trust();
      const heard: string[] = [];
      t.onRefreshed(() => heard.push('first'));
      expect(await t.refresh()).toBe(true);
      expect(error).not.toHaveBeenCalled();
      t.onRefreshed(() => {
        throw new TypeError('listener broke with secret-ish detail');
      });
      t.onRefreshed(() => heard.push('last'));
      expect(await t.refresh()).toBe(true);
      expect(heard).toEqual(['first', 'first', 'last']);
      expect(error).toHaveBeenCalledWith('[team-trust] a listener failed', { name: 'TypeError' });
      w.fail = true;
      await t.refresh();
      expect(warn).toHaveBeenCalledWith('[team-trust] reading the team agent trust setting failed', { name: 'Error' });
      const odd = createTeamTrust({
        account: () => 'me',
        readRows: () => Promise.reject('not an error'),
      });
      warn.mockClear();
      await odd.refresh();
      expect(warn).toHaveBeenCalledWith('[team-trust] reading the team agent trust setting failed', { name: 'Error' });
      expect(JSON.stringify([...warn.mock.calls, ...error.mock.calls])).not.toMatch(/secret-ish|offline|not an error/);
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('signed out, nothing is read and nothing is allowed', async () => {
    const t = trust();
    await t.refresh();
    w.account = null;
    expect(await t.refresh()).toBe(false);
    expect(w.reads).toBe(1);
    expect(t.answer('tv-1')).toBe('unknown');
    expect(t.teamIdOf('tv-1')).toBeNull();
  });

  it('rows read for one account never answer for the next one signed in', async () => {
    const t = trust();
    await t.refresh();
    w.account = 'someone-else';
    expect(t.allowed('tv-1')).toBe(false);
    expect(t.allowedVaultIds()).toEqual([]);
  });

  it('rows that arrive after the account changed are dropped', async () => {
    const t = createTeamTrust({
      account: () => w.account,
      readRows: async () => {
        w.account = 'someone-else';
        return rowsWith(true);
      },
    });
    expect(await t.refresh()).toBe(false);
    expect(t.answer('tv-1')).toBe('unknown');
  });

  it('a vault missing from rows read for this account is lost: the account left the team or was removed', async () => {
    const t = trust();
    const tv1 = { vaultId: 'tv-1', kind: 'team' as const, path: null, grantedAt: 1, accountId: null, usedAt: null };
    expect(t.lost([tv1])).toEqual([]);
    await t.refresh();
    expect(t.lost([tv1])).toEqual([]);
    w.rows = { teams: [], vaults: [] };
    expect(await t.refresh()).toBe(true);
    expect(t.answer('tv-1')).toBe('gone');
    expect(t.lost([tv1])).toEqual([tv1]);
  });

  it('a reply that is not a list of rows is a failed read: it keeps the last answer and tells no listener', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const t = trust();
      const heard = vi.fn();
      t.onRefreshed(heard);
      await t.refresh();
      for (const rows of [{ teams: null, vaults: [] }, { teams: [], vaults: null }]) {
        w.rows = rows;
        expect(await t.refresh()).toBe(false);
      }
      expect(t.answer('tv-1')).toBe('allowed');
      expect(heard).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('[team-trust] reading the team agent trust setting failed', { name: 'Error' });
    } finally {
      warn.mockRestore();
    }
  });

  it('a read that finishes after a later one started is dropped, so an older answer never replaces a newer one', async () => {
    const replies: ((rows: { teams: unknown; vaults: unknown }) => void)[] = [];
    const t = createTeamTrust({ account: () => w.account, readRows: () => new Promise((resolve) => replies.push(resolve)) });
    const heard = vi.fn();
    t.onRefreshed(heard);
    const older = t.refresh();
    const newer = t.refresh();
    replies[1](rowsWith(true));
    expect(await newer).toBe(true);
    replies[0]({ teams: [], vaults: [] });
    expect(await older).toBe(false);
    expect(t.answer('tv-1')).toBe('allowed');
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('tells its listeners after each read that worked, and only then', async () => {
    const t = trust();
    const heard = vi.fn();
    t.onRefreshed(heard);
    await t.refresh();
    w.fail = true;
    await t.refresh();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('checking the setting again on its own', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('checks at start, after each sign-in change, and every few minutes while a team vault is trusted or open', async () => {
    const refresh = vi.fn(async () => true);
    let needed = true;
    let accountChanged = (): void => undefined;
    const stop = startTeamTrustWatch({
      refresh,
      needed: () => needed,
      onAccountChange: (cb) => {
        accountChanged = cb;
      },
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    accountChanged();
    expect(refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(TEAM_TRUST_CHECK_EVERY_MS);
    expect(refresh).toHaveBeenCalledTimes(3);
    needed = false;
    await vi.advanceTimersByTimeAsync(TEAM_TRUST_CHECK_EVERY_MS);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    needed = true;
    accountChanged();
    await vi.advanceTimersByTimeAsync(TEAM_TRUST_CHECK_EVERY_MS * 3);
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(TEAM_TRUST_CHECK_EVERY_MS).toBe(5 * 60_000);
  });
});

describe('reading the team switch "Agents can save team memories" with agent trust', () => {
  const rowsOf = (memory: unknown, roles: unknown) => ({
    teams: [{ id: 'acme', agent_trust_allowed: false, agent_memory_allowed: memory }],
    vaults: [{ id: 'tv-1', team_id: 'acme' }, { id: 'tv-2', team_id: 'acme' }, { id: 'tv-3', team_id: 'acme' }],
    roles,
  });
  const ROLES = [{ team_vault_id: 'tv-1', role: 'editor' }, { team_vault_id: 'tv-2', role: 'admin' }, { team_vault_id: 'tv-3', role: 'viewer' }];
  const answers = (t: ReturnType<typeof trust>) => ['tv-1', 'tv-2', 'tv-3', 'tv-x'].map((id) => t.agentMemory(id));

  it('until it is read, agent saves to every team vault are not allowed', () => {
    w.rows = rowsOf(true, ROLES);
    expect(answers(trust())).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
  });

  it('is read in the same read as agent trust: editors and admins may, viewers may not', async () => {
    w.rows = rowsOf(true, ROLES);
    const t = trust();
    await t.refresh();
    expect(w.reads).toBe(1);
    expect(t.answer('tv-1')).toBe('blocked');
    expect(answers(t)).toEqual(['allowed', 'allowed', 'read_only', 'unknown']);
  });

  it('off for the whole team when the admin turned it off; a team older than the switch (null) is on', async () => {
    w.rows = rowsOf(false, ROLES);
    const t = trust();
    await t.refresh();
    expect(answers(t)).toEqual(['off', 'off', 'read_only', 'unknown']);
    w.rows = rowsOf(null, ROLES);
    await t.refresh();
    expect(answers(t)).toEqual(['allowed', 'allowed', 'read_only', 'unknown']);
  });

  it('a value that is not true, false or null, or roles that were not read, give no answer', async () => {
    for (const [memory, roles] of [['yes', ROLES], [undefined, ROLES], [true, null], [true, undefined]] as const) {
      w.rows = rowsOf(memory, roles);
      const t = trust();
      await t.refresh();
      expect([t.agentMemory('tv-1'), t.agentMemory('tv-2')]).toEqual(['unknown', 'unknown']);
    }
  });

  it('a vault the account has no role in is not one its agents save to; an unknown role neither', async () => {
    w.rows = rowsOf(true, [{ team_vault_id: 'tv-1', role: 'owner' }, null, { team_vault_id: 'tv-2' }]);
    const t = trust();
    await t.refresh();
    expect(answers(t)).toEqual(['read_only', 'read_only', 'read_only', 'unknown']);
  });

  it('a failed read keeps the last answer; another account gets none', async () => {
    w.rows = rowsOf(true, ROLES);
    const t = trust();
    await t.refresh();
    w.fail = true;
    expect(await t.refresh()).toBe(false);
    expect(t.agentMemory('tv-1')).toBe('allowed');
    w.account = 'someone-else';
    expect(t.agentMemory('tv-1')).toBe('unknown');
  });
});
