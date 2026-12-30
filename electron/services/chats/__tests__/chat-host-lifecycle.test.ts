// @vitest-environment node
// A chat's life in the host: a chat whose provider ended closes, so Continue opens it again; a chat
// quiet past the idle time holds little here but stays open, and its next message or change opens
// it again from its saved record. One that cannot open again stays quiet, so the next try opens it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_IDLE_STOP_MS, ChatHost, type ChatHostOptions, type ProviderChat, type ProviderChatResume } from '../chat-host.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';
import { ChatApprovals } from '../chat-approvals.js';
import { ChatReaches } from '../chat-reach.js';
import { ALL_OPEN_VAULTS, type VaultReach } from '../vault-reach.js';
import type { ChatContext } from '../chat-context.js';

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
  async setEffort() {}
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
  const rules = new ChatApprovals(() => true);
  const reaches = new ChatReaches();
  let reading: Promise<void> = Promise.resolve();
  let resuming: Promise<void> = Promise.resolve();
  let resumeError: Error | null = null;
  const saved = (chatId: string) => published.filter((p) => p.chatId === chatId).map((p) => p.event).filter(isSavedEvent);
  const options: ChatHostOptions = {
    now: () => 0,
    closeSessions: async () => {},
    ended: (chatId) => ended.push(chatId),
    reaches,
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
        await resuming;
        if (resumeError) throw resumeError;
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
  const holdResumes = () => {
    let release = () => {};
    resuming = new Promise<void>((resolve) => (release = resolve));
    return () => release();
  };
  const failResumes = (err: Error | null) => {
    resumeError = err;
  };
  return { h, made, resumed, published, ended, reads, rules, reaches, holdReads, holdResumes, failResumes };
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
  await t.h.send(chatId, t.h.typed('Check the backups'));
  t.made[0].finishTurn();
  return chatId;
}

describe('a chat whose provider ended', () => {
  it('still receives the exit of a Claude process during shutdown', async () => {
    const t = setUp();
    const chatId = await replied(t);
    t.h.closeAll();
    t.made[0].emit({ type: 'ended' });
    expect(t.published.at(-1)).toEqual({ chatId, event: { type: 'ended' } });
  });

  it.each([0, CHAT_IDLE_STOP_MS])('archiving tells the window the chat ended exactly once after %i ms idle', async (idle) => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(idle);
    t.h.close(chatId, 'archive');
    expect(t.h.isOpen(chatId)).toBe(false);
    expect(t.published.at(-1)).toEqual({ chatId, event: { type: 'ended' } });
    t.made[0].emit({ type: 'ended' });
    expect(t.published.filter(({ event }) => event.type === 'ended')).toHaveLength(1);
  });

  it('closes here, so a phone can Continue it and a message continues it, as at the desktop', async () => {
    const t = setUp();
    const chatId = await replied(t);
    t.made[0].emit({ type: 'ended', message: 'Claude stopped working on this chat' });
    expect(t.h.isOpen(chatId)).toBe(false);
    expect(t.ended).toEqual([chatId]);
    expect(t.made[0].closed).toBe(true);

    await t.h.resume(chatId, 'claude', POINT, t.published.map((p) => p.event).filter(isSavedEvent), 'Go on');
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
    await t.h.resume(chatId, 'claude', POINT, t.published.map((p) => p.event).filter(isSavedEvent));
    t.made[0].emit({ type: 'ended' });
    expect(t.h.isOpen(chatId)).toBe(true);
    await t.h.send(chatId, t.h.typed('Still here'));
    expect(t.resumed[0].sent).toEqual(['Still here']);
  });
});

