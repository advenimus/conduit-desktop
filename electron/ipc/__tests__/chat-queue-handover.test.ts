// @vitest-environment node
// What waits is handed to the agent as a step of its reply ends, in the same reply: the provider
// asks for it, then says whether the agent read it. Nothing else goes out before it says so.
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, DONE, FAILED, deferred, settle, world } = await import('./chat-queue-world.js');

type World = ReturnType<typeof world>;
const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };
const stop = (w: World) => w.ipc.invoke('chat_interrupt', { chatId: CHAT });

/** A chat whose reply runs, with these messages waiting. */
async function waitingChat(...texts: string[]) {
  const w = world();
  const claude = await w.replying('Check the backups');
  for (const text of texts) await w.says(text);
  return { w, claude };
}

describe('a handover', () => {
  it('gives the provider every waiting message as one, and shows it once the agent read it', async () => {
    const { w, claude } = await waitingChat('Skip web-02', 'Then mail me');
    const ids = [await w.idOf('Skip web-02'), await w.idOf('Then mail me')];
    const handover = claude.beginHandover()!;
    expect(handover.text).toBe('Skip web-02\n\nThen mail me');
    expect(handover.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'sending'], ['Then mail me', 'sending']] });
    expect(w.events()).toHaveLength(1);
    handover.read();
    expect(w.events().at(-1)).toEqual({ type: 'user_message', text: 'Skip web-02\n\nThen mail me', midReply: true, waitingIds: ids });
    expect(await w.list()).toEqual({ held: false, messages: [] });
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
  });

  it('puts a message the agent did not read back where it was, to go once the reply ends', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    await w.says('Then mail me');
    handover.notRead();
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting'], ['Then mail me', 'waiting']] });
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Skip web-02\n\nThen mail me']);
  });

  it('keeps a message nobody can tell was read, and sends it only by its own Send now or Edit', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    claude.beginHandover()!.unsure();
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'unsure']] });
    expect(claude.beginHandover()).toBeNull();
    await w.says('Then mail me');
    claude.end();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Then mail me']);
    claude.end();
    await settle();
    await w.says('And the logs');
    expect(claude.sent).toEqual(['Check the backups', 'Then mail me', 'And the logs']);
    await w.ipc.invoke('chat_send_now', { chatId: CHAT, id: await w.idOf('Skip web-02') });
    await settle();
    expect(claude.sent.at(-1)).toBe('Skip web-02');
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });

  it('lets the user take back a message nobody can tell was read', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    claude.beginHandover()!.unsure();
    expect(await w.ipc.invoke('chat_queue_take', { chatId: CHAT, id: await w.idOf('Skip web-02') })).toEqual({ text: 'Skip web-02' });
  });

  it('is given one at a time, and never when nothing waits, it is held, the reply is stopping or none runs', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    const first = claude.beginHandover()!;
    await w.says('Then mail me');
    expect(claude.beginHandover()).toBeNull();
    first.read();
    const second = claude.beginHandover()!;
    expect(second.text).toBe('Then mail me');
    second.read();
    expect(claude.beginHandover()).toBeNull();
    claude.onStop = null;
    await stop(w);
    await w.says('Go on');
    expect(claude.beginHandover()).toBeNull();
    claude.end(FAILED);
    claude.running = false;
    expect(claude.beginHandover()).toBeNull();
  });
});

describe('a handover and the chat it is in', () => {
  it('is not given before the message its reply answers has settled', async () => {
    const w = world();
    w.host.start('claude');
    const claude = w.provider();
    const settled = deferred();
    claude.settles = settled.promise;
    const sent = w.says('Check the backups');
    await settle();
    await w.says('Skip web-02');
    expect(claude.beginHandover()).toBeNull();
    settled.resolve();
    await sent;
    expect(claude.beginHandover()!.text).toBe('Skip web-02');
  });

  it('leaves the chat its first message, and what was told ahead of it', async () => {
    const w = world();
    w.host.start('claude', { context: { kind: 'scheduled', name: 'Nightly' } });
    await w.says('Check the backups');
    const name = w.host.workingChats()[0].name;
    await w.says('Skip web-02');
    w.provider().beginHandover()!.read();
    expect(w.host.workingChats()[0].name).toBe(name);
    expect(w.events().at(-1)).toMatchObject({ text: 'Skip web-02', midReply: true });
    expect(w.events().at(-1)).not.toHaveProperty('context');
  });

  it('is not given to a provider the chat no longer runs on', async () => {
    const { w, claude: old } = await waitingChat('Skip web-02');
    old.emit({ type: 'ended' });
    w.saved.sees.mockResolvedValue(true);
    await w.ipc.invoke('chat_continue', { chatId: CHAT });
    await w.says('Go on');
    await w.says('Then mail me');
    old.running = true;
    expect(old.beginHandover()).toBeNull();
    expect(w.provider().beginHandover()!.text).toBe('Then mail me');
  });

  it('stays marked as unsure when sending it again fails', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    claude.beginHandover()!.unsure();
    claude.end();
    claude.refusal = new Error('Claude Code is signed out.');
    await expect(w.ipc.invoke('chat_send_now', { chatId: CHAT, id: await w.idOf('Skip web-02') })).rejects.toThrow('signed out');
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure']] });
  });
});

