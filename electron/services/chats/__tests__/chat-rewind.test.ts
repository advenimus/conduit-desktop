import { describe, expect, it } from 'vitest';
import { applyChatEvents, newTranscript, type ChatEvent, type ChatMessage } from '../chat-events.js';
import { rewindPlan } from '../rewind-plan.js';

const turn = (id: string, text: string, reply: string): ChatEvent[] => [
  { type: 'user_message', id, text },
  { type: 'text_delta', text: reply },
  { type: 'turn_ended', outcome: 'done' },
];

const THREE: ChatEvent[] = [...turn('u1', 'APPLE', 'ok 1'), ...turn('u2', 'BANANA', 'ok 2'), ...turn('u3', 'CHERRY', 'ok 3')];

describe('a rewound chat transcript', () => {
  it('goes back to before the message and keeps that message and everything after it as a hidden part behind a marker', () => {
    const t = applyChatEvents(newTranscript('claude'), [...THREE, { type: 'rewound', id: 'part-1', messageId: 'u2', at: 1000 }]);
    expect(t.messages).toEqual([
      { role: 'user', id: 'm0', messageId: 'u1', text: 'APPLE' },
      { role: 'agent', id: 'm1', blocks: [{ kind: 'text', text: 'ok 1' }] },
      {
        role: 'part',
        id: 'part-1',
        how: 'rewound',
        at: 1000,
        hidden: [
          { role: 'user', id: 'm2', messageId: 'u2', text: 'BANANA' },
          { role: 'agent', id: 'm3', blocks: [{ kind: 'text', text: 'ok 2' }] },
          { role: 'user', id: 'm4', messageId: 'u3', text: 'CHERRY' },
          { role: 'agent', id: 'm5', blocks: [{ kind: 'text', text: 'ok 3' }] },
        ],
      },
    ]);
  });

  it('keeps every hidden part, not just the last: each rewind leaves its own marker, and a new message follows with an id of its own', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      ...THREE,
      { type: 'rewound', id: 'part-1', messageId: 'u3', at: 1 },
      ...turn('u4', 'DATE', 'ok 4'),
      { type: 'rewound', id: 'part-2', messageId: 'u4', at: 2 },
      ...turn('u5', 'ELDER', 'ok 5'),
    ]);
    const shown = t.messages.map((m) => (m.role === 'part' ? `${m.id}:${m.hidden.map((h) => (h.role === 'user' ? h.text : h.role)).join(',')}` : m.role === 'user' ? m.text : m.role));
    expect(shown).toEqual(['APPLE', 'agent', 'BANANA', 'agent', 'part-1:CHERRY,agent', 'part-2:DATE,agent', 'ELDER', 'agent']);
    expect(new Set(t.messages.map((m) => m.id)).size).toBe(t.messages.length);
  });

  it('switches back to a hidden part: it shows again after its marker, and what followed the marker becomes the hidden part', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      ...THREE,
      { type: 'rewound', id: 'part-1', messageId: 'u2', at: 1 },
      ...turn('u4', 'DATE', 'ok 4'),
      { type: 'switched_back', id: 'part-1', at: 2 },
    ]);
    const texts = (ms: readonly ChatMessage[]): unknown[] => ms.map((m) => (m.role === 'part' ? { [m.how]: texts(m.hidden) } : m.role === 'user' ? m.text : m.role));
    expect(texts(t.messages)).toEqual(['APPLE', 'agent', { switched_back: ['DATE', 'agent'] }, 'BANANA', 'agent', 'CHERRY', 'agent']);
    const again = applyChatEvents(t, [{ type: 'switched_back', id: 'part-1', at: 3 }]);
    expect(texts(again.messages)).toEqual(['APPLE', 'agent', { switched_back: ['BANANA', 'agent', 'CHERRY', 'agent'] }, 'DATE', 'agent']);
  });

  it('keeps a hidden part inside a hidden part reachable from its own marker', () => {
    const t = applyChatEvents(newTranscript('claude'), [
      ...THREE,
      { type: 'rewound', id: 'inner', messageId: 'u3', at: 1 },
      { type: 'rewound', id: 'outer', messageId: 'u2', at: 2 },
    ]);
    const outer = t.messages[2];
    expect(outer).toMatchObject({ role: 'part', id: 'outer' });
    const inner = outer.role === 'part' ? outer.hidden.find((m) => m.role === 'part') : undefined;
    expect(inner).toMatchObject({ id: 'inner', hidden: [{ role: 'user', text: 'CHERRY' }, { role: 'agent' }] });
  });

  it('changes nothing for a message or part that is not shown', () => {
    const before = applyChatEvents(newTranscript('claude'), THREE);
    expect(applyChatEvents(before, [{ type: 'rewound', id: 'p', messageId: 'nope', at: 1 }])).toBe(before);
    expect(applyChatEvents(before, [{ type: 'switched_back', id: 'nope', at: 1 }])).toBe(before);
  });
});

const ASKED = (id: string, tool: string, target: string | null, summary: string | null, toolClass: 'look' | 'act' | 'always-ask'): ChatEvent => ({
  type: 'question', id, tool, input: {}, kind: toolClass === 'always-ask' ? 'always_ask' : 'normal', vault: { id: 'v', name: 'Northwind IT' },
  detail: { type: 'tool_call', tool, tool_class: toolClass, target, summary },
});
const CALL = (id: string, tool: string, input: unknown = {}): ChatEvent => ({ type: 'tool_call', id, name: `mcp__conduit__${tool}`, input });
const RESULT = (id: string, output: string, isError = false): ChatEvent => ({ type: 'tool_result', id, output, isError });
const ONCE = (id: string): ChatEvent => ({ type: 'question_answered', id, choice: 'once', note: null });

