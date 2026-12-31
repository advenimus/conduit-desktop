// @vitest-environment node
// On the socket: a call that was allowed can still wait, or go out letter by letter. Once its chat ended,
// the user stopped its reply, or its connection closed, nothing more of it goes out. The next reply's
// calls run as ever.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings: Record<string, unknown> = {};
const fakes = vi.hoisted(() => {
  const state: { typed: string[]; print: (data: string) => void; rdpReady: Promise<void> } = { typed: [], print: () => {}, rdpReady: Promise.resolve() };
  return state;
});

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => true }));
vi.mock('../../services/rdp/engines/factory.js', () => ({ ensureFreeRdpReady: () => fakes.rdpReady }));
vi.mock('../../services/terminal/pty.js', () => ({
  parseShellType: () => 'default',
  createLocalPty: () => ({
    file: '/bin/bash',
    kill: () => {},
    pty: {
      onData: (listener: (data: string) => void) => { fakes.print = listener; },
      onExit: () => {},
      write: (data: string) => void fakes.typed.push(data),
      resize: () => {},
    },
  }),
}));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { replyStops } = await import('../../services/chats/reply-stops.js');
const { MANUAL, SessionRegistry } = await import('../../services/session-record.js');
const { TerminalManager } = await import('../../services/terminal/manager.js');
const { sendText } = await import('../../services/rdp/input.js');
const { inCheckedDocument } = await import('../../services/web/page-document.js');

const RDP = 'rdp-1';
const WEB = 'web-1';
const LEFT_SHIFT = 0x2a;
const PROMPT = '$ ';
const OWNER = '20000000-0000-4000-8000-000000000001';
const LOGIN = '20000000-0000-4000-8000-000000000002';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** One of Conduit's chats with a reply that runs, and the ways a call of it stops being wanted. */
function chatOf(mode: 'full_auto' | 'ask') {
  const chat = { id: `chat-${Math.random()}`, name: 'Restart the clinic server' };
  const agent = agentSessionTokens.issue();
  const passes = toolCallPasses.register(agent, () => chat);
  chatApprovals.begin(chat.id, mode, () => {});
  const connection = new AbortController();
  let stopping = false;
  return {
    agent,
    connection,
    /** Ends as the reply does. */
    pressStop: () => {
      stopping = true;
      const stopped = replyStops.during(chat.id, () => stopping, async () => {});
      return async () => {
        await stopped;
        stopping = false;
      };
    },
    /** A Stop that found no reply to stop, or could not stop it. */
    stopInVain: (failure?: Error, until: Promise<void> = Promise.resolve()) =>
      replyStops.during(chat.id, () => false, async () => {
        await until;
        if (failure) throw failure;
      }),
    end: () => passes.release(),
    forget: () => {
      passes.release();
      chatApprovals.end(chat.id);
      agentSessionTokens.revoke(agent);
    },
  };
}

type Chat = ReturnType<typeof chatOf>;

