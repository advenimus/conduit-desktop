// @vitest-environment node
// Held messages in a chat that is not open here any more (its provider ended, a vault lock paused
// it): they go only with the user's next words or their own Send now, which open the chat again.
import { describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import type { AskedAgain } from '../../services/chats/restart-question.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, deferred, settle, world } = await import('./chat-queue-world.js');
const { continueChat, sendToChat } = await import('../chats.js');

const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };

/** A chat whose reply ended with these messages held, closed here since: ended by its provider, or paused by a vault lock. */
async function closedChat(how: 'ended' | 'paused', ...texts: string[]) {
  return closedIn(world(), how, ...texts);
}

async function closedIn(w: ReturnType<typeof world>, how: 'ended' | 'paused', ...texts: string[]) {
  const claude = await w.replying('Check the backups');
  for (const text of texts) await w.says(text);
  if (how === 'paused') w.host.pause(CHAT, LOCK);
  else {
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    claude.emit({ type: 'ended', message: 'Claude stopped working on this chat' });
  }
  w.saved.sees.mockResolvedValue(true);
  const goOn = (text?: string) => w.ipc.invoke('chat_continue', { chatId: CHAT, ...(text === undefined ? {} : { text }) });
  return { ...w, goOn };
}

describe('continuing a chat with held messages', () => {
  it('sends them ahead of the words the user continues with', async () => {
    const w = await closedChat('ended', 'Skip web-02');
    await w.goOn('Go on');
    expect(w.providers).toHaveLength(2);
    expect(w.provider().sent).toEqual(['Skip web-02\n\nGo on']);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });

  it('sends them the same way when a vault lock paused the chat, after what Conduit tells the agent', async () => {
    const w = await closedChat('paused', 'Skip web-02');
    await w.goOn('Go on');
    await settle();
    expect(w.provider().sent).toHaveLength(1);
    expect(w.provider().sent[0]).toMatch(/Work.*[^]*\n\nSkip web-02\n\nGo on$/);
    expect(w.events().at(-1)).toMatchObject({ type: 'user_message', text: 'Skip web-02\n\nGo on' });
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });

  it.each(['ended', 'paused'] as const)('leaves them held with no words, also once the next reply ends: %s', async (how) => {
    const w = await closedChat(how, 'Skip web-02');
    await w.goOn();
    await settle();
    expect(w.provider().sent.join()).not.toContain('Skip web-02');
    if (w.provider().running) w.provider().end();
    await settle();
    expect(w.provider().sent.join()).not.toContain('Skip web-02');
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('keeps them held, with the words in the box, when the chat cannot open', async () => {
    const w = await closedChat('ended', 'Skip web-02');
    w.opening.refusal = new Error('Claude Code is signed out.');
    await expect(w.goOn('Go on')).rejects.toThrow('Claude Code is signed out.');
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
    expect(w.host.isRunning(CHAT)).toBe(false);
  });

  it('keeps everything, held, when a paused chat opens but cannot carry on', async () => {
    const w = await closedChat('paused', 'Skip web-02');
    w.opening.sendRefusal = new Error('Claude Code is signed out.');
    await w.goOn('Go on');
    await settle();
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Go on', 'waiting']] });
    expect(w.events().at(-1)).toEqual({ type: 'notice', text: 'Claude Code is signed out.' });
  });

  it('holds what was written while a chat tried to carry on and could not', async () => {
    const w = await closedChat('paused', 'Skip web-02');
    w.opening.sendRefusal = new Error('Claude Code is signed out.');
    const start = deferred();
    w.opening.startUp = start.promise;
    await w.goOn();
    expect(await w.says('Also web-05')).toEqual({ outcome: 'waiting' });
    expect((await w.list()).held).toBe(false);
    start.resolve();
    await settle();
    expect(w.provider().sent).toEqual([]);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Also web-05', 'waiting']] });
  });

  it('sends a message written while the chat still opens', async () => {
    const w = await closedChat('ended');
    const open = deferred();
    w.opening.wait = open.promise;
    const opened = w.goOn();
    await settle();
    expect(await w.says('Also web-05')).toEqual({ outcome: 'waiting' });
    open.resolve();
    await opened;
    await settle();
    expect(w.provider().sent).toEqual(['Also web-05']);
  });

  it('sends nothing when the user stops it while it opens', async () => {
    const w = await closedChat('ended', 'Skip web-02');
    const open = deferred();
    w.opening.wait = open.promise;
    const opened = w.goOn('Go on');
    await settle();
    expect(w.host.isRunning(CHAT)).toBe(true);
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    open.resolve();
    await opened;
    await settle();
    expect(w.provider().sent).toEqual([]);
    expect(w.host.isRunning(CHAT)).toBe(false);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Go on', 'waiting']] });
  });
});

describe('a chat that carries on after asking a question again', () => {
  const QUESTION: ChatEvent = { type: 'question', id: 't1', tool: 'web_click', input: {}, kind: 'normal', vault: { id: 'v-1', name: 'Work' }, detail: { type: 'tool_call', tool: 'web_click', tool_class: 'act', target: null, summary: null } };

  /** A chat Conduit closed under while a question waited, continued with words; `answer` settles the question. */
  async function asking() {
    let answer = (_again: AskedAgain | null) => {};
    const askAgain = vi.fn(() => new Promise<AskedAgain | null>((resolve) => (answer = resolve)));
    const w = world({ askAgain });
    const claude = await w.replying('Check the backups');
    claude.emit(QUESTION);
    await w.says('Skip web-02');
    w.host.close(CHAT);
    w.saved.sees.mockResolvedValue(true);
    await w.ipc.invoke('chat_continue', { chatId: CHAT, text: 'Go on' });
    await settle();
    const { type: _type, ...question } = QUESTION as Extract<ChatEvent, { type: 'question' }>;
    return { w, allow: () => answer({ question, result: 'allowed', message: null }), dropped: () => answer(null) };
  }

  it('shows the words as being sent until the user answered, then sends them', async () => {
    const { w, allow } = await asking();
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'sending'], ['Go on', 'sending']] });
    expect(await w.says('Also web-05')).toEqual({ outcome: 'waiting' });
    allow();
    await settle();
    expect(w.provider().sent[0]).toMatch(/Skip web-02\n\nGo on$/);
    w.provider().end();
    await settle();
    expect(w.provider().sent[1]).toBe('Also web-05');
  });

  it('sends nothing once stopped, and carries on with what the user writes after that, and what was held', async () => {
    const { w, allow } = await asking();
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    expect((await w.list()).held).toBe(true);
    await w.says('Only web-05');
    allow();
    await settle();
    expect(w.provider().sent).toEqual([expect.stringMatching(/^Context from Conduit: Conduit closed while you were working[^]*\n\nSkip web-02\n\nGo on\n\nOnly web-05$/)]);
  });

  it('holds the words when the question went away without an answer', async () => {
    const { w, dropped } = await asking();
    dropped();
    await settle();
    expect(w.host.isWorking(CHAT)).toBe(false);
    expect(w.provider().sent).toEqual([]);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Go on', 'waiting']] });
  });
});

