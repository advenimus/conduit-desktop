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

const PERSONAL = { kind: 'personal' as const, path: '/vaults/mine.conduit' };
const TEAM = { kind: 'team' as const, vaultId: 'tv-1' };

function fakeState() {
  const closed: string[] = [];
  let unlocked = true;
  const s = {
    closed,
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    vault: { isUnlocked: () => unlocked, lock: () => void (unlocked = false), setOnMutation: () => undefined },
    chatStore: { lock: () => undefined },
    cloudSync: { disable: () => undefined },
    localBackup: { disable: () => undefined },
    appSync: { hasSession: () => unlocked, lock: async () => undefined },
    mcpConnections: new SessionRegistry(),
    sessions: new Map<string, unknown>(),
    terminalManager: { dispose: () => closed.push('terminals') },
    rdpManager: { closeAll: async () => void closed.push('rdp') },
    vncManager: { disconnectAll: () => closed.push('vnc') },
    webManager: { destroyAll: () => closed.push('web') },
    commandExecutor: { closeAll: () => closed.push('commands') },
    closeAllSessions: (): Promise<void> => AppState.prototype.closeAllSessions.call(s as never),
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

describe('single-vault rule: locking is global (changes when several vaults can be open)', () => {
  it('locking the personal vault also closes sessions recorded against a team vault or no vault', async () => {
    const s = fakeState();
    open(s, 'personal', PERSONAL);
    open(s, 'team', TEAM);
    open(s, 'none', null);
    await lockPersonalVault(asFlow(s));
    expect(s.mcpConnections.size).toBe(0);
  });

  it('the lock reason is one value for the app, not one per vault', () => {
    const s = fakeState();
    softLockPersonalVault(asFlow(s), 'open_elsewhere');
    softLockPersonalVault(asFlow(s), 'update_required');
    expect(s.personalLockReason).toBe('update_required');
  });
});
