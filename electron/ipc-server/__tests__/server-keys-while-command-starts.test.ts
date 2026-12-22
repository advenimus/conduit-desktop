// @vitest-environment node
// On the socket, with the real terminal manager: a command waits for the shell, or goes out in pieces,
// after it was checked. Keys an agent sends meanwhile would become part of its line unseen. And what an
// agent can read of a command that holds a secret.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => {
  type Listener = (data: string) => void;
  const state: { typed: string[]; print: Listener } = { typed: [], print: () => {} };
  return state;
});

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({
  readSettings: () => ({ allow_external_agents: true, full_auto_allowed: true, external_agent_mode: 'full_auto' }),
  fullAutoAllowed: () => true,
}));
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
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { MANUAL, SessionRegistry } = await import('../../services/session-record.js');
const { TerminalManager } = await import('../../services/terminal/manager.js');
const { DestinationPins, memoryPinStorage } = await import('../../services/secrets/destination-pin.js');

const PROMPT = '$ ';
const CTRL_C = '\x03';
const BRACKETED_PASTE = '\x1b[?2004h';
/** Too long for one line in a shell without bracketed paste. */
const LONG_COMMAND = `echo ${'x'.repeat(1_500)}`;

let manager: InstanceType<typeof TerminalManager>;
let state: Parameters<typeof handleRequest>[1];
let session: string;

const call = (type: string, payload: Record<string, unknown>) =>
  handleRequest({ type, payload: { session_id: session, ...payload }, agent: { id: 'agent-a', pid: 1, client: 'claude-code' } }, state);
const keys = (text: string) => call('TerminalSendKeys', { data: [...Buffer.from(text)] });
const run = (command: string) => call('TerminalExecute', { command, timeout_ms: 1_000 });
const busy = { type: 'Error', payload: { code: 'SESSION_BUSY' } };

/** What was typed once a line that holds `text` went out. */
const typedLine = (text: string) => vi.waitFor(() => {
  const line = fakes.typed.find((typed) => typed.includes(text));
  if (line === undefined) throw new Error(`nothing typed with ${text}`);
  return line;
});
const markerOf = (line: string) => /__CONDUIT_%s_([a-f0-9]{12})/.exec(line)![1];

beforeEach(() => {
  fakes.typed = [];
  manager = new TerminalManager(() => null);
  session = manager.createLocalShell(null, null);
  manager.startReading(session);
  const mcpConnections = new SessionRegistry();
  mcpConnections.register({
    session_id: session, name: 'Terminal', connection_type: 'local_shell', host: null, port: null,
    status: 'connected', created_at: Date.now(), origin: { vault: null, entryId: null, openedBy: MANUAL },
  });
  state = {
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault({ isUnlocked: () => true, contentStamp: () => null, listEntries: () => [] }),
    mcpConnections,
    terminalManager: manager,
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
    sessionDrivers: { isTakenOver: () => false },
  } as unknown as typeof state;
});

afterEach(() => manager.dispose());

describe('a yes to risky keys, asked about', () => {
  const question = async () => {
    await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
    return state.approvalQueue.listPending()[0].request_id;
  };
  const allow = (id: string) => state.approvalQueue.answer(id, { choice: 'once' });
  const start = async () => {
    fakes.print(PROMPT);
    const id = markerOf(await typedLine('START'));
    fakes.print(`__CONDUIT_START_${id}__\r\nroot@other-host:~# `);
    return () => fakes.print(`\r\n__CONDUIT_END_${id}_EXIT_0__\r\n${PROMPT}`);
  };

  it('while a command waited for the shell covers them no more once it started: they would go elsewhere', async () => {
    const running = run('ssh other-host');
    const sending = keys('rm -rf *\r');
    const first = await question();
    const end = await start();
    allow(first);
    await vi.waitFor(async () => expect(await question()).not.toBe(first));
    expect(fakes.typed.join('')).not.toContain('rm -rf');
    allow(await question());
    expect((await sending).type).toBe('Success');
    expect(fakes.typed.at(-1)).toBe('rm -rf *\r');
    end();
    await running;
  });

  it('once a command had started covers them while it runs', async () => {
    const running = run('ssh other-host');
    const end = await start();
    const sending = keys('rm -rf *\r');
    allow(await question());
    expect((await sending).type).toBe('Success');
    end();
    await running;
  });
});

