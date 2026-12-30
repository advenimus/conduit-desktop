// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import { chatRecorder } from '../chat-recorder.js';
import { createSavedChats, type SavedChats } from '../saved-chats.js';
import { WITHHELD } from '../chat-redaction.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const SECRET = 'Tr0ub4dor-and-3';
const IDS = ['0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10', '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10'];

/** A provider chat that echoes what it is sent, the way a provider stand-in replies. */
class EchoChat implements ProviderChat {
  running = false;
  constructor(private readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.emit({ type: 'user_message', text });
    this.emit({ type: 'tool_call', id: 'toolu_1', name: 'mcp__conduit__terminal_execute', input: { command: `login ${text}` } });
    this.emit({ type: 'tool_result', id: 'toolu_1', output: `typed ${text}`, isError: false });
    this.emit({ type: 'text_delta', text: `You said ${text}` });
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
}

let dir: string;
let owner: string | null;
let vaultOpen: boolean;
let scrubFails: boolean;
let store: SavedChats;
let published: ChatEventEnvelope[];

function host() {
  let n = 0;
  const recorder = chatRecorder({
    store: () => store,
    ownerId: () => owner,
    now: () => 1000,
    scrub: () => {
      if (scrubFails) throw new Error('the vault list could not be read');
      return vaultOpen ? (text) => text.split(SECRET).join('[password: db]') : null;
    },
  });
  return new ChatHost(
    { claude: (_id, emit) => new EchoChat(emit) },
    (envelope) => {
      recorder.record(envelope);
      published.push(envelope);
    },
    () => IDS[n++],
    recorder.started,
  );
}

/** A new store on the same folder, once everything published so far is written: as after a restart. */
async function reopen() {
  await store.status();
  return createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => 0 });
}

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-rec-')), 'saved');
  owner = 'user-1';
  vaultOpen = true;
  scrubFails = false;
  published = [];
  store = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => 1000 });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

const allFiles = () => fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('\n');

