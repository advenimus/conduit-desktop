// @vitest-environment node
// A chat that was working when Conduit closed comes back paused. Continue opens it again on its saved
// conversation, asks again the question that was waiting, then tells the agent Conduit restarted,
// that its sessions closed, and what the user answered. Nothing carries on before Continue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_IDLE_STOP_MS, ChatHost, type ChatHostOptions, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import type { PausedQuestion } from '../chat-pause.js';
import type { AskedAgain } from '../restart-question.js';
import type { ChatRef } from '../../request-caller.js';

class FakeChat implements ProviderChat {
  sent: Array<[string, string | undefined]> = [];
  running = false;
  closed = false;
  suspended = 0;
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string, ownWords?: string) {
    this.sent.push([text, ownWords]);
    this.running = true;
    this.emit({ type: 'user_message', text });
  }
  finishTurn() {
    this.running = false;
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {
    this.closed = true;
  }
  suspend() {
    this.suspended += 1;
  }
  async rewind() {}
  async switchBack() {}
}

const VAULT = { id: 'vault-a', name: 'Personal' };
const question = (id: string): Extract<ChatEvent, { type: 'question' }> => ({
  type: 'question',
  id,
  tool: 'web_click',
  input: { selector: '#save' },
  kind: 'normal',
  vault: VAULT,
  detail: { type: 'tool_call', tool: 'web_click', tool_class: 'act', target: 'Router admin', summary: 'Click Save' },
});
const RUNNING: ChatEvent[] = [
  { type: 'conversation', id: 'session-1', model: null },
  { type: 'user_message', text: 'Set up the router VPN', id: 'm1' },
  { type: 'text_delta', text: 'Filling in the settings.' },
];
const WAITING: ChatEvent[] = [...RUNNING, { type: 'tool_call', id: 'toolu_old', name: 'mcp__conduit__web_click', input: { selector: '#save' } }, question('toolu_old')];
const IDLE: ChatEvent[] = [...RUNNING, { type: 'turn_ended', outcome: 'done' }];
const POINT = { conversationId: 'session-1', model: null };

