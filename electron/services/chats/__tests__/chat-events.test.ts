import { describe, expect, it } from 'vitest';
import { applyChatEvent, applyChatEvents, endedUnlessLive, newTranscript, withoutScreenshots, type ChatEvent, type ChatMessage } from '../chat-events.js';

describe('a chat transcript built from provider-neutral events', () => {
  it('shows the user message, then the reply streamed in order as one agent message', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'user_message', text: 'Which hosts are down?' },
      { type: 'text_delta', text: 'P' },
      { type: 'text_delta', text: 'ELI' },
      { type: 'text_delta', text: 'CAN' },
    ]);
    expect(t.running).toBe(true);
    expect(t.messages).toEqual([
      { role: 'user', id: 'm0', text: 'Which hosts are down?' },
      { role: 'agent', id: 'm1', blocks: [{ kind: 'text', text: 'PELICAN' }] },
    ]);
  });

  it('ends the turn, and a second turn starts a new agent message', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'user_message', text: 'one' },
      { type: 'text_delta', text: 'ok' },
      { type: 'turn_ended', outcome: 'done' },
      { type: 'user_message', text: 'two' },
      { type: 'text_delta', text: 'fine' },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    expect(t.running).toBe(false);
    expect(t.messages.map((m) => (m.role === 'agent' ? m.blocks : m.role))).toEqual([
      'user', [{ kind: 'text', text: 'ok' }], 'user', [{ kind: 'text', text: 'fine' }],
    ]);
  });

  it('puts a tool call between text blocks and marks it by its result', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'user_message', text: 'echo hi' },
      { type: 'thinking' },
      { type: 'text_delta', text: 'Calling.' },
      { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__echo', input: { text: 'hi' } },
      { type: 'tool_result', id: 'toolu_1', output: 'not run', isError: true },
      { type: 'text_delta', text: 'It was not run.' },
    ]);
    const agent = t.messages[1];
    expect(agent).toEqual({
      role: 'agent',
      id: 'm1',
      blocks: [
        { kind: 'thinking' },
        { kind: 'text', text: 'Calling.' },
        { kind: 'tool', id: 'toolu_1', name: 'mcp__conduit__echo', input: { text: 'hi' }, status: 'error', output: 'not run' },
        { kind: 'text', text: 'It was not run.' },
      ],
    });
  });

  it('adds thinking text to the thinking block it belongs to, apart from the reply text', () => {
    const t = applyChatEvents(newTranscript('codex'), [
      { type: 'user_message', text: 'hi' },
      { type: 'thinking' },
      { type: 'thinking_delta', text: 'Plan ' },
      { type: 'thinking_delta', text: 'the reply.' },
      { type: 'text_delta', text: 'Hello.' },
      { type: 'thinking' },
      { type: 'text_delta', text: 'More.' },
    ]);
    expect(t.messages[1]).toEqual({
      role: 'agent',
      id: 'm1',
      blocks: [{ kind: 'thinking', text: 'Plan the reply.' }, { kind: 'text', text: 'Hello.' }, { kind: 'thinking' }, { kind: 'text', text: 'More.' }],
    });
  });

  it('starts a thinking block for thinking text that came without one, as a page read mid-thought', () => {
    const t = applyChatEvents(newTranscript('claude'), [{ type: 'thinking_delta', text: 'still going' }]);
    expect(t.messages).toEqual([{ role: 'agent', id: 'm0', blocks: [{ kind: 'thinking', text: 'still going' }] }]);
  });

  it('shows a failed turn and an ended chat as notes, and keeps the sign-in label', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'sign_in', label: 'Claude subscription' },
      { type: 'notice', text: 'Newer than tested.' },
      { type: 'user_message', text: 'hi' },
      { type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply', detail: 'Prompt is too long' },
      { type: 'ended', message: 'Claude stopped.', detail: 'The process was killed.' },
    ]);
    expect(t.signIn).toBe('Claude subscription');
    expect(t.running).toBe(false);
    expect(t.ended).toBe(true);
    expect(t.messages).toEqual([
      { role: 'note', id: 'm0', tone: 'info', text: 'Newer than tested.' },
      { role: 'user', id: 'm1', text: 'hi' },
      { role: 'note', id: 'm2', tone: 'error', text: 'Claude could not finish this reply', detail: 'Prompt is too long' },
      { role: 'note', id: 'm3', tone: 'error', text: 'Claude stopped.', detail: 'The process was killed.' },
    ]);
  });

  it('reaches every open vault until the chat is limited, and follows each change of reach', () => {
    const chosen = { kind: 'chosen' as const, vaults: [{ id: 'lin-work', name: 'Work' }] };
    expect(newTranscript('claude').reach).toEqual({ kind: 'all' });
    const limited = applyChatEvent(newTranscript('claude'), { type: 'vault_reach', reach: chosen });
    expect(limited.reach).toEqual(chosen);
    expect(applyChatEvent(limited, { type: 'vault_reach', reach: { kind: 'all' } }).reach).toEqual({ kind: 'all' });
    const damaged = { type: 'vault_reach', reach: { kind: 'chosen', vaults: 'Work' } } as unknown as ChatEvent;
    expect(applyChatEvent(limited, damaged).reach).toEqual({ kind: 'chosen', vaults: [] });
  });

  it('never changes the transcript it was given', () => {
    const before = newTranscript('codex');
    const after = applyChatEvents(before, [{ type: 'user_message', text: 'x' }, { type: 'text_delta', text: 'y' }]);
    expect(before.messages).toEqual([]);
    expect(after.provider).toBe('codex');
  });

  it('shows every picture as no longer kept after the user deleted them, in hidden parts too', () => {
    const shot = { kind: 'image' as const, mediaType: 'image/png' as const, data: 'AAAA' };
    const agent = { role: 'agent' as const, id: 'm1', blocks: [{ kind: 'tool' as const, id: 't', name: 'x', input: {}, status: 'done' as const, images: [shot, { kind: 'removed' as const, reason: 'expired' as const }] }] };
    const t = { ...newTranscript('claude'), messages: [agent, { role: 'part' as const, id: 'p1', how: 'rewound' as const, at: 1, hidden: [agent] }] };
    const gone = { ...agent, blocks: [{ ...agent.blocks[0], images: [{ kind: 'removed', reason: 'gone' }, { kind: 'removed', reason: 'expired' }] }] };
    expect(withoutScreenshots(t).messages).toEqual([gone, { role: 'part', id: 'p1', how: 'rewound', at: 1, hidden: [gone] }]);
  });

  it('shows the pictures a tool returned with its result, and a removed one as removed', () => {
    const shot = { kind: 'image' as const, mediaType: 'image/png' as const, data: 'iVBORw0KGgo=' };
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__rdp_screenshot', input: {} },
      { type: 'tool_result', id: 'toolu_1', output: '{"width":1024}', isError: false, images: [shot, { kind: 'removed', reason: 'expired' }] },
    ]);
    const agent = t.messages[0];
    expect(agent.role === 'agent' && agent.blocks[0]).toEqual({
      kind: 'tool', id: 'toolu_1', name: 'mcp__conduit__rdp_screenshot', input: {}, status: 'done', output: '{"width":1024}',
      images: [shot, { kind: 'removed', reason: 'expired' }],
    });
  });
});

