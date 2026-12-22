// @vitest-environment node
// A Claude chat starts the user's own Claude Code once, with only Conduit's tools, and keeps that one
// process for the whole chat. These tests check what the chat hands the Agent SDK.
import { describe, expect, it, vi } from 'vitest';
import { ClaudeChat, type ClaudeChatDeps } from '../claude-chat.js';
import { applyChatEvents, newTranscript, type ChatEvent } from '../chat-events.js';
import { signedOutChatMessage } from '../../ai/providers/provider-help.js';
import { resumePoint } from '../chat-record.js';
import { fakeQuery, settle, type FakeQuery } from './claude-chat-fake.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';
import { ROW_WAIT_MS } from '../rows-before-questions.js';

const USER_INSTALL = { path: '/Users/sam/.local/bin/claude', env: { HOME: '/Users/sam', PATH: '/usr/bin:/bin' }, chatStart: { allowed: true as const } };

function chatWith(fake: FakeQuery, over: Partial<ClaudeChatDeps> = {}) {
  const events: ChatEvent[] = [];
  const released: string[] = [];
  let issued = 0;
  const deps: ClaudeChatDeps = {
    query: fake.query as ClaudeChatDeps['query'],
    findInstall: async () => USER_INSTALL,
    conduitServer: (tokenEnv) => ({ type: 'stdio', command: 'node', args: ['/app/mcp/dist/index.js'], env: { CONDUIT_SOCKET_PATH: '/tmp/c.sock', ...tokenEnv } }),
    tokens: {
      forNewAgent: () => {
        const token = `token-${++issued}`;
        return { env: { CONDUIT_AGENT_TOKEN: token }, release: () => released.push(token) };
      },
    },
    workDir: '/data/chats/c1',
    sessions: { fork: async () => ({ sessionId: 'unused' }), messages: async () => [] },
    instructions: 'You are an agent inside Conduit.',
    chatId: 'chat-1',
    toolApproval: (token, chat) =>
      new ChatToolApproval({
        chat,
        agentName: 'Claude',
        describe: () => ({ kind: 'refused', message: 'not asked in this test' }),
        asksItself: () => false,
        queue: new ApprovalQueue(),
        passes: new ToolCallPasses().register(token, chat),
        rules: new ChatApprovals(),
      }),
    ...over,
  };
  const chat = new ClaudeChat(deps, (e) => events.push(e));
  return { chat, events, released };
}

describe('what a Claude chat starts Claude Code with', () => {
  it("runs the user's own install with the hand-built environment, no settings, no built-in tools and only Conduit's MCP server", async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake);
    await chat.send('hello');
    expect(fake.calls).toHaveLength(1);
    const options = fake.calls[0].options;
    expect(options).toMatchObject({
      pathToClaudeCodeExecutable: '/Users/sam/.local/bin/claude',
      env: { HOME: '/Users/sam', PATH: '/usr/bin:/bin' },
      cwd: '/data/chats/c1',
      settingSources: [],
      tools: [],
      strictMcpConfig: true,
      settings: { disableClaudeAiConnectors: true },
      permissionMode: 'default',
      includePartialMessages: true,
      systemPrompt: 'You are an agent inside Conduit.',
    });
    expect(Object.keys(options.mcpServers as object)).toEqual(['conduit']);
    expect((options.mcpServers as Record<string, unknown>).conduit).toEqual({
      type: 'stdio',
      command: 'node',
      args: ['/app/mcp/dist/index.js'],
      env: { CONDUIT_SOCKET_PATH: '/tmp/c.sock', CONDUIT_AGENT_TOKEN: 'token-1' },
      alwaysLoad: true,
    });
    expect(typeof options.canUseTool).toBe('function');
    expect(options).not.toHaveProperty('allowDangerouslySkipPermissions');
    expect(options).not.toHaveProperty('spawnClaudeCodeProcess');
    expect(options).not.toHaveProperty('allowedTools');
    expect(await fake.prompts()).toEqual(['hello']);
  });
});

const streamEvent = (event: Record<string, unknown>) => ({ type: 'stream_event', event, session_id: 's-1', parent_tool_use_id: null });
const assistant = (id: string, content: unknown[]) => ({ type: 'assistant', message: { id, role: 'assistant', content }, session_id: 's-1', parent_tool_use_id: null });

