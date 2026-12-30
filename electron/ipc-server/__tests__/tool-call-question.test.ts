// @vitest-environment node
// A chat asks about an MCP tool call before the MCP server sends anything. The question names the
// vault and asset the call's requests will reach, and the pass the answer opens covers exactly the
// requests the MCP server then sends for that call.
import { describe, expect, it, vi } from 'vitest';
import { callAsksItself, describeToolCall, type ToolCallState } from '../tool-call-question.js';
import { requestClass, requestRisk, requestTool } from '../request-classes.js';
import { requestTargetId } from '../request-detail.js';
import { requestAsset } from '../request-asset.js';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { SessionRegistry, MANUAL, type SessionVault } from '../../services/session-record.js';
import { chooseVaultOf } from '../session-vault.js';
import { passCovers } from '../../services/chats/tool-call-passes.js';
import type { RequestVaultState } from '../request-vault.js';
import type { DescribedCall } from '../../services/chats/chat-tool-approval.js';
import { Scheduler } from '../../services/scheduled/scheduler.js';
import { typed } from '../../ipc/__tests__/open-saved-fake.js';

vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ full_auto_allowed: true }), fullAutoAllowed: () => true }));

const WORK: SessionVault = { kind: 'personal', vaultId: 'lin-work' };
const REF = '{{cred:6f1c2f9e-3333-4c1a-8a1a-000000000001}}';

function fakeVault(file: string, names: Record<string, string>) {
  return {
    isUnlocked: () => true,
    getFilePath: () => file,
    getEntryMeta: (id: string) => {
      if (!(id in names)) throw new Error('NOT_FOUND');
      return { name: names[id] };
    },
  };
}

function setup(opts: { clinic?: boolean } = {}) {
  const registry = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  registry.open({ id: 'lin-work', kind: 'personal', vault: fakeVault('/v/Work.conduit', { 'entry-1': 'web-01 notes' }) });
  if (opts.clinic !== false) registry.open({ id: 'tv-clinic', kind: 'team', vault: fakeVault('/v/clinic.conduit', { 'entry-9': 'Front desk PC' }), name: 'Clinic', teamId: 't1' });
  const sessions = new SessionRegistry();
  sessions.register({ session_id: 's-1', name: 'web-01', connection_type: 'ssh', host: null, port: null, status: 'connected', created_at: 0, origin: { vault: WORK, entryId: 'entry-1', openedBy: MANUAL } });
  const takenOver = new Set<string>();
  const state = { openVaults: registry, mcpConnections: sessions, sessionDrivers: { isTakenOver: (id: string) => takenOver.has(id) } } as unknown as ToolCallState;
  return { state, registry, sessions, takeOver: (id: string) => takenOver.add(id) };
}

function asked(call: DescribedCall) {
  if (call.kind !== 'ask') throw new Error(`refused: ${call.message}`);
  return call;
}

/** The pass the user's Once opens, checked against a request the MCP server sends for the call, as the chat gate sees it. */
function covers(call: DescribedCall, tool: string, request: { type: string; payload: Record<string, unknown> }, state: RequestVaultState): boolean {
  const { vault, targetId, riskyText } = asked(call);
  const resolution = chooseVaultOf(request, state);
  if (resolution.kind === 'refused') return false;
  const pass = { toolUseId: 'toolu_1', tool, vaultId: vault!.id, targetId, riskyText };
  return passCovers(pass, {
    tool: requestTool(request.type),
    toolClass: requestClass(request, { isOwnSession: () => false }),
    vaultId: resolution.vault.question()?.id ?? null,
    targetId: requestTargetId(request.type, request.payload),
    riskyText: requestRisk(request, null)?.text ?? null,
    inputs: 0,
  });
}

