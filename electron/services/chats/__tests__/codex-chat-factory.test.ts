// @vitest-environment node
// A Codex chat in the chat host: its thread on the shared app-server opens with the first message.
import { describe, expect, it } from 'vitest';
import { codexChatFactory, codexChatResumer } from '../codex-chat-factory.js';
import type { ChatEvent } from '../chat-events.js';

class FakeCodexChat {
  sent: string[] = [];
  closed = 0;
  interrupted = 0;
  running = false;
  readonly threadId = 'thread-1';
  async send(text: string) {
    this.sent.push(text);
  }
  async interrupt() {
    this.interrupted += 1;
  }
  close() {
    this.closed += 1;
  }
}

function setup(fail: Error | null = null, model: string | null = null) {
  const opened: FakeCodexChat[] = [];
  const asked: Array<{ model: string | null; onEvent: (e: ChatEvent) => void }> = [];
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const chats = {
    start: async (options: { model: string | null; onEvent: (e: ChatEvent) => void }) => {
      asked.push(options);
      if (gate) await gate;
      if (fail) throw fail;
      const chat = new FakeCodexChat();
      opened.push(chat);
      return chat;
    },
  };
  const events: ChatEvent[] = [];
  const chat = codexChatFactory(chats)('chat-1', (e) => events.push(e), { model });
  const hold = () => {
    gate = new Promise<void>((r) => (release = r));
    return () => release();
  };
  return { chat, opened, asked, events, hold };
}

describe('a Codex chat in the chat host', () => {
  it('opens its Codex thread with the first message and keeps it for the next', async () => {
    const { chat, opened, asked, events } = setup();
    expect(asked).toHaveLength(0);
    await chat.send('one');
    await chat.send('two');
    expect(asked).toHaveLength(1);
    expect(asked[0].model).toBeNull();
    asked[0].onEvent({ type: 'text_delta', text: 'hi' });
    expect(events).toEqual([{ type: 'text_delta', text: 'hi' }]);
    expect(opened[0].sent).toEqual(['one', 'two']);
  });

  it('passes on why Codex could not open the chat, and tries again with the next message', async () => {
    const { chat, asked } = setup(new Error('Conduit needs Codex 0.173.0 or newer.'));
    await expect(chat.send('one')).rejects.toThrow('Conduit needs Codex 0.173.0 or newer.');
    await expect(chat.send('two')).rejects.toThrow('Conduit needs Codex 0.173.0 or newer.');
    expect(asked).toHaveLength(2);
  });

  it('stops and closes the opened chat, and does nothing before one opened', async () => {
    const { chat, opened, asked } = setup();
    await chat.interrupt();
    chat.close();
    expect(asked).toHaveLength(0);
    const { chat: second, opened: secondOpened } = setup();
    await second.send('one');
    await second.interrupt();
    second.close();
    expect(secondOpened[0].interrupted).toBe(1);
    expect(secondOpened[0].closed).toBe(1);
    expect(opened).toHaveLength(0);
  });

  it('closes a chat that finished opening after it was closed, and refuses its message', async () => {
    const { chat, opened, hold } = setup();
    const release = hold();
    const sending = chat.send('one');
    expect(chat.running).toBe(true);
    chat.close();
    release();
    await expect(sending).rejects.toThrow(/closed/);
    expect(opened[0].closed).toBe(1);
    expect(opened[0].sent).toEqual([]);
  });

  it('is running while its Codex chat is', async () => {
    const { chat, opened } = setup();
    expect(chat.running).toBe(false);
    await chat.send('one');
    opened[0].running = true;
    expect(chat.running).toBe(true);
  });

  it('opens its thread on the model chosen when the chat started', async () => {
    const { chat, asked } = setup(null, 'gpt-6-luna');
    await chat.send('hello');
    expect(asked[0].model).toBe('gpt-6-luna');
  });
});

describe('a saved Codex chat continuing', () => {
  it('resumes its saved thread on the model it had, and its events reach the chat', async () => {
    const resumed = new FakeCodexChat();
    const asked: Array<{ threadId: string; model: string | null; onEvent: (e: ChatEvent) => void }> = [];
    const events: ChatEvent[] = [];
    const chat = await codexChatResumer({
      resume: async (options) => {
        asked.push(options);
        return { chat: resumed, turns: [] };
      },
    })('chat-1', (e) => events.push(e), { conversationId: 'thread-1', model: 'gpt-6-luna' });
    expect(asked.map(({ threadId, model }) => ({ threadId, model }))).toEqual([{ threadId: 'thread-1', model: 'gpt-6-luna' }]);
    asked[0].onEvent({ type: 'text_delta', text: 'hi' });
    expect(events).toEqual([{ type: 'text_delta', text: 'hi' }]);
    await chat.send('carry on');
    expect(resumed.sent).toEqual(['carry on']);
  });
});
