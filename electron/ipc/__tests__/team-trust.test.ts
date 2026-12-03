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
    const tv1 = { vaultId: 'tv-1', kind: 'team' as const, path: null, grantedAt: 1 };
    const home = { vaultId: 'home', kind: 'personal' as const, path: '/v/home.conduit', grantedAt: 1 };
    expect(t.blocked([tv1, home])).toEqual([tv1]);
    w.account = 'other';
    expect(t.blocked([tv1, home])).toEqual([]);
  });

  it('a failed read keeps the last answer and says it failed', async () => {
    const t = trust();
    await t.refresh();
    w.fail = true;
    expect(await t.refresh()).toBe(false);
    expect(t.allowed('tv-1')).toBe(true);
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
    needed = true;
    await vi.advanceTimersByTimeAsync(TEAM_TRUST_CHECK_EVERY_MS * 3);
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(TEAM_TRUST_CHECK_EVERY_MS).toBe(5 * 60_000);
  });
});
