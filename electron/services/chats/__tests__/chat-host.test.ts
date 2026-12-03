// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';

class FakeChat implements ProviderChat {
  sent: string[] = [];
  closed = false;
  running = false;
  interrupted = 0;
  async interrupt() {
    this.interrupted += 1;
  }
  constructor(readonly chatId: string, readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.running = true;
    this.emit({ type: 'user_message', text });
  }
  close() {
    this.closed = true;
    this.emit({ type: 'ended' });
  }
}

function host() {
  const made: FakeChat[] = [];
  const published: ChatEventEnvelope[] = [];
  let n = 0;
  const h = new ChatHost(
    { claude: (chatId, emit) => { const c = new FakeChat(chatId, emit); made.push(c); return c; } },
    (envelope) => published.push(envelope),
    () => `chat-${++n}`,
  );
  return { h, made, published };
}

describe('the chats the host runs', () => {
  it('gives every chat its own provider chat, so two chats never share a process', async () => {
    const { h, made, published } = host();
    const a = h.start('claude');
    const b = h.start('claude');
    await h.send(a, 'to a');
    await h.send(b, 'to b');
    expect(made.map((c) => [c.chatId, c.sent])).toEqual([['chat-1', ['to a']], ['chat-2', ['to b']]]);
    expect(published).toEqual([
      { chatId: 'chat-1', event: { type: 'user_message', text: 'to a' } },
      { chatId: 'chat-2', event: { type: 'user_message', text: 'to b' } },
    ]);
  });

  it('counts the chats with a reply in flight', async () => {
    const { h } = host();
    const a = h.start('claude');
    h.start('claude');
    await h.send(a, 'hi');
    expect(h.runningTurns()).toBe(1);
  });

  it('closes a chat and forgets it; closing all closes every chat', async () => {
    const { h, made } = host();
    const a = h.start('claude');
    h.start('claude');
    h.close(a);
    expect(made[0].closed).toBe(true);
    await expect(h.send(a, 'hi')).rejects.toThrow(/not open/);
    h.closeAll();
    expect(made[1].closed).toBe(true);
  });

  it("stops only the named chat's reply", async () => {
    const { h, made } = host();
    const a = h.start('claude');
    h.start('claude');
    await h.interrupt(a);
    expect(made.map((c) => c.interrupted)).toEqual([1, 0]);
    await expect(h.interrupt('chat-9')).rejects.toThrow(/not open/);
  });

  it('refuses a provider it cannot run', () => {
    const { h } = host();
    expect(() => h.start('codex')).toThrow(/Codex/);
  });

  it('names each new chat before its provider chat can publish anything, and says which chats are open', () => {
    const seen: string[] = [];
    const h = new ChatHost(
      { claude: (chatId, emit) => { emit({ type: 'notice', text: 'at once' }); return new FakeChat(chatId, emit); } },
      ({ chatId, event }) => seen.push(`${chatId} ${event.type}`),
      () => 'chat-1',
      (chatId, provider) => seen.push(`${chatId} started on ${provider}`),
    );
    h.start('claude');
    expect(seen).toEqual(['chat-1 started on claude', 'chat-1 notice']);
    expect(h.isOpen('chat-1')).toBe(true);
    h.close('chat-1');
    expect(h.isOpen('chat-1')).toBe(false);
  });
});
