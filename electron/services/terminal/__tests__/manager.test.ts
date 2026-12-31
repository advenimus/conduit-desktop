// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fakes = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');

  class FakePty {
    written: string[] = [];
    dataListeners: Array<(d: string) => void> = [];
    exitListeners: Array<(e: { exitCode: number }) => void> = [];
    onData(cb: (d: string) => void) {
      this.dataListeners.push(cb);
      return { dispose() {} };
    }
    onExit(cb: (e: { exitCode: number }) => void) {
      this.exitListeners.push(cb);
      return { dispose() {} };
    }
    write(data: string) {
      this.written.push(data);
    }
    resize() {}
    emit(data: string) {
      for (const cb of this.dataListeners) cb(data);
    }
    exit(exitCode = 0) {
      for (const cb of this.exitListeners) cb({ exitCode });
    }
  }

  class FakeSshSession extends EventEmitter {
    static last: FakeSshSession | null = null;
    written: Buffer[] = [];
    connected = true;
    constructor() {
      super();
      FakeSshSession.last = this;
    }
    async connect() {}
    write(data: Buffer) {
      this.written.push(Buffer.from(data));
    }
    resize() {}
    close() {
      this.emit('close');
    }
  }

  /** `ignoresHangup`: the next program keeps running when its terminal is killed. */
  const state = { nextFile: '/bin/zsh', lastPty: null as FakePty | null, lastOpts: null as unknown, ignoresHangup: false };
  return { FakePty, FakeSshSession, state };
});

vi.mock('electron', () => ({}));
vi.mock('../pty.js', () => ({
  parseShellType: (s?: string | null) => s ?? 'default',
  createLocalPty: (opts: { command?: string }) => {
    const pty = new fakes.FakePty();
    fakes.state.lastOpts = opts;
    fakes.state.lastPty = pty;
    const runsOn = fakes.state.ignoresHangup;
    fakes.state.ignoresHangup = false;
    return { pty, file: opts.command ?? fakes.state.nextFile, kill: () => (runsOn ? undefined : pty.exit(0)) };
  },
}));
vi.mock('../../ssh/client.js', () => ({ SshSession: fakes.FakeSshSession }));

const { TerminalManager, AGENT_TERMINALS_CLOSED } = await import('../manager.js');
const { AGENT_ACTIVE_WINDOW_MS } = await import('../terminal-chats.js');
type Manager = InstanceType<typeof TerminalManager>;
type FakePtyT = InstanceType<typeof fakes.FakePty>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 3_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await sleep(10);
  }
}

/** Waits for the wrapper to be typed and returns its marker id. */
async function typedMarkerId(pty: FakePtyT, from = 0): Promise<string> {
  const line = await waitFor(() => pty.written.slice(from).find((w) => w.includes('START')));
  return /__CONDUIT_%s_([a-f0-9]{12})__/.exec(line)![1];
}

function finish(pty: FakePtyT, id: string, output: string, code = 0): void {
  pty.emit(`echo of wrapper\r\n__CONDUIT_START_${id}__\r\n${output}\r\n__CONDUIT_END_${id}_EXIT_${code}__\r\n$ `);
}

