// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { redactChatEvent, WITHHELD } from '../chat-redaction.js';
import type { ChatEvent } from '../chat-events.js';

const SECRET = 'hunter2-correct-horse';
const scrub = (text: string) => text.split(SECRET).join('[password: prod-web-1]');

describe('what a saved chat keeps of an event', () => {
  it('replaces a vault secret value in every text the event carries', () => {
    expect(redactChatEvent({ type: 'user_message', text: `the password is ${SECRET}` }, scrub)).toEqual({
      type: 'user_message',
      text: 'the password is [password: prod-web-1]',
    });
    expect(redactChatEvent({ type: 'text_delta', text: SECRET }, scrub)).toEqual({ type: 'text_delta', text: '[password: prod-web-1]' });
    expect(redactChatEvent({ type: 'tool_result', id: 'toolu_1', output: `echo ${SECRET}`, isError: false }, scrub)).toEqual({
      type: 'tool_result',
      id: 'toolu_1',
      output: 'echo [password: prod-web-1]',
      isError: false,
    });
    expect(redactChatEvent({ type: 'turn_ended', outcome: 'error', message: `failed: ${SECRET}` }, scrub)).toEqual({
      type: 'turn_ended',
      outcome: 'error',
      message: 'failed: [password: prod-web-1]',
    });
  });

  it('scrubs every string inside a tool call input, however deep, and keeps its other values', () => {
    const event: ChatEvent = {
      type: 'tool_call',
      id: 'toolu_2',
      name: 'mcp__conduit__terminal_execute',
      input: { command: `mysql -p${SECRET}`, lines: [1, `x ${SECRET}`, { deep: SECRET }], wait: true, timeout: null },
    };
    expect(redactChatEvent(event, scrub)).toEqual({
      ...event,
      input: { command: 'mysql -p[password: prod-web-1]', lines: [1, 'x [password: prod-web-1]', { deep: '[password: prod-web-1]' }], wait: true, timeout: null },
    });
  });

  it('scrubs the label of what the chat was told with the first message, and the model names', () => {
    expect(redactChatEvent({ type: 'user_message', text: 'check it', context: `About ${SECRET} in Personal` }, scrub)).toEqual({
      type: 'user_message',
      text: 'check it',
      context: 'About [password: prod-web-1] in Personal',
    });
    expect(redactChatEvent({ type: 'model', current: SECRET, choices: [{ value: SECRET, label: 'Haiku' }] }, scrub)).toEqual({
      type: 'model',
      current: '[password: prod-web-1]',
      choices: [{ value: '[password: prod-web-1]', label: 'Haiku' }],
    });
    expect(redactChatEvent({ type: 'model', current: null, choices: [] }, scrub)).toEqual({ type: 'model', current: null, choices: [] });
  });

  it('hides inline !!secret!! values even with no vault open to scrub with', () => {
    expect(redactChatEvent({ type: 'user_message', text: 'note: !!s3cret-value!! done' }, null)).toEqual({ type: 'user_message', text: 'note: [SECRET_1] done' });
  });

  it('keeps text as it is when no vault is open and it holds no inline secret', () => {
    expect(redactChatEvent({ type: 'user_message', text: 'hello there' }, null)).toEqual({ type: 'user_message', text: 'hello there' });
  });

  it('never changes what kind of event it is, or the id that pairs a tool call with its result', () => {
    const everything = (text: string) => text.replace(/.+/, '[gone]');
    expect(redactChatEvent({ type: 'notice', text: 'note' }, everything)).toEqual({ type: 'notice', text: '[gone]' });
    expect(redactChatEvent({ type: 'thinking' }, everything)).toEqual({ type: 'thinking' });
    expect(redactChatEvent({ type: 'tool_result', id: 'toolu_4', output: 'out', isError: true }, everything)).toEqual({
      type: 'tool_result',
      id: 'toolu_4',
      output: '[gone]',
      isError: true,
    });
  });

  it("keeps the provider's conversation id as it is, so the chat can continue on it, and scrubs the model name", () => {
    const everything = (text: string) => text.replace(/.+/, '[gone]');
    expect(redactChatEvent({ type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' }, everything)).toEqual({ type: 'conversation', id: 'thread-1', model: '[gone]' });
  });

  it('withholds every text of the event when the scrubbing fails, so no secret is saved', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failing = () => {
      throw new Error('vault went away');
    };
    expect(redactChatEvent({ type: 'tool_call', id: 'toolu_3', name: 'run', input: { command: SECRET, n: 2 } }, failing)).toEqual({
      type: 'tool_call',
      id: 'toolu_3',
      name: WITHHELD,
      input: { command: WITHHELD, n: 2 },
    });
    expect(console.warn).toHaveBeenCalledWith('[chats] could not check a chat event for secrets; its text is not saved', { name: 'Error' });
    expect(WITHHELD).toBe('[not saved: could not be checked for secrets]');
  });

  it('keeps a picture exactly as it came, since scrubbing reads text and a picture holds none', () => {
    const data = 'aHVudGVyMg==';
    const everything = (text: string) => text.replace(/[A-Za-z0-9]/g, '*');
    const event: ChatEvent = { type: 'tool_result', id: 'toolu_1', output: 'ab', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data }, { kind: 'removed', reason: 'expired' }] };
    expect(redactChatEvent(event, everything)).toEqual({ ...event, output: '**' });
  });

  it('keeps only real pictures, and none when the text could not be checked', () => {
    const odd = { type: 'tool_result', id: 'toolu_1', output: 'x', isError: false, images: [{ kind: 'image', mediaType: 'text/html', data: 'PGI+' }, 'x'] } as unknown as ChatEvent;
    expect(redactChatEvent(odd, null)).toEqual({ type: 'tool_result', id: 'toolu_1', output: 'x', isError: false, images: [] });
    const notAList = { type: 'tool_result', id: 'toolu_1', output: 'x', isError: false, images: 'AAAA' } as unknown as ChatEvent;
    expect(redactChatEvent(notAList, null)).toEqual({ type: 'tool_result', id: 'toolu_1', output: 'x', isError: false, images: [] });
    expect(redactChatEvent(notAList, () => { throw new Error('x'); })).toEqual({ type: 'tool_result', id: 'toolu_1', output: WITHHELD, isError: false, images: [] });
    const event: ChatEvent = { type: 'tool_result', id: 'toolu_1', output: 'x', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }] };
    const failing = () => {
      throw new Error('vault locked mid-scrub');
    };
    expect(redactChatEvent(event, failing)).toEqual({ type: 'tool_result', id: 'toolu_1', output: WITHHELD, isError: false, images: [{ kind: 'removed', reason: 'gone' }] });
  });
});

