import { beforeEach, describe, expect, it, vi } from 'vitest';

const engine = vi.hoisted(() => ({ events: [] as string[], close: null as null | ((error: string | null) => void) }));

vi.mock('electron', () => ({ clipboard: { readText: vi.fn(), writeText: vi.fn() } }));
vi.mock('sharp', () => ({ default: vi.fn() }));
vi.mock('../clipboard-files.js', () => ({
  clipboardCall: vi.fn(), clipboardHasFiles: vi.fn(), readClipboardFiles: vi.fn(), writeClipboardFiles: vi.fn(),
}));
vi.mock('../engines/factory.js', () => ({
  createRdpEngine: () => ({
    nativeClipboardActive: false,
    connect: (_config: unknown, _onBitmap: unknown, onClose: typeof engine.close) => {
      engine.close = onClose;
      return Promise.resolve({ width: 4, height: 2 });
    },
    keyDown: (scancode: number, extended: boolean) => engine.events.push(`down ${scancode.toString(16)}${extended ? ' ext' : ''}`),
    keyUp: (scancode: number, extended: boolean) => engine.events.push(`up ${scancode.toString(16)}${extended ? ' ext' : ''}`),
    close: () => Promise.resolve(),
  }),
}));

const { RdpSession } = await import('../session.js');

async function connected(): Promise<InstanceType<typeof RdpSession>> {
  const session = new RdpSession('s1', {
    host: 'desk.test', port: 3389, username: 'u', password: 'p', width: 4, height: 2,
    enableNla: false, skipCertVerification: true,
  });
  await session.connect();
  return session;
}

beforeEach(() => {
  engine.events.length = 0;
});

describe('keys the user holds on an RDP screen', () => {
  it('go up once when they are let go of all together', async () => {
    const session = await connected();
    session.keyDown('Alt', 'AltLeft');
    session.keyDown('Alt', 'AltRight');
    session.releaseKeys();
    session.releaseKeys();
    expect(engine.events).toEqual(['down 38', 'down 38 ext', 'up 38', 'up 38 ext']);
  });

  it('are not sent up again when they went up already, or repeated while held', async () => {
    const session = await connected();
    session.keyDown('a', 'KeyA');
    session.keyUp('a', 'KeyA');
    session.keyDown('Shift', 'ShiftLeft');
    session.keyDown('Shift', 'ShiftLeft');
    engine.events.length = 0;
    session.releaseKeys();
    expect(engine.events).toEqual(['up 2a']);
  });

  it('are forgotten when the connection has closed', async () => {
    const session = await connected();
    session.keyDown('Alt', 'AltLeft');
    engine.close!(null);
    engine.events.length = 0;
    expect(() => session.releaseKeys()).not.toThrow();
    expect(engine.events).toEqual([]);
  });
});
