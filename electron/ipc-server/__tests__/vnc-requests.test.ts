// @vitest-environment node
/**
 * Agent VNC requests act on the session's main-process connection: they reach the server with no
 * window and no tab open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { FakeVncServer } from '../../services/vnc/__tests__/fake-vnc-server.js';

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

const { handleVncRequest } = await import('../handlers/vnc.js');
const { VncSessionManager } = await import('../../services/vnc/session.js');

const ID = 'vnc-1';
let server: FakeVncServer;
let state: { vncManager: InstanceType<typeof VncSessionManager> };

beforeEach(async () => {
  server = await FakeVncServer.start({ offers: [2], password: 'pw', width: 40, height: 30 });
  state = { vncManager: new VncSessionManager() };
  await state.vncManager.create(ID, { host: '127.0.0.1', port: server.port, password: 'pw' });
  await state.vncManager.connect(ID);
});

afterEach(async () => {
  state.vncManager.disconnectAll();
  await server.close();
});

const call = (type: string, payload: Record<string, unknown>) =>
  handleVncRequest({ type, payload: { connection_id: ID, ...payload } }, state as never);

const SHIFT = 0xffe1;
const press = (keysym: number) => [{ keysym, down: true }, { keysym, down: false }];

describe('agent VNC requests with no view', () => {
  it('vnc_type types each character, holding Shift for shifted ones', async () => {
    expect(await call('VncType', { text: 'aB!' })).toEqual({ type: 'Success', payload: { success: true } });

    await vi.waitFor(() => expect(server.keys).toHaveLength(10));
    expect(server.keys).toEqual([
      ...press(0x61),
      { keysym: SHIFT, down: true }, ...press(0x42), { keysym: SHIFT, down: false },
      { keysym: SHIFT, down: true }, ...press(0x21), { keysym: SHIFT, down: false },
    ]);
  });

  it('vnc_click moves there, presses and releases the button', async () => {
    await call('VncClick', { x: 12, y: 7, button: 'right', double_click: false });

    await vi.waitFor(() => expect(server.pointer).toHaveLength(3));
    expect(server.pointer).toEqual([{ x: 12, y: 7, mask: 0 }, { x: 12, y: 7, mask: 4 }, { x: 12, y: 7, mask: 0 }]);
  });

  it('a double click presses the left button twice', async () => {
    await call('VncClick', { x: 3, y: 4, double_click: true });

    await vi.waitFor(() => expect(server.pointer).toHaveLength(5));
    expect(server.pointer.map((e) => e.mask)).toEqual([0, 1, 0, 1, 0]);
  });

  it('vnc_mouse_move moves with no button held', async () => {
    await call('VncMouseMove', { x: 20, y: 10 });

    await vi.waitFor(() => expect(server.pointer).toEqual([{ x: 20, y: 10, mask: 0 }]));
  });

  it('vnc_mouse_scroll turns the wheel one notch a unit, positive up', async () => {
    await call('VncMouseScroll', { x: 5, y: 6, delta: 2, vertical: true });
    await call('VncMouseScroll', { x: 5, y: 6, delta: -1, vertical: true });
    await call('VncMouseScroll', { x: 5, y: 6, delta: 1, vertical: false });

    await vi.waitFor(() => expect(server.pointer).toHaveLength(8));
    expect(server.pointer.map((e) => e.mask)).toEqual([8, 0, 8, 0, 16, 0, 32, 0]);
    expect(server.pointer.every((e) => e.x === 5 && e.y === 6)).toBe(true);
  });

  it('vnc_mouse_drag holds the button from start to end', async () => {
    await call('VncMouseDrag', { from_x: 0, from_y: 0, to_x: 10, to_y: 20, button: 'left' });

    await vi.waitFor(() => expect(server.pointer.at(-1)).toEqual({ x: 10, y: 20, mask: 0 }));
    expect(server.pointer.slice(0, 2)).toEqual([{ x: 0, y: 0, mask: 0 }, { x: 0, y: 0, mask: 1 }]);
    const held = server.pointer.slice(1, -1);
    expect(held.every((e) => e.mask === 1)).toBe(true);
    expect(held.at(-1)).toEqual({ x: 10, y: 20, mask: 1 });
    expect(held.length).toBeGreaterThan(2);
  });

  it('pointer coordinates stay on the screen', async () => {
    await call('VncMouseMove', { x: -5, y: 900 });

    await vi.waitFor(() => expect(server.pointer).toEqual([{ x: 0, y: 29, mask: 0 }]));
  });

  it('vnc_send_key presses a named key with its modifiers held around it', async () => {
    await call('VncSendKey', { key: 'Delete', modifiers: ['ctrl', 'alt'], action: 'press' });

    await vi.waitFor(() => expect(server.keys).toHaveLength(6));
    expect(server.keys).toEqual([
      { keysym: 0xffe3, down: true }, { keysym: 0xffe9, down: true },
      ...press(0xffff),
      { keysym: 0xffe9, down: false }, { keysym: 0xffe3, down: false },
    ]);
  });

  it('vnc_send_key down and up hold a key between two calls', async () => {
    await call('VncSendKey', { key: 'a', modifiers: ['shift'], action: 'down' });
    await call('VncSendKey', { key: 'a', modifiers: ['shift'], action: 'up' });

    await vi.waitFor(() => expect(server.keys).toHaveLength(4));
    expect(server.keys).toEqual([
      { keysym: SHIFT, down: true }, { keysym: 0x61, down: true },
      { keysym: 0x61, down: false }, { keysym: SHIFT, down: false },
    ]);
  });

  it('vnc_send_key refuses a key it does not know and sends nothing', async () => {
    const res = await call('VncSendKey', { key: 'NoSuchKey', modifiers: ['ctrl'] });

    expect(res).toMatchObject({ type: 'Error', payload: { code: 'INVALID_ARGUMENT', message: expect.stringContaining('NoSuchKey') } });
    await call('VncType', { text: 'z' });
    await vi.waitFor(() => expect(server.keys).toEqual(press(0x7a)));
  });

  it('vnc_screenshot reads the picture the main process holds, lossless as PNG', async () => {
    await vi.waitFor(() => expect(state.vncManager.get(ID)!.connection!.frame()).not.toBeNull());

    const res = await call('VncScreenshot', { format: 'png', quality: 85, max_width: null });

    expect(res).toMatchObject({ type: 'Success', payload: { image_width: 40, image_height: 30, native_width: 40, native_height: 30 } });
    const image = Buffer.from((res.payload as { image: string }).image, 'base64');
    const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.format]).toEqual([40, 30, 'raw']);
    expect([...data.subarray(0, 3)]).toEqual([0x33, 0x66, 0x99]);
  });

  it('vnc_screenshot honours max_width and JPEG', async () => {
    await vi.waitFor(() => expect(state.vncManager.get(ID)!.connection!.frame()).not.toBeNull());

    const res = await call('VncScreenshot', { format: 'jpeg', quality: 40, max_width: 20 });

    expect(res).toMatchObject({ type: 'Success', payload: { image_width: 20, image_height: 15, native_width: 40, native_height: 30 } });
    const meta = await sharp(Buffer.from((res.payload as { image: string }).image, 'base64')).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 20, 15]);
  });

  it('a screenshot taken straight after the session opens waits for the first picture', async () => {
    const res = await call('VncScreenshot', { format: 'png' });

    expect(res).toMatchObject({ type: 'Success', payload: { image_width: 40, image_height: 30 } });
  });

  it('vnc_get_dimensions reads the screen size from the connection', async () => {
    expect(await call('VncGetDimensions', {})).toEqual({ type: 'Success', payload: { width: 40, height: 30 } });
  });

  it('a session that is not open is not found', async () => {
    const res = await handleVncRequest({ type: 'VncClick', payload: { connection_id: 'nope', x: 1, y: 1 } }, state as never);
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'NOT_FOUND' } });
  });

  it('a session the server ended acts no more', async () => {
    server.dropAll();
    await vi.waitFor(() => expect(state.vncManager.get(ID)!.isConnected).toBe(false));

    expect(await call('VncType', { text: 'a' })).toMatchObject({ type: 'Error', payload: { code: 'NOT_CONNECTED' } });
  });
});
