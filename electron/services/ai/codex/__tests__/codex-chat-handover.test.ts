// @vitest-environment node
// A message that waits while a Codex reply runs is steered into the reply as a tool call completes, on
// the Codex stand-in replaying real app-server recordings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentSessionTokens } from '../../../agent-session-tokens.js';
import { findInstall } from '../../providers/provider-check.js';
import type { ChatEvent } from '../../../chats/chat-events.js';
import { CodexChats } from '../codex-chats.js';
import { replied, replyEnded } from './codex-reply.js';
import { createCodexStandIn, standInProcesses, type CodexStandIn } from './codex-stand-in.js';
import { waitingMessage } from './waiting-message.js';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Codex chats on the stand-in, whose every tool call the user allows. */
function setUp(tapes: string[]) {
  const s: CodexStandIn = createCodexStandIn({ tapes });
  cleanups.push(() => s.close());
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(s.executable), HOME: home };
  const events: ChatEvent[] = [];
  const chats = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
    toolApproval: () => ({ canUseTool: async () => ({ behavior: 'allow' }), toolResult: () => {}, turnEnded: () => {}, end: () => {} }),
  });
  cleanups.push(() => chats.dispose());
  const waiting = waitingMessage(events);
  const start = () => chats.start({ model: null, onEvent: (e) => events.push(e), chat: () => ({ id: 'chat-1', name: 'Look at web-01' }), beginHandover: waiting.beginHandover });
  return { s, chats, events, waiting, start };
}

const requests = (s: CodexStandIn, method: string) => s.state().log.filter((e) => e.kind === 'client' && e.method === method);

describe('a message waiting while a Codex reply runs', () => {
  it('is steered into the same turn as a tool call completes, and shown once Codex names it back', async () => {
    const { s, events, waiting, start } = setUp(['steer-part1']);
    const chat = await start();
    waiting.add('Skip web-02');
    await replied(chat, 'Look at web-01');
    const [steer] = requests(s, 'turn/steer');
    expect(steer.params).toMatchObject({ threadId: chat.threadId, clientUserMessageId: waiting.id, input: [{ type: 'text', text: 'Skip web-02' }] });
    expect(events.map((e) => (e.type === 'user_message' ? e.text : e.type))).toEqual(['conversation', 'Look at web-01', 'tool_call', 'tool_result', 'Skip web-02', 'text_delta', 'text_delta', 'turn_ended']);
    expect(waiting.outcomes).toEqual(['read']);
    expect(requests(s, 'turn/start')).toHaveLength(1);
    expect(s.state().diverged).toBeNull();
  });

  it('is given back when the user stops the reply before the agent read it, ahead of the end of the reply', async () => {
    const { s, events, waiting, start } = setUp(['steer-stop']);
    const chat = await start();
    waiting.add('Skip web-02');
    await chat.send('Look at web-01');
    await vi.waitFor(() => expect(requests(s, 'turn/steer')).toHaveLength(1));
    await chat.interrupt();
    await replyEnded(() => chat.running);
    expect(waiting.outcomes).toEqual(['notRead']);
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect(s.state().diverged).toBeNull();
  });

  it('is found in the saved thread by a new app-server when the one it was handed to dies, which then stops too', async () => {
    const { s, events, waiting, start } = setUp(['steer-process-dies-part1', 'steer-process-dies-part2']);
    const chat = await start();
    waiting.add('Skip web-02');
    await replied(chat, 'Look at web-01');
    expect(waiting.outcomes).toEqual(['read']);
    expect(events.slice(-2)).toEqual([{ type: 'user_message', text: 'Skip web-02', midReply: true }, { type: 'ended', message: 'Codex stopped working on this chat' }]);
    expect(s.state().diverged).toBeNull();
    await vi.waitFor(() => expect(standInProcesses(s.dir)).toEqual([]), { timeout: 5_000 });
  });
});
