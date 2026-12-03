// @vitest-environment node
// Rewind in a Claude chat at the Agent SDK seam: Claude Code's saved sessions are faked, so the tests
// can follow which session each process resumes and how Conduit's message ids map onto each fork.
import { describe, expect, it } from 'vitest';
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat, type ClaudeChatDeps } from '../claude-chat.js';
import type { ChatEvent } from '../chat-events.js';
import { fakeQuery, settle, type FakeQuery } from './claude-chat-fake.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';

/** Claude Code's saved sessions: each a line of message ids. A fork copies a line with new ids. */
function savedSessions() {
  const lines = new Map<string, string[]>();
  let n = 0;
  const forks: Array<{ from: string; upTo: string | undefined; to: string }> = [];
  return {
    lines,
    forks,
    failFork: null as Error | null,
    add(sessionId: string, ...uuids: string[]) {
      lines.set(sessionId, [...(lines.get(sessionId) ?? []), ...uuids]);
    },
    deps(): ClaudeChatDeps['sessions'] {
      return {
        messages: async (sessionId) => (lines.get(sessionId) ?? []).map((uuid, i) => ({ type: i % 2 === 0 ? 'user' : 'assistant', uuid, session_id: sessionId }) as SessionMessage),
        fork: async (sessionId, { upToMessageId }) => {
          if (this.failFork) throw this.failFork;
          const line = lines.get(sessionId) ?? [];
          const to = `fork-${++n}`;
          lines.set(to, line.slice(0, line.indexOf(upToMessageId!) + 1).map((u) => `${u}'`));
          forks.push({ from: sessionId, upTo: upToMessageId, to });
          return { sessionId: to };
        },
      };
    },
  };
}

function chatWith(fake: FakeQuery, sessions: ReturnType<typeof savedSessions>) {
  const events: ChatEvent[] = [];
  const deps: ClaudeChatDeps = {
    query: fake.query as ClaudeChatDeps['query'],
    findInstall: async () => ({ path: '/usr/local/bin/claude', env: {}, chatStart: { allowed: true as const } }),
    conduitServer: (tokenEnv) => ({ type: 'stdio', command: 'node', args: [], env: { ...tokenEnv } }),
    tokens: { forNewAgent: () => ({ env: { CONDUIT_AGENT_TOKEN: 't' }, release: () => {} }) },
    workDir: '/data/chats/c1',
    sessions: sessions.deps(),
    instructions: '',
    chatId: 'chat-1',
    toolApproval: (token, chat) =>
      new ChatToolApproval({
        chat,
        agentName: 'Claude',
        describe: () => ({ kind: 'refused', message: 'no' }),
        asksItself: () => false,
        queue: new ApprovalQueue(),
        passes: new ToolCallPasses().register(token, chat),
        rules: new ChatApprovals(),
      }),
  };
  const chat = new ClaudeChat(deps, (e) => events.push(e));
  /** Sends a message and plays its reply on `sessionId`, saving both in the session's line. */
  const turn = async (text: string, sessionId: string) => {
    await chat.send(text);
    const id = (await fake.promptIds()).at(-1)!;
    sessions.add(sessionId, id, `reply-to-${id}`);
    fake.emit({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId });
    await settle();
    return id;
  };
  return { chat, events, turn };
}

describe('rewinding a Claude chat', () => {
  it('gives each message an id Claude Code keeps, and forks the session up to the message before the one rewound', async () => {
    const fake = fakeQuery();
    const sessions = savedSessions();
    const { chat, events, turn } = chatWith(fake, sessions);
    const ids = [await turn('one', 's1'), await turn('two', 's1'), await turn('three', 's1')];
    expect(events.filter((e) => e.type === 'user_message').map((e) => (e as { id?: string }).id)).toEqual(ids);

    await chat.rewind(ids[1], 'part-1');
    expect(sessions.forks).toEqual([{ from: 's1', upTo: `reply-to-${ids[0]}`, to: 'fork-1' }]);
    expect(fake.closed).toBe(1);
    await chat.send('two, changed');
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].options).toMatchObject({ resume: 'fork-1' });
    expect(fake.calls[1].options).not.toHaveProperty('resumeSessionAt');
    expect(fake.calls[1].options).not.toHaveProperty('forkSession');
    expect(events.some((e) => e.type === 'ended')).toBe(false);
  });

  it("follows Conduit's ids onto each fork, so a later rewind finds an earlier message on the new line", async () => {
    const fake = fakeQuery();
    const sessions = savedSessions();
    const { chat, turn } = chatWith(fake, sessions);
    const ids = [await turn('one', 's1'), await turn('two', 's1'), await turn('three', 's1')];
    await chat.rewind(ids[2], 'part-1');
    await turn('three, changed', 'fork-1');
    await chat.rewind(ids[1], 'part-2');
    expect(sessions.forks.at(-1)).toEqual({ from: 'fork-1', upTo: `reply-to-${ids[0]}'`, to: 'fork-2' });
  });

  it('starts the next message on a new session after a rewind to before the first message', async () => {
    const fake = fakeQuery();
    const sessions = savedSessions();
    const { chat, turn } = chatWith(fake, sessions);
    const [first] = [await turn('one', 's1'), await turn('two', 's1')];
    await chat.rewind(first, 'part-1');
    expect(sessions.forks).toEqual([]);
    await chat.send('one, changed');
    expect(fake.calls[1].options).not.toHaveProperty('resume');
  });

  it('switches back by resuming the line the rewind hid, and keeps the line it leaves as that part', async () => {
    const fake = fakeQuery();
    const sessions = savedSessions();
    const { chat, turn } = chatWith(fake, sessions);
    const ids = [await turn('one', 's1'), await turn('two', 's1')];
    await chat.rewind(ids[1], 'part-1');
    await turn('two, changed', 'fork-1');
    await chat.switchBack('part-1');
    await turn('after switching back', 's1');
    expect(fake.calls[2].options).toMatchObject({ resume: 's1' });
    await chat.switchBack('part-1');
    await chat.send('back on the fork');
    expect(fake.calls[3].options).toMatchObject({ resume: 'fork-1' });
    expect(sessions.forks).toHaveLength(1);
  });

  it('leaves the chat as it was when Claude Code cannot fork: the same process takes the next message', async () => {
    const fake = fakeQuery();
    const sessions = savedSessions();
    const { chat, turn } = chatWith(fake, sessions);
    const ids = [await turn('one', 's1'), await turn('two', 's1')];
    sessions.failFork = new Error('disk full');
    await expect(chat.rewind(ids[1], 'part-1')).rejects.toThrow('disk full');
    await chat.send('still here');
    expect(fake.calls).toHaveLength(1);
    expect(fake.closed).toBe(0);
  });

  it('refuses during a reply, a message it does not know, and a part it does not have', async () => {
    const fake = fakeQuery();
    const sessions = savedSessions();
    const { chat, turn } = chatWith(fake, sessions);
    const id = await turn('one', 's1');
    await expect(chat.rewind('someone-else', 'p')).rejects.toThrow('Claude could not go back to that message. The chat is as it was.');
    await expect(chat.switchBack('p')).rejects.toThrow('That hidden part can no longer be switched back to.');
    await chat.send('two');
    await expect(chat.rewind(id, 'p')).rejects.toThrow('Wait for the reply to finish, then rewind.');
  });
});
