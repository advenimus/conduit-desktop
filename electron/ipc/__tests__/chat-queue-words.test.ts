// @vitest-environment node
// What a vault hides in a message is hidden in everything kept or sent to a phone, whenever the vault
// that knows it locks: the lock is tried after every single step of each way words come in.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { app, CHAT, removeFolders, VIEWER } = await import('./chat-queue-saved-world.js');
const { settle } = await import('./chat-queue-world.js');
const { createRemoteChats } = await import('../remote-chats.js');
const { CHAT_IDLE_STOP_MS } = await import('../../services/chats/chat-host.js');
type App = ReturnType<typeof app>;

/** The word the open vault hides. */
const VAULTED = 'nightingale';
const WORDS = `Log in with ${VAULTED}`;
const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };

const phoneOf = (a: App) =>
  createRemoteChats({
    chat: { ...a.deps, fullAutoAllowed: () => true, rememberApprovalMode: () => {} },
    questions: () => [],
    answer: () => 'accepted',
    callKey: Buffer.alloc(32, 3),
    hostName: () => 'Desk',
    openVaults: () => [],
    onSaved: a.onSaved,
    sessionPictures: { owned: () => [], openName: () => null, take: async () => null },
    hostState: () => ({ needsUnlock: false, lockedVaults: [] }),
  });

const CHATS = {
  'a new chat': async () => {
    const a = app();
    a.host.start('claude');
    return a;
  },
  'a free chat': async () => {
    const a = app();
    (await a.replying()).end();
    return a;
  },
  'a chat with a reply running': async () => {
    const a = app();
    await a.replying();
    return a;
  },
  'a quiet chat': async () => {
    const a = app({ goesQuiet: true });
    (await a.replying()).end();
    await a.written();
    vi.advanceTimersByTime(CHAT_IDLE_STOP_MS);
    expect(a.provider().suspended).toBe(1);
    return a;
  },
  'a closed chat': async () => {
    const a = app();
    (await a.replying()).end();
    await a.written();
    return a.restart();
  },
  'a paused chat': async () => {
    const a = app();
    await a.replying();
    await a.written();
    return a.restart();
  },
};

const WAYS = {
  'a message from the window': (a: App) => a.says(WORDS),
  'Send now from the window': (a: App) => a.ask('chat_send_now', { text: WORDS }),
  'Continue with words': (a: App) => a.ask('chat_continue', { text: WORDS }),
  "a phone's message": (a: App) => phoneOf(a).submit(CHAT, WORDS),
  "an older phone's message": (a: App) => phoneOf(a).send(CHAT, WORDS),
  "a scheduled chat's instructions": (a: App) => a.host.send(CHAT, a.host.typed(WORDS)),
};

const LOCKS = [() => {}, (a: App) => void a.host.pause(CHAT, LOCK)];

/** Everything kept or sent to a phone when the vault locks after so many steps; `over`: all had happened before it did. */
async function lockedAfter(steps: number, open: () => Promise<App>, send: (a: App) => Promise<unknown>, lock: (a: App) => void) {
  const a = await open();
  await a.written();
  a.scrub.fn = () => (text) => text.split(VAULTED).join('[hidden]');
  const phoneGot: unknown[] = [];
  a.onSaved((chatId, event) => void phoneGot.push([chatId, event]));
  let over = false;
  const sent = send(a).catch(() => {}).then(() => (over = true));
  for (let i = 0; i < steps; i += 1) await Promise.resolve();
  const wasOver = over;
  a.scrub.fn = () => null;
  lock(a);
  await sent;
  await settle();
  // What waited goes out now, long after the lock.
  if (a.provider()?.running) a.provider().end();
  await settle();
  await a.written();
  const record = (await a.saved.read(CHAT, VIEWER))?.events ?? [];
  const afterRestart = await a.restart().waiting().catch(() => null);
  return { over: wasOver, kept: JSON.stringify([record, phoneGot, a.host.queue.safeList(CHAT), afterRestart]) };
}

async function sweep(open: () => Promise<App>, send: (a: App) => Promise<unknown>, lock: (a: App) => void): Promise<void> {
  for (let steps = 0, over = false; !over; steps += 1) {
    expect(steps).toBeLessThan(300);
    const result = await lockedAfter(steps, open, send, lock);
    expect(result.kept, `locked after ${steps} steps`).not.toContain(VAULTED);
    over = result.over;
  }
}

describe('a word the vault hides, in a message', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => {
    vi.useRealTimers();
    removeFolders();
  });

  it.each(Object.keys(CHATS).flatMap((chat) => Object.keys(WAYS).map((way) => [way, chat] as const)))('stays hidden whenever the vault locks: %s, to %s', async (way, chat) => {
    for (const lock of LOCKS) await sweep(CHATS[chat as keyof typeof CHATS], WAYS[way as keyof typeof WAYS], lock);
  });

  it('stays hidden whenever the vault locks: the first message of a chat a phone starts', async () => {
    await sweep(async () => app(), (a) => phoneOf(a).start({ provider: 'claude' }, WORDS), () => {});
  });
});
