// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TrustRecord } from '../../../ipc/vault-trust-rules.js';
import { hostUnlockState, type HostStateFacts } from '../host-state.js';

const personal = (vaultId: string, path: string | null): TrustRecord => ({ vaultId, kind: 'personal', path, grantedAt: 1, accountId: 'u1', usedAt: null });
const team = (vaultId: string): TrustRecord => ({ vaultId, kind: 'team', path: null, grantedAt: 1, accountId: 'u1', usedAt: null });

function facts(over: Partial<HostStateFacts> & { open?: string[] } = {}): HostStateFacts {
  const open = new Set(over.open ?? []);
  return {
    records: [personal('lin-work', '/vaults/Work.conduit'), personal('lin-home', '/vaults/Home.conduit')],
    fileExists: () => true,
    isOpen: (id) => open.has(id),
    teamTrustAllowed: () => true,
    teamVaultName: () => null,
    ...over,
  };
}

describe('what the host tells a paired phone about its vaults', () => {
  it('needs an unlock after a restart, naming every trusted vault still locked, until someone unlocks them', () => {
    expect(hostUnlockState(facts())).toEqual({
      needsUnlock: true,
      lockedVaults: [{ id: 'lin-work', name: 'Work' }, { id: 'lin-home', name: 'Home' }],
    });
    expect(hostUnlockState(facts({ open: ['lin-work'] }))).toEqual({ needsUnlock: true, lockedVaults: [{ id: 'lin-home', name: 'Home' }] });
    expect(hostUnlockState(facts({ open: ['lin-work', 'lin-home'] }))).toEqual({ needsUnlock: false, lockedVaults: [] });
  });

  it('needs no unlock when no vault is trusted here', () => {
    expect(hostUnlockState(facts({ records: [] }))).toEqual({ needsUnlock: false, lockedVaults: [] });
  });

  it('leaves out a trusted vault whose file is not on this computer, since no one can unlock it here', () => {
    const state = hostUnlockState(facts({ fileExists: (p) => p !== '/vaults/Home.conduit' }));
    expect(state).toEqual({ needsUnlock: true, lockedVaults: [{ id: 'lin-work', name: 'Work' }] });
    expect(hostUnlockState(facts({ records: [personal('lin-x', null)] }))).toEqual({ needsUnlock: false, lockedVaults: [] });
  });

  it('counts a locked trusted team vault only while its team admin allows trust, by its name when known', () => {
    const records = [team('tv-clinic'), team('tv-lab')];
    const names: Record<string, string> = { 'tv-clinic': 'Clinic' };
    const state = hostUnlockState(facts({ records, teamVaultName: (id) => names[id] ?? null }));
    expect(state.lockedVaults).toEqual([{ id: 'tv-clinic', name: 'Clinic' }, { id: 'tv-lab', name: 'Team vault' }]);
    const notAllowed = hostUnlockState(facts({ records, teamTrustAllowed: (id) => id !== 'tv-lab' }));
    expect(notAllowed).toEqual({ needsUnlock: true, lockedVaults: [{ id: 'tv-clinic', name: 'Team vault' }] });
    expect(hostUnlockState(facts({ records, teamTrustAllowed: () => false }))).toEqual({ needsUnlock: false, lockedVaults: [] });
  });

  it('never asks whether a team vault file exists, nor whether a personal vault is allowed by a team', () => {
    const asked: string[] = [];
    hostUnlockState(
      facts({
        records: [team('tv-clinic'), personal('lin-work', '/vaults/Work.conduit')],
        fileExists: (p) => (asked.push(`file:${p}`), true),
        teamTrustAllowed: (id) => (asked.push(`team:${id}`), true),
      }),
    );
    expect(asked).toEqual(['team:tv-clinic', 'file:/vaults/Work.conduit']);
  });
});
