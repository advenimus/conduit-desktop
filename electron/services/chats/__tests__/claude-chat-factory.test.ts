// @vitest-environment node
// The tool server a Claude chat hands the user's Claude Code starts on a computer with no Node.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeQuery } from './claude-chat-fake.js';
import { PATH_WITHOUT_NODE, standInServerScript, startsWithoutNodeOnPath } from '../../ai/__tests__/tool-server-start.js';

const sdk = vi.hoisted(() => ({ fake: null as ReturnType<typeof import('./claude-chat-fake.js').fakeQuery> | null }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query: (args: never) => sdk.fake!.query(args), forkSession: async () => ({ sessionId: 'unused' }), getSessionMessages: async () => [] }));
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

const { claudeChatFactory } = await import('../claude-chat-factory.js');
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
});
