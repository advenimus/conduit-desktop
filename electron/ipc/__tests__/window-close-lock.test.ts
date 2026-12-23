// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { lockAndHideOnClose } = await import('../window-close-lock.js');
const { lockWhenAway } = await import('../vault-locks.js');
const { AppState } = await import('../../services/state.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');

const NOTHING_TRUSTED = { records: [], teamTrustAllowed: () => false };
const LOCKED = { locked: true, keptOpen: 0 };
const NOTHING_LOCKED = { locked: false, keptOpen: 0 };

function fakeWindow() {
  const events: unknown[][] = [];
  const win = {
    destroyed: false,
    hidden: false,
    isDestroyed: () => win.destroyed,
    hide: () => void (win.hidden = true),
    webContents: { send: (...args: unknown[]) => void events.push(args) },
  };
  return { win, events };
}

/** Only a team vault open, with one session recorded against it. */
function teamOnlyState() {
  const closed: string[] = [];
  let teamOpen = true;
  const s = {
    closed,
    vault: { isUnlocked: () => false, getFilePath: () => '/vaults/mine.conduit' },
    appSync: { hasSession: () => false, isOpening: () => false, heldVaults: () => [] },
    openVaults: new OpenVaultRegistry<{ getFilePath(): string }>(),
    mcpConnections: new SessionRegistry(),
    sessions: new Map(),
    terminalManager: { dispose: () => closed.push('terminals'), close: () => undefined },
    rdpManager: { closeAll: async () => void closed.push('rdp'), remove: async () => undefined },
    vncManager: { disconnectAll: () => closed.push('vnc'), disconnect: () => undefined },
    webManager: { destroyAll: () => closed.push('web'), closeSession: () => undefined },
    commandExecutor: { closeAll: () => closed.push('commands'), close: () => undefined },
    teamVaultManager: {
      cancelOpening: () => undefined,
      getActiveVaultId: () => (teamOpen ? 'tv-1' : null),
      openVaultIds: () => (teamOpen ? ['tv-1'] : []),
      closeTeamVault: () => {
        closed.push('team vault');
        teamOpen = false;
      },
    },
  };
  Object.assign(s, {
    closeAllSessions: () => AppState.prototype.closeAllSessions.call(s as never),
    closeSessions: (ids: readonly string[]) => AppState.prototype.closeSessions.call(s as never, ids),
    closeSessionsOf: (locked: never) => AppState.prototype.closeSessionsOf.call(s as never, locked),
  });
  s.openVaults.open({ id: 'tv-1', kind: 'team', vault: { getFilePath: () => '/team/tv-1' } });
  s.mcpConnections.register({ session_id: 'rdp-1', name: 'r', connection_type: 'rdp', host: 'h', port: 3389, status: 'connected', created_at: 0, origin: { vault: { kind: 'team', vaultId: 'tv-1' }, entryId: null, openedBy: MANUAL } });
  return s;
}

describe('closing the window locks every open vault', () => {
  it('with only a team vault open, the team vault and its sessions close before the window says locked', async () => {
    const s = teamOnlyState();
    const { win, events } = fakeWindow();
    await lockAndHideOnClose(win, { lockWhenAway: (cause) => lockWhenAway(s as never, NOTHING_TRUSTED, cause) });
    expect(s.teamVaultManager.getActiveVaultId()).toBeNull();
    expect(s.mcpConnections.size).toBe(0);
    expect(s.closed).toEqual(['terminals', 'rdp', 'vnc', 'web', 'commands', 'team vault']);
    expect(events).toEqual([['vault-locked-by-system', { reason: 'window-closed' }]]);
    expect(win.hidden).toBe(true);
  });

  it('passes the window-close cause to the lock', async () => {
    const lock = vi.fn(async () => LOCKED);
    await lockAndHideOnClose(fakeWindow().win, { lockWhenAway: lock });
    expect(lock).toHaveBeenCalledWith('window-close');
  });

  it('with nothing open, the window hides and the screen is not told anything locked', async () => {
    const { win, events } = fakeWindow();
    await lockAndHideOnClose(win, { lockWhenAway: async () => NOTHING_LOCKED });
    expect(events).toEqual([]);
    expect(win.hidden).toBe(true);
  });

  it('a lock that fails still hides the window but never tells the screen it locked', async () => {
    const { win, events } = fakeWindow();
    await lockAndHideOnClose(win, {
      lockWhenAway: async () => {
        throw new Error('publish failed');
      },
    });
    expect(events).toEqual([]);
    expect(win.hidden).toBe(true);
  });

  it('a window destroyed while the vaults locked is left alone', async () => {
    const { win, events } = fakeWindow();
    await lockAndHideOnClose(win, {
      lockWhenAway: async () => {
        win.destroyed = true;
        return LOCKED;
      },
    });
    expect(events).toEqual([]);
    expect(win.hidden).toBe(false);
  });
});

describe('closing the window while trusted vaults are open', () => {
  it('the window hears that some vaults locked and that others stayed open', async () => {
    const { win, events } = fakeWindow();
    await lockAndHideOnClose(win, { lockWhenAway: async () => ({ locked: true, keptOpen: 1 }) });
    expect(events).toEqual([['vault-locked-by-system', { reason: 'window-closed', stillOpen: true }]]);
    expect(win.hidden).toBe(true);
  });

  it('with only trusted vaults open, the window is told nothing and hides', async () => {
    const { win, events } = fakeWindow();
    await lockAndHideOnClose(win, { lockWhenAway: async () => ({ locked: false, keptOpen: 2 }) });
    expect(events).toEqual([]);
    expect(win.hidden).toBe(true);
  });
});
