// @vitest-environment node
// Whatever closes chats (another account, a vault lock, an archive, a delete) or stops one while a
// saved chat is on its way to open: at every wait of the opening, nothing opens, nothing is sent, and
// what the user wrote is still theirs, held.
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { app, CHAT, removeFolders, VIEWER } = await import('./chat-queue-saved-world.js');
const { deferred, settle } = await import('./chat-queue-world.js');
const { continueChat, markChat, submitOrContinue } = await import('../chats.js');

type App = ReturnType<typeof app>;
const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };

afterEach(() => {
  vi.restoreAllMocks();
  removeFolders();
});

/** A saved chat of A's with "Restart the server" held and one nobody knows was read, not open here. */
async function closedChat() {
  const before = app();
  const claude = await before.replying('Check the backups');
  await before.says('Was it read?');
  claude.beginHandover()!.unsure();
  await before.says('Restart the server');
  await before.ask('chat_interrupt');
  before.host.closeAll();
  await before.written();
  return before;
}

/** The waits of an opening, each held by hand: `reached` once it is there, `go` lets it on. */
const WAITS = {
  'the saved chat is read': (a: App) => holdFirst(a.saved, 'read'),
  'its waiting messages are read': (a: App) => holdFirst(a.host.queue, 'load', true),
  'its provider starts': (a: App) => holdFirst(a.opener, 'open'),
  'the provider looks for a message': (a: App) => holdFirst(a.opener, 'lookUp'),
} as const;

function holdFirst<T extends object>(target: T, name: keyof T & string, last = false) {
  const gate = deferred();
  const reached = deferred();
  const real = (target[name] as (...args: unknown[]) => Promise<unknown>).bind(target);
  vi.spyOn(target as Record<string, (...args: unknown[]) => Promise<unknown>>, name).mockImplementation(async (...args: unknown[]) => {
    // A wait is held once its own work is done, which is the last moment before what follows it.
    const result = last ? undefined : await real(...args);
    reached.resolve();
    await gate.promise;
    return last ? real(...args) : result;
  });
  return { reached: reached.promise, go: gate.resolve };
}

const ACTS = {
  'Continue with words': (a: App) => a.ask('chat_continue', { text: 'Go on' }),
  'Continue alone': (a: App) => a.ask('chat_continue'),
  'Send now': async (a: App) => a.ask('chat_send_now', { id: heldId(a) }),
  "a phone's message": (a: App) => submitOrContinue(a.deps, { chatId: CHAT, text: 'Go on' }),
  "an older phone's message": (a: App) => continueChat(a.deps, { chatId: CHAT, text: 'Go on' }),
} as const;

const ids = new WeakMap<App, string>();
const heldId = (a: App) => ids.get(a)!;

const cases = Object.keys(WAITS).flatMap((wait) => Object.keys(ACTS).map((act) => [act, wait] as const));

async function opening(act: keyof typeof ACTS, wait: keyof typeof WAITS) {
  const before = await closedChat();
  const id = before.host.queue.list(CHAT).messages.find((m) => m.text === 'Restart the server')!.id;
  const a = before.restart();
  ids.set(a, id);
  const { reached, go } = WAITS[wait](a);
  const asked = ACTS[act](a).then(
    () => 'opened',
    (err: Error) => err.message,
  );
  await reached;
  return { a, asked, go };
}

const listAsA = async (a: App) => {
  vi.restoreAllMocks();
  a.viewer.id = VIEWER;
  return a.list();
};

/** Nothing opened or ran, and the held messages are as they were. */
async function untouched(a: App) {
  await settle();
  await a.written();
  expect(a.providers.flatMap((p) => p.sent)).toEqual([]);
  expect(a.providers.every((p) => p.closed)).toBe(true);
  expect(a.host.isOpen(CHAT)).toBe(false);
  expect(a.host.isRunning(CHAT)).toBe(false);
  expect(await listAsA(a)).toEqual({ held: true, messages: [['Was it read?', 'unsure'], ['Restart the server', 'waiting']] });
}

