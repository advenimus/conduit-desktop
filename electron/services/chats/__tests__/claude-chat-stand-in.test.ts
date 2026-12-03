// @vitest-environment node
// A Claude chat on the real Agent SDK, with the provider stand-in as the user's Claude Code: the
// install check finds it, the chat starts it once, and each sent message gets its reply in order.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { query, type Query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat } from '../claude-chat.js';
import { applyChatEvents, newTranscript, type ChatEvent } from '../chat-events.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { AgentSessionTokens } from '../../agent-session-tokens.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { toolCallClass } from '../../ai/tool-classes.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';
import type { ApprovalMode } from '../../ai/approval-mode.js';
import type { ToolClass } from '../../ai/tool-classes.js';

interface ClaudeStandIn { executable: string; state(): { diverged: string | null; log: Array<{ kind: string; args?: string[] }> }; close(): void }
const { createClaudeStandIn } = (await import('../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): ClaudeStandIn;
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function folder(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The query, with every message the chat reads from it kept for the test. */
function watched(q: Query, seen: SDKMessage[]): Query {
  return new Proxy(q, {
    get(target, prop) {
      if (prop === Symbol.asyncIterator) {
        return () => {
          const it = target[Symbol.asyncIterator]();
          return {
            next: async () => {
              const r = await it.next();
              if (!r.done) seen.push(r.value);
              return r;
            },
            return: (v?: unknown) => it.return!(v as void),
          };
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const VAULT = { id: 'vault-a', name: 'Northwind IT' };
/** The probe tools the mode recordings call, by the class they stand for. */
const PROBE_CLASSES: Readonly<Record<string, ToolClass>> = { list_hosts: 'look', echo: 'act', delete_entry: 'always-ask' };

function assetOf(input: Record<string, unknown>): string | null {
  const id = input.entry_id ?? input.credential_id ?? input.id;
  return typeof id === 'string' ? `entry:${id}` : null;
}

function startChat(tapes: string[], mode: ApprovalMode = 'ask') {
  const standIn = createClaudeStandIn({ tapes });
  cleanups.push(() => standIn.close());
  const tokens = new AgentSessionTokens();
  const queue = new ApprovalQueue();
  const passes = new ToolCallPasses();
  const rules = new ChatApprovals();
  rules.begin('chat-1', mode, () => {});
  const events: ChatEvent[] = [];
  const seen: SDKMessage[] = [];
  let live: Query | undefined;
  const turnEnds: Array<() => void> = [];
  const workDir = folder();
  const chat = new ClaudeChat(
    {
      query: (args) => (live = watched(query(args), seen)),
      findInstall: () => findInstall('claude', { env: { PATH: path.dirname(standIn.executable), HOME: os.homedir() }, home: folder(), systemFolders: [] }),
      conduitServer: (tokenEnv) => ({ type: 'stdio', command: process.execPath, args: ['-e', ''], env: { ...tokenEnv } }),
      tokens,
      workDir,
      instructions: 'You are an agent inside Conduit.',
      chatId: 'chat-1',
      toolApproval: (token, chatRef, record) =>
        new ChatToolApproval({
          chat: chatRef,
          agentName: 'Claude',
          describe: (tool, input) => {
            const toolClass = PROBE_CLASSES[tool] ?? toolCallClass(tool, input);
            return {
              kind: 'ask',
              toolClass,
              vault: VAULT,
              targetId: null,
              assetId: assetOf(input),
              detail: { type: 'tool_call', tool, tool_class: toolClass, target: null, summary: String(input.text ?? '') },
            };
          },
          asksItself: () => false,
          queue,
          passes: passes.register(token, chatRef),
          rules,
          emit: record,
        }),
    },
    (e) => {
      events.push(e);
      if (e.type === 'turn_ended' || e.type === 'ended') turnEnds.shift()?.();
    },
  );
  cleanups.push(() => chat.close());
  const turn = async (text: string) => {
    const ended = new Promise<void>((resolve) => turnEnds.push(resolve));
    await chat.send(text);
    await ended;
  };
  /** Waits for the chat's next question in the approval queue. */
  const question = async () => {
    for (let i = 0; i < 500; i++) {
      const [q] = queue.listPending();
      if (q) return q;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error('no question was asked');
  };
  return { chat, standIn, events, seen, turn, query: () => live!, tokens, queue, passes, rules, question, workDir };
}

describe('a Claude chat streams its replies (provider stand-ins)', () => {
  it('answers each sent message in order from one Claude process, with only Conduit tools', async () => {
    const { standIn, events, seen, turn, query: live } = startChat(['fork-rewind']);
    await turn('Remember the word APPLE. Reply ok.');
    await turn('Remember the word BANANA. Reply ok.');
    await turn('Remember the word CHERRY. Reply ok.');

    const transcript = applyChatEvents(newTranscript('claude'), events);
    expect(transcript.messages.map((m) => (m.role === 'agent' ? m.blocks : m.role === 'user' ? m.text : m))).toEqual([
      'Remember the word APPLE. Reply ok.', [{ kind: 'text', text: 'ok' }],
      'Remember the word BANANA. Reply ok.', [{ kind: 'text', text: 'ok' }],
      'Remember the word CHERRY. Reply ok.', [{ kind: 'text', text: 'ok' }],
    ]);
    expect(transcript.running).toBe(false);

    const launches = standIn.state().log.filter((l) => l.kind === 'launch');
    expect(launches).toHaveLength(1);
    const inits = seen.filter((m) => m.type === 'system' && m.subtype === 'init') as Array<{ tools: string[] }>;
    expect(inits).toHaveLength(3);
    for (const init of inits) {
      expect(init.tools.length).toBeGreaterThan(0);
      expect(init.tools.every((t) => t.startsWith('mcp__conduit__'))).toBe(true);
    }
    expect((await live().mcpServerStatus()).map((s) => s.name)).toEqual(['conduit']);
    expect(standIn.state().diverged).toBeNull();
  });

  it('streams the text as it comes, and shows the sign-in method', async () => {
    const { events, turn, standIn } = startChat(['resume-after-restart']);
    await turn('Remember the code word PELICAN. Reply ok.');
    expect(events.filter((e) => e.type === 'text_delta')).toEqual([{ type: 'text_delta', text: 'ok' }]);
    expect(events).toContainEqual({ type: 'sign_in', label: 'Claude subscription' });
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect(standIn.state().diverged).toBeNull();
  });

  it('asks about every tool call: Once lets it run, Deny with a note reaches the agent', async () => {
    const { chat, standIn, events, question, queue, workDir } = startChat(['ask-allow-deny']);
    const first = new Promise<void>((resolve) => {
      const done = () => (events.some((e) => e.type === 'turn_ended') ? resolve() : setTimeout(done, 10));
      done();
    });
    await chat.send('Call echo with hello.');
    const asked = await question();
    expect(asked).toMatchObject({ chat: { id: 'chat-1', name: 'Call echo with hello.' }, vault: VAULT, agent_name: 'Claude', detail: { tool: 'echo', summary: 'hello' } });
    queue.answer(asked.request_id, { choice: 'once' });
    await first;
    expect(events).toContainEqual({ type: 'tool_result', id: expect.any(String), output: 'echo: hello', isError: false });

    const ended = events.length;
    await chat.send('Call echo with world.');
    const second = await question();
    queue.answer(second.request_id, { choice: 'deny', note: 'do not echo that' });
    await new Promise<void>((resolve) => {
      const done = () => (events.slice(ended).some((e) => e.type === 'turn_ended') ? resolve() : setTimeout(done, 10));
      done();
    });
    const denied = events.slice(ended).find((e) => e.type === 'tool_result');
    expect(denied).toMatchObject({ isError: true, output: expect.stringContaining('Their note: do not echo that.') });
    expect(standIn.state().log.filter((l) => l.kind === 'canUseTool').map((l) => (l as { behavior?: string }).behavior)).toEqual(['allow', 'deny']);
    const questions = events.filter((e) => e.type.startsWith('question'));
    expect(questions.map((e) => [e.type, 'choice' in e ? e.choice : 'tool' in e ? e.tool : null])).toEqual([
      ['question', 'echo'], ['question_answered', 'once'], ['question', 'echo'], ['question_answered', 'deny'],
    ]);
    expect(fs.existsSync(path.join(workDir, '.claude', 'settings.local.json'))).toBe(false);
    expect(standIn.state().diverged).toBeNull();
  });

  it('waits for the answer for hours: no timer runs out (fake clock)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    cleanups.push(() => vi.useRealTimers());
    const { chat, standIn, events, question, queue } = startChat(['long-wait-40m']);
    await chat.send('Call echo with after the wait.');
    const asked = await question();
    await vi.advanceTimersByTimeAsync(150 * 60 * 1000);
    expect(queue.listPending().map((q) => q.request_id)).toEqual([asked.request_id]);
    expect(events.some((e) => e.type === 'ended' || e.type === 'tool_result')).toBe(false);
    queue.answer(asked.request_id, { choice: 'once' });
    await new Promise<void>((resolve) => {
      const done = () => (events.some((e) => e.type === 'turn_ended') ? resolve() : setTimeout(done, 10));
      done();
    });
    expect(events).toContainEqual({ type: 'tool_result', id: expect.any(String), output: 'echo: after the wait', isError: false });
    expect(standIn.state().diverged).toBeNull();
  });

  it('leaves no question and runs nothing when the Claude process dies while it waits', async () => {
    const { chat, standIn, events, queue } = startChat(['process-dies-mid-approval']);
    // The recorded process dies right after asking, so the question may or may not reach the queue first.
    const asked: string[] = [];
    const answered: Array<[string, string]> = [];
    queue.setNotifier({ asked: (q) => asked.push(q.request_id), answered: (id, a) => answered.push([id, a.choice]) });
    await chat.send('Call echo with survives?');
    await new Promise<void>((resolve) => {
      const done = () => (events.some((e) => e.type === 'ended') ? resolve() : setTimeout(done, 10));
      done();
    });
    expect(queue.listPending()).toEqual([]);
    expect(answered).toEqual(asked.map((id) => [id, 'deny']));
    const recorded = events.filter((e) => e.type.startsWith('question')).map((e) => e.type);
    expect(recorded).toEqual(asked.length === 0 ? [] : ['question', 'question_taken_down']);
    expect(events.some((e) => e.type === 'tool_result')).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'ended', message: expect.stringContaining('Claude stopped') });
    expect(standIn.state().log.filter((l) => l.kind === 'canUseTool')).toEqual([{ kind: 'canUseTool', toolName: 'mcp__conduit__echo', behavior: null }]);
  });

  it('asks exactly what each approval mode asks about, and nothing else', async () => {
    const cases: Array<[string, ApprovalMode, number, string[]]> = [
      ['mode-ask', 'ask', 2, ['list_hosts', 'echo']],
      ['mode-ask-for-changes', 'ask_for_changes', 2, ['echo']],
      ['mode-full-auto', 'full_auto', 3, ['delete_entry']],
    ];
    for (const [tape, mode, turns, expected] of cases) {
      const { standIn, queue, turn } = startChat([tape], mode);
      const asked: Array<[string, readonly string[]]> = [];
      queue.setNotifier({
        asked: (q) => {
          const tool = q.detail.type === 'tool_call' ? q.detail.tool : q.detail.type;
          asked.push([tool, q.choices]);
          queueMicrotask(() => queue.answer(q.request_id, tool === 'delete_entry' ? { choice: 'deny', note: null } : { choice: 'once' }));
        },
        answered: () => {},
      });
      for (let i = 0; i < turns; i++) await turn(`turn ${i + 1}`);
      expect([tape, asked.map(([tool]) => tool)]).toEqual([tape, expected]);
      expect(standIn.state().diverged).toBeNull();
      if (mode === 'full_auto') expect(asked).toEqual([['delete_entry', ['once', 'deny']]]);
    }
  });

  it('follows mode changes and "This asset in this chat" answers through one chat', async () => {
    const { standIn, queue, rules, turn } = startChat(['chat-modes'], 'ask');
    const asked: string[] = [];
    const answers: Record<string, 'once' | 'asset_in_chat' | 'deny'> = {};
    queue.setNotifier({
      asked: (q) => {
        const detail = q.detail as { tool: string; summary: string | null };
        const key = `${detail.tool} ${(q.choices as string[]).join('/')}`;
        asked.push(key);
        const choice = answers[detail.tool] ?? 'once';
        queueMicrotask(() => queue.answer(q.request_id, choice === 'deny' ? { choice, note: null } : { choice }));
      },
      answered: () => {},
    });
    const ask = 'once/asset_in_chat/deny';

    answers.entry_info = 'asset_in_chat';
    await turn('Look at web-01.');
    await turn('Note that web-01 is patched.');
    await turn('Look at web-01 again.');
    expect(asked).toEqual([`entry_info ${ask}`, `entry_update_notes ${ask}`]);

    rules.setMode('chat-1', 'ask_for_changes');
    answers.entry_update_notes = 'asset_in_chat';
    await turn('Look at db-01.');
    await turn('Note on db-01 that it is tuned.');
    await turn('Note on db-01 that it is tuned again.');
    expect(asked.slice(2)).toEqual([`entry_update_notes ${ask}`]);

    rules.setMode('chat-1', 'full_auto');
    answers.credential_delete = 'deny';
    await turn('Note on app-01 that it runs by itself.');
    await turn('Delete the old credential.');
    expect(asked.slice(3)).toEqual(['credential_delete once/deny']);
    expect(standIn.state().log.filter((l) => l.kind === 'canUseTool').map((l) => (l as { behavior?: string }).behavior)).toEqual([
      'allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'deny',
    ]);
    expect(standIn.state().diverged).toBeNull();
  });

  it("ends the chat's session token when the chat closes", async () => {
    const { chat, turn, query: live, tokens } = startChat(['resume-after-restart']);
    let token: string | undefined;
    const issue = tokens.forNewAgent.bind(tokens);
    tokens.forNewAgent = () => {
      const launch = issue();
      token = launch.env.CONDUIT_AGENT_TOKEN;
      return launch;
    };
    await turn('Remember the code word PELICAN. Reply ok.');
    expect(tokens.isValid(token)).toBe(true);
    expect(live()).toBeDefined();
    chat.close();
    await new Promise((r) => setTimeout(r, 200));
    expect(tokens.isValid(token)).toBe(false);
  });
});
