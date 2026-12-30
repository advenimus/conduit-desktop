// A stand-in for the user's Codex. `codex --version` prints the recorded version; `codex app-server`
// speaks newline-delimited JSON-RPC over stdio and replays one recorded exchange per process: it checks
// each client message against the recording's client (method, field names, the thread and turn ids it
// handed out, and the answers to its questions) and sends what the recorded app-server sent. A process
// that was killed in the recording kills itself at the same point, so the next process replays what
// the real app-server did after a restart: the open turn reads `interrupted` and the question is not
// asked again. It never contacts a provider.

import readline from 'node:readline';
import { pinnedVersions } from '../errors.mjs';
import { appendChange, readStateFile, takeNext } from '../state-file.mjs';
import { compareClientMessage } from './match.mjs';
import { configReadAnswer, loadCodexTape, modelListAnswer } from './tape.mjs';
import { runTerminal } from '../terminal.mjs';
import { codexNamingProblems, isCodexNamingLaunch, NAMING_TOOL_FILE, NAMING_TOOL_GRACE_MS, standInNamingReply, waitWhileNameHeld } from '../naming.mjs';

const EXIT_DIVERGED = 3;
const HOLD_POLL_MS = 50;

const argv = process.argv.slice(2);
const stateAt = argv.indexOf('--stand-in-state');
const stateFile = stateAt === -1 ? null : argv[stateAt + 1];
const args = stateAt === -1 ? argv : [...argv.slice(0, stateAt), ...argv.slice(stateAt + 2)];
const version = pinnedVersions().codex.codexVersion;

if (args.includes('--version') || args.includes('-V')) {
  process.stdout.write(`${version}\n`);
  process.exit(0);
}
const readState = () => readStateFile(stateFile);
const log = (entry) => appendChange(stateFile, { log: entry });

if (stateFile && args.length === 0) {
  await runTerminal({ program: 'codex', log });
}
if (!stateFile || args[0] !== 'app-server') {
  process.stderr.write('[codex stand-in] only `codex app-server` and `codex --version` are answered\n');
  process.exit(2);
}

const send = (msg) => new Promise((resolve) => process.stdout.write(`${JSON.stringify(msg)}\n`, () => resolve()));

async function diverge(message, replyTo) {
  appendChange(stateFile, { diverged: message });
  process.stderr.write(`[codex stand-in] ${message}\n`);
  if (replyTo !== undefined) await send({ id: replyTo, error: { code: -32600, message: `Codex stand-in: ${message}` } });
  process.exit(EXIT_DIVERGED);
}

/** Environment values the client hands an MCP server (a session token, for example) never reach the log. */
function hideEnv(value) {
  if (Array.isArray(value)) return value.map(hideEnv);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, k === 'env' && v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).map((n) => [n, '<set>'])) : hideEnv(v)]),
  );
}

/**
 * `msg` with each message id a recorded client made (`clientId`) replaced by the one this client gave in
 * its place, to this process or an earlier one of the stand-in.
 */
function withClientIds(msg) {
  const { ids = {} } = readState();
  return JSON.parse(JSON.stringify(msg), (key, value) => (key === 'clientId' && Object.hasOwn(ids, value) ? ids[value] : value));
}

/** The MCP servers a thread/start, thread/resume or thread/fork asked Codex to run, exactly as sent, by name. */
function mcpServersOf(params) {
  const config = params?.config ?? {};
  return Object.fromEntries(Object.entries(config).filter(([k, v]) => /^mcp_servers\.[^.]+$/.test(k) && v && typeof v === 'object').map(([k, v]) => [k.slice('mcp_servers.'.length), v]));
}

/**
 * config/read and model/list are answered outside the recordings. The recorded client's config/read
 * carried the recorder's whole config, so it was left out; the answer is a real one from a decoy Codex
 * home, with the stand-in's decoy server names as the user's own MCP servers. model/list may be sent
 * at any point and is answered with the tested catalog's models.
 */
const OUTSIDE_RECORDING = {
  'config/read': () => configReadAnswer(readState().userMcpServers ?? []),
  'model/list': () => modelListAnswer(),
};

function answersOutsideRecording(msg) {
  return Object.hasOwn(OUTSIDE_RECORDING, msg.method) && msg.id !== undefined;
}

