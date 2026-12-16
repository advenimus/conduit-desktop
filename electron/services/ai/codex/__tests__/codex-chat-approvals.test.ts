// @vitest-environment node
// A Codex chat's tool calls go through the same approval rules as a Claude chat's: Codex asks before
// every call, and the chat's mode, its "This asset in this chat" answers or the user decide. Run on the
// Codex stand-in, whose app-server checks every answer against the recording.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentSessionTokens } from '../../../agent-session-tokens.js';
import { ApprovalQueue, type Answer, type Question } from '../../../approval-queue.js';
import { findInstall } from '../../providers/provider-check.js';
import type { ChatEvent } from '../../../chats/chat-events.js';
import { ChatApprovals } from '../../../chats/chat-approvals.js';
import { ChatToolApproval, type DescribedCall } from '../../../chats/chat-tool-approval.js';
import { ToolCallPasses, type PassBook } from '../../../chats/tool-call-passes.js';
import { toolCallClass } from '../../tool-classes.js';
import { CodexChats } from '../codex-chats.js';
import { replied, replyEnded } from './codex-reply.js';

interface CodexStandIn {
  executable: string;
  state(): { diverged: string | null; log: Array<Record<string, any>> };
  close(): void;
}
const { createCodexStandIn } = (await import('../../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createCodexStandIn(opts: { tapes: string[] }): CodexStandIn;
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const CHAT = { id: 'chat-1', name: 'Patch the web servers' };
const VAULT = { id: 'vault-a', name: 'Northwind IT' };

function describeCall(tool: string, input: Record<string, unknown>): DescribedCall {
  const toolClass = toolCallClass(tool, input);
  const entry = typeof input.entry_id === 'string' ? input.entry_id : typeof input.credential_id === 'string' ? input.credential_id : null;
  return {
    kind: 'ask',
    toolClass,
    vault: VAULT,
    targetId: entry,
    assetId: entry === null ? null : `entry:${entry}`,
    detail: { type: 'tool_call', tool, tool_class: toolClass, target: entry, summary: null },
  };
}

/** The pass book of each chat token, with what opened and closed in it. */
class WatchedPasses extends ToolCallPasses {
  readonly log: string[] = [];
  readonly tokens: string[] = [];
  override register(token: string, chat: () => { id: string; name: string }): PassBook {
    this.tokens.push(token);
    const book = super.register(token, chat);
    return {
      ...book,
      open: (pass) => {
        this.log.push(`open ${pass.tool} ${pass.toolUseId}`);
        book.open(pass);
      },
      close: (id) => {
        this.log.push(`close ${id}`);
        book.close(id);
      },
      closeAll: () => {
        this.log.push('close all');
        book.closeAll();
      },
    };
  }
}

function setUp(tapes: string[]) {
  const s = createCodexStandIn({ tapes });
  cleanups.push(() => s.close());
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(s.executable), HOME: home };
  const queue = new ApprovalQueue();
  const passes = new WatchedPasses();
  const rules = new ChatApprovals();
  const events: ChatEvent[] = [];
  const tokens = new AgentSessionTokens();
  const host = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens,
    toolApproval: (token, chat, emit) =>
      new ChatToolApproval({ chat, agentName: 'Codex', describe: describeCall, asksItself: () => false, queue, passes: passes.register(token, chat), rules, emit }),
  });
  cleanups.push(() => host.dispose());
  rules.begin(CHAT.id, 'ask', () => {});
  const start = () => host.start({ model: null, onEvent: (e) => events.push(e), chat: () => CHAT });
  return { s, host, queue, passes, rules, events, tokens, start };
}

async function nextQuestion(queue: ApprovalQueue): Promise<Question> {
  await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1), { timeout: 5_000 });
  return queue.listPending()[0];
}

/** Sends a message; when `answer` is given, waits for its question and answers it. Returns the question. */
async function turn(chat: { send(text: string): Promise<void>; readonly running: boolean }, queue: ApprovalQueue, text: string, answer?: Answer): Promise<Question | null> {
  const sent = chat.send(text);
  let asked: Question | null = null;
  if (answer) {
    asked = await nextQuestion(queue);
    queue.answer(asked.request_id, answer);
  }
  await sent;
  await replyEnded(() => chat.running);
  expect(queue.listPending()).toEqual([]);
  return asked;
}

const answersSent = (s: CodexStandIn) => s.state().log.filter((e) => e.kind === 'client' && e.method === null).map((e) => e.result);
const ACCEPT = { action: 'accept', content: null, _meta: null };
const DECLINE = { action: 'decline', content: null, _meta: null };

