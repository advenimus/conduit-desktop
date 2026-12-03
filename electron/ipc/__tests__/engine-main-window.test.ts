// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../services/state.js';

const handlers = new Map<string, (event: unknown, args: unknown) => Promise<unknown>>();
const windows = vi.hoisted(() => ({ all: [] as unknown[] }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  app: { isPackaged: false, getAppPath: () => '/app' },
  shell: { openPath: vi.fn() },
  BrowserWindow: { getAllWindows: () => windows.all, getFocusedWindow: () => windows.all[0] ?? null },
}));
vi.mock('../settings.js', () => ({ readSettings: () => ({}), writeSettings: () => undefined }));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/conduit.sock' }));

const { registerEngineHandlers } = await import('../engine.js');

function fakeWindow() {
  return { isDestroyed: () => false, webContents: { send: vi.fn() } };
}

type Emit = (event: unknown) => void;

function setup() {
  let current: ReturnType<typeof fakeWindow> | null = null;
  let emit: Emit = () => {};
  let finishTurn: () => void = () => {};
  const engineManager = {
    setMcpServerPath: vi.fn(),
    setMcpGateCheck: vi.fn(),
    initializeAll: () => new Promise(() => {}),
    prepareForEdit: async () => undefined,
    sendMessage: (_type: string, _id: string, _msg: string, onEvent: Emit) => {
      emit = onEvent;
      return new Promise<void>((resolve) => { finishTurn = resolve; });
    },
  };
  const state = { engineManager, mcpGatekeeper: { isAllowed: () => true }, getMainWindow: () => current };
  registerEngineHandlers(state as unknown as AppState);
  return {
    setMain: (w: ReturnType<typeof fakeWindow> | null) => { current = w; },
    emit: (event: unknown) => emit(event),
    finishTurn: () => finishTurn(),
  };
}

const streamed = (win: ReturnType<typeof fakeWindow>) =>
  win.webContents.send.mock.calls.filter(([channel]) => channel === 'ai:engine-stream').map(([, payload]) => payload);

describe('chat streaming reaches the main window', () => {
  for (const channel of ['engine_send_message', 'engine_edit_message', 'engine_retry_message']) {
    it(`${channel}: with another window opened first, events go to the main window only`, async () => {
      const t = setup();
      const picker = fakeWindow();
      const main = fakeWindow();
      windows.all = [picker, main];
      t.setMain(main);

      const turn = handlers.get(channel)!(null, { engineType: 'claude-code', sessionId: 's1', message: 'hi', newMessage: 'hi', userMessage: 'hi', messageIndex: 0 });
      await Promise.resolve();
      await Promise.resolve();
      t.emit({ type: 'text', text: 'hello' });
      t.finishTurn();
      await turn;

      expect(streamed(main)).toEqual([{ sessionId: 's1', engineType: 'claude-code', event: { type: 'text', text: 'hello' } }]);
      expect(streamed(picker)).toEqual([]);
    });
  }

  it('a window recreated during a turn gets the rest of the turn', async () => {
    const t = setup();
    const before = fakeWindow();
    const after = fakeWindow();
    windows.all = [before];
    t.setMain(before);

    const turn = handlers.get('engine_send_message')!(null, { engineType: 'codex', sessionId: 's2', message: 'hi' });
    t.emit({ type: 'text', text: 'one' });
    t.setMain(after);
    windows.all = [before, after];
    t.emit({ type: 'text', text: 'two' });
    t.finishTurn();
    await turn;

    expect(streamed(before).map((p) => (p as { event: { text: string } }).event.text)).toEqual(['one']);
    expect(streamed(after).map((p) => (p as { event: { text: string } }).event.text)).toEqual(['two']);
  });
});