describe('what a question about a tool call names', () => {
  it("names a session's own vault and the session, the command and the tool's class", () => {
    const { state } = setup();
    const call = asked(describeToolCall('terminal_execute', { connection_id: 's-1', command: 'df -h' }, state));
    expect(call).toEqual({
      kind: 'ask',
      toolClass: 'act',
      vault: { id: '/v/Work.conduit', name: 'Work' },
      targetId: 's-1',
      assetId: 'entry:entry-1',
      riskyText: null,
      inputs: expect.any(Number),
      session: state.mcpConnections.get('s-1'),
      actsIn: 's-1',
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'df -h', summary_cut: false },
    });
  });

  it('names the vault the call names and the entry by its name', () => {
    const { state } = setup();
    const call = asked(describeToolCall('entry_info', { entry_id: 'entry-9', vault: 'Clinic' }, state));
    expect(call.vault).toEqual({ id: 'tv-clinic', name: 'Clinic' });
    expect(call.detail).toMatchObject({ tool: 'entry_info', tool_class: 'look', target: 'Front desk PC' });
  });

  it('names every open vault for a list that names none', () => {
    const { state } = setup();
    expect(asked(describeToolCall('entry_list', {}, state)).vault).toEqual({ id: '/v/Work.conduit\ntv-clinic', name: 'Work and Clinic' });
  });

  it('takes the class from the call: a credential read that reveals is always-ask', () => {
    const { state } = setup();
    expect(asked(describeToolCall('credential_read', { credential_id: 'entry-1', reveal: true, vault: 'Work' }, state)).toolClass).toBe('always-ask');
    expect(asked(describeToolCall('credential_delete', { credential_id: 'entry-1', vault: 'Work' }, state)).toolClass).toBe('always-ask');
  });

  it("names every open vault for a tool Conduit does not know, which always asks", () => {
    const { state } = setup();
    const call = asked(describeToolCall('echo', { text: 'hello' }, state));
    expect(call).toMatchObject({ toolClass: 'always-ask', vault: { name: 'Work and Clinic' }, targetId: null, detail: { tool: 'echo', summary: 'hello' } });
  });

  it('reads a session named as session_id as it is, and only names connection_id as the session when session_id is not given', () => {
    const { state } = setup();
    expect(asked(describeToolCall('echo', { session_id: 's-1' }, state)).detail.target).toBe('web-01');
    expect(asked(describeToolCall('echo', { session_id: 's-1', connection_id: 'gone' }, state)).detail.target).toBe('web-01');
  });

  it.each([
    ['website_execute_js', { connection_id: 's-1', command: 'document.title', code: 'fetch(1)' }, 'fetch(1)'],
    ['website_navigate', { connection_id: 's-1', text: 'https://good.test', url: 'https://other.test' }, 'https://other.test'],
    ['rdp_type', { connection_id: 's-1', command: 'hello', text: 'rm -rf /srv\n' }, 'rm -rf /srv\n'],
    ['terminal_execute', { connection_id: 's-1', text: 'ls', name: 'ls', command: 'df -h' }, 'df -h'],
    ['website_reload', { connection_id: 's-1', command: 'nothing runs this' }, null],
  ])('shows what %s really does, not an extra field the tool would drop', (tool, input, summary) => {
    const { state } = setup();
    expect(asked(describeToolCall(tool, input, state)).detail.summary).toBe(summary);
  });

  it('names the asset the tool acts on, not one an extra field names', () => {
    const { state } = setup();
    const target = (tool: string, input: Record<string, unknown>) => asked(describeToolCall(tool, { ...input, vault: 'Work' }, state));
    expect(target('terminal_execute', { connection_id: 'gone', session_id: 's-1', command: 'ls' }).targetId).toBe('gone');
    expect(target('connection_close', { connection_id: 's-1', id: 'gone' }).targetId).toBe('s-1');
    expect(target('credential_delete', { credential_id: 'cred-1', entry_id: 'entry-1', id: 'entry-1' })).toMatchObject({ targetId: 'cred-1', detail: { target: null } });
    for (const tool of ['kb_read', 'kb_write', 'kb_verify', 'kb_archive']) expect(target(tool, { article_id: 'article-1', entry_id: 'entry-1' }).targetId).toBe('article-1');
    for (const tool of ['entry_update_notes', 'document_update']) {
      expect(target(tool, { entry_id: 'entry-1', id: 'cred-1', credential_id: 'cred-1', content: 'a' })).toMatchObject({ targetId: 'entry-1', detail: { target: 'web-01 notes' } });
    }
  });

  it('names no asset for a session or entry it cannot find', () => {
    const { state } = setup();
    expect(asked(describeToolCall('terminal_read_pane', { connection_id: 'gone', vault: 'Work' }, state)).detail.target).toBeNull();
    expect(asked(describeToolCall('entry_info', { entry_id: 'missing', vault: 'Clinic' }, state)).detail.target).toBeNull();
  });

  it('shows the keys an agent would type, and none when it sent no text', () => {
    const { state } = setup();
    expect(asked(describeToolCall('terminal_send_keys', { connection_id: 's-1', keys: 'yes\\r' }, state)).detail.summary).toBe('yes\\r');
    expect(asked(describeToolCall('terminal_send_keys', { connection_id: 's-1', keys: 42 }, state)).detail.summary).toBeNull();
  });

  it('is refused, without a question, when the call would act in a session the user took over; reading it still asks', () => {
    const { state, takeOver } = setup();
    takeOver('s-1');
    const call = describeToolCall('terminal_execute', { connection_id: 's-1', command: 'df -h' }, state);
    expect(call).toEqual({ kind: 'refused', message: expect.stringContaining('The user took over this session (web-01)') });
    expect(asked(describeToolCall('terminal_read_pane', { connection_id: 's-1' }, state)).detail.target).toBe('web-01');
  });

  it('is refused, without a question, when the call would act in a session of another chat; reading it still asks', () => {
    const { state, sessions } = setup();
    const owner = { id: 'chat-a', name: 'Patch the servers' };
    sessions.reassign('s-1', { kind: 'chat', chat: owner, agent: null });
    const describeFor = (id: string, tool: string) => describeToolCall(tool, { connection_id: 's-1', command: 'rm -rf x' }, state, null, { id });
    expect(describeFor('chat-b', 'terminal_execute')).toEqual({ kind: 'refused', message: expect.stringContaining('belongs to another Conduit chat ("Patch the servers")') });
    expect(asked(describeFor('chat-b', 'terminal_read_pane')).detail.target).toBe('web-01');
    expect(asked(describeFor('chat-a', 'terminal_execute')).riskyText).toBe('rm -rf x');
  });

  it('has no vault when none is open', () => {
    const state = { openVaults: new OpenVaultRegistry(), mcpConnections: new SessionRegistry(), sessionDrivers: { isTakenOver: () => false } } as unknown as ToolCallState;
    expect(asked(describeToolCall('local_shell_create', {}, state)).vault).toBeNull();
  });

  it("is refused with the request's own reason when the vault cannot be chosen", () => {
    const { state } = setup();
    const call = describeToolCall('entry_info', { entry_id: 'entry-1' }, state);
    expect(call).toEqual({ kind: 'refused', message: expect.stringContaining('Several vaults are open') });
    expect(describeToolCall('entry_info', { entry_id: 'entry-1', vault: 'Home' }, state)).toEqual({ kind: 'refused', message: expect.stringContaining('No open vault') });
  });
});

