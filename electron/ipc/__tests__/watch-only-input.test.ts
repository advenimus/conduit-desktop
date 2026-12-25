// @vitest-environment node
/**
 * While an agent drives a session, the user only watches: every key, click, paste and page action
 * the window sends for that session is refused in the main process. After Take over it goes through.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args: unknown) => unknown>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args: unknown) => unknown) => handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));

/** A manager whose every method records that it was called. */
function recorder(): { calls: string[]; manager: unknown } {
  const calls: string[] = [];
  const session = new Proxy({}, {
    get: (_t, prop) => (prop === 'then' ? undefined : (...args: unknown[]) => {
      calls.push(String(prop));
      return prop === 'isConnected' ? true : prop === 'getRemoteFiles' ? [] : args;
    }),
  });
  const manager = new Proxy({}, {
    get: (_t, prop) => (prop === 'then' ? undefined : (...args: unknown[]) => {
      if (prop === 'get') return session;
      calls.push(String(prop));
      return prop === 'closeTab' ? { lastTab: false } : args;
    }),
  });
  return { calls, manager };
}

const terminal = recorder();
const rdp = recorder();
const vnc = recorder();
const web = recorder();
const drivers = {
  driver: 'agent' as 'agent' | 'user',
  userInputRefusal: (_id: string) => (drivers.driver === 'agent' ? 'An agent is driving this session. You can watch; take over to use it.' : null),
};

const idle = { touched: vi.fn() };

vi.mock('../../services/state.js', () => ({
  AppState: {
    getInstance: () => ({
      terminalManager: terminal.manager,
      rdpManager: rdp.manager,
      vncManager: vnc.manager,
      webManager: web.manager,
      sessionDrivers: drivers,
      chatSessionIdle: idle,
      mcpConnections: { get: () => undefined },
      getMainWindow: () => null,
    }),
  },
}));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/x.sock' }));
vi.mock('../../services/agent-instructions.js', () => ({ getMcpServerPath: () => null }));
vi.mock('../../services/ssh/resolve-auth.js', () => ({ resolveSshAuth: vi.fn(), resolveSshAuthSystem: vi.fn() }));
vi.mock('../settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../web-autofill.js', () => ({ saveAutofillSelectors: vi.fn() }));

const { registerTerminalHandlers } = await import('../terminal.js');
const { registerRdpHandlers } = await import('../rdp.js');
const { registerVncHandlers } = await import('../vnc.js');
const { registerWebHandlers } = await import('../web.js');
registerTerminalHandlers();
registerRdpHandlers();
registerVncHandlers();
registerWebHandlers();