describe('the reply as chat events', () => {
  it('streams the text deltas in order and does not repeat them when the whole message arrives', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('remember');
    fake.emit({ type: 'system', subtype: 'init', tools: ['mcp__conduit__echo'] });
    fake.emit(streamEvent({ type: 'message_start', message: { id: 'msg_1' } }));
    fake.emit(streamEvent({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }));
    fake.emit(streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } }));
    fake.emit(assistant('msg_1', [{ type: 'thinking', thinking: '', signature: 'x' }]));
    fake.emit(streamEvent({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }));
    fake.emit(streamEvent({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'P' } }));
    fake.emit(streamEvent({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'ELICAN' } }));
    fake.emit(assistant('msg_1', [{ type: 'text', text: 'PELICAN' }]));
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: 'PELICAN', session_id: 's-1' });
    await settle();
    expect(events).toEqual([
      { type: 'user_message', text: 'remember', id: expect.any(String) },
      { type: 'conversation', id: 's-1', model: null },
      { type: 'thinking' },
      { type: 'text_delta', text: 'P' },
      { type: 'text_delta', text: 'ELICAN' },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    expect(chat.running).toBe(false);
  });

  it('streams the thinking text when Claude shares it, and does not repeat it from the whole message', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('think');
    fake.emit(streamEvent({ type: 'message_start', message: { id: 'msg_t' } }));
    fake.emit(streamEvent({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }));
    fake.emit(streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Weigh ' } }));
    fake.emit(streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } }));
    fake.emit(streamEvent({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'it.' } }));
    fake.emit(assistant('msg_t', [{ type: 'thinking', thinking: 'Weigh it.', signature: 'x' }]));
    await settle();
    expect(events.slice(2)).toEqual([
      { type: 'thinking' },
      { type: 'thinking_delta', text: 'Weigh ' },
      { type: 'thinking_delta', text: 'it.' },
    ]);
  });

  it('shows the thinking text of a whole message that came without deltas', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('think');
    fake.emit(assistant('msg_w', [{ type: 'thinking', thinking: 'All at once.', signature: 'x' }, { type: 'thinking', thinking: '', signature: 'y' }]));
    await settle();
    expect(events.slice(-3)).toEqual([{ type: 'thinking' }, { type: 'thinking_delta', text: 'All at once.' }, { type: 'thinking' }]);
  });

  it('shows a whole message that came without deltas', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit(assistant('msg_2', [{ type: 'text', text: 'ok' }]));
    await settle();
    expect(events.at(-1)).toEqual({ type: 'text_delta', text: 'ok' });
  });

  it('shows a tool call and its result', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('echo');
    fake.emit(assistant('msg_3', [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__conduit__echo', input: { text: 'hi' } }]));
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true, content: [{ type: 'text', text: 'not run' }] }] }, session_id: 's-1', parent_tool_use_id: null });
    await settle();
    expect(events.slice(1)).toEqual([
      { type: 'conversation', id: 's-1', model: null },
      { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__echo', input: { text: 'hi' } },
      { type: 'tool_result', id: 'toolu_1', output: 'not run', isError: true },
    ]);
  });

  it('shows the screenshot a tool returned with its result', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('look');
    fake.emit(assistant('msg_4', [{ type: 'tool_use', id: 'toolu_2', name: 'mcp__conduit__rdp_screenshot', input: {} }]));
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } };
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', content: [image, { type: 'text', text: '{"width":1024}' }] }] }, session_id: 's-1', parent_tool_use_id: null });
    await settle();
    expect(events.at(-1)).toEqual({ type: 'tool_result', id: 'toolu_2', output: '{"width":1024}', isError: false, images: [{ kind: 'image', mediaType: 'image/jpeg', data: 'AAAA' }] });
  });

  it('ends a turn that failed in plain words, with the reason kept as detail', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Prompt is too long'], session_id: 's-1' });
    await settle();
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply', detail: 'Prompt is too long' });
  });

  it('says in plain words how to sign in when Claude Code is not signed in, and keeps its own words as detail', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit({ ...assistant('msg_5', [{ type: 'text', text: 'Not logged in · Please run /login' }]), error: 'authentication_failed' });
    fake.emit({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', session_id: 's-1' });
    await settle();
    expect(events.some((e) => e.type === 'text_delta')).toBe(false);
    expect(events.at(-1)).toEqual({
      type: 'turn_ended',
      outcome: 'error',
      message: signedOutChatMessage('claude'),
      detail: 'Not logged in · Please run /login',
    });
    expect(signedOutChatMessage('claude')).toContain('`claude auth login`');
  });

  it('turns a sign-in refusal that only shows in the result text into the same plain words', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit({ type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login', session_id: 's-1' });
    await settle();
    expect(events.at(-1)).toMatchObject({ type: 'turn_ended', outcome: 'error', message: signedOutChatMessage('claude') });
  });

  it('does not take other failures for a lost sign-in', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit({ ...assistant('msg_6', [{ type: 'text', text: 'Slow down' }]), error: 'rate_limit' });
    fake.emit({ type: 'result', subtype: 'success', is_error: true, result: 'Rate limited', session_id: 's-1' });
    await settle();
    expect(events.at(-1)).toMatchObject({ message: 'Claude could not finish this reply' });
  });
});

