// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { planAwayLock, type TrustPolicy } from '../trusted-stay-open.js';
import type { TrustRecord } from '../vault-trust-rules.js';

const P = (vaultId: string) => ({ kind: 'personal' as const, vaultId });
const T = (vaultId: string) => ({ kind: 'team' as const, vaultId });
const trusted = (vaultId: string, kind: 'personal' | 'team' = 'personal'): TrustRecord => ({
  vaultId,
  kind,
  path: kind === 'personal' ? `/vaults/${vaultId}.conduit` : null,
  grantedAt: 1,
  accountId: null,
  usedAt: null,
});

function policy(records: TrustRecord[], teamAllowed: string[] = []): TrustPolicy {
  return { records, teamTrustAllowed: (id) => teamAllowed.includes(id) };
}

describe('which vaults lock when the user steps away', () => {
  it('a trusted personal vault stays open and an untrusted one locks', () => {
    expect(planAwayLock([P('a'), P('b')], policy([trusted('b')]))).toEqual({ lock: [P('a')], keep: [P('b')] });
  });

  it('a trusted team vault stays open only while its team admin allows agent trust', () => {
    const open = [T('tv-1'), T('tv-2')];
    const records = [trusted('tv-1', 'team'), trusted('tv-2', 'team')];
    expect(planAwayLock(open, policy(records, ['tv-2']))).toEqual({ lock: [T('tv-1')], keep: [T('tv-2')] });
  });

  it('trust given to a personal vault never keeps a team vault with the same id open', () => {
    expect(planAwayLock([T('same')], policy([trusted('same')], ['same']))).toEqual({ lock: [T('same')], keep: [] });
    expect(planAwayLock([P('same')], policy([trusted('same', 'team')], ['same']))).toEqual({ lock: [P('same')], keep: [] });
  });

  it('with nothing trusted every open vault locks, in the order opened', () => {
    expect(planAwayLock([P('a'), T('tv-1'), P('b')], policy([]))).toEqual({ lock: [P('a'), T('tv-1'), P('b')], keep: [] });
  });
});