const S = { sessionId: 's-1' };
const USER_INPUT: ReadonlyArray<[string, ReturnType<typeof recorder>, Record<string, unknown>]> = [
  ['terminal_write', terminal, { ...S, data: [108, 115] }],
  ['rdp_click', rdp, { ...S, x: 1, y: 2 }],
  ['rdp_mouse_down', rdp, { ...S, x: 1, y: 2 }],
  ['rdp_mouse_up', rdp, { ...S, x: 1, y: 2 }],
  ['rdp_mouse_move', rdp, { ...S, x: 1, y: 2 }],
  ['rdp_mouse_drag', rdp, { ...S, fromX: 1, fromY: 2, toX: 3, toY: 4 }],
  ['rdp_mouse_scroll', rdp, { ...S, x: 1, y: 2, deltaY: 3 }],
  ['rdp_type', rdp, { ...S, text: 'hi' }],
  ['rdp_send_key', rdp, { ...S, key: 'Enter' }],
  ['rdp_key_down', rdp, { ...S, key: 'a', code: 'KeyA' }],
  ['rdp_key_up', rdp, { ...S, key: 'a', code: 'KeyA' }],
  ['rdp_clipboard_send', rdp, { ...S, text: 'pasted' }],
  ['rdp_clipboard_sync', rdp, S],
  ['vnc_click', vnc, { ...S, x: 1, y: 2 }],
  ['vnc_type', vnc, { ...S, text: 'hi' }],
  ['vnc_send_key', vnc, { ...S, key: 'Enter' }],
  ['vnc_mouse_move', vnc, { ...S, x: 1, y: 2 }],
  ['vnc_mouse_scroll', vnc, { ...S, x: 1, y: 2, deltaY: 3 }],
  ['vnc_key_down', vnc, { ...S, key: 'a', code: 'KeyA' }],
  ['vnc_key_up', vnc, { ...S, key: 'a', code: 'KeyA' }],
  ['vnc_pointer', vnc, { ...S, x: 1, y: 2, buttons: 1 }],
  ['vnc_clipboard_send', vnc, { ...S, text: 'pasted' }],
  ['vnc_clipboard_sync', vnc, S],
  ['web_session_type', web, { ...S, text: 'hi' }],
  ['web_session_send_key', web, { ...S, key: 'Enter' }],
  ['web_session_autofill', web, { ...S, entryId: 'e-1' }],
  ['web_session_navigate', web, { ...S, url: 'https://example.test' }],
  ['web_session_go_back', web, S],
  ['web_session_go_forward', web, S],
  ['web_session_reload', web, S],
  ['web_session_stop', web, S],
  ['web_session_create_tab', web, { ...S, url: 'https://example.test' }],
  ['web_session_close_tab', web, { ...S, tabId: 't-1' }],
  ['web_session_switch_tab', web, { ...S, tabId: 't-1' }],
  ['web_session_start_picker', web, S],
];

const invoke = (channel: string, args: unknown) => Promise.resolve().then(() => handlers.get(channel)!({}, args));

beforeEach(() => {
  for (const r of [terminal, rdp, vnc, web]) r.calls.length = 0;
  idle.touched.mockClear();
});

describe('user input to a session an agent drives', () => {
  it.each(USER_INPUT)('%s is refused and never reaches the session', async (channel, target, args) => {
    drivers.driver = 'agent';
    await expect(invoke(channel, args)).rejects.toThrow('An agent is driving this session. You can watch; take over to use it.');
    expect(target.calls).toEqual([]);
    expect(idle.touched).not.toHaveBeenCalled();
  });

  it.each(USER_INPUT)('%s goes through once the user drives', async (channel, target, args) => {
    drivers.driver = 'user';
    const failure = await invoke(channel, args).then(() => null, (e: Error) => e.message);
    expect(failure).toBeNull();
    // The user's input restarts the wait before an idle chat session closes.
    expect(idle.touched).toHaveBeenCalledWith('s-1');
    // Autofill finds no vault in this fake, so it stops before the page; it was not refused.
    if (channel !== 'web_session_autofill') expect(target.calls.length).toBeGreaterThan(0);
  });

  it('still lets the user resize, read, see and close a session the agent drives', async () => {
    drivers.driver = 'agent';
    await invoke('terminal_resize', { ...S, cols: 80, rows: 24 });
    await invoke('rdp_resize', { ...S, width: 800, height: 600 });
    await invoke('rdp_request_frame', S);
    await invoke('vnc_request_frame', S);
    for (const protocol of ['rdp', 'vnc']) {
      await invoke(`${protocol}_set_on_screen`, { ...S, onScreen: true });
      await invoke(`${protocol}_card_picture`, S);
    }
    await invoke('rdp_keys_release', S);
    await invoke('vnc_keys_release', S);
    await invoke('web_session_hide', S);
    await invoke('rdp_disconnect', S);
    await invoke('web_session_close', S);
    expect(terminal.calls).toContain('resize');
    expect(rdp.calls).toEqual(expect.arrayContaining(['resize', 'fillEmptyCanvas', 'setOnScreen', 'sendMissedPicture', 'releaseKeys', 'remove']));
    expect(vnc.calls).toEqual(['fillEmptyCanvas', 'setOnScreen', 'sendMissedPicture', 'releaseKeys']);
    expect(web.calls).toEqual(expect.arrayContaining(['hideSession', 'closeSession']));
  });
});
