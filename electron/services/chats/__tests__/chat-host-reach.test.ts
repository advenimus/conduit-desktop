// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import { ChatReaches } from '../chat-reach.js';
import { ALL_OPEN_VAULTS, type VaultReach } from '../vault-reach.js';

class FakeChat implements ProviderChat {
  running = false;
  closed = false;
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.emit({ type: 'user_message', text });
  }
  async interrupt() {}
  close() {
    this.closed = true;
  }
}

const WORK: VaultReach = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] };
const CLINIC: VaultReach = { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] };

function host() {
  const published: ChatEventEnvelope[] = [];
  const reaches = new ChatReaches();
  const made: FakeChat[] = [];
  let n = 0;
  const factory = (_id: string, emit: (e: ChatEvent) => void) => {
    const chat = new FakeChat(emit);
    made.push(chat);
    return chat;
  };
  const h = new ChatHost(
    { claude: factory, codex: factory },
    (envelope) => published.push(envelope),
    () => `chat-${++n}`,
    () => {},
    { claude: async (_id, emit) => factory(_id, emit) },
    { now: () => 1, closeSessions: async () => {}, reaches },
  );
  const reachEvents = () => published.filter((p) => p.event.type === 'vault_reach');
  return { h, reaches, published, reachEvents, made };
}

describe("a chat's vault reach", () => {
  it('reaches every open vault by default, and records nothing for it', async () => {
    const { h, reaches, reachEvents } = host();
    const chatId = h.start('claude');
    await h.send(chatId, 'hi');
    expect(reaches.of(chatId)).toEqual(ALL_OPEN_VAULTS);
    expect(reachEvents()).toEqual([]);
  });

  it('starts limited to the chosen vaults, recorded with the chat once it says something', async () => {
    const { h, reaches, published } = host();
    const chatId = h.start('claude', { reach: WORK });
    expect(reaches.of(chatId)).toEqual(WORK);
    expect(published).toEqual([]);
    await h.send(chatId, 'hi');
    expect(published).toEqual([
      { chatId, event: { type: 'vault_reach', reach: WORK } },
      { chatId, event: { type: 'user_message', text: 'hi' } },
    ]);
  });

  it('changes at once when the user changes it, and the change is recorded', async () => {
    const { h, reaches, reachEvents } = host();
    const chatId = h.start('claude', { reach: WORK });
    await h.send(chatId, 'hi');
    h.setReach(chatId, CLINIC);
    expect(reaches.of(chatId)).toEqual(CLINIC);
    h.setReach(chatId, ALL_OPEN_VAULTS);
    expect(reaches.of(chatId)).toEqual(ALL_OPEN_VAULTS);
    expect(reachEvents().map((p) => p.event)).toEqual([
      { type: 'vault_reach', reach: WORK },
      { type: 'vault_reach', reach: CLINIC },
      { type: 'vault_reach', reach: ALL_OPEN_VAULTS },
    ]);
  });

  it('records a change made before the chat said anything after the starting reach', async () => {
    const { h, reachEvents } = host();
    const chatId = h.start('claude', { reach: WORK });
    h.setReach(chatId, CLINIC);
    expect(reachEvents()).toEqual([]);
    await h.send(chatId, 'hi');
    expect(reachEvents().map((p) => p.event)).toEqual([
      { type: 'vault_reach', reach: WORK },
      { type: 'vault_reach', reach: CLINIC },
    ]);
  });

  it('is forgotten when the chat closes, and refused for a chat that is not open', () => {
    const { h, reaches } = host();
    const chatId = h.start('claude', { reach: WORK });
    h.close(chatId);
    expect(reaches.of(chatId)).toBeNull();
    expect(() => h.setReach(chatId, CLINIC)).toThrow('This chat is not open.');
    expect(reaches.of(chatId)).toBeNull();
  });

  it('carries on with the reach the saved chat ended with when it continues', async () => {
    const { h, reaches } = host();
    await h.resume('chat-saved', 'claude', { conversationId: 'c-1', model: null }, [{ type: 'vault_reach', reach: CLINIC }]);
    expect(reaches.of('chat-saved')).toEqual(CLINIC);
    await h.resume('chat-saved', 'claude', { conversationId: 'c-1', model: null });
    expect(reaches.of('chat-saved')).toEqual(ALL_OPEN_VAULTS);
  });

  it('gives no reach to a chat that is not open here, even when asked to change it', () => {
    const reaches = new ChatReaches();
    reaches.set('chat-unknown', WORK);
    expect([reaches.of('chat-unknown'), reaches.of(null), reaches.of(undefined)]).toEqual([null, null, null]);
  });

  it('keeps no reach for a chat that failed to continue', async () => {
    const reaches = new ChatReaches();
    const h = new ChatHost({}, () => {}, () => 'x', () => {}, { claude: async () => { throw new Error('no Claude'); } }, { now: () => 1, closeSessions: async () => {}, reaches });
    await expect(h.resume('chat-saved', 'claude', { conversationId: 'c-1', model: null }, [{ type: 'vault_reach', reach: CLINIC }])).rejects.toThrow('no Claude');
    expect(reaches.of('chat-saved')).toBeNull();
  });

  it('records a change of a continued chat', async () => {
    const { h, reachEvents } = host();
    await h.resume('chat-saved', 'claude', { conversationId: 'c-1', model: null }, [{ type: 'vault_reach', reach: CLINIC }]);
    h.setReach('chat-saved', WORK);
    expect(reachEvents()).toEqual([{ chatId: 'chat-saved', event: { type: 'vault_reach', reach: WORK } }]);
  });

  it('refuses to limit a Codex chat, whose requests are not yet tied to it, at start and later', () => {
    const { h, reaches, made } = host();
    expect(() => h.start('codex', { reach: WORK })).toThrow('Codex chats reach every open vault for now.');
    expect(made).toEqual([]);
    const chatId = h.start('codex');
    expect(() => h.setReach(chatId, WORK)).toThrow('Codex chats reach every open vault for now.');
    expect(reaches.of(chatId)).toEqual(ALL_OPEN_VAULTS);
  });
});
