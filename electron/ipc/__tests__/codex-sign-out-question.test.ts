// @vitest-environment node
// The account ends while a Codex chat waits on a question: the chat closes with no answer given, so
// Continue asks once more and the call runs once. Real sign-out watcher, chat host, recorder, saved
// chats and app-server client, on the provider stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatEventEnvelope, LiveChatEvent } from '../../services/chats/chat-events.js';
import type { ChatRef } from '../../services/request-caller.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { lockWhenAccountEnds } = await import('../sign-out-lock.js');
const { signedInApp } = await import('./sign-out-fakes.js');
const { ChatHost } = await import('../../services/chats/chat-host.js');
const { codexChatFactory, codexChatResumer } = await import('../../services/chats/codex-chat-factory.js');
const { ChatToolApproval } = await import('../../services/chats/chat-tool-approval.js');
const { ChatApprovals } = await import('../../services/chats/chat-approvals.js');
const { RestartAnswers } = await import('../../services/chats/restart-answers.js');
const { askAgain } = await import('../../services/chats/restart-question.js');
const { ToolCallPasses } = await import('../../services/chats/tool-call-passes.js');
const { workingAtEnd } = await import('../../services/chats/chat-pause.js');
const { resumePoint } = await import('../../services/chats/chat-record.js');
const { chatRecorder } = await import('../../services/chats/chat-recorder.js');
const { createSavedChats } = await import('../../services/chats/saved-chats.js');
const { CodexChats } = await import('../../services/ai/codex/codex-chats.js');
const { AgentSessionTokens } = await import('../../services/agent-session-tokens.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { findInstall } = await import('../../services/ai/providers/provider-check.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { codexTapePath } = await import('../../../scripts/provider-stand-ins/codex/tape.mjs' as string);
const { createCodexStandIn } = await import('../../services/ai/codex/__tests__/codex-stand-in.js');

const CHAT_ID = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const VAULT = { id: 'vault-a', name: 'Northwind IT' };
const describeCall = (tool: string) => ({
  kind: 'ask' as const,
  toolClass: 'act' as const,
  vault: VAULT,
  targetId: null,
  assetId: null,
  detail: { type: 'tool_call' as const, tool, tool_class: 'act' as const, target: 'web-01', summary: null },
});

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function app(tapes: string[], onEvent: (event: LiveChatEvent) => void = () => {}) {
  const standIn = createCodexStandIn({ tapes });
  cleanups.push(() => standIn.close());
  const home = tempDir('cv-codex-home-');
  const env = { PATH: path.dirname(standIn.executable), HOME: home };
  const queue = new ApprovalQueue();
  const rules = new ChatApprovals();
  const restart = new RestartAnswers();
  const passes = new ToolCallPasses();
  const codex = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
    conduitServer: (tokenEnv) => ({ command: 'node', args: ['/app/mcp/dist/index.js'], env: { ...tokenEnv } }),
    tokens: new AgentSessionTokens(),
    toolApproval: (token, chat, emit) =>
      new ChatToolApproval({ chat, agentName: 'Codex', describe: describeCall, asksItself: () => false, queue, passes: passes.register(token, chat), rules, emit, restart }),
  });
  cleanups.push(() => codex.dispose());
  const savedDir = tempDir('cv-saved-');
  const saved = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => savedDir, now: () => Date.now() });
  const recorder = chatRecorder({ store: () => saved, ownerId: () => 'user-a', scrub: () => null, now: () => Date.now() });
  const published: LiveChatEvent[] = [];
  const publish = (envelope: ChatEventEnvelope) => {
    recorder.record(envelope);
    published.push(envelope.event);
    onEvent(envelope.event);
  };
  const host = new ChatHost(
    { codex: codexChatFactory(codex) },
    publish,
    () => CHAT_ID,
    recorder.started,
    { codex: codexChatResumer(codex) },
    {
      now: () => Date.now(),
      closeSessions: async () => {},
      askAgain: (chat: ChatRef, _provider, question, emit, stopped) => askAgain({ describe: describeCall, queue, rules, restart, agentName: 'Codex' }, chat, question, emit, stopped),
    },
    rules,
  );
  return { standIn, queue, saved, published, host };
}

/** The real recording of Codex after the restart, its call swapped for one of Conduit's own tools. */
function recordingAfterRestart(): string {
  const file = path.join(tempDir('cv-codex-tape-'), 'after-restart.jsonl');
  const recorded = fs.readFileSync(codexTapePath('process-dies-mid-approval-part2'), 'utf8');
  fs.writeFileSync(file, recorded.replaceAll('conduit_spike', 'conduit_app').replaceAll('write_note', 'entry_update_notes'));
  return file;
}

it('asks the question once more on Continue, and runs the call once when it is allowed', async () => {
  const account = signedInApp();
  const before = app(['process-dies-mid-approval-conduit'], (event) => {
    // As soon as the question waits, before anything else the recording sends.
    if (event.type === 'question') queueMicrotask(() => void account.state.authService.signOut());
  });
  lockWhenAccountEnds({ ...account.state, chatHost: before.host } as never);
  before.host.start('codex', { approvalMode: 'ask' });
  await before.host.send(CHAT_ID, before.host.typed('Note that web-01 is patched.'));
  await vi.waitFor(() => expect(before.published.at(-1)).toMatchObject({ type: 'question_taken_down', reason: 'chat_closed' }));
  expect(before.host.isOpen(CHAT_ID)).toBe(false);
  expect(before.queue.listPending()).toEqual([]);

  const saved = (await before.saved.read(CHAT_ID, 'user-a'))!.events;
  expect(workingAtEnd(saved)).toBe(true);

  const after = app([recordingAfterRestart()]);
  const ask = vi.spyOn(after.queue, 'ask');
  await after.host.resume(CHAT_ID, 'codex', resumePoint(saved)!, saved);
  await vi.waitFor(() => expect(after.queue.listPending()).toHaveLength(1));
  after.queue.answer(after.queue.listPending()[0].request_id, { choice: 'once' });
  await vi.waitFor(() => expect(after.published.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' }));

  expect(ask).toHaveBeenCalledTimes(1);
  const log = after.standIn.state().log;
  const told = log.filter((e) => e.method === 'turn/start').map((e) => e.params.input[0].text);
  expect(told).toEqual([expect.stringContaining('you asked to use entry_update_notes. The user has now allowed it: call it again to run it.')]);
  expect(log.filter((e) => e.kind === 'client' && e.method === null).map((e) => e.result.action)).toEqual(['accept']);
  expect(after.published.filter((e) => e.type === 'tool_result')).toHaveLength(1);
  expect(after.standIn.state().diverged).toBeNull();
});
