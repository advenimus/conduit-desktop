// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { NOT_PERSONAL_MESSAGE, personalTarget, personalVaultOf, unlockedPersonalTarget } from '../personal-target.js';
import { NO_VAULT_NAMED_MESSAGE } from '../named-vault.js';
import { VAULT_NOT_OPEN_MESSAGE } from '../manual-session.js';

function vault(unlocked = true) {
  return { isUnlocked: () => unlocked };
}

function twoPersonalAndATeam() {
  const work = vault();
  const home = vault(false);
  const openVaults = new OpenVaultRegistry<object>();
  openVaults.open({ id: 'lin-work', kind: 'personal', vault: work });
  openVaults.open({ id: 'lin-home', kind: 'personal', vault: home });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: vault() });
  const held = [
    { lineageId: 'lin-work', vault: work, path: '/v/Work.conduit' },
    { lineageId: 'lin-home', vault: home, path: '/v/Home.conduit' },
  ];
  return { work, home, state: { openVaults, appSync: { heldVaults: () => held } } };
}

describe('the personal vault a call names', () => {
  it('is the open vault of that lineage id, with its file, whichever vault is in front', () => {
    const { work, home, state } = twoPersonalAndATeam();
    state.openVaults.activate('lin-home');
    expect(personalTarget(state, { vaultId: 'lin-work' })).toEqual({ lineageId: 'lin-work', vault: work, path: '/v/Work.conduit' });
    expect(personalVaultOf(state, 'lin-home').vault).toBe(home);
  });

  it.each([undefined, {}, { vaultId: '' }, { vaultId: 7 }, null])('is refused when the call names none (%o)', (args) => {
    expect(() => personalTarget(twoPersonalAndATeam().state, args)).toThrow(NO_VAULT_NAMED_MESSAGE);
  });

  it('is refused for a team vault and for a vault that is not open', () => {
    const { state } = twoPersonalAndATeam();
    expect(() => personalTarget(state, { vaultId: 'tv-clinic' })).toThrow('This is a team vault. Open a personal vault for this.');
    expect(NOT_PERSONAL_MESSAGE).toBe('This is a team vault. Open a personal vault for this.');
    expect(() => personalTarget(state, { vaultId: 'lin-gone' })).toThrow(VAULT_NOT_OPEN_MESSAGE);
  });

  it('must be unlocked when the call needs its key', () => {
    const { state } = twoPersonalAndATeam();
    expect(unlockedPersonalTarget(state, { vaultId: 'lin-work' }, 'rename').lineageId).toBe('lin-work');
    expect(() => unlockedPersonalTarget(state, { vaultId: 'lin-home' }, 'rename')).toThrow('Vault must be unlocked to rename');
  });
});
