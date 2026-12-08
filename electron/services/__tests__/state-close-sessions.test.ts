// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { AppState as AppStateType } from '../state.js';
import type { SessionVault } from '../session-record.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { AppState } = await import('../state.js');
const { SessionRegistry, MANUAL } = await import('../session-record.js');
const { OpenVaultRegistry } = await import('../open-vaults.js');

const MINE: SessionVault = { kind: 'personal', vaultId: 'lin-mine' };

function fakeState() {
  const closed: string[] = [];
  const told: unknown[][] = [];
  const s = {
    closed,
    told,
    getMainWindow: () => ({ webContents: { send: (...args: unknown[]) => told.push(args) } }),
    openVaults: new OpenVaultRegistry<{ getFilePath(): string }>(),
    mcpConnections: new SessionRegistry(),
    sessions: new Map(),
    terminalManager: { dispose: () => closed.push('terminals'), close: (id: string) => void closed.push(`terminal:${id}`) },
    rdpManager: { closeAll: async () => void closed.push('rdp'), remove: async (id: string) => void closed.push(`rdp:${id}`) },
    vncManager: { disconnectAll: () => closed.push('vnc'), disconnect: (id: string) => void closed.push(`vnc:${id}`) },
    webManager: { destroyAll: () => closed.push('web'), closeSession: (id: string) => void closed.push(`web:${id}`) },
    commandExecutor: { closeAll: () => closed.push('commands'), close: (id: string) => void closed.push(`command:${id}`) },
  };
  const bound = s as unknown as AppStateType;
  Object.assign(s, {
    closeAllSessions: () => AppState.prototype.closeAllSessions.call(bound),
    closeSessions: (ids: readonly string[]) => AppState.prototype.closeSessions.call(bound, ids),
  });
  return s;
}

function open(s: ReturnType<typeof fakeState>, id: string, type: string, vault: SessionVault | null = MINE) {
  s.mcpConnections.register({ session_id: id, name: id, connection_type: type, host: 'h', port: 1, status: 'connected', created_at: 0, origin: { vault, entryId: null, openedBy: MANUAL } });
}

const call = (s: ReturnType<typeof fakeState>) => s as unknown as AppStateType;

describe('closing the sessions of a locked vault', () => {
  it('closes each kind of session in its own manager and forgets its record', async () => {
    const s = fakeState();
    for (const [id, type] of [['t', 'ssh'], ['l', 'local_shell'], ['r', 'rdp'], ['v', 'vnc'], ['w', 'web'], ['c', 'command']]) open(s, id, type);
    await AppState.prototype.closeSessions.call(call(s), ['t', 'l', 'r', 'v', 'w', 'c']);
    expect(s.closed).toEqual(['terminal:t', 'terminal:l', 'rdp:r', 'vnc:v', 'web:w', 'command:c']);
    expect(s.mcpConnections.size).toBe(0);
  });

  it('tells the window of each session it closed, so its tab goes, and not of one that failed to close', async () => {
    const s = fakeState();
    open(s, 'stuck', 'rdp');
    open(s, 'shell', 'local_shell');
    open(s, 'site', 'web');
    s.rdpManager.remove = async () => {
      throw new Error('helper gone');
    };
    await expect(AppState.prototype.closeSessions.call(call(s), ['stuck', 'shell', 'site'])).rejects.toThrow();
    expect(s.told).toEqual([['session:closed', { sessionId: 'shell' }], ['session:closed', { sessionId: 'site' }]]);
  });

  it('a session that fails to close keeps its record, the rest still close, and the failure is reported', async () => {
    const s = fakeState();
    open(s, 'stuck', 'rdp');
    open(s, 'ok', 'ssh');
    s.rdpManager.remove = async () => {
      throw new Error('helper gone');
    };
    await expect(AppState.prototype.closeSessions.call(call(s), ['stuck', 'ok'])).rejects.toThrow('1 session(s) did not close');
    expect([...s.mcpConnections.values()].map((r) => r.session_id)).toEqual(['stuck']);
    expect(s.closed).toEqual(['terminal:ok']);
  });

  it('with another vault still open, only the locked vault\'s sessions close', async () => {
    const s = fakeState();
    s.openVaults.open({ id: 'tv-1', kind: 'team', vault: { getFilePath: () => '/team/tv-1' } });
    open(s, 'mine', 'ssh');
    open(s, 'team', 'ssh', { kind: 'team', vaultId: 'tv-1' });
    await AppState.prototype.closeSessionsOf.call(call(s), [MINE]);
    expect(s.closed).toEqual(['terminal:mine']);
  });

  it('with no vault left open, every manager is closed down', async () => {
    const s = fakeState();
    open(s, 'mine', 'ssh');
    await AppState.prototype.closeSessionsOf.call(call(s), [MINE]);
    expect(s.closed).toEqual(['terminals', 'rdp', 'vnc', 'web', 'commands']);
    expect(s.mcpConnections.size).toBe(0);
  });
});
