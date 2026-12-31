// @vitest-environment node
// A chat gets its memories once, at the top of its first message, before any other context.
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import type { BlockMemories } from '../../memory/memory-block.js';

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
  vaults: [{ vault: { id: 'lin-1', name: 'Personal "home"' }, memories: [{ id: 'm1', text: 'I like short answers', about: 'you' }] }],
  count: 1,
  leftOut: 0,
  locked: 0,
  unreadable: 0,
};

function host(memories: (chatId: string) => BlockMemories, memoryOn?: () => boolean) {
  const made: SendingChat[] = [];
  const published: ChatEventEnvelope[] = [];
  let n = 0;
  const h = new ChatHost(
    { claude: (_id, emit) => { const c = new SendingChat(emit); made.push(c); return c; } },
    (e) => published.push(e),
    () => `id-${++n}`,
    () => {},
    { claude: async (_id, emit) => { const c = new SendingChat(emit); made.push(c); return c; } },
    { now: () => 1, closeSessions: async () => {}, memories, memoryOn },
  );
  const events = () => published.map((p) => p.event);
  return { h, made, events };
}

describe("a chat's memories", () => {
  it('reach the provider at the top of the first message, then the other context, then the user\'s words', async () => {
    const { h, made } = host(() => ONE);
    const chatId = h.start('claude', { context: { kind: 'scheduled', name: 'Nightly check' } });
    await h.send(chatId, h.typed('check the backups'));

    const [first] = made[0].sent;
    const memoryAt = first.indexOf('Context from Conduit: memories');
    const contextAt = first.indexOf('this chat is a run of the scheduled chat');
    expect(memoryAt).toBe(0);
    expect(contextAt).toBeGreaterThan(first.indexOf('</memories>'));
    expect(first.endsWith('\n\ncheck the backups')).toBe(true);
  });

  it('quote memory text and vault names as data', async () => {
    const { h, made } = host(() => ONE);
    await h.send(h.start('claude'), h.typed('hi'));
    expect(made[0].sent[0]).toContain('In the vault "Personal \\"home\\"" (vault id lin-1):\n- "I like short answers" (id m1, about the user)');
  });

  it('show the user "1 memory loaded" above their first message, which keeps their own words', async () => {
    const { h, events } = host(() => ONE);
    await h.send(h.start('claude'), h.typed('hi'));
    const shown = events().filter((e) => e.type === 'memories_loaded' || e.type === 'user_message');
    expect(shown).toEqual([{ type: 'memories_loaded', count: 1, locked: 0, unreadable: 0 }, { type: 'user_message', id: 'msg-1', text: 'hi' }]);
  });

  it('tell the agent and the user how many the cap left out, and nothing when none were', async () => {
    const { h, made, events } = host(() => ({ ...ONE, leftOut: 4 }));
    await h.send(h.start('claude'), h.typed('hi'));
    expect(made[0].sent[0]).toContain('\n4 more memories were left out; memory_list finds them.\n\nhi');
    expect(events().find((e) => e.type === 'memories_loaded')).toEqual({ type: 'memories_loaded', count: 1, locked: 0, unreadable: 0, leftOut: 4 });

    const none = host(() => ONE);
    await none.h.send(none.h.start('claude'), none.h.typed('hi'));
    expect(none.made[0].sent[0]).not.toMatch(/left out/);
  });

  it('are loaded once: later messages, and a resumed chat, carry no block', async () => {
    const loads: string[] = [];
    const { h, made } = host((chatId) => (loads.push(chatId), ONE));
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('one'));
    await h.send(chatId, h.typed('two'));
    await h.resume(chatId, 'claude', { conversationId: 'c-1', model: null }, [{ type: 'user_message', text: 'one' }, { type: 'turn_ended', outcome: 'done' }]);
    await h.send(chatId, h.typed('three'));
    expect(loads).toEqual([chatId]);
    expect([made[0].sent[1], made[1].sent[0]]).toEqual(['two', 'three']);
  });

  it('load again with the next message after a rewind to before the first message', async () => {
    const { h, made } = host(() => ONE);
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('one'));
    await h.rewind(chatId, 'msg-1', { closeSessions: false });
    await h.send(chatId, h.typed('again'));
    expect(made[0].sent[1].startsWith('Context from Conduit: memories')).toBe(true);
  });

  it('never stop a chat from starting: unreadable memories give none, and a line saying so', async () => {
    const { h, made, events } = host(() => {
      throw new Error('disk on fire');
    });
    await h.send(h.start('claude'), h.typed('hi'));
    expect(made[0].sent[0]).toMatch(/^Context from Conduit: memories[\s\S]*couldn't be read[\s\S]*\n\nhi$/);
    expect(events().find((e) => e.type === 'memories_loaded')).toEqual({ type: 'memories_loaded', count: 0, locked: 0, unreadable: 0, failed: true });
  });

  it('tell the user a vault could not be read, apart from locked ones', async () => {
    const { h, made, events } = host(() => ({ ...ONE, unreadVaults: 1 }));
    await h.send(h.start('claude'), h.typed('hi'));
    expect(made[0].sent[0]).toContain("Memories from 1 vault couldn't be read, so they aren't loaded.");
    expect(events().find((e) => e.type === 'memories_loaded')).toEqual({ type: 'memories_loaded', count: 1, locked: 0, unreadable: 0, unreadVaults: 1 });
  });

  it('add nothing when there are none', async () => {
    const { h, made, events } = host(() => ({ vaults: [], count: 0, leftOut: 0, locked: 0, unreadable: 0 }));
    await h.send(h.start('claude'), h.typed('hi'));
    expect(made[0].sent[0]).toBe('hi');
    expect(events().some((e) => e.type === 'memories_loaded')).toBe(false);
  });
});

describe('with "Use memory" off in Settings', () => {
  it('a chat loads no memories at all: nothing is read, only the memory off line is added to the first message, no memories line is shown', async () => {
    const loads: string[] = [];
    const { h, made, events } = host((chatId) => (loads.push(chatId), ONE), () => false);
    await h.send(h.start('claude'), h.typed('hi'));
    expect(loads).toEqual([]);
    expect(made[0].sent[0]).toBe('Context from Conduit: memory is off in this chat.\n\nhi');
    expect(events().some((e) => e.type === 'memories_loaded')).toBe(false);
  });

  it('the switch is read when the first message goes out, so the next new chat loads memories again', async () => {
    let on = false;
    const { h, made } = host(() => ONE, () => on);
    await h.send(h.start('claude'), h.typed('off'));
    on = true;
    await h.send(h.start('claude'), h.typed('on'));
    expect([made[0].sent[0], made[1].sent[0].startsWith('Context from Conduit: memories')]).toEqual(['Context from Conduit: memory is off in this chat.\n\noff', true]);
  });
});


describe("a chat's offer to keep memories in a personal vault", () => {
  it('is read back from the events the chat holds, as the card stands', () => {
    const { h } = host(() => ONE);
    const chatId = h.start('claude', {});
    expect(h.memoryOffer(chatId)).toBeNull();

    h.note(chatId, { type: 'memory_home_offered', id: 'o1' });
    expect(h.memoryOffer(chatId)).toEqual({ id: 'o1', status: 'open' });

    h.note(chatId, { type: 'memory_home_answered', id: 'o1', answer: 'declined' });
    expect(h.memoryOffer(chatId)).toEqual({ id: 'o1', status: 'declined' });
  });
});
