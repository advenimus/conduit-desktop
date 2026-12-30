// A stand-in for the user's Claude Code, started by the Agent SDK through pathToClaudeCodeExecutable
// (by way of the executable stand-in.mjs writes). It speaks the SDK's stdio protocol and replays recorded
// streams. It also acts out rules the provider checks found:
// - an error result is followed by exit code 1, so the SDK yields the result and then throws;
// - a tool call reached after the host closed the input is refused without asking;
// - a process killed while a call waits leaves no trace of the call in the session file, and the
//   call is not asked again until the host sends a new message;
// - a host that quits while a call waits, where the recording says so, stops the process the same way.
// It never contacts a provider.

import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pinnedVersions } from '../errors.mjs';
import { appendChange, readStateFile, takeNext } from '../state-file.mjs';
import { authStatusJson } from './auth-status.mjs';
import { hostMcpServers, launchDifferences, parseLaunchArgs } from './launch.mjs';
import { materializer, replaceText } from './materialize.mjs';
import { StdioPeer } from './stdio-peer.mjs';
import { loadClaudeTape, segmentTape } from './tape.mjs';
import { findSessionFile, Transcript } from './transcript.mjs';
import { runTerminal } from '../terminal.mjs';
import { claudeNamingProblems, NAMING_TOOL_FILE, NAMING_TOOL_GRACE_MS, readInput, standInNamingReply, waitWhileNameHeld } from '../naming.mjs';

const REFUSAL = "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.";
const HOOK_TIMED_OUT = 'did not respond before its timeout';
const DEFAULT_HOOK_TIMEOUT_S = 600;
const EXIT_DIVERGED = 3;
/** What the installed Claude Code lists for each current model; the stand-in's one model takes all of them. */
const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

const argv = process.argv.slice(2);
const stateAt = argv.indexOf('--stand-in-state');
const stateFile = stateAt === -1 ? null : argv[stateAt + 1];
const launchArgs = stateAt === -1 ? argv : [...argv.slice(0, stateAt), ...argv.slice(stateAt + 2)];
const versions = pinnedVersions().claude;

if (launchArgs.includes('--version') || launchArgs.includes('-v')) {
  process.stdout.write(`${versions.claudeCodeVersion} (Claude Code)\n`);
  process.exit(0);
}

const readState = () => readStateFile(stateFile);

if (launchArgs[0] === 'auth' && launchArgs[1] === 'status') {
  if (!stateFile || !launchArgs.includes('--json')) {
    process.stderr.write('[claude stand-in] only `claude auth status --json` is answered\n');
    process.exit(2);
  }
  log({ kind: 'auth-status', args: launchArgs });
  const { tapes } = readState();
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? '';
  process.stdout.write(`${authStatusJson(tapes[0], { configDir, projectsDir: `${configDir}/projects` })}\n`);
  process.exit(0);
}

if (launchArgs.length === 0 && stateFile) await runTerminal({ program: 'claude', log });

