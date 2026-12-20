// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAN_CHECK_TIMEOUT_MS, planCheck, type PlanCheckDeps } from '../plan-check.js';

const free = { is_team_member: false, tier: { features: { scheduled_chats_enabled: false } } };
const pro = { is_team_member: false, tier: { features: { scheduled_chats_enabled: true } } };

function deps(over: Partial<PlanCheckDeps> = {}): PlanCheckDeps & { calls: number; asked: unknown[] } {
  const d = {
    calls: 0,
    auth: () => ({ user: { id: 'u1' }, profile: free, authMode: 'authenticated' as const }),
    asked: [] as unknown[],
    rpc: async (fn: string, args: unknown) => {
      d.calls++;
      d.asked.push([fn, args]);
      return { data: { allowed: true }, error: null };
    },
    settings: () => ({}),
    now: () => Date.now(),
    ...over,
  };
  return d;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('asking whether scheduled runs may start', () => {
  it("the server's answer decides over the profile the app last read", async () => {
    const asking = deps();
    expect(await planCheck(asking).runsAllowed()).toBe(true);
    expect(asking.asked).toEqual([['scheduled_runs_allowed', {}]]);
    const refused = deps({ auth: () => ({ user: { id: 'u1' }, profile: pro, authMode: 'authenticated' }), rpc: async () => ({ data: { allowed: false }, error: null }) });
    expect(await planCheck(refused).runsAllowed()).toBe(false);
  });

  it('does not ask the server in local mode or signed out, and refuses', async () => {
    const local = deps({ auth: () => ({ user: null, profile: null, authMode: 'local' }) });
    expect(await planCheck(local).runsAllowed()).toBe(false);
    expect(local.calls).toBe(0);
    const kept = deps({ auth: () => ({ user: { id: 'u1' }, profile: pro, authMode: 'local' }) });
    expect(await planCheck(kept).runsAllowed()).toBe(false);
    expect(kept.calls).toBe(0);
    const signedOut = deps({ auth: () => ({ user: null, profile: null }) });
    expect(await planCheck(signedOut).runsAllowed()).toBe(false);
    expect(signedOut.calls).toBe(0);
  });

  it('a server error, a malformed answer or a thrown call falls back to the profile', async () => {
    const withPro = { auth: () => ({ user: { id: 'u1' }, profile: pro, authMode: 'cached' as const }) };
    expect(await planCheck(deps({ ...withPro, rpc: async () => ({ data: null, error: { code: '500' } }) })).runsAllowed()).toBe(true);
    expect(await planCheck(deps({ ...withPro, rpc: async () => ({ data: { allowed: false }, error: { code: '500' } }) })).runsAllowed()).toBe(true);
    expect(await planCheck(deps({ ...withPro, rpc: async () => ({ data: 'allowed', error: null }) })).runsAllowed()).toBe(true);
    expect(await planCheck(deps({ ...withPro, rpc: async () => ({ data: { allowed: 'yes' }, error: null }) })).runsAllowed()).toBe(true);
    expect(await planCheck(deps({ ...withPro, rpc: async () => Promise.reject(new Error('offline')) })).runsAllowed()).toBe(true);
    expect(await planCheck(deps({ rpc: async () => ({ data: null, error: { code: '500' } }) })).runsAllowed()).toBe(false);
    expect(await planCheck(deps({ ...withPro, rpc: async () => ({ data: undefined, error: null }) })).runsAllowed()).toBe(true);
  });

  it('logs a check the server did not answer with its code or error name only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await planCheck(deps({ rpc: async () => ({ data: null, error: { code: '500' } }) })).runsAllowed();
    await planCheck(deps({ rpc: async () => Promise.reject(new TypeError('secret detail')) })).runsAllowed();
    await planCheck(deps({ rpc: async () => Promise.reject('secret detail') })).runsAllowed();
    expect(warn.mock.calls).toEqual([
      ['[scheduled] the plan check was not answered; the last plan read decides', { code: '500' }],
      ['[scheduled] the plan check failed; the last plan read decides', { name: 'TypeError' }],
      ['[scheduled] the plan check failed; the last plan read decides', { name: 'Error' }],
    ]);
    warn.mockRestore();
  });

  it('leaves no timer behind once the server answers or fails', async () => {
    await planCheck(deps()).runsAllowed();
    await planCheck(deps({ rpc: async () => Promise.reject(new Error('offline')) })).runsAllowed();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a server that does not answer in time falls back to the profile', async () => {
    const d = deps({ auth: () => ({ user: { id: 'u1' }, profile: pro, authMode: 'authenticated' }), rpc: () => new Promise(() => {}) });
    const answer = planCheck(d).runsAllowed();
    await vi.advanceTimersByTimeAsync(PLAN_CHECK_TIMEOUT_MS);
    expect(await answer).toBe(true);
  });
});
