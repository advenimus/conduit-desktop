// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings: Record<string, unknown> = {};
const check = vi.hoisted(() => ({ broken: false }));

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => settings.full_auto_allowed === true }));
// The real check, or one that breaks: no command text makes the real one throw.
vi.mock('../../services/ai/command-risk.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/ai/command-risk.js')>();
  return { ...real, commandRisk: (text: string) => { if (check.broken) throw new Error('broken check'); return real.commandRisk(text); } };
});

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { conduitChatToken } = await import('./conduit-chat-token.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');

const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const SECRET_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function fakeState() {
  const ran: string[] = [];
  let unlocked = true;
  const vault = {
    isUnlocked: () => unlocked,
    contentStamp: () => null,
    listEntries: () => [],
    getEntryMeta: (id: string) => ({ name: `entry ${id}`, config: {} }),
    getCredential: () => ({ id: SECRET_ID, name: 'root', password: 'hunter2-value', username: null, domain: null }),
  };
  const mcpConnections = new Map<string, { name: string; origin: { openedBy: unknown } }>([
    ['mine', { name: 'SSH mine', origin: { openedBy: { kind: 'external_agent', agent: AGENT } } }],
    ['theirs', { name: 'SSH theirs', origin: { openedBy: { kind: 'external_agent', agent: { id: 'agent-b', pid: 7, client: null } } } }],
    ['manual', { name: 'SSH manual', origin: { openedBy: { kind: 'manual' } } }],
  ]);
  return {
    ran,
    lock: () => { unlocked = false; },
    approvalQueue: new ApprovalQueue(),
    vault,
    openVaults: oneOpenVault(vault),
    mcpConnections: { get: (id: string) => mcpConnections.get(id), values: () => mcpConnections.values(), delete: (id: string) => ran.push(`delete ${id}`) },
    terminalManager: {
      listSessions: (): string[] => [],
      isAgentTerminal: () => false,
      isCommandGoingOut: () => false,
      isFullScreen: () => false,
      isConnected: () => false,
      close: (id: string) => ran.push(`close ${id}`),
      sendKeys: async (id: string, data: Uint8Array) => {
        ran.push(`keys ${id} ${new TextDecoder().decode(data)}`);
        return { content: '' };
      },
      execute: async (id: string, exec: { command: string }) => {
        ran.push(`run ${id} ${exec.command}`);
        return { stdout: '' };
      },
    },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    sessionDrivers: { isTakenOver: () => false },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
    closeSessions: async (ids: readonly string[]) => {
      for (const id of ids) ran.push(`close ${id}`, `delete ${id}`);
    },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;

function call(
  type: string,
  payload: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
  connection: { stopped?: AbortSignal; waiting?: () => void } = {},
) {
  return handleRequest({ type, payload, agent: AGENT, ...extra }, state as unknown as State, connection.stopped, connection.waiting);
}

async function nextQuestion() {
  await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
  return state.approvalQueue.listPending()[0];
}

beforeEach(() => {
  resetSessionClaimsForTest();
  check.broken = false;
  for (const key of Object.keys(settings)) delete settings[key];
  settings.allow_external_agents = true;
  settings.full_auto_allowed = true;
  state = fakeState();
});

afterEach(() => state.approvalQueue.denyAll(null));

describe('the external agent approval mode on the socket', () => {
  it('counts as Ask for changes when it is set to Full auto and Full auto is locked, from the next call on', async () => {
    settings.external_agent_mode = 'full_auto';
    expect((await call('TerminalWrite', { session_id: 'manual', data: [108, 115] })).type).toBe('Success');

    settings.full_auto_allowed = false;
    const result = call('TerminalWrite', { session_id: 'manual', data: [108, 115] });
    expect(await nextQuestion()).toMatchObject({ kind: 'normal', detail: { tool_class: 'act' } });
    state.approvalQueue.denyAll(null);
    await result;
    expect((await call('EntryList')).type).toBe('Success');
  });

  it('starts at Ask for changes: a Look call runs, an Act call waits for the user', async () => {
    expect((await call('EntryList')).type).toBe('Success');
    expect(state.approvalQueue.listPending()).toEqual([]);

    const result = call('TerminalWrite', { session_id: 'manual', data: [108, 115] });
    const question = await nextQuestion();
    expect(question).toMatchObject({
      kind: 'normal',
      choices: ['once', 'deny'],
      vault: { id: '/vaults/work.conduit', name: 'work' },
      agent_name: 'Claude Code',
      detail: { type: 'tool_call', tool: 'terminal_send_keys', tool_class: 'act', target: 'SSH manual', summary: 'ls' },
    });
    expect(state.ran).toEqual([]);
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect((await result).type).toBe('Success');
    expect(state.ran).toEqual(['keys manual ls']);
  });

  it('refuses every call from an external agent while the vault is locked, running and asking nothing', async () => {
    state.lock();
    for (const type of ['EntryList', 'ConnectionList', 'TerminalWrite', 'CredentialDelete', 'LocalShellCreate']) {
      expect((await call(type, { session_id: 'manual', id: 'c1', data: [108] })).payload).toMatchObject({ code: 'VAULT_LOCKED' });
    }
    expect(state.ran).toEqual([]);
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('leaves an agent Conduit started alone, with the vault locked or not', async () => {
    const chat = conduitChatToken();
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] }, { token: chat.token })).type).toBe('Success');
    expect(state.approvalQueue.listPending()).toEqual([]);
    chat.end();
  });

  it('runs Act calls without asking in Full auto, but still asks before deleting an entry', async () => {
    settings.external_agent_mode = 'full_auto';
    expect((await call('TerminalWrite', { session_id: 'manual', data: [120] })).type).toBe('Success');
    const deleting = call('CredentialDelete', { id: 'c1' });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'], detail: { tool: 'credential_delete', target: 'entry c1' } });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: 'keep it' });
    expect((await deleting).payload).toMatchObject({ code: 'APPROVAL_DENIED', message: expect.stringContaining('Their note: keep it.') });
  });

  it('asks before a command that deletes files in Full auto, and runs one that does not', async () => {
    settings.external_agent_mode = 'full_auto';
    expect((await call('TerminalExecute', { session_id: 'manual', command: 'cat notes-rm.txt' })).type).toBe('Success');
    expect(state.approvalQueue.listPending()).toEqual([]);

    const deleting = call('TerminalExecute', { session_id: 'manual', command: 'sudo rm -rf /srv/old' });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'], detail: { tool: 'terminal_execute', tool_class: 'always-ask', summary: 'sudo rm -rf /srv/old', reason: 'deletes_files' } });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect((await deleting).payload).toMatchObject({ code: 'APPROVAL_DENIED', message: expect.stringContaining('Do not try it another way') });
    expect(state.ran).toEqual(['run manual cat notes-rm.txt']);
  });

  it('asks in Full auto when the check for risky commands breaks', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    check.broken = true;
    settings.external_agent_mode = 'full_auto';
    const result = call('TerminalExecute', { session_id: 'manual', command: 'ls' });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'] });
    expect(state.ran).toEqual([]);
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect((await result).type).toBe('Success');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it('asks once, in the reveal dialog, when an external agent asks to see a secret', async () => {
    settings.external_agent_mode = 'full_auto';
    const reading = call('CredentialGet', { id: SECRET_ID, reveal: true, purpose: 'log in' });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', detail: { type: 'reveal', purpose: 'log in' } });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect((await reading).payload).toMatchObject({ password: 'hunter2-value', revealed: true });
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('asks even before a Look call in Ask', async () => {
    settings.external_agent_mode = 'ask';
    const listing = call('EntryList');
    const question = await nextQuestion();
    expect(question.detail).toMatchObject({ tool: 'entry_list', tool_class: 'look' });
    state.approvalQueue.answer(question.request_id, { choice: 'once' });
    expect((await listing).type).toBe('Success');
  });

  it('lets an agent close its own session freely, and asks before it closes anyone else\'s', async () => {
    expect((await call('ConnectionClose', { id: 'mine' })).type).toBe('Success');
    expect(state.ran).toContain('close mine');
    for (const id of ['theirs', 'manual']) {
      void call('ConnectionClose', { id });
      const question = await nextQuestion();
      expect(question.detail).toMatchObject({ tool: 'connection_close', tool_class: 'act' });
      state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    }
    expect(state.ran).not.toContain('close theirs');
    expect(state.ran).not.toContain('close manual');
  });

  it('asks before any secret ref is resolved; typing it into another asset then asks again, by the secret rule', async () => {
    const typed = `echo {{cred:${SECRET_ID}}}`;
    const result = call('TerminalSendKeys', { session_id: 'manual', data: Array.from(new TextEncoder().encode(typed)) });
    const modeQuestion = await nextQuestion();
    expect(modeQuestion.detail).toMatchObject({ type: 'tool_call', summary: typed });
    expect(JSON.stringify(modeQuestion)).not.toContain('hunter2-value');
    state.approvalQueue.answer(modeQuestion.request_id, { choice: 'once' });

    const secretQuestion = await nextQuestion();
    expect(secretQuestion).toMatchObject({ kind: 'always_ask', detail: { type: 'type_secret' } });
    expect(state.ran).toEqual([]);
    state.approvalQueue.answer(secretQuestion.request_id, { choice: 'once' });
    await result;
    expect(state.ran).toEqual(['keys manual echo hunter2-value']);
  });

  it('never skips the secret rule\'s question in Full auto: Deny there types nothing', async () => {
    settings.external_agent_mode = 'full_auto';
    const typed = `echo {{cred:${SECRET_ID}}}`;
    const result = call('TerminalSendKeys', { session_id: 'manual', data: Array.from(new TextEncoder().encode(typed)) });
    const question = await nextQuestion();
    expect(question).toMatchObject({ kind: 'always_ask', choices: ['once', 'deny'], detail: { type: 'type_secret' } });
    state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
    expect((await result).type).toBe('Error');
    expect(state.ran).toEqual([]);
  });

  it('tells the connection to stop timing the call while it asks, and takes the question down when the agent leaves', async () => {
    const waiting = vi.fn();
    const stop = new AbortController();
    const result = call('TerminalWrite', { session_id: 'manual', data: [120] }, {}, { waiting, stopped: stop.signal });
    await nextQuestion();
    expect(waiting).toHaveBeenCalledTimes(1);
    stop.abort();
    expect((await result).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(state.approvalQueue.listPending()).toEqual([]);
    expect(state.ran).toEqual([]);
  });

  describe('a terminal chat Conduit started', () => {
    let launch: ReturnType<typeof agentSessionTokens.forTerminalChat>;
    const fromTerminal = (type: string, payload: Record<string, unknown> = {}) => call(type, payload, { token: launch.env.CONDUIT_AGENT_TOKEN });

    beforeEach(() => {
      settings.allow_external_agents = false;
      launch = agentSessionTokens.forTerminalChat('Claude terminal chat');
    });
    afterEach(() => launch.release());

    it('works with "Allow external agents" off, and goes through the external agent approval mode under its own name', async () => {
      expect((await fromTerminal('EntryList')).type).toBe('Success');
      expect(state.approvalQueue.listPending()).toEqual([]);

      const result = fromTerminal('TerminalWrite', { session_id: 'manual', data: [108, 115] });
      const question = await nextQuestion();
      expect(question).toMatchObject({ kind: 'normal', choices: ['once', 'deny'], agent_name: 'Claude terminal chat', detail: { tool: 'terminal_send_keys', tool_class: 'act' } });
      expect(state.ran).toEqual([]);
      state.approvalQueue.answer(question.request_id, { choice: 'deny', note: null });
      expect((await result).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
      expect(state.ran).toEqual([]);
    });

    it('follows the mode set for external agents: Full auto runs an Act call, Ask asks before a Look call', async () => {
      settings.external_agent_mode = 'full_auto';
      expect((await fromTerminal('TerminalWrite', { session_id: 'manual', data: [120] })).type).toBe('Success');
      settings.external_agent_mode = 'ask';
      void fromTerminal('EntryList');
      expect((await nextQuestion()).detail).toMatchObject({ tool: 'entry_list', tool_class: 'look' });
    });

    it('still asks before an always-ask action in Full auto', async () => {
      settings.external_agent_mode = 'full_auto';
      void fromTerminal('CredentialDelete', { id: 'c1' });
      const deletingEntry = await nextQuestion();
      expect(deletingEntry).toMatchObject({ kind: 'always_ask', agent_name: 'Claude terminal chat' });
      state.approvalQueue.answer(deletingEntry.request_id, { choice: 'deny', note: null });
      void fromTerminal('TerminalExecute', { session_id: 'manual', command: 'rm notes.txt' });
      expect(await nextQuestion()).toMatchObject({ kind: 'always_ask', agent_name: 'Claude terminal chat', detail: { summary: 'rm notes.txt' } });
    });

    it('is refused every call while the vault is locked', async () => {
      state.lock();
      expect((await fromTerminal('EntryList')).payload).toMatchObject({ code: 'VAULT_LOCKED' });
      expect(state.approvalQueue.listPending()).toEqual([]);
    });

    it('keeps its question waiting when "Allow external agents" is turned off', async () => {
      settings.allow_external_agents = true;
      const result = fromTerminal('TerminalWrite', { session_id: 'manual', data: [120] });
      const question = await nextQuestion();
      state.approvalQueue.denyFromOutside('External agents were turned off in Conduit.');
      expect(state.approvalQueue.listPending()).toEqual([question]);
      state.approvalQueue.answer(question.request_id, { choice: 'once' });
      expect((await result).type).toBe('Success');
    });

    it('is refused with the switch message once the chat has ended', async () => {
      launch.release();
      expect((await fromTerminal('EntryList')).payload).toMatchObject({ code: 'EXTERNAL_AGENTS_OFF' });
    });
  });

  it('still refuses another agent\'s session before asking anything', async () => {
    settings.external_agent_mode = 'full_auto';
    const other = { id: 'agent-b', pid: process.pid, client: 'codex' };
    state.terminalManager.listSessions = () => ['manual'];
    expect((await handleRequest({ type: 'TerminalWrite', payload: { session_id: 'manual', data: [1] }, agent: other }, state as unknown as State)).type).toBe('Success');
    settings.external_agent_mode = 'ask_for_changes';
    expect((await call('TerminalWrite', { session_id: 'manual', data: [1] })).payload).toMatchObject({ code: 'SESSION_IN_USE' });
    expect(state.approvalQueue.listPending()).toEqual([]);
  });
});