describe('TerminalManager agent operations', () => {
  let manager: Manager;
  let rendered: Map<string, string>;
  let sessionId: string;
  let pty: FakePtyT;

  const shown = () => rendered.get(sessionId) ?? '';
  const exec = (command: string, timeoutMs = 5_000, shell: 'auto' | 'posix' | 'powershell' = 'auto') =>
    manager.execute(sessionId, { command, timeoutMs, shell });

  async function openShell(file = '/bin/zsh', prompt = '\x1b[?2004h$ '): Promise<void> {
    fakes.state.nextFile = file;
    sessionId = manager.createLocalShell(null, null);
    pty = fakes.state.lastPty!;
    manager.startReading(sessionId);
    pty.emit(prompt);
    await sleep(350);
  }

  beforeEach(() => {
    rendered = new Map();
    const win = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: { sessionId: string; data: string }) => {
          if (channel !== 'terminal:data') return;
          rendered.set(payload.sessionId, (rendered.get(payload.sessionId) ?? '') + payload.data);
        },
      },
    };
    manager = new TerminalManager(() => win as never);
  });

  afterEach(() => manager.dispose());

  it('runs a command and shows it to the user as if typed', async () => {
    await openShell();
    const pending = exec('ls -la');
    const id = await typedMarkerId(pty);
    expect(pty.written[0].startsWith('\x1b[200~')).toBe(true);
    finish(pty, id, 'file-a\r\nfile-b\r\n');

    await expect(pending).resolves.toMatchObject({ status: 'completed', stdout: 'file-a\nfile-b', exit_code: 0 });
    await sleep(120);
    expect(shown()).toContain('$ ls -la\r\nfile-a\r\nfile-b\r\n');
    expect(shown()).not.toContain('__CONDUIT');
    expect(shown()).not.toContain('echo of wrapper');
  });

  it('rejects a second command while one is running', async () => {
    await openShell();
    const first = exec('sleep 1');
    const id = await typedMarkerId(pty);
    await expect(exec('echo 2')).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    finish(pty, id, '');
    await expect(first).resolves.toMatchObject({ status: 'completed' });
    const again = exec('echo 3');
    finish(pty, await typedMarkerId(pty, 1), '3\r\n');
    await expect(again).resolves.toMatchObject({ stdout: '3' });
  });

  it('stays busy after a timeout until Ctrl+C is sent', async () => {
    await openShell();
    const slow = exec('sleep 100', 1_000);
    const id = await typedMarkerId(pty);
    pty.emit(`__CONDUIT_START_${id}__\r\n`);
    await expect(slow).resolves.toMatchObject({ status: 'timed_out', started: true, exit_code: null });

    await expect(exec('echo next')).rejects.toThrow(/timed out and is still running/);
    manager.write(sessionId, Uint8Array.from([0x03]));
    const next = exec('echo next');
    finish(pty, await typedMarkerId(pty, 1), 'next\r\n');
    await expect(next).resolves.toMatchObject({ stdout: 'next' });
  });

  it('frees the session when a timed-out command finishes on its own', async () => {
    await openShell();
    const slow = exec('sleep 2', 1_000);
    const id = await typedMarkerId(pty);
    pty.emit(`__CONDUIT_START_${id}__\r\n`);
    await slow;
    pty.emit(`done\r\n\r\n__CONDUIT_END_${id}_EXIT_0__\r\n$ `);
    const next = exec('echo ok');
    finish(pty, await typedMarkerId(pty, 1), 'ok\r\n');
    await expect(next).resolves.toMatchObject({ stdout: 'ok' });
  });

  it('returns the screen when the shell never starts the command', async () => {
    await openShell('/bin/zsh', 'Python 3\r\n>>> ');
    const result = await exec('ls', 1_000);
    expect(result).toMatchObject({ status: 'timed_out', started: false });
    expect(result.screen?.join('\n')).toContain('Python 3');
  });

  it('refuses to type into a full-screen program', async () => {
    await openShell();
    pty.emit('\x1b[?1049h\x1b[Hless screen');
    await expect(exec('ls')).rejects.toMatchObject({ code: 'SCREEN_BUSY' });
    pty.emit('\x1b[?1049l$ ');
    const next = exec('ls');
    finish(pty, await typedMarkerId(pty), 'ok\r\n');
    await expect(next).resolves.toMatchObject({ stdout: 'ok' });
  });

  it('tells when a full-screen program has the screen, and when it is gone', async () => {
    await openShell();
    expect(manager.isFullScreen(sessionId)).toBe(false);
    pty.emit('\x1b[?1049h\x1b[Hless screen');
    await waitFor(() => manager.isFullScreen(sessionId) || undefined);
    pty.emit('\x1b[?1049l$ ');
    await waitFor(() => !manager.isFullScreen(sessionId) || undefined);
    expect(manager.isFullScreen('no-such-terminal')).toBe(false);
  });

  it('reports unsupported shells instead of typing into them', async () => {
    await openShell('cmd.exe', 'C:\\> ');
    await expect(exec('dir')).rejects.toMatchObject({ code: 'UNSUPPORTED_SHELL' });
    expect(pty.written).toEqual([]);
  });

  it('uses PowerShell syntax when asked, on any session', async () => {
    await openShell('/bin/bash', '$ ');
    const pending = exec("'hi'", 5_000, 'powershell');
    const line = await waitFor(() => pty.written.find((w) => w.includes('FromBase64String')));
    const id = /START_([a-f0-9]{12})__/.exec(line)![1];
    finish(pty, id, 'hi\r\n');
    await expect(pending).resolves.toMatchObject({ stdout: 'hi' });
  });

  it('agent CLI terminals are not shells', async () => {
    sessionId = manager.createAgentTerminal({ command: 'claude' });
    await expect(exec('ls')).rejects.toMatchObject({ code: 'UNSUPPORTED_SHELL' });
  });

  it('reports session_closed when the shell exits mid-command', async () => {
    await openShell();
    const pending = exec('exit');
    const id = await typedMarkerId(pty);
    pty.emit(`__CONDUIT_START_${id}__\r\nlogout\r\n`);
    pty.exit(0);
    await expect(pending).resolves.toMatchObject({ status: 'session_closed', stdout: 'logout' });
  });

  it('send_keys with wait returns the response once output settles', async () => {
    await openShell();
    setTimeout(() => pty.emit('print(1)\r\n1\r\n>>> '), 50);
    const result = await manager.sendKeys(sessionId, Buffer.from('print(1)\r'), { waitMs: 3_000, idleMs: 150 });
    expect(pty.written).toContain('print(1)\r');
    expect(result).toMatchObject({ bytes_sent: 9, output: 'print(1)\n1\n>>>', truncated: false });
    expect(result.screen).toBeUndefined();
  });

  it('send_keys includes the screen while a full-screen program is open', async () => {
    await openShell();
    setTimeout(() => pty.emit('\x1b[?1049h\x1b[HMENU\r\n> item 1'), 30);
    const result = await manager.sendKeys(sessionId, Buffer.from('\x1b[B'), { waitMs: 2_000, idleMs: 100 });
    expect(result.screen?.[0]).toBe('MENU');
  });

  it('read screen returns what the user sees', async () => {
    await openShell();
    pty.emit('\r\n\x1b[31mred\x1b[0m text\r\n$ ');
    const snap = await manager.readScreen(sessionId, 10);
    expect(snap.lines).toEqual(['$', 'red text', '$']);
  });

  it('keeps multi-byte characters intact across SSH chunk boundaries', async () => {
    sessionId = await manager.createSshSession({ host: 'h', auth: { type: 'password', username: 'u', password: 'p' } });
    const ssh = fakes.FakeSshSession.last!;
    const bytes = Buffer.from('héllo ✓\r\n', 'utf8');
    ssh.emit('data', bytes.subarray(0, 2));
    ssh.emit('data', bytes.subarray(2, 9));
    ssh.emit('data', bytes.subarray(9));
    const snap = await manager.readScreen(sessionId, 5);
    expect(snap.lines[0]).toBe('héllo ✓');
  });

  it('throws SESSION_NOT_FOUND for unknown sessions', async () => {
    await expect(manager.execute('nope', { command: 'ls', timeoutMs: 1_000, shell: 'auto' }))
      .rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });
});

