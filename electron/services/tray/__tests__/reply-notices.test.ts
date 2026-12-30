// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../../chats/chat-events.js';
import { DONE_TITLE, REPLIED_TITLE, replyNotices, replyStart, type ReplyNoticeDeps } from '../reply-notices.js';

const CHAT = 'chat-1';
const RUN = 'run-chat-1';

function setup(overrides: Partial<ReplyNoticeDeps> = {}, wanted: ReadonlyArray<'replied' | 'done'> = ['replied', 'done']) {
  const shown: Array<{ spec: { title: string; body: string; actions: readonly string[] }; on: { action(i: number): void; click(): void } }> = [];
  const open = vi.fn();
  const deps: ReplyNoticeDeps = {
    show: vi.fn((spec, on) => {
      shown.push({ spec, on });
      return { close: () => {} };
    }),
    windowInFront: () => false,
    wants: (kind) => wanted.includes(kind),
    chatName: async () => 'Fix the backup job',
    scheduleName: () => 'Nightly report',
    clean: (text) => text,
    goesOn: () => false,
    open,
    ...overrides,
  };
  const notices = replyNotices(deps);
  const feed = (chatId: string, ...events: ChatEvent[]) => events.forEach((event) => notices.chatEvent(chatId, event));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { notices, deps, shown, open, feed, settle };
}

const said = (text: string): ChatEvent => ({ type: 'text_delta', text });
const ended: ChatEvent = { type: 'turn_ended', outcome: 'done' };
const failed: ChatEvent = { type: 'turn_ended', outcome: 'error', message: 'The agent stopped.' };
const asked = (text = 'hi'): ChatEvent => ({ type: 'user_message', text });
const ran: ChatEvent = { type: 'scheduled_run', schedule_id: 'sched-1', due: 1 };