function fakeState() {
  const reached: string[] = [];
  const desktop = {
    isConnected: () => true,
    typeText: async (text: string, delayMs: number) => {
      const letters = [...text];
      await sendText({ sendKeyEventScancode: (code, isPressed) => void (isPressed && code !== LEFT_SHIFT && reached.push(letters.shift() ?? '?')) }, text, delayMs);
    },
    sendKey: (key: string) => void reached.push(`<${key}>`),
  };
  const terminalManager = new TerminalManager(() => null);
  const shell = terminalManager.createLocalShell(null, null);
  terminalManager.startReading(shell);
  const mcpConnections = new SessionRegistry();
  for (const [session_id, connection_type] of [[RDP, 'rdp'], [WEB, 'web'], [shell, 'local_shell']] as const) {
    mcpConnections.register({ session_id, name: session_id, connection_type, host: null, port: null, status: 'connected', created_at: Date.now(), origin: { vault: null, entryId: null, openedBy: MANUAL } });
  }
  const entries = [{ id: OWNER, name: 'web-01', entry_type: 'ssh', host: 'web-01.lan', config: {}, notes: '' }, { id: LOGIN, name: 'admin', entry_type: 'credential', host: null, config: {}, notes: '' }];
  const written: string[] = [];
  const vault = {
    isUnlocked: () => true,
    contentStamp: () => null,
    getEncryptionKey: () => Buffer.alloc(32, 7),
    listEntries: () => entries,
    getEntryMeta: (id: string) => entries.find((e) => e.id === id),
    runNonInteractive: <T>(act: () => T) => act(),
    createEntry: (entry: { name: string }) => {
      written.push(entry.name);
      return { id: 'new', ...entry };
    },
    updateEntry: () => void written.push('update'),
  };
  /** Holds what the page guard, or the page itself, waits for before input goes in. */
  const page = { guard: Promise.resolve(), loading: false, loaded: () => {}, clicked: 0 };
  const contents = {
    isDestroyed: () => false,
    getURL: () => 'https://nas.lan/',
    isLoadingMainFrame: () => page.loading,
    once: (event: string, listener: () => void) => {
      if (event === 'did-stop-loading') page.loaded = listener;
    },
    removeListener: () => {},
  };
  const rdpOpened: string[] = [];
  return {
    reached, shell, page, written, rdpOpened,
    screen: Promise.resolve({ lines: ['password: hunter2'], totalLines: 1, alternateScreen: false }),
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault(vault),
    mcpConnections,
    terminalManager,
    rdpManager: {
      get: (id: string) => (id === RDP ? desktop : undefined),
      create: () => {
        rdpOpened.push('created');
        return { connect: async () => {}, getDimensions: () => ({ width: 1, height: 1 }) };
      },
    },
    vncManager: { get: () => undefined },
    webManager: {
      listSessions: () => [],
      beforeAgentRequest: () => page.guard,
      agentPage: () => null,
      agentEditsText: () => () => {},
      click: () => void (page.clicked += 1),
      clickElement: () => inCheckedDocument(contents, () => 1, async () => ((page.clicked += 1), true)),
      getUrl: () => 'https://nas.lan/',
    },
    sessionDrivers: { isTakenOver: () => false },
    hostTrust: { forAgent: () => async () => ({ trusted: true }) },
  };
}

let state: ReturnType<typeof fakeState>;
let chat: Chat;
const chats: Chat[] = [];

const inChat = (mode: 'full_auto' | 'ask' = 'full_auto') => {
  chat = chatOf(mode);
  chats.push(chat);
};
const call = (type: string, payload: Record<string, unknown>, connection: AbortSignal | undefined = chat.connection.signal) =>
  handleRequest({ type, payload, agent: { id: 'agent-a', pid: 1, client: 'claude-code' }, token: chat.agent }, state as never, connection);
const typeSlowly = (text: string) => call('RdpType', { connection_id: RDP, text, delay_ms: 5 });
const pressEnter = (connection?: AbortSignal) => call('RdpSendKey', { connection_id: RDP, key: 'Enter' }, connection);
const onDesktop = () => state.reached.join('');
const letters = (count: number) => vi.waitFor(() => expect(state.reached.length).toBeGreaterThanOrEqual(count), { interval: 1 });
const turn = () => new Promise((resolve) => setImmediate(resolve));
const nextQuestion = async () => {
  await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1), { interval: 1 });
  return state.approvalQueue.listPending()[0];
};

/** Each way a call stops being wanted, with the code of the answer it gets. */
const LEAVES: ReadonlyArray<[string, string, () => void]> = [
  ['the connection closed', 'CALLER_GONE', () => chat.connection.abort()],
  ['the chat ended', 'CHAT_ENDED', () => chat.end()],
  ['the user pressed Stop', 'CHAT_ENDED', () => void chat.pressStop()],
];

beforeEach(() => {
  resetSessionClaimsForTest();
  Object.assign(settings, { allow_external_agents: true, full_auto_allowed: true, external_agent_mode: 'full_auto' });
  fakes.typed = [];
  fakes.rdpReady = Promise.resolve();
  state = fakeState();
  inChat();
});