describe('a Codex chat\'s tool calls', () => {
  it("tie each question to its tool call: the item's row is in the chat before its question, and the question carries the item's id", async () => {
    const { queue, events, start } = setUp(['codex-chat-modes']);
    const chat = await start();
    const sent = chat.send('Look at web-01.');
    const asked = await nextQuestion(queue);
    const row = events.find((e) => e.type === 'tool_call');
    expect(row).toMatchObject({ type: 'tool_call', name: 'entry_info' });
    expect(asked.tool_call_id).toBe((row as { id: string }).id);
    expect(events.findIndex((e) => e.type === 'tool_call')).toBeLessThan(events.findIndex((e) => e.type === 'question'));
    queue.answer(asked.request_id, { choice: 'once' });
    await sent;
    await replyEnded(() => chat.running);
  });

  it('ask exactly as the chat\'s mode and This asset answers decide, like a Claude chat\'s', async () => {
    const { s, queue, rules, events, start } = setUp(['codex-chat-modes']);
    const chat = await start();

    const look = await turn(chat, queue, 'Look at web-01.', { choice: 'asset_in_chat' });
    expect([look?.kind, look?.choices, look?.mode, look?.agent_name, look?.chat]).toEqual(['normal', ['once', 'asset_in_chat', 'deny'], 'ask', 'Codex', CHAT]);
    expect(look?.detail).toMatchObject({ tool: 'entry_info', tool_class: 'look' });
    const change = await turn(chat, queue, 'Note that web-01 is patched.', { choice: 'once' });
    expect(change?.detail).toMatchObject({ tool: 'entry_update_notes', tool_class: 'act' });
    await turn(chat, queue, 'Look at web-01 again.');

    rules.setMode(CHAT.id, 'ask_for_changes');
    await turn(chat, queue, 'Look at db-01.');
    expect((await turn(chat, queue, 'Note on db-01 that it is tuned.', { choice: 'asset_in_chat' }))?.mode).toBe('ask_for_changes');
    await turn(chat, queue, 'Note on db-01 that it is tuned again.');

    rules.setMode(CHAT.id, 'full_auto');
    await turn(chat, queue, 'Note on app-01 that it runs by itself.');
    const always = await turn(chat, queue, 'Delete the old credential.', { choice: 'deny', note: 'keep it' });
    expect([always?.kind, always?.choices]).toEqual(['always_ask', ['once', 'deny']]);

    expect(answersSent(s)).toEqual([ACCEPT, ACCEPT, ACCEPT, ACCEPT, ACCEPT, ACCEPT, ACCEPT, DECLINE]);
    expect(s.state().diverged).toBeNull();
    const calls = events.filter((e) => e.type === 'tool_call').map((e) => (e as { id: string }).id);
    const asked = events.filter((e) => e.type === 'question').map((e) => (e as { id: string }).id);
    expect(asked).toEqual([calls[0], calls[1], calls[4], calls[7]]);
    expect(events.filter((e) => e.type === 'question_answered').map((e) => (e as { choice: string }).choice)).toEqual(['asset_in_chat', 'once', 'asset_in_chat', 'deny']);
  });

  it('run in the main process only under the pass the answer opened, which ends with the call\'s result', async () => {
    const { s, queue, passes, rules, events, start } = setUp(['codex-chat-modes']);
    rules.setMode(CHAT.id, 'full_auto');
    const chat = await start();
    await turn(chat, queue, 'Look at web-01.');
    const call = (events.find((e) => e.type === 'tool_call') as { id: string }).id;
    expect(passes.log).toEqual([`open entry_info ${call}`, `close ${call}`, 'close all']);
    expect(s.state().diverged).toBeNull();
  });

  it('are Conduit\'s own chat\'s for the main process while the chat is open, and refused once it closed', async () => {
    const { passes, start } = setUp(['codex-chat-modes']);
    const chat = await start();
    const [token] = passes.tokens;
    expect(passes.chatOf(token)).toEqual(CHAT);
    expect(passes.ended(token)).toBe(false);
    chat.close();
    expect(passes.chatOf(token)).toBeNull();
    expect(passes.ended(token)).toBe(true);
  });

  it('wait for the user\'s answer with no time limit', async () => {
    const { s, queue, rules, start } = setUp(['codex-chat-modes']);
    rules.setMode(CHAT.id, 'ask_for_changes');
    const chat = await start();
    // A Look runs in this mode; the change after it asks.
    await turn(chat, queue, 'Look at web-01.');
    await chat.send('Note that web-01 is patched.');
    const question = await nextQuestion(queue);
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(3 * 24 * 60 * 60 * 1000);
    vi.useRealTimers();
    expect(chat.running).toBe(true);
    expect(queue.listPending()).toHaveLength(1);
    queue.answer(question.request_id, { choice: 'once' });
    await replyEnded(() => chat.running);
    expect(answersSent(s)).toEqual([ACCEPT, ACCEPT]);
  });

  it('take their question down when Codex stops, and run nothing', async () => {
    const { queue, events, start } = setUp(['process-dies-mid-approval-conduit']);
    const chat = await start();
    await replied(chat, 'Note that web-01 is patched.');
    const call = (events.find((e) => e.type === 'tool_call') as { id: string }).id;
    await vi.waitFor(() => expect(events.filter((e) => e.type === 'question_taken_down')).toEqual([{ type: 'question_taken_down', id: call, reason: 'process_ended' }]));
    expect(events.filter((e) => e.type === 'question').map((e) => (e as { id: string }).id)).toEqual([call]);
    expect(events).toContainEqual({ type: 'ended', message: 'Codex stopped working on this chat' });
    expect(queue.listPending()).toEqual([]);
  });
});

describe('the other requests Codex makes in a chat', () => {
  it('are said no to, granting nothing and never "always", so the chat never hangs', async () => {
    const { s, events, start } = setUp(['other-requests-declined']);
    const chat = await start();
    await replied(chat, 'SAY change a file');
    expect(answersSent(s)).toEqual([
      { decision: 'decline' },
      { permissions: {}, scope: 'turn' },
      undefined,
      { decision: 'decline' },
    ]);
    expect(events.filter((e) => e.type === 'notice').map((e) => (e as { text: string }).text)).toEqual([
      'Codex asked to run a command on this computer. Conduit chats never run commands here, so it said no.',
      'Codex asked for more access on this computer. Conduit chats never give it more, so it said no.',
      'Codex asked to change files on this computer. Conduit chats never change files, so it said no.',
    ]);
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect(s.state().diverged).toBeNull();
  });
});