describe("the chat's start and end", () => {
  it('starts nothing and says why when the install check refuses the chat', async () => {
    const fake = fakeQuery();
    const refused = { path: '/Users/sam/.local/bin/claude', env: {}, chatStart: { allowed: false as const, message: 'Conduit needs Claude Code 2.1.335 or newer.' } };
    const { chat, released } = chatWith(fake, { findInstall: async () => refused });
    await expect(chat.send('hi')).rejects.toThrow('Conduit needs Claude Code 2.1.335 or newer.');
    expect(fake.calls).toHaveLength(0);
    expect(released).toEqual([]);
  });

  it('passes on the install check note about an untested version before the first message', async () => {
    const fake = fakeQuery();
    const newer = { ...USER_INSTALL, note: 'Claude Code 2.2.0 is newer than the version Conduit was tested with (2.1.335).' };
    const { chat, events } = chatWith(fake, { findInstall: async () => newer });
    await chat.send('hi');
    expect(events.slice(0, 2)).toEqual([
      { type: 'notice', text: 'Claude Code 2.2.0 is newer than the version Conduit was tested with (2.1.335).' },
      { type: 'user_message', text: 'hi', id: expect.any(String) },
    ]);
  });

  it("starts nothing without Conduit's tools, and ends the token it took", async () => {
    const fake = fakeQuery();
    const { chat, released } = chatWith(fake, { conduitServer: () => null });
    await expect(chat.send('hi')).rejects.toThrow(/Conduit's tools/);
    expect(fake.calls).toHaveLength(0);
    expect(released).toEqual(['token-1']);
  });

  it('ends the token when the start throws', async () => {
    const fake = fakeQuery();
    const { chat, released } = chatWith(fake, { query: () => { throw new Error('spawn failed'); } });
    await expect(chat.send('hi')).rejects.toThrow('spawn failed');
    expect(released).toEqual(['token-1']);
  });

  it('says how to sign in when Claude Code exits because it is not signed in', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.finish(new Error('Claude Code returned an error result: Not logged in · Please run /login'));
    await settle();
    expect(events.at(-1)).toMatchObject({ type: 'ended', message: signedOutChatMessage('claude') });
  });

  it('says the chat ended when Claude stops, ends the token and takes no more messages', async () => {
    const fake = fakeQuery();
    const { chat, events, released } = chatWith(fake);
    await chat.send('hi');
    fake.finish(new Error('Claude Code process terminated by signal SIGKILL'));
    await settle();
    expect(events.at(-1)).toEqual({ type: 'ended', message: 'Claude stopped working on this chat', detail: 'Claude Code process terminated by signal SIGKILL' });
    expect(released).toEqual(['token-1']);
    expect(chat.running).toBe(false);
    await expect(chat.send('again')).rejects.toThrow(/ended/);
    expect(fake.calls).toHaveLength(1);
  });

  it('does not repeat the reason after a turn that failed', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Prompt is too long'], session_id: 's-1' });
    fake.finish(new Error('Claude Code returned an error result: Prompt is too long'));
    await settle();
    expect(events.slice(-2)).toEqual([
      { type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply', detail: 'Prompt is too long' },
      { type: 'ended' },
    ]);
  });

  it('closing ends the process, the input and the token, once', async () => {
    const fake = fakeQuery();
    const { chat, events, released } = chatWith(fake);
    await chat.send('hi');
    chat.close();
    chat.close();
    await settle();
    expect(fake.closed).toBe(1);
    expect(released).toEqual(['token-1']);
    expect(events.at(-1)).toEqual({ type: 'ended' });
  });

  it('starts no process for a chat closed while its install check ran', async () => {
    const fake = fakeQuery();
    let checked!: () => void;
    const slow = () => new Promise<typeof USER_INSTALL>((resolve) => (checked = () => resolve(USER_INSTALL)));
    const { chat, released } = chatWith(fake, { findInstall: slow });
    const sent = chat.send('hi');
    chat.close();
    checked();
    await expect(sent).rejects.toThrow(/ended/);
    expect(fake.calls).toHaveLength(0);
    expect(released).toEqual([]);
  });

  it('starts one process when two messages arrive while it starts, and takes only the first', async () => {
    const fake = fakeQuery();
    const checks: Array<() => void> = [];
    const slow = () => new Promise<typeof USER_INSTALL>((resolve) => checks.push(() => resolve(USER_INSTALL)));
    const { chat } = chatWith(fake, { findInstall: slow });
    const first = chat.send('one');
    const second = chat.send('two');
    checks.forEach((checked) => checked());
    await first;
    await expect(second).rejects.toThrow(/reply/);
    expect(fake.calls).toHaveLength(1);
    expect(await fake.prompts()).toEqual(['one']);
  });

  it("shows the sign-in method from the chat's start-up, never the email", async () => {
    const fake = fakeQuery({ apiProvider: 'firstParty', subscriptionType: 'max', email: 'sam@example.com' });
    const { chat, events } = chatWith(fake);
    await chat.send('hi');
    fake.emit({ type: 'system', subtype: 'init', apiKeySource: 'none' });
    await settle();
    expect(events.filter((e) => e.type === 'sign_in')).toEqual([{ type: 'sign_in', label: 'Claude subscription' }]);
    expect(JSON.stringify(events)).not.toContain('sam@example.com');
  });
});

