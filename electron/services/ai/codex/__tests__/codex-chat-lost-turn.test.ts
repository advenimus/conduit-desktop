// @vitest-environment node
// A Codex turn that did not stop: its chat goes on without it, on a conversation the turn cannot reach,
// while the chats it shares the app-server with keep theirs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEvent } from '../../../chats/chat-events.js';
import { FakeAppServer } from './fake-app-server.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawn = () => new FakeAppServer();
  return { ...actual, default: { ...actual, spawn }, spawn };
});

const { CodexChats } = await import('../codex-chats.js');
const { AgentSessionTokens } = await import('../../../agent-session-tokens.js');

const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Lets every answer on its way arrive. */
const rest = async () => {
  for (let i = 0; i < 20; i++) await settle();
};

const cleanups: Array<() => unknown> = [];
beforeEach(() => {
  FakeAppServer.started.length = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  vi.useRealTimers();
  for (const server of FakeAppServer.started) server.stuck = false;
  for (const c of cleanups.splice(0).reverse()) await c();
  vi.restoreAllMocks();
});

function setUp() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-codex-lost-'));
  cleanups.push(() => fs.rmSync(folder, { recursive: true, force: true }));
  const agents = new AgentSessionTokens();
  const envs: Array<Readonly<Record<string, string>>> = [];
  const chats = new CodexChats({
    install: async () => ({ path: 'codex', env: {}, chatStart: { allowed: true } }),
    chatFolder: path.join(folder, 'codex-chat'),
    conduitServer: (toolEnv) => {
      envs.push(toolEnv);
      return { command: 'node', args: [], env: { ...toolEnv } };
    },
    tokens: agents,
  });
  cleanups.push(() => chats.dispose());
  const open = async (threadId?: string) => {
    const events: ChatEvent[] = [];
    const options = { model: null, onEvent: (e: ChatEvent) => events.push(e) };
    const chat = threadId === undefined ? await chats.start(options) : (await chats.resume({ ...options, threadId })).chat;
    return { chat, events, toolEnv: envs.at(-1)! };
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  /** Whether Conduit still knows the agent whose tool server runs with this environment. */
  const known = (toolEnv: Readonly<Record<string, string>>) => Object.values(toolEnv).some((value) => agents.isValid(value));
  return { chats, known, open, server: () => FakeAppServer.started.at(-1)! };
}

/** Two chats on one app-server, one with a finished reply and one that Codex does not stop. */
async function lostTurn() {
  const w = setUp();
  const other = await w.open();
  const first = await w.open();
  const server = w.server();
  await first.chat.send('Look at web-01');
  server.endTurn(first.chat.threadId);
  await rest();
  await first.chat.send('And web-02');
  server.unanswered.add('turn/interrupt');
  const stopped = first.chat.interrupt();
  await vi.advanceTimersByTimeAsync(4000);
  await stopped;
  await rest();
  return { ...w, server, other, first };
}

/** A message stopped while Codex does not say whether it started a turn for it. */
async function lostMessage(w: ReturnType<typeof setUp>, chat: Awaited<ReturnType<ReturnType<typeof setUp>['open']>>['chat']) {
  w.server().unanswered.add('turn/start');
  const stop = new AbortController();
  const sent = chat.send('And web-02', 'And web-02', stop.signal);
  sent.catch(() => {});
  stop.abort();
  await vi.advanceTimersByTimeAsync(4000);
  await expect(sent).rejects.toThrow();
  w.server().unanswered.clear();
  await rest();
}

