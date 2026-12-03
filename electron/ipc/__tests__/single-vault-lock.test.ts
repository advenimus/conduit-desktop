// @vitest-environment node
/**
 * Characterisation: what a manual lock and a soft lock do to open sessions, run through the lock
 * flow and AppState's real session close. Tests under "single-vault rule" describe behaviour the
 * multi-vault work changes on purpose; the rest must keep passing for the one-vault case.
 */
import { describe, expect, it, vi } from 'vitest';
import type { LockFlowState } from '../vault-lock-flow.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { AppState } = await import('../../services/state.js');
const { lockPersonalVault, softLockPersonalVault } = await import('../vault-lock-flow.js');
const { SessionRegistry, MANUAL, externalAgent } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');

const PERSONAL = { kind: 'personal' as const, vaultId: 'lineage-1' };
const TEAM = { kind: 'team' as const, vaultId: 'tv-1' };

function fakeState() {
  const closed: string[] = [];
  let unlocked = true;
  const s = {
    closed,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    vault: { isUnlocked: () => unlocked, lock: () => void (unlocked = false), setOnMutation: () => undefined, getFilePath: () => '/vaults/mine.conduit' },
    openVaults: new OpenVaultRegistry<{ getFilePath(): string }>(),
    chatStore: { lock: () => undefined },
    cloudSync: { disable: () => undefined },
    localBackup: { disable: () => undefined },
    appSync: {
      hasSession: () => unlocked,
      hasSelectedSession: (): boolean => s.appSync.hasSession(),
      heldVaults: () => s.openVaults.list('personal').map((o) => ({ lineageId: o.id, vault: s.vault, path: '/vaults/mine.conduit' })),
      lock: async () => undefined,
    },
    mcpConnections: new SessionRegistry(),
    sessions: new Map<string, unknown>(),
    terminalManager: { dispose: () => closed.push('terminals'), close: (id: string) => closed.push(`terminal:${id}`) },
    rdpManager: { closeAll: async () => void closed.push('rdp'), remove: async (id: string) => void closed.push(`rdp:${id}`) },
    vncManager: { disconnectAll: () => closed.push('vnc'), disconnect: (id: string) => closed.push(`vnc:${id}`) },
    webManager: { destroyAll: () => closed.push('web'), closeSession: (id: string) => closed.push(`web:${id}`) },
    commandExecutor: { closeAll: () => closed.push('commands'), close: (id: string) => closed.push(`command:${id}`) },
    closeAllSessions: (): Promise<void> => AppState.prototype.closeAllSessions.call(s as never),
    closeSessionsOf: (locked: unknown): Promise<void> => AppState.prototype.closeSessionsOf.call(s as never, locked as never),
    closeSessions: (ids: readonly string[]): Promise<void> => AppState.prototype.closeSessions.call(s as never, ids),
  };
  return s;
}

function open(s: ReturnType<typeof fakeState>, id: string, vault: typeof PERSONAL | typeof TEAM | null, agent = false) {
  s.mcpConnections.register({
    session_id: id,
    name: id,
    connection_type: 'ssh',
    host: 'h',
    port: 22,
    status: 'connected',
    created_at: 0,
    origin: { vault, entryId: null, openedBy: agent ? externalAgent(null) : MANUAL },
  });
  s.sessions.set(id, { id });
}

const asFlow = (s: ReturnType<typeof fakeState>) => s as unknown as LockFlowState;

describe('manual and soft lock', () => {
  it('a manual lock closes every session, manual and agent-opened, in every session manager', async () => {
    const s = fakeState();
    open(s, 'mine', PERSONAL);
    open(s, 'agent', PERSONAL, true);
    expect(await lockPersonalVault(asFlow(s))).toBe(true);
    expect(s.closed).toEqual(['terminals', 'rdp', 'vnc', 'web', 'commands']);
    expect(s.mcpConnections.size).toBe(0);
    expect(s.sessions.size).toBe(0);
  });

  it('a soft lock (another device took the vault) keeps every session and its record, and records why', () => {
    const s = fakeState();
    open(s, 'mine', PERSONAL);
    open(s, 'agent', PERSONAL, true);
    softLockPersonalVault(asFlow(s), 'open_elsewhere');
    expect(s.closed).toEqual([]);
    expect([...s.mcpConnections.values()].map((r) => r.session_id)).toEqual(['mine', 'agent']);
    expect(s.vault.isUnlocked()).toBe(false);
    expect(s.personalLockReason).toBe('open_elsewhere');
  });

  it('a manual lock after a soft lock closes the sessions the soft lock kept, and clears the reason', async () => {
    const s = fakeState();
    open(s, 'mine', PERSONAL);
    softLockPersonalVault(asFlow(s), 'not_owner');
    s.appSync.hasSession = () => true;
    await lockPersonalVault(asFlow(s));
    expect(s.mcpConnections.size).toBe(0);
    expect(s.personalLockReason).toBeNull();
  });
});

describe('per-vault rule: a lock closes only its own vault\'s sessions', () => {
  function withTeamOpen(s: ReturnType<typeof fakeState>) {
    s.openVaults.open({ id: 'lineage-1', kind: 'personal', vault: s.vault });
    s.openVaults.open({ id: TEAM.vaultId, kind: 'team', vault: { getFilePath: () => '/team/tv-1.conduit' } });
  }

  it('locking the personal vault while a team vault stays open closes only the personal vault\'s sessions', async () => {
    const s = fakeState();
    withTeamOpen(s);
    open(s, 'personal', PERSONAL);
    open(s, 'agent', PERSONAL, true);
    open(s, 'team', TEAM);
    open(s, 'none', null);
    await lockPersonalVault(asFlow(s));
    expect(s.closed).toEqual(['terminal:personal', 'terminal:agent']);
    expect([...s.mcpConnections.values()].map((r) => r.session_id)).toEqual(['team', 'none']);
  });

  it('with no other vault left open, locking the personal vault closes every session, of any vault or none', async () => {
    const s = fakeState();
    s.openVaults.open({ id: 'lineage-1', kind: 'personal', vault: s.vault });
    open(s, 'personal', PERSONAL);
    open(s, 'team', TEAM);
    open(s, 'none', null);
    await lockPersonalVault(asFlow(s));
    expect(s.closed).toEqual(['terminals', 'rdp', 'vnc', 'web', 'commands']);
    expect(s.mcpConnections.size).toBe(0);
  });

  it('a soft lock records its reason on the personal vault only; an open team vault has none', () => {
    const state = AppState.getInstance();
    const team = { getFilePath: () => '/team/tv-1.conduit' };
    state.openVaults.open({ id: 'tv-1', kind: 'team', vault: team as never });
    state.openVaults.open({ id: 'lineage-1', kind: 'personal', vault: state.vault });
    try {
      state.personalLockReason = 'open_elsewhere';
      expect(state.openVaults.lockReason('lineage-1')).toBe('open_elsewhere');
      expect(state.openVaults.lockReason('tv-1')).toBeNull();
    } finally {
      state.openVaults.close('tv-1');
      state.openVaults.close('lineage-1');
      state.personalLockReason = null;
    }
  });
});
