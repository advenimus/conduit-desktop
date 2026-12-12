// @vitest-environment node
// A Codex chat with memory off, through the chat host on the Codex stand-in: the first turn carries
// only the memory off line, and no memories are read for the chat.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentSessionTokens } from '../../agent-session-tokens.js';
import { findInstall } from '../../ai/providers/provider-check.js';
import { CodexChats } from '../../ai/codex/codex-chats.js';
import { ChatHost } from '../chat-host.js';
import { codexChatFactory, codexChatResumer } from '../codex-chat-factory.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import type { BlockMemories } from '../../memory/memory-block.js';
import { MEMORY_OFF_LINE } from '../../memory/memory-off.js';

interface CodexStandIn {
  executable: string;
  state(): { diverged: string | null; log: Array<Record<string, any>> };
  close(): void;
}
const { createCodexStandIn } = (await import('../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createCodexStandIn(opts: { tapes: string[] }): CodexStandIn;
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const MEMORIES: BlockMemories = {
  vaults: [{ vault: { id: 'lin-1', name: 'Personal' }, memories: [{ id: 'm1', text: 'I like short answers', about: 'you' }] }],
  count: 1,
  locked: 0,
  unreadable: 0,
  leftOut: 0,
};

function codexHost(s: CodexStandIn, loads: string[]) {
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(s.executable), HOME: home };
  const chats = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
  });
  const published: ChatEventEnvelope[] = [];
  const host = new ChatHost(
    { codex: codexChatFactory(chats) },
    (envelope) => published.push(envelope),
    () => '00000000-0000-4000-8000-0000000000c1',
    undefined,
    { codex: codexChatResumer(chats) },
    { now: () => 7, closeSessions: async () => {}, memories: (chatId) => (loads.push(chatId), MEMORIES) },
  );
  cleanups.push(() => chats.dispose());
  cleanups.push(() => host.closeAll());
  return { host, events: (): ChatEvent[] => published.map((p) => p.event) };
}

const turnTexts = (s: CodexStandIn) =>
  s.state().log.filter((e) => e.kind === 'client' && e.method === 'turn/start').map((e) => (e.params.input as { text: string }[]).map((i) => i.text).join(''));

describe('a Codex chat with memory off', () => {
  it('gets only the memory off line with its first message, and reads no memories', async () => {
    const s = createCodexStandIn({ tapes: ['stream-reply'] });
    cleanups.push(() => s.close());
    const loads: string[] = [];
    const { host, events } = codexHost(s, loads);
    const chatId = host.start('codex', { memoryOff: true });
    await host.send(chatId, 'SAY slow150 Hello from the stand-in model, streamed in parts.');

    expect(turnTexts(s)).toEqual([`${MEMORY_OFF_LINE}\n\nSAY slow150 Hello from the stand-in model, streamed in parts.`]);
    expect(loads).toEqual([]);
    expect(events().some((e) => e.type === 'memories_loaded')).toBe(false);
    expect(events().filter((e) => e.type === 'memory_off')).toEqual([{ type: 'memory_off' }]);
    expect(s.state().diverged).toBeNull();
  });

  it('is told the memories of a chat that did not choose memory off', async () => {
    const s = createCodexStandIn({ tapes: ['stream-reply'] });
    cleanups.push(() => s.close());
    const loads: string[] = [];
    const { host } = codexHost(s, loads);
    const chatId = host.start('codex');
    await host.send(chatId, 'SAY slow150 Hello from the stand-in model, streamed in parts.');
    expect(turnTexts(s)[0]).toContain('<memories>');
    expect(loads).toEqual([chatId]);
  });
});