describe('a Codex turn that did not stop', () => {
  it('has its agent forgotten at once, and its chat goes on in a copy of the conversation with a new one', async () => {
    const { known, open, server, first, other } = await lostTurn();
    expect(first.events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect([known(first.toolEnv), known(other.toolEnv)]).toEqual([false, true]);

    const again = await open(first.chat.threadId);
    expect(server.sent('thread/resume')).toEqual([]);
    expect(server.sent('thread/fork')).toMatchObject([{ threadId: first.chat.threadId, approvalPolicy: 'on-request', sandbox: 'read-only' }]);
    expect(server.sent('thread/fork')[0]).not.toHaveProperty('lastTurnId');
    expect(again.events[0]).toEqual({ type: 'conversation', id: again.chat.threadId, model: null });
    expect(server.threads.get(again.chat.threadId)!.toolEnv).toEqual(again.toolEnv);
    expect(known(again.toolEnv)).toBe(true);
    await again.chat.send('Carry on');
    expect(server.sent('turn/start').at(-1)!.threadId).toBe(again.chat.threadId);
    expect(FakeAppServer.started).toHaveLength(1);
  });

  it('is asked to stop until Codex confirms it, and its thread is then opened as it is', async () => {
    const { open, server, first } = await lostTurn();
    const asked = server.sent('turn/interrupt').length;
    await vi.advanceTimersByTimeAsync(60_000);
    await rest();
    expect(server.sent('turn/interrupt').length).toBeGreaterThan(asked);
    server.unanswered.clear();
    server.answer('turn/interrupt');
    server.endTurn(first.chat.threadId, 'interrupted');
    await rest();
    const again = await open(first.chat.threadId);
    expect(again.chat.threadId).toBe(first.chat.threadId);
    expect(server.sent('thread/fork')).toEqual([]);
    expect(server.threads.get(again.chat.threadId)!.toolEnv).toEqual(again.toolEnv);
    const total = server.sent('turn/interrupt').length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(server.sent('turn/interrupt')).toHaveLength(total);
  });

  it('that may hold a message the user got back is left out of the conversation with it', async () => {
    const w = setUp();
    await w.open();
    const { chat } = await w.open();
    await chat.send('Look at web-01');
    w.server().endTurn(chat.threadId);
    await rest();
    await lostMessage(w, chat);
    expect(w.server().sent('turn/interrupt')).toEqual([{ threadId: chat.threadId, turnId: '' }]);
    await w.open(chat.threadId);
    expect(w.server().sent('thread/fork')).toMatchObject([{ threadId: chat.threadId, lastTurnId: `${chat.threadId}-turn-1` }]);
  });

  it('that may hold the first message leaves nothing to go on from, so the next message starts a conversation', async () => {
    const w = setUp();
    await w.open();
    const { chat } = await w.open();
    await lostMessage(w, chat);
    const again = await w.open(chat.threadId);
    expect(w.server().sent('thread/start')).toHaveLength(3);
    expect(again.events[0]).toEqual({ type: 'conversation', id: again.chat.threadId, model: null });
  });
});

describe('the app-server Codex chats share', () => {
  it('stays while it answers any chat, whatever one turn does', async () => {
    const { server, other } = await lostTurn();
    await vi.advanceTimersByTimeAsync(10_000);
    await rest();
    expect(server.gone).toBe(false);
    await other.chat.send('Still there?');
    expect(other.events.at(-1)).toMatchObject({ type: 'user_message' });
  });

  it('is ended when it answers nothing at all: its chats end, and the next message starts a new one', async () => {
    const w = setUp();
    const other = await w.open();
    const first = await w.open();
    const server = w.server();
    await first.chat.send('Look at web-01');
    server.unanswered.add('all');
    server.stuck = true;
    const stopped = first.chat.interrupt();
    await vi.advanceTimersByTimeAsync(4000);
    await stopped;
    const reopening = w.open(first.chat.threadId);
    await vi.advanceTimersByTimeAsync(3000);
    await rest();
    expect(server.gone).toBe(true);
    expect(other.events.at(-1)).toEqual({ type: 'ended', message: 'Codex stopped working on this chat' });
    expect((await reopening).chat.threadId).toBe(first.chat.threadId);
    expect(FakeAppServer.started).toHaveLength(2);
  });

  it('is killed when it does not go after its last chat let go of it', async () => {
    const w = setUp();
    const only = await w.open();
    const server = w.server();
    server.stuck = true;
    only.chat.close();
    await rest();
    expect(server.gone).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(server.gone).toBe(true);
  });

  it('opens a thread it still holds from an earlier opening with the new settings, so its tools are served', async () => {
    const w = setUp();
    await w.open();
    const first = await w.open();
    first.chat.close();
    const again = await w.open(first.chat.threadId);
    expect(w.server().threads.get(first.chat.threadId)!.toolEnv).toEqual(again.toolEnv);
  });
});
