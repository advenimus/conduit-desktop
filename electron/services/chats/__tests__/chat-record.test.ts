// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canSee, isChatId, parseChatLine, resumePoint } from '../chat-record.js';
import type { ChatEvent } from '../chat-events.js';

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const header = { chatId: CHAT, provider: 'codex', ownerId: 'user-1', createdAt: 5 };
const line = (value: unknown) => JSON.stringify(value);

describe('a saved chat line', () => {
  it("reads a change of the chat's vault reach", () => {
    const event = { type: 'vault_reach', reach: { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] } };
    expect(parseChatLine(line({ k: 'e', at: 3, event }))).toEqual({ k: 'e', at: 3, event });
  });

  it('reads a header and an event', () => {
    expect(parseChatLine(line({ k: 'h', header }))).toEqual({ k: 'h', header });
    expect(parseChatLine(line({ k: 'h', header: { ...header, ownerId: null } }))).toEqual({ k: 'h', header: { ...header, ownerId: null } });
    expect(parseChatLine(line({ k: 'e', at: 7, event: { type: 'thinking' } }))).toEqual({ k: 'e', at: 7, event: { type: 'thinking' } });
    expect(parseChatLine(line({ k: 'e', at: 8, event: { type: 'thinking_delta', text: 'hm' } }))).toEqual({ k: 'e', at: 8, event: { type: 'thinking_delta', text: 'hm' } });
    const model = { type: 'model', current: 'claude-haiku-5-5', choices: [{ value: 'claude-haiku-5-5', label: 'Haiku' }] };
    expect(parseChatLine(line({ k: 'e', at: 8, event: model }))).toEqual({ k: 'e', at: 8, event: model });
    const first = { type: 'user_message', text: 'check it', context: 'About nas-01 in Personal' };
    expect(parseChatLine(line({ k: 'e', at: 9, event: first }))).toEqual({ k: 'e', at: 9, event: first });
  });

  it("reads a tool call's question, its answer and its taking down, so a restart can ask it again", () => {
    const asked = {
      type: 'question',
      id: 'toolu_1',
      tool: 'terminal_execute',
      input: { connection_id: 's-1', command: 'df -h' },
      kind: 'normal',
      vault: { id: '/v/Work.conduit', name: 'Work' },
      detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-01', summary: 'df -h' },
    };
    for (const event of [
      asked,
      { type: 'question_answered', id: 'toolu_1', choice: 'deny', note: 'not on prod' },
      { type: 'question_answered', id: 'toolu_1', choice: 'once', note: null },
      { type: 'question_taken_down', id: 'toolu_1', reason: 'process_ended' },
    ]) {
      expect(parseChatLine(line({ k: 'e', at: 10, event }))).toEqual({ k: 'e', at: 10, event });
    }
  });

  it('skips a header with a missing or wrong part', () => {
    for (const bad of [
      { ...header, chatId: '../x' },
      { ...header, provider: 'gemini' },
      { ...header, provider: 'toString' },
      { ...header, ownerId: 3 },
      { ...header, ownerId: undefined },
      { ...header, createdAt: '5' },
      null,
      [header],
    ]) {
      expect(parseChatLine(line({ k: 'h', header: bad }))).toBeNull();
    }
  });

  it('skips an event of a kind this build does not know, or with no time', () => {
    expect(parseChatLine(line({ k: 'e', at: 7, event: { type: 'approval_asked' } }))).toBeNull();
    expect(parseChatLine(line({ k: 'e', at: 7, event: { type: 'constructor' } }))).toBeNull();
    expect(parseChatLine(line({ k: 'e', at: 7, event: { type: 3 } }))).toBeNull();
    expect(parseChatLine(line({ k: 'e', at: 7, event: [] }))).toBeNull();
    expect(parseChatLine(line({ k: 'e', at: 7, event: null }))).toBeNull();
    expect(parseChatLine(line({ k: 'e', at: '7', event: { type: 'thinking' } }))).toBeNull();
  });

  it('skips anything else', () => {
    expect(parseChatLine('not json')).toBeNull();
    expect(parseChatLine(line(null))).toBeNull();
    expect(parseChatLine(line([1]))).toBeNull();
    expect(parseChatLine(line({ k: 'x', header }))).toBeNull();
    expect(parseChatLine(line({ k: 'x', at: 7, event: { type: 'thinking' } }))).toBeNull();
  });
});

