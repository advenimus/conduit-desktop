// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { logAudit } from '../audit.js';
import type { AppState } from '../state.js';

function fakeState() {
  const recordAuditEvent = vi.fn(async () => undefined);
  const teams: Record<string, string> = { 'tv-clinic': 'team-1', 'tv-front': 'team-front' };
  const state = {
    teamService: { recordAuditEvent },
    teamVaultManager: {
      teamIdOf: (id: string) => teams[id] ?? null,
      getActiveVaultId: () => 'tv-front',
      getActiveTeamId: () => 'team-front',
    },
  };
  return { recordAuditEvent, state: state as unknown as AppState };
}

describe('team audit events', () => {
  it('go to the team of the team vault they name, read from that open vault, not the vault in front', () => {
    const { state, recordAuditEvent } = fakeState();
    logAudit(state, { action: 'vault_rename', teamVaultId: 'tv-clinic' });
    expect(recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'vault_rename', teamId: 'team-1', teamVaultId: 'tv-clinic' }));
  });

  it('keep a team given with the event', () => {
    const { state, recordAuditEvent } = fakeState();
    logAudit(state, { action: 'invitation_accepted', teamId: 'team-9' });
    expect(recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'team-9', teamVaultId: undefined }));
  });

  it('are skipped when they name no team and no open team vault', () => {
    const { state, recordAuditEvent } = fakeState();
    logAudit(state, { action: 'vault_access' });
    logAudit(state, { action: 'vault_access', teamVaultId: 'tv-closed' });
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });
});
