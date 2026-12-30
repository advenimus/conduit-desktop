// @vitest-environment node
/**
 * While an agent drives a web session the user only watches: keys and clicks on its pages are
 * stopped before the page sees them, in the main process. The agent's own input still reaches
 * the page. After Take over the user's input goes through.
 */
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type InputEvent = { type: string; x?: number; y?: number; keyCode?: string };

class FakeWebContents extends EventEmitter {
  static nextId = 1;
  readonly id = FakeWebContents.nextId++;
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  /** What reached the page. */
  readonly page: string[] = [];
  url = '';
  setBackgroundThrottling = () => undefined;
  setUserAgent = () => undefined;
  setWindowOpenHandler = () => undefined;
  isDestroyed = () => false;
  getURL = () => this.url;
  getTitle = () => '';
  loadURL = async (url: string) => {
    this.url = url;
  };
  /** As in Electron: the before-events are emitted synchronously, inside the call that sends the input. */
  sendInputEvent = (input: InputEvent) => {
    let stopped = false;
    const event = { preventDefault: () => { stopped = true; } };
    const keyboard = input.type === 'keyDown' || input.type === 'keyUp';
    this.emit(keyboard ? 'before-input-event' : 'before-mouse-event', event, input);
    if (!stopped) this.page.push(input.type);
  };
  /** Input from the user's own keyboard and mouse, which takes the same path in Electron. */
  user = (input: InputEvent) => this.sendInputEvent(input);
}

class FakeView {
  readonly webContents = new FakeWebContents();
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  constructor() {
    views.push(this);
  }
  setBounds(b: typeof this.bounds) {
    this.bounds = { ...b };
  }
  getBounds() {
    return this.bounds;
  }
}

class FakeWindow extends EventEmitter {
  readonly contentView = { addChildView: () => undefined, removeChildView: () => undefined };
  readonly webContents = { send: () => undefined, getZoomFactor: () => 1 };
  isDestroyed = () => false;
  isVisible = () => true;
}

const views: FakeView[] = [];

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp/app', isPackaged: false },
  session: { defaultSession: { on: () => undefined } },
  shell: {},
  BrowserWindow: class {},
  WebContentsView: FakeView,
}));
vi.mock('sharp', () => ({ default: () => ({}) }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));

const { WebSessionManager } = await import('../manager.js');

let agentDrives: boolean;
let manager: InstanceType<typeof WebSessionManager>;

beforeEach(() => {
  views.length = 0;
  agentDrives = true;
  const host = new FakeWindow();
  manager = new WebSessionManager(() => new FakeWindow() as never, { window: () => host as never }, () => !agentDrives);
});

async function open(): Promise<{ sessionId: string; page: FakeWebContents }> {
  const sessionId = manager.createSession('https://app.example.com/');
  await manager.createWebview(sessionId, 0, 0, 800, 600);
  return { sessionId, page: views[views.length - 1].webContents };
}

const USER_INPUT: InputEvent[] = [
  { type: 'mouseDown', x: 5, y: 5 },
  { type: 'mouseUp', x: 5, y: 5 },
  { type: 'mouseMove', x: 6, y: 6 },
  { type: 'keyDown', keyCode: 'A' },
  { type: 'keyUp', keyCode: 'A' },
];

describe('the user\'s input on a web page', () => {
  it('is stopped before the page while the agent drives, and the agent\'s own input reaches it', async () => {
    const { sessionId, page } = await open();
    for (const input of USER_INPUT) page.user(input);
    expect(page.page).toEqual([]);

    manager.click(sessionId, 10, 10);
    manager.sendKey(sessionId, 'Enter');
    manager.mouseMove(sessionId, 3, 4);
    expect(page.page).toEqual(['mouseDown', 'mouseUp', 'keyDown', 'keyUp', 'mouseMove']);
  });

  it('reaches the page once the user drives', async () => {
    const { page } = await open();
    agentDrives = false;
    for (const input of USER_INPUT) page.user(input);
    expect(page.page).toEqual(['mouseDown', 'mouseUp', 'mouseMove', 'keyDown', 'keyUp']);
  });

  it('is stopped on a tab opened later in the session too', async () => {
    const { sessionId } = await open();
    manager.createTab(sessionId, 'https://app.example.com/second');
    const second = views[views.length - 1].webContents;
    second.user({ type: 'mouseDown', x: 1, y: 1 });
    second.user({ type: 'keyDown', keyCode: 'B' });
    expect(second.page).toEqual([]);
  });
});