describe('a tool call that never got its result', () => {
  const asked: ChatEvent[] = [
    { type: 'user_message', text: 'restart the agent', id: 'u1' },
    { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__terminal_execute', input: { command: 'systemctl restart veeam-agent' } },
  ];
  const statuses = (messages: ChatMessage[]): string[] =>
    messages.flatMap((m) => {
      if (m.role === 'part') return statuses(m.hidden);
      return m.role === 'agent' ? m.blocks.flatMap((b) => (b.kind === 'tool' ? [b.status] : [])) : [];
    });

  it('shows as cut off once its reply ended', () => {
    const t = applyChatEvents(newTranscript('claude'), [...asked, { type: 'turn_ended', outcome: 'error', message: 'stopped' }]);
    expect(statuses(t.messages)).toEqual(['cut_off']);
  });

  it('keeps spinning while its reply is live, and takes its result after other events', () => {
    const live = applyChatEvents(newTranscript('claude'), [...asked, { type: 'sign_in', label: 'Claude subscription' }, { type: 'text_delta', text: 'Waiting.' }]);
    expect(statuses(live.messages)).toEqual(['running']);
    const done = applyChatEvent(live, { type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false });
    expect(statuses(applyChatEvent(done, { type: 'turn_ended', outcome: 'done' }).messages)).toEqual(['done']);
  });

  it('shows as cut off after a Codex turn that was interrupted, which ends as done', () => {
    const t = applyChatEvents(newTranscript('codex'), [
      { type: 'user_message', text: 'list the hosts' },
      { type: 'tool_call', id: 'call_1', name: 'conduit.connection_list', input: {} },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    expect(statuses(t.messages)).toEqual(['cut_off']);
    expect(t.running).toBe(false);
  });

  it('shows as cut off when the chat ended mid-reply, its question taken down, and stays cut off in the next reply', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      ...asked,
      { type: 'ended', message: 'Claude stopped.' },
      { type: 'question_taken_down', id: 'toolu_1', reason: 'process_ended' },
      { type: 'user_message', text: 'carry on' },
      { type: 'tool_call', id: 'toolu_2', name: 'mcp__conduit__terminal_execute', input: { command: 'uptime' } },
    ]);
    expect(statuses(t.messages)).toEqual(['cut_off', 'running']);
  });

  it('shows as cut off inside a rewound part, and in the part left behind by a switch back', () => {
    const rewound = applyChatEvents(newTranscript('claude'), [...asked, { type: 'rewound', id: 'p1', messageId: 'u1', at: 1 }]);
    expect(rewound.messages.map((m) => m.role)).toEqual(['part']);
    expect(statuses(rewound.messages)).toEqual(['cut_off']);

    const switched = applyChatEvents(rewound, [
      { type: 'user_message', text: 'check the disk instead', id: 'u2' },
      { type: 'tool_call', id: 'toolu_2', name: 'mcp__conduit__terminal_execute', input: { command: 'df -h' } },
      { type: 'switched_back', id: 'p1', at: 2 },
    ]);
    expect(statuses(switched.messages)).toEqual(['cut_off', 'cut_off']);
  });

  it('returns the same transcript for an event that changes nothing, whether the reply ran or ended', () => {
    const noChange: ChatEvent[] = [{ type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' }];
    const live = applyChatEvents(newTranscript('claude'), asked);
    const cutOff = applyChatEvents(live, [{ type: 'turn_ended', outcome: 'done' }]);
    const finished = applyChatEvents(newTranscript('claude'), [{ type: 'user_message', text: 'hi' }, { type: 'text_delta', text: 'hello' }, { type: 'turn_ended', outcome: 'done' }]);
    for (const t of [live, cutOff, finished]) {
      for (const event of noChange) expect(applyChatEvent(t, event)).toBe(t);
    }
  });
});

describe('whether a saved chat is ended', () => {
  const working: ChatEvent[] = [
    { type: 'user_message', text: 'restart the agent' },
    { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__terminal_execute', input: {} },
  ];
  const lock: ChatEvent = { type: 'paused', reason: 'vault_locked', vault: { id: 'v1', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] };
  const read = (events: ChatEvent[], live: boolean) => endedUnlessLive(applyChatEvents(newTranscript('claude'), events), live);
  const toolStatus = (t: ReturnType<typeof read>) => t.messages.flatMap((m) => (m.role === 'agent' ? m.blocks.flatMap((b) => (b.kind === 'tool' ? [b.status] : [])) : []));

  it.each([
    ['an end', { type: 'ended', message: 'Claude stopped.' } as ChatEvent],
    ['a vault lock', lock],
  ])('is open when it runs here again after %s, its cut off call still cut off and its note kept', (_what, end) => {
    const t = read([...working, end], true);
    expect(t).toMatchObject({ ended: false, running: false });
    expect(toolStatus(t)).toEqual(['cut_off']);
    expect(t.messages.at(-1)?.role).toBe('note');
  });

  it('is ended when it does not run here, whether or not its record says so', () => {
    for (const events of [working, [...working, { type: 'ended' } as ChatEvent]]) {
      const t = read(events, false);
      expect(t).toMatchObject({ ended: true, running: false });
      expect(toolStatus(t)).toEqual(['cut_off']);
    }
  });
});

describe('the approval mode a chat shows', () => {
  it('follows each recorded mode, and a rewind or a switch back leaves it as it is', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'approval_mode', mode: 'ask' },
      { type: 'user_message', id: 'msg-1', text: 'first' },
      { type: 'approval_mode', mode: 'full_auto' },
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' },
      { type: 'rewound', id: 'part-1', messageId: 'msg-1', at: 1 },
    ]);
    expect(t.approvalMode).toBe('full_auto');
    expect(applyChatEvents(t, [{ type: 'switched_back', id: 'part-1', at: 2 }]).approvalMode).toBe('full_auto');
  });
});

