// @vitest-environment node
// A chat whose record holds messages read mid-reply, opened by a desktop from before there were any.
// The rules below are copied from that version (1.1.0-beta.3) and must stay as they were.
import { describe, expect, it } from 'vitest';
import { parseChatLine } from '../chat-record.js';
import type { ChatEvent } from '../chat-events.js';

/** The event types that version knew; a line with any other is skipped, and a chat with a skipped line does not continue. */
const OLD_TYPES = new Set([
  'user_message', 'text_delta', 'thinking', 'thinking_delta', 'tool_call', 'tool_result', 'turn_ended', 'sign_in', 'model', 'effort', 'notice', 'ended',
  'question', 'question_answered', 'question_taken_down', 'question_receipt', 'rewound', 'switched_back', 'conversation', 'approval_mode', 'asset_allowed',
  'vault_reach', 'memory_off', 'scheduled_run', 'paused', 'memories_loaded', 'memory_changed', 'memory_undone', 'memory_kept', 'memory_home_offered', 'memory_home_answered',
]);

interface OldLine {
  conversation: string | null;
  messages: Array<{ id: string | null; text: string }>;
}

function oldLine(events: readonly ChatEvent[]): OldLine {
  return events.reduce<OldLine>(
    (line, event) => {
      if (event.type === 'conversation') return { ...line, conversation: event.id };
      if (event.type === 'user_message') return { ...line, messages: [...line.messages, { id: event.id ?? null, text: event.text }] };
      return line;
    },
    { conversation: null, messages: [] },
  );
}

/** What that version offered Rewind on: a user message with an id. */
const oldRewindable = (events: readonly ChatEvent[]) => events.flatMap((e) => (e.type === 'user_message' && e.id ? [e.text] : []));

describe('an older desktop', () => {
  const RECORD: ChatEvent[] = [
    { type: 'conversation', id: 'session-1', model: null },
    { type: 'user_message', text: 'Check the backups', id: 'm-1' },
    { type: 'tool_call', id: 't1', name: 'mcp__conduit__echo', input: {} },
    { type: 'user_message', text: 'Skip web-02', midReply: true, waitingIds: ['w-1'] },
    { type: 'tool_result', id: 't1', output: 'ok', isError: false },
    { type: 'turn_ended', outcome: 'done' },
    { type: 'user_message', text: 'Then mail me', id: 'm-2', waitingIds: ['w-2'] },
    { type: 'turn_ended', outcome: 'done' },
  ];

  it('knows every line of the chat, so it opens and continues on the same conversation', () => {
    const lines = RECORD.map((event) => JSON.stringify({ k: 'e', at: 1, event }));
    for (const line of lines) {
      expect(OLD_TYPES.has(JSON.parse(line).event.type)).toBe(true);
      expect(parseChatLine(line)).not.toBeNull();
    }
    expect(oldLine(RECORD)).toEqual({
      conversation: 'session-1',
      messages: [{ id: 'm-1', text: 'Check the backups' }, { id: null, text: 'Skip web-02' }, { id: 'm-2', text: 'Then mail me' }],
    });
  });

  it('offers no Rewind to a message read mid-reply, and still does to the ones around it', () => {
    expect(oldRewindable(RECORD)).toEqual(['Check the backups', 'Then mail me']);
  });
});
