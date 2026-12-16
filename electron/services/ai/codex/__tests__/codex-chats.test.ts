// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentSessionTokens, AGENT_TOKEN_ENV } from '../../../agent-session-tokens.js';
import { findInstall } from '../../providers/provider-check.js';
import { applyChatEvents, newTranscript, type ChatEvent } from '../../../chats/chat-events.js';
import { CodexChats, type CodexChat } from '../codex-chats.js';
import { splitDetails } from '../../../chats/error-detail.js';
import { replied, replyEnded } from './codex-reply.js';
import { NO_TOOLS_MESSAGE } from '../../../chats/conduit-tools.js';
import { createCodexStandIn, standInProcesses, type CodexStandIn } from './codex-stand-in.js';


const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function standIn(tapes: string[], userMcpServers: string[] = []): CodexStandIn {
  const s = createCodexStandIn({ tapes, userMcpServers });
  cleanups.push(() => s.close());
  return s;
}

const MCP_PATH = '/app/mcp/dist/index.js';

class IssuedTokens extends AgentSessionTokens {
  readonly issued: string[] = [];
  override issue(): string {
    const token = super.issue();
    this.issued.push(token);
    return token;
  }
}

function chats(s: CodexStandIn | null, tokens = new AgentSessionTokens()) {
  const home = tempDir('cv-codex-home-');
  const chatFolder = path.join(tempDir('cv-codex-data-'), 'codex-chat');
  const env = s ? { PATH: path.dirname(s.executable), HOME: home } : { PATH: '', HOME: home };
  const host = new CodexChats({
    install: () => findInstall('codex', { env, home, systemFolders: [] }),
    chatFolder,
    conduitServer: (tokenEnv) => ({ command: 'node', args: [MCP_PATH], env: { CONDUIT_SOCKET_PATH: '/tmp/conduit-test.sock', ...tokenEnv } }),
    tokens,
  });
  cleanups.push(() => host.dispose());
  return { host, chatFolder, tokens };
}

function recorder() {
  const events: ChatEvent[] = [];
  return { events, onEvent: (e: ChatEvent) => events.push(e) };
}

const reply = (events: ChatEvent[]) => events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text).join('');
const clientRequests = (s: CodexStandIn, method: string) => s.state().log.filter((e) => e.kind === 'client' && e.method === method);

const BUILT_IN_TOOLS_OFF = {
  'features.shell_tool': false,
  'features.unified_exec': false,
  'features.view_image': false,
  'features.image_generation': false,
  'features.goals': false,
  'features.sleep_tool': false,
  'features.tool_suggest': false,
  'features.memories': false,
  'agents.enabled': false,
  web_search: 'disabled',
};

