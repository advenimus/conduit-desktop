import { describe, expect, it } from 'vitest';
import { endedInError, pausedChat, workingAtEnd } from '../chat-pause.js';
import type { ChatEvent } from '../chat-events.js';

const VAULT = { id: 'vault-a', name: 'Home' };
const said = (text: string): ChatEvent => ({ type: 'user_message', text, id: `id-${text}` });
const call = (id: string, name = 'mcp__conduit__echo', input: unknown = { text: id }): ChatEvent => ({ type: 'tool_call', id, name, input });
const asked = (id: string, tool = 'echo'): Extract<ChatEvent, { type: 'question' }> => ({
  type: 'question',
  id,
  tool,
  input: { text: id },
  kind: 'normal',
  vault: VAULT,
  detail: { type: 'tool_call', tool, tool_class: 'act', target: 'Router admin', summary: `Click ${id}` },
});
const ended: ChatEvent = { type: 'turn_ended', outcome: 'done' };

describe('a chat that was working when the record ends', () => {
  it('was working while a reply was in flight: a message, its reply streaming, or a call running', () => {
    expect(workingAtEnd([said('hi')])).toBe(true);
    expect(workingAtEnd([said('hi'), { type: 'text_delta', text: 'wor' }])).toBe(true);
    expect(workingAtEnd([said('hi'), { type: 'thinking' }])).toBe(true);
    expect(workingAtEnd([{ type: 'thinking_delta', text: 'hm' }])).toBe(true);
    expect(workingAtEnd([said('hi'), call('t1')])).toBe(true);
    expect(workingAtEnd([said('hi'), call('t1'), { type: 'tool_result', id: 't1', output: 'ok', isError: false }])).toBe(true);
    expect(workingAtEnd([said('hi'), call('t1'), asked('t1')])).toBe(true);
    expect(workingAtEnd([said('hi'), call('t1'), asked('t1'), { type: 'question_answered', id: 't1', choice: 'once', note: null }])).toBe(true);
    expect(workingAtEnd([said('hi'), call('t1'), asked('t1'), { type: 'question_taken_down', id: 't1', reason: 'agent_stopped' }])).toBe(true);
  });

  it('reads nothing from a message found read once the chat opened again: it is told after its reply', () => {
    const found: ChatEvent = { type: 'user_message', text: 'wait', midReply: true, waitingIds: ['w-1'] };
    expect(workingAtEnd([said('hi'), ended, found])).toBe(false);
    expect(workingAtEnd([said('hi'), { type: 'text_delta', text: 'wor' }, found])).toBe(true);
    const locked: ChatEvent = { type: 'paused', reason: 'vault_locked', vault: { id: 'v', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] };
    expect(pausedChat([said('hi'), locked, found])?.lock?.vault.name).toBe('Work');
    expect(pausedChat([said('hi'), locked, said('again'), ended])).toBeNull();
  });

  it('reads a record that starts in the middle of a reply, as the end of a long chat is read', () => {
    const middle: ChatEvent[] = [
      { type: 'thinking' },
      { type: 'text_delta', text: 'wor' },
      call('t1'),
      { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      asked('t1'),
      { type: 'question_answered', id: 't1', choice: 'once', note: null },
      { type: 'question_taken_down', id: 't1', reason: 'agent_stopped' },
    ];
    for (const event of middle) expect([event.type, workingAtEnd([event])]).toEqual([event.type, true]);
    expect(workingAtEnd([{ type: 'notice', text: 'note' }])).toBe(false);
  });

  it('was not working once the reply ended, the chat ended, or the chat went back or switched', () => {
    expect(workingAtEnd([])).toBe(false);
    expect(workingAtEnd([said('hi'), ended])).toBe(false);
    expect(workingAtEnd([said('hi'), { type: 'turn_ended', outcome: 'error', message: 'no' }])).toBe(false);
    expect(workingAtEnd([said('hi'), { type: 'ended', message: 'Claude stopped.' }])).toBe(false);
    expect(workingAtEnd([said('hi'), ended, { type: 'rewound', id: 'p1', messageId: 'id-hi', at: 1 }])).toBe(false);
    expect(workingAtEnd([said('hi'), ended, { type: 'switched_back', id: 'p1', at: 1 }])).toBe(false);
    expect(workingAtEnd([{ type: 'text_delta', text: 'x' }, { type: 'rewound', id: 'p1', messageId: 'id-hi', at: 1 }])).toBe(false);
    expect(workingAtEnd([{ type: 'text_delta', text: 'x' }, { type: 'switched_back', id: 'p1', at: 1 }])).toBe(false);
  });

  it('looks past what is said outside a reply: notes, the sign-in, the model, the mode, the conversation and This asset answers', () => {
    const outside: ChatEvent[] = [
      { type: 'notice', text: 'note' },
      { type: 'sign_in', label: 'Claude subscription' },
      { type: 'model', current: null, choices: [] },
      { type: 'approval_mode', mode: 'ask' },
      { type: 'conversation', id: 'session-1', model: null },
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:1', tool_class: 'act' },
    ];
    expect(workingAtEnd([said('hi'), ...outside])).toBe(true);
    expect(workingAtEnd([said('hi'), ended, ...outside])).toBe(false);
  });
});

describe('what a paused chat says', () => {
  it('is nothing for a chat that was not working', () => {
    expect(pausedChat([said('hi'), ended])).toBeNull();
  });

  it('names the question that was waiting, as it was asked', () => {
    const question = asked('t1');
    const paused = pausedChat([said('hi'), call('t1'), question]);
    const { type: _type, ...waiting } = question;
    expect(paused?.questions).toEqual([waiting]);
  });

  it('names only the questions still open in the reply that was running', () => {
    const paused = pausedChat([
      said('one'),
      call('t0'),
      asked('t0'),
      ended,
      said('two'),
      call('t1'),
      asked('t1'),
      { type: 'question_answered', id: 't1', choice: 'once', note: null },
      call('t2'),
      asked('t2'),
      call('t3'),
      asked('t3'),
      { type: 'question_taken_down', id: 't3', reason: 'agent_stopped' },
    ]);
    expect(paused?.questions.map((q) => q.id)).toEqual(['t2']);
  });

  it.each([
    ['chat_closed', ['t1']],
    ['agent_stopped', []],
    ['process_ended', []],
  ] as const)('a question that went away because of %s is still open: %j', (reason, open) => {
    const paused = pausedChat([said('hi'), call('t1'), asked('t1'), { type: 'question_taken_down', id: 't1', reason }]);
    expect(paused?.questions.map((q) => q.id)).toEqual(open);
  });

  it('has no question when the chat was working with none waiting', () => {
    expect(pausedChat([said('hi'), { type: 'text_delta', text: 'wor' }])).toEqual({ questions: [], sessions: [] });
  });

  it('lists the sessions the chat opened and did not close itself, by name when its question named one', () => {
    const opened = (id: string, session: string): ChatEvent[] => [
      call(id, 'mcp__conduit__connection_open', { entry_id: id }),
      asked(id, 'connection_open'),
      { type: 'question_answered', id, choice: 'once', note: null },
      { type: 'tool_result', id, output: JSON.stringify({ id: session }), isError: false },
    ];
    const paused = pausedChat([
      said('hi'),
      ...opened('t1', 'sess-1'),
      ...opened('t2', 'sess-2'),
      call('t3', 'local_shell_create', {}),
      { type: 'tool_result', id: 't3', output: JSON.stringify({ session_id: 'sess-3' }), isError: false },
      call('t4', 'mcp__conduit__connection_close', { connection_id: 'sess-2' }),
      { type: 'tool_result', id: 't4', output: '{}', isError: false },
      call('t5', 'mcp__conduit__connection_close', { connection_id: 'sess-1' }),
      { type: 'tool_result', id: 't5', output: 'no such connection', isError: true },
      call('t6', 'mcp__conduit__terminal_execute', { connection_id: 'sess-3', command: 'exit' }),
      { type: 'tool_result', id: 't6', output: '{}', isError: false },
      call('t7', 'mcp__conduit__connection_close', null),
      { type: 'tool_result', id: 't7', output: '{}', isError: false },
      call('t8'),
    ]);
    expect(paused?.sessions).toEqual([{ id: 'sess-1', name: 'Router admin' }, { id: 'sess-3', name: null }]);
  });
});

describe('a chat paused because a vault it used locked', () => {
  const WORK = { id: 'lin-work', name: 'Work', kind: 'personal' as const, path: '/vaults/Work.conduit' };
  const paused = (over: Partial<Extract<ChatEvent, { type: 'paused' }>> = {}): ChatEvent => ({
    type: 'paused',
    reason: 'vault_locked',
    vault: WORK,
    cause: 'locked',
    closed: [{ id: 's1', name: 'hd-dc01' }],
    ...over,
  });

  it('waits for Continue whatever the provider said after the pause, until the user sends again', () => {
    expect(workingAtEnd([said('hi'), ended, paused()])).toBe(true);
    expect(workingAtEnd([said('hi'), call('t1'), asked('t1'), paused(), { type: 'question_taken_down', id: 't1', reason: 'chat_closed' }, { type: 'ended' }])).toBe(true);
    expect(workingAtEnd([said('hi'), ended, paused(), said('Continue'), ended])).toBe(false);
  });

  it('says which vault locked, how, and which of its sessions closed; nothing is asked again', () => {
    const events = [said('hi'), call('t1'), asked('t1'), paused(), { type: 'question_taken_down', id: 't1', reason: 'chat_closed' } as ChatEvent];
    expect(pausedChat(events)).toEqual({ questions: [], sessions: [{ id: 's1', name: 'hd-dc01' }], lock: { vault: WORK, cause: 'locked' } });
  });

  it('another device taking the vault pauses with its sessions kept', () => {
    expect(pausedChat([said('hi'), paused({ cause: 'open_elsewhere', closed: [] })])).toEqual({
      questions: [],
      sessions: [],
      lock: { vault: WORK, cause: 'open_elsewhere' },
    });
  });

  it('keeps each reason a vault locked here because of something elsewhere', () => {
    for (const cause of ['open_elsewhere', 'not_owner', 'update_required'] as const) {
      expect(pausedChat([paused({ cause, closed: [] })])?.lock?.cause).toBe(cause);
    }
  });

  it('a later pause counts over an earlier one', () => {
    const team = { id: 'tv-clinic', name: 'Clinic', kind: 'team' as const, path: null };
    expect(pausedChat([paused(), said('Continue'), paused({ vault: team, closed: [] })])?.lock?.vault).toEqual(team);
  });

  it('reads a damaged pause as safely as it can: an unknown cause is a lock here, damaged sessions are left out', () => {
    const damaged = { ...paused(), cause: 'gone', closed: [{ id: 's1', name: 'ok' }, { id: 7, name: 'n' }, { id: 's2' }, null, 'x'] } as unknown as ChatEvent;
    expect(pausedChat([damaged])).toEqual({ questions: [], sessions: [{ id: 's1', name: 'ok' }], lock: { vault: WORK, cause: 'locked' } });
    const noList = { ...paused(), closed: 'x' } as unknown as ChatEvent;
    expect(pausedChat([noList])?.sessions).toEqual([]);
  });

  it('a pause that names no usable vault does not pause the chat', () => {
    for (const vault of [null, { ...WORK, id: '' }, { ...WORK, name: 7 }, { ...WORK, kind: 'other' }, { ...WORK, path: 7 }]) {
      const event = { ...paused(), vault } as unknown as ChatEvent;
      expect([vault, pausedChat([said('hi'), ended, event])]).toEqual([vault, null]);
    }
  });
});

describe('a chat whose last reply ended in an error', () => {
  const failed: ChatEvent = { type: 'turn_ended', outcome: 'error', message: 'Claude Code is not signed in.' };

  it('reads the last reply that ended: an error after a good reply, a good reply after an error', () => {
    expect(endedInError([said('hi'), ended, said('again'), failed])).toBe(true);
    expect(endedInError([said('hi'), failed, said('again'), ended, { type: 'notice', text: 'note' }])).toBe(false);
  });

  it('counts the provider going away with a message as an error, and without one as nothing', () => {
    expect(endedInError([said('hi'), ended, { type: 'ended', message: 'Claude Code stopped.' }])).toBe(true);
    expect(endedInError([said('hi'), ended, { type: 'ended' }])).toBe(false);
  });

  it('says nothing when no reply ended in the events read', () => {
    expect(endedInError([said('hi'), { type: 'text_delta', text: 'wor' }])).toBeNull();
  });
});
