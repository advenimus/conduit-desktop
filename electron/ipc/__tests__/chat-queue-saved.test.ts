// @vitest-environment node
// Waiting messages over the real saved chats: they come back held after a restart or a crash, never
// lost and never sent twice, and go only where their chat goes.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}), openVaultsScrub: () => null }));

const { app, CHAT, removeFolders, VIEWER } = await import('./chat-queue-saved-world.js');
const { deferred, settle } = await import('./chat-queue-world.js');
const { ChatApprovals, savedRules } = await import('../../services/chats/chat-approvals.js');
const { savedReach } = await import('../../services/chats/vault-reach.js');
const { savedMemoryOff } = await import('../../services/memory/memory-off.js');
const { continueChat, sendToChat } = await import('../chats.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
type App = ReturnType<typeof app>;

const LOCK = { vault: { id: 'v-1', name: 'Work', kind: 'personal' as const, path: null }, cause: 'locked' as const, closed: [] };
const waitingFiles = (a: App) => fs.readdirSync(a.dir).filter((name) => name.endsWith('.waiting'));
/** A chat with a reply running and these messages waiting, all saved. */
async function waitingApp(texts: string[], options: Parameters<typeof app>[0] = {}) {
  const a = app(options);
  await a.replying('Check the backups');
  for (const text of texts) await a.says(text);
  await a.written();
  return a;
}

afterEach(() => {
  vi.restoreAllMocks();
  removeFolders();
});

describe('waiting messages after a restart', () => {
  it('are there, held and in order', async () => {
    const before = app();
    await before.replying('Check the backups');
    await before.says('Skip web-02');
    await before.says('Then mail me');
    await before.written();
    expect(await before.restart().list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting'], ['Then mail me', 'waiting']] });
  });

  it('go with the next words the user continues with, and only then', async () => {
    const before = await waitingApp(['Skip web-02']);
    const after = before.restart();
    await after.ask('chat_continue');
    await settle();
    expect(after.provider().sent.join()).not.toContain('Skip web-02');
    after.provider().end();
    await settle();
    await after.says('Go on');
    expect(after.provider().sent.at(-1)).toBe('Skip web-02\n\nGo on');
    await after.written();
    expect(waitingFiles(after)).toEqual([]);
    expect(await after.restart().list()).toEqual({ held: false, messages: [] });
  });

  it('are not written over by what the user adds to the chat once it is open again', async () => {
    const before = await waitingApp(['Skip web-02']);
    const after = before.restart();
    // As a phone continues it, with no window asking for the list.
    await continueChat(after.deps, CHAT, after.host.typed('From the phone'));
    await settle();
    await after.says('Also web-05');
    await after.written();
    expect((await after.restart().list()).messages).toEqual([['Skip web-02', 'waiting'], ['Also web-05', 'waiting']]);
  });

  it('can be edited, removed and sent now', async () => {
    const before = await waitingApp(['Skip web-02', 'Then mail me', 'And the logs']);
    const after = before.restart();
    expect(await after.ask('chat_queue_take', { id: await after.idOf('Skip web-02') })).toEqual({ text: 'Skip web-02' });
    await after.ask('chat_queue_remove', { id: await after.idOf('Then mail me') });
    await after.written();
    const again = after.restart();
    expect((await again.list()).messages).toEqual([['And the logs', 'waiting']]);
    await again.ask('chat_send_now', { id: await again.idOf('And the logs') });
    await settle();
    expect(again.provider().sent.at(-1)).toMatch(/And the logs$/);
  });

  it.each([
    ['Conduit quits', (a: App) => (a.recorder.stop(), a.host.closeAll())],
    ['the provider ends', (a: App) => a.provider().emit({ type: 'ended', message: 'Claude stopped working on this chat' })],
    ['a vault lock pauses the chat', (a: App) => a.host.pause(CHAT, LOCK)],
    ['the chat is archived', (a: App) => a.ask('chat_mark', { archived: true })],
  ] as const)('are there when %s first', async (_what, end) => {
    const before = await waitingApp(['Skip web-02']);
    await end(before);
    await before.written();
    expect(await before.restart().list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('may already have been read when Conduit quits with one handed over', async () => {
    const before = await waitingApp(['Skip web-02']);
    before.provider().beginHandover();
    before.recorder.stop();
    before.host.closeAll();
    await before.written();
    expect(await before.restart().list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure']] });
  });

  it('are read in once, so an answer on its way brings nothing back', async () => {
    const before = await waitingApp(['Skip web-02', 'Then mail me']);
    const after = before.restart();
    const { messages } = await before.waiting();
    await Promise.all([after.ask('chat_queue_list'), after.ask('chat_queue_take', { id: messages[0].id }), after.ask('chat_queue_list')]);
    expect((await after.list()).messages).toEqual([['Then mail me', 'waiting']]);
    expect((await after.waiting()).messages[0].id).toBe(messages[1].id);
  });

  it('are not a message sent to a free chat: it is in no list and no file, and its event names none', async () => {
    const a = await waitingApp([]);
    a.provider().end();
    const start = deferred();
    a.provider().startUp = start.promise;
    const sent = a.says('Skip web-02');
    await settle();
    await a.written();
    expect(waitingFiles(a)).toEqual([]);
    start.resolve();
    await sent;
    await a.written();
    expect((await a.saved.read(CHAT, VIEWER))!.events.at(-1)).toEqual({ type: 'user_message', text: 'Skip web-02', id: 'm-2' });
  });

  it('are kept when Stop calls one back that was sent to a free chat', async () => {
    const a = await waitingApp([]);
    a.provider().end();
    const start = deferred();
    a.provider().startUp = start.promise;
    const sent = a.says('Skip web-02');
    await settle();
    const stopped = a.ask('chat_interrupt');
    start.resolve();
    await Promise.all([sent, stopped]);
    await a.written();
    expect(await a.restart().list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('are written nowhere for a chat that never began, so nothing is left for the sweep to lose', async () => {
    const a = app();
    a.host.start('claude');
    const start = deferred();
    a.provider().startUp = start.promise;
    const sent = a.says('Check the backups');
    const stopped = a.ask('chat_interrupt');
    start.resolve();
    expect(await sent).toEqual({ outcome: 'stopped' });
    await stopped;
    await a.written();
    expect((await a.list()).messages).toEqual([]);
    expect(waitingFiles(a)).toEqual([]);
  });

  it('stay listed, kept and named as any other once Stop called one back and it goes with the next message', async () => {
    const a = await waitingApp([]);
    a.provider().end();
    const start = deferred();
    a.provider().startUp = start.promise;
    const sent = a.says('Skip web-02');
    await settle();
    const stopped = a.ask('chat_interrupt');
    start.resolve();
    await Promise.all([sent, stopped]);
    const id = await a.idOf('Skip web-02');
    const again = deferred();
    a.provider().startUp = again.promise;
    const next = a.says('Go on');
    await settle();
    expect((await a.list()).messages).toEqual([['Skip web-02', 'sending']]);
    await a.written();
    expect((await a.restart().list()).messages).toEqual([['Skip web-02', 'unsure']]);
    again.resolve();
    await next;
    await a.written();
    expect((await a.saved.read(CHAT, VIEWER))!.events.at(-1)).toMatchObject({ text: 'Skip web-02\n\nGo on', waitingIds: [id] });
  });

  it('are kept sealed, in a file only the user can open', async () => {
    const a = await waitingApp(['Skip web-02']);
    expect(waitingFiles(a)).toEqual([`${CHAT}.waiting`]);
    const file = path.join(a.dir, `${CHAT}.waiting`);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('web-02');
    expect(Buffer.from(fs.readFileSync(file, 'utf8'), 'base64').toString()).not.toContain('web-02');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('last only while Conduit runs where chats do', async () => {
    const a = await waitingApp(['Skip web-02'], { usable: false });
    expect((await a.list()).messages).toEqual([['Skip web-02', 'waiting']]);
    expect(fs.existsSync(a.dir)).toBe(false);
    a.provider().end();
    await settle();
    expect(a.provider().sent).toEqual(['Check the backups', 'Skip web-02']);
  });
});

describe('what comes while a saved chat with waiting messages opens', () => {
  /** The app started again, with the chat's record read only once `read` is called. */
  async function reopening(kept: string[]) {
    const before = await waitingApp(kept);
    before.provider().end({ type: 'turn_ended', outcome: 'error', message: 'Claude could not finish' });
    await before.written();
    const a = before.restart();
    const reading = deferred();
    const read = a.saved.read.bind(a.saved);
    a.saved.read = async (...args) => {
      await reading.promise;
      return read(...args);
    };
    return { a, read: reading.resolve };
  }

  it('is refused when it is too much with what is kept, which stays as it was', async () => {
    const { a, read } = await reopening(['a'.repeat(60_000)]);
    const opened = a.ask('chat_continue', { text: 'b'.repeat(50_000) });
    read();
    await expect(opened).rejects.toThrow('The waiting messages are too long together.');
    expect(a.providers).toHaveLength(0);
    expect(await a.list()).toEqual({ held: true, messages: [['a'.repeat(60_000), 'waiting']] });
  });

  it('goes after the reply when it is too much to go along with what is kept', async () => {
    const [kept, first, second] = ['a'.repeat(60_000), 'b'.repeat(10_000), 'c'.repeat(45_000)];
    const { a, read } = await reopening([kept]);
    const opened = a.ask('chat_continue', { text: first });
    await settle();
    const later = a.says(second);
    read();
    await Promise.all([opened, later]);
    await settle();
    expect(a.provider().sent).toEqual([`${kept}\n\n${first}`]);
    a.provider().end();
    await settle();
    expect(a.provider().sent[1]).toBe(second);
  });

  it('is kept once its call is answered, though the chat is not open yet', async () => {
    const { a } = await reopening([]);
    void a.ask('chat_continue').catch(() => {});
    await settle();
    expect(await a.says('Then mail me')).toEqual({ outcome: 'waiting' });
    await a.written();
    expect(await a.restart().list()).toEqual({ held: true, messages: [['Then mail me', 'waiting']] });
  });

  it('leaves what is kept on hold when it is an older phone\'s message', async () => {
    const { a, read } = await reopening(['Skip web-02']);
    const opened = continueChat(a.deps, CHAT, a.host.typed('From the phone'));
    read();
    await opened;
    await settle();
    a.provider().end();
    await settle();
    expect(a.provider().sent).toEqual(['From the phone']);
    expect(await a.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });
});

describe('waiting messages when the disk fails', () => {
  it('stay kept until the chat itself holds what was sent', async () => {
    const a = await waitingApp(['Skip web-02']);
    const append = vi.spyOn(fs, 'appendFileSync').mockImplementation(() => {
      throw new Error('no space');
    });
    a.provider().end();
    await settle();
    await a.written();
    expect(a.provider().sent).toEqual(['Check the backups', 'Skip web-02']);
    expect((await a.restart().list()).messages).toEqual([['Skip web-02', 'unsure']]);
    append.mockRestore();
    a.provider().emit({ type: 'text_delta', text: 'Done.' });
    a.provider().end();
    await a.written();
    expect(waitingFiles(a)).toEqual([]);
    expect(await a.restart().said()).toEqual(['Check the backups', 'Skip web-02']);
  });

  it('are not taken for none, nor written over, when they cannot be read now', async () => {
    const before = await waitingApp(['Skip web-02']);
    const after = before.restart();
    const { readFileSync } = fs;
    const read = vi.spyOn(fs, 'readFileSync').mockImplementation(((file: string, ...rest: never[]) => {
      if (String(file).endsWith('.waiting')) throw new Error('EIO');
      return readFileSync(file, ...rest);
    }) as never);
    await expect(after.ask('chat_queue_list')).rejects.toThrow('The waiting messages of this chat could not be read. Try again.');
    await expect(after.ask('chat_continue', { text: 'Go on' })).rejects.toThrow('The waiting messages of this chat could not be read. Try again.');
    read.mockRestore();
    expect(await after.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
  });

  it('are written with the next change once a write of them failed', async () => {
    const a = await waitingApp(['Skip web-02']);
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('no space');
    });
    await a.says('Then mail me');
    await a.written();
    rename.mockRestore();
    await a.says('And the logs');
    await a.written();
    expect((await a.restart().list()).messages).toEqual([['Skip web-02', 'waiting'], ['Then mail me', 'waiting'], ['And the logs', 'waiting']]);
  });

  it.each([
    ['the mark that it was handed over cannot be saved', true, []],
    ['the mark is saved', false, ['Skip web-02']],
  ])('are not given to the agent during a reply when a crash could send them twice: %s', async (_what, fails, given) => {
    const a = await waitingApp(['Skip web-02']);
    await a.written();
    const rename = vi.spyOn(fs, 'renameSync');
    if (fails) rename.mockImplementation(() => {
      throw new Error('ENOSPC');
    });
    const handover = a.provider().beginHandover();
    rename.mockRestore();
    expect(handover === null ? [] : [handover.text]).toEqual(given);
    if (!fails) return;
    expect(await a.list()).toEqual({ held: false, messages: [['Skip web-02', 'waiting']] });
    a.provider().end();
    await settle();
    expect(a.provider().sent).toEqual(['Check the backups', 'Skip web-02']);
  });

  it('are told as lost once, in the chat, when their file is damaged', async () => {
    const before = await waitingApp(['Skip web-02']);
    const notices = async (a: App) => (await a.saved.read(CHAT, VIEWER))!.events.flatMap((e) => (e.type === 'notice' ? [e.text] : []));
    fs.writeFileSync(path.join(before.dir, `${CHAT}.waiting`), 'damaged');
    const after = before.restart();
    await after.list();
    await after.list();
    await after.written();
    expect(await notices(after)).toEqual(['The waiting messages of this chat could not be read and are gone.']);
    const again = after.restart();
    await again.list();
    await again.written();
    expect(await notices(again)).toEqual(['The waiting messages of this chat could not be read and are gone.']);
  });

  it('are none when their file is damaged, and the chat still opens', async () => {
    const before = await waitingApp(['Skip web-02']);
    fs.writeFileSync(path.join(before.dir, `${CHAT}.waiting`), 'damaged');
    const after = before.restart();
    expect(await after.list()).toEqual({ held: false, messages: [] });
    await after.ask('chat_continue');
    await settle();
    await after.says('Skip web-02');
    await after.written();
    expect((await after.restart().list()).messages).toEqual([['Skip web-02', 'waiting']]);
  });
});

describe('a new chat whose first event is not its agent\'s', () => {
  const REACH = { kind: 'chosen' as const, vaults: [{ id: 'v-work', name: 'Work' }] };

  it.each([
    ['its waiting message could not be sent', async (a: App): Promise<void> => {
      const start = deferred();
      a.provider().startUp = start.promise;
      const first = a.says('Check the backups');
      await settle();
      const stopped = a.ask('chat_interrupt');
      const second = a.says('Skip web-02');
      a.provider().refusal = new Error('Claude Code is signed out.');
      start.resolve();
      await Promise.all([first, stopped, second]);
    }],
    ['a vault lock pauses it', async (a: App): Promise<void> => void a.host.pause(CHAT, LOCK)],
    ['Conduit notes something in it', async (a: App): Promise<void> => a.host.note(CHAT, { type: 'notice', text: 'A memory was not saved.' })],
  ] as const)('keeps what it may reach, its mode and its memory choice: %s', async (_what, first) => {
    const rules = new ChatApprovals(() => true);
    const a = app({ rules, names: false });
    a.host.start('claude', { approvalMode: 'full_auto', reach: REACH, memoryOff: true });
    await first(a);
    await settle();
    // What a reopening goes by.
    const events = (await a.saved.read(CHAT, VIEWER))!.events;
    expect(events.length).toBeGreaterThan(3);
    expect(savedReach(events)).toEqual(REACH);
    expect(savedRules(events).mode).toBe('full_auto');
    expect(savedMemoryOff(events)).toBe(true);
  });
});

describe('who sees the waiting messages', () => {
  it('is the account that wrote them, and no other', async () => {
    const before = await waitingApp(['Skip web-02']);
    const id = await before.idOf('Skip web-02');
    // The same run: signing out closes every chat, then another account signs in.
    before.host.closeAll();
    before.viewer.id = 'user-2';
    for (const a of [before, before.restart()]) {
      a.viewer.id = 'user-2';
      for (const act of ['chat_queue_list', 'chat_queue_take', 'chat_queue_remove', 'chat_send_now']) await expect(a.ask(act, { id })).rejects.toThrow('This chat was not found.');
      a.viewer.id = VIEWER;
      expect(await a.list()).toEqual({ held: true, messages: [['Skip web-02', 'waiting']] });
    }
  });

  it('is nobody when the account changes while they are read', async () => {
    const before = await waitingApp(['Skip web-02']);
    const after = before.restart();
    const asked = after.ask('chat_queue_list');
    after.viewer.id = 'user-2';
    await expect(asked).rejects.toThrow('This chat was not found.');
  });
});

describe('waiting messages of a chat that goes', () => {
  it('go with it when the user deletes it', async () => {
    const a = await waitingApp(['Skip web-02']);
    await a.ask('chat_delete');
    await a.written();
    expect(waitingFiles(a)).toEqual([]);
    expect(a.host.queue.list(CHAT).messages).toEqual([]);
  });

  it('go with it when it is too old', async () => {
    const before = await waitingApp(['Skip web-02']);
    const after = before.restart();
    Object.assign(after.deps, { autoDeleteDays: () => 30, now: () => Date.now() + 40 * 24 * 60 * 60 * 1000 });
    await after.ask('chat_list');
    await after.written();
    expect(fs.readdirSync(after.dir)).toEqual(['chats.key']);
  });

  it('go when the user starts over, and those of a chat still running are saved under the new key', async () => {
    const old = await waitingApp(['Skip web-02']);
    const secureStore = fakeSecureStore();
    secureStore.decryptFails = true;
    const a = app({ dir: old.dir, secureStore });
    // Another chat, which runs while the saved ones cannot be read.
    const other = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
    fs.renameSync(path.join(old.dir, `${CHAT}.chat`), path.join(old.dir, `${other}.chat`));
    fs.renameSync(path.join(old.dir, `${CHAT}.waiting`), path.join(old.dir, `${other}.waiting`));
    await a.replying('Another chat');
    await a.says('Still here');
    await a.written();
    expect(waitingFiles(a)).toEqual([`${other}.waiting`]);
    secureStore.decryptFails = false;
    await a.ask('chat_saved_start_over');
    await a.written();
    expect(waitingFiles(a)).toEqual([`${CHAT}.waiting`]);
    expect(await a.restart().list()).toEqual({ held: true, messages: [['Still here', 'waiting']] });
  });

  it('are swept once an older desktop deleted only the chat, and nothing else is', async () => {
    const a = await waitingApp(['Skip web-02']);
    const gone = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
    fs.copyFileSync(path.join(a.dir, `${CHAT}.waiting`), path.join(a.dir, `${gone}.waiting`));
    fs.writeFileSync(path.join(a.dir, 'notes.waiting'), 'not ours');
    fs.writeFileSync(path.join(a.dir, `${gone}.other`), 'not ours');
    expect((await a.restart().list()).messages).toHaveLength(1);
    expect(fs.readdirSync(a.dir).sort()).toEqual([`${CHAT}.chat`, `${CHAT}.waiting`, `${gone}.other`, 'chats.key', 'notes.waiting'].sort());
  });

  it('are left alone while the saved chats cannot be opened', async () => {
    const a = await waitingApp(['Skip web-02']);
    fs.rmSync(path.join(a.dir, `${CHAT}.chat`));
    const secureStore = fakeSecureStore();
    secureStore.decryptFails = true;
    await app({ dir: a.dir, secureStore }).saved.status();
    expect(waitingFiles(a)).toEqual([`${CHAT}.waiting`]);
  });
});

describe('a waiting message with a secret in it', () => {
  const HIDE = (text: string) => text.replaceAll('hunter2', '[secret]');
  const TYPED = 'Log in with hunter2';
  const KEPT = 'Log in with [secret]';
  const allText = (a: App) => fs.readdirSync(a.dir).map((f) => fs.readFileSync(path.join(a.dir, f), 'latin1')).join();

  it('goes out as typed in the same run', async () => {
    const a = await waitingApp([TYPED], { scrub: () => HIDE });
    expect((await a.waiting()).messages).toMatchObject([{ text: TYPED, state: 'waiting' }]);
    expect((await a.waiting()).messages[0]).not.toHaveProperty('needsEdit');
    a.provider().end();
    await settle();
    expect(a.provider().sent.at(-1)).toBe(TYPED);
    expect(allText(a)).not.toContain('hunter2');
  });

  it('comes back after a restart without the secret, and goes nowhere until the user edited it', async () => {
    const before = await waitingApp(['Skip web-02', TYPED], { scrub: () => HIDE });
    const after = before.restart();
    const { messages } = await after.waiting();
    expect(messages).toMatchObject([{ text: 'Skip web-02', state: 'waiting' }, { text: KEPT, state: 'waiting', needsEdit: true }]);
    expect(messages[0]).not.toHaveProperty('needsEdit');
    await expect(after.ask('chat_send_now', { id: messages[1].id })).rejects.toThrow('A password was removed from this message. Edit it before sending.');
    await after.ask('chat_continue');
    await settle();
    after.provider().end();
    await settle();
    await after.says('Go on');
    expect(after.provider().sent.at(-1)).toBe('Skip web-02\n\nGo on');
    after.provider().end();
    await settle();
    expect(after.provider().sent.at(-1)).toBe('Skip web-02\n\nGo on');
    expect(await after.ask('chat_queue_take', { id: messages[1].id })).toEqual({ text: KEPT });
  });

  it('still needs its edit after another restart', async () => {
    const before = await waitingApp([TYPED], { scrub: () => HIDE });
    const middle = before.restart();
    await middle.ask('chat_continue');
    await settle();
    await middle.says('More');
    await middle.written();
    expect((await middle.restart().waiting()).messages).toMatchObject([{ text: KEPT, needsEdit: true }, { text: 'More' }]);
  });

  it('is kept as it was scrubbed first, also once the vault that hid the secret is locked', async () => {
    let open = true;
    const a = await waitingApp([TYPED], { scrub: () => (open ? HIDE : null) });
    open = false;
    a.host.pause(CHAT, LOCK);
    await a.written();
    expect((await a.restart().waiting()).messages).toMatchObject([{ text: KEPT, needsEdit: true }]);
  });

  it.each([
    ['fails', () => () => { throw new Error('no key'); }],
    ['cannot be made', () => { throw new Error('no key'); }],
  ] as const)('is kept without its words when the scrub %s', async (_what, scrub) => {
    const a = await waitingApp(['Restart web-01'], { scrub });
    expect((await a.list()).messages).toEqual([['Restart web-01', 'waiting']]);
    expect((await a.restart().waiting()).messages).toMatchObject([{ text: '[not saved: could not be checked for secrets]', needsEdit: true }]);
  });
});

describe('a message nobody knows was read, when its chat is opened again', () => {
  /** Conduit went away with "Skip web-02" handed over as `id`, and "Then mail me" waiting. */
  async function lost() {
    const before = await waitingApp(['Skip web-02']);
    const { id } = before.provider().beginHandover()!;
    await before.says('Then mail me');
    await before.written();
    return { before, id };
  }

  it('is shown as read, before anything goes out, when the provider has it', async () => {
    const { before, id } = await lost();
    const after = before.restart({ history: new Set([id]) });
    const ids = (await after.waiting()).messages.map((m) => m.id);
    await after.ask('chat_continue', { text: 'Go on' });
    await settle();
    await after.written();
    expect(await after.said()).toEqual(['Check the backups', 'Skip web-02', 'Then mail me\n\nGo on']);
    const { events } = (await after.saved.read(CHAT, VIEWER))!;
    expect(events.filter((e) => e.type === 'user_message').slice(1)).toEqual([
      { type: 'user_message', text: 'Skip web-02', midReply: true, waitingIds: [ids[0]] },
      expect.objectContaining({ text: 'Then mail me\n\nGo on' }),
    ]);
    expect(await after.list()).toEqual({ held: false, messages: [] });
  });

  it('is told apart from one handed over at another time', async () => {
    const before = await waitingApp(['Skip web-02']);
    before.provider().beginHandover()!.unsure();
    await before.says('Then mail me');
    await before.says('And the logs');
    const second = before.provider().beginHandover()!;
    await before.written();
    const after = before.restart({ history: new Set([second.id]) });
    await after.ask('chat_continue');
    await settle();
    expect((await after.said())[1]).toBe('Then mail me\n\nAnd the logs');
    expect((await after.list()).messages).toEqual([['Skip web-02', 'unsure']]);
  });

  it('is still looked for at the next opening when its Send now was stopped before it went', async () => {
    const { before, id } = await lost();
    const fails = { has: () => { throw new Error('Codex did not answer.'); } };
    const first = before.restart({ history: fails });
    await first.ask('chat_continue');
    await settle();
    first.provider().end();
    await settle();
    first.provider().onStop = null;
    await first.says('Go on');
    await first.ask('chat_send_now', { id: await first.idOf('Skip web-02') });
    await first.ask('chat_interrupt');
    expect((await first.list()).messages[0]).toEqual(['Skip web-02', 'unsure']);
    await first.written();
    const after = first.restart({ history: new Set([id]) });
    await after.ask('chat_continue');
    await settle();
    expect(await after.said()).toContain('Skip web-02');
  });

  it('stays, unsure, when the provider does not have it', async () => {
    const { before } = await lost();
    const after = before.restart();
    await after.ask('chat_continue', { text: 'Go on' });
    await settle();
    expect(await after.said()).toEqual(['Check the backups', 'Then mail me\n\nGo on']);
    expect((await after.list()).messages).toEqual([['Skip web-02', 'unsure']]);
  });

  it('is not sent again by its Send now when the provider turns out to have it', async () => {
    const { before, id } = await lost();
    const after = before.restart({ history: new Set([id]) });
    await after.ask('chat_send_now', { id: await after.idOf('Skip web-02') });
    await settle();
    // The chat was working when Conduit went away, so it carries on, as with Continue alone.
    expect(after.provider().sent).toEqual([expect.stringMatching(/Carry on where you left off\.$/)]);
    expect(await after.said()).toEqual(['Check the backups', 'Skip web-02', 'Continue']);
    expect((await after.list()).messages).toEqual([['Then mail me', 'waiting']]);
  });

  it('is sent by its Send now when the provider does not have it', async () => {
    const { before } = await lost();
    const after = before.restart();
    await after.ask('chat_send_now', { id: await after.idOf('Skip web-02') });
    await settle();
    expect(after.provider().sent.at(-1)).toMatch(/Skip web-02$/);
    expect((await after.list()).messages).toEqual([['Then mail me', 'waiting']]);
  });

  it('is asked about again at the next opening when the provider could not answer, and not once it did', async () => {
    const { before, id } = await lost();
    const asked: string[] = [];
    const history = { fails: true, has(asking: string) { asked.push(asking); if (this.fails) throw new Error('Codex did not answer.'); return false; } };
    const first = before.restart({ history });
    await first.ask('chat_continue');
    await settle();
    expect(first.host.isOpen(CHAT)).toBe(true);
    expect((await first.list()).messages).toEqual([['Skip web-02', 'unsure'], ['Then mail me', 'waiting']]);
    await first.written();
    history.fails = false;
    for (let run = first, i = 0; i < 2; i += 1) {
      run = run.restart({ history });
      await run.ask('chat_continue');
      await settle();
      await run.written();
    }
    expect(asked).toEqual([id, id]);
  });

  it('keeps showing that a vault lock paused the chat when it is found read', async () => {
    const before = await waitingApp(['Skip web-02']);
    const { id } = before.provider().beginHandover()!;
    before.host.pause(CHAT, LOCK);
    await before.written();
    const after = before.restart({ history: new Set([id]), sendRefusal: new Error('Claude Code is signed out.') });
    await after.ask('chat_continue');
    await settle();
    await after.written();
    expect(await after.said()).toEqual(['Check the backups', 'Skip web-02']);
    const { chats } = await after.restart().saved.list(VIEWER);
    expect(chats[0].working).toBe(true);
  });

  /** The chat opens again, and the provider has not answered yet. */
  async function asking(has: boolean, words: { text?: string } = { text: 'Go on' }) {
    const { before } = await lost();
    let answer = () => {};
    const after = before.restart({ history: { has: () => new Promise<boolean>((resolve) => (answer = () => resolve(has))) as unknown as boolean } });
    const opened = after.ask('chat_continue', words);
    await vi.waitFor(() => expect(after.providers).toHaveLength(1));
    await settle();
    return { after, opened, answer: () => answer() };
  }

  it('lets nothing out before the answer: a message waits, and a phone is refused', async () => {
    const { after, opened, answer } = await asking(true);
    expect(await after.says('Also web-05')).toEqual({ outcome: 'waiting' });
    await expect(sendToChat(after.deps, CHAT, after.host.typed('From the phone'))).rejects.toThrow('A reply is still running in this chat.');
    expect(after.provider().sent).toEqual([]);
    answer();
    await opened;
    await settle();
    expect((await after.said()).slice(1)).toEqual(['Skip web-02', 'Then mail me\n\nGo on\n\nAlso web-05']);
  });

  it('lets nothing out before the answer after Continue alone either', async () => {
    const { after, opened, answer } = await asking(false, {});
    await expect(sendToChat(after.deps, CHAT, after.host.typed('From the phone'))).rejects.toThrow('A reply is still running in this chat.');
    expect(after.provider().sent).toEqual([]);
    answer();
    await opened;
    await settle();
    expect(after.provider().sent).toHaveLength(1);
  });

  it('sends nothing when the user stops the chat before the answer', async () => {
    const { after, opened, answer } = await asking(false);
    await after.ask('chat_interrupt');
    answer();
    await opened;
    await settle();
    expect(after.provider().sent).toEqual([]);
    expect(await after.list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure'], ['Then mail me', 'waiting'], ['Go on', 'waiting']] });
  });

  it('stays unsure when the chat closes before the answer', async () => {
    const { after, opened, answer } = await asking(true);
    const refused = expect(opened).rejects.toThrow('This chat was closed.');
    after.host.close(CHAT);
    answer();
    await refused;
    expect(after.host.isOpen(CHAT)).toBe(false);
    expect(await after.list()).toEqual({ held: true, messages: [['Skip web-02', 'unsure'], ['Then mail me', 'waiting']] });
  });
});
