// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scheduledRunsAllowed, type PlanFacts } from '../scheduled-plan-gate.js';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const pro = { is_team_member: false, tier: { features: { scheduled_chats_enabled: true } } };
const free = { is_team_member: false, tier: { features: { scheduled_chats_enabled: false } } };

function facts(over: Partial<PlanFacts> = {}): PlanFacts {
  return { signedIn: true, server: { kind: 'unconfirmed' }, profile: null, settings: {}, nowMs: NOW, ...over };
}

const cached = (features: unknown, at: number) => ({ cached_tier_capabilities: features, cached_tier_timestamp: new Date(at).toISOString() });

describe('whether scheduled runs may start on this plan', () => {
  it("follows the server's answer when it gave one, whatever the app last read", () => {
    expect(scheduledRunsAllowed(facts({ server: { kind: 'answered', allowed: true }, profile: free }))).toBe(true);
    expect(scheduledRunsAllowed(facts({ server: { kind: 'answered', allowed: false }, profile: pro }))).toBe(false);
  });

  it('refuses in local mode or signed out, even with a stale paid copy', () => {
    const settings = cached({ scheduled_chats_enabled: true }, NOW);
    expect(scheduledRunsAllowed(facts({ signedIn: false, server: { kind: 'answered', allowed: true }, profile: pro, settings }))).toBe(false);
  });

  it("without the server, the signed-in profile's plan decides", () => {
    expect(scheduledRunsAllowed(facts({ profile: pro }))).toBe(true);
    expect(scheduledRunsAllowed(facts({ profile: free }))).toBe(false);
    expect(scheduledRunsAllowed(facts({ profile: { is_team_member: true, tier: { features: {} } } }))).toBe(true);
    expect(scheduledRunsAllowed(facts({ profile: { is_team_member: false, tier: null } }))).toBe(false);
    expect(scheduledRunsAllowed(facts({ profile: { is_team_member: false, tier: { features: null } } }))).toBe(false);
    expect(scheduledRunsAllowed(facts({ profile: { is_team_member: false, tier: { features: 'scheduled_chats_enabled' } } }))).toBe(false);
    expect(scheduledRunsAllowed(facts({ profile: { is_team_member: false, tier: { features: { scheduled_chats_enabled: 'yes' } } } }))).toBe(false);
  });

  it('without the server or a profile, a cached plan copy decides only while it is at most 7 days old and not from the future', () => {
    const on = { scheduled_chats_enabled: true };
    expect(scheduledRunsAllowed(facts({ settings: cached(on, NOW - 6 * DAY) }))).toBe(true);
    expect(scheduledRunsAllowed(facts({ settings: cached(on, NOW - 8 * DAY) }))).toBe(false);
    expect(scheduledRunsAllowed(facts({ settings: cached(on, NOW + DAY) }))).toBe(false);
    expect(scheduledRunsAllowed(facts({ settings: cached({ scheduled_chats_enabled: false }, NOW) }))).toBe(false);
    expect(scheduledRunsAllowed(facts())).toBe(false);
  });

  it('a cached copy of a team member allows runs', () => {
    expect(scheduledRunsAllowed(facts({ settings: cached({ is_team_member: true }, NOW) }))).toBe(true);
  });
});
