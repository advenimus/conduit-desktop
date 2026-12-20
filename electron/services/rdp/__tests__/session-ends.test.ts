import { describe, it, expect, beforeEach, vi } from 'vitest';

const engine = vi.hoisted(() => ({
  closers: [] as ((error: string | null) => void)[],
  failNext: null as string | null,
  closeCallsBack: false,
}));

vi.mock('electron', () => ({ clipboard: { readText: vi.fn(), writeText: vi.fn() } }));
vi.mock('sharp', () => ({ default: vi.fn() }));
vi.mock('../clipboard-files.js', () => ({
  clipboardCall: vi.fn(), clipboardHasFiles: vi.fn(), readClipboardFiles: vi.fn(), writeClipboardFiles: vi.fn(),
}));
vi.mock('../engines/factory.js', () => ({
  createRdpEngine: () => {
    let onClose: (error: string | null) => void = () => {};
    return {
      nativeClipboardActive: false,
      connect: (_config: unknown, _onBitmap: unknown, close: (error: string | null) => void) => {
        onClose = close;
        engine.closers.push(close);
        if (engine.failNext) {
          const error = engine.failNext;
          engine.failNext = null;
          close(error);
          return new Promise(() => {});
        }
        return Promise.resolve({ width: 4, height: 2 });
      },
      close: () => {
        if (engine.closeCallsBack) onClose(null);
        return Promise.resolve();
      },
    };
  },
}));

const { RdpSessionManager } = await import('../session.js');

const CONFIG = {
  host: 'desk.test', port: 3389, username: 'u', password: 'p', width: 4, height: 2,
  enableNla: false, skipCertVerification: true,
};

let manager: InstanceType<typeof RdpSessionManager>;
let ended: string[];

beforeEach(() => {
  engine.closers = [];
  engine.failNext = null;
  engine.closeCallsBack = false;
  manager = new RdpSessionManager();
  ended = [];
  manager.onSessionEnded((id) => ended.push(id));
});

describe('RDP session ends', () => {
  it('reports a session the server disconnects, once', async () => {
    await manager.create('desk', CONFIG).connect();

    engine.closers[0](null);
    engine.closers[0]('again');

    expect(ended).toEqual(['desk']);
  });

  it('reports a session closed by its user or an agent, once even when the engine calls back on close', async () => {
    engine.closeCallsBack = true;
    await manager.create('desk', CONFIG).connect();

    await manager.remove('desk');

    expect(ended).toEqual(['desk']);
  });

  it('reports nothing for a session that never connected', async () => {
    engine.failNext = 'refused';
    await expect(manager.create('desk', CONFIG).connect()).rejects.toThrow('refused');

    expect(ended).toEqual([]);
  });

  it('a session replaced under the same id does not end its successor', async () => {
    await manager.create('desk', CONFIG).connect();
    await manager.create('desk', CONFIG).connect();

    engine.closers[0](null);
    expect(ended).toEqual([]);

    engine.closers[1](null);
    expect(ended).toEqual(['desk']);
  });
});
