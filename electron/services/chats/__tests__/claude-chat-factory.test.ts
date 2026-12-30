// @vitest-environment node
// The tool server a Claude chat hands the user's Claude Code starts on a computer with no Node.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeQuery, settle } from './claude-chat-fake.js';
import { PATH_WITHOUT_NODE, standInServerScript, startsWithoutNodeOnPath } from '../../ai/__tests__/tool-server-start.js';

const sdk = vi.hoisted(() => ({ fake: null as ReturnType<typeof import('./claude-chat-fake.js').fakeQuery> | null, sessions: {} as Record<string, string[]>, forks: [] as Array<[string, string]> }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (args: never) => sdk.fake!.query(args),
  getSessionMessages: async (sessionId: string) => (sdk.sessions[sessionId] ?? []).map((uuid) => ({ uuid })),
  forkSession: async (sessionId: string, { upToMessageId }: { upToMessageId: string }) => {
    sdk.forks.push([sessionId, upToMessageId]);
    return { sessionId: 'session-b' };
  },
}));
vi.mock('../../ai/providers/provider-check.js', () => ({
  findInstall: async () => ({
    path: '/Users/sam/.local/bin/claude',
    version: '2.1.335',
    env: { HOME: '/Users/sam', PATH: PATH_WITHOUT_NODE },
    chatStart: { allowed: true },
  }),
}));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}), writeSettings: () => {} }));
vi.mock('../../env-config.js', () => ({
  getSocketPath: () => '/tmp/conduit-test.sock',
  getEnvConfig: () => ({ environment: 'preview' }),
}));

const { claudeChatFactory, claudeChatResumer } = await import('../claude-chat-factory.js');
const { chatLines } = await import('../chat-lines.js');
const { ApprovalQueue } = await import('../../approval-queue.js');

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

describe("a Claude chat's tool server", () => {
  it('starts with no Node.js on the PATH Claude Code passes it', async () => {
    sdk.fake = fakeQuery();
    const script = standInServerScript();
    cleanups.push(script.remove);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-claude-data-'));
    cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const chat = claudeChatFactory({ mcpServerPath: () => script.file, dataDir: () => dataDir, approvals: () => ({ describe: () => ({ kind: 'refused', message: 'not asked here' }), asksItself: () => false, queue: new ApprovalQueue() }) })('chat-1', () => {}, { model: null });

    await chat.send('hello');

    const server = (sdk.fake.calls[0].options.mcpServers as Record<string, { command: string; args: string[]; env: Record<string, string> }>).conduit;
    expect(server.env).toMatchObject({ CONDUIT_SOCKET_PATH: '/tmp/conduit-test.sock', CONDUIT_ENV: 'preview', CONDUIT_INTERNAL_AGENT: '1' });
    expect(startsWithoutNodeOnPath(server)).toBe('started');
    chat.close();
  });

  it.each(['new', 'saved'])('asks its host for what waits as a step of a reply ends: a %s chat', async (which) => {
    sdk.fake = fakeQuery();
    const script = standInServerScript();
    cleanups.push(script.remove);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-claude-data-'));
    cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const options = { mcpServerPath: () => script.file, dataDir: () => dataDir, approvals: () => ({ describe: () => ({ kind: 'refused' as const, message: 'not asked here' }), asksItself: () => false, queue: new ApprovalQueue() }) };
    const beginHandover = vi.fn(() => null);
    const said: boolean[] = [];
    const ports = { beginHandover, takesMidReply: (able: boolean) => said.push(able) };
    const chat = which === 'new'
      ? claudeChatFactory(options)('chat-1', () => {}, { model: null }, ports)
      : await claudeChatResumer(options)('chat-1', () => {}, { conversationId: 'session-a', model: null }, ports);
    await chat.send('hello');
    sdk.fake.emit({ type: 'system', subtype: 'init', capabilities: ['msg_lifecycle_v1', 'interrupt_cancel_queued_v1'], session_id: 'session-a' });
    await settle();
    const { PostToolBatch } = sdk.fake.calls[0].options.hooks as { PostToolBatch: Array<{ hooks: Array<(...args: unknown[]) => Promise<unknown>> }> };
    expect(await PostToolBatch[0].hooks[0]({}, undefined, { signal: new AbortController().signal })).toEqual({});
    expect(beginHandover).toHaveBeenCalledTimes(1);
    // Not known until Claude Code says what it can do.
    expect(said).toEqual([false, true]);
    sdk.fake.emit({ type: 'system', subtype: 'init', capabilities: ['msg_lifecycle_v1'], session_id: 'session-a' });
    await settle();
    expect(said.at(-1)).toBe(false);
    chat.close();
  });

  it('continues a saved chat on the session its line in front is on, starting at once with the same options', async () => {
    sdk.fake = fakeQuery();
    const script = standInServerScript();
    cleanups.push(script.remove);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-claude-data-'));
    cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const lines = chatLines([
      { type: 'conversation', id: 'session-a', model: null },
      { type: 'user_message', text: 'one', id: 'm1' },
      { type: 'user_message', text: 'two', id: 'm2' },
      { type: 'rewound', id: 'part-1', messageId: 'm2', at: 1 },
      { type: 'conversation', id: 'session-b', model: null },
    ]);
    const options = { mcpServerPath: () => script.file, dataDir: () => dataDir, approvals: () => ({ describe: () => ({ kind: 'refused' as const, message: 'not asked here' }), asksItself: () => false, queue: new ApprovalQueue() }) };
    const chat = await claudeChatResumer(options)('chat-1', () => {}, { conversationId: 'session-b', model: null, lines, firstMessage: 'one' });
    expect(sdk.fake.calls).toHaveLength(1);
    expect(sdk.fake.calls[0].options).toMatchObject({ resume: 'session-b', strictMcpConfig: true, settingSources: [], tools: [] });
    expect(sdk.fake.calls[0].options).not.toHaveProperty('resumeSessionAt');
    await chat.switchBack!('part-1');
    await chat.send('three');
    expect(sdk.fake.calls[1].options).toMatchObject({ resume: 'session-a' });
    chat.close();
  });

  it('rewinds a saved chat to the message before one read mid-reply', async () => {
    sdk.fake = fakeQuery();
    const script = standInServerScript();
    cleanups.push(script.remove);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-claude-data-'));
    cleanups.push(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const lines = chatLines([
      { type: 'conversation', id: 'session-a', model: null },
      { type: 'user_message', text: 'one', id: 'm1' },
      { type: 'turn_ended', outcome: 'done' },
      { type: 'user_message', text: 'two', id: 'm2' },
      { type: 'user_message', text: 'and this', midReply: true, waitingIds: ['w-1'] },
      { type: 'turn_ended', outcome: 'done' },
    ]);
    sdk.sessions = { 'session-a': ['m1', 'reply-1', 'm2', 'step-2', 'handover-1', 'reply-2'], 'session-b': ['m1-b', 'reply-1-b'] };
    const options = { mcpServerPath: () => script.file, dataDir: () => dataDir, approvals: () => ({ describe: () => ({ kind: 'refused' as const, message: 'not asked here' }), asksItself: () => false, queue: new ApprovalQueue() }) };
    const chat = await claudeChatResumer(options)('chat-1', () => {}, { conversationId: 'session-a', model: null, lines, firstMessage: 'one' });
    await chat.rewind!('m2', 'part-1');
    expect(sdk.forks).toEqual([['session-a', 'reply-1']]);
    await chat.send('two, again');
    expect(sdk.fake.calls.at(-1)!.options).toMatchObject({ resume: 'session-b' });
    chat.close();
  });
});