describe('the effort a chat shows', () => {
  it('starts on the effort it was given, and on the default otherwise', () => {
    expect(newTranscript('claude').effort).toBeNull();
    expect(newTranscript('codex', null, null, undefined, 'high').effort).toBe('high');
  });

  it('follows the effort event, and goes back to the default on null', () => {
    const high = applyChatEvent(newTranscript('claude'), { type: 'effort', current: 'high' });
    expect(high.effort).toBe('high');
    expect(applyChatEvent(high, { type: 'effort', current: null }).effort).toBeNull();
  });

  it('keeps the effort across the events that follow', () => {
    const t = [{ type: 'effort', current: 'max' }, { type: 'user_message', text: 'hi' }, { type: 'turn_ended', outcome: 'done' }] as ChatEvent[];
    expect(applyChatEvents(newTranscript('claude'), t).effort).toBe('max');
  });
});

describe('the model a saved chat shows', () => {
  it('comes back from the conversation event of a chat that never listed models, as a Codex chat never does', () => {
    const t = applyChatEvents(newTranscript('codex'), [
      { type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' },
      { type: 'user_message', text: 'hi' },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    expect(t.model).toBe('gpt-6-luna');
    expect(t.modelChoices).toEqual([]);
  });

  it('follows the latest conversation event, and is the default when it names none', () => {
    const named = applyChatEvent(newTranscript('claude'), { type: 'conversation', id: 's-1', model: 'haiku' });
    expect(named.model).toBe('haiku');
    expect(applyChatEvent(named, { type: 'conversation', id: 's-2', model: null }).model).toBeNull();
  });

  it('keeps the list a Claude chat was offered', () => {
    const listed = applyChatEvent(newTranscript('claude'), { type: 'model', current: null, choices: [{ value: 'haiku', label: 'Haiku' }] });
    const t = applyChatEvent(listed, { type: 'conversation', id: 's-1', model: 'haiku' });
    expect([t.model, t.modelChoices]).toEqual(['haiku', [{ value: 'haiku', label: 'Haiku' }]]);
  });

  it('finishes a tool call by its result even when a note was added after the call, and adds no empty message', () => {
    const change = { action: 'saved', vault: { id: 'v1', name: 'Vault' }, memory_id: 'mem-1', text: 'I like short answers', at: '2026-12-12T10:00:00.000Z' } as const;
    const t = applyChatEvents(newTranscript('claude'), [
      { type: 'user_message', text: 'Remember that I like short answers.' },
      { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__memory_save', input: { text: 'I like short answers', about: 'you' } },
      { type: 'memory_changed', id: 'note-1', change },
      { type: 'tool_result', id: 'toolu_1', output: '{"status":"saved"}', isError: false },
      { type: 'text_delta', text: 'Saved.' },
      { type: 'turn_ended', outcome: 'done' },
    ]);

    expect(t.messages.map((m) => m.role)).toEqual(['user', 'agent', 'memory', 'agent']);
    const [, first] = t.messages;
    expect(first.role === 'agent' && first.blocks).toEqual([expect.objectContaining({ kind: 'tool', id: 'toolu_1', status: 'done', output: '{"status":"saved"}' })]);
  });
});

describe('how a question ended, on its tool call row or as a receipt', () => {
  const PHONE = { via: 'phone', phone: 'iPhone', verified: true } as const;
  const asked: ChatEvent[] = [
    { type: 'user_message', text: 'tidy the vault', id: 'u1' },
    { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__credential_delete', input: { credential_id: 'c1' } },
    { type: 'question', id: 'toolu_1', tool: 'credential_delete', input: { credential_id: 'c1' }, kind: 'always_ask', vault: { id: 'v', name: 'Personal' }, detail: { type: 'tool_call', tool: 'credential_delete', tool_class: 'always-ask', target: 'nas-01 old admin', summary: null } },
  ];
  const tool = (events: ChatEvent[]) => applyChatEvents(newTranscript('claude'), events).messages.flatMap((m) => (m.role === 'agent' ? m.blocks : [])).find((b) => b.kind === 'tool');

  it('keeps the answer and who gave it on the row; a deny also marks the call as not run', () => {
    expect(tool([...asked, { type: 'question_answered', id: 'toolu_1', choice: 'once', note: null, by: PHONE }])).toMatchObject({ answer: { choice: 'once', note: null, by: PHONE } });
    const denied = tool([...asked, { type: 'question_answered', id: 'toolu_1', choice: 'deny', note: 'keep it', by: PHONE }]);
    expect(denied).toMatchObject({ refused: true, answer: { choice: 'deny', note: 'keep it', by: PHONE } });
  });

  it('reads an answer saved before who answered was kept as from no one in particular', () => {
    expect(tool([...asked, { type: 'question_answered', id: 'toolu_1', choice: 'once', note: null }])).toMatchObject({ answer: { choice: 'once', by: null } });
  });

  it('marks a question that went away unanswered as stopped', () => {
    expect(tool([...asked, { type: 'question_taken_down', id: 'toolu_1', reason: 'agent_stopped' }])).toMatchObject({ refused: true, answer: { choice: 'stopped' } });
  });

  it('adds a receipt where a question with no row was answered, and the reply goes on after it', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      ...asked.slice(0, 2),
      { type: 'question_receipt', id: 'req-1', title: 'Show a secret to an agent?', choice: 'deny', note: null, by: PHONE },
      { type: 'tool_result', id: 'toolu_1', output: 'denied', isError: true },
      { type: 'text_delta', text: 'Understood.' },
    ]);
    expect(t.messages.map((m) => m.role)).toEqual(['user', 'agent', 'receipt', 'agent']);
    expect(t.messages[2]).toMatchObject({ role: 'receipt', title: 'Show a secret to an agent?', answer: { choice: 'deny', note: null, by: PHONE } });
    expect(tool([...asked.slice(0, 2), { type: 'tool_result', id: 'toolu_1', output: 'x', isError: true }])).toMatchObject({ status: 'error' });
  });
});

describe("a message the agent read during its reply", () => {
  const PHONE = { via: 'phone', phone: 'iPhone', verified: true } as const;
  const read: ChatEvent = { type: 'user_message', text: 'Skip web-02', midReply: true, waitingIds: ['w-1'] };
  const calling: ChatEvent[] = [
    { type: 'user_message', text: 'Check the backups', id: 'm-1' },
    { type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__terminal_execute', input: {} },
  ];
  const asked: ChatEvent = { type: 'question', id: 'toolu_1', tool: 'terminal_execute', input: {}, kind: 'normal', vault: { id: 'v', name: 'Work' }, detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'df -h' } };
  const row = (events: ChatEvent[]) => applyChatEvents(newTranscript('claude'), events).messages[1];

  it('shows as the user\'s, with no id to rewind to, and the reply goes on after it', () => {
    const t = applyChatEvents(newTranscript('claude'), [...calling, { type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false }, read, { type: 'text_delta', text: 'Skipping it.' }]);
    expect(t.running).toBe(true);
    expect(t.messages.slice(2)).toEqual([
      { role: 'user', id: 'm2', text: 'Skip web-02' },
      { role: 'agent', id: 'm3', blocks: [{ kind: 'text', text: 'Skipping it.' }] },
    ]);
  });

  it('starts no reply', () => {
    const t = applyChatEvents(newTranscript('claude'), [...calling, { type: 'turn_ended', outcome: 'done' }, read]);
    expect(t.running).toBe(false);
  });

  it('leaves a call before it to be found by its result and by its question', () => {
    expect(row([...calling, read, { type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false }])).toMatchObject({ blocks: [{ status: 'done', output: 'ok' }] });
    expect(row([...calling, read, asked, { type: 'question_answered', id: 'toolu_1', choice: 'deny', note: null, by: PHONE }])).toMatchObject({
      blocks: [{ asked: { target: 'web-01', summary: 'df -h' }, refused: true, answer: { choice: 'deny', by: PHONE } }],
    });
    expect(row([...calling, asked, read, { type: 'question_taken_down', id: 'toolu_1', reason: 'agent_stopped' }])).toMatchObject({ blocks: [{ refused: true, answer: { choice: 'stopped' } }] });
  });
});
