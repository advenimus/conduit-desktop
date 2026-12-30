// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import readline from 'node:readline';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forkSession, getSessionMessages, query, type CanUseTool, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

interface ClaudeStandIn {
  executable: string;
  configDir: string;
  dir: string;
  state(): { position: { segment: number }; diverged: string | null; log: Array<Record<string, unknown>> };
  close(): void;
}
const { createClaudeStandIn } = (await import('../provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[]; exposeMcpConfig?: boolean }): ClaudeStandIn;
};

const standIns: ClaudeStandIn[] = [];
const folders: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const s of standIns.splice(0)) s.close();
  for (const f of folders.splice(0)) fs.rmSync(f, { recursive: true, force: true });
});

function standIn(...tapes: string[]): ClaudeStandIn {
  return standInWith({}, ...tapes);
}

function standInWith(opts: { exposeMcpConfig?: boolean }, ...tapes: string[]): ClaudeStandIn {
  const s = createClaudeStandIn({ tapes, ...opts });
  standIns.push(s);
  return s;
}

function chatFolder(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-'));
  folders.push(dir);
  return fs.realpathSync(dir);
}

/** The prompt stream a chat keeps open, as the engine does. */
function promptStream() {
  const waiting: Array<(r: IteratorResult<SDKUserMessage>) => void> = [];
  const queued: SDKUserMessage[] = [];
  let ended = false;
  return {
    send(text: string, uuid: string = randomUUID()) {
      const msg = { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid } as SDKUserMessage;
      const w = waiting.shift();
      if (w) w({ value: msg, done: false });
      else queued.push(msg);
      return uuid;
    },
    end() {
      ended = true;
      for (const w of waiting.splice(0)) w({ value: undefined, done: true });
    },
    iterable: {
      [Symbol.asyncIterator]() {
        return {
          next: () => {
            const msg = queued.shift();
            if (msg) return Promise.resolve({ value: msg, done: false as const });
            if (ended) return Promise.resolve({ value: undefined, done: true as const });
            return new Promise<IteratorResult<SDKUserMessage>>((resolve) => waiting.push(resolve));
          },
        };
      },
    } as AsyncIterable<SDKUserMessage>,
  };
}

const allowAll: CanUseTool = async (_name, input) => ({ behavior: 'allow', updatedInput: input });

function chatOptions(s: ClaudeStandIn, cwd: string, extra: Partial<Options> = {}): Options {
  return {
    pathToClaudeCodeExecutable: s.executable,
    cwd,
    env: { HOME: os.homedir(), PATH: '/usr/bin:/bin', TMPDIR: os.tmpdir() },
    settingSources: [],
    tools: [],
    strictMcpConfig: true,
    settings: { disableClaudeAiConnectors: true },
    includePartialMessages: true,
    permissionMode: 'default',
    canUseTool: allowAll,
    mcpServers: { conduit: { type: 'stdio', command: process.execPath, args: ['-e', ''] } },
    ...extra,
  };
}

/** Reads messages until `count` results arrived (or the stream ends). */
async function readTurns(it: AsyncIterator<SDKMessage>, count: number): Promise<SDKMessage[]> {
  const out: SDKMessage[] = [];
  let results = 0;
  while (results < count) {
    const next = await it.next();
    if (next.done) break;
    out.push(next.value);
    if (next.value.type === 'result') results++;
  }
  return out;
}

/** Reads every message until the stream ends; rejects with the error the SDK throws. */
async function drain(it: AsyncIterator<SDKMessage>): Promise<SDKMessage[]> {
  const out: SDKMessage[] = [];
  for (;;) {
    const next = await it.next();
    if (next.done) return out;
    out.push(next.value);
  }
}

function texts(messages: SDKMessage[]): string[] {
  return messages.flatMap((m) =>
    m.type === 'assistant' ? m.message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])) : [],
  );
}

