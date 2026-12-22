// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
// These calls come from external agents, so the switch is on.
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));
vi.mock('../../services/ssh/resolve-auth.js', () => ({ resolveSshAuth: vi.fn(() => ({})), resolveSshAuthSystem: vi.fn(() => ({})) }));
vi.mock('../open-session.js', () => ({
  openSshSession: vi.fn(async () => ({ session_id: 'ssh-new', connection_type: 'ssh', host: '10.0.0.5', port: 22, status: 'connected' })),
  openRdpSession: vi.fn(async () => ({ session_id: 'rdp-new', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', width: 1, height: 1 })),
  openVncSession: vi.fn(),
  buildRdpEngineConfigFromEntry: vi.fn(() => ({})),
}));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest, sessionClaims } = await import('../agent-sessions.js');
const { openRdpSession, openSshSession } = await import('../open-session.js');


const A = { id: 'agent-a', pid: 101, client: 'claude-code' };
const B = { id: 'agent-b', pid: 202, client: 'codex-mcp-client' };

const ENTRIES = [
  { id: 'e-ssh', name: 'Web server', entry_type: 'ssh', host: '10.0.0.5', port: 22, credential_id: null, config: {} },
  { id: 'e-rdp', name: 'Windows box', entry_type: 'rdp', host: 'win', port: null, credential_id: null, config: {} },
  { id: 'e-article', name: 'Overview', entry_type: 'document', host: null, port: null, credential_id: null, parent_entry_id: 'e-ssh', config: { kb: { scope: 'asset', kind: 'overview' } } },
];

const getEntry = (id: string) => {
  const e = ENTRIES.find((x) => x.id === id);
  if (!e) throw new Error('not found');
  return e;
};

/** The one open personal vault, which the tools act on. */
const SELECTED = {
  isUnlocked: (): boolean => true,
  getFilePath: () => '/vaults/mine.conduit',
  contentStamp: () => null,
  listEntries: () => ENTRIES,
  getEntry,
  getEntryMeta: getEntry,
  resolveCredential: () => null,
};
const HELD = { id: 'lin-mine', kind: 'personal', vault: SELECTED, name: null, teamId: null, lockReason: null };

function fakeState() {
  const terminals = new Set(['ssh-1']);
  const rdp = new Map<string, { getDimensions: () => { width: number; height: number } }>();
  const mcpConnections = new Map([
    ['ssh-1', { session_id: 'ssh-1', name: 'Web server', connection_type: 'ssh', host: '10.0.0.5', port: 22, status: 'connected', created_at: 1, origin: { vault: null, entryId: 'e-ssh', openedBy: { kind: 'manual' } } }],
  ]);
  const takenOver = new Set<string>();
  return {
    terminals,
    rdp,
    mcpConnections,
    takenOver,
    sessionDrivers: { isTakenOver: (id: string) => takenOver.has(id) },
    currentVaultPath: '/vaults/mine.conduit',
    openVaults: { list: (kind?: string) => (kind === 'team' ? [] : [HELD]), get: (id: string) => (id === HELD.id ? HELD : null) },
    vault: SELECTED,
    teamVaultManager: { getActiveVaultId: () => null },
    getActiveVault: () => SELECTED,
    terminalManager: {
      listSessions: () => [...terminals],
      isAgentTerminal: () => false,
      isConnected: (id: string) => terminals.has(id),
      sendKeys: vi.fn(async () => ({ bytes_sent: 2 })),
      readBuffer: () => 'screen',
    },
    rdpManager: { get: (id: string) => rdp.get(id) },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

const call = (type: string, payload: Record<string, unknown>, agent: unknown) =>
  handleRequest({ type, payload, agent }, state as unknown as State);

beforeEach(() => {
  vi.mocked(openRdpSession).mockClear();
  vi.mocked(openSshSession).mockClear();
  resetSessionClaimsForTest();
  state = fakeState();
  sessionClaims(state as never, { isProcessAlive: () => true });
});

describe('ConnectionList owner', () => {
  it('marks each active session as yours, another agent\'s, or free', async () => {
    sessionClaims(state as never).claim('ssh-1', A);
    const forA = await call('ConnectionList', {}, A);
    const forB = await call('ConnectionList', {}, B);
    const forOld = await call('ConnectionList', {}, undefined);
    const owner = (res: { payload: unknown }) => (res.payload as { connections: Array<{ id: string; owner?: string }> }).connections.find((c) => c.id === 'ssh-1')?.owner;
    expect(owner(forA)).toBe('you');
    expect(owner(forB)).toBe('other_agent');
    expect(owner(forOld)).toBe('other_agent');
    const saved = (forA.payload as { connections: Array<{ id: string; owner?: string; status: string }> }).connections.find((c) => c.id === 'e-rdp');
    expect(saved).toMatchObject({ status: 'disconnected' });
    expect(saved?.owner).toBeUndefined();
  });
});

describe('ConnectionList knowledge articles', () => {
  it('leaves knowledge articles out of the saved connections', async () => {
    const res = await call('ConnectionList', {}, A);
    expect((res.payload as { connections: Array<{ id: string }> }).connections.map((c) => c.id)).not.toContain('e-article');
  });
});

describe('ConnectionOpenEntry with other agents', () => {
  it('opens a new SSH session for the second agent instead of sharing the first one\'s', async () => {
    sessionClaims(state as never).claim('ssh-1', A);
    const res = await call('ConnectionOpenEntry', { entry_id: 'e-ssh' }, B);
    expect(res).toMatchObject({ type: 'Success', payload: { session_id: 'ssh-new', entry_id: 'e-ssh' } });
    expect(openSshSession).toHaveBeenCalledOnce();
    state.terminals.add('ssh-new');
    expect((await call('TerminalExecute', { session_id: 'ssh-1', command: 'ls' }, B)).payload).toMatchObject({ code: 'SESSION_IN_USE' });
  });

  it('returns the entry\'s free RDP session instead of a second login', async () => {
    state.rdp.set('e-rdp', { getDimensions: () => ({ width: 1280, height: 720 }) });
    state.mcpConnections.set('e-rdp', { session_id: 'e-rdp', name: 'Windows box', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', created_at: 2, origin: { vault: null, entryId: 'e-rdp', openedBy: { kind: 'manual' } } });
    const res = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, A);
    expect(res).toEqual({
      type: 'Success',
      payload: { session_id: 'e-rdp', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', width: 1280, height: 720, entry_id: 'e-rdp', name: 'Windows box', reused: true },
    });
    expect(openRdpSession).not.toHaveBeenCalled();
    expect(sessionClaims(state as never).ownerFor('e-rdp', A)).toBe('you');
  });

  it('refuses to open an RDP entry another agent is working in', async () => {
    state.rdp.set('e-rdp', { getDimensions: () => ({ width: 1, height: 1 }) });
    state.mcpConnections.set('e-rdp', { session_id: 'e-rdp', name: 'Windows box', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', created_at: 2, origin: { vault: null, entryId: 'e-rdp', openedBy: { kind: 'manual' } } });
    sessionClaims(state as never).claim('e-rdp', A);
    const res = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, B);
    expect(res.payload).toMatchObject({ code: 'SESSION_IN_USE', reason: 'other_agent' });
    expect(openRdpSession).not.toHaveBeenCalled();
  });

  it('opens RDP as before for older MCP builds and when nothing is open', async () => {
    expect((await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, A)).payload).toMatchObject({ session_id: 'rdp-new' });
    state.rdp.set('rdp-new', { getDimensions: () => ({ width: 1, height: 1 }) });
    state.mcpConnections.set('rdp-new', { session_id: 'rdp-new', name: 'Windows box', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', created_at: 3, origin: { vault: null, entryId: 'e-rdp', openedBy: { kind: 'manual' } } });
    expect((await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, undefined)).payload).toMatchObject({ session_id: 'rdp-new' });
    expect(openRdpSession).toHaveBeenCalledTimes(2);
  });
});

describe('a session the user took over', () => {
  const write = (agent: unknown) => call('TerminalWrite', { session_id: 'ssh-1', data: [108, 115] }, agent);

  it('refuses every agent\'s acting request with a clear message until Hand back, then works again', async () => {
    state.takenOver.add('ssh-1');
    for (const agent of [A, B, undefined]) {
      const refused = await write(agent);
      expect(refused).toMatchObject({ type: 'Error', payload: { code: 'SESSION_TAKEN_OVER', reason: 'user' } });
      expect((refused.payload as { message: string }).message).toContain('The user took over this session (Web server)');
    }
    expect(state.terminalManager.sendKeys).not.toHaveBeenCalled();

    state.takenOver.delete('ssh-1');
    expect(await write(A)).toEqual({ type: 'Success', payload: { success: true } });
    expect(state.terminalManager.sendKeys).toHaveBeenCalledOnce();
  });

  it('still lets agents read it', async () => {
    state.takenOver.add('ssh-1');
    expect(await call('TerminalReadBuffer', { session_id: 'ssh-1', lines: 10 }, A)).toEqual({ type: 'Success', payload: { content: 'screen' } });
  });

  it('does not count as the agent\'s claim: a refused request leaves the session free', async () => {
    state.takenOver.add('ssh-1');
    await write(A);
    expect(sessionClaims(state as never).ownerFor('ssh-1', B)).toBe('free');
  });

  it('is not handed to an agent opening its RDP entry, and no second login is opened', async () => {
    state.rdp.set('e-rdp', { getDimensions: () => ({ width: 1, height: 1 }) });
    state.mcpConnections.set('e-rdp', { session_id: 'e-rdp', name: 'Windows box', connection_type: 'rdp', host: 'win', port: 3389, status: 'connected', created_at: 2, origin: { vault: null, entryId: 'e-rdp', openedBy: { kind: 'manual' } } });
    state.takenOver.add('e-rdp');
    const res = await call('ConnectionOpenEntry', { entry_id: 'e-rdp' }, A);
    expect(res.payload).toMatchObject({ code: 'SESSION_TAKEN_OVER', reason: 'user' });
    expect(openRdpSession).not.toHaveBeenCalled();
  });
});

describe('the server an agent connects to', () => {
  const identity = { protocol: 'ssh' as const, hop: 'target' as const, host: '10.0.0.5', port: 22, fingerprint: 'SHA256:new', description: 'ssh-ed25519' };

  async function trustSetup() {
    const { HostTrust } = await import('../../services/host-trust/host-trust.js');
    const { ApprovalQueue } = await import('../../services/approval-queue.js');
    const known = new Map<string, { fingerprint: string; description: string; trustedAt: string }>();
    const store = {
      get: (p: string, h: string, port: number) => known.get(`${p} ${h}:${port}`) ?? null,
      remember: (p: string, h: string, port: number, k: { fingerprint: string; description: string; trustedAt: string }) => void known.set(`${p} ${h}:${port}`, k),
    };
    const approvalQueue = new ApprovalQueue();
    Object.assign(state, { hostTrust: new HostTrust(store, { request: vi.fn() }), approvalQueue });
    return { known, approvalQueue };
  }

  type CheckArg = { checkIdentity: (i: typeof identity, s: AbortSignal) => Promise<{ trusted: boolean; message?: string }> };

  it('is not trusted by an agent-opened SSH entry until the user allows its new host key', async () => {
    const { known, approvalQueue } = await trustSetup();
    await call('ConnectionOpenEntry', { entry_id: 'e-ssh' }, A);
    const { checkIdentity } = vi.mocked(openSshSession).mock.calls[0][1] as unknown as CheckArg;

    const verdict = checkIdentity(identity, new AbortController().signal);
    await vi.waitFor(() => expect(approvalQueue.listPending()).toHaveLength(1));
    const question = approvalQueue.listPending()[0];
    expect(question).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'], detail: { type: 'tool_call', tool: 'connection_open_entry', target: 'Web server', reason: 'new_server' } });
    expect((question.detail as { summary: string }).summary).toContain('SHA256:new');
    approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    await expect(verdict).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/did not trust the host key of 10\.0\.0\.5:22/) });
    expect(known.size).toBe(0);
  });

  it('refuses an agent-opened SSH connection whose host key changed, without a question', async () => {
    const { known, approvalQueue } = await trustSetup();
    known.set('ssh 10.0.0.5:22', { fingerprint: 'SHA256:old', description: 'ssh-ed25519', trustedAt: '' });
    await call('ConnectionOpen', { connection_type: 'ssh', host: '10.0.0.5', port: 22, credential_id: null, username: 'root', password: 'pw' }, A);
    const { checkIdentity } = vi.mocked(openSshSession).mock.calls[0][1] as unknown as CheckArg;
    await expect(checkIdentity(identity, new AbortController().signal)).resolves.toMatchObject({ trusted: false });
    expect(approvalQueue.listPending()).toEqual([]);
  });

  it('checks the certificate of an agent-opened RDP connection instead of skipping it', async () => {
    await trustSetup();
    await call('ConnectionOpen', { connection_type: 'rdp', host: 'win', port: 3389, credential_id: null, username: 'admin', password: 'pw' }, A);
    const opts = vi.mocked(openRdpSession).mock.calls[0][1] as unknown as CheckArg & { config: { skipCertVerification: boolean } };
    expect(opts.config.skipCertVerification).toBe(false);
    expect(typeof opts.checkIdentity).toBe('function');
  });
});