describe('TerminalManager session ends', () => {
  let manager: Manager;
  let ended: string[];

  beforeEach(() => {
    manager = new TerminalManager(() => null);
    ended = [];
    manager.onSessionEnded((id) => ended.push(id));
  });

  afterEach(() => manager.dispose());

  it('reports a local shell that exits on its own, once, whether or not the window started reading it', () => {
    const started = manager.createLocalShell(null, null);
    const startedPty = fakes.state.lastPty!;
    manager.startReading(started);
    const unstarted = manager.createLocalShell(null, null);
    const unstartedPty = fakes.state.lastPty!;

    startedPty.exit(0);
    unstartedPty.exit(1);
    startedPty.exit(0);

    expect(ended).toEqual([started, unstarted]);
  });

  it('ends every agent terminal on request, and leaves shells and connections open', () => {
    const shell = manager.createLocalShell(null, null);
    const agent = manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude' });
    manager.closeAgentTerminals();
    expect(ended).toEqual([agent]);
    expect(manager.listSessions()).toEqual([shell]);
    expect(manager.isAgentTerminal(agent)).toBe(false);
    expect(manager.terminalChats()).toEqual([]);
  });

  it('starts no agent terminal asked for before every agent terminal was closed (the account ended while it was starting)', () => {
    const startedIn = manager.agentTerminalsEpoch;
    manager.closeAgentTerminals();
    const released: string[] = [];
    expect(() => manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude', startedIn, onExit: () => released.push('token') })).toThrow(AGENT_TERMINALS_CLOSED);
    expect(manager.listSessions()).toEqual([]);
    expect(manager.terminalChats()).toEqual([]);
    const later = manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude', startedIn: manager.agentTerminalsEpoch });
    expect(manager.isAgentTerminal(later)).toBe(true);
  });

  it("ends an agent terminal's token when the terminal closes, even while its program runs on, and only once", () => {
    const released: string[] = [];
    fakes.state.ignoresHangup = true;
    const agent = manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude', onExit: () => released.push('token') });
    const program = fakes.state.lastPty!;
    manager.closeAgentTerminals();
    expect(released).toEqual(['token']);
    program.exit(0);
    expect(released).toEqual(['token']);
    expect(manager.isAgentTerminal(agent)).toBe(false);
  });

  it('reports an SSH session whose connection drops', async () => {
    const id = await manager.createSshSession({ host: 'h', auth: { type: 'password', username: 'u', password: 'p' } });
    manager.startReading(id);

    fakes.FakeSshSession.last!.emit('close');

    expect(ended).toEqual([id]);
  });

  it('reports a session closed by its user or an agent', async () => {
    const shell = manager.createLocalShell(null, null);
    const ssh = await manager.createSshSession({ host: 'h', auth: { type: 'password', username: 'u', password: 'p' } });

    manager.close(shell);
    manager.close(ssh);

    expect(ended).toEqual([shell, ssh]);
  });

  it('closes an SSH session that connects after every session was closed', async () => {
    let answer = () => {};
    const slow = vi.spyOn(fakes.FakeSshSession.prototype, 'connect').mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
    const opening = manager.createSshSession({ host: 'h', auth: { type: 'password', username: 'u', password: 'p' } });
    const close = vi.spyOn(fakes.FakeSshSession.last!, 'close');
    manager.dispose();
    answer();

    await expect(opening).rejects.toThrow('closed while it was connecting');
    slow.mockRestore();
    expect(close).toHaveBeenCalledOnce();
    expect(manager.countSessions()).toEqual({ connections: 0, agents: 0 });
    expect(ended).toEqual([]);
  });

  it('reports nothing for an SSH session that never connected', async () => {
    const failing = vi.spyOn(fakes.FakeSshSession.prototype, 'connect').mockRejectedValueOnce(new Error('refused'));
    await expect(manager.createSshSession({ host: 'h', auth: { type: 'password', username: 'u', password: 'p' } })).rejects.toThrow('refused');
    fakes.FakeSshSession.last!.emit('close');
    failing.mockRestore();

    expect(ended).toEqual([]);
  });
});

describe('TerminalManager tells the window how a session ended', () => {
  interface Status { sessionId: string; status: string; error: string | null; ended: boolean }
  let statuses: Status[];
  let manager: Manager;

  beforeEach(() => {
    statuses = [];
    const win = {
      isDestroyed: () => false,
      webContents: { send: (channel: string, payload: Status) => { if (channel === 'terminal:status') statuses.push(payload); } },
    };
    manager = new TerminalManager(() => win as never);
  });

  afterEach(() => manager.dispose());

  async function openSsh() {
    const id = await manager.createSshSession({ host: 'h', auth: { type: 'password', username: 'u', password: 'p' } });
    return { id, ssh: fakes.FakeSshSession.last! };
  }

  const type = (id: string, text: string) => manager.write(id, new TextEncoder().encode(text));

  it('says an SSH session whose shell exited by itself was ended on purpose', async () => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    type(id, 'exit\r');

    ssh.emit('close', 0);

    expect(statuses).toEqual([{ sessionId: id, status: 'disconnected', error: null, ended: true }]);
  });

  it('says so for a non-zero exit too, which is the last command\'s status', async () => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    type(id, 'exit\r');

    ssh.emit('close', 130);

    expect(statuses).toMatchObject([{ error: null, ended: true }]);
  });

  it('does not say so for a shell that exits before the person typed anything, whatever its code, so its message can be read', async () => {
    const refused = await openSsh();
    manager.startReading(refused.id);
    refused.ssh.emit('close', 1);
    const quiet = await openSsh();
    manager.startReading(quiet.id);
    quiet.ssh.emit('data', Buffer.from('Access closed for maintenance.\r\n'));
    quiet.ssh.emit('close', 0);

    expect(statuses).toMatchObject([
      { ended: false },
      { ended: false, error: 'The server ended the session (exit code 0).\nAccess closed for maintenance.' },
    ]);
  });

  it.each([
    ['device attributes', '\x1b[?1;2c'],
    ['secondary device attributes', '\x1b[>0;276;0c'],
    ['cursor position', '\x1b[24;80R'],
    ['status', '\x1b[0n'],
    ['a mode', '\x1b[?2004;2$y'],
    ['a colour', '\x1b]11;rgb:0000/0000/0000\x1b\\'],
    ['a setting', '\x1bP1$r0m\x1b\\'],
    ['focus', '\x1b[I'],
    ['two replies sent as one', '\x1b[?1;2c\x1b[24;80R'],
  ])('does not take the terminal\'s own %s reply for typing', async (_, reply) => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    type(id, reply);

    ssh.emit('close', 1);

    expect(statuses).toMatchObject([{ ended: false }]);
  });

  it.each([['an arrow key', '\x1b[A'], ['a paste', '\x1b[200~exit 1\x1b[201~'], ['Ctrl+D', '\x04']])('takes %s for typing', async (_, keys) => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    type(id, keys);

    ssh.emit('close', 1);

    expect(statuses).toMatchObject([{ ended: true }]);
  });

  it.each([['before', 'ls\x1b[0n'], ['after', '\x1b[0nls']])('takes text typed %s a reply in the same write for typing', async (_, keys) => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    type(id, keys);

    ssh.emit('close', 1);

    expect(statuses).toMatchObject([{ ended: true }]);
  });

  it('says a write to a session that is gone did not find it', () => {
    expect(() => type('gone', 'ls\r')).toThrow('Session gone not found');
  });

  it('gives no error for a local shell that exits cleanly, so its tab can close', () => {
    const id = manager.createLocalShell(null, null);
    manager.startReading(id);

    fakes.state.lastPty!.exit(0);

    expect(statuses).toEqual([{ sessionId: id, status: 'disconnected', error: null, ended: false }]);
  });

  it('does not take an agent\'s keys for the person\'s typing', async () => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    await manager.sendKeys(id, new TextEncoder().encode('ls\r'), { waitMs: 0 });

    ssh.emit('close', 1);

    expect(ssh.written.map(String)).toEqual(['ls\r']);
    expect(statuses).toMatchObject([{ ended: false }]);
  });

  it('tells the window of a session that ended before the window started reading it, once it does', async () => {
    const { id, ssh } = await openSsh();
    ssh.emit('data', Buffer.from('This account is currently not available.\r\n'));
    ssh.emit('close', 1);
    expect(statuses).toEqual([]);

    manager.startReading(id);

    expect(statuses).toMatchObject([{ sessionId: id, ended: false }]);
    expect(manager.listSessions()).toEqual([]);
  });

  it('does the same for a local shell, which keeps its own rule for a clean exit', () => {
    const id = manager.createLocalShell(null, null);
    fakes.state.lastPty!.exit(1);

    manager.startReading(id);

    expect(statuses).toEqual([{ sessionId: id, status: 'disconnected', error: 'Process exited with code 1', ended: false }]);
  });

  describe('the reason on the screen of a shell that exited before the person typed', () => {
    async function fails(output: string, exitCode = 1): Promise<string | null> {
      const { id, ssh } = await openSsh();
      manager.startReading(id);
      if (output) ssh.emit('data', Buffer.from(output));
      ssh.emit('close', exitCode);
      return statuses.at(-1)!.error;
    }

    it('is what the server printed, after how the session ended', async () => {
      expect(await fails('This account is currently not available.\r\n')).toBe(
        'The server ended the session (exit code 1).\nThis account is currently not available.',
      );
    });

    it('is only how it ended when the server printed nothing', async () => {
      expect(await fails('', 127)).toBe('The server ended the session (exit code 127).');
    });

    it('keeps the last three lines as plain text', async () => {
      expect(await fails('Welcome\r\n\x1b[1mone\x1b[0m\r\n\r\ntwo\r\n\x1b]0;title\x07three\r\n\r\n')).toBe(
        'The server ended the session (exit code 1).\none\ntwo\nthree',
      );
    });

    it('holds what a person would see of an agent\'s command, without the wrapper typed around it', async () => {
      const { id, ssh } = await openSsh();
      manager.startReading(id);
      ssh.emit('data', Buffer.from('$ '));
      await sleep(350);
      const running = manager.execute(id, { command: 'logout-now', timeoutMs: 5_000, shell: 'auto' });
      const typed = await waitFor(() => ssh.written.map(String).find((w) => w.includes('START')));
      const marker = /__CONDUIT_%s_([a-f0-9]{12})__/.exec(typed)![1];
      ssh.emit('data', Buffer.from(`${typed}\r\n__CONDUIT_START_${marker}__\r\nGoodbye.\r\n`));
      ssh.emit('close', 3);
      await running;

      expect(statuses.at(-1)!.error).toBe('The server ended the session (exit code 3).\n$ logout-now\nGoodbye.');
    });

    it('drops the space around each line, and lines that are only space', async () => {
      expect(await fails('one\r\n   two   \r\n   \r\n\t\r\nthree\r\n  \r\n')).toBe(
        'The server ended the session (exit code 1).\none\ntwo\nthree',
      );
    });

    it('keeps one of exactly 300 characters whole', async () => {
      expect(await fails('y'.repeat(300))).toBe(`The server ended the session (exit code 1).\n${'y'.repeat(300)}`);
    });

    it('cuts a long one to its end', async () => {
      const reason = await fails(`${'x'.repeat(5_000)} goodbye`);

      expect(reason).toBe(`The server ended the session (exit code 1).\n...${'x'.repeat(289)} goodbye`);
    });
  });

  it('says nothing more of a session closed by id, whose shell or connection closes only later', async () => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    const shell = manager.createLocalShell(null, null);
    manager.startReading(shell);
    const pty = fakes.state.lastPty!;
    const slow = vi.spyOn(ssh, 'close').mockImplementation(() => {});
    fakes.state.ignoresHangup = false;

    manager.close(id);
    manager.close(shell);
    ssh.emit('close', null);
    pty.exit(1);

    slow.mockRestore();
    expect(statuses).toEqual([]);
  });

  it('still tells the window of the agent terminals closed all at once, when their programs exit later', () => {
    fakes.state.ignoresHangup = true;
    const agent = manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude' });
    const program = fakes.state.lastPty!;
    manager.startReading(agent);

    manager.closeAgentTerminals();
    program.exit(0);

    expect(statuses).toEqual([{ sessionId: agent, status: 'disconnected', error: null, ended: false }]);
  });

  it('still tells the window of the sessions closed all at once, which nobody else takes off the screen', async () => {
    const { id, ssh } = await openSsh();
    manager.startReading(id);
    vi.spyOn(ssh, 'close').mockImplementationOnce(() => { queueMicrotask(() => ssh.emit('close', null)); });

    manager.dispose();
    await Promise.resolve();

    expect(statuses).toEqual([{ sessionId: id, status: 'disconnected', error: null, ended: false }]);
  });

  it('does not say so for a shell that was killed or a link that dropped', async () => {
    const killed = await openSsh();
    manager.startReading(killed.id);
    killed.ssh.emit('close', null);
    const dropped = await openSsh();
    manager.startReading(dropped.id);
    dropped.ssh.emit('error', new Error('read ECONNRESET'));
    dropped.ssh.emit('close', 0);

    expect(statuses).toMatchObject([{ error: null, ended: false }, { error: 'read ECONNRESET', ended: false }]);
  });
});

