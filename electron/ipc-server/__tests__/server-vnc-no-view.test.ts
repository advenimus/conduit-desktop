// @vitest-environment node
/**
 * Agent VNC tools run through the whole request path on the main-process connection with no
 * window, and Take over still stops them before anything reaches the server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeVncServer } from '../../services/vnc/__tests__/fake-vnc-server.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest, sessionClaims } = await import('../agent-sessions.js');
const { VncSessionManager } = await import('../../services/vnc/session.js');

const ID = 'vnc-1';
const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const VAULT = {
  isUnlocked: (): boolean => true,
  getFilePath: () => '/vaults/mine.conduit',
  listEntries: () => [],
  getEntry: () => { throw new Error('not found'); },
  getEntryMeta: () => { throw new Error('not found'); },
  resolveCredential: () => null,
};
const HELD = { id: 'lin-mine', kind: 'personal', vault: VAULT, name: null, teamId: null, lockReason: null };

let server: FakeVncServer;
let state: ReturnType<typeof fakeState>;

function fakeState(vncManager: InstanceType<typeof VncSessionManager>) {
  const takenOver = new Set<string>();
  return {
    takenOver,
    mcpConnections: new Map([
      [ID, { session_id: ID, name: 'Linux desktop', connection_type: 'vnc', host: '127.0.0.1', port: 5900, status: 'connected', created_at: 1, origin: { vault: null, entryId: null, openedBy: { kind: 'manual' } } }],
    ]),
    sessionDrivers: { isTakenOver: (id: string) => takenOver.has(id) },
    currentVaultPath: '/vaults/mine.conduit',
    openVaults: { list: (kind?: string) => (kind === 'team' ? [] : [HELD]), get: (id: string) => (id === HELD.id ? HELD : null) },
    vault: VAULT,
    teamVaultManager: { getActiveVaultId: () => null },
    getActiveVault: () => VAULT,
    vncManager,
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false },
    rdpManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
}

const call = (type: string, payload: Record<string, unknown>) =>
  handleRequest({ type, payload: { connection_id: ID, ...payload }, agent: AGENT }, state as unknown as Parameters<typeof handleRequest>[1]);

beforeEach(async () => {
  server = await FakeVncServer.start({ offers: [2], password: 'pw', width: 40, height: 30 });
  const vncManager = new VncSessionManager();
  await vncManager.create(ID, { host: '127.0.0.1', port: server.port, password: 'pw' });
  await vncManager.connect(ID);
  resetSessionClaimsForTest();
  state = fakeState(vncManager);
  sessionClaims(state as never, { isProcessAlive: () => true });
});

afterEach(async () => {
  state.vncManager.disconnectAll();
  await server.close();
});

describe('agent VNC tools with no window', () => {
  it('type, click and screenshot reach the server', async () => {
    expect(await call('VncType', { text: 'hi' })).toMatchObject({ type: 'Success' });
    expect(await call('VncClick', { x: 4, y: 5 })).toMatchObject({ type: 'Success' });
    await vi.waitFor(() => expect(state.vncManager.get(ID)!.connection!.frame()).not.toBeNull());
    expect(await call('VncScreenshot', { format: 'png' })).toMatchObject({ type: 'Success', payload: { native_width: 40, native_height: 30 } });

    await vi.waitFor(() => expect(server.keys.filter((k) => k.down).map((k) => k.keysym)).toEqual([0x68, 0x69]));
    await vi.waitFor(() => expect(server.pointer.map((e) => e.mask)).toEqual([0, 1, 0]));
  });

  it('a session the user took over refuses acting tools and sends nothing, but still reads', async () => {
    state.takenOver.add(ID);

    expect(await call('VncType', { text: 'hi' })).toMatchObject({ type: 'Error', payload: { code: 'SESSION_TAKEN_OVER' } });
    expect(await call('VncClick', { x: 4, y: 5 })).toMatchObject({ type: 'Error', payload: { code: 'SESSION_TAKEN_OVER' } });
    expect(await call('VncGetDimensions', {})).toEqual({ type: 'Success', payload: { width: 40, height: 30 } });

    await call('VncMouseMove', { x: 1, y: 1 });
    state.takenOver.delete(ID);
    await call('VncMouseMove', { x: 2, y: 2 });
    await vi.waitFor(() => expect(server.pointer).toEqual([{ x: 2, y: 2, mask: 0 }]));
    expect(server.keys).toEqual([]);
  });
});