afterEach(() => {
  state.approvalQueue.denyAll(null);
  state.terminalManager.dispose();
  for (const c of chats.splice(0)) c.forget();
});

describe.each(LEAVES)('when %s', (_how, code, leave) => {
  const refused = { type: 'Error', payload: { code } };

  it('a text being typed into a remote desktop stops at its letter, and the Enter behind it never goes out', async () => {
    const typing = typeSlowly('shutdownnow');
    await letters(4);
    const enter = pressEnter();
    await turn();
    leave();
    const typed = onDesktop();
    expect(await typing).toMatchObject({ ...refused, payload: { code, typed: typed.length } });
    expect(await enter).toMatchObject(refused);
    expect(onDesktop()).toBe(typed);
    expect('shutdownnow'.startsWith(typed)).toBe(true);
    expect(typed.length).toBeLessThan('shutdownnow'.length);
  });

  it('a command that waits for the shell is not typed, and leaves the shell free', async () => {
    const running = call('TerminalExecute', { session_id: state.shell, command: 'uptime', timeout_ms: 2_000 });
    await turn();
    leave();
    fakes.print(PROMPT);
    expect(await running).toMatchObject(refused);
    expect(fakes.typed).toEqual([]);
    inChat();
    void call('TerminalExecute', { session_id: state.shell, command: 'uptime', timeout_ms: 1_000 });
    await vi.waitFor(() => expect(fakes.typed.join('')).toContain('uptime'));
  });

  it('the rest of a long command that goes out in pieces is not typed', async () => {
    fakes.print(PROMPT);
    const running = call('TerminalExecute', { session_id: state.shell, command: `echo ${'x'.repeat(1_500)}`, timeout_ms: 2_000 });
    const first = await vi.waitFor(() => {
      const line = fakes.typed.find((typed) => typed.includes("_0__\\n' ACK"));
      if (line === undefined) throw new Error('nothing typed');
      return line;
    });
    leave();
    fakes.print(`__CONDUIT_ACK_${/__CONDUIT_%s_([a-f0-9]{12})/.exec(first)![1]}_0__\r\n`);
    expect(await running).toMatchObject(refused);
    expect(fakes.typed).toEqual([first]);
  });

  it('a click waiting for the page guard, or for the page to load, does not go in', async () => {
    const guard = deferred();
    state.page.guard = guard.promise;
    const click = call('WebSessionClick', { session_id: WEB, x: 1, y: 1, button: 'left', double_click: false });
    state.page.guard = Promise.resolve();
    state.page.loading = true;
    const onElement = call('WebSessionClickElement', { session_id: WEB, selector: '#reboot' });
    await turn();
    leave();
    guard.resolve();
    state.page.loading = false;
    state.page.loaded();
    expect(await click).toMatchObject(refused);
    expect(await onElement).toMatchObject(refused);
    expect(state.page.clicked).toBe(0);
  });

  it('nothing is written to the vault that waited for a screen', async () => {
    const screen = deferred<Awaited<typeof state.screen>>();
    vi.spyOn(state.terminalManager, 'readScreen').mockReturnValue(screen.promise as never);
    const capture = call('SecretCapture', { owner_id: OWNER, label: 'db', connection_id: state.shell, pattern: 'password: (.*)' });
    await turn();
    leave();
    screen.resolve({ lines: ['password: hunter2'], totalLines: 1, alternateScreen: false });
    expect(await capture).toMatchObject(refused);
    expect(state.written).toEqual([]);
  });

  it('a remote desktop waiting for its helper is not connected', async () => {
    const ready = deferred();
    fakes.rdpReady = ready.promise;
    const opening = call('ConnectionOpen', { connection_type: 'rdp', host: 'web-01.lan', port: 3389, credential_id: null, username: 'admin', password: 'x' });
    await turn();
    leave();
    ready.resolve();
    expect(await opening).toMatchObject(refused);
    expect(state.rdpOpened).toEqual([]);
  });
});

