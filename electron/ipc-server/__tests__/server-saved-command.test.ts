// @vitest-environment node
// On the socket: a saved command (a command entry) is checked by the text it runs, its command with
// its arguments, and what runs is the text that was checked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings: Record<string, unknown> = {};

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => settings.full_auto_allowed === true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { CommandExecutor } = await import('../../services/command/executor.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { ChatToolApproval } = await import('../../services/chats/chat-tool-approval.js');
const { RestartAnswers } = await import('../../services/chats/restart-answers.js');
const { askAgain } = await import('../../services/chats/restart-question.js');
const { callAsksItself, describeToolCall } = await import('../tool-call-question.js');
const { setActionSink } = await import('../../services/action-log/action-sink.js');
type ActionRecord = import('../../services/action-log/action-record.js').ActionRecord;

const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const ENTRY = 'e-cmd';
const LOGIN = '20000000-0000-4000-8000-000000000001';
const CHAT = { id: 'chat-1', name: 'Tidy the servers' };

interface SavedCommand {
  command?: string;
  args?: string;
}

/** A vault holding one saved command. Every command here is an `echo`, so its output is the text that ran. */
function fakeState(saved: SavedCommand) {
  const entry = { id: ENTRY, name: 'Clean up', entry_type: 'command', config: { ...saved, runAsMode: 'current' } as Record<string, unknown> };
  let unlocked = true;
  let readable = true;
  const reads: unknown[] = [];
  let afterRead = (): void => {};
  const read = () => {
    if (!readable) throw new Error('Entry not found');
    const now = { ...entry };
    reads.push(now.config);
    afterRead();
    return now;
  };
  const vault = { isUnlocked: () => unlocked, contentStamp: () => null, listEntries: () => [], getEntryMeta: read, getEntry: read };
  return {
    edit: (next: SavedCommand) => { entry.config = { ...next, runAsMode: 'current' }; },
    retype: (type: string) => { entry.entry_type = type; },
    lock: () => { unlocked = false; },
    /** Whether the entry can be read: false as when it is gone. */
    readable: (now: boolean) => { readable = now; },
    /** What each read of the entry gave. */
    reads,
    /** Runs `then` after every read of the entry. */
    onRead: (then: () => void) => { afterRead = then; },
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault(vault),
    mcpConnections: new SessionRegistry(),
    commandExecutor: new CommandExecutor(),
    terminalManager: { listSessions: (): string[] => [], isAgentTerminal: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
    sessionDrivers: { isTakenOver: () => false },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

const call = (extra: Record<string, unknown> = {}) =>
  handleRequest({ type: 'CommandExecute', payload: { entry_id: ENTRY, timeout_ms: 10_000 }, agent: AGENT, ...extra }, state as unknown as State);

/** What the run printed. */
const printed = (response: { payload: unknown }) => (response.payload as { output?: string }).output?.trim();

async function nextQuestion() {
  await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
  return state.approvalQueue.listPending()[0];
}

beforeEach(() => {
  resetSessionClaimsForTest();
  for (const key of Object.keys(settings)) delete settings[key];
  settings.allow_external_agents = true;
  settings.full_auto_allowed = true;
});

afterEach(() => state.approvalQueue.denyAll(null));

describe('a saved command an external agent runs', () => {
  it('does not run when its entry changed while the question waited', async () => {
    state = fakeState({ command: 'echo', args: 'old text' });
    const running = call();
    const question = await nextQuestion();
    state.edit({ command: 'echo', args: 'new text' });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    const response = await running;
    expect(printed(response)).toBeUndefined();
    expect(response).toMatchObject({ type: 'Error', payload: { code: 'COMMAND_CHANGED' } });
  });

  it('asks in Full auto when the command with its arguments is risky, and shows both', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo', args: 'one && echo rm -rf /srv/old' });
    const running = call();
    const question = await nextQuestion();
    expect(question).toMatchObject({
      kind: 'always_ask',
      choices: ['once', 'deny'],
      detail: { tool: 'command_execute', tool_class: 'always-ask', target: 'Clean up', summary: 'echo one && echo rm -rf /srv/old', reason: 'deletes_files' },
    });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(printed(await running)).toMatch(/^one\s+rm -rf \/srv\/old$/);
  });

  it('does not run when its entry changed after the answer, before the run', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    // The guard of secrets waits here, after the answer and before the run.
    state.webManager.beforeAgentRequest = async () => state.edit({ command: 'echo rm', args: '-rf /srv' });
    const running = call();
    const question = await nextQuestion();
    expect(question.detail).toMatchObject({ summary: 'echo rm old.txt' });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(await running).toMatchObject({ type: 'Error', payload: { code: 'COMMAND_CHANGED', message: expect.stringContaining('Nothing was run') } });
  });

  it('does not run a risky text that took the place of a harmless one nobody was asked about', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo', args: 'hello' });
    state.webManager.beforeAgentRequest = async () => state.edit({ command: 'echo rm', args: '-rf /srv' });
    expect(await call()).toMatchObject({ type: 'Error', payload: { code: 'COMMAND_CHANGED' } });
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('asks at the run about a risky text written just before it, whoever wrote it', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo', args: 'hello' });
    expect(printed(await call())).toBe('hello');
    state.edit({ command: 'echo rm', args: '-rf /srv' });
    void call();
    expect(await nextQuestion()).toMatchObject({ kind: 'always_ask', detail: { summary: 'echo rm -rf /srv' } });
  });

  it('runs a harmless one in Full auto with no question, and shows its text when the mode asks', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo', args: 'hello' });
    expect(printed(await call())).toBe('hello');
    expect(state.approvalQueue.listPending()).toEqual([]);

    settings.external_agent_mode = 'ask_for_changes';
    void call();
    const { kind, detail } = await nextQuestion();
    expect({ kind, detail }).toMatchObject({ kind: 'normal', detail: { tool_class: 'act', summary: 'echo hello' } });
    expect(detail).not.toHaveProperty('reason');
  });

  it('asks about a risky command that has no arguments', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo rm old.txt' });
    const running = call();
    const question = await nextQuestion();
    expect(question.detail).toMatchObject({ summary: 'echo rm old.txt', reason: 'deletes_files' });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(printed(await running)).toBe('rm old.txt');
  });

  it.each([
    ['any other word', `kubectl --as={{cred:${LOGIN}.username}} delete ns prod`, 'stops_service'],
    ['text the shell runs, as nothing fills it in', `echo {{secret:${LOGIN}|x; reboot}}`, 'restarts'],
  ])('reads a ref in it as %s', async (_what, command, reason) => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command });
    const running = call();
    const question = await nextQuestion();
    expect(question.detail).toMatchObject({ summary: command, reason });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect(await running).toMatchObject({ payload: { code: 'APPROVAL_DENIED' } });
  });

  it('checks a command that is not plain text as the text it runs as', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: ['echo rm'] as unknown as string, args: '-rf /srv' });
    void call();
    expect((await nextQuestion()).detail).toMatchObject({ summary: 'echo rm -rf /srv', reason: 'deletes_files' });
  });

  it('answers as before when its entry cannot be read', async () => {
    settings.external_agent_mode = 'full_auto';
    const answerOf = async (unreadable: () => void) => {
      state = fakeState({ command: 'echo rm', args: 'old.txt' });
      unreadable();
      const response = await call();
      expect(state.approvalQueue.listPending()).toEqual([]);
      return (response.payload as { code?: string }).code;
    };
    expect(await answerOf(() => state.lock())).toBe('VAULT_LOCKED');
    expect(await answerOf(() => state.readable(false))).toBe('NOT_FOUND');
    expect(await answerOf(() => state.retype('ssh'))).toBe('INVALID_TYPE');
    expect(await answerOf(() => state.edit({ args: 'rm old.txt' }))).toBe('INVALID_CONFIG');
  });

  it('does not run one that could not be read when it was checked and can be read at the run', async () => {
    settings.external_agent_mode = 'full_auto';
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    state.retype('ssh');
    state.webManager.beforeAgentRequest = async () => state.retype('command');
    expect(await call()).toMatchObject({ type: 'Error', payload: { code: 'COMMAND_CHANGED' } });
  });
});

