// @vitest-environment node
// A vault lock that comes while a quiet chat opens again, through the real chat host and the lock's own
// pause: the lock wins. Whether it comes during the saved read, while the provider starts, or right
// after, the chat ends paused with nothing open on the vault and no agent turn started.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_IDLE_STOP_MS, ChatHost, type ProviderChat, type ProviderChatResume } from '../chat-host.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';
import { ChatReaches } from '../chat-reach.js';
import { ChatVaultActs } from '../chat-vault-acts.js';
import { pauseChatsUsing, type VaultLockPauseDeps } from '../vault-lock-pause.js';
import { MANUAL, type SessionRecord, type SessionVault } from '../../session-record.js';

const WORK: SessionVault = { kind: 'personal', vaultId: 'lin-work' };
const HOME: SessionVault = { kind: 'personal', vaultId: 'lin-home' };
const POINT: ProviderChatResume = { conversationId: 'session-1', model: null };
const LOCKED = 'Paused because Work is locked. Unlock it, then continue the chat.';

class FakeChat implements ProviderChat {
  sent: string[] = [];
  running = false;
  closed = false;
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.sent.push(text);
    this.running = true;
    if (this.sent.length === 1) this.emit({ type: 'conversation', id: 'session-1', model: null });
    this.emit({ type: 'user_message', text, id: `m-${this.sent.length}` });
  }
  async interrupt() {}
  close() {
    this.closed = true;
  }
  suspend() {}
}

function gate() {
  let open = () => {};
  const shut = new Promise<void>((resolve) => (open = resolve));
  return { shut, open: () => open() };
}