describe('stopping a reply', () => {
  it('asks Claude to stop the running reply, and does nothing when none runs', async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake);
    await chat.interrupt();
    expect(fake.interrupted).toBe(0);
    await chat.send('hi');
    await chat.interrupt();
    expect(fake.interrupted).toBe(1);
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's-1' });
    await settle();
    await chat.interrupt();
    expect(fake.interrupted).toBe(1);
  });
});

describe("the chat's tool calls ask the user", () => {
  type CanUse = (name: string, input: unknown, opts: unknown) => Promise<Record<string, unknown>>;
  const askOpts = (toolUseID: string) => ({ signal: new AbortController().signal, suggestions: [], toolUseID });
  const covers = (passes: ToolCallPasses, token: string) => passes.covers(token, { tool: 'echo', toolClass: 'always-ask', vaultId: 'vault-a', targetId: null, riskyText: null, inputs: 0 });

  function asking(fake: FakeQuery) {
    const queue = new ApprovalQueue();
    const passes = new ToolCallPasses();
    const made = chatWith(fake, {
      toolApproval: (token, chat, emit) =>
        new ChatToolApproval({
          chat,
          agentName: 'Claude',
          describe: (tool, input) => ({ kind: 'ask', toolClass: 'always-ask', vault: { id: 'vault-a', name: 'Work' }, targetId: null, assetId: null, detail: { type: 'tool_call', tool, tool_class: 'always-ask', target: null, summary: String((input as { text?: string }).text ?? '') } }),
          asksItself: () => false,
          queue,
          passes: passes.register(token, chat),
          rules: new ChatApprovals(),
          emit,
        }),
    });
    return { ...made, queue, passes };
  }

  it('asks in the approval queue, naming the chat after its first message, and lets the call run on Once', async () => {
    const fake = fakeQuery();
    const { chat, queue, passes } = asking(fake);
    await chat.send('Check the disks on web-01 and tell me which one is full');
    const canUseTool = fake.calls[0].options.canUseTool as CanUse;
    const answer = canUseTool('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    const [question] = queue.listPending();
    expect(question.chat).toEqual({ id: 'chat-1', name: 'Check the disks on web-01 and tell me which one is…' });
    expect(question.vault).toEqual({ id: 'vault-a', name: 'Work' });
    queue.answer(question.request_id, { choice: 'once' });
    expect(await answer).toEqual({ behavior: 'allow', updatedInput: { text: 'hi' } });
    expect(passes.chatOf('token-1')?.id).toBe('chat-1');
    expect(covers(passes, 'token-1')).toBe(true);
  });

  it("names the chat after the user's own words, not the context Conduit put ahead of them", async () => {
    const fake = fakeQuery();
    const { chat, queue } = asking(fake);
    await chat.send('Context from Conduit: this chat is about the asset "nas-01".\n\nWhy is the pool degraded?', 'Why is the pool degraded?');
    void (fake.calls[0].options.canUseTool as CanUse)('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    expect(queue.listPending()[0].chat).toEqual({ id: 'chat-1', name: 'Why is the pool degraded' });
  });

  it("ends the call's pass with its result, and every pass with the turn", async () => {
    const fake = fakeQuery();
    const { chat, queue, passes } = asking(fake);
    await chat.send('echo');
    const canUseTool = fake.calls[0].options.canUseTool as CanUse;
    const answer = canUseTool('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    await answer;
    fake.emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }, session_id: 's-1', parent_tool_use_id: null });
    await settle();
    expect(covers(passes, 'token-1')).toBe(false);

    const second = canUseTool('mcp__conduit__echo', { text: 'again' }, askOpts('toolu_2'));
    await settle();
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    await second;
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's-1' });
    await settle();
    expect(covers(passes, 'token-1')).toBe(false);
  });

  // The SDK hands Claude's permission request to the chat as soon as it reads it, ahead of the assistant
  // message that holds the call, which waits in the message stream until the chat reads it.
  it("records the call's row before its question when the permission request overtakes the assistant message", async () => {
    const fake = fakeQuery();
    const { chat, events, queue } = asking(fake);
    await chat.send('echo');
    const answer = (fake.calls[0].options.canUseTool as CanUse)('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    expect(queue.listPending()[0].tool_call_id).toBe('toolu_1');
    fake.emit({ type: 'assistant', message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__conduit__echo', input: { text: 'hi' } }] }, session_id: 's-1', parent_tool_use_id: null });
    await settle();
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    await answer;
    const at = (type: string) => events.findIndex((e) => e.type === type);
    expect(at('tool_call')).toBeGreaterThanOrEqual(0);
    expect(at('tool_call')).toBeLessThan(at('question'));
    expect(at('question')).toBeLessThan(at('question_answered'));
    const tool = applyChatEvents(newTranscript('claude'), events).messages.flatMap((m) => (m.role === 'agent' ? m.blocks : [])).find((b) => b.kind === 'tool');
    expect(tool).toMatchObject({ id: 'toolu_1', asked: { summary: 'hi' }, answer: { choice: 'once' } });
  });

  it('asks and records a question whose row never comes while the stream stays open, once the wait for the row runs out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fake = fakeQuery();
      const { chat, events, queue } = asking(fake);
      await chat.send('echo');
      const answer = (fake.calls[0].options.canUseTool as CanUse)('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_lost'));
      await settle();
      expect(queue.listPending().map((q) => q.tool_call_id)).toEqual(['toolu_lost']);
      expect(events.some((e) => e.type === 'question')).toBe(false);
      await vi.advanceTimersByTimeAsync(ROW_WAIT_MS);
      expect(events.filter((e) => e.type === 'question').map((e) => (e as { id: string }).id)).toEqual(['toolu_lost']);
      queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
      expect(await answer).toMatchObject({ behavior: 'allow' });
      expect(events.at(-1)).toMatchObject({ type: 'question_answered', id: 'toolu_lost', choice: 'once' });
      fake.emit({ type: 'assistant', message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_lost', name: 'mcp__conduit__echo', input: { text: 'hi' } }] }, session_id: 's-1', parent_tool_use_id: null });
      await settle();
      expect(events.at(-1)).toMatchObject({ type: 'tool_call', id: 'toolu_lost' });
      expect(events.filter((e) => e.type.startsWith('question')).map((e) => e.type)).toEqual(['question', 'question_answered']);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a question whose row never came when the Claude process ends, so a saved chat can ask it again", async () => {
    const fake = fakeQuery();
    const { chat, events } = asking(fake);
    await chat.send('echo');
    const answer = (fake.calls[0].options.canUseTool as CanUse)('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    fake.finish(new Error('Claude Code process terminated by signal SIGKILL'));
    await answer;
    await settle();
    const types = events.map((e) => e.type);
    expect(types.filter((t) => t.startsWith('question'))).toEqual(['question', 'question_taken_down']);
    expect(types.indexOf('question')).toBeLessThan(types.indexOf('ended'));
  });

  it('takes a waiting question down when the chat closes, and the call does not run', async () => {
    const fake = fakeQuery();
    const { chat, queue, passes } = asking(fake);
    await chat.send('echo');
    const answer = (fake.calls[0].options.canUseTool as CanUse)('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    expect(queue.listPending()).toHaveLength(1);
    chat.close();
    expect(queue.listPending()).toEqual([]);
    expect((await answer).behavior).toBe('deny');
    expect(passes.chatOf('token-1')).toBeNull();
  });

  it('takes a waiting question down when the Claude process dies', async () => {
    const fake = fakeQuery();
    const { chat, queue } = asking(fake);
    await chat.send('echo');
    const answer = (fake.calls[0].options.canUseTool as CanUse)('mcp__conduit__echo', { text: 'hi' }, askOpts('toolu_1'));
    await settle();
    fake.finish(new Error('Claude Code process terminated by signal SIGKILL'));
    await settle();
    expect(queue.listPending()).toEqual([]);
    expect((await answer).behavior).toBe('deny');
  });
});

describe('one Claude process for the whole chat', () => {
  it('sends the next message into the same process, after the first reply ends', async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake);
    await chat.send('one');
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' });
    await settle();
    await chat.send('two');
    expect(fake.calls).toHaveLength(1);
    expect(await fake.prompts()).toEqual(['one', 'two']);
    expect(fake.closed).toBe(0);
  });

  it('takes no new message while a reply is still coming', async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake);
    await chat.send('one');
    await expect(chat.send('two')).rejects.toThrow(/reply/);
    expect(await fake.prompts()).toEqual(['one']);
  });
});