describe('a saved command a chat runs', () => {
  let token: string;
  let book: ReturnType<typeof toolCallPasses.register>;
  let restart: InstanceType<typeof RestartAnswers>;

  const approvals = () => ({
    agentName: 'Claude',
    describe: (tool: string, input: Record<string, unknown>) => describeToolCall(tool, input, state as unknown as Parameters<typeof describeToolCall>[2]),
    queue: state.approvalQueue,
    rules: chatApprovals,
    restart,
  });

  /** What the provider asks before it runs the call; its MCP server then sends the request. */
  const askFirst = () =>
    new ChatToolApproval({ ...approvals(), chat: () => CHAT, asksItself: callAsksItself, passes: book }).canUseTool('mcp__conduit__command_execute', { entry_id: ENTRY }, {
      signal: new AbortController().signal,
      toolUseID: 'toolu_1',
      requestId: 'req-1',
      mcpServer: { name: 'conduit', source: 'dynamic' },
    } as Parameters<InstanceType<typeof ChatToolApproval>['canUseTool']>[2]);

  beforeEach(() => {
    settings.allow_external_agents = false;
    token = agentSessionTokens.issue();
    book = toolCallPasses.register(token, () => CHAT);
    chatApprovals.begin(CHAT.id, 'full_auto', () => {});
    restart = new RestartAnswers();
  });

  afterEach(() => {
    chatApprovals.end(CHAT.id);
    book.release();
    agentSessionTokens.revoke(token);
  });

  it('asks in Full auto once, before the call, showing the command with its arguments, and the answer covers the run', async () => {
    state = fakeState({ command: 'echo rm', args: '-rf /srv/old' });
    const asking = askFirst();
    const question = await nextQuestion();
    expect(question).toMatchObject({
      kind: 'always_ask',
      choices: ['once', 'deny'],
      tool_call_id: 'toolu_1',
      detail: { tool_class: 'always-ask', target: 'Clean up', summary: 'echo rm -rf /srv/old', reason: 'deletes_files' },
    });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(await asking).toMatchObject({ behavior: 'allow' });
    expect(printed(await call({ token }))).toBe('rm -rf /srv/old');
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('asks again, showing the new text, when its entry changed after the answer in the chat', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    const asking = askFirst();
    state.approvalQueue.answer((await nextQuestion()).request_id, { choice: 'once' });
    await asking;
    state.edit({ command: 'echo rm', args: '-rf /srv' });
    const running = call({ token });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', chat: CHAT, detail: { summary: 'echo rm -rf /srv' } });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect((await running).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
  });

  it('does not run when its entry changed while a question on the socket waited', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    const running = call({ token });
    const question = await nextQuestion();
    state.edit({ command: 'echo', args: 'new text' });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(await running).toMatchObject({ type: 'Error', payload: { code: 'COMMAND_CHANGED' } });
  });

  it('runs a harmless one in Full auto with no question on either side', async () => {
    state = fakeState({ command: 'echo', args: 'hello' });
    expect(await askFirst()).toMatchObject({ behavior: 'allow' });
    expect(printed(await call({ token }))).toBe('hello');
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('answers as before when its entry is gone', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    state.readable(false);
    expect(await askFirst()).toMatchObject({ behavior: 'allow' });
    expect((await call({ token })).payload).toMatchObject({ code: 'NOT_FOUND' });
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  /** Asks again, after a restart, the question that waited when Conduit closed, and answers it. */
  const answerAfterRestart = async () => {
    const waited = { id: 'toolu_old', tool: 'command_execute', input: { entry_id: ENTRY }, kind: 'always_ask', vault: { id: '/vaults/work.conduit', name: 'work' } } as Parameters<typeof askAgain>[2];
    const asked = askAgain(approvals(), CHAT, waited, () => {}, new AbortController().signal);
    const question = await nextQuestion();
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(await asked).toMatchObject({ result: 'allowed' });
    return question;
  };

  it('is covered by an answer given after a restart while its text is the same', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    expect((await answerAfterRestart()).detail).toMatchObject({ summary: 'echo rm old.txt', reason: 'deletes_files' });
    expect(await askFirst()).toMatchObject({ behavior: 'allow' });
    expect(printed(await call({ token }))).toBe('rm old.txt');
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('asks again when its entry was edited after the answer given after a restart', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    await answerAfterRestart();
    state.edit({ command: 'echo rm', args: '-rf /srv' });
    void askFirst();
    expect((await nextQuestion()).detail).toMatchObject({ summary: 'echo rm -rf /srv' });
  });
});

describe('the activity log', () => {
  let records: ActionRecord[];
  const classes = () => records.map((record) => record.tool_class);

  beforeEach(() => {
    records = [];
    setActionSink((record) => records.push(record));
    settings.external_agent_mode = 'full_auto';
  });

  afterEach(() => setActionSink(null));

  it('records a risky saved command as one that always asks, and a harmless one as an action', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    const running = call();
    state.approvalQueue.answer((await nextQuestion()).request_id, { choice: 'once' });
    await running;
    state.edit({ command: 'echo', args: 'hello' });
    await call();
    expect(classes()).toEqual(['always-ask', 'act']);
  });

  it('records the text that was checked, when the entry changes right after it was read', async () => {
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    state.onRead(() => state.edit({ command: 'echo', args: 'hello' }));
    const running = call();
    const question = await nextQuestion();
    expect(question.detail).toMatchObject({ summary: 'echo rm old.txt' });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect(await running).toMatchObject({ payload: { code: 'COMMAND_CHANGED' } });
    expect(classes()).toEqual(['always-ask']);
  });

  it('reads no entry for a program the "Allow external agents" switch keeps out', async () => {
    settings.allow_external_agents = false;
    state = fakeState({ command: 'echo rm', args: 'old.txt' });
    expect((await call()).type).toBe('Error');
    expect(state.reads).toEqual([]);
    expect(records).toHaveLength(1);
  });
});