// The one-shot run that names a chat (`claude -p`): answered outside the recordings, streamed as
// Claude Code streams it. With `nameToolCall` it first uses a tool, as a model a message talked into it
// would, then still answers; the app must stop it at the tool use.
if (stateFile && (launchArgs.includes('-p') || launchArgs.includes('--print'))) {
  const prompt = await readInput();
  log({ kind: 'name', args: launchArgs, prompt, pid: process.pid });
  const out = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const problems = claudeNamingProblems(launchArgs);
  if (problems.length > 0) {
    appendChange(stateFile, { diverged: `the naming run: ${problems.join('; ')}` });
    out({ type: 'result', subtype: 'success', is_error: true, result: `Claude stand-in: ${problems.join('; ')}` });
    process.exit(EXIT_DIVERGED);
  }
  const session = randomUUID();
  out({ type: 'system', subtype: 'init', session_id: session, tools: [], mcp_servers: [], model: 'claude-haiku-stand-in' });
  await waitWhileNameHeld(stateFile, log);
  if (readState().nameToolCall === true) {
    log({ kind: 'name-tool-call' });
    out({ type: 'assistant', session_id: session, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_name_1', name: 'Read', input: { file_path: NAMING_TOOL_FILE } }] } });
    await new Promise((resolve) => setTimeout(resolve, NAMING_TOOL_GRACE_MS));
  }
  const reply = standInNamingReply(prompt);
  out({ type: 'assistant', session_id: session, message: { role: 'assistant', content: [{ type: 'text', text: reply }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: reply, session_id: session });
  log({ kind: 'name-replied' });
  process.exit(0);
}

const flags = parseLaunchArgs(launchArgs);
let peer;
let sessionId = '';

async function diverge(message) {
  appendChange(stateFile, { diverged: message });
  process.stderr.write(`[claude stand-in] ${message}\n`);
  if (peer) {
    await peer.send({
      type: 'result', subtype: 'error_during_execution', is_error: true, session_id: sessionId, uuid: randomUUID(),
      duration_ms: 0, duration_api_ms: 0, num_turns: 0, stop_reason: null, total_cost_usd: 0, permission_denials: [],
      errors: [`Claude stand-in: ${message}`],
    });
  }
  process.exit(EXIT_DIVERGED);
}

/** The MCP servers the host configured, with only the names of their environment kept. */
function serversWithEnvHidden(servers) {
  if (!servers || typeof servers !== 'object') return {};
  return Object.fromEntries(Object.entries(servers).map(([name, server]) => [
    name,
    { ...server, ...(server?.env ? { env: Object.fromEntries(Object.keys(server.env).map((k) => [k, '<set>'])) } : {}) },
  ]));
}

function log(entry) {
  appendChange(stateFile, { log: entry });
}

async function main() {
  if (!stateFile) {
    process.stderr.write('[claude stand-in] start it through the executable createClaudeStandIn writes\n');
    process.exit(2);
  }
  if (flags.get('input-format') !== 'stream-json' || flags.get('output-format') !== 'stream-json') {
    process.stderr.write('[claude stand-in] only the Agent SDK stream-json mode is recorded\n');
    process.exit(2);
  }
  const state = readState();
  const tapes = state.tapes.map((t) => loadClaudeTape(t));
  const segments = tapes.flatMap((tape, tapeIndex) => segmentTape(tape).map((segment) => ({ ...segment, tape, tapeIndex })));
  const index = takeNext(stateFile, 'segment');
  peer = new StdioPeer({ onControl: (msg) => void answerControl(msg), onUnknown: (what) => void diverge(`the host sent ${what}`) });
  if (index >= segments.length) await diverge(`the recordings hold ${segments.length} provider process(es); the host started one more`);
  log({ kind: 'launch', pid: process.pid, args: launchArgs });
  const segment = segments[index];
  const init = await peer.initRequest;
  log({
    kind: 'init',
    mcpServers: serversWithEnvHidden(init.request?.mcpServers),
    ...(state.exposeMcpConfig ? { mcpServersWithEnv: init.request?.mcpServers ?? {} } : {}),
  });
  const chat = new Chat({ segment, init: init.request, state });
  await chat.start(init);
  for (const turn of segment.turns) {
    if (chat.startsByItself(turn)) {
      await chat.playSteps(turn);
      continue;
    }
    const prompt = await peer.nextPrompt();
    if (prompt === null) process.exit(0);
    await chat.playTurn(turn, prompt);
  }
  const extra = await peer.nextPrompt();
  if (extra !== null) await diverge(`the recorded process "${segment.tape.name}" #${index + 1} has no more turns; the host sent another message`);
  process.exit(0);
}

let mcpStatus = [];

/** The host's requests to stop the turn or take a message back, answered where the recording has them. */
const HOST_ASKS = { interrupt: 'interrupt', cancel_async_message: 'cancel' };
const asks = { recorded: [], arrived: [], waiting: null };

function nextAsk() {
  const arrived = asks.arrived.shift();
  return arrived ? Promise.resolve(arrived) : new Promise((resolve) => (asks.waiting = resolve));
}

async function answerControl(msg) {
  const { subtype } = msg.request;
  if (subtype === 'mcp_status') return peer.respond(msg.request_id, { mcpServers: mcpStatus });
  if (subtype === 'set_permission_mode' || subtype === 'set_model' || subtype === 'set_max_thinking_tokens') {
    log({ kind: 'control', subtype });
    return peer.respond(msg.request_id, {});
  }
  if (subtype === 'apply_flag_settings') {
    log({ kind: 'control', subtype, settings: msg.request.settings ?? {} });
    return peer.respond(msg.request_id, {});
  }
  if (asks.recorded[0] === HOST_ASKS[subtype]) {
    asks.recorded.shift();
    log({ kind: 'control', subtype });
    if (asks.waiting) asks.waiting(msg);
    else asks.arrived.push(msg);
    asks.waiting = null;
    return undefined;
  }
  log({ kind: 'control', subtype, refused: true });
  return peer.respondError(msg.request_id, `The Claude stand-in does not replay "${subtype}"`);
}

function recordedServerName(tape) {
  for (const step of tape.steps) {
    if (step.kind === 'sdk' && step.data.type === 'system' && step.data.subtype === 'init') return step.data.mcp_servers?.[0]?.name ?? null;
  }
  return null;
}

class Chat {
  constructor({ segment, init, state }) {
    this.segment = segment;
    this.init = init;
    // Each listed recording has its own ids: recordings reuse placeholder ids, so two recordings (or one
    // listed twice) are two separate conversations, while the processes of one recording share them.
    state.ids[segment.tapeIndex] ??= {};
    this.ids = state.ids[segment.tapeIndex];
    this.tape = segment.tape;
    this.partial = flags.has('include-partial-messages');
    this.denyNotes = new Map();
    this.heldToolUses = new Map();
    this.toolMeta = new Map();
    this.uses = new Map();
    /** Messages the host sent while a turn ran, by their id, until Claude Code starts on them. */
    this.pushed = new Map();
    this.stopped = false;
    asks.recorded = segment.turns.flat().map((step) => step.kind).filter((kind) => Object.values(HOST_ASKS).includes(kind));
  }

  /** The turn runs a message the host sent during the one before, so it waits for no new one. */
  startsByItself(turn) {
    return turn.some((s) => s.kind === 'sdk' && s.data.type === 'command_lifecycle' && s.data.state === 'started' && this.pushed.has(this.ids[s.data.command_uuid]));
  }

  saveIds() {
    appendChange(stateFile, { ids: { [this.segment.tapeIndex]: this.ids } });
  }

  async start(initMsg) {
    const asksHost = this.segment.turns.some((turn) => turn.some((step) => step.kind === 'canUseTool'));
    const problems = launchDifferences(this.tape.header, flags, this.init, { asksHost });
    if (problems.length > 0) await diverge(`the host started Claude differently from the recording "${this.tape.name}": ${problems.join('; ')}`);
    const recorded = recordedServerName(this.tape);
    const servers = hostMcpServers(flags, this.init);
    if (recorded !== null && servers.length !== 1) {
      await diverge(`the recording "${this.tape.name}" has one MCP server; the host configured ${servers.length} (${servers.join(', ')})`);
    }
    this.materialize = materializer({ ids: this.ids, cwd: process.cwd(), serverRename: recorded ? { from: recorded, to: servers[0] } : null });
    mcpStatus = servers.map((name) => ({ name, status: 'connected' }));
    await this.openSession();
    await peer.respond(initMsg.request_id, this.initializeResponse());
  }

  initializeResponse() {
    const account = this.tape.steps.find((s) => s.kind === 'accountInfo')?.data ?? { apiProvider: 'firstParty' };
    const model = this.tape.header.model;
    return {
      commands: [],
      agents: [],
      output_style: 'default',
      available_output_styles: ['default'],
      models: [{ value: model, displayName: model, description: 'Recorded model', supportsEffort: true, supportedEffortLevels: EFFORT_LEVELS }],
      account,
      ...(this.init.hooks ? { hooks_applied: true } : {}),
      hook_on_failure_supported: true,
      ...(this.init.mcpServers !== undefined ? { mcp_servers_applied: true } : {}),
      ...(this.init.settings !== undefined ? { settings_applied: true } : {}),
      ...(this.init.disallowedTools !== undefined ? { disallowed_tools_applied: true } : {}),
      claude_code_version: this.tape.header.claudeCodeVersion,
      fast_mode_state: 'off',
    };
  }

  async openSession() {
    const configDir = process.env.CLAUDE_CONFIG_DIR;
    const placeholder = this.segment.sessionPlaceholder;
    const known = this.ids[placeholder];
    const resume = flags.get('resume');
    const fork = flags.has('fork-session');
    const base = { configDir, cwd: process.cwd(), version: this.tape.header.claudeCodeVersion };
    if (resume === undefined) {
      if (known) await diverge(`the recording "${this.tape.name}" resumes session ${known} here; the host started a new session`);
      sessionId = flags.get('session-id') ?? randomUUID();
      this.ids[placeholder] = sessionId;
      this.transcript = Transcript.create({ ...base, sessionId });
    } else {
      const file = findSessionFile(configDir, resume);
      if (!file) await diverge(`No conversation found with session ID: ${resume}`);
      if (!fork && known && known !== resume) await diverge(`the recording resumes session ${known} here; the host resumed ${resume}`);
      if (!fork && !known && Object.values(this.ids).includes(resume)) {
        await diverge(`the recording resumes a new branch (a fork) here; the host resumed the original session ${resume}`);
      }
      sessionId = fork ? randomUUID() : resume;
      this.ids[placeholder] = sessionId;
      this.transcript = Transcript.resume({ ...base, file, sessionId, atUuid: flags.get('resume-session-at') ?? null, fork });
      if (this.transcript.endsWithUnansweredPrompt()) {
        this.transcript.append({ type: 'assistant', uuid: randomUUID(), message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } });
      }
    }
    this.saveIds();
  }

  async playTurn(turn, prompt) {
    const promptUuid = prompt.uuid ?? randomUUID();
    const queued = turn.find((s) => s.kind === 'sdk' && s.data.type === 'command_lifecycle');
    if (queued && prompt.uuid && !this.ids[queued.data.command_uuid]) this.ids[queued.data.command_uuid] = prompt.uuid;
    this.transcript.append({ type: 'user', uuid: promptUuid, message: { role: 'user', content: prompt.message?.content ?? '' } });
    log({ kind: 'prompt', tape: this.tape.name });
    await this.playSteps(turn);
  }

  async playSteps(turn) {
    let hookAnswer;
    let ask;
    this.stopped = false;
    for (let i = 0; i < turn.length; i++) {
      const step = turn[i];
      if (step.kind === 'sdk') await this.emit(step.data);
      else if (step.kind === 'canUseTool') await this.askHost(step, turn[i + 1], turn);
      else if (step.kind === 'hook' && step.data.event === 'PostToolBatch') hookAnswer = this.runBatchHook(step.data);
      else if (step.kind === 'hook') await this.runHook(step, turn.slice(i + 1));
      else if (step.kind === 'hookAnswer') await hookAnswer;
      else if (step.kind === 'push') await this.takePush(step.data, hookAnswer);
      else if (step.kind === 'interrupt' || step.kind === 'cancel') ask = await this.takeAsk(step);
      else if (step.kind === 'interruptAnswer' || step.kind === 'cancelAnswer') await peer.respond(ask.request_id, this.materialize(step.data));
      else if (step.kind === 'kill') {
        this.saveIds();
        log({ kind: 'kill', signal: step.data.signal });
        process.kill(process.pid, step.data.signal ?? 'SIGKILL');
        await new Promise(() => {});
      } else if (step.kind === 'hostQuits') {
        this.saveIds();
        const extra = await peer.nextPrompt();
        if (extra !== null) await diverge(`the recording "${this.tape.name}" has the host quit while a call waits; the host sent another message`);
        log({ kind: 'hostQuits' });
        process.exit(0);
      }
    }
    this.saveIds();
  }

  async runBatchHook({ tool_use_ids: ids }) {
    const [matcher] = this.init.hooks?.PostToolBatch ?? [];
    if (!matcher) await diverge(`the recording "${this.tape.name}" runs a PostToolBatch hook; the host registered none`);
    const tool_calls = ids.map((id) => ({ tool_name: this.uses.get(id).name, tool_input: this.uses.get(id).input, tool_use_id: id }));
    await peer.request({
      subtype: 'hook_callback',
      callback_id: matcher.hookCallbackIds[0],
      input: { hook_event_name: 'PostToolBatch', session_id: sessionId, transcript_path: this.transcript.file, cwd: process.cwd(), permission_mode: 'default', tool_calls },
    });
    log({ kind: 'hook', event: 'PostToolBatch' });
  }

  /** The message the host sent while the turn ran, as the recording's host did: read at the next chance, and said by the user. */
  async takePush({ uuid }, hookAnswer) {
    const msg = await Promise.race([peer.nextPrompt(), hookAnswer]);
    if (msg === undefined) await diverge(`the recording "${this.tape.name}" has the host send a message before its PostToolBatch hook answers; the host sent none`);
    if (msg === null) process.exit(0);
    log({ kind: 'push', priority: msg.priority, origin: msg.origin });
    if (msg.priority !== 'next' || msg.origin?.kind !== 'human' || !msg.uuid) {
      await diverge(`the recording "${this.tape.name}" has a message sent during a turn with an id, priority "next" and a human origin; the host's had not`);
    }
    this.ids[uuid] = msg.uuid;
    this.pushed.set(msg.uuid, msg.message?.content ?? '');
  }

  async takeAsk(step) {
    const msg = await nextAsk();
    if (step.kind === 'interrupt') {
      if ((msg.request.cancel_queued === true) !== (step.data.cancelQueued === true)) {
        await diverge(`the recording "${this.tape.name}" stops the turn with cancel_queued ${step.data.cancelQueued === true}; the host did not`);
      }
      this.stopped = true;
    } else if (msg.request.message_uuid !== this.ids[step.data.uuid]) {
      await diverge(`the recording "${this.tape.name}" takes back another message than the host did`);
    }
    return msg;
  }

  /** A message sent during a turn is saved once Claude Code starts on it: inside that turn as an attachment, else as a prompt. */
  startPushed(uuid, midTurn) {
    const text = this.pushed.get(uuid);
    if (text === undefined) return;
    this.pushed.delete(uuid);
    if (!midTurn) this.transcript.append({ type: 'user', uuid, message: { role: 'user', content: text } });
    else this.transcript.append({ type: 'attachment', uuid: randomUUID(), attachment: { type: 'queued_command', prompt: text, source_uuid: uuid, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true } });
  }

  async emit(recorded) {
    if (recorded.type === 'stream_event' && !this.partial) return;
    let data = this.materialize(recorded);
    if (data.type === 'user') data = this.withHostNotes(data);
    this.remember(data);
    await peer.send(data);
    // A turn the host stopped ends in an error result too, and the process lives on.
    if (data.type === 'result' && data.is_error && !this.stopped) {
      this.saveIds();
      process.exit(1);
    }
  }

  withHostNotes(data) {
    let out = data;
    for (const block of Array.isArray(data.message?.content) ? data.message.content : []) {
      const note = block.type === 'tool_result' ? this.denyNotes.get(block.tool_use_id) : undefined;
      if (note && note.recorded && note.host !== undefined) out = replaceText(out, note.recorded, note.host);
    }
    return out;
  }

  /** Writes the session file the way Claude Code does: a call reaches the file once its result is in. */
  remember(data) {
    if (data.parent_tool_use_id) return;
    if (data.type === 'result') this.midTurn = false;
    if (data.type === 'assistant') this.midTurn = true;
    if (data.type === 'command_lifecycle' && data.state === 'started') this.startPushed(data.command_uuid, this.midTurn);
    if (data.type === 'assistant') {
      const uses = data.message.content.filter((b) => b.type === 'tool_use');
      for (const meta of data.tool_use_meta ?? []) this.toolMeta.set(meta.id, meta);
      const entry = { type: 'assistant', uuid: data.uuid, message: data.message, requestId: data.request_id };
      for (const use of uses) this.uses.set(use.id, use);
      if (uses.length > 0) for (const use of uses) this.heldToolUses.set(use.id, { entry, use });
      else this.transcript.append(entry);
    } else if (data.type === 'user') {
      for (const block of Array.isArray(data.message.content) ? data.message.content : []) {
        const held = block.type === 'tool_result' ? this.heldToolUses.get(block.tool_use_id) : undefined;
        if (held) {
          this.heldToolUses.delete(block.tool_use_id);
          this.transcript.append(held.entry);
        }
      }
      this.transcript.append({ type: 'user', uuid: data.uuid, message: data.message, toolUseResult: data.tool_use_result });
    }
  }

  permissionRequest(asked) {
    const meta = this.toolMeta.get(asked.toolUseID);
    const [, server] = /^mcp__(.+?)__/.exec(asked.toolName) ?? [];
    return {
      subtype: 'can_use_tool',
      tool_name: asked.toolName,
      input: asked.input,
      tool_use_id: asked.toolUseID,
      permission_suggestions: asked.suggestions ?? [{ type: 'addRules', rules: [{ toolName: asked.toolName }], behavior: 'allow', destination: 'localSettings' }],
      ...(asked.displayName ?? meta?.display_name ? { display_name: asked.displayName ?? meta.display_name } : {}),
      ...(asked.mcpServer ?? server ? { mcp_server: asked.mcpServer ?? { name: server, source: 'dynamic' } } : {}),
    };
  }

  async askHost(step, answerStep, turn) {
    const asked = this.materialize(step.data);
    if (peer.ended) return this.refuse(asked, turn);
    if (answerStep?.kind === 'kill' || answerStep?.kind === 'hostQuits') {
      log({ kind: 'canUseTool', toolName: asked.toolName, behavior: null });
      return peer.send({ type: 'control_request', request_id: asked.requestId ?? randomUUID(), request: this.permissionRequest(asked) });
    }
    if (answerStep?.kind !== 'canUseToolAnswer') await diverge(`the recording "${this.tape.name}" has a canUseTool with no recorded answer`);
    const reply = await peer.request(this.permissionRequest(asked), asked.requestId ?? randomUUID());
    if (reply === null) return this.refuse(asked, turn);
    if (reply.subtype !== 'success') await diverge(`the host's canUseTool failed: ${reply.error}`);
    const answer = reply.response;
    const expected = answerStep.data.behavior;
    log({ kind: 'canUseTool', toolName: asked.toolName, behavior: answer.behavior });
    if (answer.behavior !== expected) {
      await diverge(`the recording "${this.tape.name}" continues after "${expected}" for ${asked.toolName}; the host answered "${answer.behavior}"`);
    }
    if (answer.behavior === 'deny') this.denyNotes.set(asked.toolUseID, { recorded: answerStep.data.message, host: answer.message });
    if (answer.behavior === 'allow' && (answer.updatedPermissions ?? []).some((p) => p.destination === 'localSettings')) {
      writeLocalAllowRule(asked.toolName);
    }
  }

  /** The input closed while a call was due: Claude Code refuses it without asking, and the turn ends. */
  async refuse(asked, turn) {
    appendChange(stateFile, { diverged: `the input closed while ${asked.toolName} waited for the host; the call was refused` });
    await peer.send({
      type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: REFUSAL, is_error: true, tool_use_id: asked.toolUseID }] },
      parent_tool_use_id: null, session_id: sessionId, uuid: randomUUID(), timestamp: new Date().toISOString(), tool_use_result: REFUSAL,
    });
    const recorded = turn.find((s) => s.kind === 'sdk' && s.data.type === 'result')?.data ?? {};
    await peer.send({
      ...this.materialize(recorded), type: 'result', subtype: 'success', is_error: false, result: '', stop_reason: 'end_turn',
      permission_denials: [{ tool_name: asked.toolName, tool_use_id: asked.toolUseID, tool_input: asked.input }],
    });
    process.exit(0);
  }

  async runHook(step, rest) {
    const use = [...this.heldToolUses.values()].at(-1)?.use;
    if (!use) await diverge(`the recording "${this.tape.name}" runs a hook with no tool call before it`);
    const matchers = (this.init.hooks?.PreToolUse ?? []).filter((m) => !m.matcher || m.matcher === '*' || new RegExp(m.matcher).test(use.name));
    if (matchers.length === 0) await diverge(`the recording "${this.tape.name}" runs a PreToolUse hook for ${use.name}; the host registered none`);
    const [matcher] = matchers;
    const nextResult = rest.find((s) => s.kind === 'sdk' && s.data.type === 'user');
    const expectsTimeout = JSON.stringify(nextResult?.data ?? '').includes(HOOK_TIMED_OUT);
    const timeoutMs = (matcher.timeout ?? DEFAULT_HOOK_TIMEOUT_S) * 1000;
    const answered = peer.request({
      subtype: 'hook_callback',
      callback_id: matcher.hookCallbackIds[0],
      tool_use_id: use.id,
      input: { hook_event_name: 'PreToolUse', session_id: sessionId, transcript_path: this.transcript.file, cwd: process.cwd(), permission_mode: 'default', tool_name: use.name, tool_input: use.input, tool_use_id: use.id },
    });
    let timer;
    const timedOut = new Promise((resolve) => (timer = setTimeout(() => resolve('timeout'), timeoutMs)));
    const outcome = await Promise.race([answered, timedOut]);
    clearTimeout(timer);
    log({ kind: 'hook', toolName: use.name, timedOut: outcome === 'timeout' });
    if (expectsTimeout && outcome !== 'timeout') {
      await diverge(`the recording "${this.tape.name}" has this hook run past its ${timeoutMs / 1000} s timeout; the host answered in time`);
    }
  }
}

function writeLocalAllowRule(toolName) {
  const dir = `${process.cwd()}/.claude`;
  const file = `${dir}/settings.local.json`;
  fs.mkdirSync(dir, { recursive: true });
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const allow = new Set(current.permissions?.allow ?? []);
  allow.add(toolName);
  fs.writeFileSync(file, `${JSON.stringify({ ...current, permissions: { ...current.permissions, allow: [...allow] } }, null, 2)}\n`);
}

main().catch((err) => diverge(`the stand-in failed: ${err?.stack ?? err}`));
