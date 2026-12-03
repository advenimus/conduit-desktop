// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseTeamTrustSnapshot, TeamTrustPolicy, teamTrustToEnd } from '../team-trust-policy.js';
import type { TrustRecord } from '../vault-trust-rules.js';

const teams = (...rows: [string, unknown][]) => rows.map(([id, allowed]) => ({ id, agent_trust_allowed: allowed }));
const vaults = (...rows: [string, string][]) => rows.map(([id, team_id]) => ({ id, team_id }));

describe("a team vault's agent trust answer", () => {
  it("follows its team's setting: allowed when the admin turned it on, blocked when off", () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', parseTeamTrustSnapshot(teams(['acme', true], ['beta', false]), vaults(['tv-a', 'acme'], ['tv-b', 'beta'])));
    expect(policy.answer('me', 'tv-a')).toBe('allowed');
    expect(policy.answer('me', 'tv-b')).toBe('blocked');
  });
});

describe('when the app has no answer for a team vault', () => {
  const snapshot = () => parseTeamTrustSnapshot(teams(['acme', true]), vaults(['tv-a', 'acme'], ['tv-x', 'gone']));

  it('before the team rows were read, every team vault is unknown and not allowed', () => {
    const policy = new TeamTrustPolicy();
    expect(policy.answer('me', 'tv-a')).toBe('unknown');
    expect(policy.allowed('me', 'tv-a')).toBe(false);
  });

  it('rows read for another account, or for nobody signed in, answer nothing', () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', snapshot());
    expect(policy.answer('someone-else', 'tv-a')).toBe('unknown');
    expect(policy.answer(null, 'tv-a')).toBe('unknown');
    expect(policy.allowed('me', 'tv-a')).toBe(true);
    expect(policy.allowed('someone-else', 'tv-a')).toBe(false);
  });

  it('a vault the rows do not list, or whose team they do not list, is unknown', () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', snapshot());
    expect(policy.answer('me', 'tv-unlisted')).toBe('unknown');
    expect(policy.answer('me', 'tv-x')).toBe('unknown');
  });

  it('names no allowed vault and no team before the rows are read, or for another account or nobody', () => {
    const policy = new TeamTrustPolicy();
    expect(policy.allowedVaultIds('me')).toEqual([]);
    expect(policy.teamIdOf('me', 'tv-a')).toBeNull();
    policy.set('me', snapshot());
    expect(policy.allowedVaultIds('me')).toEqual(['tv-a']);
    expect(policy.teamIdOf('me', 'tv-a')).toBe('acme');
    expect(policy.teamIdOf('me', 'tv-unlisted')).toBeNull();
    for (const account of ['someone-else', null]) {
      expect(policy.allowedVaultIds(account)).toEqual([]);
      expect(policy.teamIdOf(account, 'tv-a')).toBeNull();
    }
  });

  it('clearing forgets the answer', () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', snapshot());
    policy.clear();
    expect(policy.answer('me', 'tv-a')).toBe('unknown');
  });
});

describe('which trusted vaults a blocked team ends', () => {
  const record = (vaultId: string, kind: 'personal' | 'team'): TrustRecord => ({ vaultId, kind, path: kind === 'personal' ? `/v/${vaultId}.conduit` : null, grantedAt: 1, accountId: null, usedAt: null });

  it("every trusted vault of a team whose admin turned agent trust off, and only those", () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', parseTeamTrustSnapshot(teams(['acme', false], ['beta', true]), vaults(['tv-a1', 'acme'], ['tv-a2', 'acme'], ['tv-b', 'beta'])));
    const records = [record('tv-a1', 'team'), record('tv-b', 'team'), record('tv-a2', 'team'), record('tv-unlisted', 'team')];
    expect(teamTrustToEnd(records, policy, 'me').map((r) => r.vaultId)).toEqual(['tv-a1', 'tv-a2']);
  });

  it('a personal vault never ends here, even with the id of a blocked team vault', () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', parseTeamTrustSnapshot(teams(['acme', false]), vaults(['same', 'acme'])));
    expect(teamTrustToEnd([record('same', 'personal')], policy, 'me')).toEqual([]);
  });

  it('nothing ends while the answer is unknown: before the rows are read, or for another account', () => {
    const policy = new TeamTrustPolicy();
    const records = [record('tv-a1', 'team')];
    expect(teamTrustToEnd(records, policy, 'me')).toEqual([]);
    policy.set('me', parseTeamTrustSnapshot(teams(['acme', false]), vaults(['tv-a1', 'acme'])));
    expect(teamTrustToEnd(records, policy, 'other')).toEqual([]);
    expect(teamTrustToEnd(records, policy, 'me')).toEqual(records);
  });
});

describe('reading the team rows the server sent', () => {
  it('only a literal true allows; null (a team older than the setting), false or anything else blocks', () => {
    const policy = new TeamTrustPolicy();
    const rows = teams(['t-true', true], ['t-null', null], ['t-false', false], ['t-string', 'true'], ['t-one', 1]);
    const vs = vaults(['v-true', 't-true'], ['v-null', 't-null'], ['v-false', 't-false'], ['v-string', 't-string'], ['v-one', 't-one']);
    policy.set('me', parseTeamTrustSnapshot(rows, vs));
    expect(['v-true', 'v-null', 'v-false', 'v-string', 'v-one'].map((v) => policy.answer('me', v))).toEqual(['allowed', 'blocked', 'blocked', 'blocked', 'blocked']);
  });

  it('rows that are not lists, or rows without string ids, are left out', () => {
    const policy = new TeamTrustPolicy();
    policy.set('me', parseTeamTrustSnapshot(null, { id: 'v' }));
    expect(policy.answer('me', 'v')).toBe('unknown');
    const badTeams = [null, 'acme', { id: 7, agent_trust_allowed: true }, { id: '', agent_trust_allowed: true }, { agent_trust_allowed: true }];
    const badVaults = [null, { id: 'v1' }, { id: 'v2', team_id: 3 }, { id: '', team_id: 'acme' }, { id: 'v3', team_id: '' }, 5];
    const snap = parseTeamTrustSnapshot(badTeams, badVaults);
    expect([...snap.teams.keys()]).toEqual([]);
    expect([...snap.vaultTeams.keys()]).toEqual([]);
  });
});
