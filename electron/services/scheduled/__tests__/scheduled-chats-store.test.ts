// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createScheduledChatsStore } from '../scheduled-chats-store.js';
import type { ScheduledChat } from '../scheduled-chat.js';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const chat: ScheduledChat = {
  id: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11',
  ownerId: 'user-1',
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  model: null,
  effort: null,
  approvalMode: 'ask',
  reach: { kind: 'all' },
  memoryOff: false,
  timing: { kind: 'daily', hour: 9, minute: 0 },
  paused: false,
  createdAt: 1,
  since: 1,
  lastRunChatId: null,
};

let dir: string;
let secureStore: FakeSecureStore;
let usable: boolean;

const open = () => createScheduledChatsStore({ secureStore, storeUsable: async () => usable, dir: () => dir });
const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-scheduled-')), 'scheduled');
  secureStore = fakeSecureStore();
  usable = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('the scheduled chats store', () => {
  it('keeps the scheduled chats across a restart', async () => {
    await open().save([chat]);
    expect(await open().load()).toEqual([chat]);
  });

  it('is empty before anything was saved', async () => {
    expect(await open().load()).toEqual([]);
  });

  it('saves them encrypted under a key the OS secure store seals, in files only the user can open', async () => {
    await open().save([chat]);
    expect(files()).toEqual(['scheduled-chats', 'scheduled.key']);
    const onDisk = fs.readFileSync(path.join(dir, 'scheduled-chats'), 'utf8');
    expect(onDisk).not.toContain('nas-01');
    expect(onDisk).not.toContain('Backup check');
    expect(fs.statSync(path.join(dir, 'scheduled-chats')).mode & 0o777).toBe(0o600);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  });

  it('keeps them in memory only, touching no file, when the OS secure store cannot be used', async () => {
    usable = false;
    const store = open();
    await store.save([chat]);
    expect(await store.load()).toEqual([chat]);
    expect(files()).toEqual([]);
  });

  it('leaves the saved file alone when its key no longer opens, keeping changes in memory', async () => {
    await open().save([chat]);
    const before = fs.readFileSync(path.join(dir, 'scheduled-chats'));
    secureStore.decryptFails = true;
    const store = open();
    expect(await store.load()).toEqual([]);
    await store.save([{ ...chat, name: 'Changed' }]);
    expect(fs.readFileSync(path.join(dir, 'scheduled-chats'))).toEqual(before);
    expect(await store.load()).toEqual([{ ...chat, name: 'Changed' }]);
  });

  it('never writes over a saved file whose key is gone, keeping changes in memory until the user starts over', async () => {
    await open().save([chat]);
    fs.rmSync(path.join(dir, 'scheduled.key'));
    const before = fs.readFileSync(path.join(dir, 'scheduled-chats'));
    const store = open();
    expect(await store.status()).toBe('unreadable');
    expect(await store.load()).toEqual([]);
    await store.save([{ ...chat, name: 'Changed' }]);
    expect(fs.readFileSync(path.join(dir, 'scheduled-chats'))).toEqual(before);
    expect(files()).toEqual(['scheduled-chats']);
    expect(await store.load()).toEqual([{ ...chat, name: 'Changed' }]);
  });

  it('never writes over a damaged file, keeping changes in memory until the user starts over', async () => {
    await open().save([chat]);
    fs.writeFileSync(path.join(dir, 'scheduled-chats'), 'not sealed');
    const store = open();
    expect(await store.status()).toBe('unreadable');
    expect(await store.load()).toEqual([]);
    await store.save([{ ...chat, name: 'Changed' }]);
    expect(fs.readFileSync(path.join(dir, 'scheduled-chats'), 'utf8')).toBe('not sealed');
    expect(await open().load()).toEqual([]);
  });

  it('treats a sealed file that is not a list as damaged', async () => {
    await open().save([chat]);
    await open().save({ not: 'a list' } as unknown as ScheduledChat[]);
    expect(await open().status()).toBe('unreadable');
  });

  it('starts over only when unreadable: the old file goes and what is in memory is saved under a new key', async () => {
    await open().save([chat]);
    fs.writeFileSync(path.join(dir, 'scheduled-chats'), 'not sealed');
    const store = open();
    await store.save([{ ...chat, name: 'Changed' }]);
    await store.startOver();
    expect(await store.status()).toBe('saved');
    expect(await open().load()).toEqual([{ ...chat, name: 'Changed' }]);
  });

  it('does nothing on start over while the saved file reads', async () => {
    await open().save([chat]);
    const store = open();
    await store.startOver();
    expect(await open().load()).toEqual([chat]);
  });

  it('rejects a failed durable write and retains the last saved value across a restart until a retry', async () => {
    const store = open();
    await store.save([chat]);
    fs.mkdirSync(path.join(dir, 'scheduled-chats.tmp'));
    await expect(store.save([{ ...chat, name: 'Changed' }])).rejects.toThrow('could not save');
    expect(await store.load()).toEqual([chat]);
    expect(await open().load()).toEqual([chat]);
    fs.rmdirSync(path.join(dir, 'scheduled-chats.tmp'));
    await store.save([{ ...chat, name: 'Changed again' }]);
    expect(await open().load()).toEqual([{ ...chat, name: 'Changed again' }]);
  });

  it('keeps them in memory until quit when a key cannot be made', async () => {
    secureStore.encryptFails = true;
    const store = open();
    await store.save([chat]);
    expect(await store.status()).toBe('not_saved');
    expect(await store.load()).toEqual([chat]);
    expect(files()).toEqual([]);
  });

  it('says not_saved when the OS secure store cannot be used', async () => {
    usable = false;
    expect(await open().status()).toBe('not_saved');
  });
});
