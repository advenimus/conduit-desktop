// @vitest-environment node
/**
 * The VNC tab's IPC: opening a session from an entry reads its login from the vault in the main
 * process, nothing the window gets back holds the password, and the tab's own input reaches the session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState as AppStateType } from '../../services/state.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
  BrowserWindow: class {},
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
}));

const { AppState } = await import('../../services/state.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { registerVncHandlers } = await import('../vnc.js');

const ENTRY_PW = 'entry-secret-pw';
const PICKED_PW = 'picked-secret-pw';

function vault() {
  const entries = [
    { id: 'mac', name: 'Mac mini', entry_type: 'vnc', host: 'mac.lan', port: 5900, created_at: '2026-01-01' },
    { id: 'cred-1', name: 'Admin', entry_type: 'credential', created_at: '2026-01-02' },
    { id: 'second', name: 'Second', entry_type: 'vnc', created_at: '2026-01-03' },
  ];
  return {
    isUnlocked: () => true,
    getEntryMeta: (id: string) => {
      const e = entries.find((x) => x.id === id);
      if (!e) throw new Error(`Entry not found: ${id}`);
      return e;
    },
    listEntries: () => entries,
    resolveCredential: () => ({ username: 'ana', password: ENTRY_PW }),
    getCredential: () => ({ username: 'admin', password: PICKED_PW }),
  };
}

const created: { id: string; config: Record<string, unknown> }[] = [];
const session = {
  getInfo: () => ({ id: 's1', state: 'connected', host: 'mac.lan', port: 5900, width: 800, height: 600, serverName: 'mac' }),
  calls: [] as unknown[][],
};
const record = (name: string) => (...args: unknown[]) => void session.calls.push([name, ...args]);
Object.assign(session, {
  keyDown: record('keyDown'),
  keyUp: record('keyUp'),
  releaseKeys: record('releaseKeys'),
  pointer: record('pointer'),
  syncClipboard: record('syncClipboard'),
  sendClipboard: record('sendClipboard'),
  fillEmptyCanvas: record('fillEmptyCanvas'),
  setOnScreen: record('setOnScreen'),
  sendMissedPicture: record('sendMissedPicture'),
  isConnected: true,
});

let maxConnections = -1;
function fakeState() {
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: vault() });
  return {
    openVaults,
    mcpConnections: new SessionRegistry(),
    sessionDrivers: { userInputRefusal: () => null },
    chatSessionIdle: { touched: () => undefined },
    authService: { getAuthState: () => ({ authMode: 'cloud', profile: { tier: { features: { max_connections: maxConnections } } } }) },
    vncManager: {
      create: async (id: string, config: Record<string, unknown>) => void created.push({ id, config }),
      connect: async () => undefined,
      getOrThrow: () => session,
      get: () => session,
      disconnect: () => undefined,
    },
  };
}

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const text = (value: unknown) => JSON.stringify(value) ?? '';

beforeEach(() => {
  handlers.clear();
  created.length = 0;
  session.calls.length = 0;
  maxConnections = -1;
  vi.spyOn(AppState, 'getInstance').mockReturnValue(fakeState() as unknown as AppStateType);
  registerVncHandlers();
});

describe('opening a VNC session from an entry', () => {
  it('logs in with the login read from the vault, and hands the window no password', async () => {
    const result = await invoke('vnc_connect', { sessionId: 's1', host: 'mac.lan', vaultId: 'lin-A', entryId: 'mac' });

    expect(created).toEqual([{ id: 's1', config: { host: 'mac.lan', port: 5900, username: 'ana', password: ENTRY_PW } }]);
    expect(result).toMatchObject({ id: 's1', width: 800, height: 600 });
    expect(text(result)).not.toContain(ENTRY_PW);
  });

  it('logs in with the stored login the user picked, read from the vault', async () => {
    await invoke('vnc_connect', { sessionId: 's1', host: 'mac.lan', vaultId: 'lin-A', entryId: 'mac', credentialId: 'cred-1' });

    expect(created[0]!.config).toMatchObject({ username: 'admin', password: PICKED_PW });
  });

  it('ignores a password the window sends for an entry', async () => {
    await invoke('vnc_connect', { sessionId: 's1', host: 'mac.lan', vaultId: 'lin-A', entryId: 'mac', password: 'from-window' });

    expect(created[0]!.config).toMatchObject({ password: ENTRY_PW });
  });

  it('uses what the user typed for a quick connect', async () => {
    await invoke('vnc_connect', { sessionId: 'q', host: 'typed.lan', port: 5901, password: 'typed-pw' });

    expect(created).toEqual([{ id: 'q', config: { host: 'typed.lan', port: 5901, password: 'typed-pw' } }]);
  });

  it('refuses an entry the plan has locked, before anything connects', async () => {
    maxConnections = 1;

    await expect(invoke('vnc_connect', { sessionId: 's2', host: 'h', vaultId: 'lin-A', entryId: 'second' })).rejects.toThrow('This entry is locked.');
    expect(created).toEqual([]);
  });

  it('has no channel that hands the window the login', () => {
    expect(handlers.has('vnc_get_ws_info')).toBe(false);
  });
});

describe('the VNC tab\'s own input', () => {
  it.each([
    ['vnc_key_down', { key: 'a', code: 'KeyA', location: 0, metaKey: false }, ['keyDown', { key: 'a', code: 'KeyA', location: 0, metaKey: false }]],
    ['vnc_key_up', { key: 'a', code: 'KeyA', location: 0, metaKey: false }, ['keyUp', { key: 'a', code: 'KeyA', location: 0, metaKey: false }]],
    ['vnc_keys_release', {}, ['releaseKeys']],
    ['vnc_pointer', { x: 10, y: 20, buttons: 1 }, ['pointer', 10, 20, 1]],
    ['vnc_clipboard_sync', {}, ['syncClipboard']],
    ['vnc_clipboard_send', { text: 'pasted' }, ['sendClipboard', 'pasted']],
    ['vnc_request_frame', {}, ['fillEmptyCanvas']],
    ['vnc_set_on_screen', { onScreen: false }, ['setOnScreen', false]],
    ['vnc_card_picture', {}, ['sendMissedPicture']],
  ])('%s reaches the session', async (channel, args, call) => {
    await invoke(channel, { sessionId: 's1', ...args });

    expect(session.calls).toEqual([call]);
  });
});