describe('a saved chat on its way to open', () => {
  it.each(cases)('stays closed when its account signs out and another signs in: %s, while %s', async (act, wait) => {
    const { a, asked, go } = await opening(act as keyof typeof ACTS, wait as keyof typeof WAITS);
    a.viewer.id = 'user-2';
    a.host.closeAll();
    go();
    expect(await asked).toMatch(/^This chat was (closed|not found)\.$/);
    await untouched(a);
  });

  it.each(Object.keys(WAITS))('is among the chats a vault lock looks at, for the sessions it still owns, while %s', async (wait) => {
    const { a, asked, go } = await opening('Continue alone', wait as keyof typeof WAITS);
    expect(a.host.openChats()).toEqual([CHAT]);
    go();
    await asked;
  });

  const CLOSERS = {
    'a vault lock pauses it': (a: App) => a.host.pause(CHAT, LOCK),
    'the user archives it': (a: App) => markChat(a.deps, { chatId: CHAT, archived: true }),
  } as const;

  it.each(
    Object.keys(CLOSERS).flatMap((closer) => cases.filter(([act]) => act !== 'Continue alone').map(([act, wait]) => [closer, act, wait] as const)),
  )('stays closed when %s: %s, while %s', async (closer, act, wait) => {
    const { a, asked, go } = await opening(act as keyof typeof ACTS, wait as keyof typeof WAITS);
    await CLOSERS[closer as keyof typeof CLOSERS](a);
    go();
    expect(await asked).toMatch(/^(This chat was closed\.|Paused because Work is locked\. Unlock it, then continue the chat\.)$/);
    await untouched(a);
  });

  it.each(cases)('stays gone when the user deletes it: %s, while %s', async (act, wait) => {
    const { a, asked, go } = await opening(act as keyof typeof ACTS, wait as keyof typeof WAITS);
    await a.ask('chat_delete');
    go();
    expect(await asked).toMatch(/^This chat was (closed|not found)\.$/);
    await settle();
    await a.written();
    expect(a.providers.flatMap((p) => p.sent)).toEqual([]);
    expect(a.host.isOpen(CHAT)).toBe(false);
    expect(a.host.queue.list(CHAT).messages).toEqual([]);
    expect(fs.readdirSync(a.dir)).toEqual(['chats.key']);
  });

  it.each(cases)('sends nothing once the user stops it, and keeps the words: %s, while %s', async (act, wait) => {
    const { a, asked, go } = await opening(act as keyof typeof ACTS, wait as keyof typeof WAITS);
    const stopped = a.ask('chat_interrupt');
    go();
    await stopped;
    const answer = await asked;
    await settle();
    expect(a.providers.flatMap((p) => p.sent)).toEqual([]);
    expect(a.host.isRunning(CHAT)).toBe(false);
    // An older phone shows no list, so its words stay in its box.
    if (act === "an older phone's message") expect(answer).toBe('The chat was stopped before the message was sent.');
    const typed = act === 'Continue with words' || act === "a phone's message" ? [['Go on', 'waiting']] : [];
    expect(await a.list()).toEqual({ held: true, messages: [['Was it read?', 'unsure'], ['Restart the server', 'waiting'], ...typed] });
  });

  it.each(Object.keys(WAITS))('takes a message written meanwhile, whole and after what was there, while %s', async (wait) => {
    const { a, asked, go } = await opening('Continue alone', wait as keyof typeof WAITS);
    const written = a.says('Also web-05');
    go();
    expect(await written).toEqual({ outcome: 'waiting' });
    await asked;
    await settle();
    expect(a.provider().sent.join()).toContain('Restart the server\n\nAlso web-05');
    expect((await a.list()).messages).toEqual([['Was it read?', 'unsure']]);
  });

  it('is refused a message written meanwhile when its account signed out', async () => {
    const { a, asked, go } = await opening('Continue alone', 'its waiting messages are read');
    const written = a.says('Also web-05').then(() => 'sent', (err: Error) => err.message);
    a.viewer.id = 'user-2';
    a.host.closeAll();
    go();
    expect(await written).toBe('This chat was closed.');
    await asked;
    await untouched(a);
  });
});

describe('taking, removing and reading what waits as the account changes', () => {
  it.each(['chat_queue_list', 'chat_queue_take', 'chat_queue_remove', 'chat_send_now'])('refuses the new account and leaves the message: %s', async (act) => {
    const before = await closedChat();
    const a = before.restart();
    const id = before.host.queue.list(CHAT).messages.find((m) => m.text === 'Restart the server')!.id;
    const { reached, go } = holdFirst(a.host.queue, 'load', true);
    const asked = a.ask(act, { id }).then(() => 'done', (err: Error) => err.message);
    await reached;
    a.viewer.id = 'user-2';
    a.host.closeAll();
    go();
    expect(await asked).toBe(act === 'chat_send_now' ? 'This chat was closed.' : 'This chat was not found.');
    await untouched(a);
  });
});