describe('a handover that is not settled', () => {
  it.each([
    ['read', ['user_message', 'user_message', 'turn_ended'], ['Check the backups'], []],
    ['notRead', ['user_message', 'turn_ended', 'user_message'], ['Check the backups', 'Skip web-02'], []],
    ['unsure', ['user_message', 'turn_ended'], ['Check the backups'], [['Skip web-02', 'unsure']]],
  ] as const)('holds the end of the reply back until it is: %s', async (outcome, types, sent, left) => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    claude.end();
    await settle();
    expect(w.events().map((e) => e.type)).toEqual(['user_message']);
    expect(w.host.isRunning(CHAT)).toBe(true);
    handover[outcome]();
    await settle();
    expect(w.events().map((e) => e.type)).toEqual(types);
    expect(claude.sent).toEqual(sent);
    expect((await w.list()).messages).toEqual(left);
  });

  it('is settled once: what the provider says later changes nothing', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    handover.notRead();
    handover.read();
    handover.unsure();
    expect(w.events()).toHaveLength(1);
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting']] });
  });

  it('after a Stop, is held when the agent did not read it', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    claude.onStop = null;
    await stop(w);
    handover.notRead();
    claude.end(FAILED);
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(w.events().slice(1)).toEqual([DONE, { type: 'notice', text: 'Stopped' }]);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('after a Stop, shows a message the agent read all the same, and the reply still ends as stopped', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    claude.onStop = null;
    await stop(w);
    handover.read();
    claude.end(FAILED);
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    expect(w.events().slice(1)).toMatchObject([{ type: 'user_message', midReply: true }, DONE, { type: 'notice', text: 'Stopped' }]);
    expect(await w.list()).toEqual({ held: false, messages: [] });
  });

  it('after a Stop once the reply is over, is taken as unsure, so the chat is free again', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    claude.beginHandover();
    claude.end();
    await stop(w);
    await settle();
    expect(w.host.isRunning(CHAT)).toBe(false);
    expect(claude.sent).toEqual(['Check the backups']);
    expect(await w.list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure']] });
  });

  it('goes ahead of a Send now: the picked message goes alone once it is settled', async () => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    await w.says('Stop at once');
    claude.onStop = null;
    await w.ipc.invoke('chat_send_now', { chatId: CHAT, id: await w.idOf('Stop at once') });
    claude.end(FAILED);
    await settle();
    expect(claude.sent).toEqual(['Check the backups']);
    handover.notRead();
    await settle();
    expect(claude.sent).toEqual(['Check the backups', 'Stop at once']);
    expect(await w.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting']] });
  });

  it.each([
    ['the provider ends', (w: World) => w.provider().emit({ type: 'ended', message: 'Claude stopped working on this chat' }), 'ended'],
    ['a vault lock pauses the chat', (w: World) => w.host.pause(CHAT, LOCK), 'paused'],
  ])('is unsure, and held, when %s', async (_what, end, last) => {
    const { w, claude } = await waitingChat('Skip web-02');
    const handover = claude.beginHandover()!;
    claude.end();
    end(w);
    handover.read();
    await settle();
    expect(w.events().map((e) => e.type)).toEqual(['user_message', 'turn_ended', last]);
    expect(claude.sent).toEqual(['Check the backups']);
    expect(w.host.queue.list(CHAT)).toMatchObject({ held: true, messages: [{ text: 'Skip web-02', state: 'unsure' }] });
  });
});
