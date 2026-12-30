// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState as AppStateType } from '../../services/state.js';
import type { LockFlowState } from '../vault-lock-flow.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
  BrowserWindow: class {},
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));
vi.mock('../settings.js', () => ({ readSettings: () => ({}), writeSettings: () => undefined }));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/x.sock' }));
vi.mock('../../services/ssh/resolve-auth.js', () => ({ resolveSshAuth: () => ({}), resolveSshAuthSystem: () => ({}) }));
vi.mock('../web-autofill.js', () => ({ saveAutofillSelectors: () => undefined }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ isFreeRdpAvailable: () => true, ensureFreeRdpReady: async () => undefined }));
vi.mock('../../services/rdp/rdp-log.js', () => ({ rdpLog: () => undefined }));

const { AppState } = await import('../../services/state.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { lockPersonalVaultOf } = await import('../vault-lock-flow.js');
const { lockTeamVault } = await import('../vault-locks.js');
const { registerTerminalHandlers } = await import('../terminal.js');
const { registerVncHandlers } = await import('../vnc.js');
const { registerWebHandlers } = await import('../web.js');
const { registerRdpHandlers } = await import('../rdp.js');

function vaultHolding(...ids: string[]) {
  return {
    isUnlocked: () => true,
    getEntryMeta: (id: string) => {
      if (!ids.includes(id)) throw new Error(`Entry not found: ${id}`);
      return { name: id, host: `${id}.lan` };
    },
    getCredential: () => ({ username: 'u', password: 'p' }),
    resolveCredential: () => null,
    getFilePath: () => '/vaults/mine.conduit',
  };
}

function fakeState() {
  const closed: string[] = [];
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vaultHolding>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: vaultHolding('home-ssh', 'home-site') });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: vaultHolding('clinic-vnc', 'clinic-rdp') });
  let n = 0;
  const s = {
    closed,
    openVaults,
    mcpConnections: new SessionRegistry(),
    sessions: new Map(),
    getMainWindow: () => null,
    hostTrust: { forUser: (name: string | null) => Object.assign(async () => ({ trusted: true }), { connectionName: name }) },
    terminalManager: {
      createLocalShell: () => 'shell',
      createSshSession: async () => `ssh-${++n}`,
      dispose: () => closed.push('terminals'),
      close: (id: string) => void closed.push(id),
    },
    vncManager: {
      create: async () => undefined,
      connect: async () => undefined,
      getOrThrow: () => ({ getInfo: () => ({}) }),
      disconnect: (id: string) => void closed.push(id),
      disconnectAll: () => closed.push('vnc'),
    },
    webManager: {
      onPageLoaded: null as unknown,
      createSession: () => 'web',
      closeSession: (id: string) => void closed.push(id),
      destroyAll: () => closed.push('web'),
    },
    rdpManager: {
      create: () => ({ connect: async () => undefined, getDimensions: () => ({ width: 800, height: 600 }) }),
      closeAll: async () => void closed.push('rdp'),
      remove: async (id: string) => void closed.push(id),
    },
    commandExecutor: { closeAll: () => closed.push('commands'), close: (id: string) => void closed.push(id) },
    teamVaultManager: {
      cancelOpening: () => undefined,
      openVaultIds: () => (openVaults.get('tv-clinic') ? ['tv-clinic'] : []),
      closeTeamVault: () => void openVaults.close('tv-clinic'),
    },
    personalVault: { isUnlocked: () => true, lock: () => undefined, setOnMutation: () => undefined, getFilePath: () => '/vaults/mine.conduit' },
    stopBackupsOf: () => undefined,
    setPersonalLockReasonOf: () => undefined,
    appSync: {
      hasSession: () => true,
      heldVaults: () => openVaults.list('personal').map((o) => ({ lineageId: o.id, vault: s.personalVault, path: '/vaults/mine.conduit' })),
      lockVault: async (id: string) => void openVaults.close(id),
    },
  };
  const bound = s as unknown as AppStateType;
  Object.assign(s, {
    closeAllSessions: () => AppState.prototype.closeAllSessions.call(bound),
    closeSessions: (ids: readonly string[]) => AppState.prototype.closeSessions.call(bound, ids),
    closeSessionsOf: (locked: never) => AppState.prototype.closeSessionsOf.call(bound, locked),
  });
  return s;
}

