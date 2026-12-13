// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeVncServer } from './fake-vnc-server.js';

const sent: { channel: string; payload: unknown }[] = [];
vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) } }],
  },
}));

const { VncSessionManager } = await import('../session.js');

let server: FakeVncServer;
let manager: InstanceType<typeof VncSessionManager>;
let ended: string[];

beforeEach(async () => {
  server = await FakeVncServer.start({ offers: [2], password: 'right' });
  manager = new VncSessionManager();
  ended = [];
  sent.length = 0;
  manager.onSessionEnded((id) => ended.push(id));
});

afterEach(async () => {
  manager.disconnectAll();
  await server.close();
});

async function open(id: string, password = 'right') {
  const session = await manager.create(id, { host: '127.0.0.1', port: server.port, password });
  await manager.connect(id);
  return session;
}

describe('VNC session ends', () => {
  it('reports a session the server disconnects, once, and tells the tab why', async () => {
    await open('screen');

    server.dropAll();

    await vi.waitFor(() => expect(ended).toEqual(['screen']));
    expect(sent).toEqual([
      { channel: 'vnc:status', payload: { sessionId: 'screen', status: 'disconnected', error: 'The VNC server closed the connection.' } },
    ]);
    expect(manager.get('screen')?.state).toBe('disconnected');
  });

  it('reports a session closed by its user or an agent, and every session when all close', async () => {
    await open('a');
    await open('b');

    manager.disconnect('a');
    manager.disconnectAll();

    expect(ended).toEqual(['a', 'b']);
    await vi.waitFor(() => expect(server.connections).toBe(0));
    expect(sent).toEqual([]);
  });

  it('a session closed while it logs in drops the connection the login makes', async () => {
    await manager.create('screen', { host: '127.0.0.1', port: server.port, password: 'right' });
    const connecting = manager.connect('screen');

    manager.disconnect('screen');

    await expect(connecting).rejects.toThrow('The session was closed while it was connecting.');
    expect(manager.get('screen')).toBeUndefined();
    expect(ended).toEqual(['screen']);
    await vi.waitFor(() => expect(server.connections).toBe(0));
  });

  it('a session closed and opened again under the same id is not ended by the old one', async () => {
    await open('screen');
    manager.disconnect('screen');
    await open('screen');
    ended.length = 0;

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(ended).toEqual([]);
  });
});

describe('VNC session login', () => {
  it('logs in from the main process before the session counts as connected', async () => {
    const session = await open('screen');

    expect(session.isConnected).toBe(true);
    expect(session.getInfo()).toMatchObject({ state: 'connected', width: 4, height: 3, serverName: 'fake desktop' });
    expect(server.logins).toEqual([{ type: 2, ok: true }]);
  });

  it('a session whose login fails is not kept, so it can be opened again under the same id', async () => {
    await expect(open('screen', 'wrong')).rejects.toThrow('The VNC server did not accept the login. Check the username and password.');
    expect(manager.get('screen')).toBeUndefined();
    expect(ended).toEqual([]);

    await open('screen');
    expect(manager.get('screen')?.isConnected).toBe(true);
  });
});