describe('the asset a question names, for "This asset in this chat"', () => {
  it('is the entry a session was opened to', () => {
    const { state } = setup();
    expect(asked(describeToolCall('terminal_execute', { connection_id: 's-1', command: 'df -h' }, state)).assetId).toBe('entry:entry-1');
  });

  it('is the entry a call names', () => {
    const { state } = setup();
    expect(asked(describeToolCall('entry_info', { entry_id: 'entry-9', vault: 'Clinic' }, state)).assetId).toBe('entry:entry-9');
  });

  it('is the session itself when it was opened to no saved entry', () => {
    const { state } = setup();
    (state.mcpConnections as SessionRegistry).register({ session_id: 's-2', name: 'shell', connection_type: 'local_shell', host: null, port: null, status: 'connected', created_at: 0, origin: { vault: null, entryId: null, openedBy: MANUAL } });
    expect(asked(describeToolCall('terminal_execute', { connection_id: 's-2', command: 'ls', vault: 'Work' }, state)).assetId).toBe('session:s-2');
  });

  it('is none for a call that names no session or entry', () => {
    const { state } = setup();
    expect(asked(describeToolCall('local_shell_create', {}, state)).assetId).toBeNull();
    expect(asked(describeToolCall('entry_list', {}, state)).assetId).toBeNull();
  });

  it('is the same asset the main process reads from the requests the MCP server sends', () => {
    const { state } = setup();
    const sessions = state.mcpConnections;
    const call = asked(describeToolCall('terminal_execute', { connection_id: 's-1', command: 'df -h' }, state));
    expect(requestAsset('TerminalExecute', { session_id: 's-1', command: 'df -h' }, sessions)).toBe(call.assetId);
    expect(requestAsset('TerminalReadScreen', { session_id: 's-1' }, sessions)).toBe(call.assetId);
    expect(requestAsset('ConnectionClose', { id: 's-1' }, sessions)).toBe(call.assetId);
    expect(requestAsset('EntryGetInfo', { id: 'entry-1' }, sessions)).toBe(call.assetId);
    expect(requestAsset('EntryList', {}, sessions)).toBeNull();
    expect(requestAsset('TerminalExecute', { session_id: 'gone' }, sessions)).toBe('session:gone');
  });
});

