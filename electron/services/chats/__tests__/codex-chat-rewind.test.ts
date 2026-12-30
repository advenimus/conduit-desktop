// @vitest-environment node
// Rewind in a Codex chat, through the chat host, on the Codex stand-in replaying real recordings: a
// rewind forks the thread at the turn before the message, the original keeps every turn, and
// switching back resumes the original as it was.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentSessionTokens } from '../../agent-session-tokens.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { CodexChats } from '../../ai/codex/codex-chats.js';
import { ChatHost } from '../chat-host.js';
import { codexChatFactory, codexChatResumer } from '../codex-chat-factory.js';
import { resumePoint } from '../chat-record.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';
import { replyEnded } from '../../ai/codex/__tests__/codex-reply.js';
import { createCodexStandIn, type CodexStandIn } from '../../ai/codex/__tests__/codex-stand-in.js';


/** The thread and turns of the recordings `resume-part1`, `resume-part2` and `fork-rewind`. */
const ORIGINAL = '01a23a00-5519-7611-8a19-fc78cce1dd22';
const FIRST_TURN = '01a23a00-5552-7b61-927a-1161dc5197f9';
const FORK = '01a23a00-60f5-7441-9c58-321480a478e1';

/** The thread and first turn of the recordings `steer-part1`, `steer-part2` and `steer-fork-rewind`. */
const STEERED = '01a2c46c-4917-7111-b6e0-7f60a08a29a2';
const STEERED_TURN = '01a2c46c-495c-7390-85eb-981ef3ebd8df';
/** The message that opened that turn. */
const LOOK = 'JS const r = await tools.mcp__conduit_app__entry_info({entry_id: "11111111-1111-4111-8111-111111111111"}); text(JSON.stringify(r));';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function standIn(tapes: string[]): CodexStandIn {
  const s = createCodexStandIn({ tapes });
  cleanups.push(() => s.close());
  return s;
}

function codexHost(s: CodexStandIn) {
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(s.executable), HOME: home };
  const chats = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
    toolApproval: () => ({ canUseTool: async () => ({ behavior: 'allow' }), toolResult: () => {}, turnEnded: () => {}, end: () => {} }),
  });
  const published: ChatEventEnvelope[] = [];
  let n = 0;
  const host = new ChatHost(
    { codex: codexChatFactory(chats) },
    (envelope) => published.push(envelope),
    () => `00000000-0000-4000-8000-00000000000${++n}`,
    undefined,
    { codex: codexChatResumer(chats) },
    { now: () => 7, closeSessions: async () => {} },
  );
  cleanups.push(() => chats.dispose());
  cleanups.push(() => host.closeAll());
  const events = (): ChatEvent[] => published.map((p) => p.event).filter(isSavedEvent);
  const ids = () => events().flatMap((e) => (e.type === 'user_message' && e.id ? [e.id] : []));
  const replies = () => events().filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text.trim());
  /** Settles once Codex listed its models, so the app-server is idle again when the chat lets go of it. */
  const modelsListed = () => vi.waitFor(() => expect(published.some((p) => p.event.type === 'model')).toBe(true), { timeout: 5_000 });
  return { host, chats, events, ids, replies, modelsListed };
}

/** Sends a message and waits for its reply to end. */
async function say(host: ChatHost, chatId: string, text: string): Promise<void> {
  await host.send(chatId, host.typed(text));
  await replyEnded(() => host.isRunning(chatId));
}

const requests = (s: CodexStandIn, method: string) => s.state().log.filter((e) => e.kind === 'client' && e.method === method);

