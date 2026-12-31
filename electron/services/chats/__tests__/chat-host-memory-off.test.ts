// @vitest-environment node
// A chat started with "Don't use memory" loads no memories, tells its agent so with its first message,
// keeps the choice through a rewind and a restart, and says so to every memory tool.
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import type { BlockMemories } from '../../memory/memory-block.js';
import { MEMORY_OFF_LINE } from '../../memory/memory-off.js';

class SendingChat implements ProviderChat {
  running = false;
  sent: string[] = [];
  private n = 0;
  constructor(private readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.emit({ type: 'user_message', id: `msg-${++this.n}`, text });
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
  async rewind() {}
  async switchBack() {}
}

const ONE: BlockMemories = {
  vaults: [{ vault: { id: 'lin-1', name: 'Personal' }, memories: [{ id: 'm1', text: 'I like short answers', about: 'you' }] }],
  count: 1,
  locked: 0,
  unreadable: 0,
  leftOut: 0,
};

function host(memoryOn?: () => boolean) {
  const made: SendingChat[] = [];
  const published: ChatEventEnvelope[] = [];
  const loads: string[] = [];
  let n = 0;
  const h = new ChatHost(
    { claude: (_id, emit) => { const c = new SendingChat(emit); made.push(c); return c; } },
    (e) => published.push(e),
    () => `id-${++n}`,
    () => {},
    { claude: async (_id, emit) => { const c = new SendingChat(emit); made.push(c); return c; } },
    { now: () => 1, closeSessions: async () => {}, memories: (chatId) => (loads.push(chatId), ONE), ...(memoryOn ? { memoryOn } : {}) },
  );
  const events = () => published.map((p) => p.event);
  return { h, made, events, loads };
}

describe('a chat with memory off', () => {
  it('loads no memories and gets only the memory off line with its first message', async () => {
    const { h, made, events, loads } = host();
    await h.send(h.start('claude', { memoryOff: true }), h.typed('hi'));
    expect(loads).toEqual([]);
    expect(made[0].sent[0]).toBe(`${MEMORY_OFF_LINE}\n\nhi`);
    expect(events().some((e) => e.type === 'memories_loaded')).toBe(false);
  });

  it('keeps the user\'s own words in the chat, without the line', async () => {
    const { h, events } = host();
    await h.send(h.start('claude', { memoryOff: true }), h.typed('hi'));
    expect(events().filter((e) => e.type === 'user_message')).toEqual([{ type: 'user_message', id: 'msg-1', text: 'hi' }]);
  });

  it('still loads memories for a chat that did not choose memory off', async () => {
    const { h, made, loads } = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('hi'));
    expect(loads).toEqual([chatId]);
    expect(made[0].sent[0]).toContain('<memories>');
    expect(h.isMemoryOff(chatId)).toBe(false);
  });

  it('puts the line after nothing and before the other context', async () => {
    const { h, made } = host();
    await h.send(h.start('claude', { memoryOff: true, context: { kind: 'scheduled', name: 'Nightly check' } }), h.typed('go'));
    const [first] = made[0].sent;
    expect(first.startsWith(MEMORY_OFF_LINE)).toBe(true);
    expect(first.indexOf('this chat is a run of the scheduled chat')).toBeGreaterThan(MEMORY_OFF_LINE.length);
    expect(first.endsWith('\n\ngo')).toBe(true);
  });

  it('is recorded with the chat\'s first event, so a saved chat holds the choice', async () => {
    const { h, events } = host();
    await h.send(h.start('claude', { memoryOff: true }), h.typed('hi'));
    expect(events()[0]).toEqual({ type: 'memory_off' });
  });

  it('is told again after a rewind to before the first message', async () => {
    const { h, made, loads } = host();
    const chatId = h.start('claude', { memoryOff: true });
    await h.send(chatId, h.typed('one'));
    await h.rewind(chatId, 'msg-1', { closeSessions: false });
    await h.send(chatId, h.typed('again'));
    expect(made[0].sent[1]).toBe(`${MEMORY_OFF_LINE}\n\nagain`);
    expect(loads).toEqual([]);
    expect(h.isMemoryOff(chatId)).toBe(true);
  });

  it('stays off when the saved chat is opened again after a restart, with no line the second time', async () => {
    const { h, made, loads } = host();
    const chatId = 'saved-1';
    const saved: ChatEvent[] = [{ type: 'memory_off' }, { type: 'user_message', text: 'one' }, { type: 'turn_ended', outcome: 'done' }];
    await h.resume(chatId, 'claude', { conversationId: 'c-1', model: null }, saved);
    expect(h.isMemoryOff(chatId)).toBe(true);
    await h.send(chatId, h.typed('two'));
    expect(made[0].sent).toEqual(['two']);
    expect(loads).toEqual([]);
  });

  it('is forgotten once the chat closes', async () => {
    const { h } = host();
    const chatId = h.start('claude', { memoryOff: true });
    h.close(chatId);
    expect(h.isMemoryOff(chatId)).toBe(false);
  });
});

describe('a chat while "Use memory" is off on this computer', () => {
  it('is a chat with memory off: no memories read, only the memory off line, and every memory tool refused', async () => {
    const { h, made, events, loads } = host(() => false);
    const chatId = h.start('claude');
    expect(h.isMemoryOff(chatId)).toBe(true);
    await h.send(chatId, h.typed('hi'));
    expect(loads).toEqual([]);
    expect(made[0].sent[0]).toBe(`${MEMORY_OFF_LINE}\n\nhi`);
    expect(events().some((e) => e.type === 'memories_loaded')).toBe(false);
  });

  it('does not save the switch as the chat\'s own choice: the chat is on again when the switch is', async () => {
    let on = false;
    const { h, events } = host(() => on);
    const chatId = h.start('claude');
    expect(events().some((e) => e.type === 'memory_off')).toBe(false);
    on = true;
    expect(h.isMemoryOff(chatId)).toBe(false);
  });

  it('refuses the tools of a chat opened before the switch went off', async () => {
    let on = true;
    const { h } = host(() => on);
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('hi'));
    on = false;
    expect(h.isMemoryOff(chatId)).toBe(true);
  });

  it('is told the memories again when the switch is on', async () => {
    const { h, made } = host(() => true);
    await h.send(h.start('claude'), h.typed('hi'));
    expect(made[0].sent[0]).toContain('<memories>');
  });
});