describe('a call the user allows after its reply was stopped', () => {
  it('does not act', async () => {
    inChat('ask');
    const enter = pressEnter();
    const { request_id } = await nextQuestion();
    void chat.pressStop();
    state.approvalQueue.answer(request_id, { choice: 'once' });
    expect(await enter).toMatchObject({ type: 'Error', payload: { code: 'CHAT_ENDED' } });
    expect(onDesktop()).toBe('');
  });

  it.each([
    ['is under way', () => void chat.stopInVain(undefined, new Promise(() => {}))],
    ['settled, with the reply not over yet', () => void chat.pressStop()],
  ])('is not even asked about when it came in after a Stop that %s', async (_how, press) => {
    inChat('ask');
    press();
    await turn();
    expect(await pressEnter()).toMatchObject({ type: 'Error', payload: { code: 'CHAT_ENDED' } });
    expect(state.approvalQueue.listPending()).toEqual([]);
  });
});

describe('the next reply of a chat that was stopped', () => {
  it('acts as ever once the stopped one ended, while what was left of that one still does not', async () => {
    const typing = typeSlowly('shutdownnow');
    await letters(4);
    const left = pressEnter();
    const ended = chat.pressStop();
    await ended();
    expect(await pressEnter()).toMatchObject({ type: 'Success' });
    expect([await typing, await left]).toMatchObject([{ payload: { code: 'CHAT_ENDED' } }, { payload: { code: 'CHAT_ENDED' } }]);
    expect(onDesktop().endsWith('<Enter>')).toBe(true);
    expect(onDesktop().match(/<Enter>/g)).toHaveLength(1);
  });

  it.each([['found no reply to stop', undefined], ['failed', new Error('no answer')]])('acts as ever when the Stop %s', async (_how, failure) => {
    await chat.stopInVain(failure).catch(() => {});
    expect(await pressEnter()).toMatchObject({ type: 'Success' });
  });

  it('is asked before it sends off a risky line the stopped one left half typed', async () => {
    const typing = typeSlowly('shutdown /r /t 0 /c maintenance');
    await letters('shutdown /r /t 0'.length);
    const ended = chat.pressStop();
    await typing;
    await ended();
    const enter = pressEnter();
    state.approvalQueue.answer((await nextQuestion()).request_id, { choice: 'deny', note: null });
    expect(await enter).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(onDesktop()).not.toContain('<Enter>');
  });

  it('is not asked about a half typed line that does no harm', async () => {
    const typing = typeSlowly('echo hello; shutdown /r /t 0');
    await letters(3);
    const ended = chat.pressStop();
    await typing;
    await ended();
    expect(await pressEnter()).toMatchObject({ type: 'Success' });
  });
});

describe('a call that only reads', () => {
  it('is answered during a Stop too', async () => {
    void chat.pressStop();
    vi.spyOn(state.terminalManager, 'readBuffer').mockReturnValue('uptime');
    expect(await call('TerminalReadBuffer', { session_id: state.shell, lines: 5 })).toMatchObject({ type: 'Success', payload: { content: 'uptime' } });
  });
});

describe('an external agent', () => {
  const outside = (type: string, payload: Record<string, unknown>, connection?: AbortSignal) =>
    handleRequest({ type, payload: { connection_id: RDP, ...payload }, agent: { id: 'agent-b', pid: 2, client: 'codex' } }, state as never, connection);

  it('that closed its connection has nothing more typed, and one that stays has all of it', async () => {
    const connection = new AbortController();
    const typing = outside('RdpType', { text: 'shutdownnow', delay_ms: 5 }, connection.signal);
    await letters(4);
    const enter = outside('RdpSendKey', { key: 'Enter' }, connection.signal);
    connection.abort();
    expect([await typing, await enter]).toMatchObject([{ payload: { code: 'CALLER_GONE' } }, { payload: { code: 'CALLER_GONE' } }]);
    const typed = onDesktop();
    expect(typed).not.toContain('<Enter>');
    expect(await outside('RdpType', { text: ' abc', delay_ms: 1 })).toMatchObject({ type: 'Success' });
    expect(onDesktop()).toBe(`${typed} abc`);
  });
});