describe('rewinding a Codex chat', () => {
  it('forks the thread at the turn before the message, keeps the original whole, and goes on from the fork', async () => {
    const s = standIn(['resume-part1', 'fork-rewind']);
    const { host, events, ids, replies } = codexHost(s);
    const chatId = host.start('codex');
    await say(host, chatId, 'SAY first answer');
    await say(host, chatId, 'SAY second answer');

    await host.rewind(chatId, ids()[1], { closeSessions: false });
    const [fork] = requests(s, 'thread/fork');
    expect(fork.params).toMatchObject({ threadId: ORIGINAL, lastTurnId: FIRST_TURN, approvalsReviewer: 'user', sandbox: 'read-only' });
    expect(requests(s, 'thread/turns/list').map((r) => r.params.threadId)).toEqual([FORK, ORIGINAL]);
    expect(events().slice(-2)).toEqual([
      { type: 'rewound', id: '00000000-0000-4000-8000-000000000002', messageId: ids()[1], at: 7 },
      { type: 'conversation', id: FORK, model: null },
    ]);

    await say(host, chatId, 'SAY answer on the rewound branch');
    expect(requests(s, 'turn/start').at(-1)?.params.threadId).toBe(FORK);
    expect(replies()).toEqual(['first answer', 'second answer', 'answer on the rewound branch']);
    expect(resumePoint(events())).toEqual({ conversationId: FORK, model: null });
    expect(s.state().diverged).toBeNull();
  });

  it('switches back by resuming the original thread as it was, never forking it again', async () => {
    const s = standIn(['resume-part1', 'fork-rewind', 'resume-part2']);
    const { host, events, ids, replies } = codexHost(s);
    const chatId = host.start('codex');
    await say(host, chatId, 'SAY first answer');
    await say(host, chatId, 'SAY second answer');
    await host.rewind(chatId, ids()[1], { closeSessions: false });
    await say(host, chatId, 'SAY answer on the rewound branch');

    await host.switchBack(chatId, '00000000-0000-4000-8000-000000000002');
    expect(requests(s, 'thread/resume').map((r) => r.params.threadId)).toEqual([ORIGINAL]);
    expect(events().at(-1)).toEqual({ type: 'switched_back', id: '00000000-0000-4000-8000-000000000002', at: 7 });
    await say(host, chatId, 'SAY third answer after resume');
    expect(requests(s, 'turn/start').at(-1)?.params.threadId).toBe(ORIGINAL);
    expect(requests(s, 'thread/fork')).toHaveLength(1);
    expect(replies().at(-1)).toBe('third answer after resume');
    expect(resumePoint(events())).toEqual({ conversationId: ORIGINAL, model: null });
    expect(s.state().diverged).toBeNull();
  });

  it('goes back to before the first message without a fork: the next message starts a new thread', async () => {
    const s = standIn(['stream-reply', 'stream-reply']);
    const { host, events, ids } = codexHost(s);
    const chatId = host.start('codex');
    await say(host, chatId, 'SAY slow150 Hello from the stand-in model, streamed in parts.');
    await host.rewind(chatId, ids()[0], { closeSessions: false });
    expect(events().at(-1)?.type).toBe('rewound');
    expect(resumePoint(events())).toBeNull();
    await say(host, chatId, 'SAY slow150 Hello from the stand-in model, streamed in parts.');
    expect(requests(s, 'thread/start')).toHaveLength(2);
    expect(requests(s, 'thread/fork')).toEqual([]);
    expect(s.state().diverged).toBeNull();
  });
});

