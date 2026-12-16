// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSONAL_ID, TEAM, TEAM_ID, touched, twoOpenVaults, type TwoOpenVaults } from './two-open-vaults.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  shell: { openExternal: vi.fn(async () => undefined), openPath: vi.fn(async () => '') },
  app: { getPath: () => '/tmp' },
  clipboard: { write: async () => undefined, readText: async () => '', clear: () => undefined },
  ClipboardItem: class { constructor(readonly items: Record<string, unknown>) {} },
}));

let state: TwoOpenVaults;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));
vi.mock('fs', () => ({ writeFileSync: () => undefined }));

const { registerEntryHandlers } = await import('../entry.js');
const { registerEntryLoginHandlers } = await import('../entry-login.js');
const { registerEntrySecretHandlers } = await import('../entry-secrets.js');
const { VAULT_NOT_OPEN_MESSAGE } = await import('../manual-session.js');
const { NO_VAULT_NAMED_MESSAGE } = await import('../named-vault.js');

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);

beforeEach(() => {
  handlers.clear();
  state = twoOpenVaults();
  registerEntryHandlers();
  registerEntryLoginHandlers();
  registerEntrySecretHandlers();
});

const CALLS: [string, Record<string, unknown>][] = [
  ['entry_list', {}],
  ['entry_get', { id: 'e1' }],
  ['entry_copy_field', { id: 'e1', field: 'password' }],
  ['entry_totp_code', { id: 'e1' }],
  ['entry_create', { name: 'New', entry_type: 'ssh' }],
  ['entry_duplicate', { id: 'e1' }],
  ['entry_update', { id: 'e1', password: 'new' }],
  ['entry_delete', { id: 'e1' }],
  ['entry_move', { id: 'e1', folder_id: 'f1' }],
  ['entry_move', { id: 'e1', parent_entry_id: 'e2' }],
  ['entry_resolve_credential', { id: 'e1' }],
  ['entry_open_external', { id: 'e1' }],
];

describe('entry screens act on the vault they name, with another vault in front', () => {
  it.each(CALLS)('%s reaches only the named vault', async (channel, args) => {
    await invoke(channel, { ...args, vaultId: PERSONAL_ID });

    expect(state.log.length).toBeGreaterThan(0);
    expect(touched(state.log)).toEqual(['A']);
  });

  it.each(CALLS.filter(([c]) => c !== 'entry_list'))('%s refuses a vault that is not open and touches none', async (channel, args) => {
    await expect(invoke(channel, { ...args, vaultId: 'lin-B' })).rejects.toThrow(VAULT_NOT_OPEN_MESSAGE);
    await expect(invoke(channel, { ...args, vaultId: null })).rejects.toThrow(NO_VAULT_NAMED_MESSAGE);

    expect(state.log).toEqual([]);
  });

  it('lists nothing for a vault that is not open', async () => {
    expect(await invoke('entry_list', { vaultId: 'lin-B' })).toEqual([]);
    expect(state.log).toEqual([]);
  });
});

describe('saving a login address pattern', () => {
  it('refuses one that is not a valid expression or too long, and saves nothing', async () => {
    const { LOGIN_PATTERN_INVALID_MESSAGE, LOGIN_PATTERN_TOO_LONG_MESSAGE } = await import('../../services/web/login-pattern.js');
    await expect(invoke('entry_create', { name: 'Web', entry_type: 'web', vaultId: PERSONAL_ID, config: { autofill: { loginUrlPattern: '(' } } })).rejects.toThrow(LOGIN_PATTERN_INVALID_MESSAGE);
    await expect(invoke('entry_update', { id: 'e1', vaultId: PERSONAL_ID, config: { autofill: { loginUrlPattern: 'x'.repeat(257) } } })).rejects.toThrow(LOGIN_PATTERN_TOO_LONG_MESSAGE);
    expect(state.log.filter((call) => !call.endsWith('.isUnlocked'))).toEqual([]);
  });

  it('saves a valid one', async () => {
    await invoke('entry_update', { id: 'e1', vaultId: PERSONAL_ID, config: { autofill: { loginUrlPattern: '/login' } } });
    expect(touched(state.log)).toEqual(['A']);
  });
});

