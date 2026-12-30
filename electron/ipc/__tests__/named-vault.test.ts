// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { NO_VAULT_NAMED_MESSAGE, listedVault, logVaultAudit, namedVault, vaultFor } from '../named-vault.js';
import { VAULT_NOT_OPEN_MESSAGE } from '../manual-session.js';

function vault(name: string, unlocked = true) {
  return { name, isUnlocked: () => unlocked };
}

function twoVaults() {
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vault>>();
  const personal = vault('personal');
  const team = vault('team');
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: personal });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: team, teamId: 'team-1' });
  const front = vault('front');
  return { openVaults, personal, team, front, getActiveVault: () => front };
}

describe('namedVault', () => {
  it('finds the open vault by its id, not the vault in front', () => {
    const state = twoVaults();
    expect(state.openVaults.activeId()).toBe('tv-clinic');

    const target = namedVault(state, 'lin-A');

    expect(target).toEqual({ id: 'lin-A', kind: 'personal', teamId: null, vault: state.personal });
  });

  it('carries a team vault’s team', () => {
    const target = namedVault(twoVaults(), 'tv-clinic');

    expect(target).toEqual({ id: 'tv-clinic', kind: 'team', teamId: 'team-1', vault: expect.objectContaining({ name: 'team' }) });
  });

  it.each([null, '', 42, {}])('refuses a call that names no vault (%s)', (id) => {
    expect(() => namedVault(twoVaults(), id)).toThrow('Open a vault first.');
  });

  it('refuses a vault that is not open', () => {
    expect(() => namedVault(twoVaults(), 'lin-B')).toThrow(VAULT_NOT_OPEN_MESSAGE);
  });

  it('refuses a vault another device took over', () => {
    const state = twoVaults();
    state.openVaults.setLockReason('lin-A', 'open_elsewhere');

    expect(() => namedVault(state, 'lin-A')).toThrow(VAULT_NOT_OPEN_MESSAGE);
  });

  it('refuses a vault whose key is gone', () => {
    const openVaults = new OpenVaultRegistry<ReturnType<typeof vault>>();
    openVaults.open({ id: 'lin-A', kind: 'personal', vault: vault('personal', false) });

    expect(() => namedVault({ openVaults }, 'lin-A')).toThrow(VAULT_NOT_OPEN_MESSAGE);
  });
});

describe('listedVault', () => {
  it('is the named vault when it is open', () => {
    const state = twoVaults();

    expect(listedVault(state, { vaultId: 'lin-A' })).toBe(state.personal);
  });

  it.each([{ vaultId: 'lin-B' }, { vaultId: null }])('is null for a vault that is not open, so the list is empty (%o)', (args) => {
    expect(listedVault(twoVaults(), args)).toBeNull();
  });

  it.each([undefined, {}])('is null for a caller that names no vault, whichever vault is in front (%o)', (args) => {
    expect(listedVault(twoVaults(), args)).toBeNull();
  });
});

describe('logVaultAudit', () => {
  function auditState() {
    const recordAuditEvent = vi.fn(async () => undefined);
    return {
      recordAuditEvent,
      state: {
        teamService: { recordAuditEvent },
        teamVaultManager: { getActiveVaultId: () => 'tv-front', getActiveTeamId: () => 'team-front' },
      },
    };
  }

  it('writes a team vault’s change to that vault’s team log, not the front vault’s', () => {
    const { state, recordAuditEvent } = auditState();

    logVaultAudit(state as never, { id: 'tv-clinic', kind: 'team', teamId: 'team-1' }, { action: 'entry_create', targetId: 'e1' });

    expect(recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-1', teamVaultId: 'tv-clinic', action: 'entry_create', targetId: 'e1' }));
  });

  it('writes nothing for a personal vault, even with a team vault in front', () => {
    const { state, recordAuditEvent } = auditState();

    logVaultAudit(state as never, { id: 'lin-A', kind: 'personal', teamId: null }, { action: 'entry_create' });

    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('writes nothing for a personal vault that carries a team id', () => {
    const { state, recordAuditEvent } = auditState();

    logVaultAudit(state as never, { id: 'lin-A', kind: 'personal', teamId: 'team-1' }, { action: 'entry_create' });

    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('writes nothing for a team vault with no known team', () => {
    const { state, recordAuditEvent } = auditState();

    logVaultAudit(state as never, { id: 'tv-x', kind: 'team', teamId: null }, { action: 'entry_create' });

    expect(recordAuditEvent).not.toHaveBeenCalled();
  });
});

describe('vaultFor', () => {
  it('uses the named vault when the call names one', () => {
    const state = twoVaults();

    expect(vaultFor(state, { vaultId: 'lin-A' }).vault).toBe(state.personal);
  });

  it('never falls back when the named vault is not open', () => {
    expect(() => vaultFor(twoVaults(), { vaultId: 'lin-B' })).toThrow(VAULT_NOT_OPEN_MESSAGE);
    expect(() => vaultFor(twoVaults(), { vaultId: null })).toThrow(NO_VAULT_NAMED_MESSAGE);
  });

  it.each([undefined, {}])('refuses a caller that names no vault, never using the vault in front (%o)', (args) => {
    expect(() => vaultFor(twoVaults(), args)).toThrow(NO_VAULT_NAMED_MESSAGE);
  });
});