describe('rewinding a Codex chat that continued after a restart', () => {
  it('finds the turns of the messages from before the restart, and forks at the right one', async () => {
    const s = standIn(['resume-part1', 'resume-part2', 'fork-rewind']);
    const before = codexHost(s);
    const chatId = before.host.start('codex');
    await say(before.host, chatId, 'SAY first answer');
    await say(before.host, chatId, 'SAY second answer');
    const saved = before.events();
    before.host.closeAll();
    await before.chats.dispose();

    const after = codexHost(s);
    await after.host.resume(chatId, 'codex', resumePoint(saved)!, saved);
    await say(after.host, chatId, 'SAY third answer after resume');
    await after.host.rewind(chatId, before.ids()[1], { closeSessions: false });
    expect(requests(s, 'thread/fork')[0].params).toMatchObject({ threadId: ORIGINAL, lastTurnId: FIRST_TURN });
    await say(after.host, chatId, 'SAY answer on the rewound branch');
    expect(after.replies().at(-1)).toBe('answer on the rewound branch');
    expect(s.state().diverged).toBeNull();
  });

  it('refuses to go back when the saved messages do not match the thread\'s turns, and the chat goes on as it was', async () => {
    const s = standIn(['resume-part1', 'resume-part2']);
    const before = codexHost(s);
    const chatId = before.host.start('codex');
    await say(before.host, chatId, 'SAY first answer');
    await say(before.host, chatId, 'SAY second answer');
    const extra: ChatEvent = { type: 'user_message', id: 'never-reached-codex', text: 'lost' };
    const saved: ChatEvent[] = [...before.events(), extra, { type: 'turn_ended', outcome: 'error', message: 'Codex could not start the reply.' }];
    before.host.closeAll();
    await before.chats.dispose();

    const after = codexHost(s);
    await after.host.resume(chatId, 'codex', resumePoint(saved)!, saved);
    await expect(after.host.rewind(chatId, before.ids()[1], { closeSessions: false })).rejects.toThrow(
      'Codex could not go back to that message. The chat is as it was.',
    );
    await say(after.host, chatId, 'SAY third answer after resume');
    expect(after.replies().at(-1)).toBe('third answer after resume');
    expect(requests(s, 'thread/fork')).toEqual([]);
    expect(s.state().diverged).toBeNull();
  });
});

/** A chat whose first reply read a message mid-reply, then a second reply. */
async function steeredChat(tapes: string[]) {
  const s = standIn(tapes);
  const before = codexHost(s);
  const chatId = before.host.start('codex');
  await before.host.submit(chatId, before.host.typed(LOOK));
  await before.host.submit(chatId, before.host.typed('Skip web-02'));
  await replyEnded(() => before.host.isRunning(chatId));
  await say(before.host, chatId, 'SAY second answer');
  expect(before.events().filter((e) => e.type === 'user_message')).toMatchObject([{ text: LOOK }, { text: 'Skip web-02', midReply: true }, { text: 'SAY second answer' }]);
  expect(before.ids()).toHaveLength(2);
  return { s, before, chatId };
}

describe('rewinding a Codex chat around a message read mid-reply', () => {
  const forkedAt = (s: CodexStandIn) => requests(s, 'thread/fork').map((r) => [r.params.threadId, r.params.lastTurnId]);

  it('keeps the whole turn that read it when going back to the message after', async () => {
    const { s, before, chatId } = await steeredChat(['steer-part1', 'steer-fork-rewind']);
    await before.host.rewind(chatId, before.ids()[1], { closeSessions: false });
    expect(forkedAt(s)).toEqual([[STEERED, STEERED_TURN]]);
    await say(before.host, chatId, 'SAY answer on the rewound branch');
    expect(before.replies().join(' ')).toMatch(/answer on the rewound branch$/);
    expect(s.state().diverged).toBeNull();
  });

  it('does so also after a restart, when the turns are matched to the saved messages again', async () => {
    const { s, before, chatId } = await steeredChat(['steer-part1', 'steer-part2', 'steer-fork-rewind']);
    const saved = before.events();
    before.host.closeAll();
    await before.chats.dispose();

    const after = codexHost(s);
    await after.host.resume(chatId, 'codex', resumePoint(saved)!, saved);
    await after.modelsListed();
    await after.host.rewind(chatId, before.ids()[1], { closeSessions: false });
    expect(forkedAt(s)).toEqual([[STEERED, STEERED_TURN]]);
    await say(after.host, chatId, 'SAY answer on the rewound branch');
    expect(after.replies().join(' ')).toMatch(/answer on the rewound branch$/);
    expect(s.state().diverged).toBeNull();
  });
});