function setUp(answers: Array<AskedAgain['result']> = []) {
  const published: ChatEventEnvelope[] = [];
  const chats: FakeChat[] = [];
  const asked: Array<{ chat: ChatRef; question: PausedQuestion; signal: AbortSignal }> = [];
  const answered: Array<(outcome: AskedAgain | null) => void> = [];
  const options: ChatHostOptions = {
    now: () => 0,
    closeSessions: async () => {},
    askAgain: (chat, _provider, q, _emit, signal) => {
      asked.push({ chat, question: q, signal });
      const result = answers.shift();
      if (result) return Promise.resolve({ question: q, result, message: result === 'allowed' ? null : 'The user did not allow this action (web_click). Do not try it another way; ask the user what to do.' });
      return new Promise((resolve) => answered.push(resolve));
    },
  };
  const h = new ChatHost(
    {},
    (envelope) => published.push(envelope),
    () => 'new-chat',
    () => {},
    {
      claude: async (_chatId, emit) => {
        const chat = new FakeChat(emit);
        chats.push(chat);
        return chat;
      },
    },
    options,
  );
  const shown = () => published.filter((p) => p.event.type === 'user_message').map((p) => p.event);
  return { h, chats, asked, answered, published, shown };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('telling the window a saved chat is open here again', () => {
  const types = (published: ChatEventEnvelope[]) => published.map((p) => p.event.type);

  it.each([
    ['one that ended, with no message', [...IDLE, { type: 'ended' } as ChatEvent], null, ['continued']],
    ['one that ended, with a message', [...IDLE, { type: 'ended' } as ChatEvent], 'And the logs', ['continued', 'user_message']],
    ['a paused one that carries on by itself', RUNNING, null, ['continued', 'user_message']],
    ['a paused one, with a message', RUNNING, 'Use port 51820 instead.', ['continued', 'user_message']],
  ])('says it once, before anything it says next: %s', async (_what, saved, text, expected) => {
    const { h, published } = setUp();
    await h.resume('chat-1', 'claude', POINT, saved, text);
    await settle();
    expect(types(published)).toEqual(expected);
    expect(h.isOpen('chat-1')).toBe(true);
  });

  it('says nothing for a chat closed before it opened, or whose provider does not start', async () => {
    const { h, published } = setUp();
    const opening = h.resume('chat-1', 'claude', POINT, IDLE);
    h.close('chat-1');
    await expect(opening).rejects.toThrow('This chat was closed.');
    await expect(h.resume('chat-1', 'codex', POINT, IDLE)).rejects.toThrow();
    expect(published).toEqual([]);
  });
});

describe('continuing a chat that was working when Conduit closed', () => {
  it('tells the agent Conduit restarted and its sessions closed, and shows the user Continue with what Conduit told it', async () => {
    const { h, chats, shown } = setUp();
    await h.resume('chat-1', 'claude', POINT, RUNNING);
    await settle();
    expect(chats[0].sent).toHaveLength(1);
    const [told, ownWords] = chats[0].sent[0];
    expect(told).toContain('Conduit closed while you were working');
    expect(told).toContain('Every session you had open closed');
    expect(told).toContain('Carry on where you left off.');
    expect(told).not.toMatch(/—/);
    expect(ownWords).toBe('Continue');
    expect(shown()).toEqual([{ type: 'user_message', text: 'Continue', context: 'Conduit told the agent it restarted' }]);
  });

  it("sends the user's own words after what Conduit tells, and shows them as the user wrote them", async () => {
    const { h, chats, shown } = setUp();
    await h.resume('chat-1', 'claude', POINT, RUNNING, 'Use port 51820 instead.');
    await settle();
    const [told, ownWords] = chats[0].sent[0];
    expect(told.endsWith('\n\nUse port 51820 instead.')).toBe(true);
    expect(told).not.toContain('Carry on where you left off.');
    expect(ownWords).toBe('Use port 51820 instead.');
    expect(shown()).toEqual([{ type: 'user_message', text: 'Use port 51820 instead.', context: 'Conduit told the agent it restarted', waitingIds: [expect.any(String)] }]);
  });

  it('asks the waiting question again first, naming the chat, and tells the agent only once the user answered', async () => {
    const { h, chats, asked, answered } = setUp();
    await h.resume('chat-1', 'claude', POINT, WAITING);
    await settle();
    expect(asked.map((a) => [a.chat, a.question.id])).toEqual([[{ id: 'chat-1', name: 'Set up the router VPN' }, 'toolu_old']]);
    expect(chats[0].sent).toEqual([]);
    answered[0]({ question: asked[0].question, result: 'allowed', message: null });
    await settle();
    expect(chats[0].sent[0][0]).toContain('Before Conduit closed you asked to use web_click. The user has now allowed it: call it again to run it.');
  });

  it('tells the agent a denial in the usual words, and why a call cannot run now', async () => {
    const denied = setUp(['denied']);
    await denied.h.resume('chat-1', 'claude', POINT, WAITING);
    await settle();
    expect(denied.chats[0].sent[0][0]).toContain('Before Conduit closed you asked to use web_click. The user did not allow this action (web_click).');

    const cannot = setUp(['cannot']);
    await cannot.h.resume('chat-1', 'claude', POINT, WAITING);
    await settle();
    expect(cannot.chats[0].sent[0][0]).toContain('Before Conduit closed you asked to use web_click. It cannot run now:');
  });

  it('refuses a message while the question waits, and takes nothing further once the chat closes', async () => {
    const { h, chats, asked } = setUp();
    await h.resume('chat-1', 'claude', POINT, WAITING);
    await settle();
    await expect(h.send('chat-1', h.typed('hello?'))).rejects.toThrow('Answer the question in this chat first. The chat carries on once you do.');
    await expect(h.rewind('chat-1', 'm1', { closeSessions: false })).rejects.toThrow('Answer the question in this chat first. The chat carries on once you do.');
    h.close('chat-1');
    expect(asked[0].signal.aborted).toBe(true);
    await settle();
    expect(chats[0].sent).toEqual([]);
  });

  it('carries on a chat that was not working as before: nothing is told and nothing is asked', async () => {
    const { h, chats, asked } = setUp();
    await h.resume('chat-1', 'claude', POINT, IDLE);
    await settle();
    expect(chats[0].sent).toEqual([]);
    expect(asked).toEqual([]);
    await h.send('chat-1', h.typed('next'));
    expect(chats[0].sent).toEqual([['next', 'next']]);
  });
});

describe("an idle chat's provider process", () => {
  it(`stops after ${CHAT_IDLE_STOP_MS / 60_000} minutes with no reply running; the next message starts it again`, async () => {
    const { h, chats } = setUp();
    await h.resume('chat-1', 'claude', POINT, IDLE);
    await h.send('chat-1', h.typed('one'));
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS * 2);
    expect(chats[0].suspended).toBe(0);
    chats[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS - 1);
    expect(chats[0].suspended).toBe(0);
    await h.send('chat-1', h.typed('two'));
    chats[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS - 1);
    expect(chats[0].suspended).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(chats[0].suspended).toBe(1);
    expect(h.isOpen('chat-1')).toBe(true);
  });

  it('is not stopped once the chat closed', async () => {
    const { h, chats } = setUp();
    await h.resume('chat-1', 'claude', POINT, IDLE);
    await h.send('chat-1', h.typed('one'));
    chats[0].finishTurn();
    h.close('chat-1');
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(chats[0].suspended).toBe(0);
  });
});