describe('the team audit log follows the named vault', () => {
  it('a change in the personal vault writes no team audit, though a team vault is in front', async () => {
    await invoke('entry_create', { name: 'New', entry_type: 'ssh', vaultId: PERSONAL_ID });
    await invoke('entry_delete', { id: 'e1', vaultId: PERSONAL_ID });

    expect(state.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('a change in a team vault goes to that vault’s team', async () => {
    state.openVaults.activate(PERSONAL_ID);

    await invoke('entry_create', { name: 'New', entry_type: 'ssh', vaultId: TEAM_ID });

    expect(state.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'entry_create', teamId: TEAM, teamVaultId: TEAM_ID }));
  });
});

describe('the connection limit counts the named vault', () => {
  beforeEach(() => {
    state.authService.getAuthState = () =>
      ({ authMode: 'cloud', profile: { tier: { features: { max_connections: 1 } } }, user: { email: 'me@example.com' } }) as never;
  });

  it('a personal vault at its limit refuses a new connection, though a team vault is in front', async () => {
    await expect(invoke('entry_create', { name: 'New', entry_type: 'ssh', vaultId: PERSONAL_ID })).rejects.toThrow('TIER_LIMIT_REACHED');
    await expect(invoke('entry_duplicate', { id: 'e1', vaultId: PERSONAL_ID })).rejects.toThrow('TIER_LIMIT_REACHED');
  });

  it('a team vault is never limited, though a personal vault is in front', async () => {
    state.openVaults.activate(PERSONAL_ID);
    state.teamVaultManager.getActiveVaultId = () => null as never;

    await expect(invoke('entry_create', { name: 'New', entry_type: 'ssh', vaultId: TEAM_ID })).resolves.toBeDefined();
  });

  it('an entry past the limit in the named personal vault keeps its login', async () => {
    const entries = [
      { id: 'old', entry_type: 'ssh', created_at: '2026-01-01' },
      { id: 'new', entry_type: 'ssh', created_at: '2026-02-01' },
    ];
    state.openVaults.close(PERSONAL_ID);
    state.openVaults.open({
      id: PERSONAL_ID,
      kind: 'personal',
      vault: {
        isUnlocked: () => true,
        listEntries: () => entries,
        getEntryMeta: (id: string) => entries.find((e) => e.id === id),
        resolveCredential: () => ({ password: 'pw' }),
      } as never,
    });
    state.openVaults.activate(TEAM_ID);

    await expect(invoke('entry_resolve_credential', { id: 'new', vaultId: PERSONAL_ID })).rejects.toThrow('This entry is locked');
    await expect(invoke('entry_resolve_credential', { id: 'old', vaultId: PERSONAL_ID })).resolves.toMatchObject({ has_password: true });
  });
});

describe('a caller that names no vault', () => {
  it('is refused and reaches no vault, not even the one in front', async () => {
    await expect(invoke('entry_get', { id: 'e1' })).rejects.toThrow(NO_VAULT_NAMED_MESSAGE);

    expect(touched(state.log)).toEqual([]);
  });
});

describe('a password change whose history cannot be kept', () => {
  it('still saves the entry, and says so in the log', async () => {
    state = twoOpenVaults({ personalFailing: ['recordPasswordHistory'] });
    registerEntryHandlers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await invoke('entry_update', { id: 'e1', password: 'new', vaultId: PERSONAL_ID });
    expect(state.log).toContain('A.updateEntry');
    expect(warn).toHaveBeenCalledWith('[entry] the old password could not be kept in the history', { name: 'Error' });
    warn.mockRestore();
  });
});
