// @vitest-environment node
// A Codex chat's memories as the provider gets them, with the provider stand-in as the user's Codex:
// the memory block opens the first message, then the other context, then the user's words, and the
// chat shows only what the user wrote. The next message and a rewind to before the first message
// follow the same rules as a Claude chat's.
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
import { replyEnded } from '../../ai/codex/__tests__/codex-reply.js';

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
  vaults: [{ vault: { id: 'lin-1', name: 'Personal' }, memories: [{ id: 'm1', text: 'I like "short" answers', about: 'you' }] }],
  count: 1,
  leftOut: 0,
  locked: 1,
  unreadable: 0,
};

function codexHost(tapes: string[], memories: () => BlockMemories) {
  const s = createCodexStandIn({ tapes });
  cleanups.push(() => s.close());
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(s.executable), HOME: home };
  const chats = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
  });
  const published: ChatEventEnvelope[] = [];
  let n = 0;
  const host = new ChatHost(
    { codex: codexChatFactory(chats) },
    (envelope) => published.push(envelope),
    () => `00000000-0000-4000-8000-00000000000${++n}`,
    undefined,
    { codex: codexChatResumer(chats) },
    { now: () => 7, closeSessions: async () => {}, memories },
  );
  cleanups.push(() => chats.dispose());
  cleanups.push(() => host.closeAll());
  const events = (): ChatEvent[] => published.map((p) => p.event);
  return { s, host, events };
}

const turnTexts = (s: CodexStandIn) =>
  s.state().log.filter((e) => e.kind === 'client' && e.method === 'turn/start').map((e) => (e.params.input as Array<{ text: string }>).map((i) => i.text).join(''));

describe("a Codex chat's memories (provider stand-ins)", () => {
  it('open the first message as Codex gets it, quoted as data and before the other context, while the chat shows only the user\'s words', async () => {
    const { s, host, events } = codexHost(['resume-part1'], () => MEMORIES);
    const chatId = host.start('codex', { context: { kind: 'asset', asset: { id: 'e1', name: 'web-01', type: 'ssh' }, vault: { id: 'lin-1', name: 'Personal' } } });
    await host.send(chatId, 'SAY first answer');
    const [first] = turnTexts(s);
    expect(first.startsWith('Context from Conduit: memories the user, their team or their agents saved in Conduit.')).toBe(true);
    expect(first).toContain('In the vault "Personal" (vault id lin-1):\n- "I like \\"short\\" answers" (id m1, about the user)\n</memories>');
    expect(first).toContain("Memories from 1 locked vault aren't loaded.");
    expect(first.indexOf('</memories>')).toBeLessThan(first.indexOf('this chat is about the asset "web-01"'));
    expect(first.endsWith('\n\nSAY first answer')).toBe(true);
    expect(events().filter((e) => e.type === 'memories_loaded' || e.type === 'user_message')).toEqual([
      { type: 'memories_loaded', count: 1, locked: 1, unreadable: 0 },
      expect.objectContaining({ type: 'user_message', text: 'SAY first answer' }),
    ]);
    expect(s.state().diverged).toBeNull();
  });

  it('end with the count the load cap left out, only when some were', async () => {
    const capped = codexHost(['resume-part1'], () => ({ ...MEMORIES, leftOut: 2 }));
    await capped.host.send(capped.host.start('codex'), 'SAY first answer');
    expect(turnTexts(capped.s)[0].endsWith("Memories from 1 locked vault aren't loaded.\n2 more memories were left out; memory_list finds them.\n\nSAY first answer")).toBe(true);

    const plain = codexHost(['resume-part1'], () => MEMORIES);
    await plain.host.send(plain.host.start('codex'), 'SAY first answer');
    expect(turnTexts(plain.s)[0]).not.toContain('left out');
  });

  it('are not sent with the next message', async () => {
    const { s, host, events } = codexHost(['resume-part1'], () => MEMORIES);
    const chatId = host.start('codex');
    await host.send(chatId, 'SAY first answer');
    await replyEnded(() => host.isRunning(chatId));
    await host.send(chatId, 'SAY second answer');
    expect(turnTexts(s)[1]).toBe('SAY second answer');
    expect(events().filter((e) => e.type === 'memories_loaded')).toHaveLength(1);
  });
});
