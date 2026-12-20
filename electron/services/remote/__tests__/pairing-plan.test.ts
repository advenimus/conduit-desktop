// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { PlanCheckDeps } from '../../auth/plan-feature-check.js';
import { pairingPlanCheck } from '../pairing-plan.js';

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2026-12-03T12:00:00Z');
const free = { is_team_member: false, tier: { features: { pairing_enabled: false, scheduled_chats_enabled: true } } };
const pro = { is_team_member: false, tier: { features: { pairing_enabled: true } } };

function deps(over: Partial<PlanCheckDeps> = {}) {
  const asked: unknown[] = [];
  const d: PlanCheckDeps = {
    auth: () => ({ user: { id: 'u1' }, profile: free, authMode: 'authenticated' }),
    rpc: async (fn, args) => {
      asked.push([fn, args]);
      return { data: { allowed: true }, error: null };
    },
    settings: () => ({}),
    now: () => NOW,
    ...over,
  };
  return { d, asked };
}

describe("asking whether the account's plan includes pairing", () => {
  it("asks the server with an empty call, and the server's answer decides", async () => {
    const t = deps();
    expect(await pairingPlanCheck(t.d).allowed()).toBe(true);
    expect(t.asked).toEqual([['pairing_allowed', {}]]);
    const refused = deps({ auth: () => ({ user: { id: 'u1' }, profile: pro }), rpc: async () => ({ data: { allowed: false }, error: null }) });
    expect(await pairingPlanCheck(refused.d).allowed()).toBe(false);
  });

  it("reads the pairing key of the plan last read when the server cannot answer, not another paid feature's", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const offline = { rpc: async () => ({ data: null, error: { code: '503' } }) };
    expect(await pairingPlanCheck(deps({ ...offline }).d).allowed()).toBe(false);
    expect(await pairingPlanCheck(deps({ ...offline, auth: () => ({ user: { id: 'u1' }, profile: pro }) }).d).allowed()).toBe(true);
    const cached = (features: Record<string, unknown>, at: number) => () => ({ cached_tier_capabilities: features, cached_tier_timestamp: new Date(at).toISOString() });
    const noProfile = { auth: () => ({ user: { id: 'u1' }, profile: null }) };
    expect(await pairingPlanCheck(deps({ ...offline, ...noProfile, settings: cached({ pairing_enabled: true }, NOW - DAY) }).d).allowed()).toBe(true);
    expect(await pairingPlanCheck(deps({ ...offline, ...noProfile, settings: cached({ scheduled_chats_enabled: true }, NOW - DAY) }).d).allowed()).toBe(false);
    expect(await pairingPlanCheck(deps({ ...offline, ...noProfile, settings: cached({ pairing_enabled: true }, NOW - 8 * DAY) }).d).allowed()).toBe(false);
    expect(warn).toHaveBeenCalledWith('[remote] the plan check was not answered; the last plan read decides', { code: '503' });
    warn.mockRestore();
  });

  it('refuses in local mode and signed out without asking the server', async () => {
    const local = deps({ auth: () => ({ user: { id: 'u1' }, profile: pro, authMode: 'local' }) });
    expect(await pairingPlanCheck(local.d).allowed()).toBe(false);
    expect(local.asked).toEqual([]);
  });
});
