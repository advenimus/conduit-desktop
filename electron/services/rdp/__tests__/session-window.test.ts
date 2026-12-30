import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const engineHooks = vi.hoisted(() => ({
  onBitmap: null as null | ((u: { x: number; y: number; width: number; height: number; data: Buffer }) => void),
  onClose: null as null | ((error: string | null, ended: boolean) => void),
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
  let visible = true;
  const listeners = new Map<string, () => void>();
  return {
    sent,
    destroy: () => { destroyed = true; },
    isDestroyed: () => destroyed,
    hide: () => { visible = false; },
    show: () => { visible = true; listeners.get('show')?.(); },
    isVisible: () => visible,
    isMinimized: () => false,
    on: (event: string, listener: () => void) => listeners.set(event, listener),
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

describe('an RDP tab nobody sees', () => {
  /** An open session whose first picture went out while it was on screen. */
  async function openDrawn() {
    const window = fakeWindow();
    mainWindow = window;
    const session = await openWithNoWindow();
    await paint(1);
    window.sent.length = 0;
    return { session, window };
  }

  it('is sent nothing when the screen changes, and the whole current picture when it is shown again', async () => {
    const { session, window } = await openDrawn();
    session.setOnScreen(false);
    await paint(2);
    engineHooks.onBitmap!({ x: 1, y: 0, width: 2, height: 1, data: pixels(2, 1, 3) });
    await vi.advanceTimersByTimeAsync(5);
    expect(frames(window)).toEqual([]);
    expect(session.getFrameData().subarray(0, 8).equals(Buffer.from([2, 2, 2, 255, 3, 3, 3, 255]))).toBe(true);

    session.setOnScreen(true);
    expect(frames(window)).toHaveLength(1);
    const [region] = frames(window)[0].payload.regions!;
    expect(region).toMatchObject({ x: 0, y: 0, width: 4, height: 2 });
    expect(region.data.subarray(0, 8).equals(Buffer.from([2, 2, 2, 255, 3, 3, 3, 255]))).toBe(true);
  });

  it('gives a session card the whole current picture, and only when the screen changed since the last one', async () => {
    const { session, window } = await openDrawn();
    session.setOnScreen(false);
    expect(session.sendMissedPicture()).toBe(false);

    await paint(4);
    expect(session.sendMissedPicture()).toBe(true);
    expect(session.sendMissedPicture()).toBe(false);
    expect(frames(window)).toHaveLength(1);
    expect(frames(window)[0].payload.regions![0].data.equals(pixels(4, 2, 4))).toBe(true);
  });

  it('is sent nothing when it opens empty out of sight, and a session card then gets its picture', async () => {
    const { session, window } = await openDrawn();
    session.setOnScreen(false);

    session.fillEmptyCanvas();
    expect(frames(window)).toEqual([]);

    expect(session.sendMissedPicture()).toBe(true);
    expect(frames(window)).toHaveLength(1);
  });

  it('gives the current picture to a tab shown in a window opened after the old one went away', async () => {
    const { session, window: first } = await openDrawn();
    session.setOnScreen(false);
    first.destroy();
    await paint(5);

    const second = fakeWindow();
    mainWindow = second;
    session.setOnScreen(true);
    await paint(6);

    expect(frames(first)).toEqual([]);
    expect(frames(second).map((f) => f.payload.regions![0].data[0])).toEqual([5, 6]);
  });
});

describe('an RDP session and the main window', () => {
  it('sends nothing to a hidden window, and the current picture when it shows again', async () => {
    const window = fakeWindow();
    mainWindow = window;
    const manager = new RdpSessionManager(() => mainWindow);
    manager.watchMainWindow(window);
    const session = manager.create('desk', CONFIG);
    await session.connect();
    await paint(1);
    window.sent.length = 0;

    window.hide();
    await paint(2);
    expect(session.sendMissedPicture()).toBe(false);
    expect(frames(window)).toEqual([]);
    expect(session.getFrameData().equals(pixels(4, 2, 2))).toBe(true);

    window.show();
    expect(frames(window)).toHaveLength(1);
    expect(frames(window)[0].payload.regions![0].data.equals(pixels(4, 2, 2))).toBe(true);
  });

  it('opened with no window, sends its current frame and then live frames to a window opened later', async () => {
    const session = await openWithNoWindow();
    await paint(7);

    mainWindow = fakeWindow();
    session.fillEmptyCanvas();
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
    engineHooks.onClose!('server went away', false);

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

describe('an RDP session the server ends', () => {
  it.each([true, false])('tells the window whether that was on purpose (%s)', async (ended) => {
    const window = fakeWindow();
    mainWindow = window;
    await openWithNoWindow();

    engineHooks.onClose!(null, ended);

    expect(window.sent.filter((s) => s.channel === 'rdp:status').map((s) => s.payload)).toEqual([
      { sessionId: 'agent-rdp', status: 'disconnected', error: null, ended },
    ]);
  });
});