describe('the model of a Claude chat', () => {
  const CLAUDE_MODELS = [
    { value: 'default', displayName: 'Default (recommended)', description: 'The best model for most tasks', resolvedModel: 'claude-x-5' },
    { value: 'haiku', displayName: 'Haiku', description: 'Fastest' },
  ];
  const CHOICES = [
    { value: 'default', label: 'Default (recommended)', description: 'The best model for most tasks', efforts: [] },
    { value: 'haiku', label: 'Haiku', description: 'Fastest', efforts: [] },
  ];

  async function started() {
    const fake = fakeQuery({}, CLAUDE_MODELS);
    const { chat, events } = chatWith(fake);
    await chat.send('hello');
    await settle();
    return { fake, chat, events };
  }

  it("offers the models the chat's own Claude Code lists once it has started", async () => {
    const { events } = await started();
    expect(events).toContainEqual({ type: 'model', current: null, choices: CHOICES });
  });

  it('changes the model from the next message, letting the running reply finish on its own, and says so', async () => {
    const { fake, chat, events } = await started();
    await chat.setModel('haiku');
    expect(fake.modelsSet).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'model', current: 'haiku', choices: CHOICES, switched: true });
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' });
    await settle();
    await chat.send('next');
    expect(fake.modelsSet).toEqual(['haiku']);
    expect(fake.calls).toHaveLength(1);
  });

  it('changes the model at once between replies', async () => {
    const { fake, chat } = await started();
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' });
    await settle();
    await chat.setModel('haiku');
    expect(fake.modelsSet).toEqual(['haiku']);
  });

  it('takes only a model Claude Code offered', async () => {
    const { fake, chat } = await started();
    await expect(chat.setModel('gpt-6-luna')).rejects.toThrow('Claude does not offer that model in this chat.');
    expect(fake.modelsSet).toEqual([]);
  });

  it('waits for the model list of a process that just started, as in a chat opened again from its record', async () => {
    const fake = fakeQuery({}, CLAUDE_MODELS);
    let list = (_models: unknown[]) => {};
    const listed = new Promise<unknown[]>((resolve) => (list = resolve));
    const query = (args: Parameters<FakeQuery['query']>[0]) => ({ ...(fake.query(args) as object), supportedModels: () => listed });
    const { chat } = chatWith(fake, { query: query as ClaudeChatDeps['query'] });
    await chat.open();
    const changed = chat.setModel('haiku');
    list(CLAUDE_MODELS);
    await changed;
    expect(fake.modelsSet).toEqual(['haiku']);
  });

  it('waits for the chat to start before the model can change', async () => {
    const { chat } = chatWith(fakeQuery({}, CLAUDE_MODELS));
    await expect(chat.setModel('haiku')).rejects.toThrow('The model can change once the chat has started.');
  });

  it('starts Claude Code on the model chosen when the chat started, and the default otherwise', async () => {
    const chosen = fakeQuery({}, CLAUDE_MODELS);
    const { chat } = chatWith(chosen, { model: 'haiku' });
    await chat.send('hello');
    expect(chosen.calls[0].options.model).toBe('haiku');
    const plain = fakeQuery();
    await chatWith(plain).chat.send('hello');
    expect('model' in plain.calls[0].options).toBe(false);
  });
});

