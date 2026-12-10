// @vitest-environment node
/**
 * The VNC tab is a viewer of the main-process connection: frames go to the window, and the user's
 * own keys, pointer and clipboard go on the same connection.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeVncServer } from './fake-vnc-server.js';

const clipboard = vi.hoisted(() => ({ text: '' }));
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  clipboard: {
    readText: () => clipboard.text,
    writeText: (text: string) => {
      clipboard.text = text;
    },
  },
}));

const { VncSessionManager } = await import('../session.js');

interface Region { x: number; y: number; width: number; height: number; data: Buffer }
interface Sent { channel: string; payload: { sessionId: string; width?: number; height?: number; regions?: Region[] } }

function fakeWindow() {
  const sent: Sent[] = [];
  return {
    sent,
    isDestroyed: () => false,
    webContents: { send: (channel: string, payload: Sent['payload']) => sent.push({ channel, payload }) },
  };
}

const PASSWORD = 'view-test-pw';
let server: FakeVncServer;
let win: ReturnType<typeof fakeWindow>;
let manager: InstanceType<typeof VncSessionManager>;

beforeEach(async () => {
  server = await FakeVncServer.start({ offers: [2], password: PASSWORD, width: 4, height: 3 });
  win = fakeWindow();
  manager = new VncSessionManager(() => win);
  clipboard.text = '';
});

afterEach(async () => {
  manager.disconnectAll();
  await server.close();
});

async function open(id = 's1') {
  await manager.create(id, { host: '127.0.0.1', port: server.port, password: PASSWORD });
  await manager.connect(id);
  return manager.getOrThrow(id);
}

const frames = () => win.sent.filter((s) => s.channel === 'vnc:frame');
const firstPixel = (region: Region) => [region.data[0], region.data[1], region.data[2], region.data[3]];

describe('VNC tab drawn from the main process', () => {
  it('sends the screen the server paints to the window, as RGBA regions with the screen size', async () => {
    await open();

    await vi.waitFor(() => expect(frames().length).toBeGreaterThan(0));
    const frame = frames().at(-1)!.payload;
    expect(frame).toMatchObject({ sessionId: 's1', width: 4, height: 3 });
    expect(frame.regions).toHaveLength(1);
    expect(frame.regions![0]).toMatchObject({ x: 0, y: 0, width: 4, height: 3 });
    expect(firstPixel(frame.regions![0]!)).toEqual([0x33, 0x66, 0x99, 255]);

    server.paint([0x10, 0x20, 0x30]);
    await vi.waitFor(() => expect(firstPixel(frames().at(-1)!.payload.regions![0]!)).toEqual([0x10, 0x20, 0x30, 255]));
  });

  it('sends the whole current screen when the tab asks for it', async () => {
    const session = await open();
    await vi.waitFor(() => expect(frames().length).toBeGreaterThan(0));
    win.sent.length = 0;

    session.sendFullFrame();

    expect(frames()).toHaveLength(1);
    expect(frames()[0]!.payload.regions![0]).toMatchObject({ x: 0, y: 0, width: 4, height: 3 });
  });

  it('never sends the password to the window', async () => {
    const session = await open();
    await vi.waitFor(() => expect(frames().length).toBeGreaterThan(0));
    session.sendFullFrame();

    const everything = JSON.stringify(win.sent, (_k, v) => (Buffer.isBuffer(v) || ArrayBuffer.isView(v) ? undefined : v));
    expect(everything).not.toContain(PASSWORD);
    expect(JSON.stringify(session.getInfo())).not.toContain(PASSWORD);
  });
});

function serverCutText(text: string): Buffer {
  const body = Buffer.from(text, 'latin1');
  const head = Buffer.alloc(8);
  head[0] = 3;
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
}

describe('the user\'s own input on the VNC tab', () => {
  it('sends keys on the session\'s connection, each going up with the keysym it went down with', async () => {
    const session = await open();

    session.keyDown({ key: 'Shift', code: 'ShiftLeft', location: 1 });
    session.keyDown({ key: 'A', code: 'KeyA' });
    session.keyUp({ key: 'Shift', code: 'ShiftLeft', location: 1 });
    session.keyUp({ key: 'a', code: 'KeyA' });

    await vi.waitFor(() => expect(server.keys).toHaveLength(4));
    expect(server.keys).toEqual([
      { keysym: 0xffe1, down: true },
      { keysym: 0x41, down: true },
      { keysym: 0xffe1, down: false },
      { keysym: 0x41, down: false },
    ]);
  });

  it('lets held keys go when the tab loses focus', async () => {
    const session = await open();
    session.keyDown({ key: 'Control', code: 'ControlLeft', location: 1 });

    session.releaseKeys();

    await vi.waitFor(() => expect(server.keys).toEqual([{ keysym: 0xffe3, down: true }, { keysym: 0xffe3, down: false }]));
  });

  it('sends the pointer with the buttons the user holds, in VNC button order', async () => {
    const session = await open();

    // Browser buttons: 1 left, 2 right, 4 middle. VNC: 1 left, 2 middle, 4 right.
    session.pointer(1, 2, 2);
    session.pointer(3, 1, 1 | 4);
    session.pointer(9, 9, 0);

    await vi.waitFor(() => expect(server.pointer).toHaveLength(3));
    expect(server.pointer).toEqual([
      { x: 1, y: 2, mask: 4 },
      { x: 3, y: 1, mask: 3 },
      { x: 3, y: 2, mask: 0 },
    ]);
  });

  it('sends the local clipboard to the server once until it changes', async () => {
    const session = await open();
    clipboard.text = 'from this computer';

    session.syncClipboard();
    session.syncClipboard();
    session.sendClipboard('pasted');

    await vi.waitFor(() => expect(server.clipboard).toEqual(['from this computer', 'pasted']));
  });

  it('puts the server\'s clipboard on the local clipboard, tells the tab, and does not send it back', async () => {
    const session = await open();

    server.sendToAll(serverCutText('from the remote desktop'));

    await vi.waitFor(() => expect(clipboard.text).toBe('from the remote desktop'));
    expect(win.sent.filter((s) => s.channel === 'vnc:clipboard')).toEqual([{ channel: 'vnc:clipboard', payload: { sessionId: 's1' } }]);
    session.syncClipboard();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.clipboard).toEqual([]);
  });

  it('refuses input once the session has ended', async () => {
    const session = await open();
    manager.disconnect('s1');

    expect(() => session.keyDown({ key: 'a', code: 'KeyA' })).toThrow('VNC session not connected');
    expect(() => session.pointer(1, 1, 0)).toThrow('VNC session not connected');
  });
});