describe('the Claude stand-in through the Agent SDK', () => {
  it('streams a recorded reply in order and ends the turn with a result', async () => {
    const s = standIn('resume-after-restart');
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder()) });
    prompt.send('Remember the code word PELICAN. Reply ok.');
    const messages = await readTurns(q, 1);
    prompt.end();

    const kinds = messages.filter((m) => m.type !== 'stream_event').map((m) => (m.type === 'system' ? `system/${m.subtype}` : m.type));
    expect(kinds[0]).toBe('system/init');
    expect(kinds.at(-1)).toBe('result');
    expect(messages.some((m) => m.type === 'stream_event')).toBe(true);
    expect(texts(messages)).toEqual(['ok']);
    const result = messages.at(-1);
    expect(result?.type === 'result' && result.subtype).toBe('success');
    expect(await q.next()).toEqual({ done: true, value: undefined });
  });

  it('asks canUseTool about each call: Once runs it, and Deny with a note reaches the agent as an error result', async () => {
    const s = standIn('ask-allow-deny');
    const asked: Array<{ name: string; toolUseID: string; displayName?: string; server?: string }> = [];
    const answers = [
      (input: Record<string, unknown>) => ({ behavior: 'allow' as const, updatedInput: input }),
      () => ({ behavior: 'deny' as const, message: 'Not now. Note from the user: try tomorrow.' }),
    ];
    const canUseTool: CanUseTool = async (name, input, opts) => {
      asked.push({ name, toolUseID: opts.toolUseID, displayName: opts.displayName, server: opts.mcpServer?.name });
      return answers[asked.length - 1](input);
    };
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { canUseTool }) });
    prompt.send('Echo hello.');
    const first = await readTurns(q, 1);
    prompt.send('Echo world.');
    const second = await readTurns(q, 1);
    prompt.end();
    await drain(q);

    expect(asked.map((a) => [a.name, a.displayName, a.server])).toEqual([
      ['mcp__conduit__echo', 'Echo', 'conduit'],
      ['mcp__conduit__echo', 'Echo', 'conduit'],
    ]);
    expect(JSON.stringify(toolResults(first))).toContain('echo: hello');
    const denied = toolResults(second);
    expect(denied).toEqual([{ toolUseId: asked[1].toolUseID, isError: true, content: 'Not now. Note from the user: try tomorrow.' }]);
  });

  it('fails loudly when the host answers a call differently from the recording', async () => {
    const s = standIn('mode-ask');
    const deny: CanUseTool = async () => ({ behavior: 'deny', message: 'no' });
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { canUseTool: deny }) });
    prompt.send('List the hosts.');
    await expect(drain(q)).rejects.toThrow('continues after "allow" for mcp__conduit__list_hosts; the host answered "deny"');
    prompt.end();
    expect(s.state().diverged).toContain('the host answered "deny"');
  });

  it('fails loudly when the recording hands a message over as a batch of tool calls ends and the host does not', async () => {
    const goOn = { PostToolBatch: [{ hooks: [async () => ({})] }] };
    for (const [hooks, why] of [[undefined, 'the host registered none'], [goOn, 'the host sent none']] as const) {
      const s = standIn('waiting-read-mid-reply');
      const prompt = promptStream();
      const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), hooks ? { hooks } : {}) });
      prompt.send('Echo hello.');
      await expect(drain(q)).rejects.toThrow(why);
      prompt.end();
    }
  });

  it('refuses to stop a turn the recording does not stop', async () => {
    const s = standIn('ask-allow-deny');
    const prompt = promptStream();
    let stopped: Promise<unknown> | undefined;
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { canUseTool: async (_name, input) => {
      stopped ??= q.interrupt().catch((err: Error) => err.message);
      await stopped;
      return { behavior: 'allow', updatedInput: input };
    } }) });
    prompt.send('Echo hello.');
    await readTurns(q, 1);
    prompt.end();
    await drain(q);
    expect(await stopped).toContain('does not replay "interrupt"');
  });

  it('fails loudly when the host starts Claude without the options the recording used', async () => {
    const s = standIn('resume-after-restart');
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { strictMcpConfig: false, settings: {} }) });
    prompt.send('Hello.');
    const failure = drain(q);
    await expect(failure).rejects.toThrow('the recording used strictMcpConfig: true, the host did not');
    await expect(failure).rejects.toThrow('settings.disableClaudeAiConnectors: true');
    prompt.end();
  });

  it('names the host\'s own MCP server in the stream and fails loudly with more than one', async () => {
    const one = standIn('resume-after-restart');
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(one, chatFolder(), { mcpServers: { conduit_app: { type: 'stdio', command: 'node' } } }) });
    prompt.send('Hello.');
    const init = (await readTurns(q, 1)).find((m) => m.type === 'system' && m.subtype === 'init');
    prompt.end();
    await drain(q);
    expect(init?.type === 'system' && init.subtype === 'init' && init.tools).toEqual([
      'mcp__conduit_app__delete_entry',
      'mcp__conduit_app__echo',
      'mcp__conduit_app__list_hosts',
    ]);

    const two = standIn('resume-after-restart');
    prompt = promptStream();
    const servers = { a: { type: 'stdio' as const, command: 'node' }, b: { type: 'stdio' as const, command: 'node' } };
    q = query({ prompt: prompt.iterable, options: chatOptions(two, chatFolder(), { mcpServers: servers }) });
    prompt.send('Hello.');
    await expect(drain(q)).rejects.toThrow('has one MCP server; the host configured 2 (a, b)');
    prompt.end();
  });

  it('hides the MCP server environment in its log, and keeps it only when a scenario asks for it', async () => {
    const env = { CONDUIT_AGENT_TOKEN: 'secret-token' };
    const initEntry = async (s: ClaudeStandIn) => {
      const prompt = promptStream();
      const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { mcpServers: { conduit: { type: 'stdio', command: 'node', env } } }) });
      prompt.send('Hello.');
      await readTurns(q, 1);
      prompt.end();
      await drain(q);
      return s.state().log.find((l) => l.kind === 'init') as { mcpServers: { conduit: { env: unknown } }; mcpServersWithEnv?: { conduit: { env: unknown } } };
    };
    const hidden = await initEntry(standIn('resume-after-restart'));
    expect(hidden.mcpServers.conduit.env).toEqual({ CONDUIT_AGENT_TOKEN: '<set>' });
    expect(hidden.mcpServersWithEnv).toBeUndefined();
    const exposed = await initEntry(standInWith({ exposeMcpConfig: true }, 'resume-after-restart'));
    expect(exposed.mcpServers.conduit.env).toEqual({ CONDUIT_AGENT_TOKEN: '<set>' });
    expect(exposed.mcpServersWithEnv?.conduit.env).toEqual(env);
  });

  it('resumes the same session in a new process after the first one ends, and the session file holds both turns', async () => {
    const s = standIn('resume-after-restart');
    vi.stubEnv('CLAUDE_CONFIG_DIR', s.configDir);
    const cwd = chatFolder();
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd) });
    const firstUuid = prompt.send('Remember the code word PELICAN. Reply ok.');
    const first = await readTurns(q, 1);
    prompt.end();
    await drain(q);
    const sessionId = first[0].session_id;

    prompt = promptStream();
    q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd, { resume: sessionId }) });
    const secondUuid = prompt.send('What was the code word?');
    const second = await readTurns(q, 1);
    prompt.end();
    await drain(q);

    expect(texts(second).filter((t) => t !== '')).toEqual(['PELICAN']);
    expect(new Set(second.map((m) => m.session_id))).toEqual(new Set([sessionId]));
    const saved = await getSessionMessages(sessionId);
    expect(saved.map((m) => m.type)).toEqual(['user', 'assistant', 'user', 'assistant', 'assistant']);
    expect(saved[0].uuid).toBe(firstUuid);
    expect(saved[2].uuid).toBe(secondUuid);
  });

  it('fails loudly when the recording resumes but the host starts a new session', async () => {
    const s = standIn('resume-after-restart');
    const cwd = chatFolder();
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd) });
    prompt.send('Remember the code word PELICAN. Reply ok.');
    await readTurns(q, 1);
    prompt.end();
    await drain(q);

    prompt = promptStream();
    q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd) });
    prompt.send('What was the code word?');
    await expect(drain(q)).rejects.toThrow('resumes session');
    prompt.end();
  });


  it('rewinds by forking: the fork has new message ids, resumes on its own branch, and the original stays whole', async () => {
    const s = standIn('fork-rewind');
    vi.stubEnv('CLAUDE_CONFIG_DIR', s.configDir);
    const cwd = chatFolder();
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd) });
    for (const word of ['APPLE', 'BANANA', 'CHERRY']) prompt.send(`Remember the word ${word}. Reply ok.`);
    const base = await readTurns(q, 3);
    prompt.end();
    await drain(q);
    const original = base[0].session_id;
    const before = await getSessionMessages(original);
    expect(before).toHaveLength(6);

    const { sessionId: forked } = await forkSession(original, { upToMessageId: before[1].uuid });
    const branch = await getSessionMessages(forked);
    expect(branch).toHaveLength(2);
    expect(branch.some((m) => before.some((b) => b.uuid === m.uuid))).toBe(false);

    prompt = promptStream();
    q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd, { resume: forked }) });
    prompt.send('List every word I asked you to remember, comma separated, nothing else.');
    const answer = await readTurns(q, 1);
    prompt.end();
    await drain(q);

    expect(texts(answer)).toEqual(['APPLE']);
    expect(answer.every((m) => m.session_id === forked)).toBe(true);
    expect(await getSessionMessages(original)).toEqual(before);
    expect(await getSessionMessages(forked)).toHaveLength(4);
  });

  it('fails loudly when the recording resumes a fork but the host resumes the original session', async () => {
    const s = standIn('fork-rewind');
    const cwd = chatFolder();
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd) });
    for (const word of ['APPLE', 'BANANA', 'CHERRY']) prompt.send(`Remember the word ${word}. Reply ok.`);
    const base = await readTurns(q, 3);
    prompt.end();
    await drain(q);

    prompt = promptStream();
    q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd, { resume: base[0].session_id }) });
    prompt.send('List every word I asked you to remember.');
    await expect(drain(q)).rejects.toThrow('the recording resumes a new branch (a fork) here; the host resumed the original session');
    prompt.end();
  });


  it('dies while an approval waits: the SDK throws, the call is gone from the session, and only a new message asks again', async () => {
    const s = standIn('process-dies-mid-approval');
    vi.stubEnv('CLAUDE_CONFIG_DIR', s.configDir);
    const cwd = chatFolder();
    const asked: string[] = [];
    let release: (() => void) | undefined;
    const hold: CanUseTool = (_name, input, opts) => {
      asked.push(opts.toolUseID);
      return new Promise((resolve) => (release = () => resolve({ behavior: 'allow', updatedInput: input })));
    };
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd, { canUseTool: hold }) });
    prompt.send('Echo survives?');
    const seen: SDKMessage[] = [];
    await expect(
      (async () => {
        for (;;) {
          const next = await q.next();
          if (next.done) return;
          seen.push(next.value);
        }
      })(),
    ).rejects.toThrow('Claude Code process terminated by signal SIGKILL');
    prompt.end();
    expect(asked).toHaveLength(1);
    expect(release).toBeDefined();
    const sessionId = seen[0].session_id;
    expect((await getSessionMessages(sessionId)).map((m) => m.type)).toEqual(['user']);

    prompt = promptStream();
    q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd, { resume: sessionId, canUseTool: allowAll }) });
    prompt.send('The app restarted. Continue where you left off.');
    const resumed = await readTurns(q, 1);
    prompt.end();
    await drain(q);

    expect(JSON.stringify(toolResults(resumed))).toContain('echo: survives?');
    const saved = await getSessionMessages(sessionId);
    expect(JSON.stringify(saved[1].message)).toContain('No response requested.');
    expect(JSON.stringify(saved)).not.toContain(asked[0]);
  });


  it('acts out the error-result rule: the SDK yields the error result, then the iterator throws', async () => {
    const s = standIn('error-result');
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder()) });
    prompt.send('Hello.');
    const first = await q.next();
    expect(first.value?.type === 'result' && first.value.subtype).toBe('error_during_execution');
    await expect(q.next()).rejects.toThrow('Claude Code returned an error result: Resume rejected by --resume-drops-turn');
    prompt.end();
  });

  it('acts out a Claude Code that is not signed in: auth status says so, and the Agent SDK message turns into the plain sign-in line', async () => {
    const s = standIn('signed-out');
    const status = JSON.parse(execFileSync(s.executable, ['auth', 'status', '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: s.configDir } }));
    expect(status.loggedIn).toBe(false);
    const { ClaudeStream } = await import('../../electron/services/chats/claude-stream.js');
    const { signedOutChatMessage } = await import('../../electron/services/ai/providers/provider-help.js');
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder()) });
    prompt.send('Hello.');
    const stream = new ClaudeStream();
    const events: Array<{ type: string; message?: string; detail?: string }> = [];
    const read = async () => {
      for await (const msg of q) {
        events.push(...stream.events(msg));
        if (msg.type === 'result') prompt.end();
      }
    };
    await expect(read()).rejects.toThrow('Claude Code returned an error result: Not logged in');
    expect(events.some((e) => e.type === 'text_delta')).toBe(false);
    expect(events.at(-1)).toEqual({ type: 'turn_ended', outcome: 'error', message: signedOutChatMessage('claude'), detail: 'Not logged in · Please run /login' });
  });

  it('sends every MCP call to canUseTool, read-only ones included, so all three modes are decided there', async () => {
    const s = standIn('mode-full-auto');
    const asked: string[] = [];
    const byMode: CanUseTool = async (name, input) => {
      asked.push(name);
      return name.endsWith('delete_entry') ? { behavior: 'deny', message: 'The user denied this.' } : { behavior: 'allow', updatedInput: input };
    };
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { canUseTool: byMode }) });
    for (const text of ['List the hosts.', 'Echo act.', 'Delete entry e-42.']) prompt.send(text);
    await readTurns(q, 3);
    prompt.end();
    await drain(q);
    expect(asked).toEqual(['mcp__conduit__list_hosts', 'mcp__conduit__echo', 'mcp__conduit__delete_entry']);
  });

  it('keeps an approval waiting with no time limit of its own', async () => {
    const s = standIn('long-wait-40m');
    const held: CanUseTool = (_name, input) =>
      new Promise((resolve) => setTimeout(() => resolve({ behavior: 'allow', updatedInput: input }), 1_500));
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder(), { canUseTool: held }) });
    prompt.send('Echo after the wait.');
    const turn = await readTurns(q, 1);
    prompt.end();
    await drain(q);
    expect(JSON.stringify(toolResults(turn))).toContain('echo: after the wait');
  });

  it('blocks the call when a PreToolUse hook outlives its timeout, and fails loudly when the hook answers in time', async () => {
    const late = standIn('hook-timeout-blocks-call');
    const slowHook = (ms: number) => [{ matcher: 'mcp__conduit__echo', timeout: 1, hooks: [async () => {
      await new Promise((r) => setTimeout(r, ms));
      return {};
    }] }];
    let prompt = promptStream();
    let q = query({ prompt: prompt.iterable, options: chatOptions(late, chatFolder(), { hooks: { PreToolUse: slowHook(1_500) } }) });
    prompt.send('Echo slow hook.');
    const turn = await readTurns(q, 1);
    prompt.end();
    await drain(q);
    expect(toolResults(turn).map((r) => [r.isError, String(r.content).includes('did not respond before its timeout')])).toEqual([[true, true], [true, true]]);

    const quick = standIn('hook-timeout-blocks-call');
    prompt = promptStream();
    q = query({ prompt: prompt.iterable, options: chatOptions(quick, chatFolder(), { hooks: { PreToolUse: slowHook(0) } }) });
    prompt.send('Echo slow hook.');
    await expect(drain(q)).rejects.toThrow('has this hook run past its 1 s timeout; the host answered in time');
    prompt.end();
  });

  it('fails loudly when the host sends more messages than the recording holds', async () => {
    const s = standIn('resume-after-restart');
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, chatFolder()) });
    prompt.send('Remember PELICAN.');
    prompt.send('And one more.');
    await expect(drain(q)).rejects.toThrow('has no more turns; the host sent another message');
    prompt.end();
  });

  it('refuses to replay a recording kept only for reference', () => {
    expect(() => createClaudeStandIn({ tapes: ['defer-and-resume'] })).toThrow('cannot be replayed: it shows the defer hook');
  });
});