describe('a question taken down after its chat closed', () => {
  const takenDown: ChatEvent = { type: 'question_taken_down', id: 't1', reason: 'chat_closed' };

  it('is left out once the provider ended, so the chat does not read as working after a restart', async () => {
    const t = setUp();
    await replied(t);
    t.made[0].emit({ type: 'ended', message: 'Claude stopped working on this chat' });
    t.made[0].emit(takenDown);
    expect(t.published.at(-1)?.event.type).toBe('ended');
  });

  it('never reaches the chat that has since opened under the same id', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await t.h.resume(chatId, 'claude', POINT, t.published.map((p) => p.event).filter(isSavedEvent));
    t.made[0].emit(takenDown);
    expect(t.published.map((p) => p.event)).not.toContainEqual(takenDown);
  });

  it('is left out of an archived chat', async () => {
    const t = setUp();
    t.h.close(await replied(t), 'archive');
    t.made[0].emit(takenDown);
    expect(t.published.at(-1)?.event).toEqual({ type: 'ended' });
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
    await t.h.send(chatId, t.h.typed('And the logs'));
    expect(t.reads).toEqual([chatId]);
    expect(t.resumed).toHaveLength(1);
    expect(t.resumed[0].sent).toEqual(['And the logs']);
    expect(t.h.isRunning(chatId)).toBe(true);
    expect(await t.h.rewindPlan(chatId, 'm-1')).toMatchObject({ text: 'Check the backups', messages: 2 });
  });

  it('opens again for a change of model or mode, and the mode it had stays', async () => {
    const t = setUp();
    const chatId = t.h.start('claude', { approvalMode: 'full_auto' });
    await t.h.send(chatId, t.h.typed('Check the backups'));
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
    const sent = t.h.send(chatId, t.h.typed('And the logs'));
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
    await t.h.send(chatId, t.h.typed('And the logs'));
    t.resumed[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.resumed[0].suspended).toBe(1);
    await t.h.send(chatId, t.h.typed('And the disks'));
    expect(t.resumed).toHaveLength(2);
    expect(t.reads).toEqual([chatId, chatId]);
  });

  it('closes at once, and one closed while it opens again stays closed', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    t.h.close(chatId);
    expect(t.h.isOpen(chatId)).toBe(false);
    await expect(t.h.send(chatId, t.h.typed('Hello'))).rejects.toThrow('This chat is not open.');
    expect(t.reads).toEqual([]);

    const u = setUp();
    const other = await replied(u);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    const release = u.holdReads();
    const sent = u.h.send(other, u.h.typed('Hello'));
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

  it('keeps what it can reach and its memory choice while quiet, and lets go of its reach once closed or paused', async () => {
    const reach: VaultReach = { kind: 'chosen', vaults: [{ id: 'v-work', name: 'Work' }] };
    const quietChat = async (t: ReturnType<typeof setUp>) => {
      const chatId = t.h.start('claude', { reach, memoryOff: true });
      await t.h.send(chatId, t.h.typed('Check the backups'));
      t.made[0].finishTurn();
      await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
      return chatId;
    };
    const t = setUp();
    const chatId = await quietChat(t);
    expect(t.reaches.of(chatId)).toEqual(reach);
    expect(t.h.isMemoryOff(chatId)).toBe(true);
    t.h.close(chatId);
    expect(t.reaches.of(chatId)).toBeNull();

    const u = setUp();
    const other = await quietChat(u);
    u.h.pause(other, { vault: { id: 'v-work', name: 'Work', kind: 'personal', path: null }, cause: 'locked', closed: [] });
    expect(u.reaches.of(other)).toBeNull();
  });

  it('still names the memory card it shows while quiet', async () => {
    const t = setUp();
    const chatId = await replied(t);
    t.h.note(chatId, { type: 'memory_home_offered', id: 'offer-1' });
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.h.memoryOffer(chatId)).toEqual({ id: 'offer-1', status: 'open' });
  });

  it('stays as it is when its record names no conversation to open it again on', async () => {
    const t = setUp();
    const chatId = t.h.start('claude');
    t.made[0].names = false;
    await t.h.send(chatId, t.h.typed('Check the backups'));
    t.made[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.made[0].suspended).toBe(1);
    expect(t.ended).toEqual([]);
    await t.h.send(chatId, t.h.typed('And the logs'));
    expect(t.made[0].sent).toEqual(['Check the backups', 'And the logs']);
    expect(t.reads).toEqual([]);
  });

  it('keeps everything here when the host cannot read saved chats', async () => {
    const t = setUp({ reopen: false });
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    expect(t.made[0].suspended).toBe(1);
    expect(t.ended).toEqual([]);
    await t.h.send(chatId, t.h.typed('And the logs'));
    expect(t.made[0].sent).toEqual(['Check the backups', 'And the logs']);
  });
});

