// @vitest-environment node
/**
 * What MCP calls see of the open vaults, through the socket request handler: with one vault open
 * a call reaches it; with several, a call names its vault. The single-vault rule pinned here
 * before (tools act on the one vault in front) is gone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
// Calls from outside programs: the switch is on, and full auto so nothing waits for an answer.
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined }));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { conduitChatToken } = await import('./conduit-chat-token.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { NOT_OWNER_MESSAGE, OPEN_ELSEWHERE_MESSAGE, UPDATE_REQUIRED_MESSAGE } = await import('../vault-guard.js');

const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const NO_VAULT_MESSAGE =
  'No vault is open in Conduit. External agents can use Conduit\'s tools only while a vault is open; ask the user to open one.';

function entry(id: string, name: string) {
  return { id, name, entry_type: 'ssh', host: 'h', port: 22, tags: [], folder_id: null, created_at: 't', updated_at: 't', config: {} };
}

/** Like ConduitVault: while access is blocked (a displacement in progress) it still reports unlocked, and every read throws. */
function fakeVault(name: string, entries: ReturnType<typeof entry>[]) {
  const v = {
    unlocked: true,
    blocked: null as string | null,
    isUnlocked: () => v.unlocked,
    getFilePath: () => `/vaults/${name}.conduit`,
    read<T>(value: () => T): T {
      if (v.blocked !== null) throw Object.assign(new Error('Vault is locked'), { name: 'VaultLockedError', reason: v.blocked });
      return value();
    },
    contentStamp: () => null,
    listEntries: () => v.read(() => entries),
    listFolders: () => v.read(() => []),
    listCredentials: () => v.read(() => []),
    getEntryMeta: (id: string) =>
      v.read(() => {
        const e = entries.find((x) => x.id === id);
        if (!e) throw new Error(`no entry ${id} in ${name}`);
        return e;
      }),
    getEntry: (id: string) => v.getEntryMeta(id),
    resolveCredential: () => null,
  };
  return v;
}

