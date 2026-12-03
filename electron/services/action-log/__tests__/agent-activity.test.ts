// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const audit = vi.hoisted(() => ({ logAudit: vi.fn() }));
vi.mock('electron', () => ({ safeStorage: { isAsyncEncryptionAvailable: async () => false } }));
vi.mock('../../env-config.js', () => ({ getDataDir: () => '/nowhere' }));
// No usable OS secret store here, so the store keeps records in memory and writes nothing.
vi.mock('../../vault/auto-unlock-electron.js', () => ({ getAutoUnlockStore: () => ({ status: async () => ({ usable: false }) }) }));
vi.mock('../../audit.js', () => audit);

const { activityViewer, installAgentActivitySink, readAgentActivity } = await import('../agent-activity.js');
const { writeAction } = await import('../action-sink.js');
const { buildActionRecord } = await import('../action-record.js');
type AppState = Parameters<typeof installAgentActivitySink>[0];

function fakeState(over: { personal?: boolean; teamId?: string | null; teamOpen?: boolean; userId?: string | null; otherTeams?: string[]; otherPersonal?: string[] } = {}) {
  const teams = [...(over.otherTeams ?? []), ...(over.teamId ? [over.teamId] : [])];
  return {
    vault: { isUnlocked: () => over.personal ?? true },
    currentVaultPath: '/v/work.conduit',
    appSync: { heldVaults: () => (over.otherPersonal ?? []).map((p) => ({ path: p, vault: { isUnlocked: () => true } })) },
    authService: { getAuthState: () => ({ user: over.userId === null ? null : { id: over.userId ?? 'user-1' } }) },
    teamVaultManager: {
      getActiveVaultId: () => (over.teamId === undefined ? null : over.teamId),
      getActiveVault: () => (over.teamId ? { isUnlocked: () => over.teamOpen ?? true } : null),
      openVaultIds: () => teams,
      vaultOf: (id: string) => (teams.includes(id) ? { isUnlocked: () => (id === over.teamId ? (over.teamOpen ?? true) : true) } : null),
      teamIdOf: (id: string) => (teams.includes(id) ? `org-of-${id}` : null),
    },
  };
}

function teamRecord(id: string, vaultId = 'tv-1') {
  return buildActionRecord({
    id, at: Date.now(), durationMs: 1, userId: 'user-1', caller: 'outside', agentName: 'Codex', requestType: 'CredentialDelete',
    toolClass: 'always-ask', vault: { id: vaultId, name: 'Clinic', kind: 'team' }, asset: { id: 'e1', name: 'Front desk', session_id: null },
    summary: null, approvals: [{ kind: 'answer', choice: 'once' }], outcome: { type: 'Success', payload: null },
  });
}

beforeEach(() => audit.logAudit.mockReset());

describe('who sees agent activity', () => {
  it('is the signed-in account, for the personal vault and the team vault that are open', () => {
    expect(activityViewer(fakeState({ teamId: 'tv-1' }) as never)).toEqual({ userId: 'user-1', openVaultIds: new Set(['/v/work.conduit', 'tv-1']) });
  });

  it('leaves out a locked personal vault and a locked team vault', () => {
    expect(activityViewer(fakeState({ personal: false, teamId: 'tv-1', teamOpen: false }) as never).openVaultIds).toEqual(new Set());
    expect(activityViewer(fakeState({ teamId: null }) as never).openVaultIds).toEqual(new Set(['/v/work.conduit']));
  });

  it('with several vaults open, covers every open personal and team vault, in front or not', () => {
    const viewer = activityViewer(fakeState({ teamId: 'tv-1', otherTeams: ['tv-2'], otherPersonal: ['/v/home.conduit'] }) as never);
    expect(viewer.openVaultIds).toEqual(new Set(['/v/work.conduit', '/v/home.conduit', 'tv-1', 'tv-2']));
  });

  it('is local mode when no one is signed in', () => {
    expect(activityViewer(fakeState({ userId: null }) as never).userId).toBeNull();
    expect(activityViewer({ ...fakeState(), authService: null } as never).userId).toBeNull();
  });
});

describe('the sink the socket server writes to', () => {
  it('keeps every record and sends a team vault change to the team audit log', async () => {
    const state = fakeState({ teamId: 'tv-1' });
    installAgentActivitySink(state as unknown as AppState);
    writeAction(teamRecord('r1'));
    expect(await readAgentActivity(state as never, { vaultId: null, agent: null, offset: 0, limit: 10 }))
      .toMatchObject({ status: 'not_saved', skipped: 0, page: { total: 1, items: [{ id: 'r1' }] } });
    expect(audit.logAudit).toHaveBeenCalledWith(state, expect.objectContaining({ action: 'entry_delete', teamVaultId: 'tv-1' }));
  });

  it('leaves out of the team log a record whose team vault is no longer open, and anything not a team change', () => {
    const state = fakeState({ teamId: 'tv-2' });
    installAgentActivitySink(state as unknown as AppState);
    writeAction(teamRecord('r2', 'tv-1'));
    writeAction({ ...teamRecord('r3', 'tv-2'), result: 'denied' });
    expect(audit.logAudit).not.toHaveBeenCalled();
  });

  it('sends a change in an open team vault that is not in front to its own team log', () => {
    const state = fakeState({ teamId: 'tv-2', otherTeams: ['tv-1'] });
    installAgentActivitySink(state as unknown as AppState);
    writeAction(teamRecord('r4', 'tv-1'));
    expect(audit.logAudit).toHaveBeenCalledWith(state, expect.objectContaining({ teamVaultId: 'tv-1', teamId: 'org-of-tv-1' }));
  });
});
