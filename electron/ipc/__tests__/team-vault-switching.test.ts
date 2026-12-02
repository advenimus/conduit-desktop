// @vitest-environment node
/**
 * Characterisation: how the main process moves between the personal vault and a team vault
 * today. Tests under "single-vault rule" describe behaviour the multi-vault work changes on
 * purpose; the rest must keep passing for the one-vault case.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: unknown, args?: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const lastContext: unknown[][] = [];

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
  dialog: {},
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
  BrowserWindow: class {},
}));
vi.mock('../../services/audit.js', () => ({ logAudit: () => undefined }));
vi.mock('../settings.js', () => ({
  readSettings: () => ({}),
  updateLastVaultContext: (...args: unknown[]) => void lastContext.push(args),
}));
vi.mock('../vault-wiring.js', () => ({
  completePersonalUnlock: () => undefined,
  installVaultAccessHandlers: () => undefined,
  rebuildMutationCallback: () => undefined,
  wireBackupServices: () => undefined,
}));
vi.mock('../vault-unlock.js', () => ({ registerPersonalUnlockHandlers: () => undefined }));
vi.mock('../vault-manage.js', () => ({ registerVaultManageHandlers: () => undefined }));

let state: ReturnType<typeof fakeState>;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

const { registerTeamVaultHandlers } = await import('../team-vault.js');
const { registerVaultHandlers } = await import('../vault.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { TeamVaultManager } = await import('../../services/vault/team-vault-manager.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { AppState: RealAppState } = await vi.importActual<typeof import('../../services/state.js')>('../../services/state.js');

function fakeVault(name: string) {
  const v = { name, unlocked: true, isUnlocked: () => v.unlocked, lock: () => void (v.unlocked = false), setOnMutation: () => undefined, getFilePath: () => `/vaults/${name}` };
  return v;
}

function fakeState() {
  const calls: string[] = [];
  const personal = fakeVault('personal');
  let team: ReturnType<typeof fakeVault> | null = null;
  const s = {
    calls,
    personal,
    vault: personal,
    currentVaultPath: '/vaults/personal',
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    mcpConnections: new SessionRegistry(),
    openVaults: new OpenVaultRegistry(),
    teamVaultManager: {
      openTeamVault: async (id: string) => {
        calls.push(`team.open:${id}`);
        team = fakeVault(id);
        return team;
      },
      closeTeamVault: () => {
        calls.push('team.close');
        team?.lock();
        team = null;
      },
      getActiveVault: () => team,
      getActiveVaultId: () => team?.name ?? null,
    },
    getActiveVault: () => team ?? personal,
    closeAllSessions: async () => {
      calls.push('closeAllSessions');
      s.mcpConnections.clear();
    },
    closeSessionsOf: (locked: never) => RealAppState.prototype.closeSessionsOf.call(s as never, locked),
    chatStore: { lock: () => calls.push('chat.lock') },
    cloudSync: { disable: () => calls.push('cloud.disable') },
    localBackup: { disable: () => calls.push('local.disable') },
    appSync: {
      hasSession: () => personal.unlocked,
      lock: async () => void calls.push('appSync.lock'),
    },
  };
  return s;
}

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

function openSession(id: string) {
  state.mcpConnections.register({ session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 0, origin: { vault: null, entryId: null, openedBy: MANUAL } });
}

beforeEach(() => {
  handlers.clear();
  lastContext.length = 0;
  state = fakeState();
  registerTeamVaultHandlers();
  registerVaultHandlers();
});

describe('team vault open and close', () => {
  it('opening a team vault closes every open session first, then opens it and remembers it for next start', async () => {
    openSession('ssh-1');
    await expect(call('team_vault_open', { teamVaultId: 'tv-1' })).resolves.toEqual({ filePath: '/vaults/tv-1', teamVaultId: 'tv-1' });
    expect(state.calls.slice(0, 2)).toEqual(['closeAllSessions', 'team.open:tv-1']);
    expect(state.mcpConnections.size).toBe(0);
    expect(lastContext).toEqual([['team', 'tv-1']]);
  });

  it('closing the team vault closes every session and the team vault', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    openSession('ssh-1');
    state.calls.length = 0;
    await expect(call('team_vault_close')).resolves.toEqual({ success: true });
    expect(state.calls).toEqual(['closeAllSessions', 'team.close']);
    expect(state.mcpConnections.size).toBe(0);
  });

  it('reports the vault type the rest of the app acts on', async () => {
    expect(await call('vault_get_type')).toBe('personal');
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    expect(await call('vault_get_type')).toBe('team');
    await call('team_vault_close');
    expect(await call('vault_get_type')).toBe('personal');
  });
});

describe('until the window shows several vaults, the main process keeps personal and team vaults apart', () => {
  it('opening a team vault locks an unlocked personal vault: its lease is released and its backups stop', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    expect(state.personal.isUnlocked()).toBe(false);
    expect(state.calls).toContain('appSync.lock');
    expect(state.calls).toContain('cloud.disable');
    expect(state.getActiveVault().name).toBe('tv-1');
  });

  it('the personal vault locks only once the team vault opened; a failed open leaves it unlocked', async () => {
    state.teamVaultManager.openTeamVault = async () => {
      throw new Error('Team vault not found');
    };
    await expect(call('team_vault_open', { teamVaultId: 'tv-1' })).rejects.toThrow('Team vault not found');
    expect(state.personal.isUnlocked()).toBe(true);
    expect(state.calls).not.toContain('appSync.lock');
  });

  it('if the personal vault cannot be locked, the team vault that opened closes again', async () => {
    state.appSync.lock = async () => {
      throw new Error('publish failed');
    };
    await expect(call('team_vault_open', { teamVaultId: 'tv-1' })).rejects.toThrow('publish failed');
    expect(state.teamVaultManager.getActiveVaultId()).toBeNull();
    expect(lastContext).toEqual([]);
  });

  it('after the team vault closes, nothing is open: the personal vault stays locked', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    await call('team_vault_close');
    expect(state.getActiveVault()).toBe(state.personal);
    expect(state.personal.isUnlocked()).toBe(false);
  });

  it('a team vault open request without a vault id is refused before any session closes', async () => {
    openSession('ssh-1');
    await expect(call('team_vault_open')).rejects.toThrow('Choose a team vault to open.');
    expect(state.calls).toEqual([]);
    expect(state.mcpConnections.size).toBe(1);
  });
});

describe('locking locks every open vault', () => {
  it('locking (the Lock button, idle or window close) with a team vault open closes it too', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    state.calls.length = 0;
    await call('vault_lock');
    expect(state.calls).toContain('team.close');
    expect(state.personal.isUnlocked()).toBe(false);
    expect(state.teamVaultManager.getActiveVaultId()).toBeNull();
  });

  it('with only a team vault open, locking closes it and its sessions', async () => {
    state.personal.unlocked = false;
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    openSession('ssh-1');
    state.calls.length = 0;
    await call('vault_lock');
    expect(state.calls).toEqual(['closeAllSessions', 'team.close']);
    expect(state.mcpConnections.size).toBe(0);
    expect(state.teamVaultManager.getActiveVaultId()).toBeNull();
  });
});

describe('one team vault slot until several can be open', () => {
  function managerWithOpenVault() {
    const mgr = new TeamVaultManager({ getDb: () => ({}), getAuthState: () => ({ isAuthenticated: false, user: null }) } as never);
    const first = fakeVault('tv-1');
    Object.assign(mgr as unknown as Record<string, unknown>, { activeVault: first, activeVaultId: 'tv-1', activeVaultName: 'Clinic', activeTeamId: 'team-1' });
    return { mgr, first };
  }

  it('a second team vault that fails to open leaves the first open', async () => {
    const { mgr, first } = managerWithOpenVault();
    const closed = vi.fn();
    mgr.onClosed(closed);
    await expect(mgr.openTeamVault('tv-2')).rejects.toThrow('Not authenticated');
    expect(first.isUnlocked()).toBe(true);
    expect(mgr.getActiveVaultId()).toBe('tv-1');
    expect(mgr.getActiveVault()).toBe(first);
    expect(closed).not.toHaveBeenCalled();
  });

  it('reopening the open team vault closes it first, as before', async () => {
    const { mgr, first } = managerWithOpenVault();
    await expect(mgr.openTeamVault('tv-1')).rejects.toThrow('Not authenticated');
    expect(first.isUnlocked()).toBe(false);
    expect(mgr.getActiveVaultId()).toBeNull();
  });
});