describe('chats saved as they go', () => {
  it('saves every event a chat publishes, with the provider and the account that started it', async () => {
    const h = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('hello'));
    const saved = await store.read(chatId, 'user-1');
    expect(saved?.header).toEqual({ chatId, provider: 'claude', ownerId: 'user-1', createdAt: 1000 });
    expect(saved?.events).toEqual(published.map((e) => e.event));
  });

  it('never writes a known secret value to disk, and the saved chat reads with it scrubbed', async () => {
    const h = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed(`the db password is ${SECRET}`));
    expect(published[0].event).toEqual({ type: 'user_message', text: `the db password is ${SECRET}` });
    const saved = await store.read(chatId, 'user-1');
    expect(JSON.stringify(saved)).not.toContain(SECRET);
    expect(saved?.events[0]).toEqual({ type: 'user_message', text: 'the db password is [password: db]' });
    expect(saved?.events[1]).toMatchObject({ input: { command: 'login the db password is [password: db]' } });
    expect(allFiles()).not.toContain(SECRET);
    expect(allFiles()).not.toContain('password');
  });

  it('scrubs a secret the reply streamed in parts, saving the streamed text whole once the reply moves on', async () => {
    const recorder = chatRecorder({ store: () => store, ownerId: () => owner, now: () => 1000, scrub: () => (text) => text.split(SECRET).join('[password: db]') });
    recorder.started(IDS[0], 'claude');
    for (const part of ['It is ', SECRET.slice(0, 5), SECRET.slice(5), '.']) recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: part } });
    expect((await store.read(IDS[0], 'user-1'))).toBeNull();
    recorder.record({ chatId: IDS[0], event: { type: 'turn_ended', outcome: 'done' } });
    expect((await store.read(IDS[0], 'user-1'))?.events).toEqual([
      { type: 'text_delta', text: 'It is [password: db].' },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    expect(allFiles()).not.toContain(SECRET.slice(0, 5));
  });

  it('tells a read the reply text still streaming, scrubbed, and the number of the last event, without saving it', async () => {
    const recorder = chatRecorder({ store: () => store, ownerId: () => owner, now: () => 1000, scrub: () => (text) => text.split(SECRET).join('[password: db]') });
    recorder.started(IDS[0], 'claude');
    expect(recorder.record({ chatId: IDS[0], event: { type: 'user_message', text: 'what is it' } })).toBe(1);
    expect(recorder.unsaved(IDS[0])).toEqual({ seq: 1, streaming: null });
    for (const part of [`It is ${SECRET}`, ' and']) recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: part } });
    expect(recorder.unsaved(IDS[0])).toEqual({ seq: 3, streaming: { type: 'text_delta', text: 'It is [password: db] and' } });
    expect((await store.read(IDS[0], 'user-1'))?.events).toEqual([{ type: 'user_message', text: 'what is it' }]);
    expect(recorder.unsaved(IDS[1])).toEqual({ seq: 0, streaming: null });

    // A secret that straddles the read is still saved scrubbed, because the read saved nothing.
    recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: ` ${SECRET.slice(0, 4)}` } });
    expect(recorder.unsaved(IDS[0]).seq).toBe(4);
    recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: SECRET.slice(4) } });
    recorder.record({ chatId: IDS[0], event: { type: 'turn_ended', outcome: 'done' } });
    expect((await store.read(IDS[0], 'user-1'))?.events[1]).toEqual({ type: 'text_delta', text: 'It is [password: db] and [password: db]' });
    expect(allFiles()).not.toContain(SECRET.slice(0, 4));
  });

  it('saves streamed thinking text whole and scrubbed, apart from the reply text around it', async () => {
    const recorder = chatRecorder({ store: () => store, ownerId: () => owner, now: () => 1000, scrub: () => (text) => text.split(SECRET).join('[password: db]') });
    recorder.started(IDS[0], 'claude');
    const record = (event: ChatEvent) => recorder.record({ chatId: IDS[0], event });
    record({ type: 'text_delta', text: 'Let me check.' });
    record({ type: 'thinking' });
    for (const part of ['It is ', SECRET.slice(0, 5), SECRET.slice(5)]) record({ type: 'thinking_delta', text: part });
    record({ type: 'text_delta', text: 'Done' });
    record({ type: 'text_delta', text: '.' });
    record({ type: 'turn_ended', outcome: 'done' });
    expect((await store.read(IDS[0], 'user-1'))?.events).toEqual([
      { type: 'text_delta', text: 'Let me check.' },
      { type: 'thinking' },
      { type: 'thinking_delta', text: 'It is [password: db]' },
      { type: 'text_delta', text: 'Done.' },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    expect(allFiles()).not.toContain(SECRET.slice(0, 5));
  });

  it('keeps streamed text of each chat apart, and saves what is still streaming when the app quits', async () => {
    const recorder = chatRecorder({ store: () => store, ownerId: () => owner, now: () => 1000, scrub: () => null });
    recorder.started(IDS[0], 'claude');
    recorder.started(IDS[1], 'codex');
    recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: 'one ' } });
    recorder.record({ chatId: IDS[1], event: { type: 'text_delta', text: 'two' } });
    recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: 'more' } });
    recorder.flushAll();
    recorder.flushAll();
    expect((await store.read(IDS[0], 'user-1'))?.events).toEqual([{ type: 'text_delta', text: 'one more' }]);
    expect((await store.read(IDS[1], 'user-1'))?.events).toEqual([{ type: 'text_delta', text: 'two' }]);
  });

  it('saves nothing the chats say as the app closes them, so a chat working at the quit reads back as working', async () => {
    const recorder = chatRecorder({ store: () => store, ownerId: () => owner, now: () => 1000, scrub: () => null });
    recorder.started(IDS[0], 'claude');
    recorder.record({ chatId: IDS[0], event: { type: 'user_message', text: 'hi' } });
    recorder.record({ chatId: IDS[0], event: { type: 'text_delta', text: 'work' } });
    recorder.stop();
    recorder.record({ chatId: IDS[0], event: { type: 'question_taken_down', id: 't1', reason: 'chat_closed' } });
    recorder.record({ chatId: IDS[0], event: { type: 'ended' } });
    recorder.started(IDS[1], 'codex');
    recorder.record({ chatId: IDS[1], event: { type: 'user_message', text: 'late' } });
    expect((await store.read(IDS[0], 'user-1'))?.events).toEqual([{ type: 'user_message', text: 'hi' }, { type: 'text_delta', text: 'work' }]);
    expect(await store.read(IDS[1], 'user-1')).toBeNull();
  });

  it('withholds the text of an event that could not be checked for secrets', async () => {
    scrubFails = true;
    const h = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed(SECRET));
    const saved = await store.read(chatId, 'user-1');
    expect(saved?.events[0]).toEqual({ type: 'user_message', text: WITHHELD });
    expect(JSON.stringify(saved)).not.toContain(SECRET);
  });

  it('keeps each account to its own chats', async () => {
    const h = host();
    const first = h.start('claude');
    await h.send(first, h.typed('from user 1'));
    owner = 'user-2';
    const second = h.start('claude');
    await h.send(second, h.typed('from user 2'));
    const later = await reopen();
    expect((await later.list('user-1')).chats.map((c) => c.title)).toEqual(['from user 1']);
    expect((await later.list('user-2')).chats.map((c) => c.title)).toEqual(['from user 2']);
    expect(await later.read(first, 'user-2')).toBeNull();
  });

  it('survives a restart: a new store reads what the chat said', async () => {
    const h = host();
    const chatId = h.start('claude');
    await h.send(chatId, h.typed('remember APPLE'));
    expect((await (await reopen()).read(chatId, 'user-1'))?.events.map((e) => e.type)).toEqual(['user_message', 'tool_call', 'tool_result', 'text_delta', 'turn_ended']);
  });
});