describe('"Your agent replied"', () => {
  it('shows the chat name and the start of the reply when a chat written to from here finishes behind other apps', async () => {
    const { notices, feed, shown, settle } = setup();
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('The backup job now runs at **2am**. I also fixed the path.'), ended);
    await settle();
    expect(shown).toHaveLength(1);
    expect(shown[0].spec).toEqual({ title: REPLIED_TITLE, body: 'Fix the backup job: The backup job now runs at 2am. I also fixed the path.', actions: [] });
  });

  it('opens the chat on a click', async () => {
    const { notices, feed, shown, open, settle } = setup();
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Done.'), ended);
    await settle();
    shown[0].on.click();
    expect(open).toHaveBeenCalledWith({ kind: 'chat', chatId: CHAT });
  });

  it('stays quiet while the window is in front', async () => {
    const { notices, feed, shown, settle } = setup({ windowInFront: () => true });
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Done.'), ended);
    await settle();
    expect(shown).toHaveLength(0);
  });

  it('stays quiet while its switch is off', async () => {
    const { notices, feed, shown, settle } = setup({}, ['done']);
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Done.'), ended);
    await settle();
    expect(shown).toHaveLength(0);
  });

  it('reads the switch when the reply ends, so turning it on or off takes effect at once', async () => {
    let on = false;
    const { notices, feed, shown, settle } = setup({ wants: () => on });
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Done.'), ended);
    on = true;
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Again.'), ended);
    await settle();
    expect(shown.map((s) => s.spec.body)).toEqual(['Fix the backup job: Again.']);
  });

  it('stays quiet for a chat the user did not write to from this computer', async () => {
    const { feed, shown, settle } = setup();
    feed(CHAT, asked(), said('Done.'), ended);
    await settle();
    expect(shown).toHaveLength(0);
  });

  it('tells once for one message, not for every later reply', async () => {
    const { notices, feed, shown, settle } = setup();
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('One.'), ended, asked('more'), said('Two.'), ended);
    await settle();
    expect(shown).toHaveLength(1);
  });

  it('stays quiet for a reply another message follows at once, and tells the last one', async () => {
    let goesOn = true;
    const { notices, feed, shown, settle } = setup({ goesOn: () => goesOn });
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('One.'), ended);
    await settle();
    expect(shown).toHaveLength(0);
    goesOn = false;
    feed(CHAT, asked('more'), said('Two.'), ended);
    await settle();
    expect(shown.map((s) => s.spec.body)).toEqual(['Fix the backup job: Two.']);
  });

  it('still tells the reply that runs when a later message did not go', async () => {
    const { notices, feed, shown, settle } = setup();
    notices.sentFromHere(CHAT);
    feed(CHAT, asked());
    notices.sentFromHere(CHAT)();
    feed(CHAT, said('Done.'), ended);
    await settle();
    expect(shown).toHaveLength(1);
  });

  it('forgets a message that did not go', async () => {
    const { notices, feed, shown, settle } = setup();
    const takeBack = notices.sentFromHere(CHAT);
    takeBack();
    feed(CHAT, said('Done.'), ended);
    await settle();
    expect(shown).toHaveLength(0);
  });

  it('says so when the reply stopped with an error, and shows only the name when there is no reply text', async () => {
    const { notices, feed, shown, settle } = setup();
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Trying.'), failed);
    notices.sentFromHere('chat-2');
    feed('chat-2', asked(), ended);
    await settle();
    expect(shown.map((s) => s.spec.body)).toEqual(['Fix the backup job: The reply stopped with an error.', 'Fix the backup job']);
  });

  it('shows the last text of the reply, not text from an earlier turn', async () => {
    const { notices, feed, shown, settle } = setup();
    notices.sentFromHere(CHAT);
    feed(CHAT, asked('first'), said('Old answer.'), asked('second'), ended);
    await settle();
    expect(shown[0].spec.body).toBe('Fix the backup job');
  });

  it('cleans the chat name and keeps a long one short, cut on a word', async () => {
    const { notices, feed, shown, settle } = setup({ chatName: async () => `use key on ${'x'.repeat(100)}`, clean: (t) => t.replace('key', '[secret]') });
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Ok.'), ended);
    await settle();
    expect(shown[0].spec.body.startsWith('use [secret] on…')).toBe(true);
    expect(shown[0].spec.body.length).toBeLessThan(80);
  });

  it('does not throw when the chat name cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { notices, feed, shown, settle } = setup({ chatName: async () => Promise.reject(new Error('no store')) });
    notices.sentFromHere(CHAT);
    feed(CHAT, asked(), said('Done.'), ended);
    await settle();
    expect(shown).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('"Your agent is done"', () => {
  it('shows the scheduled chat name and that it finished, when a run ends behind other apps', () => {
    const { feed, shown } = setup();
    feed(RUN, ran, asked('Make the report'), said('Report ready.'), ended);
    expect(shown).toHaveLength(1);
    expect(shown[0].spec).toEqual({ title: DONE_TITLE, body: 'Nightly report finished.', actions: [] });
  });

  it('says how it ended when the run stopped with an error', () => {
    const { feed, shown } = setup();
    feed(RUN, ran, asked(), failed);
    expect(shown[0].spec.body).toBe('Nightly report stopped with an error.');
  });

  it('opens the run chat on a click', () => {
    const { feed, shown, open } = setup();
    feed(RUN, ran, asked(), ended);
    shown[0].on.click();
    expect(open).toHaveBeenCalledWith({ kind: 'chat', chatId: RUN });
  });

  it('tells it also when a message the user wrote meanwhile goes out next', () => {
    const { feed, shown } = setup({ goesOn: () => true });
    feed(RUN, ran, asked(), ended);
    expect(shown.map((s) => s.spec.body)).toEqual(['Nightly report finished.']);
  });

  it('needs no message sent from here', () => {
    const { feed, shown } = setup();
    feed(RUN, ran, ended);
    expect(shown).toHaveLength(1);
  });

  it('stays quiet while the window is in front or its switch is off', () => {
    const front = setup({ windowInFront: () => true });
    front.feed(RUN, ran, ended);
    const off = setup({}, ['replied']);
    off.feed(RUN, ran, ended);
    expect(front.shown).toHaveLength(0);
    expect(off.shown).toHaveLength(0);
  });

  it('tells once for a run; later replies in its chat follow the replied rules', async () => {
    const { notices, feed, shown, settle } = setup();
    feed(RUN, ran, asked(), ended);
    feed(RUN, asked('more'), said('Extra.'), ended);
    expect(shown).toHaveLength(1);
    notices.sentFromHere(RUN);
    feed(RUN, asked('again'), said('Extra.'), ended);
    await settle();
    expect(shown.map((s) => s.spec.title)).toEqual([DONE_TITLE, REPLIED_TITLE]);
  });

  it('names a scheduled chat that is gone without failing', () => {
    const { feed, shown } = setup({ scheduleName: () => null });
    feed(RUN, ran, ended);
    expect(shown[0].spec.body).toBe('A scheduled chat finished.');
  });

  it('cleans the scheduled chat name', () => {
    const { feed, shown } = setup({ clean: (t) => t.replace('Nightly', '[hidden]') });
    feed(RUN, ran, ended);
    expect(shown[0].spec.body).toBe('[hidden] report finished.');
  });
});

describe('replyStart', () => {
  it('turns markdown into plain words and cuts a long reply short', () => {
    expect(replyStart('## Plan\n\n- **Fix** the [docs](https://example.test) and `run` it\n> quoted')).toBe('Plan Fix the docs and run it quoted');
    const long = replyStart('word '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(121);
    expect(long.endsWith('…')).toBe(true);
  });
});
