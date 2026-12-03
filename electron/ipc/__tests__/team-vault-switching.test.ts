// @vitest-environment node
/**
 * Characterisation: how the main process holds the personal vault and team vaults together.
 * The blocks "personal and team vaults open together" and "several team vaults open at once"
 * describe the rule that replaced the single-vault rule (one vault, personal or team, at a time).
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

type FakeVault = ReturnType<typeof fakeVault>;

function fakeState() {
  const calls: string[] = [];
  const personal = fakeVault('personal');
  const openVaults = new OpenVaultRegistry<FakeVault>();
  openVaults.open({ id: 'lineage-1', kind: 'personal', vault: personal });
  const teams = new Map<string, FakeVault>();
  const activeTeam = (): string | null => {
    const id = openVaults.activeId();
    return id !== null && teams.has(id) ? id : null;
  };
  const s = {
    calls,
    personal,
    vault: personal,
    currentVaultPath: '/vaults/personal',
    personalLockReason: null as string | null,
    currentMasterPassword: 'pw' as string | null,
    vaultWatcher: null,
    mcpConnections: new SessionRegistry(),
    openVaults,
    teamVaultManager: {
      openTeamVault: async (id: string) => {
        calls.push(`team.open:${id}`);
        const team = teams.get(id) ?? fakeVault(id);
        if (!teams.has(id)) openVaults.open({ id, kind: 'team', vault: team });
        else openVaults.activate(id);
        teams.set(id, team);
        return team;
      },
      closeTeamVault: (id: string | null = activeTeam()) => {
        if (id === null) return;
        calls.push(`team.close:${id}`);
        teams.get(id)?.lock();
        teams.delete(id);
        openVaults.close(id);
      },
      openVaultIds: () => [...teams.keys()],
      getActiveVault: () => {
        const id = activeTeam();
        return id === null ? null : (teams.get(id) ?? null);
      },
      getActiveVaultId: activeTeam,
    },
    getActiveVault: (): FakeVault => s.teamVaultManager.getActiveVault() ?? personal,
    closeAllSessions: async () => {
      calls.push('closeAllSessions');
      s.mcpConnections.clear();
    },
    closeSessions: async (ids: readonly string[]) => {
      for (const id of ids) s.mcpConnections.delete(id);
    },
    closeSessionsOf: (locked: never) => RealAppState.prototype.closeSessionsOf.call(s as never, locked),
    chatStore: { lock: () => calls.push('chat.lock') },
    cloudSync: { disable: () => calls.push('cloud.disable') },
    localBackup: { disable: () => calls.push('local.disable') },
    appSync: {
      hasSession: () => personal.unlocked,
      hasSelectedSession: () => personal.unlocked,
      heldVaults: () => (personal.unlocked ? [{ lineageId: 'lineage-1', vault: personal, path: '/vaults/personal' }] : []),
      lockAll: async () => {
        calls.push('appSync.lockAll');
        if (personal.unlocked) openVaults.close('lineage-1');
      },
    },
  };
  return s;
}

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);

function openSession(id: string, vault: { kind: 'personal' | 'team'; vaultId: string } | null = null) {
  state.mcpConnections.register({ session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 0, origin: { vault, entryId: null, openedBy: MANUAL } });
}

const sessionIds = () => [...state.mcpConnections.values()].map((r) => r.session_id);

beforeEach(() => {
  handlers.clear();
  lastContext.length = 0;
  state = fakeState();
  registerTeamVaultHandlers();
  registerVaultHandlers();
});

describe('team vault open and close', () => {
  it('opening a team vault opens it and remembers it for next start', async () => {
    await expect(call('team_vault_open', { teamVaultId: 'tv-1' })).resolves.toEqual({ filePath: '/vaults/tv-1', teamVaultId: 'tv-1' });
    expect(state.calls).toEqual(['team.open:tv-1']);
    expect(lastContext).toEqual([['team', 'tv-1']]);
  });

  it('closing the team vault closes its sessions and the team vault', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    openSession('ssh-1', { kind: 'team', vaultId: 'tv-1' });
    state.calls.length = 0;
    await expect(call('team_vault_close')).resolves.toEqual({ success: true });
    expect(state.calls).toEqual(['team.close:tv-1']);
    expect(state.mcpConnections.size).toBe(0);
  });

  it('reports the vault type the rest of the app acts on: the vault in front', async () => {
    expect(await call('vault_get_type')).toBe('personal');
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    expect(await call('vault_get_type')).toBe('team');
    state.openVaults.activate('lineage-1');
    expect(await call('vault_get_type')).toBe('personal');
    state.openVaults.activate('tv-1');
    await call('team_vault_close');
    expect(await call('vault_get_type')).toBe('personal');
  });

  it('a team vault open request without a vault id is refused before anything happens', async () => {
    openSession('ssh-1');
    await expect(call('team_vault_open')).rejects.toThrow('Choose a team vault to open.');
    expect(state.calls).toEqual([]);
    expect(state.mcpConnections.size).toBe(1);
  });
});

describe('personal and team vaults open together (replaces: one vault at a time)', () => {
  it('opening a team vault leaves the personal vault unlocked with its lease, backups and sessions', async () => {
    openSession('personal-ssh', { kind: 'personal', vaultId: 'lineage-1' });
    openSession('local-shell');
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    expect(state.personal.isUnlocked()).toBe(true);
    expect(state.calls).toEqual(['team.open:tv-1']);
    expect(sessionIds()).toEqual(['personal-ssh', 'local-shell']);
    expect(state.getActiveVault().name).toBe('tv-1');
  });

  it('a team vault that fails to open leaves the personal vault unlocked', async () => {
    state.teamVaultManager.openTeamVault = async () => {
      throw new Error('Team vault not found');
    };
    await expect(call('team_vault_open', { teamVaultId: 'tv-1' })).rejects.toThrow('Team vault not found');
    expect(state.personal.isUnlocked()).toBe(true);
    expect(lastContext).toEqual([]);
  });

  it('closing the team vault leaves the personal vault and its sessions open', async () => {
    openSession('personal-ssh', { kind: 'personal', vaultId: 'lineage-1' });
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    openSession('team-ssh', { kind: 'team', vaultId: 'tv-1' });
    await call('team_vault_close');
    expect(state.personal.isUnlocked()).toBe(true);
    expect(sessionIds()).toEqual(['personal-ssh']);
  });
});

describe('several team vaults open at once', () => {
  it('opening a second team vault keeps the first open; closing one by id leaves the other', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    await call('team_vault_open', { teamVaultId: 'tv-2' });
    expect(state.teamVaultManager.openVaultIds()).toEqual(['tv-1', 'tv-2']);
    await call('team_vault_close', { teamVaultId: 'tv-1' });
    expect(state.teamVaultManager.openVaultIds()).toEqual(['tv-2']);
  });
});

describe('locking locks every open vault', () => {
  it('locking (the Lock button, idle or window close) closes every team vault and locks the personal vault', async () => {
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    await call('team_vault_open', { teamVaultId: 'tv-2' });
    state.calls.length = 0;
    await call('vault_lock');
    expect(state.calls).toEqual(expect.arrayContaining(['appSync.lockAll', 'team.close:tv-1', 'team.close:tv-2']));
    expect(state.personal.isUnlocked()).toBe(false);
    expect(state.teamVaultManager.openVaultIds()).toEqual([]);
  });

  it('with only a team vault open, locking closes it and its sessions', async () => {
    state.personal.unlocked = false;
    state.openVaults.close('lineage-1');
    await call('team_vault_open', { teamVaultId: 'tv-1' });
    openSession('ssh-1');
    state.calls.length = 0;
    await call('vault_lock');
    expect(state.calls).toEqual(['closeAllSessions', 'team.close:tv-1']);
    expect(state.mcpConnections.size).toBe(0);
    expect(state.teamVaultManager.getActiveVaultId()).toBeNull();
  });
});

describe('the team vault manager holds each team vault once', () => {
  function managerWithOpenVault() {
    const mgr = new TeamVaultManager({ getDb: () => ({}), getAuthState: () => ({ isAuthenticated: false, user: null }) } as never);
    const first = fakeVault('tv-1');
    (mgr as unknown as { holdOpen(v: object, id: string, n: string, t: string): void }).holdOpen(first, 'tv-1', 'Clinic', 'team-1');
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

  it('opening the open team vault again brings it to front and keeps it open (replaces: closes it first)', async () => {
    const { mgr, first } = managerWithOpenVault();
    await expect(mgr.openTeamVault('tv-1')).resolves.toBe(first);
    expect(first.isUnlocked()).toBe(true);
    expect(mgr.getActiveVaultId()).toBe('tv-1');
  });
});
