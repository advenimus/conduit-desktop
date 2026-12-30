import { describe, expect, it } from 'vitest';
import { chatLines } from '../chat-lines.js';
import { resumePoint } from '../chat-record.js';
import type { ChatEvent } from '../chat-events.js';

const said = (id: string, text = `text of ${id}`): ChatEvent => ({ type: 'user_message', id, text });
const conversation = (id: string, model: string | null = null): ChatEvent => ({ type: 'conversation', id, model });

describe('the lines of a saved chat', () => {
  it('is one line on the latest conversation, holding the messages in order', () => {
    const lines = chatLines([conversation('thread-a', 'gpt-6-luna'), said('m1', 'one'), said('m2', 'two')]);
    expect(lines.current).toEqual({ conversation: { id: 'thread-a', model: 'gpt-6-luna' }, messages: [{ id: 'm1', text: 'one' }, { id: 'm2', text: 'two' }] });
    expect(lines.hidden.size).toBe(0);
  });

  it('marks a message the agent read during a reply, which has no id and is no turn of its own', () => {
    const lines = chatLines([conversation('thread-a'), said('m1', 'one'), { type: 'user_message', text: 'wait', midReply: true, waitingIds: ['w-1'] }, said('m2', 'two')]);
    expect(lines.current.messages).toEqual([{ id: 'm1', text: 'one' }, { id: null, text: 'wait', midReply: true }, { id: 'm2', text: 'two' }]);
  });

  it("keeps the effort the latest conversation named with the line, and none when it named none", () => {
    const withEffort: ChatEvent = { type: 'conversation', id: 'thread-a', model: null, effort: 'max' };
    expect(chatLines([withEffort]).current.conversation).toEqual({ id: 'thread-a', model: null, effort: 'max' });
    expect(chatLines([withEffort, conversation('thread-a')]).current.conversation).toEqual({ id: 'thread-a', model: null });
  });

  it('after a rewind keeps the whole line behind the part, and goes on with the messages before the point on the conversation named next', () => {
    const lines = chatLines([conversation('thread-a'), said('m1'), said('m2'), said('m3'), { type: 'rewound', id: 'p1', messageId: 'm2', at: 1 }, conversation('thread-b'), said('m4')]);
    expect(lines.hidden.get('p1')).toEqual({ conversation: { id: 'thread-a', model: null }, messages: [said('m1'), said('m2'), said('m3')].map(asLine) });
    expect(lines.current).toEqual({ conversation: { id: 'thread-b', model: null }, messages: [said('m1'), said('m4')].map(asLine) });
  });

  it('has no conversation right after a rewind to before the first message, until the next one is named', () => {
    const lines = chatLines([conversation('thread-a'), said('m1'), { type: 'rewound', id: 'p1', messageId: 'm1', at: 1 }]);
    expect(lines.current).toEqual({ conversation: null, messages: [] });
  });

  it('switching back swaps the line in front with the hidden one', () => {
    const lines = chatLines([
      conversation('thread-a'),
      said('m1'),
      said('m2'),
      { type: 'rewound', id: 'p1', messageId: 'm2', at: 1 },
      conversation('thread-b'),
      said('m3'),
      { type: 'switched_back', id: 'p1', at: 2 },
    ]);
    expect(lines.current).toEqual({ conversation: { id: 'thread-a', model: null }, messages: [said('m1'), said('m2')].map(asLine) });
    expect(lines.hidden.get('p1')).toEqual({ conversation: { id: 'thread-b', model: null }, messages: [said('m1'), said('m3')].map(asLine) });
  });

  it('ignores a rewind to a message the line does not hold, and a switch to an unknown part, as the transcript does', () => {
    const events = [conversation('thread-a'), said('m1')];
    const lines = chatLines([...events, { type: 'rewound', id: 'p1', messageId: 'gone', at: 1 }, { type: 'switched_back', id: 'p9', at: 2 }]);
    expect(lines).toEqual(chatLines(events));
  });
});

describe('where a saved chat continues', () => {
  it('is the conversation of the line in front, not the latest one named', () => {
    const events: ChatEvent[] = [conversation('thread-a'), said('m1'), said('m2'), { type: 'rewound', id: 'p1', messageId: 'm2', at: 1 }, conversation('thread-b'), { type: 'switched_back', id: 'p1', at: 2 }];
    expect(resumePoint(events)).toEqual({ conversationId: 'thread-a', model: null });
  });

  it('is nowhere after a rewind to before the first message, so the agent never remembers the hidden part', () => {
    expect(resumePoint([conversation('thread-a'), said('m1'), { type: 'rewound', id: 'p1', messageId: 'm1', at: 1 }])).toBeNull();
  });
});

function asLine(e: ChatEvent) {
  const m = e as { id: string; text: string };
  return { id: m.id, text: m.text };
}
