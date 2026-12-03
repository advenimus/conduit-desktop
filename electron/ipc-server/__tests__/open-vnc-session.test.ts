// @vitest-environment node
/**
 * An agent's VNC session logs in from the main process: it opens with no window at all, reports
 * the screen size, and a failed login opens nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeVncServer } from '../../services/vnc/__tests__/fake-vnc-server.js';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: async () => undefined }));

const { openVncSession } = await import('../open-session.js');
const { VncSessionManager } = await import('../../services/vnc/session.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { followSessionEnds } = await import('../../services/session-ends.js');

let server: FakeVncServer;
let state: { vncManager: InstanceType<typeof VncSessionManager>; mcpConnections: InstanceType<typeof SessionRegistry> };
const origin = { vault: null, entryId: null, openedBy: MANUAL };

beforeEach(async () => {
  server = await FakeVncServer.start({ offers: [30, 2], username: 'ana', password: 'pw' });
  state = { vncManager: new VncSessionManager(), mcpConnections: new SessionRegistry() };
  followSessionEnds(state.mcpConnections, [state.vncManager]);
});

afterEach(async () => {
  state.vncManager.disconnectAll();
  await server.close();
});

function open(password: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- only the managers this path uses
  return openVncSession(state as any, { host: '127.0.0.1', port: server.port, username: 'ana', password, name: 'Mac mini', origin });
}

describe('opening a VNC session for an agent', () => {
  it('logs in, reports the screen size and keeps a picture with no window', async () => {
    const opened = await open('pw');

    expect(opened).toMatchObject({ connection_type: 'vnc', status: 'connected', width: 4, height: 3 });
    expect(server.logins).toEqual([{ type: 30, username: 'ana', password: 'pw', ok: true }]);
    expect(state.mcpConnections.has(opened.session_id)).toBe(true);
    const connection = state.vncManager.get(opened.session_id)!.connection!;
    await vi.waitFor(() => expect(connection.frame()).not.toBeNull());
  });

  it('a failed login opens nothing and says why', async () => {
    await expect(open('nope')).rejects.toThrow('The VNC server did not accept the login.');

    expect(state.mcpConnections.size).toBe(0);
    expect(state.vncManager.list()).toEqual([]);
  });

  it('the session leaves the record when the server ends it', async () => {
    const opened = await open('pw');

    server.dropAll();

    await vi.waitFor(() => expect(state.mcpConnections.has(opened.session_id)).toBe(false));
  });
});
