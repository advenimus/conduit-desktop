// @vitest-environment node
// On the socket, with the real session managers: a connection an agent opens takes its time, and by then
// its reply can be stopped, its chat ended or its call gone. The connection is then closed again and
// nothing of it is kept or shown, so no later "close sessions" can miss it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeVncServer } from '../../services/vnc/__tests__/fake-vnc-server.js';

const fakes = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  /** `held`: the server on the far side answers once this settles. `up`: the connections open to it. */
  const far = { held: Promise.resolve(), up: 0 };
  class FakeSsh extends EventEmitter {
    async connect() {
      far.up += 1;
      await far.held;
    }
    write() {}
    resize() {}
    close() {
      far.up -= 1;
      this.emit('close');
    }
  }
  const rdpEngine = () => ({
    connect: async () => {
      far.up += 1;
      await far.held;
      return { width: 4, height: 3 };
    },
    close: async () => {
      far.up -= 1;
    },
  });
  return { far, FakeSsh, rdpEngine, shown: vi.fn() };
});

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, clipboard: {}, BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: fakes.shown } }) }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));
vi.mock('../../services/ssh/client.js', () => ({ SshSession: fakes.FakeSsh }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined, createRdpEngine: fakes.rdpEngine }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { conduitChatToken } = await import('./conduit-chat-token.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { replyStops } = await import('../../services/chats/reply-stops.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { TerminalManager } = await import('../../services/terminal/manager.js');
const { RdpSessionManager } = await import('../../services/rdp/session.js');
const { VncSessionManager } = await import('../../services/vnc/session.js');

let vnc: FakeVncServer;
let answer: () => void;
let chat: ReturnType<typeof conduitChatToken>;
let connection: AbortController;
let state: ReturnType<typeof appState>;

function appState() {
  const vncManager = new VncSessionManager();
  const login = vncManager.connect.bind(vncManager);
  vi.spyOn(vncManager, 'connect').mockImplementation(async (id) => {
    await login(id);
    await fakes.far.held;
  });
  return {
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault({ isUnlocked: () => true, contentStamp: () => null, listEntries: () => [] }),
    mcpConnections: new SessionRegistry(),
    terminalManager: new TerminalManager(() => null),
    rdpManager: new RdpSessionManager(),
    vncManager,
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
    sessionDrivers: { isTakenOver: () => false },
    hostTrust: { forAgent: () => async () => ({ trusted: true }) },
  };
}

beforeEach(async () => {
  vnc = await FakeVncServer.start({ offers: [2], password: 'pw' });
  fakes.far.held = new Promise((resolve) => (answer = resolve));
  fakes.far.up = 0;
  fakes.shown.mockClear();
  chat = conduitChatToken();
  connection = new AbortController();
  state = appState();
});

afterEach(async () => {
  answer();
  chat.end();
  state.terminalManager.dispose();
  state.vncManager.disconnectAll();
  await state.rdpManager.closeAll();
  await vnc.close();
});

const agent = { id: 'agent-a', pid: 1, client: 'claude-code' };
const open = (type: string, by: { token?: string } = { token: chat.token }) =>
  handleRequest(
    { type: 'ConnectionOpen', payload: { connection_type: type, host: '127.0.0.1', port: type === 'vnc' ? vnc.port : 22, credential_id: null, username: 'root', password: 'pw' }, agent, ...by },
    state as never,
    connection.signal,
  );

const PROTOCOLS = [
  { type: 'ssh', up: () => fakes.far.up, held: () => state.terminalManager.listSessions().length },
  { type: 'rdp', up: () => fakes.far.up, held: () => state.rdpManager.list().length },
  { type: 'vnc', up: () => vnc.connections, held: () => state.vncManager.list().length },
];

const LEAVES: ReadonlyArray<[string, string, () => void]> = [
  ['the user pressed Stop', 'CHAT_ENDED', () => void replyStops.during(toolCallPasses.chatOf(chat.token)!.id, () => true, async () => {})],
  ['the chat ended', 'CHAT_ENDED', () => chat.end()],
  ['the call was given up', 'CALLER_GONE', () => connection.abort()],
];

describe.each(PROTOCOLS)('a $type connection an agent opens', ({ type, up, held }) => {
  it.each(LEAVES)('is closed again when %s while it connected, and never kept or shown', async (_how, code, leave) => {
    const opening = open(type);
    await vi.waitFor(() => expect(up()).toBe(1));
    leave();
    answer();
    expect(await opening).toMatchObject({ type: 'Error', payload: { code } });
    await vi.waitFor(() => expect(up()).toBe(0));
    expect([held(), state.mcpConnections.size]).toEqual([0, 0]);
    expect(fakes.shown).not.toHaveBeenCalled();
  });

  it.each([['a chat', () => ({ token: chat.token })], ['an outside agent', () => ({})]])('stays open for %s that waited for it', async (_who, by) => {
    const opening = open(type, by());
    await vi.waitFor(() => expect(up()).toBe(1));
    answer();
    expect(await opening).toMatchObject({ type: 'Success', payload: { connection_type: type, status: 'connected' } });
    expect([up(), held(), state.mcpConnections.size]).toEqual([1, 1, 1]);
    expect(fakes.shown).toHaveBeenCalledOnce();
  });
});

it('keeps nothing of an RDP connection that failed', async () => {
  const opening = open('rdp');
  fakes.far.held = Promise.reject(new Error('refused'));
  fakes.far.held.catch(() => {});
  expect(await opening).toMatchObject({ type: 'Error', payload: { code: 'RDP_ERROR' } });
  expect([state.rdpManager.list().length, state.mcpConnections.size]).toEqual([0, 0]);
});

it('logs a connection nobody waits for that could not be closed, and still says why the call was refused', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(state.rdpManager, 'remove').mockRejectedValueOnce(new Error('stuck'));
  const opening = open('rdp');
  await vi.waitFor(() => expect(fakes.far.up).toBe(1));
  chat.end();
  answer();
  expect(await opening).toMatchObject({ type: 'Error', payload: { code: 'CHAT_ENDED' } });
  expect(warned).toHaveBeenCalledWith(expect.stringContaining('could not be closed'), expect.anything());
  warned.mockRestore();
});
