// @vitest-environment node
// A chat whose record holds messages read mid-reply, opened by a desktop from before there were any.
// The rules below are copied from that version (1.1.0-beta.3) and must stay as they were.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../chat-events.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { parseChatLine } = await import('../chat-record.js');
const { app, CHAT, removeFolders, VIEWER } = await import('../../../ipc/__tests__/chat-queue-saved-world.js');
const { settle } = await import('../../../ipc/__tests__/chat-queue-world.js');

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
  /** What this version saved of a chat with a message read mid-reply, one sent as the reply ended, and one a crash left in doubt that the agent had. */
  let record: ChatEvent[] = [];

  beforeAll(async () => {
    const first = app();
    const claude = await first.replying();
    await first.says('Skip web-02');
    claude.beginHandover()!.read();
    await first.says('Then mail me');
    claude.end();
    await settle();
    await first.says('And the logs');
    const { id } = claude.beginHandover()!;
    await first.written();
    const second = first.restart({ history: new Set([id]) });
    await second.ask('chat_continue');
    await settle();
    await second.written();
    record = [...(await second.saved.read(CHAT, VIEWER))!.events];
  });
  afterAll(removeFolders);

  it('knows every line of the chat, so it opens and continues on the same conversation', () => {
    const lines = record.map((event) => JSON.stringify({ k: 'e', at: 1, event }));
    for (const line of lines) {
      expect(OLD_TYPES.has(JSON.parse(line).event.type)).toBe(true);
      expect(parseChatLine(line)).not.toBeNull();
    }
    expect(oldLine(record)).toEqual({
      conversation: 'session-1',
      messages: [{ id: 'm-1', text: 'Check the backups' }, { id: null, text: 'Skip web-02' }, { id: 'm-2', text: 'Then mail me' }, { id: null, text: 'And the logs' }, { id: 'm-1', text: 'Continue' }],
    });
  });

  it('offers no Rewind to a message read mid-reply, and still does to the ones around it', () => {
    expect(oldRewindable(record)).toEqual(['Check the backups', 'Then mail me', 'Continue']);
  });
});