describe('a Codex chat', () => {
  it('streams the reply to a sent message, in order', async () => {
    const s = standIn(['stream-reply']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: null, onEvent });
    expect(chat.running).toBe(false);
    const sent = chat.send('SAY slow150 Hello from the stand-in model, streamed in parts.');
    expect(chat.running).toBe(true);
    await sent;
    await replyEnded(() => chat.running);
    expect(events[1]).toEqual({ type: 'user_message', text: 'SAY slow150 Hello from the stand-in model, streamed in parts.', id: expect.any(String) });
    expect(reply(events)).toBe('Hello from the stand-in model, streamed in parts. ');
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect(s.state().diverged).toBeNull();
  });

  it('takes a message once Codex started its turn, while the reply still runs, as a Claude chat takes one', async () => {
    const s = standIn(['interrupt']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: null, onEvent });
    await chat.send('SAY slow400 a long answer');
    expect(chat.running).toBe(true);
    expect(clientRequests(s, 'turn/start')).toHaveLength(1);
    expect(events.some((e) => e.type === 'turn_ended')).toBe(false);
    await chat.interrupt();
    await replyEnded(() => chat.running);
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
  });

  it('shows the reasoning summary Codex streams as thinking text, ahead of the reply', async () => {
    const s = standIn(['codex-thinking']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: null, onEvent });
    await replied(chat, 'SAY slow150 Hello from the stand-in model, streamed in parts.');
    const transcript = applyChatEvents(newTranscript('codex'), events);
    expect(transcript.messages.find((m) => m.role === 'agent')).toMatchObject({
      blocks: [
        { kind: 'thinking', text: '**Greeting the user**\n\nThey asked for a hello in parts.\n\nI will stream it.' },
        { kind: 'text', text: 'Hello from the stand-in model, streamed in parts. ' },
      ],
    });
    expect(s.state().diverged).toBeNull();
  });

  it('names its Codex thread and model first, so the saved chat can continue on it', async () => {
    const s = standIn(['stream-reply']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: 'gpt-6-luna', onEvent });
    expect(events).toEqual([{ type: 'conversation', id: chat.threadId, model: 'gpt-6-luna' }]);
    expect(chat.threadId).toMatch(/\S/);
  });

  it('opens its thread at the effort picked, names it with the conversation, and at medium when none was', async () => {
    const s = standIn(['stream-reply', 'stream-reply']);
    const picked = recorder();
    const high = await chats(s).host.start({ model: 'gpt-6-luna', effort: 'high', onEvent: picked.onEvent });
    expect(picked.events).toEqual([{ type: 'conversation', id: high.threadId, model: 'gpt-6-luna', effort: 'high' }]);
    const plain = recorder();
    const medium = await chats(s).host.start({ model: null, onEvent: plain.onEvent });
    expect(plain.events).toEqual([{ type: 'conversation', id: medium.threadId, model: null }]);
    const configs = clientRequests(s, 'thread/start').map((e) => e.params.config.model_reasoning_effort);
    expect(configs).toEqual(['high', 'medium']);
  });

  it('sends a changed effort with the next turns, and none until it changes', async () => {
    const s = standIn(['resume-part1'], ['conduit']);
    const { host } = chats(s);
    const chat = await host.start({ model: null, onEvent: () => {} });
    await replied(chat, 'SAY first answer');
    await chat.setEffort('max');
    await replied(chat, 'SAY second answer');
    const [first, second] = clientRequests(s, 'turn/start').map((e) => e.params);
    expect('effort' in first).toBe(false);
    expect(second.effort).toBe('max');
  });

  it('sends a changed model with the next turns, and none until it changes', async () => {
    const s = standIn(['resume-part1'], ['conduit']);
    const { host } = chats(s);
    const chat = await host.start({ model: 'gpt-6-luna', onEvent: () => {} });
    await replied(chat, 'SAY first answer');
    await chat.setModel('gpt-6.1-sol');
    await replied(chat, 'SAY second answer');
    const [first, second] = clientRequests(s, 'turn/start').map((e) => e.params);
    expect('model' in first).toBe(false);
    expect(second.model).toBe('gpt-6.1-sol');
    expect(s.state().diverged).toBeNull();
  });

  it("lists the models Codex names, with the efforts each takes, outside a chat's own requests", async () => {
    const s = standIn(['stream-reply']);
    const { host } = chats(s);
    const models = await host.listModels();
    expect(models.map((m) => m.value)).toEqual(['gpt-6-luna', 'gpt-6.1-sol']);
    expect(models[0]).toMatchObject({ label: expect.any(String), efforts: ['low', 'medium', 'high', 'xhigh', 'max'] });
    expect(clientRequests(s, 'model/list')).toHaveLength(1);
    expect(s.state().diverged).toBeNull();
  });

  it('resumes a thread at the effort the chat was saved at', async () => {
    const s = standIn(['resume-part1', 'resume-part2'], ['conduit']);
    const first = chats(s);
    const chat: CodexChat = await first.host.start({ model: null, effort: 'low', onEvent: () => {} });
    await replied(chat, 'SAY first answer');
    await replied(chat, 'SAY second answer');
    const threadId = chat.threadId;
    await first.host.dispose();
    const second = chats(s);
    await second.host.resume({ threadId, model: null, effort: 'xhigh', onEvent: () => {} });
    expect(clientRequests(s, 'thread/resume')[0].params.config.model_reasoning_effort).toBe('xhigh');
  });

  it('runs with the built-in tools removed, the user\'s own config cancelled and Conduit\'s tools attached under a name of its own', async () => {
    const s = standIn(['stream-reply'], ['conduit', 'tmux']);
    const { host, chatFolder } = chats(s);
    const chat = await host.start({ model: null, onEvent: () => {} });
    await replied(chat, 'hello');
    expect(clientRequests(s, 'config/read')).toHaveLength(1);
    const [start] = clientRequests(s, 'thread/start');
    expect(start.params).toMatchObject({ cwd: chatFolder, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only' });
    expect(start.params.config).toMatchObject({
      ...BUILT_IN_TOOLS_OFF,
      'features.hooks': false,
      'features.plugins': false,
      'features.apps': false,
      notify: [],
      'skills.include_instructions': false,
      'mcp_servers.conduit.enabled': false,
      'mcp_servers.tmux.enabled': false,
      'mcp_servers.conduit_app': {
        command: 'node',
        args: [MCP_PATH],
        env: { CONDUIT_SOCKET_PATH: '<set>', [AGENT_TOKEN_ENV]: '<set>' },
        default_tools_approval_mode: 'prompt',
        tool_timeout_sec: 3600,
      },
    });
    expect(s.state().diverged).toBeNull();
  });

  it('marks its tool calls as Conduit-started for as long as the chat is open', async () => {
    const s = standIn(['stream-reply']);
    const tokens = new IssuedTokens();
    const { host } = chats(s, tokens);
    const chat = await host.start({ model: null, onEvent: () => {} });
    expect(tokens.issued).toHaveLength(1);
    expect(tokens.isValid(tokens.issued[0])).toBe(true);
    chat.close();
    expect(tokens.isValid(tokens.issued[0])).toBe(false);
  });

  it('has its app-server gone once dispose settles, also when the last chat closing already stopped it', async () => {
    const s = standIn(['stream-reply']);
    const { host } = chats(s);
    const chat = await host.start({ model: null, onEvent: () => {} });
    await replied(chat, 'hello');
    expect(standInProcesses(s.dir)).toHaveLength(1);
    chat.close();
    await host.dispose();
    expect(standInProcesses(s.dir)).toEqual([]);
  });

  it('writes nothing into its folder or anywhere a project config could be', async () => {
    const s = standIn(['stream-reply']);
    const { host, chatFolder } = chats(s);
    const chat = await host.start({ model: null, onEvent: () => {} });
    await replied(chat, 'hello');
    expect(fs.readdirSync(chatFolder)).toEqual([]);
    expect(fs.readdirSync(s.codexHome)).toEqual([]);
  });

  it('says a file change was refused, and Codex is told no', async () => {
    const s = standIn(['file-change-declined']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: null, onEvent });
    await replied(chat, 'SAY change a file');
    expect(events).toContainEqual({ type: 'notice', text: 'Codex asked to change files on this computer. Conduit chats never change files, so it said no.' });
    expect(s.state().log.filter((e) => e.kind === 'client' && e.method === null).map((e) => e.result)).toEqual([{ decision: 'decline' }]);
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect(s.state().diverged).toBeNull();
  });

  it('stops a reply on request', async () => {
    const s = standIn(['interrupt']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: null, onEvent });
    const sent = chat.send('SAY slow400 a long answer');
    await chat.interrupt();
    await sent;
    await replyEnded(() => chat.running);
    expect(clientRequests(s, 'turn/interrupt')).toHaveLength(1);
    expect(clientRequests(s, 'turn/interrupt')[0].params.turnId).toBeTruthy();
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'done' });
    expect(s.state().diverged).toBeNull();
  });

  it('does not start when Codex answers with settings other than Conduit\'s, and says so in plain words with the detail kept apart', async () => {
    // The one recording from the real provider: its client sent no reviewer setting, and Codex 0.173
    // answered with the reviewer from the user's own config. The account check then shows a login, so
    // the refusal stands.
    const s = standIn(['settings-refused-signed-in']);
    const tokens = new IssuedTokens();
    const { host } = chats(s, tokens);
    const refused = await host.start({ model: null, onEvent: () => {} }).catch((err: Error) => err);
    expect(splitDetails((refused as Error).message)).toEqual({
      text: "Codex did not accept the settings Conduit needs for a safe chat, so the chat did not start. Check Codex's own config for approval or sandbox settings, then send again.",
      detail: 'approvals go to "auto_review", not to you',
    });
    expect(tokens.isValid(tokens.issued[0])).toBe(false);
    expect(clientRequests(s, 'turn/start')).toEqual([]);
  });

  it('says Codex is signed out, with how to sign in, when the settings are refused and the account has no login', async () => {
    const s = standIn(['signed-out-at-start']);
    const { host } = chats(s);
    await expect(host.start({ model: null, onEvent: () => {} })).rejects.toThrow(
      'Codex is not signed in, or its sign-in has ended. Sign in by running `codex login` in a terminal, then send the message again.',
    );
    expect(clientRequests(s, 'account/read')).toHaveLength(1);
    expect(s.state().diverged).toBeNull();
  });

  it('ends when Codex stops', async () => {
    const s = standIn(['process-dies-mid-approval-part1']);
    const { host } = chats(s);
    const { events, onEvent } = recorder();
    const chat = await host.start({ model: null, onEvent });
    await replied(chat, 'SAY write a note');
    expect(events.at(-1)).toEqual({ type: 'ended', message: 'Codex stopped working on this chat' });
    await expect(chat.send('again')).rejects.toThrow(/ended/);
  });

  it('tells the first chat on a newer, untested Codex so, once', async () => {
    const s = standIn(['two-chats-at-once']);
    const home = tempDir('cv-codex-home-');
    const env = { PATH: path.dirname(s.executable), HOME: home };
    const note = 'Codex 0.174.0 is newer than the version Conduit was tested with (0.173.0).';
    const host = new CodexChats({
      install: async () => ({ ...(await findInstall('codex', { env, home, systemFolders: [] })), note }),
      chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
      conduitServer: (tokenEnv) => ({ command: 'node', args: [MCP_PATH], env: { CONDUIT_SOCKET_PATH: '/tmp/conduit-test.sock', ...tokenEnv } }),
      tokens: new AgentSessionTokens(),
    });
    cleanups.push(() => host.dispose());
    const first = recorder();
    const second = recorder();
    await host.start({ model: null, onEvent: first.onEvent });
    await host.start({ model: null, onEvent: second.onEvent });
    expect(first.events.filter((e) => e.type === 'notice')).toEqual([{ type: 'notice', text: note }]);
    expect(second.events.filter((e) => e.type === 'notice')).toEqual([]);
  });

  it("does not start without Conduit's tools, with the same words as a Claude chat, and starts no thread", async () => {
    const s = standIn(['stream-reply']);
    const home = tempDir('cv-codex-home-');
    const env = { PATH: path.dirname(s.executable), HOME: home };
    const tokens = new IssuedTokens();
    const host = new CodexChats({
      install: () => findInstall('codex', { env, home, systemFolders: [] }),
      chatFolder: path.join(tempDir('cv-codex-data-'), 'codex-chat'),
      conduitServer: () => null,
      tokens,
    });
    cleanups.push(() => host.dispose());
    await expect(host.start({ model: null, onEvent: () => {} })).rejects.toThrow(NO_TOOLS_MESSAGE);
    expect(clientRequests(s, 'thread/start')).toEqual([]);
    expect(tokens.issued.filter((t) => tokens.isValid(t))).toEqual([]);
  });

  it('does not start without Codex, and says how to install it', async () => {
    const { host, chatFolder } = chats(null);
    await expect(host.start({ model: null, onEvent: () => {} })).rejects.toThrow(/Codex is not installed on this computer\. Install Codex/);
    expect(fs.existsSync(chatFolder)).toBe(false);
  });
});

