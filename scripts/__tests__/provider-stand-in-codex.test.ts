// @vitest-environment node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { afterEach, describe, expect, it } from 'vitest';

interface CodexStandIn {
  executable: string;
  codexHome: string;
  state(): { position: { tape: number }; diverged: string | null; log: Array<Record<string, unknown>> };
  close(): void;
  release(): void;
  releaseName(): void;
}
const { createCodexStandIn } = (await import('../provider-stand-ins/stand-in.mjs' as string)) as {
  createCodexStandIn(opts: { tapes: string[]; userMcpServers?: string[]; holdReply?: boolean; exposeMcpConfig?: boolean; holdName?: boolean }): CodexStandIn;
};

// Provider wire messages are untyped JSON that the tests read several levels deep.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Msg = Record<string, any>;
const tapeFile = (name: string) => path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'provider-stand-ins', 'codex', 'tapes', `${name}.jsonl`);
const standIns: CodexStandIn[] = [];
const children: Array<{ kill(): void }> = [];
afterEach(() => {
  for (const c of children.splice(0)) c.kill();
  for (const s of standIns.splice(0)) s.close();
});

function standIn(...tapes: string[]): CodexStandIn {
  const s = createCodexStandIn({ tapes });
  standIns.push(s);
  return s;
}

/** A JSON-RPC client over the app-server's stdio, with its own request ids. */
function appServer(s: CodexStandIn) {
  const child = spawn(s.executable, ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  const received: Msg[] = [];
  const waiters: Array<() => void> = [];
  let ended = false;
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    received.push(JSON.parse(line));
    for (const w of waiters.splice(0)) w();
  });
  lines.on('close', () => {
    ended = true;
    for (const w of waiters.splice(0)) w();
  });
  const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  let nextId = 100;
  let seen = 0;
  const api = {
    received,
    exit,
    write: (msg: Msg) => child.stdin.write(`${JSON.stringify(msg)}\n`),
    close: () => child.stdin.end(),
    async waitFor(pred: (m: Msg) => boolean, from = 0): Promise<Msg> {
      for (;;) {
        const found = received.slice(from).find(pred);
        if (found) return found;
        if (ended) throw new Error(`the app-server ended; stand-in state: ${JSON.stringify(s.state().diverged)}`);
        await new Promise<void>((r) => waiters.push(r));
      }
    },
    /** The next message that matches, after the ones already taken. */
    async next(pred: (m: Msg) => boolean): Promise<Msg> {
      const found = await api.waitFor(pred, seen);
      seen = received.indexOf(found) + 1;
      return found;
    },
    async request(method: string, params?: Msg): Promise<Msg> {
      const id = nextId++;
      api.write({ id, method, ...(params ? { params } : {}) });
      return api.waitFor((m) => m.id === id && m.method === undefined);
    },
    notify: (method: string) => api.write({ method }),
    answer: (id: number, result: Msg) => api.write({ id, result }),
  };
  return api;
}

const CONDUIT_SERVER = { command: 'node', args: ['/app/mcp/dist/index.js'], default_tools_approval_mode: 'prompt', tool_timeout_sec: 3600 };

/** The per-chat settings the Codex checks found a Conduit chat must send. */
function chatSettings(extra: Msg = {}): Msg {
  return {
    cwd: '/tmp/conduit-chat',
    model: 'gpt-6-luna',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'user',
    sandbox: 'read-only',
    config: {
      'features.shell_tool': false, 'features.unified_exec': false, 'features.view_image': false, 'features.image_generation': false,
      'features.goals': false, 'features.sleep_tool': false, 'features.tool_suggest': false, 'features.memories': false,
      'agents.enabled': false, web_search: 'disabled', 'features.hooks': false, 'features.plugins': false, 'features.apps': false,
      notify: [], 'skills.include_instructions': false, model_reasoning_effort: 'low', 'mcp_servers.conduit_app': CONDUIT_SERVER,
    },
    ...extra,
  };
}

async function start(server: ReturnType<typeof appServer>) {
  const init = await server.request('initialize', { clientInfo: { name: 'conduit', title: 'Conduit', version: '0.0.0' }, capabilities: { experimentalApi: true, requestAttestation: false } });
  server.notify('initialized');
  return init;
}

