// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));

let state: ReturnType<typeof fakeState>;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

const { SessionRegistry } = await import('../../services/session-record.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { registerWebHandlers } = await import('../web.js');

function fakeVault(autofill: Record<string, unknown>) {
  const entry = { id: 'e-site', name: 'Router admin', entry_type: 'web', host: 'https://router.lan', port: null, config: { autofill } as Record<string, unknown> };
  return {
    entry,
    isUnlocked: () => true,
    getEntryMeta: (id: string) => {
      if (id !== entry.id) throw new Error(`Entry not found: ${id}`);
      return entry;
    },
    updateEntry: (_id: string, input: { config: Record<string, unknown> }) => {
      entry.config = input.config;
      return entry;
    },
    runNonInteractive: <T>(fn: () => T) => fn(),
  };
}

/** The web session came from the personal vault; a team vault with the same entry id is in front. */
function fakeState() {
  const personal = fakeVault({ enabled: false });
  const team = fakeVault({ enabled: true, usernameSelector: '#team' });
  const openVaults = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  openVaults.open({ id: 'lin-A', kind: 'personal', vault: personal });
  openVaults.open({ id: 'tv-clinic', kind: 'team', vault: team, teamId: 'team-1' });
  const mcpConnections = new SessionRegistry();
  mcpConnections.register({
    session_id: 'web-1', name: 'Router admin', connection_type: 'web', host: null, port: null, status: 'connected', created_at: 0,
    origin: { vault: { kind: 'personal', vaultId: 'lin-A' }, entryId: 'e-site', openedBy: { kind: 'manual' } },
  });
  return {
    personal,
    team,
    openVaults,
    mcpConnections,
    getActiveVault: () => team,
    getMainWindow: () => null,
    webManager: { onPageLoaded: null as unknown },
  };
}

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);

beforeEach(() => {
  handlers.clear();
  state = fakeState();
  registerWebHandlers();
});

describe('autofill settings of a web session use the vault the session came from', () => {
  it('reads the autofill config from that vault, not the one in front', async () => {
    expect(await invoke('web_session_get_autofill_config', { sessionId: 'web-1', entryId: 'e-site' })).toEqual({ enabled: false });
  });

  it('saves picked selectors into that vault, not the one in front', async () => {
    await invoke('web_session_save_autofill_selectors', { sessionId: 'web-1', entryId: 'e-site', selectors: { usernameSelector: '#user' } });

    expect(state.personal.entry.config.autofill).toEqual({ enabled: true, usernameSelector: '#user' });
    expect(state.team.entry.config.autofill).toEqual({ enabled: true, usernameSelector: '#team' });
  });

  it('refuses to save once that vault is locked, and reads no config', async () => {
    state.openVaults.setLockReason('lin-A', 'open_elsewhere');

    await expect(
      invoke('web_session_save_autofill_selectors', { sessionId: 'web-1', entryId: 'e-site', selectors: { usernameSelector: '#user' } }),
    ).rejects.toThrow('This vault is not open. Unlock it and try again.');
    expect(await invoke('web_session_get_autofill_config', { sessionId: 'web-1', entryId: 'e-site' })).toBeNull();
    expect(state.team.entry.config.autofill).toEqual({ enabled: true, usernameSelector: '#team' });
  });

  it('refuses a session it does not know', async () => {
    await expect(
      invoke('web_session_save_autofill_selectors', { sessionId: 'nope', entryId: 'e-site', selectors: {} }),
    ).rejects.toThrow('This vault is not open. Unlock it and try again.');
  });
});