describe('a quiet chat that cannot open again', () => {
  const SIGNED_OUT = 'Codex is signed out. Sign in to Codex, then try again.';
  const tries: [string, (h: ChatHost, chatId: string) => Promise<unknown>][] = [
    ['a message', (h, chatId) => h.send(chatId, h.typed('And the logs'))],
    ['a model change', (h, chatId) => h.setModel(chatId, 'opus')],
    ['an effort change', (h, chatId) => h.setEffort(chatId, 'high')],
    ['a mode change', (h, chatId) => h.setApprovalMode(chatId, 'full_auto')],
    ['a reach change', (h, chatId) => h.setReach(chatId, ALL_OPEN_VAULTS)],
    ['a rewind', (h, chatId) => h.rewind(chatId, 'm-1', { closeSessions: false })],
    ['the rewind confirm', (h, chatId) => h.rewindPlan(chatId, 'm-1')],
    ['a switch back', (h, chatId) => h.switchBack(chatId, 'part-1')],
  ];

  it.each(tries)('stays open and quiet when %s cannot open it, gives the reason each time, and opens on the next try once it can', async (_what, act) => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    t.failResumes(new Error(SIGNED_OUT));
    await expect(act(t.h, chatId)).rejects.toThrow(SIGNED_OUT);
    await expect(act(t.h, chatId)).rejects.toThrow(SIGNED_OUT);
    expect(t.h.isOpen(chatId)).toBe(true);
    expect(t.h.openChats()).toEqual([chatId]);
    expect(t.h.providerOf(chatId)).toBe('claude');
    expect(t.published.map((p) => p.event.type)).not.toContain('ended');

    t.failResumes(null);
    await t.h.send(chatId, t.h.typed('And the logs'));
    expect(t.resumed).toHaveLength(1);
    expect(t.resumed[0].sent).toEqual(['And the logs']);
    expect(t.reads).toEqual([chatId, chatId, chatId]);
  });

  it('keeps what it can reach while it fails to open', async () => {
    const t = setUp();
    const reach: VaultReach = { kind: 'chosen', vaults: [{ id: 'v-work', name: 'Work' }] };
    const chatId = t.h.start('claude', { reach });
    await t.h.send(chatId, t.h.typed('Check the backups'));
    t.made[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    t.failResumes(new Error(SIGNED_OUT));
    await expect(t.h.send(chatId, t.h.typed('And the logs'))).rejects.toThrow(SIGNED_OUT);
    expect(t.reaches.of(chatId)).toEqual(reach);
  });

  it('stays closed when it is closed while it fails to open', async () => {
    const t = setUp();
    const chatId = await replied(t);
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    t.failResumes(new Error(SIGNED_OUT));
    const release = t.holdResumes();
    const sent = t.h.send(chatId, t.h.typed('And the logs'));
    await vi.advanceTimersByTimeAsync(0);
    t.h.close(chatId);
    release();
    await expect(sent).rejects.toThrow(SIGNED_OUT);
    expect(t.h.isOpen(chatId)).toBe(false);
    expect(t.h.openChats()).toEqual([]);
    expect(t.reaches.of(chatId)).toBeNull();
  });
});

describe('a quiet chat about an asset', () => {
  const ASSET: ChatContext = { kind: 'asset', asset: { id: 'e-1', name: 'web-01', type: 'ssh' }, vault: { id: 'v-1', name: 'Personal' } };

  it('tells the agent the asset again after a rewind to before its first message', async () => {
    const t = setUp();
    const chatId = t.h.start('claude', { context: ASSET });
    await t.h.send(chatId, t.h.typed('Check the backups'));
    t.made[0].finishTurn();
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await t.h.rewind(chatId, 'm-1', { closeSessions: false });
    await t.h.send(chatId, t.h.typed('Check the disks'));
    expect(t.resumed[0].sent[0]).toContain('web-01');
    expect(t.resumed[0].sent[0]).toMatch(/Check the disks$/);
  });

  it('still tells it when the rewind came before the chat went quiet', async () => {
    const t = setUp();
    const chatId = t.h.start('claude', { context: ASSET });
    await t.h.send(chatId, t.h.typed('Check the backups'));
    t.made[0].finishTurn();
    // A provider that names the conversation it went back on, as Codex does.
    t.made[0].rewind = async () => t.made[0].emit({ type: 'conversation', id: 'session-2', model: null });
    await t.h.rewind(chatId, 'm-1', { closeSessions: false });
    await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
    await t.h.send(chatId, t.h.typed('Check the disks'));
    expect(t.resumed[0].sent[0]).toContain('web-01');
  });
});