describe('Codex chats together', () => {
  it('share one app-server, and each gets its own reply while both stream at once', async () => {
    const s = standIn(['two-chats-at-once']);
    const { host } = chats(s);
    const alpha = recorder();
    const bravo = recorder();
    const [a, b] = [await host.start({ model: null, onEvent: alpha.onEvent }), await host.start({ model: null, onEvent: bravo.onEvent })];
    await Promise.all([replied(a, 'SAY slow400 alpha one two three four five six seven eight'), replied(b, 'SAY slow400 bravo one two three four five six seven eight')]);
    expect(reply(alpha.events).trim()).toBe('alpha one two three four five six seven eight');
    expect(reply(bravo.events).trim()).toBe('bravo one two three four five six seven eight');
    expect(s.state().log.filter((e) => e.kind === 'launch')).toHaveLength(1);
    expect(s.state().diverged).toBeNull();
  });

  it('send the full settings again when a chat resumes on a new app-server, and when it forks', async () => {
    const s = standIn(['resume-part1', 'resume-part2', 'fork-rewind'], ['conduit']);
    const first = chats(s);
    const chat: CodexChat = await first.host.start({ model: null, onEvent: () => {} });
    await replied(chat, 'SAY first answer');
    await replied(chat, 'SAY second answer');
    const threadId = chat.threadId;
    await first.host.dispose();

    const second = chats(s);
    const resumedEvents = recorder();
    const resumed = await second.host.resume({ threadId, model: null, onEvent: resumedEvents.onEvent });
    expect(resumed.turns.map((t) => t.status)).toEqual(['completed', 'completed']);
    expect(resumedEvents.events).toEqual([]);
    await replied(resumed.chat, 'SAY third answer after resume');
    const firstTurnId = resumed.turns.at(-1)!.id;
    await second.host.dispose();

    const third = chats(s);
    const forkEvents = recorder();
    const fork = await third.host.fork({ threadId, lastTurnId: firstTurnId, model: null, onEvent: forkEvents.onEvent });
    expect(fork.chat.threadId).not.toBe(threadId);
    expect(forkEvents.events).toEqual([{ type: 'conversation', id: fork.chat.threadId, model: null }]);
    expect(fork.turns).toHaveLength(1);
    await third.host.listTurns(threadId);
    await replied(fork.chat, 'SAY answer on the rewound branch');

    for (const method of ['thread/start', 'thread/resume', 'thread/fork']) {
      const [sent] = clientRequests(s, method);
      expect(sent.params, method).toMatchObject({ approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only' });
      expect(sent.params.config, method).toMatchObject({ ...BUILT_IN_TOOLS_OFF, 'mcp_servers.conduit.enabled': false });
      expect(sent.params.config['mcp_servers.conduit_app'], method).toMatchObject({ tool_timeout_sec: 3600 });
    }
    expect(clientRequests(s, 'thread/resume')[0].params.excludeTurns).toBe(true);
    expect(clientRequests(s, 'config/read')).toHaveLength(3);
    expect(s.state().diverged).toBeNull();
  });

  it('refuse to continue a conversation Codex no longer has, and say so plainly', async () => {
    const s = standIn(['resume-part2']);
    const tokens = new IssuedTokens();
    const { host } = chats(s, tokens);
    await expect(host.resume({ threadId: 'a-thread-codex-never-had', model: null, onEvent: () => {} })).rejects.toThrow(
      /^Codex could not open this chat's conversation again, so the chat cannot continue \(.+\)\. Start a new chat to carry on\.$/,
    );
    expect(tokens.isValid(tokens.issued[0])).toBe(false);
    expect(clientRequests(s, 'turn/start')).toEqual([]);
  });
});
