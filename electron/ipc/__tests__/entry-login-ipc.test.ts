// @vitest-environment node
/**
 * Using an entry's login from the window's screens: the window learns who signs in, while the main
 * process copies and types the password itself. No answer holds the password or key, for any entry type.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
const clipboard = { writeText: vi.fn() };
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  clipboard: { write: async ([item]: Array<{ items: Record<string, string> }>) => clipboard.writeText(item.items['text/plain']), readText: async () => '', clear: () => undefined },
  ClipboardItem: class { constructor(readonly items: Record<string, unknown>) {} },
}));

const typed: string[] = [];
vi.mock('../../services/autotype/global-type.js', () => ({
  globalTypeText: async (t: string) => void typed.push(`global:${t}`),
  globalSendTab: async () => void typed.push('global:Tab'),
}));

let state: ReturnType<typeof fakeState>;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { registerEntryLoginHandlers } = await import('../entry-login.js');

const SECRET_PW = 'entry-secret-pw';
const SECRET_KEY = 'entry-secret-key';

const ENTRIES = [
  { id: 'web1', entry_type: 'ssh', created_at: '2026-01-01' },
  { id: 'win', entry_type: 'rdp', created_at: '2026-01-02' },
  { id: 'site', entry_type: 'web', created_at: '2026-01-03' },
  { id: 'later', entry_type: 'ssh', created_at: '2026-01-04' },
  { id: 'nopw', entry_type: 'ssh', created_at: '2026-01-05' },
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
    resolveCredential: (id: string) => ({
      source: 'inline', source_entry_id: id, source_folder_id: null,
      username: 'ana', password: id === 'nopw' ? null : SECRET_PW, domain: null, private_key: id === 'nopw' ? null : SECRET_KEY,
    }),
    getCredential: () => ({ username: 'admin', password: 'picked', domain: null, private_key: null }),
  };
}

let maxConnections = -1;
let refusal: string | null = null;
function fakeState() {
  const openVaults = new OpenVaultRegistry<ReturnType<typeof vault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: vault() });
  const sent: string[] = [];
  return {
    sent,
    openVaults,
    authService: { getAuthState: () => ({ authMode: 'cloud', profile: { tier: { features: { max_connections: maxConnections } } } }) },
    sessionDrivers: { userInputRefusal: () => refusal },
    chatSessionIdle: { touched: () => undefined },
    terminalManager: { write: (id: string, data: Uint8Array) => void sent.push(`${id}:${new TextDecoder().decode(data)}`) },
    rdpManager: {
      get: (id: string) => (id === 'rdp-1' ? {
        isConnected: () => true,
        typeText: async (t: string) => void sent.push(`${id}:${t}`),
        sendKey: (k: string) => void sent.push(`${id}:<${k}>`),
      } : undefined),
    },
    vncManager: {
      get: (id: string) => ({ type: (t: string) => void sent.push(`${id}:${t}`), sendKey: (k: string) => void sent.push(`${id}:<${k}>`) }),
    },
    webManager: {
      markAgentPage: (id: string, mark: string, values: string[], how: string) => void sent.push(`${id}:<marked ${mark} ${how}: ${values.join(',')}>`),
      typeText: async (id: string, t: string) => void sent.push(`${id}:${t}`),
      sendKey: (id: string, k: string) => void sent.push(`${id}:<${k}>`),
    },
  };
}

const invoke = async (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const text = (value: unknown) => JSON.stringify(value) ?? '';

beforeEach(() => {
  handlers.clear();
  typed.length = 0;
  clipboard.writeText.mockReset();
  maxConnections = -1;
  refusal = null;
  state = fakeState();
  registerEntryLoginHandlers();
});

describe("what the window learns of an entry's login", () => {
  it.each(['web1', 'win', 'site'])('for the %s entry: who signs in, never the password or key', async (id) => {
    const answer = await invoke('entry_resolve_credential', { id, vaultId: 'lin-A' });

    expect(answer).toMatchObject({ username: 'ana', has_password: true, has_private_key: true });
    expect(text(answer)).not.toContain(SECRET_PW);
    expect(text(answer)).not.toContain(SECRET_KEY);
  });

  it('refuses an entry the plan has locked', async () => {
    maxConnections = 3;
    await expect(invoke('entry_resolve_credential', { id: 'later', vaultId: 'lin-A' })).rejects.toThrow('This entry is locked.');
  });
});

describe("copying an entry's password", () => {
  it('is done by the main process, and the window gets no password back', async () => {
    const answer = await invoke('entry_copy_password', { id: 'web1', vaultId: 'lin-A' });

    expect(clipboard.writeText).toHaveBeenCalledWith(SECRET_PW);
    expect(answer).toBe(true);
  });

  it('copies nothing when the entry has no password', async () => {
    expect(await invoke('entry_copy_password', { id: 'nopw', vaultId: 'lin-A' })).toBe(false);
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });

  it('refuses an entry the plan has locked', async () => {
    maxConnections = 3;
    await expect(invoke('entry_copy_password', { id: 'later', vaultId: 'lin-A' })).rejects.toThrow('This entry is locked.');
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });
});

describe("typing an entry's login", () => {
  it.each([
    ['ssh', 'term-1'],
    ['local_shell', 'term-1'],
    ['rdp', 'rdp-1'],
    ['vnc', 'vnc-1'],
    ['web', 'web-1'],
  ])('types the username, Tab and password into the %s session', async (sessionType, sessionId) => {
    const answer = await invoke('entry_type_login', { id: 'web1', vaultId: 'lin-A', fields: 'username_tab_password', sessionId, sessionType });

    const tab = sessionType === 'ssh' || sessionType === 'local_shell' ? `${sessionId}:\t` : `${sessionId}:<Tab>`;
    const marked = sessionType === 'web' ? [`${sessionId}:<marked secret keys: ${SECRET_PW}>`] : [];
    expect(state.sent).toEqual([`${sessionId}:ana`, tab, ...marked, `${sessionId}:${SECRET_PW}`]);
    expect(answer).toBeUndefined();
  });

  it('types into the focused app when no session is named', async () => {
    await invoke('entry_type_login', { id: 'win', vaultId: 'lin-A', fields: 'password' });

    expect(typed).toEqual([`global:${SECRET_PW}`]);
  });

  it('refuses a session an agent is driving, and types nothing', async () => {
    refusal = 'An agent is driving this session.';

    await expect(invoke('entry_type_login', { id: 'web1', vaultId: 'lin-A', fields: 'password', sessionId: 'term-1', sessionType: 'ssh' }))
      .rejects.toThrow('An agent is driving this session.');
    expect(state.sent).toEqual([]);
  });

  it('refuses a session type it cannot type into', async () => {
    await expect(invoke('entry_type_login', { id: 'web1', vaultId: 'lin-A', fields: 'password', sessionId: 'x', sessionType: 'document' }))
      .rejects.toThrow('This session does not take typing.');
    await expect(invoke('entry_type_login', { id: 'web1', vaultId: 'lin-A', fields: 'password', sessionId: 'gone', sessionType: 'rdp' }))
      .rejects.toThrow('RDP session not connected');
    expect(state.sent).toEqual([]);
  });

  it('refuses an entry the plan has locked, and a login with no password', async () => {
    await expect(invoke('entry_type_login', { id: 'nopw', vaultId: 'lin-A', fields: 'password' })).rejects.toThrow('No password available');
    maxConnections = 3;
    await expect(invoke('entry_type_login', { id: 'later', vaultId: 'lin-A', fields: 'username' })).rejects.toThrow('This entry is locked.');
    expect(typed).toEqual([]);
  });
});
