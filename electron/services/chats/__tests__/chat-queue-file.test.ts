// @vitest-environment node
// The sealed file beside a saved chat that keeps what waits in it: what a damaged or foreign file
// gives, what is written when, and which files are ever removed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savedWaiting, shownWaiting, waitingFiles, type KeptWaiting } from '../chat-queue-file.js';
import { openLine, sealLine } from '../../secure-store/sealed-lines.js';
import type { ChatEvent } from '../chat-events.js';

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OTHER = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
const KEY = crypto.randomBytes(32);
const ONE: KeptWaiting = { id: 'w-1', text: 'Skip web-02', state: 'waiting' };
const TWO: KeptWaiting = { id: 'w-2', text: 'Log in with [secret]', masked: true, state: 'handed', handover: 'h-1' };

let dir: string;
let onDisk: Set<string>;
let inUse: Set<string>;
let key: Buffer | null;

const open = () => waitingFiles({ dir: () => dir, key: () => key, onDisk: (id) => onDisk.has(id), inUse: (id) => inUse.has(id) });
const file = (chatId = CHAT) => path.join(dir, `${chatId}.waiting`);
const aad = (chatId = CHAT) => Buffer.from(`conduit-saved-chat-waiting-v1:${chatId}`);
const inFile = (chatId = CHAT) => JSON.parse(openLine(KEY, aad(chatId), fs.readFileSync(file(chatId), 'utf8').trim())!);
const plant = (content: unknown, chatId = CHAT, forChat = chatId) => fs.writeFileSync(file(chatId), `${sealLine(KEY, aad(forChat), JSON.stringify(content))}\n`);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-waiting-'));
  onDisk = new Set([CHAT]);
  inUse = new Set();
  key = KEY;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('reading what waits', () => {
  it('gives back what was put, whole', () => {
    open().put(CHAT, [ONE, TWO]);
    expect(open().read(CHAT)).toEqual([ONE, TWO]);
    expect(inFile()).toEqual({ v: 1, messages: [ONE, TWO] });
  });

  it('is none for a chat with no file, or while no key is open', () => {
    expect(open().read(CHAT)).toEqual([]);
    open().put(CHAT, [ONE]);
    key = null;
    expect(open().read(CHAT)).toEqual([]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('leaves out what is no message, and what a message does not carry', () => {
    const good = { id: 'w-1', text: 'Skip web-02', state: 'waiting' };
    plant({
      v: 1,
      messages: [
        null, 7, 'text', {}, { ...good, id: 7 }, { ...good, id: '' }, { ...good, text: 7 }, { ...good, text: '' }, { ...good, state: 'sent' }, { ...good, state: undefined },
        { ...good, masked: 'yes', handover: 7, more: true }, { ...good, id: 'w-2', masked: false, handover: '' },
      ],
    });
    expect(open().read(CHAT)).toStrictEqual([good, { ...good, id: 'w-2' }]);
  });

  it.each([
    ['of another version', () => plant({ v: 2, messages: [ONE] })],
    ['with no list in it', () => plant({ v: 1, messages: 'none' })],
    ['cut short', () => fs.writeFileSync(file(), fs.readFileSync((open().put(CHAT, [ONE]), file()), 'utf8').slice(0, 20))],
    ['copied from another chat', () => plant({ v: 1, messages: [ONE] }, CHAT, OTHER)],
  ])('is lost with a file %s, which goes, and the log says so without its words', (_what, make) => {
    make();
    const files = open();
    expect(files.read(CHAT)).toBeNull();
    expect(files.read(CHAT)).toEqual([]);
    expect(fs.existsSync(file())).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[chats] the waiting messages of a chat are damaged; they are gone');
  });
});

describe('writing what waits', () => {
  it('keeps a message that left the list until its turn, ahead of the ones still there', () => {
    const files = open();
    files.put(CHAT, [ONE, TWO]);
    files.put(CHAT, [TWO]);
    expect(open().read(CHAT)).toEqual([ONE, TWO]);
    files.settle(CHAT, [TWO]);
    expect(open().read(CHAT)).toEqual([TWO]);
  });

  it('takes out in a turn only what had left by then, and brings nothing back', () => {
    const files = open();
    files.put(CHAT, [ONE, TWO]);
    files.put(CHAT, [TWO]);
    files.put(CHAT, []);
    files.settle(CHAT, [ONE, TWO]);
    expect(open().read(CHAT)).toEqual([ONE, TWO]);
    files.settle(CHAT, [TWO]);
    expect(open().read(CHAT)).toEqual([TWO]);
    files.settle(CHAT, []);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('writes a mark over what the file held, at once', () => {
    const files = open();
    files.put(CHAT, [ONE]);
    files.put(CHAT, [{ ...ONE, state: 'handed', handover: 'h-1' }]);
    expect(inFile().messages).toEqual([{ ...ONE, state: 'handed', handover: 'h-1' }]);
  });

  it('writes nothing for a list that is as the file has it', () => {
    const files = open();
    files.put(CHAT, [ONE]);
    const before = fs.readFileSync(file(), 'utf8');
    files.put(CHAT, [{ ...ONE }]);
    files.settle(CHAT, [ONE]);
    files.again(CHAT);
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
  });

  it('waits for the chat to have a file of its own, then writes the latest list', () => {
    onDisk.clear();
    const files = open();
    files.again(CHAT);
    files.put(CHAT, [ONE]);
    files.put(CHAT, [ONE, TWO]);
    expect(fs.readdirSync(dir)).toEqual([]);
    onDisk.add(CHAT);
    files.again(CHAT);
    expect(open().read(CHAT)).toEqual([ONE, TWO]);
  });

  it('writes nothing while no key is open', () => {
    key = null;
    open().put(CHAT, [ONE]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('says a write failed, without the words, and writes the list with the next change', () => {
    const files = open();
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new TypeError('Skip web-02');
    });
    expect(files.put(CHAT, [ONE])).toBe(false);
    expect(vi.mocked(console.warn).mock.calls).toEqual([['[chats] could not save the waiting messages of a chat; they are written with the next change', { name: 'TypeError' }]]);
    rename.mockRestore();
    expect(files.put(CHAT, [ONE, TWO])).toBe(true);
    expect(open().read(CHAT)).toEqual([ONE, TWO]);
  });

  it('refuses to read, and writes nothing over, a file it cannot read now', () => {
    open().put(CHAT, [ONE]);
    const files = open();
    const read = vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
      throw new RangeError('EIO');
    });
    expect(() => files.read(CHAT)).toThrow('The waiting messages of this chat could not be read. Try again.');
    expect(console.warn).toHaveBeenCalledWith('[chats] the waiting messages of a chat could not be read', { name: 'RangeError' });
    files.put(CHAT, [TWO]);
    read.mockRestore();
    expect(open().read(CHAT)).toEqual([ONE]);
  });
});

describe('removing files', () => {
  const planted = () => {
    plant({ v: 1, messages: [ONE] });
    plant({ v: 1, messages: [ONE] }, OTHER);
    for (const name of [`${CHAT}.marks`, 'notes.waiting', `${OTHER}.waiting.tmp`]) fs.writeFileSync(path.join(dir, name), 'not ours');
  };
  const left = () => fs.readdirSync(dir).sort();

  it('sweeps only the waiting files of chats that are gone', () => {
    planted();
    open().sweep();
    expect(left()).toEqual([`${CHAT}.waiting`, `${CHAT}.marks`, 'notes.waiting', `${OTHER}.waiting.tmp`].sort());
  });

  it('sweeps none of a chat that runs and has no file yet', () => {
    planted();
    inUse.add(OTHER);
    open().sweep();
    expect(left()).toContain(`${OTHER}.waiting`);
  });

  it('needs no folder', () => {
    fs.rmSync(dir, { recursive: true });
    expect(() => open().sweep()).not.toThrow();
  });

  it('removes one chat\'s with what it knew of it', () => {
    planted();
    const files = open();
    files.put(CHAT, [ONE, TWO]);
    files.remove(CHAT);
    files.again(CHAT);
    expect(left()).not.toContain(`${CHAT}.waiting`);
    expect(left()).toContain(`${OTHER}.waiting`);
    expect(files.read(CHAT)).toEqual([]);
  });

  it('removes all of them, and can write the lists of this run again', () => {
    planted();
    const files = open();
    files.put(CHAT, [ONE, TWO]);
    files.removeAll();
    expect(left()).toEqual([`${CHAT}.marks`, 'notes.waiting', `${OTHER}.waiting.tmp`].sort());
    files.again(CHAT);
    expect(open().read(CHAT)).toEqual([ONE, TWO]);
  });
});

describe('the waiting messages a chat already shows', () => {
  it('are those its messages name, and nothing else is read as a name', () => {
    const events = [
      { type: 'user_message', text: 'a', waitingIds: ['w-1', 'w-2'] },
      { type: 'user_message', text: 'b' },
      { type: 'user_message', text: 'c', waitingIds: 'w-3' },
      { type: 'notice', text: 'd', waitingIds: ['w-4'] },
    ] as unknown as ChatEvent[];
    expect([...shownWaiting(events)]).toEqual(['w-1', 'w-2']);
  });
});

describe('the words as they are kept', () => {
  const keep = (scrub: () => ((text: string) => string) | null, text: string) => savedWaiting({ store: () => ({ waiting: async () => [], saveWaiting: () => true }), scrub }).keep(text);

  it('are the user\'s while no secret is in them, and marked once one was taken out', () => {
    expect(keep(() => null, 'Skip web-02')).toStrictEqual({ text: 'Skip web-02' });
    expect(keep(() => (t) => t.replace('hunter2', '***'), 'Skip web-02')).toStrictEqual({ text: 'Skip web-02' });
    expect(keep(() => (t) => t.replace('hunter2', '***'), 'use hunter2')).toStrictEqual({ text: 'use ***', masked: true });
    expect(keep(() => null, 'use !!hunter2!!').text).not.toContain('hunter2');
  });
});
