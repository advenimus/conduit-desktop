import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const engineHooks = vi.hoisted(() => ({
  onBitmap: null as null | ((u: { x: number; y: number; width: number; height: number; data: Buffer }) => void),
  onClose: null as null | ((error: string | null) => void),
}));

vi.mock('electron', () => ({ clipboard: { readText: vi.fn(), writeText: vi.fn() } }));
vi.mock('sharp', () => ({ default: vi.fn() }));
vi.mock('../clipboard-files.js', () => ({
  clipboardCall: vi.fn(), clipboardHasFiles: vi.fn(), readClipboardFiles: vi.fn(), writeClipboardFiles: vi.fn(),
}));
vi.mock('../engines/factory.js', () => ({
  createRdpEngine: () => ({
    nativeClipboardActive: false,
    connect: (_config: unknown, onBitmap: typeof engineHooks.onBitmap, onClose: typeof engineHooks.onClose) => {
      engineHooks.onBitmap = onBitmap;
      engineHooks.onClose = onClose;
      return Promise.resolve({ width: 4, height: 2 });
    },
    close: () => Promise.resolve(),
  }),
}));

const { RdpSessionManager } = await import('../session.js');

interface Sent { channel: string; payload: { sessionId: string; regions?: { x: number; y: number; width: number; height: number; data: Buffer }[]; status?: string } }

function fakeWindow() {
  const sent: Sent[] = [];
  let destroyed = false;
  return {
    sent,
    destroy: () => { destroyed = true; },
    isDestroyed: () => destroyed,
    // IPC serializes at send time, so keep a copy as Electron does.
    webContents: {
      send: (channel: string, payload: Sent['payload']) => {
        const regions = payload.regions?.map((r) => ({ ...r, data: Buffer.from(r.data) }));
        sent.push({ channel, payload: { ...payload, ...(regions ? { regions } : {}) } });
      },
    },
  };
}

type FakeWindow = ReturnType<typeof fakeWindow>;

const CONFIG = {
  host: 'desk.test', port: 3389, username: 'u', password: 'p', width: 4, height: 2,
  enableNla: false, skipCertVerification: true,
};

function pixels(width: number, height: number, value: number): Buffer {
  const buf = Buffer.alloc(width * height * 4, value);
  for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
  return buf;
}

async function paint(value: number): Promise<void> {
  engineHooks.onBitmap!({ x: 0, y: 0, width: 4, height: 2, data: pixels(4, 2, value) });
  await vi.advanceTimersByTimeAsync(5);
}

function frames(win: FakeWindow): Sent[] {
  return win.sent.filter((s) => s.channel === 'rdp:frame');
}

let mainWindow: FakeWindow | null;

beforeEach(() => {
  vi.useFakeTimers();
  mainWindow = null;
  engineHooks.onBitmap = null;
  engineHooks.onClose = null;
});

afterEach(() => {
  vi.useRealTimers();
});

async function openWithNoWindow() {
  const manager = new RdpSessionManager(() => mainWindow);
  const session = manager.create('agent-rdp', CONFIG);
  await session.connect();
  return session;
}

describe('an RDP session and the main window', () => {
  it('opened with no window, sends its current frame and then live frames to a window opened later', async () => {
    const session = await openWithNoWindow();
    await paint(7);

    mainWindow = fakeWindow();
    session.sendFullFrame();
    await paint(9);

    const got = frames(mainWindow);
    expect(got).toHaveLength(2);
    expect(got[0].payload.regions![0].data.equals(pixels(4, 2, 7))).toBe(true);
    expect(got[1].payload.regions![0].data.equals(pixels(4, 2, 9))).toBe(true);
  });

  it('sends to the new main window when the window is recreated, and never to the old one', async () => {
    const first = fakeWindow();
    mainWindow = first;
    await openWithNoWindow();
    await paint(1);

    first.destroy();
    const second = fakeWindow();
    mainWindow = second;
    await paint(2);
    engineHooks.onClose!('server went away');

    expect(frames(first)).toHaveLength(1);
    expect(frames(second)).toHaveLength(1);
    expect(second.sent.find((s) => s.channel === 'rdp:status')?.payload.status).toBe('disconnected');
  });

  it('keeps its frame buffer current with no window, so an agent can still take a screenshot', async () => {
    const session = await openWithNoWindow();
    await paint(5);

    expect(session.getFrameData().equals(pixels(4, 2, 5))).toBe(true);
  });
});