const startServer = start;
const say = (text: string) => ({ input: [{ type: 'text', text, text_elements: [] }] });

describe('the Codex stand-in app-server', () => {
  it('answers --version with the recorded Codex version', () => {
    const s = standIn('stream-reply');
    expect(execFileSync(s.executable, ['--version'], { encoding: 'utf8' })).toBe('codex-cli 0.173.0\n');
  });

  it('streams a reply in parts, answering each request under the client\'s own id', async () => {
    const s = standIn('stream-reply');
    const server = appServer(s);
    const init = await start(server);
    expect(init.id).toBe(100);
    const started = await server.request('thread/start', chatSettings());
    const threadId = started.result.thread.id;
    const turn = await server.request('turn/start', { threadId, ...say('Hello') });
    expect(turn.result.turn.status).toBe('inProgress');
    await server.waitFor((m) => m.method === 'turn/completed');
    const deltas = server.received.filter((m) => m.method === 'item/agentMessage/delta').map((m) => m.params.delta).join('');
    expect(deltas.length).toBeGreaterThan(0);
    const done = server.received.find((m) => m.method === 'item/completed' && m.params.item.type === 'agentMessage');
    expect(done?.params.item.text).toBe(deltas.trim());
    server.close();
    expect(await server.exit).toEqual({ code: 0, signal: null });
    expect(s.state().diverged).toBeNull();
  });

  it('holds a reply before its first part until the scenario releases it', async () => {
    const s = createCodexStandIn({ tapes: ['stream-reply'], holdReply: true });
    standIns.push(s);
    const server = appServer(s);
    await start(server);
    const started = await server.request('thread/start', chatSettings());
    await server.request('turn/start', { threadId: started.result.thread.id, ...say('Hello') });
    await new Promise((r) => setTimeout(r, 300));
    expect(server.received.some((m) => m.method === 'item/agentMessage/delta')).toBe(false);
    expect(s.state().log.some((e) => e.kind === 'held')).toBe(true);
    s.release();
    await server.waitFor((m) => m.method === 'turn/completed');
    expect(server.received.some((m) => m.method === 'item/agentMessage/delta')).toBe(true);
    expect(s.state().diverged).toBeNull();
  });

  it('keeps every change while its processes and the scenario change its state at the same time', async () => {
    const s = createCodexStandIn({ tapes: ['stream-reply', 'stream-reply'], holdReply: true, holdName: true });
    standIns.push(s);
    const servers = [appServer(s), appServer(s)];
    await Promise.all(servers.map(start));
    const ROUNDS = 40;
    const PER_ROUND = 10;
    for (let round = 0; round < ROUNDS; round++) {
      const asked = servers.map((server) => Array.from({ length: PER_ROUND }, () => server.request('model/list', {})));
      s.releaseName();
      if (round === ROUNDS / 2) s.release();
      await Promise.all(asked.flat());
    }
    const state = s.state() as ReturnType<CodexStandIn['state']> & { namesReleased?: number; hold?: string | null };
    expect(state.log.filter((e) => e.method === 'model/list')).toHaveLength(ROUNDS * PER_ROUND * servers.length);
    expect(state.namesReleased).toBe(ROUNDS);
    expect(state.hold).toBeNull();
    expect(state.position.tape).toBe(2);
    expect(new Set(state.log.filter((e) => e.kind === 'launch').map((e) => e.pid)).size).toBe(2);
  });

  it('fails loudly when a chat leaves out a setting the recording sent', async () => {
    const s = standIn('stream-reply');
    const server = appServer(s);
    await start(server);
    const settings = chatSettings();
    delete settings.approvalsReviewer;
    const reply = await server.request('thread/start', settings);
    expect(reply.error.message).toContain('thread/start: approvalsReviewer');
    expect((await server.exit).code).toBe(3);
    expect(s.state().diverged).toContain('approvalsReviewer');
  });

  it('fails loudly on a request the recordings left out', async () => {
    const s = standIn('stream-reply');
    const server = appServer(s);
    await start(server);
    const reply = await server.request('thread/list', {});
    expect(reply.error.message).toContain('the recording\'s client sent "thread/start" here; this client sent "thread/list"');
    expect((await server.exit).code).toBe(3);
  });

  it('answers config/read outside the recordings, from the decoy config with the user\'s own server names', async () => {
    const s = createCodexStandIn({ tapes: ['stream-reply'], userMcpServers: ['conduit', 'tmux'] });
    standIns.push(s);
    const server = appServer(s);
    await start(server);
    const config = await server.request('config/read', { includeLayers: false });
    expect(Object.keys(config.result.config.mcp_servers)).toEqual(['conduit', 'tmux']);
    expect(config.result.config.approvals_reviewer).toBeNull();
    const started = await server.request('thread/start', chatSettings());
    expect(started.result.thread.id).toBeTruthy();
    expect(s.state().diverged).toBeNull();
  });

  it('answers config/read with no servers of the user\'s own by default', async () => {
    const s = standIn('stream-reply');
    const server = appServer(s);
    await start(server);
    const config = await server.request('config/read', {});
    expect(config.result.config.mcp_servers).toEqual({});
  });

  it('logs what each client request sent, with environment values hidden', async () => {
    const s = standIn('stream-reply');
    const server = appServer(s);
    await start(server);
    const settings = chatSettings();
    settings.config['mcp_servers.conduit_app'] = { ...CONDUIT_SERVER, env: { CONDUIT_AGENT_TOKEN: 'not-a-real-token' } };
    await server.request('thread/start', settings);
    const logged = s.state().log.find((e) => e.method === 'thread/start') as { params: Msg };
    expect(logged.params.approvalsReviewer).toBe('user');
    expect(logged.params.config['mcp_servers.conduit_app'].env).toEqual({ CONDUIT_AGENT_TOKEN: '<set>' });
    expect(JSON.stringify(s.state())).not.toContain('not-a-real-token');
  });

  it('keeps the chat\'s own tool server with its environment values only when asked to', async () => {
    const start = async (exposeMcpConfig: boolean) => {
      const s = createCodexStandIn({ tapes: ['stream-reply'], exposeMcpConfig });
      standIns.push(s);
      const server = appServer(s);
      await startServer(server);
      const settings = chatSettings();
      settings.config['mcp_servers.conduit_app'] = { ...CONDUIT_SERVER, env: { CONDUIT_AGENT_TOKEN: 'not-a-real-token' } };
      await server.request('thread/start', settings);
      return s.state().log.find((e) => e.method === 'thread/start') as { mcpServersWithEnv?: Msg };
    };
    expect((await start(true)).mcpServersWithEnv).toEqual({ conduit_app: { ...CONDUIT_SERVER, env: { CONDUIT_AGENT_TOKEN: 'not-a-real-token' } } });
    expect((await start(false)).mcpServersWithEnv).toBeUndefined();
  });

  it('asks every time in prompt mode: the first answer is accept, the second decline', async () => {
    const s = standIn('approval-ask-every-time');
    const server = appServer(s);
    await start(server);
    const threadId = (await server.request('thread/start', chatSettings())).result.thread.id;
    await server.request('turn/start', { threadId, ...say('write a note') });
    const first = await server.next((m) => m.method === 'mcpServer/elicitation/request');
    expect(first.params._meta).toMatchObject({ codex_approval_kind: 'mcp_tool_call', tool_name: 'write_note' });
    server.answer(first.id, { action: 'accept', content: null, _meta: null });
    const ran = await server.next((m) => m.method === 'item/completed' && m.params.item.type === 'mcpToolCall');
    expect(ran.params.item.status).toBe('completed');
    await server.next((m) => m.method === 'turn/completed');

    await server.request('turn/start', { threadId, ...say('write a note') });
    const second = await server.next((m) => m.method === 'mcpServer/elicitation/request');
    server.answer(second.id, { action: 'decline', content: null, _meta: null });
    const refused = await server.next((m) => m.method === 'item/completed' && m.params.item.type === 'mcpToolCall');
    expect(refused.params.item.status).toBe('failed');
    expect(JSON.stringify(refused.params.item.error)).toContain('user rejected MCP tool call');
  });

  it('runs a read-only tool without asking in writes mode and asks for the write tool', async () => {
    const s = standIn('approval-reads-run-writes-ask');
    const server = appServer(s);
    await start(server);
    const threadId = (await server.request('thread/start', chatSettings())).result.thread.id;
    await server.request('turn/start', { threadId, ...say('read a note') });
    await server.next((m) => m.method === 'turn/completed');
    expect(server.received.some((m) => m.method === 'mcpServer/elicitation/request')).toBe(false);
    await server.request('turn/start', { threadId, ...say('write a note') });
    const asked = await server.next((m) => m.method === 'mcpServer/elicitation/request');
    expect(asked.params._meta.tool_name).toBe('write_note');
  });

  it('never asks in approve mode', async () => {
    const s = standIn('approval-full-auto');
    const server = appServer(s);
    await start(server);
    const threadId = (await server.request('thread/start', chatSettings())).result.thread.id;
    await server.request('turn/start', { threadId, ...say('write a note') });
    await server.next((m) => m.method === 'turn/completed');
    expect(server.received.some((m) => m.method === 'mcpServer/elicitation/request')).toBe(false);
  });

  it('fails loudly when the client answers a question differently from the recording', async () => {
    const s = standIn('approval-ask-every-time');
    const server = appServer(s);
    await start(server);
    const threadId = (await server.request('thread/start', chatSettings())).result.thread.id;
    await server.request('turn/start', { threadId, ...say('write a note') });
    const asked = await server.next((m) => m.method === 'mcpServer/elicitation/request');
    server.answer(asked.id, { action: 'decline', content: null, _meta: null });
    expect((await server.exit).code).toBe(3);
    expect(s.state().diverged).toContain('result.action is "decline", the recording has "accept"');
  });

  it('dies with a question open; after the restart the turn reads interrupted, nothing is asked again, and a new turn asks afresh', async () => {
    const s = standIn('process-dies-mid-approval-part1', 'process-dies-mid-approval-part2');
    const first = appServer(s);
    await start(first);
    const threadId = (await first.request('thread/start', chatSettings())).result.thread.id;
    await first.request('turn/start', { threadId, ...say('write a note') });
    await first.next((m) => m.method === 'mcpServer/elicitation/request');
    expect(await first.exit).toEqual({ code: null, signal: 'SIGKILL' });

    const second = appServer(s);
    await start(second);
    const resumed = await second.request('thread/resume', { threadId, ...chatSettings() });
    expect(resumed.result.thread.id).toBe(threadId);
    const turns = await second.request('thread/turns/list', { threadId });
    expect(turns.result.data.map((t: Msg) => t.status)).toEqual(['interrupted']);
    expect(second.received.some((m) => m.method === 'mcpServer/elicitation/request')).toBe(false);

    await second.request('turn/start', { threadId, ...say('write a note') });
    const askedAgain = await second.next((m) => m.method === 'mcpServer/elicitation/request');
    expect(askedAgain.params.threadId).toBe(threadId);
    second.answer(askedAgain.id, { action: 'accept', content: null, _meta: null });
    await second.next((m) => m.method === 'turn/completed');
  });

  it('resumes a chat in a new process and rewinds it with a fork that keeps the original turns', async () => {
    const s = standIn('resume-part1', 'resume-part2', 'fork-rewind');
    const first = appServer(s);
    await start(first);
    const threadId = (await first.request('thread/start', chatSettings())).result.thread.id;
    const firstTurn = await first.request('turn/start', { threadId, ...say('first') });
    await first.next((m) => m.method === 'turn/completed');
    await first.request('turn/start', { threadId, ...say('second') });
    await first.next((m) => m.method === 'turn/completed');
    first.close();
    await first.exit;

    const second = appServer(s);
    await start(second);
    await second.request('thread/resume', { threadId, ...chatSettings({ excludeTurns: true }) });
    expect((await second.request('thread/turns/list', { threadId })).result.data).toHaveLength(2);
    await second.request('turn/start', { threadId, ...say('third') });
    await second.next((m) => m.method === 'turn/completed');
    second.close();
    await second.exit;

    const third = appServer(s);
    await start(third);
    const fork = await third.request('thread/fork', { threadId, lastTurnId: firstTurn.result.turn.id, ...chatSettings({ excludeTurns: true }) });
    const forkId = fork.result.thread.id;
    expect(forkId).not.toBe(threadId);
    expect(fork.result.thread.forkedFromId).toBe(threadId);
    expect((await third.request('thread/turns/list', { threadId: forkId })).result.data).toHaveLength(1);
    expect((await third.request('thread/turns/list', { threadId })).result.data).toHaveLength(3);
    await third.request('turn/start', { threadId: forkId, ...say('on the branch') });
    await third.next((m) => m.method === 'turn/completed');
    expect(s.state().diverged).toBeNull();
  });

  /** The settings with each tool set to ask, as the steer recordings' client sent them. */
  const askingSettings = (): Msg => {
    const settings = chatSettings();
    settings.config['mcp_servers.conduit_app'] = { ...CONDUIT_SERVER, tools: { entry_info: { approval_mode: 'prompt' } } };
    return settings;
  };

  it('names a message steered into a turn back by the id its client gave it, also in a later process', async () => {
    const s = standIn('steer-part1', 'steer-process-dies-part2');
    const first = appServer(s);
    await start(first);
    const threadId = (await first.request('thread/start', askingSettings())).result.thread.id;
    const turnId = (await first.request('turn/start', { threadId, ...say('look at web-01') })).result.turn.id;
    const asked = await first.next((m) => m.method === 'mcpServer/elicitation/request');
    first.answer(asked.id, { action: 'accept', content: null, _meta: null });
    await first.next((m) => m.method === 'item/completed' && m.params.item.type === 'mcpToolCall');
    expect((await first.request('turn/steer', { threadId, clientUserMessageId: 'mine', expectedTurnId: turnId, ...say('Skip web-02') })).result).toEqual({ turnId });
    const read = await first.next((m) => m.method === 'item/started' && m.params.item.type === 'userMessage' && m.params.item.clientId !== null);
    expect(read.params).toMatchObject({ turnId, item: { clientId: 'mine' } });
    first.close();
    await first.exit;

    const second = appServer(s);
    await start(second);
    const later = JSON.parse(fs.readFileSync(tapeFile('steer-process-dies-part2'), 'utf8').split('\n').find((l) => l.includes('"thread/turns/list"'))!).msg.params.threadId;
    const turns = (await second.request('thread/turns/list', { threadId: later, itemsView: 'full', limit: 1 })).result.data;
    expect(turns[0].items.filter((i: Msg) => i.type === 'userMessage').map((i: Msg) => i.clientId)).toEqual([null, 'mine']);
    expect(s.state().diverged).toBeNull();
  });

  it('fails loudly when a steer expects another turn than the one that runs', async () => {
    const s = standIn('steer-part1');
    const server = appServer(s);
    await start(server);
    const threadId = (await server.request('thread/start', askingSettings())).result.thread.id;
    await server.request('turn/start', { threadId, ...say('look at web-01') });
    const asked = await server.next((m) => m.method === 'mcpServer/elicitation/request');
    server.answer(asked.id, { action: 'accept', content: null, _meta: null });
    await server.request('turn/steer', { threadId, clientUserMessageId: 'mine', expectedTurnId: 'another-turn', ...say('Skip web-02') });
    expect((await server.exit).code).toBe(3);
    expect(s.state().diverged).toContain('expectedTurnId is "another-turn"');
  });

  it('serves two chats at once, every event naming its thread', async () => {
    const s = standIn('two-chats-at-once');
    const server = appServer(s);
    await start(server);
    const a = (await server.request('thread/start', chatSettings())).result.thread.id;
    const b = (await server.request('thread/start', chatSettings())).result.thread.id;
    server.write({ id: 1, method: 'turn/start', params: { threadId: a, ...say('alpha') } });
    server.write({ id: 2, method: 'turn/start', params: { threadId: b, ...say('bravo') } });
    await server.waitFor((m) => m.method === 'turn/completed' && m.params.threadId === a);
    await server.waitFor((m) => m.method === 'turn/completed' && m.params.threadId === b);
    const deltas = server.received.filter((m) => m.method === 'item/agentMessage/delta');
    const order = deltas.map((m) => m.params.threadId);
    expect(new Set(order)).toEqual(new Set([a, b]));
    expect(order.indexOf(b)).toBeLessThan(order.lastIndexOf(a));
  });

  it('fails loudly when a turn names a thread the app-server did not hand out', async () => {
    const s = standIn('stream-reply');
    const server = appServer(s);
    await start(server);
    await server.request('thread/start', chatSettings());
    const reply = await server.request('turn/start', { threadId: 'not-a-thread', ...say('hello') });
    expect(reply.error.message).toContain('turn/start: threadId is "not-a-thread"');
  });
});