describe('what a saved chat keeps of a question', () => {
  const asked: ChatEvent = {
    type: 'question',
    id: 'toolu_5',
    tool: 'terminal_execute',
    input: { connection_id: 's-1', command: `mysql -p${SECRET}` },
    kind: 'always_ask',
    vault: { id: '/v/Work.conduit', name: 'Work' },
    detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: `web-01 ${SECRET}`, summary: `mysql -p${SECRET}` },
  };

  it("scrubs the tool's input, the asset and what the action would do", () => {
    expect(redactChatEvent(asked, scrub)).toEqual({
      ...asked,
      input: { connection_id: 's-1', command: 'mysql -p[password: prod-web-1]' },
      detail: { ...(asked as { detail: object }).detail, target: 'web-01 [password: prod-web-1]', summary: 'mysql -p[password: prod-web-1]' },
    });
  });

  it("scrubs the user's deny note", () => {
    expect(redactChatEvent({ type: 'question_answered', id: 'toolu_5', choice: 'deny', note: `use ${SECRET} instead` }, scrub)).toEqual({
      type: 'question_answered',
      id: 'toolu_5',
      choice: 'deny',
      note: 'use [password: prod-web-1] instead',
    });
    expect(redactChatEvent({ type: 'question_answered', id: 'toolu_5', choice: 'once', note: null }, scrub)).toEqual({
      type: 'question_answered',
      id: 'toolu_5',
      choice: 'once',
      note: null,
    });
  });

  it('keeps the kind, the choice and why it was taken down as they are, so a restart can read them back', () => {
    const everything = (text: string) => text.replace(/.+/, '[gone]');
    expect(redactChatEvent(asked, everything)).toMatchObject({ type: 'question', id: 'toolu_5', kind: 'always_ask', tool: '[gone]' });
    expect(redactChatEvent({ type: 'question_answered', id: 'toolu_5', choice: 'deny', note: 'x' }, everything)).toEqual({
      type: 'question_answered',
      id: 'toolu_5',
      choice: 'deny',
      note: '[gone]',
    });
    expect(redactChatEvent({ type: 'question_taken_down', id: 'toolu_5', reason: 'chat_closed' }, everything)).toEqual({
      type: 'question_taken_down',
      id: 'toolu_5',
      reason: 'chat_closed',
    });
  });

  it('keeps the ids of the waiting messages a message was, and scrubs its words', () => {
    const scrub = (text: string) => text.replaceAll('hunter2', '***');
    expect(redactChatEvent({ type: 'user_message', text: 'use hunter2', midReply: true, waitingIds: ['w-hunter2'] }, scrub)).toEqual({ type: 'user_message', text: 'use ***', midReply: true, waitingIds: ['w-hunter2'] });
  });

  it('keeps the ids that tie a rewind marker to its message and part, so a saved chat still shows every hidden part', () => {
    const everything = (text: string) => text.replace(/.+/, '[gone]');
    const rewound: ChatEvent = { type: 'rewound', id: 'part-1', messageId: 'msg-2', at: 5 };
    expect(redactChatEvent(rewound, everything)).toEqual(rewound);
    expect(redactChatEvent({ type: 'switched_back', id: 'part-1', at: 6 }, everything)).toEqual({ type: 'switched_back', id: 'part-1', at: 6 });
    expect(redactChatEvent({ type: 'user_message', id: 'msg-2', text: 'hi' }, everything)).toEqual({ type: 'user_message', id: 'msg-2', text: '[gone]' });
  });
});