describe('a Claude chat across a restart', () => {
  const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' };

  it("records the Claude session it is on as the chat's conversation, once, so a saved chat can continue on it", async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake, { model: 'haiku' });
    await chat.send('one');
    fake.emit(assistant('msg_1', [{ type: 'text', text: 'ok' }]));
    fake.emit(result);
    await settle();
    await chat.send('two');
    fake.emit(result);
    await settle();
    expect(events.filter((e) => e.type === 'conversation')).toEqual([{ type: 'conversation', id: 's-1', model: 'haiku' }]);
    expect(events.findIndex((e) => e.type === 'conversation')).toBeLessThan(events.findIndex((e) => e.type === 'text_delta'));
  });

  it('continues a saved chat on the model last chosen in it, not the one it started on', async () => {
    const fake = fakeQuery({}, [{ value: 'haiku', displayName: 'Haiku', description: 'Fastest' }]);
    const { chat, events } = chatWith(fake);
    await chat.send('one');
    fake.emit(result);
    await settle();
    await chat.setModel('haiku');
    expect(resumePoint(events)).toEqual({ conversationId: 's-1', model: 'haiku' });
  });

  it('notes a model switch in the chat: the switch comes before the conversation names the new model', async () => {
    const fake = fakeQuery({}, [{ value: 'haiku', displayName: 'Haiku', description: 'Fastest' }]);
    const { chat, events } = chatWith(fake);
    await chat.send('one');
    fake.emit(result);
    await settle();
    await chat.setModel('haiku');
    const notes = applyChatEvents(newTranscript('claude'), events).messages.flatMap((m) => (m.role === 'note' ? [m.text] : []));
    expect(notes).toEqual(['Switched to Haiku']);
  });

  it('opens a saved session on its own, with the same options, and takes the next message there', async () => {
    const fake = fakeQuery();
    const { chat, events } = chatWith(fake, { resume: { current: { sessionId: 's-1', messageIds: ['m1'] }, firstMessage: 'Set up the VPN', hidden: new Map() } });
    await chat.open();
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].options).toMatchObject({ resume: 's-1', strictMcpConfig: true, tools: [], settingSources: [], permissionMode: 'default' });
    expect(fake.calls[0].options).not.toHaveProperty('resumeSessionAt');
    expect(fake.calls[0].options).not.toHaveProperty('forkSession');
    expect(await fake.prompts()).toEqual([]);
    await chat.send('carry on');
    fake.emit(result);
    await settle();
    expect(fake.calls).toHaveLength(1);
    expect(events.filter((e) => e.type === 'conversation')).toEqual([]);
  });

  it('names its questions after the first message the user wrote before the restart', async () => {
    const fake = fakeQuery();
    const queue = new ApprovalQueue();
    const { chat } = chatWith(fake, {
      resume: { current: { sessionId: 's-1', messageIds: ['m1'] }, firstMessage: 'Set up the VPN', hidden: new Map() },
      toolApproval: (token, chatRef) =>
        new ChatToolApproval({
          chat: chatRef,
          agentName: 'Claude',
          describe: (tool) => ({ kind: 'ask', toolClass: 'always-ask', vault: { id: 'vault-a', name: 'Work' }, targetId: null, assetId: null, detail: { type: 'tool_call', tool, tool_class: 'always-ask', target: null, summary: null } }),
          asksItself: () => false,
          queue,
          passes: new ToolCallPasses().register(token, chatRef),
          rules: new ChatApprovals(),
        }),
    });
    await chat.send('carry on');
    void (fake.calls[0].options.canUseTool as (n: string, i: unknown, o: unknown) => Promise<unknown>)('mcp__conduit__echo', {}, { signal: new AbortController().signal, suggestions: [], toolUseID: 't1' });
    await settle();
    expect(queue.listPending()[0].chat).toEqual({ id: 'chat-1', name: 'Set up the VPN' });
  });

  it('switches back to a hidden part it had before the restart, on that part’s session', async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake, { resume: { current: { sessionId: 's-fork', messageIds: [] }, firstMessage: 'one', hidden: new Map([['part-1', { sessionId: 's-1', messageIds: ['m1'] }]]) } });
    await chat.switchBack('part-1');
    await chat.send('back again');
    expect(fake.calls[0].options.resume).toBe('s-1');
  });
});

