// @vitest-environment node
// A vault lock pauses the chats that use the vault: the chat records why and stops. Continue opens it
// again on its saved conversation and tells the agent the vault locked, which of its sessions closed
// and whether the vault is open again. Nothing waiting is asked again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatHost, type ChatHostOptions, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';

class FakeChat implements ProviderChat {
  sent: Array<[string, string | undefined]> = [];
  running = false;
  closed = false;
  /** The question it waits on; like a real provider it takes it down just after it closes, then ends. */
  asking: string | null = null;
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string, ownWords?: string) {
    this.sent.push([text, ownWords]);
    this.running = true;
    this.emit({ type: 'user_message', text });
  }
  async interrupt() {}
  close() {
    this.closed = true;
    this.running = false;
    const id = this.asking;
    if (id === null) return;
    queueMicrotask(() => {
      this.emit({ type: 'question_taken_down', id, reason: 'chat_closed' });
      this.emit({ type: 'ended' });
    });
  }
}

const WORK = { id: 'lin-work', name: 'Work', kind: 'personal' as const, path: '/vaults/Work.conduit' };
const POINT = { conversationId: 'session-1', model: null };

function setUp(openVaults: string[] = []) {
  const published: ChatEventEnvelope[] = [];
  const chats: FakeChat[] = [];
  const askAgain = vi.fn(async () => null);
  const options: ChatHostOptions = { now: () => 0, closeSessions: async () => {}, askAgain, isVaultOpen: (id) => openVaults.includes(id) };
  const factory = (_chatId: string, emit: (e: ChatEvent) => void) => {
    const chat = new FakeChat(emit);
    chats.push(chat);
    return chat;
  };
  const resumer = async (_chatId: string, emit: (e: ChatEvent) => void) => factory(_chatId, emit);
  const h = new ChatHost({ claude: factory }, (e) => published.push(e), () => 'chat-1', () => {}, { claude: resumer }, options);
  return { h, chats, published, askAgain };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('pausing a chat because a vault it uses locked', () => {
  it('records why, stops the chat and its provider, and leaves it closed here', async () => {
    const { h, chats, published } = setUp();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('Patch the domain controller'));
    expect(h.isWorking(chatId)).toBe(true);
    expect(h.openChats()).toEqual([chatId]);

    const paused = h.pause(chatId, { vault: WORK, cause: 'locked', closed: [{ id: 's1', name: 'hd-dc01' }] });

    expect(paused).toBe(true);
    expect(published.at(-1)).toEqual({ chatId, event: { type: 'paused', reason: 'vault_locked', vault: WORK, cause: 'locked', closed: [{ id: 's1', name: 'hd-dc01' }] } });
    expect(chats[0].closed).toBe(true);
    expect(h.isOpen(chatId)).toBe(false);
    expect(h.openChats()).toEqual([]);
    expect(h.isWorking(chatId)).toBe(false);
  });

  it('records that the question it was waiting on went away', async () => {
    const { h, chats, published } = setUp();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('Patch the domain controller'));
    chats[0].asking = 't1';
    h.pause(chatId, { vault: WORK, cause: 'locked', closed: [] });
    await settle();
    expect(published.slice(-3).map((p) => p.event)).toEqual([
      { type: 'paused', reason: 'vault_locked', vault: WORK, cause: 'locked', closed: [] },
      { type: 'question_taken_down', id: 't1', reason: 'chat_closed' },
      { type: 'ended' },
    ]);
  });

  it('does nothing for a chat that is not open here', () => {
    const { h, published } = setUp();
    expect(h.pause('elsewhere', { vault: WORK, cause: 'locked', closed: [] })).toBe(false);
    expect(published).toEqual([]);
  });
});

describe('continuing a chat a vault lock paused', () => {
  const SAVED: ChatEvent[] = [
    { type: 'conversation', id: 'session-1', model: null },
    { type: 'user_message', text: 'Patch the domain controller', id: 'm1' },
    { type: 'tool_call', id: 't1', name: 'mcp__conduit__terminal_execute', input: {} },
    { type: 'question', id: 't1', tool: 'terminal_execute', input: {}, kind: 'normal', vault: { id: '/vaults/Work.conduit', name: 'Work' }, detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'hd-dc01', summary: 'reboot' } },
    { type: 'paused', reason: 'vault_locked', vault: WORK, cause: 'locked', closed: [{ id: 's1', name: 'hd-dc01' }] },
    { type: 'question_taken_down', id: 't1', reason: 'chat_closed' },
    { type: 'ended' },
  ];

  it('tells the agent the vault locked and is open again, asks nothing again, and shows Continue with what Conduit told it', async () => {
    const { h, chats, published, askAgain } = setUp(['lin-work']);
    await h.resume('chat-1', 'claude', POINT, SAVED);
    await settle();
    expect(askAgain).not.toHaveBeenCalled();
    const [told, ownWords] = chats[0].sent[0];
    expect(told).toContain('the vault "Work" was locked while you were working');
    expect(told).toContain('hd-dc01 (s1)');
    expect(told).toContain('The vault "Work" is open again.');
    expect(ownWords).toBe('Continue');
    const shown = published.filter((p) => p.event.type === 'user_message').map((p) => p.event);
    expect(shown).toEqual([{ type: 'user_message', text: 'Continue', context: 'Conduit told the agent the vault was locked' }]);
  });

  it('says the vault is still locked when it is, with the user\'s own words after the note', async () => {
    const { h, chats } = setUp([]);
    await h.resume('chat-1', 'claude', POINT, SAVED, 'Do the other servers first.');
    await settle();
    const [told, ownWords] = chats[0].sent[0];
    expect(told).toContain('The vault "Work" is still locked');
    expect(told.endsWith('\n\nDo the other servers first.')).toBe(true);
    expect(ownWords).toBe('Do the other servers first.');
  });
});
