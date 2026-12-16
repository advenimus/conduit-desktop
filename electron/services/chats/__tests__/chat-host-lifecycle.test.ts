// @vitest-environment node
// A chat's life in the host: a chat whose provider ended closes, so Continue opens it again; a chat
// quiet past the idle time holds nothing here but stays open, and its next message or change opens
// it again from its saved record.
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
  /** Names its conversation with its first message, as Claude Code does; false: it never names one. */
  names = true;
  async send(text: string) {
    this.sent.push(text);
    this.running = true;
    if (this.names && this.sent.length === 1) this.emit({ type: 'conversation', id: 'session-1', model: null });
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

describe('a chat quiet past the idle time', () => {
  it('stops its provider and holds nothing here, yet stays open', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.made[0].suspended).toBe(1);
    expect(t.h.isOpen(chatId)).toBe(true);
    expect(t.h.isRunning(chatId)).toBe(false);
    expect(t.h.openChats()).toEqual([chatId]);
    expect(t.h.providerOf(chatId)).toBe('claude');
    expect(t.ended).toEqual([chatId]);
    expect(t.reads).toEqual([]);
  });

  it('opens again from its saved record for its next message, which it takes as usual', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await t.h.send(chatId, 'And the logs');
    expect(t.reads).toEqual([chatId]);
    expect(t.resumed).toHaveLength(1);
    expect(t.resumed[0].sent).toEqual(['And the logs']);
    expect(t.h.isRunning(chatId)).toBe(true);
    expect(await t.h.rewindPlan(chatId, 'm-1')).toMatchObject({ text: 'Check the backups', messages: 2 });
  });

  it('opens again for a change of model or mode, and the mode it had stays', async () => {
    const t = setUp();
    const chatId = t.h.start('claude', { approvalMode: 'full_auto' });
    await t.h.send(chatId, 'Check the backups');
    t.made[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await t.h.setModel(chatId, 'opus');
    expect(t.resumed[0].models).toEqual(['opus']);
    expect(t.rules.modeOf(chatId)).toBe('full_auto');
    await t.h.setApprovalMode(chatId, 'ask');
    expect(t.rules.modeOf(chatId)).toBe('ask');
    expect(t.reads).toEqual([chatId]);
  });

  it('opens once when several ask at the same time', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    const release = t.holdReads();
    const changed = t.h.setModel(chatId, 'opus');
    const sent = t.h.send(chatId, 'And the logs');
    expect(t.h.isOpen(chatId)).toBe(true);
    release();
    await Promise.all([changed, sent]);
    expect(t.reads).toEqual([chatId]);
    expect(t.resumed).toHaveLength(1);
    expect(t.resumed[0].models).toEqual(['opus']);
    expect(t.resumed[0].sent).toEqual(['And the logs']);
  });

  it('goes quiet again after its next reply', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await t.h.send(chatId, 'And the logs');
    t.resumed[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.resumed[0].suspended).toBe(1);
    await t.h.send(chatId, 'And the disks');
    expect(t.resumed).toHaveLength(2);
    expect(t.reads).toEqual([chatId, chatId]);
  });

  it('closes at once, and one closed while it opens again stays closed', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    t.h.close(chatId);
    expect(t.h.isOpen(chatId)).toBe(false);
    await expect(t.h.send(chatId, 'Hello')).rejects.toThrow('This chat is not open.');
    expect(t.reads).toEqual([]);

    const u = setUp();
    const other = await replied(u);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    const release = u.holdReads();
    const sent = u.h.send(other, 'Hello');
    u.h.close(other);
    release();
    await expect(sent).rejects.toThrow('This chat was closed.');
    expect(u.h.isOpen(other)).toBe(false);
    expect(u.resumed).toEqual([]);
  });

  it('pauses on a vault lock without opening again, and waits for Continue', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    const why = { vault: { id: 'v1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [{ id: 's1', name: 'web-01' }] };
    expect(t.h.pause(chatId, why)).toBe(true);
    expect(t.published.at(-1)).toEqual({ chatId, event: { type: 'paused', reason: 'vault_locked', ...why } });
    expect(t.h.isOpen(chatId)).toBe(false);
    expect(t.reads).toEqual([]);
  });

  it('has nothing to stop, so Stop opens nothing', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await t.h.interrupt(chatId);
    expect(t.reads).toEqual([]);
  });

  it('stays as it is when its record names no conversation to open it again on', async () => {
    const t = setUp();
    const chatId = t.h.start('claude');
    t.made[0].names = false;
    await t.h.send(chatId, 'Check the backups');
    t.made[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.made[0].suspended).toBe(1);
    expect(t.ended).toEqual([]);
    await t.h.send(chatId, 'And the logs');
    expect(t.made[0].sent).toEqual(['Check the backups', 'And the logs']);
    expect(t.reads).toEqual([]);
  });

  it('keeps everything here when the host cannot read saved chats', async () => {
    const t = setUp({ reopen: false });
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.made[0].suspended).toBe(1);
    expect(t.ended).toEqual([]);
    await t.h.send(chatId, 'And the logs');
    expect(t.made[0].sent).toEqual(['Check the backups', 'And the logs']);
  });
});
