// One Claude chat: the user's own Claude Code, started once through the Agent SDK and kept for the
// whole chat, with Conduit's MCP server as its only tools. Its messages become provider-neutral
// ChatEvents; every tool call asks the user through the chat's tool approval.

import { randomUUID } from 'node:crypto';
import type { ForkSessionOptions, ForkSessionResult, McpStdioServerConfig, Options, Query, SDKMessage, SDKUserMessage, SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { AGENT_TOKEN_ENV, type AgentLaunchToken } from '../agent-session-tokens.js';
import type { ChatRef } from '../request-caller.js';
import { CONDUIT_SERVER, type ChatToolApproval } from './chat-tool-approval.js';
import { chatName } from './chat-name.js';
import { chatTitleNow } from './chat-title-now.js';
import { isSignInFailure, signedOutChatMessage, type ChatStart } from '../ai/providers/provider-help.js';
import { ClaudeStartupSignIn } from '../ai/providers/claude-startup-sign-in.js';
import { signInLabel, type SignIn } from '../ai/providers/sign-in.js';
import type { ChatEvent, ModelChoice } from './chat-events.js';
import { effortsFor, EFFORT_LEVELS, readEffort, type ChatEffort } from './chat-effort.js';
import { answered, CLAUDE_CLOSE_LIMIT_MS, CLAUDE_STOP_LIMIT_MS, ClaudeHandovers } from './claude-handover.js';
import { ClaudeStream } from './claude-stream.js';
import { InputQueue } from './input-queue.js';
import { RowsBeforeQuestions } from './rows-before-questions.js';
import type { Handover, ProviderChat } from './provider-chat.js';
import { NO_TOOLS_MESSAGE } from './conduit-tools.js';

export interface ClaudeChatDeps {
  query: (args: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;
  /** The user's Claude Code and the environment built for it (the install check), with a note to show once. */
  findInstall(): Promise<{ path: string | null; env: Record<string, string>; chatStart: ChatStart; note?: string }>;
  /** Conduit's MCP server for this chat, given the chat's session token; null when Conduit's tools are off. */
  conduitServer(tokenEnv: Readonly<Record<string, string>>): McpStdioServerConfig | null;
  tokens: { forNewAgent(): AgentLaunchToken };
  /** The chat's own empty working folder. */
  workDir: string;
  /** The Agent SDK's readers of Claude Code's saved sessions, for a rewind. */
  sessions: {
    fork(sessionId: string, options: ForkSessionOptions): Promise<ForkSessionResult>;
    messages(sessionId: string): Promise<SessionMessage[]>;
  };
  instructions: string;
  chatId: string;
  /** The tool approval of the chat's Claude process, keyed by its session token. */
  toolApproval(token: string, chat: () => ChatRef, emit: (event: ChatEvent) => void): ChatToolApproval;
  /** The model to start on; absent or null leaves the choice to Claude Code. */
  model?: string | null;
  /** The effort to start at; absent or null leaves the choice to Claude Code. */
  effort?: ChatEffort | null;
  /** Asked as a step of a reply ends for what waits in the chat; absent: nothing is handed over while a reply runs. */
  beginHandover?(): Handover | null;
  /** Told whether the running Claude Code can take what waits during a reply. */
  takesMidReply?(able: boolean): void;
  /** A saved chat carrying on: the sessions its lines are on, and its first message. */
  resume?: ClaudeChatResume;
}

/** One line of a saved chat as Claude Code keeps it: its session, and the ids of the user's messages on it. */
export interface SavedClaudeLine {
  sessionId: string | null;
  messageIds: readonly string[];
}

export interface ClaudeChatResume {
  current: SavedClaudeLine;
  /** The line each hidden part keeps, by the part's id. */
  hidden: ReadonlyMap<string, SavedClaudeLine>;
  firstMessage: string | null;
}

const STOPPED = 'Claude stopped working on this chat';
const REPLY_RUNNING = 'Wait for the reply before sending another message.';
const ENDED = 'This chat has ended. Start a new chat to go on.';
const NOT_STARTED = 'The model can change once the chat has started.';
const NOT_OFFERED = 'Claude does not offer that model in this chat.';
const BUSY = 'Wait for the reply to finish, then rewind.';
const NOT_REWOUND = 'Claude could not go back to that message. The chat is as it was.';
const NO_PART = 'That hidden part can no longer be switched back to.';

/** A saved line, with each message's id as Claude Code knows it: the same, unless the line was forked before the restart. */
const lineOf = (saved: SavedClaudeLine): Line => ({ sessionId: saved.sessionId, ids: new Map(saved.messageIds.map((id) => [id, id])) });

/**
 * One line of the conversation as Claude Code keeps it: its session, and the id Claude Code gives each
 * of the user's messages, by Conduit's id. A rewind forks the session, so the ids differ per line.
 */
interface Line {
  sessionId: string | null;
  ids: Map<string, string>;
}

interface Running {
  input: InputQueue<SDKUserMessage>;
  query: Query;
  launch: AgentLaunchToken;
  approval: ChatToolApproval;
  order: RowsBeforeQuestions;
  handovers: ClaudeHandovers;
  /** Settles once the process ended and everything it said is told. */
  finished: Promise<void>;
}

interface Reply {
  /** The message whose turn ends the reply: the user's, until a handed over one runs as a turn of its own. */
  prompt: string;
  /** Set by a Stop: when it runs out, the process goes. */
  stopLimit: ReturnType<typeof setTimeout> | null;
  /** Settles once the reply is over. */
  readonly over: Promise<void>;
  readonly markOver: () => void;
}

function newReply(prompt: string): Reply {
  let markOver = () => {};
  const over = new Promise<void>((resolve) => (markOver = resolve));
  return { prompt, stopLimit: null, over, markOver };
}

/** What `work` gives, unless the user stops the message first: that rejects at once, however long `work` takes. */
async function unlessStopped<T>(work: Promise<T>, stopped: AbortSignal | undefined): Promise<T> {
  if (!stopped) return work;
  let leave = () => {};
  const left = new Promise<never>((_, reject) => {
    leave = () => reject(stopped.reason);
  });
  stopped.addEventListener('abort', leave, { once: true });
  if (stopped.aborted) leave();
  try {
    return await Promise.race([work, left]);
  } finally {
    stopped.removeEventListener('abort', leave);
  }
}

export class ClaudeChat implements ProviderChat {
  private process: Running | null = null;
  /** The process being started, so messages that arrive meanwhile share it. */
  private starting: Promise<Running> | null = null;
  private reply: Reply | null = null;
  private ended = false;
  private closing = false;
  private firstMessage: string | null = null;
  private model: string | null;
  private effort: ChatEffort | null;
  /** The models the chat's own Claude Code listed when it started. */
  private choices: ModelChoice[] = [];
  /** Settles once the running process listed its models, or could not. */
  private listing: Promise<void> | null = null;
  /** The line the agent remembers now; the next process resumes it. */
  private line: Line = { sessionId: null, ids: new Map() };
  /** The lines of the chat's hidden parts, to switch back to. */
  private readonly hidden = new Map<string, Line>();
  /** A model or effort picked while a reply ran: the process takes it before the next message, so the reply finishes on what it started on. */
  private pending = { model: false, effort: false };
  /** The session, model and effort last recorded as the chat's conversation. */
  private recorded: { sessionId: string | null; model: string | null; effort: ChatEffort | null } = { sessionId: null, model: null, effort: null };

  constructor(
    private readonly deps: ClaudeChatDeps,
    private readonly emit: (event: ChatEvent) => void,
  ) {
    this.model = deps.model ?? null;
    this.effort = deps.effort ?? null;
    const resume = deps.resume;
    if (!resume) return;
    this.line = lineOf(resume.current);
    for (const [part, line] of resume.hidden) this.hidden.set(part, lineOf(line));
    this.firstMessage = resume.firstMessage;
    this.recorded = { sessionId: resume.current.sessionId, model: this.model, effort: this.effort };
  }

  /** Starts the chat's Claude process with no message, so a refusal shows before the user types. */
  async open(): Promise<void> {
    if (this.ended) throw new Error(ENDED);
    await this.started();
  }

  /** Stops the Claude process of a chat with no reply running; the next message resumes the same session. */
  suspend(): void {
    if (this.ended || this.reply) return;
    this.stopProcess();
  }

  /** A turn is in flight. */
  get running(): boolean {
    return this.reply !== null;
  }

  async send(text: string, ownWords: string = text, stopped?: AbortSignal): Promise<void> {
    if (this.ended) throw new Error(ENDED);
    if (this.reply) throw new Error(REPLY_RUNNING);
    const running = await unlessStopped(this.started(), stopped);
    stopped?.throwIfAborted();
    if (this.reply) throw new Error(REPLY_RUNNING);
    // Claude Code keeps the id given here for the message, so a rewind can find it.
    const id = randomUUID();
    this.reply = newReply(id);
    try {
      await unlessStopped(this.applyPending(running), stopped);
      stopped?.throwIfAborted();
      if (this.ended) throw new Error(ENDED);
    } catch (err) {
      this.endReply();
      // It may never take the change; the next message starts one with it.
      if (stopped?.aborted && running === this.process && (this.pending.model || this.pending.effort)) this.stopProcess();
      throw err;
    }
    this.firstMessage ??= ownWords;
    this.line.ids.set(id, id);
    running.input.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, uuid: id } as SDKUserMessage);
    this.emit({ type: 'user_message', text, id });
  }

  /**
   * Forks Claude Code's session up to the message before `messageId`, so the agent remembers only what
   * came before it; the next message starts a process on the fork. The session as it was is kept as
   * the hidden part `part`. Nothing the agent did is undone.
   */
  async rewind(messageId: string, part: string): Promise<void> {
    this.ready();
    const { sessionId, ids } = this.line;
    const own = ids.get(messageId);
    if (!sessionId || !own) throw new Error(NOT_REWOUND);
    const kept = await this.deps.sessions.messages(sessionId);
    const at = kept.findIndex((m) => m.uuid === own);
    if (at === -1) throw new Error(NOT_REWOUND);
    const next = at === 0 ? { sessionId: null, ids: new Map<string, string>() } : await this.fork(sessionId, kept.slice(0, at));
    this.hidden.set(part, this.line);
    this.line = next;
    this.stopProcess();
    this.recordConversation();
  }

  /** The agent remembers the hidden part `part` again; the line it remembered so far becomes that part. */
  async switchBack(part: string): Promise<void> {
    this.ready();
    const line = this.hidden.get(part);
    if (!line) throw new Error(NO_PART);
    this.hidden.set(part, this.line);
    this.line = line;
    this.stopProcess();
  }

  private ready(): void {
    if (this.ended) throw new Error(ENDED);
    if (this.reply) throw new Error(BUSY);
  }

  /** A fork of the session ending with `kept`; its messages have new ids, matched to Conduit's by position. */
  private async fork(sessionId: string, kept: SessionMessage[]): Promise<Line> {
    const { sessionId: forked } = await this.deps.sessions.fork(sessionId, { upToMessageId: kept[kept.length - 1].uuid });
    const copy = await this.deps.sessions.messages(forked);
    if (copy.length !== kept.length) throw new Error(NOT_REWOUND);
    const conduitIds = new Map([...this.line.ids].map(([conduit, own]) => [own, conduit]));
    const ids = new Map<string, string>();
    kept.forEach((m, i) => {
      const conduit = conduitIds.get(m.uuid);
      if (conduit) ids.set(conduit, copy[i].uuid);
    });
    return { sessionId: forked, ids };
  }

  /** Ends the chat's Claude process without ending the chat; the next message starts one on the current line. */
  private stopProcess(): void {
    const running = this.process;
    this.process = null;
    if (!running) return;
    running.approval.end('process_ended');
    running.input.close();
    running.query.close();
  }

  /**
   * Changes the model from the next message on, to one the chat's Claude Code listed: between replies
   * at once, while a reply runs once it finished. A stopped process starts on it.
   */
  async setModel(model: string): Promise<void> {
    if (this.ended) throw new Error(ENDED);
    await this.listed();
    if (!this.process && this.choices.length === 0) throw new Error(NOT_STARTED);
    if (!this.choices.some((c) => c.value === model)) throw new Error(NOT_OFFERED);
    await this.change('model', () => this.process!.query.setModel(model));
    this.model = model;
    const dropEffort = this.effort !== null && !effortsFor('claude', model, this.choices).includes(this.effort);
    if (dropEffort) {
      await this.change('effort', () => this.process!.query.applyFlagSettings({ effortLevel: null }));
      this.effort = null;
    }
    // The switch is said before the conversation names the new model, so the chat notes it.
    this.emit({ type: 'model', current: model, choices: this.choices, switched: true });
    if (dropEffort) this.emit({ type: 'effort', current: null });
    this.recordConversation();
  }

  /** Changes the effort from the next message on, to one the chat's model takes; null goes back to Claude Code's own. A stopped process starts at it. */
  async setEffort(effort: ChatEffort | null): Promise<void> {
    if (this.ended) throw new Error(ENDED);
    await this.listed();
    readEffort('claude', effort, this.model, this.choices);
    await this.change('effort', () => this.process!.query.applyFlagSettings({ effortLevel: effort }));
    this.effort = effort;
    this.emit({ type: 'effort', current: effort });
    this.recordConversation();
  }

  /** A chat opened again starts its process before its model list comes; a change waits for the list. */
  private async listed(): Promise<void> {
    if (this.choices.length === 0 && this.listing) await this.listing;
  }

  /** Tells the running process a change now, or before the next message while a reply runs; a stopped process starts with it. */
  private async change(what: 'model' | 'effort', tell: () => Promise<void>): Promise<void> {
    if (!this.process) return;
    if (this.reply) this.pending = { ...this.pending, [what]: true };
    else await tell();
  }

  /** Each change stays pending until the process took it, so a message that failed to send tries it again. */
  private async applyPending(running: Running): Promise<void> {
    if (this.pending.model) {
      const model = this.model;
      await running.query.setModel(model ?? undefined);
      if (this.model === model) this.pending = { ...this.pending, model: false };
    }
    if (this.pending.effort) {
      const effort = this.effort;
      await running.query.applyFlagSettings({ effortLevel: effort });
      if (this.effort === effort) this.pending = { ...this.pending, effort: false };
    }
  }

  async interrupt(): Promise<void> {
    const { process: running, reply } = this;
    if (!running || !reply) return;
    reply.stopLimit ??= setTimeout(() => void this.giveUp(running), CLAUDE_STOP_LIMIT_MS);
    const stopped = await Promise.race([running.handovers.stop(() => reply.prompt), reply.over.then(() => true)]);
    if (!stopped && this.reply === reply) await this.giveUp(running);
  }

  private endReply(): void {
    const { reply } = this;
    if (!reply) return;
    this.reply = null;
    if (reply.stopLimit) clearTimeout(reply.stopLimit);
    reply.markOver();
  }

  /**
   * Claude Code may still run something of a reply that is to end: its process goes, `end` is told, and
   * the next message resumes the conversation in a new one.
   */
  private async giveUp(running: Running, end: ChatEvent = { type: 'turn_ended', outcome: 'done' }): Promise<void> {
    if (running !== this.process) return;
    this.stopProcess();
    const { sessionId } = this.line;
    const kept = await answered(async () => {
      await running.finished;
      return sessionId === null ? null : this.deps.sessions.messages(sessionId);
    }, CLAUDE_CLOSE_LIMIT_MS);
    running.handovers.giveUp();
    if (this.ended) return;
    // A process that went before it saved anything leaves a session nobody can resume.
    if (kept?.value?.length === 0) this.line = { sessionId: null, ids: new Map() };
    this.endReply();
    this.emit(end);
  }

  /** Whether Claude Code's session holds the message with this id, as it does once the agent has it. */
  async holdsMessage(id: string): Promise<boolean> {
    const { sessionId } = this.line;
    return sessionId !== null && (await this.deps.sessions.messages(sessionId)).some((m) => m.uuid === id);
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    const running = this.process;
    if (!running) {
      this.finish(undefined);
      return;
    }
    running.approval.end('chat_closed');
    running.input.close();
    running.query.close();
  }

  private chat(): ChatRef {
    return { id: this.deps.chatId, name: chatTitleNow(this.deps.chatId, chatName('claude', this.firstMessage)) };
  }

  /** The chat's process: the one running, else the one starting, else a new one. */
  private started(): Promise<Running> {
    if (this.process) return Promise.resolve(this.process);
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async start(): Promise<Running> {
    const install = await this.deps.findInstall();
    // The chat may have closed while the install check ran.
    if (this.ended || this.closing) throw new Error(ENDED);
    if (!install.chatStart.allowed) throw new Error(install.chatStart.message);
    if (install.note) this.emit({ type: 'notice', text: install.note });
    const launch = this.deps.tokens.forNewAgent();
    let approval: ChatToolApproval | null = null;
    try {
      const server = this.deps.conduitServer(launch.env);
      if (!server) throw new Error(NO_TOOLS_MESSAGE);
      const order = new RowsBeforeQuestions(this.emit);
      approval = this.deps.toolApproval(launch.env[AGENT_TOKEN_ENV], () => this.chat(), (event) => order.approval(event));
      const input = new InputQueue<SDKUserMessage>();
      // The new process may be another version, which says what it can do with its first message.
      this.deps.takesMidReply?.(false);
      const handovers = new ClaudeHandovers({
        begin: () => (running === this.process ? (this.deps.beginHandover?.() ?? null) : null),
        able: (able) => {
          if (running === this.process) this.deps.takesMidReply?.(able);
        },
        input,
        query: () => running.query,
        lost: () => void this.giveUp(running),
        saved: (id) => this.holdsMessage(id),
      });
      const query = this.deps.query({ prompt: input, options: this.options(install, server, approval, handovers) });
      this.pending = { model: false, effort: false };
      const running: Running = { input, query, launch, approval, order, handovers, finished: Promise.resolve() };
      this.process = running;
      running.finished = this.consume(running);
      return running;
    } catch (err) {
      approval?.end('process_ended');
      launch.release();
      throw err;
    }
  }

  private options(install: { path: string | null; env: Record<string, string> }, server: McpStdioServerConfig, approval: ChatToolApproval, handovers: ClaudeHandovers): Options {
    return {
      pathToClaudeCodeExecutable: install.path!,
      env: install.env,
      cwd: this.deps.workDir,
      settingSources: [],
      tools: [],
      strictMcpConfig: true,
      settings: { disableClaudeAiConnectors: true },
      mcpServers: { [CONDUIT_SERVER]: { ...server, alwaysLoad: true } },
      permissionMode: 'default',
      canUseTool: approval.canUseTool,
      ...(this.deps.beginHandover ? { hooks: { PostToolBatch: [{ hooks: [handovers.batchEnded] }] } } : {}),
      includePartialMessages: true,
      systemPrompt: this.deps.instructions,
      ...(this.model !== null ? { model: this.model } : {}),
      ...(this.effort !== null ? { effort: this.effort } : {}),
      ...(this.line.sessionId !== null ? { resume: this.line.sessionId } : {}),
    };
  }

  private async consume(running: Running): Promise<void> {
    const stream = new ClaudeStream();
    const signIn = new ClaudeStartupSignIn();
    const showSignIn = (changed: SignIn | null) => {
      if (changed) this.emit({ type: 'sign_in', label: signInLabel('claude', changed) });
    };
    running.query.accountInfo().then((info) => showSignIn(signIn.account(info)), () => {});
    // The list comes from the start-up answer of the chat's own process: no settings, no extra request.
    this.listing = running.query.supportedModels().then(
      (models) => {
        this.choices = models.map((m) => ({
          value: m.value,
          label: m.displayName,
          description: m.description,
          efforts: m.supportsEffort ? (m.supportedEffortLevels ?? EFFORT_LEVELS).filter((e) => EFFORT_LEVELS.includes(e)) : [],
        }));
        if (this.choices.length > 0) this.emit({ type: 'model', current: this.model, choices: this.choices });
      },
      (err) => console.warn('[claude-chat] Claude Code did not list its models:', err),
    );
    let lastTurnFailed = false;
    try {
      for await (const msg of running.query as AsyncIterable<SDKMessage>) {
        if (running !== this.process) continue;
        if (typeof msg.session_id === 'string') {
          this.line.sessionId = msg.session_id;
          this.recordConversation();
        }
        showSignIn(signIn.observe(msg as unknown as { type: string }));
        if (running.handovers.observe(msg, this.reply?.prompt ?? null)) {
          void this.giveUp(running);
          continue;
        }
        for (const event of stream.events(msg)) {
          if (event.type === 'tool_result') running.approval.toolResult(event.id);
          if (event.type === 'turn_ended') {
            running.approval.turnEnded();
            lastTurnFailed = event.outcome === 'error';
            if (!(await this.replyEnded(running, msg, event))) continue;
          }
          running.order.stream(event);
        }
      }
      running.order.end();
      await running.handovers.settleFromSession();
      if (running === this.process) this.finish(this.closing || lastTurnFailed ? undefined : STOPPED);
    } catch (err) {
      running.order.end();
      await running.handovers.settleFromSession();
      const reason = err instanceof Error ? err.message : String(err);
      if (running === this.process) this.finish(this.closing || lastTurnFailed ? undefined : isSignInFailure(reason) ? signedOutChatMessage('claude') : STOPPED, reason);
    } finally {
      running.order.end();
      running.approval.end(this.closing ? 'chat_closed' : 'process_ended');
      running.input.close();
      running.launch.release();
    }
  }

  /** Whether the reply is over with this result, and its end can be told. */
  private async replyEnded(running: Running, result: SDKMessage, end: ChatEvent): Promise<boolean> {
    const what = await running.handovers.replyEnded(result);
    if (running !== this.process) return false;
    if (what === 'over') {
      this.endReply();
      return true;
    }
    if (what === 'lost') void this.giveUp(running, end);
    else if (this.reply) this.reply.prompt = what.runs;
    return false;
  }

  /** Records the session the agent remembers now, its model and effort as the chat's conversation, when any changed, so a saved chat continues on them. */
  private recordConversation(): void {
    const { sessionId } = this.line;
    const { model, effort } = this;
    if (sessionId === null || (sessionId === this.recorded.sessionId && model === this.recorded.model && effort === this.recorded.effort)) return;
    this.recorded = { sessionId, model, effort };
    this.emit({ type: 'conversation', id: sessionId, model, ...(effort !== null ? { effort } : {}) });
  }

  private finish(message: string | undefined, detail?: string): void {
    if (this.ended) return;
    this.ended = true;
    this.endReply();
    this.emit(message ? { type: 'ended', message, ...(detail ? { detail } : {}) } : { type: 'ended' });
  }
}