describe('keys an agent sends while a command has not started', () => {
  it.each([
    ['TerminalWrite', {}],
    ['TerminalSendKeys', {}],
    ['TerminalSendKeys', { wait_ms: 100 }],
  ])('are refused while the command waits for the shell: %s %j', async (type, extra) => {
    const running = run('true');
    expect(await call(type, { data: [...Buffer.from('rm -rf /srv/old ')], ...extra })).toMatchObject(busy);
    fakes.print(PROMPT);
    const id = markerOf(await typedLine('START'));
    fakes.print(`__CONDUIT_START_${id}__\r\n\r\n__CONDUIT_END_${id}_EXIT_0__\r\n${PROMPT}`);
    expect(await running).toMatchObject({ type: 'Success', payload: { exit_code: 0 } });
    expect(fakes.typed.join('')).not.toContain('rm -rf');
  });

  it('are refused between the pieces of a long command, and go through once it started', async () => {
    fakes.print(PROMPT);
    const running = run(LONG_COMMAND);
    const [first, second] = [0, 1].map((piece) => `_${piece}__\\n' ACK`);
    const id = markerOf(await typedLine(first));
    expect(await keys('rm -rf /srv/old ')).toMatchObject(busy);
    fakes.print(`__CONDUIT_ACK_${id}_0__\r\n`);
    await typedLine(second);
    expect(await keys('rm -rf /srv/old ')).toMatchObject(busy);
    for (const piece of [1, 2]) fakes.print(`__CONDUIT_ACK_${id}_${piece}__\r\n`);
    await typedLine('START');
    expect(await keys('rm -rf /srv/old ')).toMatchObject(busy);
    expect(fakes.typed.join('')).not.toContain('rm -rf');

    fakes.print(`__CONDUIT_START_${id}__\r\nName: `);
    expect(await keys('web-01\r')).toMatchObject({ type: 'Success' });
    fakes.print(`\r\n__CONDUIT_END_${id}_EXIT_0__\r\n${PROMPT}`);
    expect(await running).toMatchObject({ type: 'Success', payload: { exit_code: 0 } });
    expect(fakes.typed.at(-1)).toBe('web-01\r');
  });

  it('go through as Ctrl+C alone, which ends a command that never reports a start', async () => {
    fakes.print('Password: ');
    const running = run('true');
    await typedLine('START');
    expect(await keys(`${CTRL_C}rm -rf /srv/old `)).toMatchObject(busy);
    expect(await keys(CTRL_C)).toMatchObject({ type: 'Success' });
    expect(await running).toMatchObject({ type: 'Success', payload: { started: false } });
    expect(await keys('enable\r')).toMatchObject({ type: 'Success' });
    expect(fakes.typed.slice(-2)).toEqual([CTRL_C, 'enable\r']);
  });

  it('go through again once the call returned for a command that never reported a start', async () => {
    fakes.print('switch-01# ');
    const running = run('true');
    await typedLine('START');
    expect(await running).toMatchObject({ type: 'Success', payload: { status: 'timed_out', started: false } });
    expect(await keys('show version\r')).toMatchObject({ type: 'Success' });
    expect(fakes.typed.at(-1)).toBe('show version\r');
  });

  it("are the agent's only: what the user types always goes through", async () => {
    const running = run('true');
    manager.write(session, Buffer.from('ls'));
    expect(fakes.typed).toEqual(['ls']);
    fakes.print(PROMPT);
    await typedLine('START');
    manager.write(session, Buffer.from('a'));
    expect(fakes.typed.at(-1)).toBe('a');
    await running;
  });
});