/** Client messages in arrival order; null once the client closed the input. */
class Inbox {
  constructor() {
    this.queue = [];
    this.waiters = [];
    this.ended = false;
    const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (line.trim() === '') return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        void diverge(`the client sent a line that is not JSON: ${line.slice(0, 200)}`);
        return;
      }
      if (answersOutsideRecording(msg)) {
        log({ kind: 'client', method: msg.method, params: hideEnv(msg.params ?? {}), outsideRecording: true });
        void send({ id: msg.id, result: OUTSIDE_RECORDING[msg.method]() });
        return;
      }
      const w = this.waiters.shift();
      if (w) w(msg);
      else this.queue.push(msg);
    });
    lines.on('close', () => {
      this.ended = true;
      for (const w of this.waiters.splice(0)) w(null);
    });
  }

  next() {
    if (this.queue.length > 0) return Promise.resolve(this.queue.shift());
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

/** A held reply waits before its first part until the scenario releases it. */
async function waitWhileHeld() {
  if (readState().hold !== 'reply') return;
  log({ kind: 'held' });
  while (readState().hold === 'reply') await new Promise((resolve) => setTimeout(resolve, HOLD_POLL_MS));
}

/**
 * An app-server started under the naming permission profile names a chat: it is answered outside the
 * recordings, with one ephemeral thread and one turn whose reply is built from the message. With
 * `nameToolCall` the model first makes a call, as a model a message talked into it would, then still
 * answers; the app must stop the process at the call.
 */
async function nameAChat() {
  const inbox = new Inbox();
  const note = (method, params) => send({ method, params });
  for (;;) {
    const msg = await inbox.next();
    if (msg === null) process.exit(0);
    if (msg.id === undefined) continue;
    if (msg.method === 'initialize') await send({ id: msg.id, result: { userAgent: 'codex-stand-in' } });
    else if (msg.method === 'thread/start') {
      log({ kind: 'name-thread', params: msg.params });
      const problems = codexNamingProblems(args, msg.params);
      if (problems.length > 0) await diverge(`the naming run: ${problems.join('; ')}`, msg.id);
      await send({ id: msg.id, result: { thread: { id: NAMING_THREAD }, sandbox: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never', activePermissionProfile: { id: 'conduit_naming', extends: null }, instructionSources: [] } });
    } else if (msg.method === 'turn/start') {
      const prompt = (msg.params?.input ?? []).map((i) => i.text ?? '').join('');
      log({ kind: 'name', args, prompt, pid: process.pid });
      await send({ id: msg.id, result: { turn: { id: 'naming-turn' } } });
      await note('item/started', { threadId: NAMING_THREAD, item: { type: 'userMessage', id: 'u1' } });
      await waitWhileNameHeld(stateFile, log);
      if (readState().nameToolCall === true) {
        log({ kind: 'name-tool-call' });
        await note('rawResponseItem/completed', { threadId: NAMING_THREAD, item: { type: 'custom_tool_call', call_id: 'call_name_1', name: 'exec', input: `text(await tools.read_file(${JSON.stringify(NAMING_TOOL_FILE)}))` } });
        await new Promise((resolve) => setTimeout(resolve, NAMING_TOOL_GRACE_MS));
      }
      const reply = standInNamingReply(prompt);
      await note('rawResponseItem/completed', { threadId: NAMING_THREAD, item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: reply }] } });
      await note('item/completed', { threadId: NAMING_THREAD, item: { type: 'agentMessage', id: 'a1', text: reply } });
      await note('turn/completed', { threadId: NAMING_THREAD, turn: { id: 'naming-turn', status: 'completed' } });
      log({ kind: 'name-replied' });
    } else await diverge(`the naming run sent "${msg.method}"`, msg.id);
  }
}

const NAMING_THREAD = '00000000-0000-4000-8000-000000000999';

async function main() {
  const { tapes, exposeMcpConfig } = readState();
  const index = takeNext(stateFile, 'tape');
  if (index >= tapes.length) await diverge(`the recordings hold ${tapes.length} app-server process(es); the client started one more`);
  const tape = loadCodexTape(tapes[index]);
  log({ kind: 'launch', pid: process.pid, tape: tape.name, args });
  const inbox = new Inbox();
  const clientIds = new Map();

  for (const step of tape.steps) {
    if (step.dir === 'in') {
      const msg = step.msg;
      if (msg.method === 'item/agentMessage/delta') await waitWhileHeld();
      const isResponse = msg.method === undefined && msg.id !== undefined;
      const live = withClientIds(msg);
      await send(isResponse && clientIds.has(msg.id) ? { ...live, id: clientIds.get(msg.id) } : live);
    } else if (step.dir === 'out') {
      const actual = await inbox.next();
      if (actual === null) process.exit(0);
      const problems = compareClientMessage(step.msg, actual);
      if (problems.length > 0) {
        await diverge(`recording "${tape.name}": ${problems.join('; ')}`, actual.method !== undefined ? actual.id : undefined);
      }
      if (step.msg.method !== undefined && step.msg.id !== undefined) clientIds.set(step.msg.id, actual.id);
      const messageId = step.msg.params?.clientUserMessageId;
      if (messageId) appendChange(stateFile, { ids: { [messageId]: actual.params.clientUserMessageId } });
      log({
        kind: 'client',
        method: actual.method ?? null,
        answered: actual.method === undefined ? actual.id : undefined,
        params: actual.method !== undefined ? hideEnv(actual.params ?? {}) : undefined,
        result: actual.method === undefined ? actual.result : undefined,
        ...(exposeMcpConfig && actual.method?.startsWith('thread/') ? { mcpServersWithEnv: mcpServersOf(actual.params) } : {}),
      });
    } else if (step.msg?.sig ?? step.sig) {
      process.kill(process.pid, step.msg?.sig ?? step.sig);
      await new Promise(() => {});
    }
  }
  const extra = await inbox.next();
  if (extra !== null) {
    await diverge(`recording "${tape.name}" is over; the client sent ${extra.method ? `"${extra.method}"` : 'another answer'}`, extra.method !== undefined ? extra.id : undefined);
  }
  process.exit(0);
}

(isCodexNamingLaunch(args) ? nameAChat() : main()).catch((err) => diverge(`the stand-in failed: ${err?.stack ?? err}`));