describe('calls whose handler asks the user itself', () => {
  it('are the reveals of a secret, and nothing else', () => {
    expect(callAsksItself('credential_read', { credential_id: 'c-1', reveal: true, purpose: 'x' })).toBe(true);
    expect(callAsksItself('secret_reveal', { secret: REF, purpose: 'x' })).toBe(true);
    expect(callAsksItself('credential_read', { credential_id: 'c-1' })).toBe(false);
    expect(callAsksItself('credential_read', { credential_id: 'c-1', reveal: 'true' })).toBe(false);
    expect(callAsksItself('credential_delete', { credential_id: 'c-1', reveal: true })).toBe(false);
    expect(callAsksItself('echo', { reveal: true })).toBe(false);
  });
});

describe("the pass covers the requests the MCP server sends for the call, and no other", () => {
  it('a command on a session', () => {
    const { state } = setup();
    const call = describeToolCall('terminal_execute', { connection_id: 's-1', command: 'df -h' }, state);
    expect(covers(call, 'terminal_execute', { type: 'TerminalExecute', payload: { session_id: 's-1', command: 'df -h', timeout_ms: 1000 } }, state)).toBe(true);
    expect(covers(call, 'terminal_execute', { type: 'TerminalReadScreen', payload: { session_id: 's-1', lines: 20 } }, state)).toBe(true);
    expect(covers(call, 'terminal_execute', { type: 'CredentialDelete', payload: { id: 'entry-1', vault: 'Work' } }, state)).toBe(false);
  });

  it('closing a session, whose request names it by id', () => {
    const { state } = setup();
    const call = describeToolCall('connection_close', { connection_id: 's-1' }, state);
    expect(asked(call).vault).toEqual({ id: '/v/Work.conduit', name: 'Work' });
    expect(covers(call, 'connection_close', { type: 'ConnectionClose', payload: { id: 's-1' } }, state)).toBe(true);
  });

  it('editing notes: the read, then the save', () => {
    const { state } = setup();
    const call = describeToolCall('entry_edit_notes', { entry_id: 'entry-9', vault: 'Clinic', edits: [] }, state);
    expect(asked(call).detail).toMatchObject({ tool: 'entry_edit_notes', target: 'Front desk PC' });
    expect(covers(call, 'entry_edit_notes', { type: 'EntryGetInfo', payload: { id: 'entry-9', include_notes: true, vault: 'Clinic' } }, state)).toBe(true);
    expect(covers(call, 'entry_edit_notes', { type: 'EntryUpdateNotes', payload: { id: 'entry-9', notes: 'x', vault: 'Clinic' } }, state)).toBe(true);
    expect(covers(call, 'entry_edit_notes', { type: 'EntryUpdateNotes', payload: { id: 'entry-1', notes: 'x', vault: 'Work' } }, state)).toBe(false);
  });

  it('a list over every open vault', () => {
    const { state } = setup();
    const call = describeToolCall('entry_list', {}, state);
    expect(covers(call, 'entry_list', { type: 'EntryList', payload: { entry_type: null, folder_id: null, tags: null, limit: null } }, state)).toBe(true);
  });

  it('keys with secret refs from another vault, typed into a session', () => {
    const { state } = setup();
    const call = describeToolCall('terminal_send_keys', { connection_id: 's-1', keys: `${REF}\\r`, vault: 'Clinic', wait_ms: 500 }, state);
    expect(asked(call).vault).toEqual({ id: 'tv-clinic', name: 'Clinic' });
    const data = [...new TextEncoder().encode(`${REF}\r`)];
    expect(covers(call, 'terminal_send_keys', { type: 'TerminalSendKeys', payload: { session_id: 's-1', data, wait_ms: 500, vault: 'Clinic' } }, state)).toBe(true);
  });

  it('keys sent without waiting go out as a plain write, which types no secret and takes no other vault', () => {
    const { state } = setup();
    for (const wait_ms of [undefined, 0, '500']) {
      const call = describeToolCall('terminal_send_keys', { connection_id: 's-1', keys: `${REF}\\r`, vault: 'Clinic', wait_ms }, state);
      expect([wait_ms, call]).toEqual([wait_ms, { kind: 'refused', message: expect.stringContaining('was opened from') }]);
    }
    const call = describeToolCall('terminal_send_keys', { connection_id: 's-1', keys: 'ls\\r' }, state);
    expect(covers(call, 'terminal_send_keys', { type: 'TerminalWrite', payload: { session_id: 's-1', data: [108, 115, 13] } }, state)).toBe(true);
  });
});