function fakeState() {
  const personal = fakeVault('personal', [entry('p1', 'Personal server')]);
  const team = fakeVault('team', [entry('t1', 'Team server')]);
  const s = {
    personal,
    team,
    teamOpen: false,
    personalLockReason: null as string | null,
    mcpConnections: new SessionRegistry(),
    currentVaultPath: '/vaults/mine.conduit',
    vault: personal,
    teamVaultManager: {
      getActiveVaultId: () => (s.teamOpen ? 'tv-1' : null),
      getActiveVaultName: () => 'Clinic',
    },
    // AppState.getActiveVault: the open team vault, else the personal vault.
    getActiveVault: () => (s.teamOpen ? team : personal),
    // The registry holds the personal vault while it is open or soft-locked, and the team vault while it is open.
    openVaults: {
      list: () => [
        ...(personal.unlocked || s.personalLockReason
          ? [{ id: 'lin-mine', kind: 'personal', vault: personal, name: null, teamId: null, lockReason: s.personalLockReason }]
          : []),
        ...(s.teamOpen ? [{ id: 'tv-1', kind: 'team', vault: team, name: 'Clinic', teamId: 'team-1', lockReason: null }] : []),
      ],
      get: (id: string) => s.openVaults.list().find((o) => o.id === id) ?? null,
    },
    appSync: { hasConflictForEntry: () => false },
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
  return s;
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;
const issued: (() => void)[] = [];

/** A call from a program outside Conduit. */
const outside = (type: string, payload: Record<string, unknown> = {}) =>
  handleRequest({ type, payload, agent: AGENT }, state as unknown as State);

/** A call from an agent Conduit started itself (it carries a session token). */
function own(type: string, payload: Record<string, unknown> = {}) {
  const chat = conduitChatToken();
  issued.push(chat.end);
  return handleRequest({ type, payload, agent: AGENT, token: chat.token }, state as unknown as State);
}

const LIST = { entry_type: null, folder_id: null, tags: null, limit: null };

beforeEach(() => {
  resetSessionClaimsForTest();
  state = fakeState();
});

afterEach(() => {
  for (const end of issued.splice(0)) end();
});

describe('MCP locked errors', () => {
  it('an outside agent with no vault open gets VAULT_LOCKED saying no vault is open, with no reason', async () => {
    state.personal.unlocked = false;
    for (const type of ['EntryList', 'ConnectionList', 'CredentialList']) {
      expect(await outside(type, LIST)).toEqual({ type: 'Error', payload: { code: 'VAULT_LOCKED', message: NO_VAULT_MESSAGE } });
    }
  });

  it.each([
    ['open_elsewhere', OPEN_ELSEWHERE_MESSAGE],
    ['not_owner', NOT_OWNER_MESSAGE],
    ['update_required', UPDATE_REQUIRED_MESSAGE],
  ])('an outside agent sees why the personal vault was soft-locked (%s)', async (reason, message) => {
    state.personal.unlocked = false;
    state.personalLockReason = reason;
    expect(await outside('EntryList', LIST)).toEqual({ type: 'Error', payload: { code: 'VAULT_LOCKED', message, reason } });
  });

  it("a Conduit chat is told no vault is open, before any handler runs", async () => {
    state.personal.unlocked = false;
    const noVault = { code: 'VAULT_LOCKED', message: expect.stringContaining('No vault is open in Conduit.') };
    expect((await own('EntryList', LIST)).payload).toEqual(noVault);
    expect((await own('CredentialList')).payload).toEqual(noVault);
    expect((await own('ConnectionOpenEntry', { entry_id: 'p1' })).payload).toEqual(noVault);
  });

  it('a Conduit agent also sees the soft-lock reason', async () => {
    state.personal.unlocked = false;
    state.personalLockReason = 'open_elsewhere';
    expect((await own('EntrySearch', { query: 'server', entry_type: null, limit: null })).payload).toEqual({
      code: 'VAULT_LOCKED',
      message: OPEN_ELSEWHERE_MESSAGE,
      reason: 'open_elsewhere',
    });
  });

  it('a read that races the displacement answers VAULT_LOCKED with its reason, even though the reply cannot be scrubbed', async () => {
    state.personal.blocked = 'open_elsewhere';
    expect(await outside('EntryList', LIST)).toEqual({
      type: 'Error',
      payload: { code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' },
    });
  });

  it('the plan check still answers with no vault open', async () => {
    state.personal.unlocked = false;
    expect(await outside('GetTierInfo')).toEqual({ type: 'Success', payload: { tier_name: 'free', mcp_daily_quota: -1, authenticated: false } });
  });
});

describe('tools act on the vault they name; with one vault open, on that vault (replaced the single-vault rule)', () => {
  it('with the personal vault open, tools list and read its entries', async () => {
    const res = await outside('EntryList', LIST);
    expect((res.payload as { entries: { id: string }[] }).entries.map((e) => e.id)).toEqual(['p1']);
  });

  it('changed: an open team vault no longer hides the personal vault; a list covers both and a read names its vault', async () => {
    state.teamOpen = true;
    const listed = await outside('EntryList', LIST);
    expect((listed.payload as { entries: { id: string }[] }).entries.map((e) => e.id)).toEqual(['p1', 't1']);
    expect((await outside('EntryGetInfo', { id: 'p1' })).payload).toMatchObject({ code: 'VAULT_REQUIRED' });
    expect((await outside('EntryGetInfo', { id: 'p1', vault: 'lin-mine' })).payload).toMatchObject({ id: 'p1', vault: { id: 'lin-mine', name: 'personal' } });
  });

  it('changed: a soft-lock reason shows for the vault it belongs to, while a team vault is open too', async () => {
    state.teamOpen = true;
    state.team.unlocked = false;
    state.personalLockReason = 'open_elsewhere';
    expect((await own('EntryList', LIST)).payload).toEqual({
      code: 'VAULT_LOCKED',
      message: 'Every open vault is locked: "personal", "Clinic". Ask the user to unlock one in Conduit.',
    });
    expect((await own('EntryGetInfo', { id: 'p1', vault: 'personal' })).payload).toEqual({ code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' });
  });

  it('has_conflict is always false in a team vault, even when the personal sync engine reports one', async () => {
    state.appSync.hasConflictForEntry = () => true;
    expect((await outside('EntryGetInfo', { id: 'p1' })).payload).toMatchObject({ has_conflict: true });
    state.teamOpen = true;
    expect((await outside('EntryGetInfo', { id: 't1', vault: 'Clinic' })).payload).toMatchObject({ has_conflict: false });
  });
});
