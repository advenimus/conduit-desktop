// A Claude chat on the real Agent SDK, with the provider stand-in as the user's Claude Code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import { forkSession, getSessionMessages, query, type Query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat, type ClaudeChatResume } from '../claude-chat.js';
import type { ChatEvent } from '../chat-events.js';
import type { ChatEffort } from '../chat-effort.js';
import type { Handover } from '../chat-host.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { AgentSessionTokens } from '../../agent-session-tokens.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { toolCallClass, type ToolClass } from '../../ai/tool-classes.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';
import type { ApprovalMode } from '../../ai/approval-mode.js';

export interface ClaudeStandIn { dir: string; executable: string; configDir: string; state(): { diverged: string | null; log: Array<{ kind: string; args?: string[]; subtype?: string; settings?: unknown }> }; close(): void }
const { createClaudeStandIn } = (await import('../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): ClaudeStandIn;
};

export const { parseLaunchArgs } = (await import('../../../../scripts/provider-stand-ins/claude/launch.mjs' as string)) as {
  parseLaunchArgs(args: string[]): { has(name: string): boolean; get(name: string): unknown };
};

export const cleanups: Array<() => unknown> = [];
/** Undoes what the chats of one test started; call it after each. */
export async function cleanUp(): Promise<void> {
  for (const c of cleanups.splice(0).reverse()) await c();
}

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

export const VAULT = { id: 'vault-a', name: 'Northwind IT' };
/** The probe tools the mode recordings call, by the class they stand for. */
const PROBE_CLASSES: Readonly<Record<string, ToolClass>> = { list_hosts: 'look', echo: 'act', delete_entry: 'always-ask' };

function assetOf(input: Record<string, unknown>): string | null {
  const id = input.entry_id ?? input.credential_id ?? input.id;
  return typeof id === 'string' ? `entry:${id}` : null;
}

interface Opts {
  mode?: ApprovalMode;
  effort?: ChatEffort | null;
  beginHandover?: () => Handover | null;
  onEvent?: (event: ChatEvent) => void;
  /** A chat that carries on after a restart: the stand-in and folder of the one before, and its saved lines. */
  after?: { standIn: ClaudeStandIn; workDir: string; resume: ClaudeChatResume };
}

function newStandIn(tapes: string[]): ClaudeStandIn {
  const standIn = createClaudeStandIn({ tapes });
  cleanups.push(() => standIn.close());
  vi.stubEnv('CLAUDE_CONFIG_DIR', standIn.configDir);
  cleanups.push(() => vi.unstubAllEnvs());
  return standIn;
}

export function startChat(tapes: string[], { mode = 'ask', effort = null, beginHandover, onEvent, after }: Opts = {}) {
  const standIn = after?.standIn ?? newStandIn(tapes);
  const tokens = new AgentSessionTokens();
  const queue = new ApprovalQueue();
  const passes = new ToolCallPasses();
  const rules = new ChatApprovals(() => true);
  rules.begin('chat-1', mode, () => {});
  const events: ChatEvent[] = [];
  const seen: SDKMessage[] = [];
  let live: Query | undefined;
  const turnEnds: Array<() => void> = [];
  let markEnded!: () => void;
  /** Settles once the chat said it ended, which it says only after its Claude process exited. */
  const ended = new Promise<void>((resolve) => (markEnded = resolve));
  const workDir = after?.workDir ?? folder();
  const chat = new ClaudeChat(
    {
      query: (args) => (live = watched(query(args), seen)),
      findInstall: () => findInstall('claude', { env: { PATH: path.dirname(standIn.executable), HOME: os.homedir() }, home: folder(), systemFolders: [] }),
      conduitServer: (tokenEnv) => ({ type: 'stdio', command: process.execPath, args: ['-e', ''], env: { ...tokenEnv } }),
      tokens,
      workDir,
      sessions: { fork: forkSession, messages: getSessionMessages },
      instructions: 'You are an agent inside Conduit.',
      chatId: 'chat-1',
      effort,
      ...(beginHandover ? { beginHandover } : {}),
      ...(after ? { resume: after.resume } : {}),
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
      onEvent?.(e);
      if (e.type === 'turn_ended' || e.type === 'ended') turnEnds.shift()?.();
      if (e.type === 'ended') markEnded();
    },
  );
  cleanups.push(async () => {
    chat.close();
    await ended;
  });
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
  return { chat, standIn, events, seen, turn, query: () => live!, tokens, queue, passes, rules, question, workDir, ended };
}