function setUp() {
  const published: ChatEventEnvelope[] = [];
  const made: FakeChat[] = [];
  const resumed: FakeChat[] = [];
  const reaches = new ChatReaches();
  let reading: Promise<void> = Promise.resolve();
  let starting: Promise<void> = Promise.resolve();
  const host = new ChatHost(
    {
      claude: (_id, emit) => {
        const chat = new FakeChat(emit);
        made.push(chat);
        return chat;
      },
    },
    (envelope) => published.push(envelope),
    () => 'chat-1',
    () => {},
    {
      claude: async (_id, emit) => {
        await starting;
        const chat = new FakeChat(emit);
        resumed.push(chat);
        return chat;
      },
    },
    {
      now: () => 0,
      closeSessions: async () => {},
      reaches,
      reopen: async (chatId) => {
        await reading;
        return { point: POINT, saved: published.filter((p) => p.chatId === chatId).map((p) => p.event).filter(isSavedEvent) };
      },
    },
  );
  // The chat owns a session on Work, so a lock of Work pauses it even while it is idle.
  const sessions: SessionRecord[] = [
    { session_id: 's1', name: 'web-01', connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 0, origin: { vault: WORK, entryId: null, openedBy: { kind: 'chat', chat: { id: 'chat-1', name: 'chat-1' }, agent: null } } } as SessionRecord,
    { session_id: 's2', name: 'mine', connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 0, origin: { vault: HOME, entryId: null, openedBy: MANUAL } } as SessionRecord,
  ];
  const deps: VaultLockPauseDeps = {
    host,
    reachOf: (id) => reaches.of(id),
    actedIn: (id) => new ChatVaultActs().of(id),
    sessions: () => sessions,
    waiting: () => [],
    vaultOf: (ref) => ({ name: ref.vaultId === 'lin-work' ? 'Work' : 'Home', questionId: ref.vaultId, path: null }),
  };
  const lock = (vaults: SessionVault[] = [WORK]) => pauseChatsUsing(deps, vaults, 'locked');
  const holdReads = () => {
    const g = gate();
    reading = g.shut;
    return g.open;
  };
  const holdStarts = () => {
    const g = gate();
    starting = g.shut;
    return g.open;
  };
  const types = () => published.map((p) => p.event.type);
  return { host, made, resumed, reaches, lock, holdReads, holdStarts, types };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function quiet(t: ReturnType<typeof setUp>): Promise<string> {
  const chatId = t.host.start('claude');
  await t.host.send(chatId, t.host.typed('Check the backups'));
  t.made[0].running = false;
  t.made[0].emit({ type: 'turn_ended', outcome: 'done' });
  await vi.advanceTimersByTimeAsync(CHAT_IDLE_STOP_MS);
  expect(t.host.isRunning(chatId)).toBe(false);
  return chatId;
}

function expectPausedShut(t: ReturnType<typeof setUp>, chatId: string): void {
  expect(t.host.isOpen(chatId)).toBe(false);
  expect(t.host.openChats()).toEqual([]);
  expect(t.reaches.of(chatId)).toBeNull();
  expect(t.types().filter((type) => type === 'paused')).toHaveLength(1);
  expect(t.resumed.flatMap((c) => c.sent)).toEqual([]);
}

describe('a vault lock while a quiet chat opens again', () => {
  it('during the saved read: the chat pauses, never opens, and the message gets why', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    const release = t.holdReads();
    const sent = t.host.send(chatId, t.host.typed('And the logs'));
    expect(t.lock()).toEqual([chatId]);
    release();
    await expect(sent).rejects.toThrow(LOCKED);
    expectPausedShut(t, chatId);
    expect(t.resumed).toEqual([]);
  });

  it('while the provider starts: the provider it started is closed and takes no message', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    const release = t.holdStarts();
    const sent = t.host.send(chatId, t.host.typed('And the logs'));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.host.isOpen(chatId)).toBe(true);
    expect(t.lock()).toEqual([chatId]);
    release();
    await expect(sent).rejects.toThrow(LOCKED);
    expectPausedShut(t, chatId);
    expect(t.resumed.map((c) => c.closed)).toEqual([true]);
  });

  it('right after it opened: the turn that started pauses as a running chat does', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    await t.host.send(chatId, t.host.typed('And the logs'));
    expect(t.lock()).toEqual([chatId]);
    expect(t.host.isOpen(chatId)).toBe(false);
    expect(t.reaches.of(chatId)).toBeNull();
    expect(t.resumed[0].closed).toBe(true);
    expect(t.types().filter((type) => type === 'paused')).toHaveLength(1);
  });

  it('under Lock all and a sign-out, which lock every vault at once, the same', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    const release = t.holdStarts();
    const sent = t.host.send(chatId, t.host.typed('And the logs'));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.lock([WORK, HOME])).toEqual([chatId]);
    release();
    await expect(sent).rejects.toThrow(LOCKED);
    expectPausedShut(t, chatId);
  });

  it('a lock of a vault the chat does not use lets it open and take the message', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    const release = t.holdStarts();
    const sent = t.host.send(chatId, t.host.typed('And the logs'));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.lock([HOME])).toEqual([]);
    release();
    await sent;
    expect(t.resumed[0].sent).toEqual(['And the logs']);
  });

  it('a close while the provider starts leaves it closed, with nothing sent', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    const release = t.holdStarts();
    const sent = t.host.send(chatId, t.host.typed('And the logs'));
    await vi.advanceTimersByTimeAsync(0);
    t.host.close(chatId);
    release();
    await expect(sent).rejects.toThrow('This chat was closed.');
    expect(t.host.isOpen(chatId)).toBe(false);
    expect(t.reaches.of(chatId)).toBeNull();
    expect(t.resumed.map((c) => [c.closed, c.sent])).toEqual([[true, []]]);
  });

  it.each(['read', 'provider'] as const)('is not open from the moment it is paused or closed, while its %s still answers', async (step) => {
    for (const stop of [(t: ReturnType<typeof setUp>) => t.lock(), (t: ReturnType<typeof setUp>, id: string) => t.host.close(id, 'archive')]) {
      const t = setUp();
      const chatId = await quiet(t);
      const release = step === 'read' ? t.holdReads() : t.holdStarts();
      const sent = t.host.send(chatId, t.host.typed('And the logs'));
      await vi.advanceTimersByTimeAsync(0);
      expect(t.host.isOpen(chatId)).toBe(true);
      stop(t, chatId);
      expect(t.host.isOpen(chatId)).toBe(false);
      expect(t.host.openChats()).toEqual([]);
      release();
      await expect(sent).rejects.toThrow();
      expect(t.host.isOpen(chatId)).toBe(false);
    }
  });

  it('does not say a quiet chat that opens again was continued: it never ended', async () => {
    const t = setUp();
    const chatId = await quiet(t);
    await t.host.send(chatId, t.host.typed('And the logs'));
    expect(t.resumed[0].sent).toEqual(['And the logs']);
    expect(t.types()).not.toContain('continued');
  });
});
