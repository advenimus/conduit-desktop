// @vitest-environment node
// A Claude chat on the real Agent SDK, with the provider stand-in as the user's Claude Code: the
// install check finds it, the chat starts it once, and each sent message gets its reply in order.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { query, type Query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat } from '../claude-chat.js';
import { applyChatEvents, newTranscript, type ChatEvent } from '../chat-events.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { AgentSessionTokens } from '../../agent-session-tokens.js';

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

function startChat(tapes: string[]) {
  const standIn = createClaudeStandIn({ tapes });
  cleanups.push(() => standIn.close());
  const tokens = new AgentSessionTokens();
  const events: ChatEvent[] = [];
  const seen: SDKMessage[] = [];
  let live: Query | undefined;
  const turnEnds: Array<() => void> = [];
  const chat = new ClaudeChat(
    {
      query: (args) => (live = watched(query(args), seen)),
      findInstall: () => findInstall('claude', { env: { PATH: path.dirname(standIn.executable), HOME: os.homedir() }, home: folder(), systemFolders: [] }),
      conduitServer: (tokenEnv) => ({ type: 'stdio', command: process.execPath, args: ['-e', ''], env: { ...tokenEnv } }),
      tokens,
      workDir: folder(),
      instructions: 'You are an agent inside Conduit.',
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
  return { chat, standIn, events, seen, turn, query: () => live!, tokens };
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
