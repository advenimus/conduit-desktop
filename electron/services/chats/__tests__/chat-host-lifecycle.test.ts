// @vitest-environment node
// A chat's life in the host: a chat whose provider ended closes, so Continue opens it again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_IDLE_STOP_MS, ChatHost, type ChatHostOptions, type ProviderChat, type ProviderChatResume } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import { ChatApprovals } from '../chat-approvals.js';

class FakeChat implements ProviderChat {
  sent: string[] = [];
  running = false;
  closed = false;
  suspended = 0;
  models: string[] = [];
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.running = true;
    this.emit({ type: 'user_message', text, id: `m-${this.sent.length}` });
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
  async setModel(model: string) {
    this.models.push(model);
  }
  async rewind() {}
  async switchBack() {}
}

const POINT: ProviderChatResume = { conversationId: 'session-1', model: null };

function setUp({ reopen = true }: { reopen?: boolean } = {}) {
  const published: ChatEventEnvelope[] = [];
  const made: FakeChat[] = [];
  const resumed: FakeChat[] = [];
  const ended: string[] = [];
  const reads: string[] = [];
  const rules = new ChatApprovals();
  let reading: Promise<void> = Promise.resolve();
  const saved = (chatId: string) => published.filter((p) => p.chatId === chatId).map((p) => p.event);
  const options: ChatHostOptions = {
    now: () => 0,
    closeSessions: async () => {},
    ended: (chatId) => ended.push(chatId),
    ...(reopen
      ? {
          reopen: async (chatId: string) => {
            reads.push(chatId);
            await reading;
            return { point: POINT, saved: saved(chatId) };
          },
        }
      : {}),
  };
  const h = new ChatHost(
    {
      claude: (_chatId, emit) => {
        const chat = new FakeChat(emit);
        made.push(chat);
        return chat;
      },
    },
    (envelope) => published.push(envelope),
    () => 'chat-1',
    () => {},
    {
      claude: async (_chatId, emit) => {
        const chat = new FakeChat(emit);
        resumed.push(chat);
        return chat;
      },
    },
    options,
    rules,
  );
  const holdReads = () => {
    let release = () => {};
    reading = new Promise<void>((resolve) => (release = resolve));
    return () => release();
  };
  return { h, made, resumed, published, ended, reads, rules, holdReads };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A chat that took its first message and finished its reply. */
async function replied(t: ReturnType<typeof setUp>): Promise<string> {
  const chatId = t.h.start('claude');
  await t.h.send(chatId, 'Check the backups');
  t.made[0].finishTurn();
  return chatId;
}

describe('a chat whose provider ended', () => {
  it('closes here, so a phone can Continue it and a message continues it, as at the desktop', async () => {
    const t = setUp();
    const chatId = await replied(t);
    t.made[0].emit({ type: 'ended', message: 'Claude stopped working on this chat' });
    expect(t.h.isOpen(chatId)).toBe(false);
    expect(t.ended).toEqual([chatId]);
    expect(t.made[0].closed).toBe(true);

    await t.h.resume(chatId, 'claude', POINT, t.published.map((p) => p.event), 'Go on');
    expect(t.h.isOpen(chatId)).toBe(true);
    expect(t.resumed[0].sent).toEqual(['Go on']);
  });

  it('closes once when its first message could not start it', async () => {
    const t = setUp();
    const chatId = t.h.start('claude');
    expect(t.h.fail(chatId, 'Claude Code is not installed.')).toBe(true);
    expect(t.h.isOpen(chatId)).toBe(false);
    expect(t.ended).toEqual([chatId]);
    expect(t.published.map((p) => p.event)).toContainEqual({ type: 'ended', message: 'Claude Code is not installed.' });
  });

  it('leaves the chat that replaced it open: an end from the provider it closed is only published', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await t.h.resume(chatId, 'claude', POINT, t.published.map((p) => p.event));
    t.made[0].emit({ type: 'ended' });
    expect(t.h.isOpen(chatId)).toBe(true);
    await t.h.send(chatId, 'Still here');
    expect(t.resumed[0].sent).toEqual(['Still here']);
  });
});