describe('Continue asked for twice', () => {
  it('refuses the second and leaves what was written meanwhile to go', async () => {
    const w = await closedChat('ended');
    const open = deferred();
    w.opening.wait = open.promise;
    const opened = w.goOn();
    await settle();
    await w.says('Also web-05');
    await expect(w.goOn()).rejects.toThrow('This chat is already continuing.');
    await expect(w.goOn('Go on')).rejects.toThrow('This chat is already continuing.');
    open.resolve();
    await opened;
    await settle();
    expect(w.provider().sent).toEqual(['Also web-05']);
  });
});

describe('Send now in a chat that is not open', () => {
  it('opens it and sends that message alone; the others stay held', async () => {
    const w = await closedChat('ended', 'Skip web-02', 'Then mail me');
    expect(await w.ipc.invoke('chat_send_now', { chatId: CHAT, id: await w.idOf('Then mail me') })).toEqual({ outcome: 'sent' });
    w.provider().end();
    await settle();
    expect(w.provider().sent).toEqual(['Then mail me']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});

describe("a phone's message", () => {
  it('goes alone to a free chat and is refused while a reply runs; held messages stay held', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    await expect(sendToChat(w.deps, CHAT, w.host.typed('From the phone'))).rejects.toThrow('Wait for the reply before sending another message.');
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await sendToChat(w.deps, CHAT, w.host.typed('From the phone'));
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'From the phone']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('is refused while the next message is on its way', async () => {
    const w = world();
    const claude = await w.replying('Check the backups');
    await w.says('Skip web-02');
    claude.end();
    await expect(sendToChat(w.deps, CHAT, w.host.typed('From the phone'))).rejects.toThrow('A reply is still running in this chat.');
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02']);
  });

  it('continues a chat that is not open by itself, leaving held messages held', async () => {
    const w = await closedChat('ended', 'Skip web-02');
    await continueChat(w.deps, CHAT, w.host.typed('From the phone'));
    w.provider().end();
    await settle();
    expect(w.provider().sent).toEqual(['From the phone']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});