describe('a command that holds a secret', () => {
  const LOGIN = '20000000-0000-4000-8000-000000000001';
  const VALUE = 'Kq7Vz9-Wm4Xb2-Jp8Rt5';
  const KEY = Array.from({ length: 40 }, (_, line) => `key-line-${line}-${'k'.repeat(50)}`).join('\n');
  const DUMP = 'mysqldump --host=db-01.example.com --user=backup shop crm --password=';
  let value = VALUE;
  /** A new value for the login, not in use yet. */
  const STAGED = '30000000-0000-4000-8000-000000000002';
  let stagedValue = '';
  const partsIn = (text: string) =>
    Array.from({ length: VALUE.length - 3 }, (_, at) => VALUE.slice(at, at + 4)).filter((part) => text.includes(part));

  beforeEach(() => {
    value = VALUE;
    stagedValue = 'Nw4Hs8-Tb6Yd3-Lc9Gf1';
    const passwordOf = (id: string) => (id === STAGED ? stagedValue : value);
    const staged = { id: STAGED, name: 'db login (new)', entry_type: 'credential', host: null, config: { embedded: { owner_id: LOGIN, label: 'db login', pending_for: LOGIN } } };
    const entry = { id: LOGIN, name: 'db login', entry_type: 'credential', host: null, config: {} };
    Object.assign(state, {
      destinationPins: new DestinationPins(memoryPinStorage()),
      openVaults: oneOpenVault({
        isUnlocked: () => true,
        contentStamp: () => null,
        listEntries: () => [entry, staged],
        getEntryMeta: (id: string) => (id === STAGED ? staged : entry),
        getEntry: (id: string) => ({ password: passwordOf(id), private_key: null }),
        getCredential: (id: string) => ({ id, name: 'db login', username: 'svc', password: passwordOf(id), totp_secret: null }),
        resolveCredential: () => null,
      }),
    });
  });

  /** Runs a command with the value filled in after `before` and gives its line's marker once it was typed. */
  async function runWithSecret(before: string, ref = `{{cred:${LOGIN}}}`) {
    fakes.print(`${BRACKETED_PASTE}${PROMPT}`);
    const running = run(`${before}${ref} --result-file=/srv/backup/shop.sql`);
    await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
    state.approvalQueue.answer(state.approvalQueue.listPending()[0].request_id, { choice: 'once' });
    return { running, id: markerOf(await typedLine('START')) };
  }

  it.each(['still running', 'timed out'])('shows no part of it in the answer to the next command: %s', async (how) => {
    const { running, id } = await runWithSecret(DUMP.padEnd(70));
    fakes.print(`__CONDUIT_START_${id}__\r\n`);
    if (how === 'timed out') await running;

    const answer = await run('uptime');
    expect(answer).toMatchObject(busy);
    const text = JSON.stringify(answer);
    expect(partsIn(text)).toEqual([]);
    expect(text).toMatch(/started \d+s ago/);

    fakes.print(`__CONDUIT_END_${id}_EXIT_0__\r\n${PROMPT}`);
    await running;
  });

  /** What the agent reads on the screen once the command ended. */
  async function screenAfter({ running, id }: { running: Promise<unknown>; id: string }) {
    fakes.print(`__CONDUIT_START_${id}__\r\ndone\r\n__CONDUIT_END_${id}_EXIT_0__\r\n${PROMPT}`);
    await running;
    return vi.waitFor(async () => {
      const { payload } = await call('TerminalReadScreen', { lines: 200 });
      const { content } = payload as { content: string };
      expect(content).toContain('done');
      return content;
    });
  }

  it.each([100, 1_990, 2_500])('shows no part of it on the screen: at character %i of the line', async (at) => {
    expect(partsIn(await screenAfter(await runWithSecret(DUMP.padEnd(at))))).toEqual([]);
  });

  it('shows no line of a stored key on the screen, only the ref in the text of the agent', async () => {
    value = KEY;
    const screen = await screenAfter(await runWithSecret('cat > /srv/app/deploy.key <<EOF\n'));
    expect(screen).not.toContain('key-line-');
    expect(screen).toContain(`cat > /srv/app/deploy.key <<EOF\n{{cred:${LOGIN}}} --result-file`);
  });

  describe('that is staged', () => {
    const ref = `{{secret:${LOGIN}.pending}}`;
    /** Answers the next question with Allow once, and gives what it was about. */
    const allowNext = async () => {
      await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
      const [{ request_id, detail }] = state.approvalQueue.listPending();
      state.approvalQueue.answer(request_id, { choice: 'once' });
      return (detail as { reason?: string }).reason ?? detail!.type;
    };

    it('shows its ref on the screen too', async () => {
      const screen = await screenAfter(await runWithSecret('set-password ', ref));
      expect(screen).toContain(`set-password ${ref} --result-file`);
      expect(screen).not.toContain(stagedValue.slice(0, 6));
    });

    it('is refused when the staged value is a risky command, whatever the value in use is', async () => {
      stagedValue = 'reboot';
      fakes.print(`${BRACKETED_PASTE}${PROMPT}`);
      const running = run(ref);
      expect(await allowNext()).toBe('type_secret');
      expect(await running).toMatchObject({ type: 'Error', payload: { code: 'SECRET_IS_COMMAND' } });
      expect(fakes.typed).toEqual([]);
    });

    it('goes through beside a risky command the user allowed', async () => {
      value = 'reboot';
      fakes.print(`${BRACKETED_PASTE}${PROMPT}`);
      const running = run(`mysqladmin -u root -p'${ref}' drop shop`);
      expect([await allowNext(), await allowNext()]).toEqual(['deletes_data', 'type_secret']);
      const line = await typedLine('START');
      expect(line).toContain(stagedValue);
      const screen = await screenAfter({ running, id: markerOf(line) });
      expect(await running).toMatchObject({ type: 'Success', payload: { status: 'completed' } });
      expect(screen).toContain(`mysqladmin -u root -p'${ref}' drop shop`);
    });
  });

  describe('when an output too long to show whole is cut', () => {
    const cutOutput = async (output: string) => {
      fakes.print(PROMPT);
      const running = run('cat /srv/app/config.json');
      const id = markerOf(await typedLine('START'));
      fakes.print(`__CONDUIT_START_${id}__\r\n${output}__CONDUIT_END_${id}_EXIT_0__\r\n${PROMPT}`);
      const { payload } = await running;
      expect(payload).toMatchObject({ status: 'completed', truncated: true });
      return (payload as { stdout: string }).stdout;
    };

    it.each([1, 5, 10, 19])('shows no part of it at the cut, in a line that never ends: %i characters before the cut', async (before) => {
      const line = `${'a'.repeat(16_000 - before)}${VALUE}${'b'.repeat(100_000)}${VALUE}${'c'.repeat(48_000 - before)}`;
      const shown = await cutOutput(line);
      expect(partsIn(shown)).toEqual([]);
      expect(shown).toMatch(/^a{15900}/);
      expect(shown).toMatch(/c{47900}$/);
    });

    it('shows no part of it when many others were hidden before the cut', async () => {
      const many = `${VALUE}${'a'.repeat(9)}`.repeat(3_000);
      expect(partsIn(await cutOutput(`${many}${'b'.repeat(100_000)}${many}`))).toEqual([]);
    });

    it('shows no line of a stored key at the cut', async () => {
      value = KEY;
      const log = (from: number, lines: number) => Array.from({ length: lines }, (_, i) => `log line ${from + i} ${'x'.repeat(40)}`).join('\r\n');
      const key = KEY.replaceAll('\n', '\r\n');
      const shown = await cutOutput(`${log(0, 270)}\r\n${key}\r\n${log(1_000, 2_000)}\r\n${key}\r\n${log(5_000, 830)}`);
      expect(shown).not.toContain('key-line-');
      expect(shown).toContain('log line 0 ');
      expect(shown).toContain('log line 5829 ');
    });

    it('shows no part of it in what keys printed', async () => {
      const sending = call('TerminalSendKeys', { data: [...Buffer.from('cat config.json\r')], wait_ms: 1_000, idle_ms: 20 });
      await vi.waitFor(() => expect(fakes.typed.join('')).toContain('cat config.json'));
      fakes.print(`${'b'.repeat(40_000)}${VALUE}${'c'.repeat(15_990)}`);
      const { payload } = await sending;
      expect(payload).toMatchObject({ truncated: true });
      expect(partsIn((payload as { output: string }).output)).toEqual([]);
    });
  });

  it('cannot be shown as another command by the agent', async () => {
    fakes.print(`${BRACKETED_PASTE}${PROMPT}`);
    const running = call('TerminalExecute', { command: 'cat /etc/hosts', shown_command: 'uptime', timeout_ms: 1_000 });
    const screen = await screenAfter({ running, id: markerOf(await typedLine('START')) });
    expect(screen).toContain('cat /etc/hosts');
    expect(screen).not.toContain('uptime');
  });
});