let state: ReturnType<typeof fakeState>;
const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const open = () => [...state.mcpConnections.values()].map((r) => r.session_id).sort();

beforeEach(async () => {
  handlers.clear();
  state = fakeState();
  vi.spyOn(AppState, 'getInstance').mockReturnValue(state as unknown as AppStateType);
  registerTerminalHandlers();
  registerVncHandlers();
  registerWebHandlers();
  registerRdpHandlers();
  await invoke('ssh_session_create', { host: 'h', vaultId: 'lin-A', entryId: 'home-ssh', username: 'u' });
  await invoke('web_session_create', { url: 'https://home.lan', vaultId: 'lin-A', entryId: 'home-site' });
  await invoke('vnc_connect', { sessionId: 'clinic', host: 'h', vaultId: 'tv-clinic', entryId: 'clinic-vnc' });
  await invoke('ssh_session_create', { host: 'typed', username: 'u' });
  await invoke('local_shell_create', {});
});

describe('locking a vault while a session of it connects', () => {
  const answered = () => {
    let answer = () => {};
    const wait = new Promise<void>((resolve) => { answer = resolve; });
    return { wait, answer };
  };

  it('closes an SSH session that connects after the lock, and never records it', async () => {
    const server = answered();
    state.terminalManager.createSshSession = async () => { await server.wait; return 'late'; };
    const opening = invoke('ssh_session_create', { vaultId: 'lin-A', entryId: 'home-ssh' });
    await lockPersonalVaultOf(state as unknown as LockFlowState, 'lin-A');
    server.answer();

    await expect(opening).rejects.toThrow('locked while this was connecting');
    expect(state.closed).toContain('late');
    expect(open()).not.toContain('late');
  });

  it('closes a VNC session that connects after the lock, and never records it', async () => {
    const server = answered();
    state.vncManager.connect = () => server.wait as Promise<undefined>;
    const opening = invoke('vnc_connect', { sessionId: 'late', vaultId: 'tv-clinic', entryId: 'clinic-vnc' });
    await vi.waitFor(() => expect(state.vncManager.connect).toBeDefined());
    await lockTeamVault(state as unknown as AppStateType, 'tv-clinic');
    server.answer();

    await expect(opening).rejects.toThrow('locked while this was connecting');
    expect(state.closed).toContain('late');
    expect(open()).not.toContain('late');
  });

  it('closes an RDP session that connects after the lock, and never records it', async () => {
    const server = answered();
    const connect = vi.fn(() => server.wait as Promise<undefined>);
    state.rdpManager.create = () => ({ connect, getDimensions: () => ({ width: 800, height: 600 }) });
    const opening = invoke('rdp_connect', { sessionId: 'late', vaultId: 'tv-clinic', entryId: 'clinic-rdp' });
    await vi.waitFor(() => expect(connect).toHaveBeenCalled());
    await lockTeamVault(state as unknown as AppStateType, 'tv-clinic');
    server.answer();

    await expect(opening).rejects.toThrow('locked while this was connecting');
    expect(state.closed).toContain('late');
    expect(open()).not.toContain('late');
  });
});

describe('locking a vault closes its manual sessions and no others', () => {
  it('locking the personal vault closes the sessions opened from it; the team vault, quick connect and local shell stay', async () => {
    expect(open()).toEqual(['clinic', 'shell', 'ssh-1', 'ssh-2', 'web']);

    await lockPersonalVaultOf(state as unknown as LockFlowState, 'lin-A');

    expect(state.closed).toEqual(['ssh-1', 'web']);
    expect(open()).toEqual(['clinic', 'shell', 'ssh-2']);
  });

  it('locking the team vault closes the sessions opened from it; the personal vault, quick connect and local shell stay', async () => {
    await lockTeamVault(state as unknown as AppStateType, 'tv-clinic');

    expect(state.closed).toEqual(['clinic']);
    expect(open()).toEqual(['shell', 'ssh-1', 'ssh-2', 'web']);
  });

  it('locking the last open vault closes every session, those of no vault too', async () => {
    await lockTeamVault(state as unknown as AppStateType, 'tv-clinic');
    await lockPersonalVaultOf(state as unknown as LockFlowState, 'lin-A');

    expect(open()).toEqual([]);
  });
});
