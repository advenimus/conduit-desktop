// @vitest-environment node
// A Codex chat in the chat host: its thread on the shared app-server opens with the first message.
import { describe, expect, it } from 'vitest';
import { codexChatFactory, codexChatResumer } from '../codex-chat-factory.js';
import type { ChatEvent, ModelChoice } from '../chat-events.js';
import type { ChatEffort } from '../chat-effort.js';
import { chatLines } from '../chat-lines.js';

class FakeCodexChat {
  sent: string[] = [];
  closed = 0;
  interrupted = 0;
  running = false;
  readonly threadId = 'thread-1';
  readonly turnIds = new Map<string, string>();
  efforts: Array<string | null> = [];
  models: string[] = [];
  async setEffort(effort: string | null) {
    this.efforts.push(effort);
  }
  async setModel(model: string) {
    this.models.push(model);
  }
  refusal: Error | null = null;
  lost = false;
  async send(text: string, _ownWords?: string, stopped?: AbortSignal) {
    stopped?.throwIfAborted();
    if (this.refusal) throw this.refusal;
    this.sent.push(text);
  }
  async interrupt() {
    this.interrupted += 1;
  }
  close() {
    this.closed += 1;
  }
}

function setup(fail: Error | null = null, model: string | null = null, effort: ChatEffort | null = null, listed: ModelChoice[] | Error | null = null) {
  const opened: FakeCodexChat[] = [];
  const asked: Array<{ model: string | null; effort?: ChatEffort | null; onEvent: (e: ChatEvent) => void; chat: () => { id: string; name: string } }> = [];
  let release!: () => void;
  let gate: Promise<void> | null = null;
  const unused = async (): Promise<never> => {
    throw new Error('not in this test');
  };
  const chats = {
    resume: unused,
    fork: unused,
    listTurns: unused,
    ...(listed === null
      ? {}
      : {
          listModels: async () => {
            if (listed instanceof Error) throw listed;
            return listed;
          },
        }),
    start: async (options: { model: string | null; effort?: ChatEffort | null; onEvent: (e: ChatEvent) => void; chat: () => { id: string; name: string } }) => {
      asked.push(options);
      if (gate) await gate;
      if (fail) throw fail;
      const chat = new FakeCodexChat();
      opened.push(chat);
      return chat;
    },
  };
  const events: ChatEvent[] = [];
  const chat = codexChatFactory(chats)('chat-1', (e) => events.push(e), { model, effort });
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

  it('names the chat to its thread by its id and the user\'s own words in its first message, for its questions', async () => {
    const { chat, asked } = setup();
    await chat.send('Told first.\n\nPatch   web-01 please', 'Patch   web-01 please');
    await chat.send('and db-01');
    expect(asked[0].chat()).toEqual({ id: 'chat-1', name: 'Patch web-01 please' });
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

  it('does not send a message that was stopped while its thread opened, and keeps the thread for the next', async () => {
    const { chat, opened, asked, hold } = setup();
    const release = hold();
    const stop = new AbortController();
    const sending = chat.send('one', 'one', stop.signal);
    stop.abort();
    release();
    await expect(sending).rejects.toThrow();
    await chat.send('two');
    expect(asked).toHaveLength(1);
    expect(opened[0].sent).toEqual(['two']);
  });

  it('stops a message at once while its thread opens, however long that takes, and is free again', async () => {
    const { chat, opened, asked, hold } = setup();
    const release = hold();
    const stop = new AbortController();
    const sending = chat.send('one', 'one', stop.signal);
    stop.abort();
    await expect(sending).rejects.toThrow();
    expect(chat.running).toBe(false);
    release();
    await chat.send('two');
    expect(asked).toHaveLength(1);
    expect(opened[0].sent).toEqual(['two']);
  });

  it('opens its conversation again for the next message once a turn on it did not stop', async () => {
    const first = new FakeCodexChat();
    const next = new FakeCodexChat();
    const events: ChatEvent[] = [];
    const resumedOn: string[] = [];
    let onEvent: (e: ChatEvent) => void = () => {};
    const unused = async (): Promise<never> => {
      throw new Error('not in this test');
    };
    const chat = codexChatFactory({
      start: async (options) => {
        onEvent = options.onEvent;
        return first;
      },
      resume: async (options) => {
        resumedOn.push(options.threadId);
        options.onEvent({ type: 'conversation', id: 'thread-2', model: null });
        return { chat: next, turns: [{ id: 'turn-1', text: 'one' }] };
      },
      fork: unused,
      listTurns: unused,
    })('chat-1', (e) => events.push(e), { model: null });
    await chat.send('one');
    onEvent({ type: 'conversation', id: 'thread-1', model: null });
    first.lost = true;
    await chat.send('two');
    expect(resumedOn).toEqual(['thread-1']);
    expect([first.sent, next.sent]).toEqual([['one'], ['two']]);
    expect(events.at(-1)).toEqual({ type: 'conversation', id: 'thread-2', model: null });
  });

  it('is not named after a first message that did not go', async () => {
    const { chat, opened, asked, hold } = setup();
    const release = hold();
    const stop = new AbortController();
    const sending = chat.send('Patch web-01', 'Patch web-01', stop.signal);
    stop.abort();
    release();
    await expect(sending).rejects.toThrow();
    await chat.send('Check the backups');
    expect(opened).toHaveLength(1);
    expect(asked[0].chat().name).toBe('Check the backups');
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

describe('the model of a Codex chat', () => {
  const LISTED: ModelChoice[] = [
    { value: 'gpt-6-luna', label: 'GPT-6 Luna', efforts: ['low', 'medium', 'high'] },
    { value: 'gpt-7', label: 'GPT-7', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  ];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('names the models Codex lists once its thread opens', async () => {
    const { chat, events } = setup(null, 'gpt-6-luna', null, LISTED);
    await chat.send('hello');
    await settle();
    expect(events).toContainEqual({ type: 'model', current: 'gpt-6-luna', choices: LISTED });
  });

  it('changes model from the next reply, and says so with the conversation so a saved chat continues on it', async () => {
    const { chat, opened, events } = setup(null, 'gpt-6-luna');
    await chat.send('hello');
    await chat.setModel!('gpt-6.1-sol');
    expect(opened[0].models).toEqual(['gpt-6.1-sol']);
    expect(events).toEqual([
      { type: 'model', current: 'gpt-6.1-sol', choices: [], switched: true },
      { type: 'conversation', id: 'thread-1', model: 'gpt-6.1-sol' },
    ]);
  });

  it('opens a thread that was not open yet on the changed model', async () => {
    const { chat, asked } = setup(null, 'gpt-6-luna');
    await chat.setModel!('gpt-6.1-sol');
    await chat.send('hello');
    expect(asked[0].model).toBe('gpt-6.1-sol');
  });

  it('takes only a model Codex offers, and changes nothing for the model it runs on', async () => {
    const { chat, opened, events } = setup(null, 'gpt-7', null, LISTED);
    await chat.send('hello');
    await settle();
    await expect(chat.setModel!('gpt-6.1-sol')).rejects.toThrow('Codex does not offer that model in this chat.');
    await chat.setModel!('gpt-7');
    expect(opened[0].models).toEqual([]);
    expect(events.filter((e) => e.type === 'model' && e.switched)).toEqual([]);
  });

  it('goes back to the default effort when the new model does not take the one picked', async () => {
    const { chat, opened, events } = setup(null, 'gpt-7', 'max', LISTED);
    await chat.send('hello');
    await settle();
    await chat.setModel!('gpt-6-luna');
    expect(opened[0].efforts).toEqual([null]);
    expect(events.slice(-3)).toEqual([
      { type: 'model', current: 'gpt-6-luna', choices: LISTED, switched: true },
      { type: 'effort', current: null },
      { type: 'conversation', id: 'thread-1', model: 'gpt-6-luna' },
    ]);
  });

  it('offers the tested catalog when Codex does not list its models', async () => {
    const { chat, opened, events } = setup(null, 'gpt-6-luna', null, new Error('no list'));
    await chat.send('hello');
    await settle();
    expect(events.some((e) => e.type === 'model' && !e.switched)).toBe(false);
    await chat.setModel!('gpt-6.1-sol');
    expect(opened[0].models).toEqual(['gpt-6.1-sol']);
  });
});

describe('the effort of a Codex chat', () => {
  it('opens its thread at the effort chosen when the chat started', async () => {
    const { chat, asked } = setup(null, null, 'xhigh');
    await chat.send('hello');
    expect(asked[0].effort).toBe('xhigh');
  });

  it('tells its open thread a changed effort, and says so', async () => {
    const { chat, opened, events } = setup();
    await chat.send('hello');
    await chat.setEffort!('max');
    expect(opened[0].efforts).toEqual(['max']);
    expect(events).toEqual([{ type: 'effort', current: 'max' }, { type: 'conversation', id: 'thread-1', model: null, effort: 'max' }]);
  });

  it('opens a thread that was not open yet at the changed effort', async () => {
    const { chat, asked } = setup();
    await chat.setEffort!('low');
    await chat.send('hello');
    expect(asked[0].effort).toBe('low');
  });

  it('goes back to the default when asked for it', async () => {
    const { chat, opened, events } = setup(null, null, 'high');
    await chat.send('hello');
    await chat.setEffort!(null);
    expect(opened[0].efforts).toEqual([null]);
    expect(events).toContainEqual({ type: 'effort', current: null });
  });

  it("takes only an effort the chat's model accepts", async () => {
    const { chat, opened } = setup();
    await chat.send('hello');
    await expect(chat.setEffort!('ultra' as never)).rejects.toThrow('That effort is not offered.');
    expect(opened[0].efforts).toEqual([]);
  });

  it('resumes its saved thread at the effort it was saved at', async () => {
    const asked: Array<{ effort?: ChatEffort | null }> = [];
    const unused = async (): Promise<never> => {
      throw new Error('not in this test');
    };
    await codexChatResumer({
      start: unused,
      fork: unused,
      listTurns: unused,
      resume: async (options) => {
        asked.push(options);
        return { chat: new FakeCodexChat(), turns: [] };
      },
    })('chat-1', () => {}, { conversationId: 'thread-1', model: null, effort: 'high' });
    expect(asked).toEqual([expect.objectContaining({ effort: 'high' })]);
  });

  it('keeps the effort chosen when a rewind forks the thread', async () => {
    const saved: ChatEvent[] = [
      { type: 'conversation', id: 'thread-a', model: null },
      { type: 'user_message', id: 'm1', text: 'one' },
      { type: 'user_message', id: 'm2', text: 'two' },
    ];
    const forks: Array<{ effort?: ChatEffort | null }> = [];
    const chat = await codexChatResumer({
      start: async () => {
        throw new Error('not in this test');
      },
      resume: async () => ({ chat: new FakeCodexChat(), turns: [{ id: 'turn-2', text: 'two' }, { id: 'turn-1', text: 'one' }] }),
      fork: async (options) => {
        forks.push(options);
        return { chat: new FakeCodexChat(), turns: [] };
      },
      listTurns: async () => [{ id: 'turn-2', text: 'two' }, { id: 'turn-1', text: 'one' }],
    })('chat-1', () => {}, { conversationId: 'thread-a', model: null, effort: 'low', lines: chatLines(saved) });
    await chat.setEffort!('max');
    await chat.rewind!('m2', 'p1');
    expect(forks[0].effort).toBe('max');
  });
});

describe('a saved Codex chat continuing', () => {
  it('resumes its saved thread on the model it had, and its events reach the chat', async () => {
    const resumed = new FakeCodexChat();
    const asked: Array<{ threadId: string; model: string | null; onEvent: (e: ChatEvent) => void }> = [];
    const events: ChatEvent[] = [];
    const unused = async (): Promise<never> => {
      throw new Error('not in this test');
    };
    const chat = await codexChatResumer({
      start: unused,
      fork: unused,
      listTurns: unused,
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

  it('switches back to a part hidden before the restart, on the thread that part kept, and can rewind in it', async () => {
    const saved: ChatEvent[] = [
      { type: 'conversation', id: 'thread-a', model: null },
      { type: 'user_message', id: 'm1', text: 'one' },
      { type: 'user_message', id: 'm2', text: 'two' },
      { type: 'rewound', id: 'p1', messageId: 'm2', at: 1 },
      { type: 'conversation', id: 'thread-b', model: null },
    ];
    const turnsOf: Record<string, Array<{ id: string; text: string }>> = {
      'thread-a': [{ id: 'turn-2', text: 'two' }, { id: 'turn-1', text: 'one' }],
      'thread-b': [{ id: 'turn-1', text: 'one' }],
    };
    const resumedOn: string[] = [];
    const forks: Array<{ threadId: string; lastTurnId: string }> = [];
    const chat = await codexChatResumer({
      start: async () => {
        throw new Error('not in this test');
      },
      resume: async ({ threadId }) => {
        resumedOn.push(threadId);
        return { chat: new FakeCodexChat(), turns: turnsOf[threadId] };
      },
      fork: async ({ threadId, lastTurnId }) => {
        forks.push({ threadId, lastTurnId });
        return { chat: new FakeCodexChat(), turns: [] };
      },
      listTurns: async (threadId) => turnsOf[threadId],
    })('chat-1', () => {}, { conversationId: 'thread-b', model: null, lines: chatLines(saved) });
    await chat.switchBack!('p1');
    expect(resumedOn).toEqual(['thread-b', 'thread-a']);
    await chat.rewind!('m2', 'p2');
    expect(forks).toEqual([{ threadId: 'thread-a', lastTurnId: 'turn-1' }]);
  });

  /** The saved chat `events` continued on a thread with these turns (oldest first), with where a rewind forks it. */
  async function continued(events: ChatEvent[], turns: Array<{ id: string; text: string }>) {
    const forks: string[] = [];
    const newestFirst = [...turns].reverse();
    const chat = await codexChatResumer({
      start: async () => {
        throw new Error('not in this test');
      },
      resume: async () => ({ chat: new FakeCodexChat(), turns: newestFirst }),
      fork: async ({ lastTurnId }) => {
        forks.push(lastTurnId);
        return { chat: new FakeCodexChat(), turns: [] };
      },
      listTurns: async () => newestFirst,
    })('chat-1', () => {}, { conversationId: 'thread-a', model: null, lines: chatLines(events) });
    return { chat, forks };
  }

  it('goes back to either side of messages read mid-reply, past only those', async () => {
    const saved: ChatEvent[] = [
      { type: 'conversation', id: 'thread-a', model: null },
      { type: 'user_message', id: 'm1', text: 'one' },
      { type: 'user_message', id: 'm2', text: 'two' },
      { type: 'user_message', text: 'wait', midReply: true, waitingIds: ['w-1'] },
      { type: 'user_message', text: 'and this', midReply: true, waitingIds: ['w-2'] },
      { type: 'user_message', id: 'm3', text: 'three' },
    ];
    const turns = [{ id: 'turn-1', text: 'one' }, { id: 'turn-2', text: 'two' }, { id: 'turn-3', text: 'three' }];
    const after = await continued(saved, turns);
    await after.chat.rewind!('m3', 'p1');
    expect(after.forks).toEqual(['turn-2']);
    const before = await continued(saved, turns);
    await before.chat.rewind!('m2', 'p1');
    expect(before.forks).toEqual(['turn-1']);
  });

  it.each(['new', 'saved'])('says Codex reads what waits during a reply: a %s chat', async (which) => {
    const opener = {
      start: async () => new FakeCodexChat(),
      resume: async () => ({ chat: new FakeCodexChat(), turns: [] }),
      fork: async () => ({ chat: new FakeCodexChat(), turns: [] }),
      listTurns: async () => [],
    };
    const said: boolean[] = [];
    const ports = { beginHandover: () => null, takesMidReply: (able: boolean) => void said.push(able) };
    if (which === 'new') codexChatFactory(opener)('chat-1', () => {}, { model: null }, ports);
    else await codexChatResumer(opener)('chat-1', () => {}, { conversationId: 'thread-a', model: null }, ports);
    expect(said).toEqual([true]);
  });

  it('asks Codex whether the thread in front holds what was handed over, and cannot tell without a thread', async () => {
    const asked: string[][] = [];
    const opener = {
      start: async () => new FakeCodexChat(),
      resume: async () => ({ chat: new FakeCodexChat(), turns: [] }),
      fork: async () => ({ chat: new FakeCodexChat(), turns: [] }),
      listTurns: async () => [],
      holdsMessage: async (threadId: string, id: string) => {
        asked.push([threadId, id]);
        return id === 'handed-1';
      },
    };
    const lines = chatLines([{ type: 'conversation', id: 'thread-a', model: null }, { type: 'user_message', id: 'm1', text: 'one' }]);
    const chat = await codexChatResumer(opener)('chat-1', () => {}, { conversationId: 'thread-a', model: null, lines });
    expect(await chat.holdsMessage!('handed-1')).toBe(true);
    expect(await chat.holdsMessage!('handed-2')).toBe(false);
    expect(asked).toEqual([['thread-a', 'handed-1'], ['thread-a', 'handed-2']]);
    await expect(codexChatFactory(opener)('chat-2', () => {}, { model: null }).holdsMessage!('handed-1')).rejects.toThrow('Codex could not be asked');
  });

  it('refuses to go back to after a message without an id that was not read mid-reply', async () => {
    const saved: ChatEvent[] = [
      { type: 'conversation', id: 'thread-a', model: null },
      { type: 'user_message', id: 'm1', text: 'one' },
      { type: 'user_message', text: 'two' },
      { type: 'user_message', id: 'm3', text: 'three' },
    ];
    const { chat, forks } = await continued(saved, [{ id: 'turn-1', text: 'one' }, { id: 'turn-2', text: 'two' }, { id: 'turn-3', text: 'three' }]);
    await expect(chat.rewind!('m3', 'p1')).rejects.toThrow('Codex could not go back to that message. The chat is as it was.');
    expect(forks).toEqual([]);
  });

  it('does not count a fork when the original no longer holds its latest turn: the fork closes and names no conversation', async () => {
    const saved: ChatEvent[] = [
      { type: 'conversation', id: 'thread-a', model: null },
      { type: 'user_message', id: 'm1', text: 'one' },
      { type: 'user_message', id: 'm2', text: 'two' },
    ];
    const events: ChatEvent[] = [];
    const fork = new FakeCodexChat();
    const resumed = new FakeCodexChat();
    const chat = await codexChatResumer({
      start: async () => {
        throw new Error('not in this test');
      },
      resume: async () => ({ chat: resumed, turns: [{ id: 'turn-2', text: 'two' }, { id: 'turn-1', text: 'one' }] }),
      fork: async ({ onEvent }) => {
        onEvent({ type: 'conversation', id: 'thread-b', model: null });
        return { chat: fork, turns: [] };
      },
      listTurns: async () => [{ id: 'turn-1', text: 'one' }],
    })('chat-1', (e) => events.push(e), { conversationId: 'thread-a', model: null, lines: chatLines(saved) });
    await expect(chat.rewind!('m2', 'p1')).rejects.toThrow('Codex could not go back to that message. The chat is as it was.');
    expect(fork.closed).toBe(1);
    expect(events).toEqual([]);
  });

  it('lets go of its thread while idle, and resumes the same thread with the next message', async () => {
    const started = new FakeCodexChat();
    const resumed = new FakeCodexChat();
    const resumedOn: string[] = [];
    let onEvent: (e: ChatEvent) => void = () => {};
    const chat = codexChatFactory({
      start: async (options) => {
        onEvent = options.onEvent;
        return started;
      },
      resume: async (options) => {
        resumedOn.push(options.threadId);
        return { chat: resumed, turns: [] };
      },
      fork: async () => {
        throw new Error('not in this test');
      },
      listTurns: async () => [],
    })('chat-1', () => {}, { model: null });
    await chat.send('one');
    onEvent({ type: 'conversation', id: 'thread-1', model: null });
    started.running = true;
    chat.suspend!();
    expect(started.closed).toBe(0);
    started.running = false;
    chat.suspend!();
    expect(started.closed).toBe(1);
    await chat.send('two');
    expect(resumedOn).toEqual(['thread-1']);
    expect(resumed.sent).toEqual(['two']);
  });
});
