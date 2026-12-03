import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('../ws-bridge.js', () => ({
  VncWsBridgeManager: class {
    async create(sessionId: string) {
      return { wsUrl: `ws://127.0.0.1/${sessionId}` };
    }
    destroy() {}
    destroyAll() {}
  },
}));

const { VncSessionManager } = await import('../session.js');

const CONFIG = { host: 'screen.test', port: 5900 };

let manager: InstanceType<typeof VncSessionManager>;
let ended: string[];

beforeEach(() => {
  manager = new VncSessionManager();
  ended = [];
  manager.onSessionEnded((id) => ended.push(id));
});

async function open(id: string) {
  const session = await manager.create(id, CONFIG);
  await manager.connect(id);
  session.notifyConnected(800, 600, 'screen');
  return session;
}

describe('VNC session ends', () => {
  it('reports a session the server disconnects, once', async () => {
    const session = await open('screen');

    session.notifyDisconnected('Connection lost');
    session.notifyDisconnected();

    expect(ended).toEqual(['screen']);
  });

  it('reports a session closed by its user or an agent, and every session when all close', async () => {
    await open('a');
    await open('b');

    manager.disconnect('a');
    manager.disconnectAll();

    expect(ended).toEqual(['a', 'b']);
  });

  it('a session closed and opened again under the same id is not ended by the old one', async () => {
    const old = await open('screen');
    manager.disconnect('screen');
    await open('screen');

    old.notifyDisconnected();

    expect(ended).toEqual(['screen']);
  });
});
