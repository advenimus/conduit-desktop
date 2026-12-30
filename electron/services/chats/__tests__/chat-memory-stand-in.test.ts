// @vitest-environment node
// A Claude chat's memories as the provider gets them, with the provider stand-in as the user's Claude
// Code: the memory block opens the first message, then the other context, then the user's words; the
// next message and a chat continued after a restart carry no block.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forkSession, getSessionMessages, query } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeChat, type ClaudeChatDeps, type ClaudeChatResume } from '../claude-chat.js';
import { closeAllAndWait } from './chats-ended.js';
import { ChatHost, type ProviderChatResumer } from '../chat-host.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { AgentSessionTokens } from '../../agent-session-tokens.js';
import { ApprovalQueue } from '../../approval-queue.js';
import { ChatToolApproval } from '../chat-tool-approval.js';
import { ToolCallPasses } from '../tool-call-passes.js';
import { ChatApprovals } from '../chat-approvals.js';
import { resumePoint } from '../chat-record.js';
import type { BlockMemories } from '../../memory/memory-block.js';
import { MEMORY_OFF_LINE } from '../../memory/memory-off.js';

interface ClaudeStandIn { executable: string; configDir: string; state(): { diverged: string | null }; close(): void }
const { createClaudeStandIn } = (await import('../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): ClaudeStandIn;
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function folder(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-memory-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const MEMORIES: BlockMemories = {
  vaults: [{ vault: { id: 'lin-1', name: 'Personal' }, memories: [{ id: 'm1', text: 'I like "short" answers', about: 'you' }] }],
  count: 1,
  leftOut: 0,
  locked: 1,
  unreadable: 0,
};

function appRun(standIn: ClaudeStandIn, workDir: string, memories: BlockMemories = MEMORIES) {
  const published: ChatEventEnvelope[] = [];
  const tokens = new AgentSessionTokens();
  const rules = new ChatApprovals();
  const deps = (chatId: string, resume?: ClaudeChatResume): ClaudeChatDeps => ({
    query,
    findInstall: () => findInstall('claude', { env: { PATH: path.dirname(standIn.executable), HOME: os.homedir() }, home: folder(), systemFolders: [] }),
    conduitServer: (tokenEnv) => ({ type: 'stdio', command: process.execPath, args: ['-e', ''], env: { ...tokenEnv } }),
    tokens,
    workDir,
    sessions: { fork: forkSession, messages: getSessionMessages },
    instructions: 'You are an agent inside Conduit.',
    chatId,
    toolApproval: (token, chat, record) =>
      new ChatToolApproval({ chat, agentName: 'Claude', describe: () => { throw new Error('no tool calls here'); }, asksItself: () => false, queue: new ApprovalQueue(), passes: new ToolCallPasses().register(token, chat), rules, emit: record }),
    ...(resume ? { resume } : {}),
  });
  const resumer: ProviderChatResumer = async (chatId, emit, { conversationId, firstMessage = null }) => {
    const chat = new ClaudeChat(deps(chatId, { current: { sessionId: conversationId, messageIds: [] }, hidden: new Map(), firstMessage }), emit);
    await chat.open();
    return chat;
  };
  const host = new ChatHost(
    { claude: (chatId, emit) => new ClaudeChat(deps(chatId), emit) },
    (envelope) => published.push(envelope),
    () => '00000000-0000-4000-8000-0000000000d1',
    () => {},
    { claude: resumer },
    { now: () => Date.now(), closeSessions: async () => {}, memories: () => memories },
    rules,
  );
  const closeAll = () => closeAllAndWait(host, published);
  cleanups.push(closeAll);
  const events = () => published.map((p) => p.event).filter(isSavedEvent);
  const turn = async (send: () => Promise<void>) => {
    const before = events().filter((e) => e.type === 'turn_ended').length;
    await send();
    for (let i = 0; i < 1000 && events().filter((e) => e.type === 'turn_ended').length === before; i++) await new Promise((r) => setTimeout(r, 10));
  };
  return { host, closeAll, events, turn };
}

const userTexts = async (sessionId: string) =>
  (await getSessionMessages(sessionId)).filter((m) => m.type === 'user').map((m) => {
    const content = (m.message as { content: unknown }).content;
    return typeof content === 'string' ? content : (content as { text?: string }[]).map((c) => c.text ?? '').join('');
  });

describe("a Claude chat's memories (provider stand-ins)", () => {
  it('open the first message as the provider gets it, quoted as data, and are not sent again after a restart', async () => {
    const standIn = createClaudeStandIn({ tapes: ['resume-after-restart'] });
    cleanups.push(() => standIn.close());
    vi.stubEnv('CLAUDE_CONFIG_DIR', standIn.configDir);
    cleanups.push(() => vi.unstubAllEnvs());
    const workDir = folder();

    const before = appRun(standIn, workDir);
    const chatId = before.host.start('claude', { context: { kind: 'asset', asset: { id: 'e1', name: 'web-01', type: 'ssh' }, vault: { id: 'lin-1', name: 'Personal' } } });
    await before.turn(() => before.host.send(chatId, before.host.typed('Remember the code word PELICAN. Reply ok.')));
    const saved: ChatEvent[] = before.events();
    await before.closeAll();

    const point = resumePoint(saved)!;
    const [first] = await userTexts(point.conversationId);
    expect(first.startsWith('Context from Conduit: memories the user, their team or their agents saved in Conduit.')).toBe(true);
    expect(first).toContain('In the vault "Personal" (vault id lin-1):\n- "I like \\"short\\" answers" (id m1, about the user)\n</memories>');
    expect(first).toContain("Memories from 1 locked vault aren't loaded.");
    expect(first).not.toContain('left out');
    expect(first.indexOf('</memories>')).toBeLessThan(first.indexOf('this chat is about the asset "web-01"'));
    expect(first.endsWith('\n\nRemember the code word PELICAN. Reply ok.')).toBe(true);
    expect(saved.filter((e) => e.type === 'memories_loaded' || e.type === 'user_message')).toEqual([
      { type: 'memories_loaded', count: 1, locked: 1, unreadable: 0 },
      expect.objectContaining({ type: 'user_message', text: 'Remember the code word PELICAN. Reply ok.' }),
    ]);

    const after = appRun(standIn, workDir);
    await after.turn(() => after.host.resume(chatId, 'claude', point, saved, 'What was the code word?'));
    const texts = await userTexts(point.conversationId);
    expect(texts.at(-1)).toBe('What was the code word?');
    expect(after.events().some((e) => e.type === 'memories_loaded')).toBe(false);
    await after.closeAll();
    expect(standIn.state().diverged).toBeNull();
  });

  it('with memory off carry only the memory off line: no memory block, and the chat saves the choice', async () => {
    const standIn = createClaudeStandIn({ tapes: ['resume-after-restart'] });
    cleanups.push(() => standIn.close());
    vi.stubEnv('CLAUDE_CONFIG_DIR', standIn.configDir);
    cleanups.push(() => vi.unstubAllEnvs());

    const run = appRun(standIn, folder());
    const chatId = run.host.start('claude', { memoryOff: true });
    await run.turn(() => run.host.send(chatId, run.host.typed('Remember the code word PELICAN. Reply ok.')));
    const saved: ChatEvent[] = run.events();
    await run.closeAll();

    const [first] = await userTexts(resumePoint(saved)!.conversationId);
    expect(first).toBe(`${MEMORY_OFF_LINE}\n\nRemember the code word PELICAN. Reply ok.`);
    expect(first).not.toContain('<memories>');
    expect(saved.some((e) => e.type === 'memories_loaded')).toBe(false);
    expect(saved.filter((e) => e.type === 'memory_off')).toEqual([{ type: 'memory_off' }]);
    expect(standIn.state().diverged).toBeNull();
  });

  it('group memories by vault with quoted names, state the conflict rule and end with the locked vaults line', async () => {
    const standIn = createClaudeStandIn({ tapes: ['api-key-sign-in'] });
    cleanups.push(() => standIn.close());
    vi.stubEnv('CLAUDE_CONFIG_DIR', standIn.configDir);
    cleanups.push(() => vi.unstubAllEnvs());
    const run = appRun(standIn, folder(), {
      vaults: [
        { vault: { id: 'lin-1', name: 'Personal' }, memories: [{ id: 'm1', text: 'I like short answers', about: 'you' }] },
        { vault: { id: 'tv-1', name: 'Acme "Ops"' }, memories: [{ id: 'm2', text: 'Restart servers only after 6 pm', about: 'vault' }] },
      ],
      count: 2,
      leftOut: 0,
      locked: 2,
      unreadable: 0,
    });

    const chatId = run.host.start('claude');
    await run.turn(() => run.host.send(chatId, run.host.typed('Hello')));
    const [first] = await userTexts(resumePoint(run.events())!.conversationId);
    await run.closeAll();

    const block = first.slice(0, first.indexOf('\n\nHello'));
    expect(block).toMatch(/the one from the vault the work belongs to wins for that work, and style preferences apply everywhere else; if it is unclear, ask the user once and save the answer/);
    expect(block).toContain([
      '<memories>',
      'In the vault "Personal" (vault id lin-1):',
      '- "I like short answers" (id m1, about the user)',
      'In the vault "Acme \\"Ops\\"" (vault id tv-1):',
      '- "Restart servers only after 6 pm" (id m2, about this vault)',
      '</memories>',
    ].join('\n'));
    expect(block.endsWith("Memories from 2 locked vaults aren't loaded.")).toBe(true);
    expect(block).not.toContain('left out');
    expect(standIn.state().diverged).toBeNull();
  });

  it('end with the count the load cap left out and that memory_list finds them, only when some were', async () => {
    const standIn = createClaudeStandIn({ tapes: ['api-key-sign-in'] });
    cleanups.push(() => standIn.close());
    vi.stubEnv('CLAUDE_CONFIG_DIR', standIn.configDir);
    cleanups.push(() => vi.unstubAllEnvs());
    const run = appRun(standIn, folder(), { ...MEMORIES, leftOut: 3 });

    const chatId = run.host.start('claude');
    await run.turn(() => run.host.send(chatId, run.host.typed('Hello')));
    const [first] = await userTexts(resumePoint(run.events())!.conversationId);
    await run.closeAll();

    expect(first.slice(0, first.indexOf('\n\nHello')).endsWith("Memories from 1 locked vault aren't loaded.\n3 more memories were left out; memory_list finds them.")).toBe(true);
    expect(run.events().find((e) => e.type === 'memories_loaded')).toEqual({ type: 'memories_loaded', count: 1, locked: 1, unreadable: 0, leftOut: 3 });
    expect(standIn.state().diverged).toBeNull();
  });
});