describe('an idle Claude chat', () => {
  const CHOICES_SDK = [{ value: 'haiku', displayName: 'Haiku', description: 'Fastest' }];

  it('stops its process without ending the chat, and the next message resumes the same session', async () => {
    const fake = fakeQuery({}, CHOICES_SDK);
    const { chat, events, released } = chatWith(fake);
    await chat.send('one');
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' });
    await settle();
    chat.suspend();
    await settle();
    expect(fake.closed).toBe(1);
    expect(released).toEqual(['token-1']);
    expect(events.some((e) => e.type === 'ended')).toBe(false);
    await chat.send('two');
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].options.resume).toBe('s-1');
    expect(await fake.prompts()).toEqual(['two']);
  });

  it('does not stop a reply that is running', async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake);
    await chat.send('one');
    chat.suspend();
    expect(fake.closed).toBe(0);
    expect(chat.running).toBe(true);
  });

  it('still changes the model while stopped, for the next reply', async () => {
    const fake = fakeQuery({}, CHOICES_SDK);
    const { chat, events } = chatWith(fake);
    await chat.send('one');
    fake.emit({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' });
    await settle();
    chat.suspend();
    await chat.setModel('haiku');
    expect(events.filter((e) => e.type !== 'conversation').at(-1)).toEqual({ type: 'model', current: 'haiku', choices: [{ value: 'haiku', label: 'Haiku', description: 'Fastest', efforts: [] }], switched: true });
    await chat.send('two');
    expect(fake.calls[1].options.model).toBe('haiku');
    await expect(chat.setModel('gpt-6-luna')).rejects.toThrow('Claude does not offer that model in this chat.');
  });
});

