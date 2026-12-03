// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const settings: { allow_external_agents?: boolean } = {};

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }) }));

const { handleRequest } = await import('../server.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { externalAgentsSettingChanged } = await import('../external-agents.js');

const OFF_MESSAGE =
  'External agents are turned off in Conduit. To let this program use Conduit\'s tools, ' +
  'turn on "Allow external agents" in Conduit\'s Settings, under AI.';

function fakeState() {
  const touched: string[] = [];
  return {
    touched,
    mcpConnections: new Map(),
    // An open vault, which the external agent approval mode needs before it lets a call through.
    vault: { isUnlocked: () => true },
    currentVaultPath: '/vaults/work.conduit',
    openVaults: { list: () => [], get: () => null },
    teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null },
    getActiveVault: () => {
      touched.push('vault');
      return { isUnlocked: () => true, listEntries: () => [] };
    },
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { listSessions: () => [] },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

const call = (type: string, extra: Record<string, unknown> = {}) =>
  handleRequest({ type, payload: {}, agent: { id: 'agent-a', pid: 101, client: 'claude-code' }, ...extra }, state as unknown as State);

beforeEach(() => {
  resetSessionClaimsForTest();
  delete settings.allow_external_agents;
  state = fakeState();
});

describe('"Allow external agents" switch', () => {
  it('starts off: a call without a session token is refused before any tool runs, with where to turn it on', async () => {
    for (const type of ['ConnectionList', 'EntryList', 'CredentialList', 'TerminalWrite', 'GetTierInfo']) {
      expect(await call(type)).toEqual({ type: 'Error', payload: { code: 'EXTERNAL_AGENTS_OFF', message: OFF_MESSAGE } });
    }
    expect(state.touched).toEqual([]);
  });

  it('lets the same calls through to the next checks while it is on', async () => {
    settings.allow_external_agents = true;
    const res = await call('ConnectionList');
    expect(res.type).toBe('Success');
    expect(state.touched).toContain('vault');
  });

  it('lets an agent Conduit started through with its session token while the switch is off', async () => {
    const token = agentSessionTokens.issue();
    const res = await call('ConnectionList', { token });
    expect(res.type).toBe('Success');
    agentSessionTokens.revoke(token);
  });

  it('counts a wrong or ended session token as outside Conduit', async () => {
    const token = agentSessionTokens.issue();
    agentSessionTokens.revoke(token);
    for (const bad of [token, 'not-a-token', '', 7, null]) {
      expect((await call('ConnectionList', { token: bad })).payload).toMatchObject({ code: 'EXTERNAL_AGENTS_OFF' });
    }
  });

  it('refuses the next call from a program already using Conduit once the switch is turned off', async () => {
    settings.allow_external_agents = true;
    expect((await call('ConnectionList')).type).toBe('Success');
    settings.allow_external_agents = false;
    expect((await call('ConnectionList')).payload).toMatchObject({ code: 'EXTERNAL_AGENTS_OFF' });
  });

  it('denies the questions external agents are waiting on when it is turned off, and only theirs', async () => {
    settings.allow_external_agents = true;
    const queue = new ApprovalQueue();
    const credential = {
      id: 'c1', name: 'Admin login', username: 'admin', password: 'pw', domain: null, private_key: null, totp_secret: null,
      tags: [], credential_type: null, public_key: null, fingerprint: null, totp_issuer: null, totp_label: null,
      totp_algorithm: null, totp_digits: null, totp_period: null, created_at: '', updated_at: '',
    };
    const vault = { isUnlocked: () => true, listEntries: () => [], getCredential: () => credential, getEntryMeta: () => ({ name: 'Admin login', config: {} }) };
    const revealState = {
      ...state, vault, currentVaultPath: '/vaults/work.conduit', getActiveVault: () => vault, approvalQueue: queue,
      openVaults: { list: () => [], get: () => null },
    teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null },
    };
    const reveal = (extra: Record<string, unknown>) =>
      handleRequest({ type: 'CredentialGet', payload: { id: 'c1', reveal: true, purpose: 'log in' }, ...extra }, revealState as unknown as State);
    const token = agentSessionTokens.issue();
    const outside = reveal({ agent: { id: 'x', pid: 5, client: 'some-program' } });
    const ours = reveal({ token });
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(2));

    settings.allow_external_agents = false;
    externalAgentsSettingChanged(true, false, queue);

    // Checked before anything else answers, so a question left waiting fails here instead of hanging.
    expect(queue.listPending().map((q) => q.agent_name)).not.toContain('some-program');
    expect(queue.listPending()).toHaveLength(1);
    queue.denyAll(null);
    const turnedOff = 'External agents were turned off in Conduit.';
    expect((await outside).payload).toMatchObject({ code: 'APPROVAL_DENIED', message: expect.stringContaining(turnedOff) });
    expect((await ours).payload).toMatchObject({ code: 'APPROVAL_DENIED', message: expect.not.stringContaining(turnedOff) });
    agentSessionTokens.revoke(token);
  });

  it('leaves waiting questions alone unless the switch goes from on to off', () => {
    const denied: unknown[] = [];
    const queue = { denyFromOutside: (note: unknown) => denied.push(note) };
    externalAgentsSettingChanged(false, false, queue);
    externalAgentsSettingChanged(false, true, queue);
    externalAgentsSettingChanged(true, true, queue);
    externalAgentsSettingChanged(undefined, undefined, queue);
    expect(denied).toEqual([]);
    externalAgentsSettingChanged(true, undefined, queue);
    expect(denied).toEqual(['External agents were turned off in Conduit.']);
  });

  it('treats anything but true in the settings file as off', async () => {
    (settings as Record<string, unknown>).allow_external_agents = 'yes';
    expect((await call('ConnectionList')).payload).toMatchObject({ code: 'EXTERNAL_AGENTS_OFF' });
  });
});