/** A chat where the agent opened a session and ran a command before u2, and did many things after it. */
const BUSY: ChatEvent[] = [
  { type: 'user_message', id: 'u1', text: 'Patch hd-dc01.' },
  CALL('t0', 'connection_open_entry', { entry_id: 'e0' }), ASKED('t0', 'connection_open_entry', 'hd-dc01', null, 'act'), ONCE('t0'), RESULT('t0', '{"id":"s-before"}'),
  CALL('t1', 'terminal_execute'), ASKED('t1', 'terminal_execute', 'hd-dc01', 'apt upgrade', 'act'), ONCE('t1'), RESULT('t1', 'done'),
  { type: 'turn_ended', outcome: 'done' },
  { type: 'user_message', id: 'u2', text: 'Also restart it tonight at 11 pm.' },
  CALL('t2', 'entry_list'), ASKED('t2', 'entry_list', null, null, 'look'), ONCE('t2'), RESULT('t2', '[]'),
  CALL('t3', 'connection_open_entry', { entry_id: 'e1' }), ASKED('t3', 'connection_open_entry', 'hd-backup', null, 'act'), ONCE('t3'), RESULT('t3', '{"id":"s-after"}'),
  CALL('t4', 'terminal_execute'), ASKED('t4', 'terminal_execute', 'hd-backup', 'systemctl restart veeam-agent', 'act'), ONCE('t4'), RESULT('t4', 'ok'),
  CALL('t5', 'entry_update_notes'), ASKED('t5', 'entry_update_notes', 'hd-dc01', 'restart planned', 'act'),
  { type: 'question_answered', id: 't5', choice: 'deny', note: null }, RESULT('t5', 'The user said no.', true),
  CALL('t6', 'credential_read', { reveal: true }), ASKED('t6', 'credential_read', 'admin', null, 'always-ask'), ONCE('t6'), RESULT('t6', 'shown'),
  CALL('t7', 'local_shell_create'), ASKED('t7', 'local_shell_create', null, null, 'act'), ONCE('t7'), RESULT('t7', 'could not start', true),
  CALL('t8', 'kb_import_notes'), ASKED('t8', 'kb_import_notes', 'hd-dc01', null, 'act'), { type: 'question_taken_down', id: 't8', reason: 'agent_stopped' },
  { type: 'turn_ended', outcome: 'done' },
  { type: 'user_message', id: 'u3', text: 'And the backup box?' },
  CALL('t9', 'terminal_send_keys'), RESULT('t9', 'ok'),
  CALL('t10', 'some_new_tool'), RESULT('t10', 'ok'),
  CALL('t11', 'local_shell_create'), RESULT('t11', '{"session_id":"s-shell"}'),
  CALL('t12', 'terminal_execute'),
  { type: 'turn_ended', outcome: 'error', message: 'stopped' },
];

describe('what a rewind changes', () => {
  it('lists every call after the point that may have changed something: not reads, not calls the user refused or that never ran', () => {
    const plan = rewindPlan(applyChatEvents(newTranscript('claude'), BUSY), 'u2');
    expect(plan?.staysDone).toEqual([
      { id: 't3', tool: 'connection_open_entry', target: 'hd-backup', summary: null, outcome: 'done' },
      { id: 't4', tool: 'terminal_execute', target: 'hd-backup', summary: 'systemctl restart veeam-agent', outcome: 'done' },
      { id: 't6', tool: 'credential_read', target: 'admin', summary: null, outcome: 'done' },
      { id: 't7', tool: 'local_shell_create', target: null, summary: null, outcome: 'error' },
      { id: 't9', tool: 'terminal_send_keys', target: null, summary: null, outcome: 'done' },
      { id: 't10', tool: 'some_new_tool', target: null, summary: null, outcome: 'done' },
      { id: 't11', tool: 'local_shell_create', target: null, summary: null, outcome: 'done' },
      { id: 't12', tool: 'terminal_execute', target: null, summary: null, outcome: 'cut_off' },
    ]);
  });

  it('gives back the text of the message rewound to, and counts the messages hidden', () => {
    const plan = rewindPlan(applyChatEvents(newTranscript('claude'), BUSY), 'u2');
    expect(plan?.text).toBe('Also restart it tonight at 11 pm.');
    expect(plan?.messages).toBe(2);
  });

  it('names only the sessions opened after the point', () => {
    const plan = rewindPlan(applyChatEvents(newTranscript('claude'), BUSY), 'u2');
    expect(plan?.sessions).toEqual(['s-after', 's-shell']);
    expect(rewindPlan(applyChatEvents(newTranscript('claude'), BUSY), 'u3')?.sessions).toEqual(['s-shell']);
  });

  it('leaves out what is already hidden behind an earlier marker', () => {
    const t = applyChatEvents(newTranscript('claude'), [...BUSY, { type: 'rewound', id: 'p', messageId: 'u3', at: 1 }]);
    const plan = rewindPlan(t, 'u2');
    expect(plan?.staysDone.map((a) => a.id)).toEqual(['t3', 't4', 't6', 't7']);
    expect(plan?.sessions).toEqual(['s-after']);
  });

  it('has no plan for a message that is not shown or has no id', () => {
    const t = applyChatEvents(newTranscript('claude'), [{ type: 'user_message', text: 'no id' }, ...BUSY]);
    expect(rewindPlan(t, 'missing')).toBeNull();
    expect(rewindPlan(applyChatEvents(t, [{ type: 'rewound', id: 'p', messageId: 'u2', at: 1 }]), 'u3')).toBeNull();
  });
});
