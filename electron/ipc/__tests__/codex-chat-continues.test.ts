// @vitest-environment node
// A Codex chat on the provider stand-ins, through the chat host, the saved chats and the chat IPC:
// it is saved as it goes, and after a quit and reopen it continues on the same Codex thread.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const { registerChatHandlers } = await import('../chats.js');
const { ChatHost } = await import('../../services/chats/chat-host.js');
const { codexChatFactory, codexChatResumer } = await import('../../services/chats/codex-chat-factory.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { createChatSearch } = await import('../../services/chats/chat-search.js');
const { CodexChats } = await import('../../services/ai/codex/codex-chats.js');
const { AgentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { findInstall } = await import('../../services/ai/providers/provider-check.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { replyEnded } = await import('../../services/ai/codex/__tests__/codex-reply.js');

interface CodexStandIn {
  executable: string;
  state(): { diverged: string | null; log: Array<{ kind: string; method?: string; params: { threadId?: string; [key: string]: unknown } }> };
  close(): void;
}
const { createCodexStandIn } = (await import('../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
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

const CHAT_ID = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';

/** One run of the app: its own Codex chats, chat host, saved chats and chat IPC, over the same data folder. */
function app(standIn: CodexStandIn, data: { dir: string; secureStore: ReturnType<typeof fakeSecureStore>; home: string }) {
  const env = { PATH: path.dirname(standIn.executable), HOME: data.home };
  const codex = new CodexChats({
    install: () => findInstall('codex', { env, home: data.home, systemFolders: [] }),
    chatFolder: path.join(data.dir, 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
  });
  const saved = createSavedChats({ secureStore: data.secureStore, storeUsable: async () => true, dir: () => path.join(data.dir, 'saved'), now: () => Date.now() });
  const recorder = chatRecorder({ store: () => saved, ownerId: () => 'user-1', scrub: () => null, now: () => Date.now() });
  const host = new ChatHost(
    { codex: codexChatFactory(codex) },
    (envelope) => recorder.record(envelope),
    () => CHAT_ID,
    recorder.started,
    { codex: codexChatResumer(codex) },
  );
  const ipc = new FakeIpc();
  registerChatHandlers(
    { host, saved, viewerId: () => 'user-1', search: createChatSearch(saved), autoDeleteDays: () => 0, scrub: () => null, removeWorkFolder: () => {}, now: () => Date.now(), fullAutoAllowed: () => true, lastApprovalMode: () => undefined, rememberApprovalMode: () => {} },
    ipc,
  );
  const quit = async () => {
    host.closeAll();
    recorder.flushAll();
    await codex.dispose();
    await saved.status();
  };
  cleanups.push(quit);
  /** Sends as the chat pane does, then waits for the reply to end. */
  const say = async (text: string) => {
    await ipc.invoke('chat_send', { chatId: CHAT_ID, text });
    await replyEnded(() => host.isRunning(CHAT_ID));
  };
  return { ipc, saved, quit, say };
}

type Event = { type: string; text?: string };
const userWords = (events: readonly Event[]) => events.flatMap((e) => (e.type === 'user_message' ? [e.text] : []));
const replies = (events: readonly Event[]) => events.flatMap((e) => (e.type === 'text_delta' ? [e.text?.trim()] : []));

describe('a saved Codex chat', () => {
  it('continues on the same Codex thread after a quit and reopen, and keeps every turn saved', async () => {
    const standIn = createCodexStandIn({ tapes: ['resume-part1', 'resume-part2'] });
    cleanups.push(() => standIn.close());
    const data = { dir: tempDir('cv-codex-saved-'), secureStore: fakeSecureStore(), home: tempDir('cv-codex-home-') };

    const first = app(standIn, data);
    await first.ipc.invoke('chat_start', { provider: 'codex' });
    await first.say('SAY first answer');
    await first.say('SAY second answer');
    await first.quit();

    const second = app(standIn, data);
    const reopened = (await second.ipc.invoke('chat_saved_read', { chatId: CHAT_ID })) as { chat: { live: boolean; events: Event[] } };
    expect(reopened.chat.live).toBe(false);
    expect(userWords(reopened.chat.events)).toEqual(['SAY first answer', 'SAY second answer']);
    await second.ipc.invoke('chat_continue', { chatId: CHAT_ID });
    await second.say('SAY third answer after resume');
    await second.quit();

    const requests = (method: string) => standIn.state().log.filter((e) => e.kind === 'client' && e.method === method);
    expect(requests('thread/start')).toHaveLength(1);
    expect(requests('thread/resume')).toHaveLength(1);
    expect(requests('thread/resume')[0].params).toMatchObject({ excludeTurns: true, approvalsReviewer: 'user', sandbox: 'read-only' });
    expect(requests('turn/start').map((r) => r.params.threadId)).toEqual(Array(3).fill(requests('thread/resume')[0].params.threadId));
    expect(standIn.state().diverged).toBeNull();

    const chat = await second.saved.read(CHAT_ID, 'user-1');
    expect(userWords(chat!.events)).toEqual(['SAY first answer', 'SAY second answer', 'SAY third answer after resume']);
    expect(replies(chat!.events)).toEqual(['first answer', 'second answer', 'third answer after resume']);
    expect(chat!.events.filter((e) => e.type === 'conversation')).toHaveLength(1);
  });
});
