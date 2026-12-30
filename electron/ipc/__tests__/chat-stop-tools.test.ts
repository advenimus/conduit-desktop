// @vitest-environment node
// From the press of Stop until the reply ended, no tool call of it may start to act; the calls of the
// next reply may. The socket server asks `replyStops` about each call it got.
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { CHAT, FAILED, deferred, settle, world } = await import('./chat-queue-world.js');
const { replyStops } = await import('../../services/chats/reply-stops.js');

/** Whether a call that comes in now is refused. */
const refusesNow = () => replyStops.watch(CHAT)();

describe('the tool calls of a reply the user stops', () => {
  it.each([
    ['Stop', 'chat_interrupt', {}],
    ['Send now', 'chat_send_now', { text: 'Leave web-02 alone' }],
  ])('are refused from the press of %s until it ended, and the next reply\'s are not', async (_what, channel, args) => {
    const w = world();
    const claude = await w.replying();
    const before = replyStops.watch(CHAT);
    expect([before(), refusesNow()]).toEqual([false, false]);
    claude.onStop = null;
    const pressed = w.ipc.invoke(channel, { chatId: CHAT, ...args });
    await settle();
    expect([before(), refusesNow()]).toEqual([true, true]);
    claude.end(FAILED);
    await pressed;
    await settle();
    if (channel === 'chat_interrupt') await w.says('Go on');
    expect(claude.sent).toHaveLength(2);
    expect([before(), refusesNow()]).toEqual([true, false]);
  });

  it('are refused while a message the user stopped is still on its way', async () => {
    const w = world();
    w.host.start('claude');
    const startUp = deferred();
    w.provider().startUp = startUp.promise;
    const sent = w.says('Check the backups').catch(() => {});
    await settle();
    const pressed = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await settle();
    expect(refusesNow()).toBe(true);
    startUp.resolve();
    await Promise.all([sent, pressed]);
    expect(refusesNow()).toBe(false);
  });

  it('are served again when the Stop failed, or found no reply to stop', async () => {
    const w = world();
    const claude = await w.replying();
    claude.interrupt = async () => Promise.reject(new Error('no answer'));
    await expect(w.ipc.invoke('chat_interrupt', { chatId: CHAT })).rejects.toThrow('no answer');
    expect(refusesNow()).toBe(false);
    claude.end();
    claude.interrupt = async () => {};
    await w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    expect(refusesNow()).toBe(false);
  });

  it('are served in a chat opened again, though it closed before its provider answered the Stop', async () => {
    const w = world();
    const claude = await w.replying();
    claude.emit({ type: 'conversation', id: 'session-1', model: null });
    const before = replyStops.watch(CHAT);
    claude.interrupt = () => new Promise(() => {});
    const pressed = w.ipc.invoke('chat_interrupt', { chatId: CHAT });
    await settle();
    w.host.close(CHAT);
    await pressed;
    w.saved.sees.mockResolvedValue(true);
    await w.ipc.invoke('chat_continue', { chatId: CHAT, text: 'Go on' });
    await settle();
    expect(w.provider().sent).toHaveLength(1);
    expect([before(), refusesNow()]).toEqual([true, false]);
  });
});
