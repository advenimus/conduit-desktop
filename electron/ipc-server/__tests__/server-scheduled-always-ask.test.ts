// @vitest-environment node
// On the socket: an agent's creating, changing, pausing, resuming or deleting a scheduled chat asks the
// user with Once or Deny only, in every approval mode, whether it comes from a chat Conduit runs, a
// terminal chat or an external agent. Nothing changes until the user says Once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { typed } from '../../ipc/__tests__/open-saved-fake.js';

const settings: Record<string, unknown> = {};

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => settings.full_auto_allowed === true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { agentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { toolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
chatApprovals.followFullAutoSetting(() => true);
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { Scheduler } = await import('../../services/scheduled/scheduler.js');

const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const CHAT = { id: 'chat-1', name: 'Plan the backups' };
const VAULT = { id: '/vaults/work.conduit', name: 'work' };
const NOW = Date.UTC(2026, 11, 3, 13);
const MODES = ['ask', 'ask_for_changes', 'full_auto'] as const;

const NEW = {
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  approval_mode: 'full_auto',
  vaults: ['work'],
  timing: { kind: 'daily', hour: 9, minute: 0 },
};

function fakeState() {
  let ids = 0;
  const scheduler = new Scheduler({
    store: { status: async () => 'saved', load: async () => [], save: async () => {}, startOver: async () => {} },
    host: { typed, start: () => 'run-1', send: async () => {}, fail: () => true, isWorking: () => false, firstEvent: async () => {} },
    now: () => NOW,
    newId: () => `0000000${++ids}-1111-4222-8333-444455556666`.slice(-36),
    viewer: () => null,
    vaults: { isOpen: () => true, anyOpen: () => true },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  });
  const vault = {
    isUnlocked: () => true,
    contentStamp: () => null,
    listEntries: () => [{ id: 'secret-1', name: 'Router', entry_type: 'ssh', config: {}, updated_at: '2026-01-01' }],
    getEntry: () => ({ password: 'synthetic-vault-value' }),
    getEntryMeta: () => ({ name: 'entry', config: {} }),
  };
  return {
    webManager: { beforeAgentRequest: async () => {} },
    scheduler,
    scheduledChats: scheduler,
    approvalQueue: new ApprovalQueue(),
    openVaults: oneOpenVault(vault),
    mcpConnections: { get: () => undefined, values: () => [].values(), delete: () => {} },
    sessionDrivers: { isTakenOver: () => false },
  };
}

type State = Parameters<typeof handleRequest>[1];
let state: ReturnType<typeof fakeState>;
const tokens: string[] = [];
const books: Array<{ release(): void }> = [];

function call(type: string, payload: Record<string, unknown>, token?: string) {
  return handleRequest({ type, payload, agent: AGENT, ...(token ? { token } : {}) }, state as unknown as State);
}

async function nextQuestion() {
  await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
  return state.approvalQueue.listPending()[0];
}

/** The caller each test sends as: an external agent, a terminal chat, or a chat Conduit runs in `mode`. */
function callers(mode: (typeof MODES)[number]) {
  const terminal = agentSessionTokens.issue({ kind: 'terminal', name: 'Claude Code in a terminal' });
  const chat = agentSessionTokens.issue();
  tokens.push(terminal, chat);
  books.push(toolCallPasses.register(chat, () => CHAT));
  chatApprovals.begin(CHAT.id, mode, () => {});
  return [
    { label: 'external agent', token: undefined, chat: null },
    { label: 'terminal chat', token: terminal, chat: null },
    { label: 'chat', token: chat, chat: CHAT },
  ];
}

beforeEach(() => {
  resetSessionClaimsForTest();
  for (const key of Object.keys(settings)) delete settings[key];
  settings.allow_external_agents = true;
  settings.full_auto_allowed = true;
  state = fakeState();
});

afterEach(() => {
  state.approvalQueue.denyAll(null);
  state.scheduler.stop();
  chatApprovals.end(CHAT.id);
  books.splice(0).forEach((b) => b.release());
  tokens.splice(0).forEach((t) => agentSessionTokens.revoke(t));
});

describe('an agent setting up a scheduled chat on the socket', () => {
  it('masks both inline and vault secrets in create, list and edit replies, keeping the originals for the run', async () => {
    settings.external_agent_mode = 'full_auto';
    const original = { ...NEW, name: 'Backup !!synthetic-name!!', instructions: 'Use synthetic-vault-value and !!synthetic-text!!' };
    const creating = call('ScheduledChatCreate', original);
    state.approvalQueue.answer((await nextQuestion()).request_id, { choice: 'once' });
    const created = await creating;
    const [chat] = state.scheduler.list();
    const changing = call('ScheduledChatUpdate', { scheduled_chat_id: chat.id, paused: true });
    state.approvalQueue.answer((await nextQuestion()).request_id, { choice: 'once' });
    for (const reply of [created, await changing, await call('ScheduledChatList', {})]) {
      expect(reply.type).toBe('Success');
      expect(JSON.stringify(reply.payload)).not.toContain('synthetic-');
      expect(JSON.stringify(reply.payload)).toContain('[password: Router]');
    }
    expect(state.scheduler.list()[0].instructions).toBe(original.instructions);
  });

  for (const mode of MODES) {
    it(`asks with Once or Deny only in ${mode}, from every caller, and creates nothing until the user says Once`, async () => {
      settings.external_agent_mode = mode;
      for (const caller of callers(mode)) {
        const denied = call('ScheduledChatCreate', NEW, caller.token);
        const asked = await nextQuestion();
        expect([caller.label, asked.kind, asked.choices, asked.chat]).toEqual([caller.label, 'always_ask', ['once', 'deny'], caller.chat]);
        expect(asked.vault).toEqual(VAULT);
        expect(asked.detail).toMatchObject({ type: 'tool_call', tool: 'scheduled_chat_create', tool_class: 'always-ask' });
        expect(state.approvalQueue.answer(asked.request_id, { choice: 'asset_in_chat' })).toBe('not_offered');
        state.approvalQueue.answer(asked.request_id, { choice: 'deny', note: 'not now' });
        expect((await denied).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
        expect(state.scheduler.list()).toEqual([]);

        const allowed = call('ScheduledChatCreate', NEW, caller.token);
        state.approvalQueue.answer((await nextQuestion()).request_id, { choice: 'once' });
        expect([caller.label, (await allowed).type]).toEqual([caller.label, 'Success']);
        expect(state.scheduler.list().map((c) => c.name)).toEqual(['Backup check']);
        await state.scheduler.remove(state.scheduler.list()[0].id);
      }
    });
  }

  it('asks before every change, pause, resume and delete in Full auto, from every caller', async () => {
    settings.external_agent_mode = 'full_auto';
    const made = await state.scheduler.create({
      name: 'Backup check', instructions: 'Check.', provider: 'claude', model: null, effort: null, approvalMode: 'ask', reach: { kind: 'all' }, memoryOff: false, timing: { kind: 'daily', hour: 9, minute: 0 },
    });
    const id = made.id;
    const changes: Array<[string, Record<string, unknown>]> = [
      ['ScheduledChatUpdate', { scheduled_chat_id: id, approval_mode: 'full_auto' }],
      ['ScheduledChatUpdate', { scheduled_chat_id: id, paused: true }],
      ['ScheduledChatUpdate', { scheduled_chat_id: id, paused: false }],
      ['ScheduledChatDelete', { scheduled_chat_id: id }],
    ];
    for (const caller of callers('full_auto')) {
      for (const [type, payload] of changes) {
        const result = call(type, payload, caller.token);
        const asked = await nextQuestion();
        expect([caller.label, type, asked.kind, asked.choices]).toEqual([caller.label, type, 'always_ask', ['once', 'deny']]);
        state.approvalQueue.answer(asked.request_id, { choice: 'deny', note: null });
        expect((await result).payload).toMatchObject({ code: 'APPROVAL_DENIED' });
      }
    }
    expect(state.scheduler.list().map((c) => [c.id, c.approvalMode, c.paused])).toEqual([[id, 'ask', false]]);
  });

  it('runs a change from a chat once the user\'s answer in the chat opened a pass for that call', async () => {
    const [, , chat] = callers('full_auto');
    const book = toolCallPasses.register(chat.token as string, () => CHAT);
    books.push(book);
    book.open({ toolUseId: 'toolu_1', tool: 'scheduled_chat_create', vaultId: VAULT.id, targetId: null });
    expect((await call('ScheduledChatCreate', NEW, chat.token)).type).toBe('Success');
    expect(state.approvalQueue.listPending()).toEqual([]);
    expect(state.scheduler.list().map((c) => c.name)).toEqual(['Backup check']);
  });

  it('says in the question what the scheduled chat would be: its name, what it does, when, its vaults and its mode', async () => {
    settings.external_agent_mode = 'full_auto';
    const creating = call('ScheduledChatCreate', NEW);
    const asked = await nextQuestion();
    expect(asked.detail).toEqual({
      type: 'tool_call',
      tool: 'scheduled_chat_create',
      tool_class: 'always-ask',
      target: null,
      summary: 'Backup check',
      summary_cut: false,
      schedule: {
        action: 'create', current_name: null, name: 'Backup check', instructions: 'Check the backups on nas-01.', provider: 'claude', model: null, effort: null, approval_mode: 'full_auto',
        vaults: { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'work' }] }, timing: { kind: 'daily', hour: 9, minute: 0 }, paused: false, changes: [],
      },
    });
    state.approvalQueue.answer(asked.request_id, { choice: 'once' });
    await creating;
    const id = state.scheduler.list()[0].id;
    const pausing = call('ScheduledChatUpdate', { scheduled_chat_id: id, paused: true });
    expect((await nextQuestion()).detail).toMatchObject({ tool: 'scheduled_chat_update', target: 'Backup check', summary: 'Backup check', schedule: { action: 'pause', changes: ['paused'] } });
    state.approvalQueue.denyAll(null);
    await pausing;
  });

  it('refuses a call that could not run before asking anything, from every caller', async () => {
    settings.external_agent_mode = 'full_auto';
    for (const caller of callers('full_auto')) {
      expect((await call('ScheduledChatCreate', { ...NEW, vaults: ['Clinic'] }, caller.token)).payload).toMatchObject({ code: 'VAULT_NOT_OPEN' });
      expect((await call('ScheduledChatCreate', { ...NEW, timing: { kind: 'yearly' } }, caller.token)).payload).toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect((await call('ScheduledChatDelete', { scheduled_chat_id: 'nope' }, caller.token)).payload).toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(state.approvalQueue.listPending()).toEqual([]);
  });

  it('refuses vaults outside the asking chat\'s reach before asking', async () => {
    const { chatReaches } = await import('../../services/chats/chat-reach.js');
    const [, , chat] = callers('full_auto');
    chatReaches.begin(CHAT.id, { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'work' }] });
    try {
      expect((await call('ScheduledChatCreate', { ...NEW, vaults: 'all' }, chat.token)).payload).toMatchObject({
        code: 'VAULT_OUT_OF_REACH',
        message: 'This chat reaches only "work", so a scheduled chat it sets up can reach only those vaults. Name them in vaults.',
      });
      expect(state.approvalQueue.listPending()).toEqual([]);
    } finally {
      chatReaches.end(CHAT.id);
    }
  });

  it('lists scheduled chats as a Look: at once in Full auto, and asking in Ask', async () => {
    settings.external_agent_mode = 'full_auto';
    expect((await call('ScheduledChatList', {})).payload).toEqual({ scheduled_chats: [] });
    settings.external_agent_mode = 'ask';
    const listing = call('ScheduledChatList', {});
    const asked = await nextQuestion();
    expect([asked.kind, asked.detail]).toEqual(['normal', expect.objectContaining({ tool: 'scheduled_chat_list', tool_class: 'look' })]);
    state.approvalQueue.answer(asked.request_id, { choice: 'once' });
    expect((await listing).type).toBe('Success');
  });
});