/** Drives the stand-in over its stdio protocol directly, for the rules the SDK never lets a host reach. */
// Raw stdio protocol lines are untyped JSON that the tests read several levels deep.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wire = Record<string, any>;

function rawProcess(s: ClaudeStandIn, cwd: string) {
  const args = ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--permission-prompt-tool=stdio', '--tools=', '--setting-sources=', '--strict-mcp-config', '--permission-mode=default', '--settings', '{"disableClaudeAiConnectors":true}'];
  const child = spawn(s.executable, args, { cwd });
  const lines: Wire[] = [];
  const waiters: Array<() => void> = [];
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    lines.push(JSON.parse(line));
    for (const w of waiters.splice(0)) w();
  });
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return {
    lines,
    exited,
    write: (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`),
    closeInput: () => child.stdin.end(),
    async waitFor(pred: (m: Wire) => boolean) {
      for (;;) {
        const found = lines.find(pred);
        if (found) return found;
        await new Promise<void>((r) => waiters.push(r));
      }
    },
  };
}

describe('the Claude stand-in on its stdio protocol', () => {
  it('acts out the closed-input rule: a call still waiting when the input closes is refused and the turn ends', async () => {
    const s = standIn('mode-ask');
    const p = rawProcess(s, chatFolder());
    p.write({ type: 'control_request', request_id: 'init-1', request: { subtype: 'initialize', mcpServers: { conduit: { type: 'stdio', command: 'node' } } } });
    await p.waitFor((m) => m.type === 'control_response' && m.response.request_id === 'init-1');
    p.write({ type: 'user', message: { role: 'user', content: 'List the hosts.' }, parent_tool_use_id: null });
    const asked = await p.waitFor((m) => m.type === 'control_request' && m.request.subtype === 'can_use_tool');
    p.closeInput();

    expect(await p.exited).toBe(0);
    const refusal = p.lines.find((m) => m.type === 'user');
    expect(refusal?.message.content).toEqual([
      {
        type: 'tool_result',
        is_error: true,
        tool_use_id: asked.request.tool_use_id,
        content: "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.",
      },
    ]);
    expect(p.lines.at(-1)).toMatchObject({ type: 'result', subtype: 'success', permission_denials: [{ tool_name: 'mcp__conduit__list_hosts' }] });
    expect(s.state().diverged).toContain('the input closed while mcp__conduit__list_hosts waited for the host');
  });

  it('stops with a host that quits while a call waits, where the recording says the host quits: nothing is refused, and a resume asks again only after a new message', async () => {
    const s = standIn('restart-mid-approval');
    const cwd = chatFolder();
    const p = rawProcess(s, cwd);
    p.write({ type: 'control_request', request_id: 'init-1', request: { subtype: 'initialize', mcpServers: { conduit: { type: 'stdio', command: 'node' } } } });
    await p.waitFor((m) => m.type === 'control_response' && m.response.request_id === 'init-1');
    p.write({ type: 'user', message: { role: 'user', content: 'Call echo with survives?' }, parent_tool_use_id: null });
    await p.waitFor((m) => m.type === 'control_request' && m.request.subtype === 'can_use_tool');
    p.closeInput();

    expect(await p.exited).toBe(0);
    expect(p.lines.some((m) => m.type === 'user' || m.type === 'result')).toBe(false);
    expect(s.state().diverged).toBeNull();
    expect(s.state().log.filter((l) => l.kind === 'canUseTool' || l.kind === 'hostQuits')).toEqual([
      { kind: 'canUseTool', toolName: 'mcp__conduit__echo', behavior: null },
      { kind: 'hostQuits' },
    ]);

    vi.stubEnv('CLAUDE_CONFIG_DIR', s.configDir);
    const sessionId = (p.lines.find((m) => m.type === 'system') as { session_id: string }).session_id;
    const prompt = promptStream();
    const q = query({ prompt: prompt.iterable, options: chatOptions(s, cwd, { resume: sessionId }) });
    prompt.send('Conduit restarted. Carry on where you left off.');
    const resumed = await readTurns(q, 1);
    prompt.end();
    await drain(q);
    expect(JSON.stringify(resumed)).toContain('echo: survives?');
    expect(s.state().diverged).toBeNull();
  });

  it('answers --version with the recorded Claude Code version', () => {
    const s = standIn('mode-ask');
    expect(execFileSync(s.executable, ['--version'], { encoding: 'utf8' })).toBe('2.1.335 (Claude Code)\n');
  });
});

function toolResults(messages: SDKMessage[]) {
  return messages.flatMap((m) =>
    m.type === 'user' && Array.isArray(m.message.content)
      ? m.message.content.flatMap((b) => (b.type === 'tool_result' ? [{ toolUseId: b.tool_use_id, isError: b.is_error ?? false, content: b.content }] : []))
      : [],
  );
}