describe('the effort of a Claude chat', () => {
  const ALL = ['low', 'medium', 'high', 'xhigh', 'max'];
  const MODELS = [
    { value: 'default', displayName: 'Default (recommended)', description: 'Best', supportsEffort: true, supportedEffortLevels: ALL },
    { value: 'claude-opus-4-6', displayName: 'Opus 4.6', description: 'Older', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
    { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', description: 'Small' },
  ];
  const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's-1' };

  async function started(over: Partial<ClaudeChatDeps> = {}) {
    const fake = fakeQuery({}, MODELS);
    const { chat, events } = chatWith(fake, over);
    await chat.send('hello');
    fake.emit(result);
    await settle();
    return { fake, chat, events };
  }

  it('starts Claude Code on the effort picked before the first message, and on its own default otherwise', async () => {
    const chosen = fakeQuery();
    await chatWith(chosen, { effort: 'high' }).chat.send('hello');
    expect(chosen.calls[0].options.effort).toBe('high');
    const plain = fakeQuery();
    await chatWith(plain).chat.send('hello');
    expect('effort' in plain.calls[0].options).toBe(false);
    const nulled = fakeQuery();
    await chatWith(nulled, { effort: null }).chat.send('hello');
    expect('effort' in nulled.calls[0].options).toBe(false);
  });

  it("lists the efforts each model takes, from the chat's own Claude Code", async () => {
    const { events } = await started();
    const model = events.find((e) => e.type === 'model');
    expect(model && model.type === 'model' && model.choices.map((c) => [c.value, c.efforts])).toEqual([
      ['default', ALL],
      ['claude-opus-4-6', ['low', 'medium', 'high', 'max']],
      ['claude-haiku-4-5-20251001', []],
    ]);
  });

  it('changes the effort for the next replies in the same process and says so', async () => {
    const { fake, chat, events } = await started();
    await chat.setEffort('xhigh');
    expect(fake.flagSettings).toEqual([{ effortLevel: 'xhigh' }]);
    expect(events.filter((e) => e.type !== 'conversation').at(-1)).toEqual({ type: 'effort', current: 'xhigh' });
    expect(fake.calls).toHaveLength(1);
  });

  it('changes the effort from the next message while a reply runs', async () => {
    const fake = fakeQuery({}, MODELS);
    const { chat } = chatWith(fake);
    await chat.send('hello');
    await settle();
    await chat.setEffort('max');
    expect(fake.flagSettings).toEqual([]);
    fake.emit(result);
    await settle();
    await chat.send('next');
    expect(fake.flagSettings).toEqual([{ effortLevel: 'max' }]);
  });

  it('keeps a model picked while a reply ran until Claude Code takes it', async () => {
    const fake = fakeQuery({}, MODELS);
    const { chat } = chatWith(fake);
    await chat.send('hello');
    fake.emit(result);
    await settle();
    await chat.send('long job');
    await settle();
    await chat.setModel('claude-opus-4-6');
    fake.emit(result);
    await settle();
    fake.refuseModels = 1;
    await expect(chat.send('next')).rejects.toThrow('Claude Code could not switch the model.');
    await chat.send('next');
    expect(fake.modelsSet).toEqual(['claude-opus-4-6']);
  });

  it("sends Claude Code's own default again when the user picks Default", async () => {
    const { fake, chat, events } = await started({ effort: 'low' });
    await chat.setEffort(null);
    expect(fake.flagSettings).toEqual([{ effortLevel: null }]);
    expect(events.filter((e) => e.type !== 'conversation').at(-1)).toEqual({ type: 'effort', current: null });
  });

  it("takes only an effort the chat's model accepts", async () => {
    const { fake, chat } = await started({ model: 'claude-opus-4-6' });
    await expect(chat.setEffort('xhigh')).rejects.toThrow('That effort is not offered.');
    await expect(chat.setEffort('ultra' as never)).rejects.toThrow('That effort is not offered.');
    expect(fake.flagSettings).toEqual([]);
  });

  it("records the effort with the chat's conversation, so a saved chat continues at it", async () => {
    const { chat, events } = await started({ effort: 'high' });
    expect(events.filter((e) => e.type === 'conversation')).toEqual([{ type: 'conversation', id: 's-1', model: null, effort: 'high' }]);
    await chat.setEffort('max');
    expect(resumePoint(events)).toEqual({ conversationId: 's-1', model: null, effort: 'max' });
    await chat.setEffort(null);
    expect(resumePoint(events)).toEqual({ conversationId: 's-1', model: null });
  });

  it('goes back to the default when the model changes to one that does not take the effort', async () => {
    const { fake, chat, events } = await started({ effort: 'xhigh' });
    await chat.setModel('claude-opus-4-6');
    expect(fake.flagSettings).toEqual([{ effortLevel: null }]);
    expect(events.filter((e) => e.type === 'effort')).toEqual([{ type: 'effort', current: null }]);
    expect(resumePoint(events)).toEqual({ conversationId: 's-1', model: 'claude-opus-4-6' });
  });

  it('keeps the effort when the new model takes it', async () => {
    const { fake, chat, events } = await started({ effort: 'high' });
    await chat.setModel('claude-opus-4-6');
    expect(fake.flagSettings).toEqual([]);
    expect(events.some((e) => e.type === 'effort')).toBe(false);
  });

  it('changes the effort while stopped, for the next reply', async () => {
    const { fake, chat, events } = await started();
    chat.suspend();
    await chat.setEffort('low');
    expect(events.filter((e) => e.type !== 'conversation').at(-1)).toEqual({ type: 'effort', current: 'low' });
    await chat.send('two');
    expect(fake.calls[1].options.effort).toBe('low');
    expect(fake.flagSettings).toEqual([]);
  });

  it('continues a saved chat at the effort it was saved with', async () => {
    const fake = fakeQuery();
    const { chat } = chatWith(fake, { effort: 'max', resume: { current: { sessionId: 's-1', messageIds: [] }, firstMessage: null, hidden: new Map() } });
    await chat.open();
    expect(fake.calls[0].options).toMatchObject({ resume: 's-1', effort: 'max' });
  });
});
