// @vitest-environment node
/**
 * Opening a VNC session from an entry: the window sends only ids and the main process reads the
 * entry's login, or the stored login the user picked, from the vault.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
}));

let state: ReturnType<typeof fakeState>;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

const { SessionRegistry } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { registerVncHandlers } = await import('../vnc.js');

const ENTRIES = [
  { id: 'mac', name: 'Mac', entry_type: 'vnc', host: 'mac.lan', port: 5900, created_at: '2026-01-01', config: {} },
  { id: 'cred-1', name: 'Admin', entry_type: 'credential', credential_type: null, created_at: '2026-01-02', config: {} },
  { id: 'later', name: 'Later', entry_type: 'vnc', host: 'later.lan', port: 5900, created_at: '2026-01-03', config: {} },
];

function vault() {
  return {
    isUnlocked: () => true,
    getEntryMeta: (id: string) => {
      const e = ENTRIES.find((x) => x.id === id);
      if (!e) throw new Error(`Entry not found: ${id}`);
      return e;
    },
    listEntries: () => ENTRIES,
    resolveCredential: () => ({ source: 'inline', source_entry_id: 'mac', username: 'ana', password: 'vnc-entry-pw', domain: null, private_key: null }),
    getCredential: () => ({ username: 'admin', password: 'vnc-picked-pw', domain: null, private_key: null }),
  };
}

let maxConnections = -1;
function fakeState() {
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: vault() });
  const created: Record<string, unknown>[] = [];
  const session = { getInfo: () => ({ id: 's1' }) };
  return {
    created,
    openVaults,
    mcpConnections: new SessionRegistry(),
    authService: { getAuthState: () => ({ authMode: 'cloud', profile: { tier: { features: { max_connections: maxConnections } } } }) },
    vncManager: {
      create: async (_id: string, config: Record<string, unknown>) => void created.push(config),
      connect: async () => ({ wsUrl: 'ws://127.0.0.1:1' }),
      getOrThrow: () => session,
    },
  };
}

const connect = (args: Record<string, unknown>) => handlers.get('vnc_connect')!({}, { sessionId: 's1', host: 'typed.lan', ...args });

beforeEach(() => {
  handlers.clear();
  maxConnections = -1;
  state = fakeState();
  registerVncHandlers();
});

describe('opening a VNC entry', () => {
  it("signs in with the entry's login read from the vault, not one the window sends", async () => {
    await connect({ vaultId: 'lin-A', entryId: 'mac', password: 'window-pw', username: 'x' });
    expect(state.created[0]).toMatchObject({ username: 'ana', password: 'vnc-entry-pw' });
  });

  it("connects to the entry's address read from the vault, not one the window sends", async () => {
    await connect({ vaultId: 'lin-A', entryId: 'mac', port: 5999 });
    expect(state.created[0]).toMatchObject({ host: 'mac.lan', port: 5900 });
    expect(state.mcpConnections.get('s1')).toMatchObject({ host: 'mac.lan', port: 5900 });
  });

  it('signs in with the stored login the user picked', async () => {
    await connect({ vaultId: 'lin-A', entryId: 'mac', credentialId: 'cred-1' });
    expect(state.created[0]).toMatchObject({ username: 'admin', password: 'vnc-picked-pw' });
  });

  it('refuses an entry the plan has locked', async () => {
    maxConnections = 1;
    await expect(connect({ vaultId: 'lin-A', entryId: 'later' })).rejects.toThrow('This entry is locked.');
    expect(state.created).toEqual([]);
  });

  it('uses what the user typed for a quick connect', async () => {
    await connect({ password: 'typed-pw' });
    expect(state.created[0]).toMatchObject({ host: 'typed.lan', password: 'typed-pw' });
  });
});