describe('TerminalManager session counts', () => {
  const typed = (manager: Manager, id: string, text: string) => manager.write(id, new TextEncoder().encode(text));

  it('counts CLI agent terminals separately from connections, and forgets closed ones', () => {
    const manager = new TerminalManager(() => null);
    try {
      manager.createLocalShell(null, null);
      const agent = manager.createAgentTerminal({ command: 'claude' });
      typed(manager, agent, 'fix the tests\r');
      expect(manager.countSessions()).toEqual({ connections: 1, agents: 1 });

      manager.close(agent);
      expect(manager.countSessions()).toEqual({ connections: 1, agents: 0 });
    } finally {
      manager.dispose();
    }
  });

  it('lists the terminal chats running here with their provider, tells when one starts or closes, and leaves out other agent terminals', () => {
    const manager = new TerminalManager(() => null);
    try {
      let changes = 0;
      const stop = manager.onTerminalChatsChanged(() => changes++);
      manager.createAgentTerminal({ command: 'claude' });
      const chat = manager.createAgentTerminal({ command: 'codex', chatProvider: 'codex' });
      expect(manager.terminalChats().map((c) => [c.id, c.provider, c.active])).toEqual([[chat, 'codex', false]]);
      typed(manager, chat, 'fix the tests\r');
      expect(manager.terminalChats()[0].active).toBe(true);
      expect(changes).toBe(2);
      manager.close(chat);
      expect([manager.terminalChats(), changes]).toEqual([[], 3]);
      stop();
      manager.close(manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude' }));
      expect(changes).toBe(3);
    } finally {
      manager.dispose();
    }
  });

  it('tells when a terminal chat starts or stops working, and when it prints right now, so a list it keeps never shows ended work', () => {
    vi.useFakeTimers();
    const manager = new TerminalManager(() => null);
    try {
      vi.setSystemTime(1_000_000);
      const chat = manager.createAgentTerminal({ command: 'claude', chatProvider: 'claude' });
      const pty = fakes.state.lastPty!;
      const seen: string[] = [];
      manager.onTerminalChatsChanged(() => {
        const c = manager.terminalChats()[0];
        seen.push(c ? `${c.active ? 'working' : 'idle'}${c.live ? ', printing' : ''}` : 'gone');
      });
      pty.emit('Welcome to Claude Code\r\n> ');
      typed(manager, chat, '\x1b[I');
      expect(seen).toEqual([]);
      typed(manager, chat, 'fix the tests\r');
      expect(seen).toEqual(['working']);
      vi.advanceTimersByTime(90_000);
      pty.emit('still working...\r\n');
      expect(seen).toEqual(['working', 'working, printing']);
      vi.advanceTimersByTime(AGENT_ACTIVE_WINDOW_MS);
      expect(seen).toEqual(['working', 'working, printing', 'working']);
      vi.advanceTimersByTime(1_000);
      expect(seen).toEqual(['working', 'working, printing', 'working', 'idle']);
      pty.emit('a background task finished\r\n');
      expect(seen.slice(4)).toEqual(['working', 'working, printing']);
      manager.close(chat);
      vi.advanceTimersByTime(AGENT_ACTIVE_WINDOW_MS * 2);
      expect(seen.slice(6)).toEqual(['gone']);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      manager.dispose();
      vi.useRealTimers();
    }
  });

  it('starts an agent terminal with exactly the environment it is given and reports when it ends, whether it exits or is closed', () => {
    const manager = new TerminalManager(() => null);
    try {
      const ended: string[] = [];
      manager.createAgentTerminal({ command: 'claude', env: { CONDUIT_AGENT_TOKEN: 't1' }, onExit: () => ended.push('first') });
      expect(fakes.state.lastOpts).toMatchObject({ command: 'claude', env: { CONDUIT_AGENT_TOKEN: 't1' }, inheritEnv: false });
      fakes.state.lastPty!.exit(0);
      expect(ended).toEqual(['first']);

      const second = manager.createAgentTerminal({ command: 'codex', onExit: () => ended.push('second') });
      manager.close(second);
      expect(ended).toEqual(['first', 'second']);
    } finally {
      manager.dispose();
    }
  });

  it('an idle agent terminal is no AI task: not before any input, and not 2 minutes after the last activity', () => {
    const manager = new TerminalManager(() => null);
    try {
      const agent = manager.createAgentTerminal({ command: 'claude' });
      const pty = fakes.state.lastPty!;
      pty.emit('Welcome to Claude Code\r\n> ');
      expect(manager.countSessions()).toEqual({ connections: 0, agents: 0 });
      typed(manager, agent, '\x1b[I');
      expect(manager.countSessions().agents).toBe(0);

      const start = Date.now();
      typed(manager, agent, 'explain this repo\r');
      expect(manager.countSessions(start + AGENT_ACTIVE_WINDOW_MS).agents).toBe(1);
      expect(manager.countSessions(start + AGENT_ACTIVE_WINDOW_MS + 1_000).agents).toBe(0);
    } finally {
      manager.dispose();
    }
  });

  it('output after the user\'s prompt keeps the task running', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const manager = new TerminalManager(() => null);
    try {
      vi.setSystemTime(1_000_000);
      const agent = manager.createAgentTerminal({ command: 'claude' });
      typed(manager, agent, 'refactor everything\r');
      vi.setSystemTime(1_000_000 + 90_000);
      fakes.state.lastPty!.emit('still working...\r\n');
      expect(manager.countSessions(1_000_000 + 90_000 + AGENT_ACTIVE_WINDOW_MS).agents).toBe(1);
      expect(manager.countSessions(1_000_000 + 90_001 + AGENT_ACTIVE_WINDOW_MS).agents).toBe(0);
    } finally {
      manager.dispose();
      vi.useRealTimers();
    }
  });
});

describe('TerminalManager answers the terminal\'s questions while an agent drives', () => {
  const win = { isDestroyed: () => false, webContents: { send: () => undefined } };

  async function askCursorPosition(agentDrives: boolean): Promise<string[]> {
    const manager = new TerminalManager(() => win as never, () => agentDrives);
    try {
      manager.createLocalShell(null, null);
      const pty = fakes.state.lastPty!;
      pty.emit('$ \x1b[6n');
      await sleep(100);
      return pty.written;
    } finally {
      manager.dispose();
    }
  }

  it('replies from its own copy of the screen while an agent drives, since the window\'s replies are refused', async () => {
    expect(await askCursorPosition(true)).toEqual(['\x1b[1;3R']);
  });

  it('leaves the replies to the window while the user drives', async () => {
    expect(await askCursorPosition(false)).toEqual([]);
  });
});