describe('chat ids', () => {
  it('accepts only the ids the chat host makes', () => {
    expect(isChatId(CHAT)).toBe(true);
    for (const bad of [CHAT.toUpperCase(), `${CHAT}x`, `x${CHAT}`, '../../etc/passwd', '', 42, null]) expect(isChatId(bad)).toBe(false);
  });
});

describe('who sees a saved chat', () => {
  it('is the account that started it, and local mode for local-mode chats', () => {
    const h = { chatId: CHAT, provider: 'claude' as const, ownerId: 'user-1', createdAt: 1 };
    expect(canSee(h, 'user-1')).toBe(true);
    expect(canSee(h, 'user-2')).toBe(false);
    expect(canSee(h, null)).toBe(false);
    expect(canSee({ ...h, ownerId: null }, null)).toBe(true);
    expect(canSee({ ...h, ownerId: null }, 'user-1')).toBe(false);
  });
});

describe('where a saved chat continues', () => {
  const conversation = (id: unknown, model: unknown = null) => ({ type: 'conversation', id, model });

  it('reads the conversation line, which is saved like any event', () => {
    expect(parseChatLine(line({ k: 'e', at: 3, event: conversation('thread-1', 'gpt-6-luna') }))).toEqual({ k: 'e', at: 3, event: conversation('thread-1', 'gpt-6-luna') });
  });

  it('continues on the latest conversation the chat named, with its model', () => {
    const events = [conversation('thread-1'), { type: 'user_message', text: 'hi' }, conversation('thread-2', 'gpt-6-luna'), { type: 'turn_ended', outcome: 'done' }] as ChatEvent[];
    expect(resumePoint(events)).toEqual({ conversationId: 'thread-2', model: 'gpt-6-luna' });
  });

  it('continues at the effort the latest conversation named, and at the default when it named none', () => {
    const at = (effort: unknown) => ({ ...conversation('thread-1', 'gpt-6-luna'), effort }) as ChatEvent;
    expect(resumePoint([at('xhigh')])).toEqual({ conversationId: 'thread-1', model: 'gpt-6-luna', effort: 'xhigh' });
    expect(resumePoint([at('xhigh'), conversation('thread-1', 'gpt-6-luna') as ChatEvent])).toEqual({ conversationId: 'thread-1', model: 'gpt-6-luna' });
  });

  it('reads an effort it does not know as the default, and still continues', () => {
    for (const bad of ['ultra', 4, '', 'HIGH']) {
      expect(resumePoint([{ ...conversation('thread-1'), effort: bad } as ChatEvent])).toEqual({ conversationId: 'thread-1', model: null });
    }
  });

  it('saves the effort event like any event', () => {
    const event = { type: 'effort', current: 'high' };
    expect(parseChatLine(line({ k: 'e', at: 3, event }))).toEqual({ k: 'e', at: 3, event });
  });

  it('takes a conversation id as long as the longest one allowed', () => {
    expect(resumePoint([conversation('t'.repeat(200)) as ChatEvent])).toEqual({ conversationId: 't'.repeat(200), model: null });
  });

  it('has none for a chat that never named one, or named one in a shape it cannot use', () => {
    expect(resumePoint([{ type: 'user_message', text: 'hi' }])).toBeNull();
    for (const bad of [conversation(''), conversation(7), conversation('t'.repeat(201)), conversation('thread-1', 5)]) {
      expect(resumePoint([bad as ChatEvent])).toBeNull();
    }
  });
});