describe('a question in a chat limited to chosen vaults', () => {
  const ONLY_WORK = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] } as const;

  it('is never asked about a vault outside its reach: the call is refused with the reason', () => {
    const { state } = setup();
    const call = describeToolCall('entry_info', { id: 'entry-9', vault: 'Clinic' }, state, ONLY_WORK);
    expect(call).toEqual({ kind: 'refused', message: expect.stringContaining('This chat cannot reach the vault "Clinic".') });
  });

  it('names only the vaults in its reach, as the request the chat then sends reaches them', () => {
    const { state } = setup();
    expect(asked(describeToolCall('entry_list', {}, state, ONLY_WORK)).vault).toEqual({ id: '/v/Work.conduit', name: 'Work' });
    expect(asked(describeToolCall('entry_list', {}, state)).vault).toEqual({ id: '/v/Work.conduit\ntv-clinic', name: 'Work and Clinic' });
  });
});

describe('a question in a chat about setting up a scheduled chat', () => {
  const ONLY_WORK = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] } as const;
  const NEW = { name: 'Backup check', instructions: 'Check the backups.', provider: 'claude', approval_mode: 'full_auto', vaults: ['Work'], timing: { kind: 'hours', every: 6 } };

  async function withSchedules() {
    const at = setup();
    let ids = 0;
    const scheduler = new Scheduler({
      store: { status: async () => 'saved', load: async () => [], save: async () => {}, startOver: async () => {} },
      host: { typed, start: () => 'run-1', send: async () => {}, fail: () => true, isWorking: () => false, firstEvent: async () => {} },
      now: () => 0,
      newId: () => `0000000${++ids}-1111-4222-8333-444455556666`.slice(-36),
      viewer: () => null,
      vaults: { isOpen: () => true, anyOpen: () => true },
      changed: () => {},
      plan: { runsAllowed: async () => true },
    });
    const made = await scheduler.create({ name: 'Nightly', instructions: 'x', provider: 'codex', model: null, effort: null, approvalMode: 'ask', reach: { kind: 'all' }, memoryOff: false, timing: { kind: 'daily', hour: 1, minute: 0 } });
    scheduler.stop();
    return { ...at, state: { ...at.state, scheduledChats: scheduler } as ToolCallState, id: made.id };
  }

  it('is always-ask, names the vaults it can see, and shows the scheduled chat', async () => {
    const { state } = await withSchedules();
    const call = asked(describeToolCall('scheduled_chat_create', NEW, state, ONLY_WORK));
    expect([call.toolClass, call.vault, call.assetId]).toEqual(['always-ask', { id: '/v/Work.conduit', name: 'Work' }, null]);
    expect(call.detail).toMatchObject({
      tool: 'scheduled_chat_create', tool_class: 'always-ask', target: null, summary: 'Backup check',
      schedule: { action: 'create', approval_mode: 'full_auto', vaults: { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] }, timing: { kind: 'hours', every: 6 } },
    });
  });

  it('is never asked about a call that would be refused: vaults outside the chat\'s reach, a setup that is not complete, an unknown id', async () => {
    const { state } = await withSchedules();
    expect(describeToolCall('scheduled_chat_create', { ...NEW, vaults: 'all' }, state, ONLY_WORK)).toEqual({ kind: 'refused', message: expect.stringContaining('This chat reaches only "Work"') });
    expect(describeToolCall('scheduled_chat_create', { ...NEW, name: '' }, state, ONLY_WORK)).toEqual({ kind: 'refused', message: 'Name the scheduled chat.' });
    expect(describeToolCall('scheduled_chat_delete', { scheduled_chat_id: 'nope' }, state)).toEqual({ kind: 'refused', message: expect.stringContaining('No scheduled chat has the id "nope"') });
  });

  it('opens a pass that covers a change of that one scheduled chat only', async () => {
    const { state, id } = await withSchedules();
    const call = describeToolCall('scheduled_chat_update', { scheduled_chat_id: id, paused: true }, state);
    expect(asked(call).detail).toMatchObject({ target: 'Nightly', schedule: { action: 'pause' } });
    expect(covers(call, 'scheduled_chat_update', { type: 'ScheduledChatUpdate', payload: { scheduled_chat_id: id, paused: true } }, state)).toBe(true);
    expect(covers(call, 'scheduled_chat_update', { type: 'ScheduledChatUpdate', payload: { scheduled_chat_id: 'another', paused: true } }, state)).toBe(false);
    expect(covers(call, 'scheduled_chat_update', { type: 'ScheduledChatDelete', payload: { scheduled_chat_id: id } }, state)).toBe(false);
  });
});
