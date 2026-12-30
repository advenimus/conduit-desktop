// Codex chats: one app-server for every open chat, started on the first chat and stopped when the last
// one closes. Each chat runs in Conduit's own empty folder, gets Conduit's MCP server with its own
// agent session token (so its tool calls count as Conduit-started), and reports what happens as chat
// events.

import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { AGENT_TOKEN_ENV, type AgentSessionTokens } from '../../agent-session-tokens.js';
import type { ChatRef } from '../../request-caller.js';
import type { ChatStart } from '../providers/provider-help.js';
import { CodexAppServer, WHOLE_THREAD, type CodexTurn, type OpenedThread, type ThreadSetup } from './codex-app-server.js';
import { answerServerRequest, type ServerRequestReply } from './codex-server-requests.js';
import { TOOL_APPROVAL_METHOD } from './codex-tool-requests.js';
import { CodexToolApproval, type ChatApprover } from './codex-tool-approval.js';
import { chatEventsFor } from './codex-chat-events.js';
import { CODEX_ANSWER_LIMIT_MS, CODEX_START_LIMIT_MS, CODEX_STOP_LIMIT_MS } from './codex-limits.js';
import { CodexRefusal } from './codex-rpc.js';
import { CodexSteering, type HandoverPorts } from './codex-steering.js';
import type { ChatEvent, ModelChoice } from '../../chats/chat-events.js';
import type { ProviderChat, ProviderChatPorts } from '../../chats/chat-host.js';
import type { ConduitServer } from './codex-chat-settings.js';
import { defaultEffort, type ChatEffort } from '../../chats/chat-effort.js';
import { NO_TOOLS_MESSAGE } from '../../chats/conduit-tools.js';
import { withDetails } from '../../chats/error-detail.js';

export interface CodexInstall {
  path: string | null;
  env: Record<string, string>;
  chatStart: ChatStart;
  /** Told to the next chat that opens: a newer, untested version, the first time it is used. */
  note?: string;
}

export interface CodexChatsDeps {
  /** Finds the user's Codex and judges its version. */
  install: () => Promise<CodexInstall>;
  /** Conduit's own empty folder every Codex chat runs in; nothing is ever written there. */
  chatFolder: string;
  /** Conduit's MCP server for one chat, given that chat's token variables; null when Conduit's tools are not available, and then no chat starts. */
  conduitServer: (tokenEnv: Readonly<Record<string, string>>) => ConduitServer | null;
  tokens: AgentSessionTokens;
  /** The tool approval of one chat's thread, keyed by its session token; absent: every tool call is said no to. */
  toolApproval?: (token: string, chat: () => ChatRef, emit: (event: ChatEvent) => void) => ChatApprover;
}

export interface ChatOptions extends Partial<ProviderChatPorts> {
  model: string | null;
  /** The effort the thread opens at; absent or null: medium. */
  effort?: ChatEffort | null;
  onEvent: (event: ChatEvent) => void;
  /** The chat the thread belongs to, as its questions name it; absent: its tool calls are said no to. */
  chat?: () => ChatRef;
}

const NO_HANDOVERS: HandoverPorts = { beginHandover: () => null, holdsMessage: async () => false };

const STOPPED = 'Codex stopped working on this chat';

type Params = Record<string, unknown>;

const isRecord = (v: unknown): v is Params => v !== null && typeof v === 'object' && !Array.isArray(v);

interface RunningTurn {
  /** Null until Codex answers with the turn it started. */
  id: string | null;
  /** What Codex sent before that answer was dealt with, in order. */
  early: Array<() => void>;
  /** Settles once Codex named the turn, or did not start one. */
  named: Promise<void>;
  /** Settles once the chat went on without the turn. */
  lost: Promise<void>;
  markLost: () => void;
  /** Settles once the reply is over. */
  over: Promise<void>;
  markOver: () => void;
  /** Set by a Stop: when it runs out, the chat goes on without the turn. */
  stopLimit: ReturnType<typeof setTimeout> | null;
}

/** How a chat let go of its thread: `lost`, a turn that did not end may still run on it. */
export type ThreadLeft = 'closed' | 'lost';

function signal(): { promise: Promise<void>; mark: () => void } {
  let mark = () => {};
  const promise = new Promise<void>((resolve) => (mark = resolve));
  return { promise, mark };
}

export class CodexChat implements ProviderChat {
  private turn: RunningTurn | null = null;
  /** Takes no more messages: it closed, its app-server is gone, or it went on without a turn that did not stop. */
  private ended = false;
  private finished = false;
  private wentOn = false;
  /** The effort picked after the thread opened, sent with each turn from then on; null while the thread's own stands. */
  private turnEffort: ChatEffort | null = null;
  /** The model picked after the thread opened, sent with each turn from then on; null while the thread's own stands. */
  private turnModel: string | null = null;
  /** The Codex turn of each message this chat sent, by the message's id; a fork keeps these turn ids. */
  readonly turnIds = new Map<string, string>();
  private readonly unlisten: () => void;
  private readonly steering: CodexSteering;

  constructor(
    private readonly server: CodexAppServer,
    readonly threadId: string,
    private readonly emit: (event: ChatEvent) => void,
    private readonly onClosed: (how: ThreadLeft) => void,
    private readonly approval: CodexToolApproval | null = null,
    handovers: HandoverPorts = NO_HANDOVERS,
    /** The thread's latest turn that belongs to the chat; null when it has none. */
    private lastTurn: string | null = null,
  ) {
    this.steering = new CodexSteering((turnId, message) => server.steerTurn(threadId, turnId, message), handovers);
    this.unlisten = server.listen(threadId, {
      notification: (method, params) => this.inOrder(() => this.received(method, params)),
      serverRequest: (method, params, id) => new Promise((resolve) => this.inOrder(() => resolve(this.serverRequest(method, params, id)))),
      exit: () => this.end(STOPPED),
    });
  }

  /** A reply is in flight. */
  get running(): boolean {
    return this.turn !== null;
  }

  /** The chat went on without a turn Codex did not stop: the next message needs the conversation opened again. */
  get lost(): boolean {
    return this.wentOn;
  }

  /**
   * Sends the user's message, shown once Codex started its turn; settles then, as a Claude chat's send
   * settles once its process took the message. The reply comes as events, ending with `turn_ended`.
   */
  async send(text: string, _ownWords?: string, stopped?: AbortSignal): Promise<void> {
    stopped?.throwIfAborted();
    if (this.ended) throw new Error('This chat has ended. Start a new chat to carry on.');
    if (this.turn) throw new Error('A reply is still running in this chat.');
    const [named, lost, over] = [signal(), signal(), signal()];
    const turn: RunningTurn = { id: null, early: [], named: named.promise, lost: lost.promise, markLost: lost.mark, over: over.promise, markOver: over.mark, stopLimit: null };
    this.turn = turn;
    const limitStop = () => this.limitStop(turn);
    stopped?.addEventListener('abort', limitStop, { once: true });
    const id = randomUUID();
    try {
      turn.id = await this.started(turn, text);
      this.lastTurn = turn.id;
      this.turnIds.set(id, turn.id);
      // Closed meanwhile: nobody is left to show it to, and its reply has to stop.
      if (this.ended) this.server.leaveTurn(this.threadId, turn.id, WHOLE_THREAD);
      else this.emit({ type: 'user_message', text, id });
    } finally {
      stopped?.removeEventListener('abort', limitStop);
      if (turn.id === null && this.turn === turn) this.finishTurn();
      for (const tell of turn.early.splice(0)) tell();
      named.mark();
    }
  }

  /** The turn Codex started for the message; rejects when it started none, or the chat went on without its answer. */
  private async started(turn: RunningTurn, text: string): Promise<string> {
    const starting = this.server.startTurn(this.threadId, text, { effort: this.turnEffort ?? undefined, model: this.turnModel ?? undefined });
    const { lastTurn } = this;
    try {
      const id = await Promise.race([starting, turn.lost.then(() => null)]);
      if (id !== null) return id;
      starting.then((late) => this.server.leaveTurn(this.threadId, late, lastTurn), () => {});
    } catch (err) {
      // No answer is no refusal: the turn may run all the same.
      if (!(err instanceof CodexRefusal)) void this.goOnWithout(turn);
      throw new Error(withDetails('Codex could not start this reply', err instanceof Error ? err.message : String(err)));
    }
    throw new Error('Codex did not answer, so the message was not sent.');
  }

  /** Changes the effort for the next replies; null is Codex's default for Conduit's chats, medium. */
  async setEffort(effort: ChatEffort | null): Promise<void> {
    this.turnEffort = effort ?? defaultEffort('codex');
  }

  /** Changes the model from the next reply on; a reply that runs finishes on the model it started on. */
  async setModel(model: string): Promise<void> {
    this.turnModel = model;
  }

  /**
   * Stops the running reply, if any, and settles once it ended. The app-server serves other chats too, so
   * when Codex does not end the reply in time, the chat goes on without it instead of ending the process.
   */
  async interrupt(): Promise<void> {
    if (this.ended) return this.steering.giveUp();
    const { turn } = this;
    if (!turn) return;
    this.limitStop(turn);
    if (turn.id === null) await turn.named;
    if (turn.id !== null && this.turn === turn) this.server.interruptTurn(this.threadId, turn.id).catch((err) => console.warn('[codex] Codex did not take a Stop:', err));
    await turn.over;
  }

  private limitStop(turn: RunningTurn): void {
    if (this.turn === turn) turn.stopLimit ??= setTimeout(() => void this.goOnWithout(turn), CODEX_STOP_LIMIT_MS);
  }

  /**
   * Cuts the chat off from a turn that may still run: its questions go, its session token stops working, so
   * no tool call of it is served any more, and nothing it says is heard. Only then is its end told.
   */
  private async goOnWithout(turn: RunningTurn): Promise<void> {
    if (this.turn !== turn || this.ended) return;
    this.ended = true;
    this.wentOn = true;
    // Asked before the chat lets go of the app-server, which it may be the last to use.
    const settled = this.steering.settled(CODEX_ANSWER_LIMIT_MS);
    this.unlisten();
    this.approval?.end('process_ended');
    // One without a name may hold a message the user keeps, so nothing of it is carried on.
    this.server.leaveTurn(this.threadId, turn.id, turn.id === null ? this.lastTurn : WHOLE_THREAD);
    this.onClosed('lost');
    turn.markLost();
    await settled;
    if (this.finished) return;
    this.finished = true;
    if (turn.id !== null) this.emit({ type: 'turn_ended', outcome: 'done' });
    this.finishTurn();
  }

  /** Closes the chat: its reply stops and its token stops working. */
  close(): void {
    if (this.finished) return;
    const running = this.turn?.id;
    if (running && !this.ended) this.server.leaveTurn(this.threadId, running, WHOLE_THREAD);
    this.ended = true;
    this.unlisten();
    this.approval?.end('chat_closed');
    this.steering.giveUp();
    this.finish();
  }

  /** Codex can speak of a turn right behind its answer that names it: that waits until the message is shown. */
  private inOrder(tell: () => void): void {
    if (this.turn && this.turn.id === null) this.turn.early.push(tell);
    else tell();
  }

  private async serverRequest(method: string, params: Params, id: number | string): Promise<ServerRequestReply> {
    const answer = method === TOOL_APPROVAL_METHOD && this.approval ? await this.approval.answer(params, id) : answerServerRequest(method, params);
    if (answer.notice) this.emit({ type: 'notice', text: answer.notice });
    return answer.reply;
  }

  private received(method: string, params: Params): void {
    if (this.ended) return;
    this.approval?.notification(method, params);
    const ending = method === 'turn/completed';
    if (ending && !this.isRunningTurn(params)) return;
    if (ending) this.steering.turnEnded(isRecord(params.turn) ? params.turn.status : null);
    for (const event of chatEventsFor(method, params)) this.emit(event);
    if (this.turn?.id && isRecord(params.item)) this.steering.item(method, params.item, this.turn.id);
    if (ending) this.finishTurn();
  }

  private isRunningTurn(params: Params): boolean {
    return this.turn !== null && isRecord(params.turn) && params.turn.id === this.turn.id;
  }

  private finishTurn(): void {
    const { turn } = this;
    if (!turn) return;
    this.turn = null;
    if (turn.stopLimit) clearTimeout(turn.stopLimit);
    turn.markOver();
  }

  private end(message: string): void {
    if (this.ended) return;
    this.ended = true;
    this.unlisten();
    this.approval?.end('process_ended');
    // The chat closes as it says it ended, so what became of a message handed over is learned first.
    const settled = this.steering.settled(CODEX_START_LIMIT_MS);
    if (settled) void settled.then(() => this.finish(message));
    else this.finish(message);
  }

  /** Lets go of the thread; `message` is what the chat says it ended with, when it did not close itself. */
  private finish(message?: string): void {
    if (this.finished) return;
    this.finished = true;
    if (message !== undefined) this.emit({ type: 'ended', message });
    this.finishTurn();
    this.onClosed('closed');
  }
}

export class CodexChats {
  private server: CodexAppServer | null = null;
  /** Every app-server started whose process has not ended, the one in use and any still stopping. */
  private readonly running = new Set<CodexAppServer>();
  private starting: Promise<CodexAppServer> | null = null;
  /** Settles once an app-server that did not stop a turn answered something, or is gone. */
  private checking: Promise<void> = Promise.resolve();
  private pendingNote: string | null = null;
  private readonly open = new Set<CodexChat>();
  /** Chats between asking for the app-server and being open; the app-server stays up for them. */
  private opening = 0;

  constructor(private readonly deps: CodexChatsDeps) {}

  start(options: ChatOptions): Promise<CodexChat> {
    return this.openChat(options, null, async (server, setup) => ({ ...(await server.startThread(setup)), turns: [] })).then((r) => r.chat);
  }

  /** Opens a saved Codex conversation on this app-server, with the full settings sent again. */
  resume({ threadId, ...options }: ChatOptions & { threadId: string }): Promise<{ chat: CodexChat; turns: CodexTurn[] }> {
    return this.openChat(options, threadId, (server, setup) => server.resumeThread(threadId, setup));
  }

  /** A new chat holding the conversation up to `lastTurnId`; the original keeps every turn. */
  fork({ threadId, lastTurnId, ...options }: ChatOptions & { threadId: string; lastTurnId: string }): Promise<{ chat: CodexChat; turns: CodexTurn[] }> {
    return this.openChat(options, null, (server, setup) => server.forkThread(threadId, lastTurnId, setup));
  }

  async listTurns(threadId: string): Promise<CodexTurn[]> {
    return (await this.appServer()).listTurns(threadId);
  }

  /** The models Codex offers, for an open chat to change to. */
  listModels(): Promise<ModelChoice[]> {
    return this.asking((server) => server.listModels());
  }

  /** Whether the latest turn of a thread, as Codex saved it, holds the message handed over under `messageId`. */
  holdsMessage(threadId: string, messageId: string): Promise<boolean> {
    return this.asking((server) => server.holdsMessage(threadId, messageId));
  }

  /** Asks the app-server something outside a chat; it stays up afterwards only while a chat is open. */
  private async asking<T>(ask: (server: CodexAppServer) => Promise<T>): Promise<T> {
    this.opening++;
    try {
      return await ask(await this.appServer());
    } finally {
      this.opening--;
      this.stopWhenIdle();
    }
  }

  /** Closes every chat and app-server, and settles once each app-server's process has ended. */
  async dispose(): Promise<void> {
    const server = this.server;
    this.server = null;
    for (const chat of [...this.open]) chat.close();
    server?.close();
    await Promise.all([...this.running].map((s) => s.stopped));
  }

  private async openChat(
    { model, effort = null, onEvent, chat: chatRef, beginHandover }: ChatOptions,
    /** The thread the chat is already saved on; any other thread is named to the chat. */
    known: string | null,
    open: (server: CodexAppServer, setup: ThreadSetup) => Promise<OpenedThread & { turns: CodexTurn[] }>,
  ): Promise<{ chat: CodexChat; turns: CodexTurn[] }> {
    this.opening++;
    let chat: CodexChat | null = null;
    try {
      const running = await this.appServer();
      const launch = this.deps.tokens.forNewAgent();
      const approver = chatRef && this.deps.toolApproval ? this.deps.toolApproval(launch.env[AGENT_TOKEN_ENV], chatRef, onEvent) : null;
      let opened: OpenedThread & { turns: CodexTurn[] };
      try {
        const conduitServer = this.deps.conduitServer(launch.env);
        if (!conduitServer) throw new Error(NO_TOOLS_MESSAGE);
        opened = await open(running, { cwd: this.deps.chatFolder, model, effort, conduitServer });
      } catch (err) {
        approver?.end('process_ended');
        launch.release();
        throw err;
      }
      const approval = approver ? new CodexToolApproval(approver, opened.serverName) : null;
      const opening: CodexChat = new CodexChat(
        running,
        opened.threadId,
        onEvent,
        (how) => {
          launch.release();
          this.open.delete(opening);
          this.stopWhenIdle();
          if (how === 'lost') this.checking = this.endUnlessAnswering(running);
        },
        approval,
        beginHandover && { beginHandover, holdsMessage: (id) => this.holdsMessage(opened.threadId, id) },
        opened.turns[0]?.id ?? null,
      );
      chat = opening;
      this.open.add(chat);
      if (opened.threadId !== known) onEvent({ type: 'conversation', id: opened.threadId, model, ...(effort ? { effort } : {}) });
      if (this.pendingNote !== null) {
        onEvent({ type: 'notice', text: this.pendingNote });
        this.pendingNote = null;
      }
      return { chat, turns: opened.turns };
    } finally {
      this.opening--;
      if (chat === null) this.stopWhenIdle();
    }
  }

  private stopWhenIdle(): void {
    if (this.open.size > 0 || this.opening > 0) return;
    this.server?.close();
    this.server = null;
  }

  /** An app-server that says nothing to anybody serves no chat: it goes, and the next message starts another. */
  private async endUnlessAnswering(server: CodexAppServer): Promise<void> {
    if ((await server.isAnswering()) || !server.isRunning) return;
    console.warn('[codex] the app-server answers nothing any more; it is ended');
    server.kill();
    await server.stopped;
  }

  private async appServer(): Promise<CodexAppServer> {
    await this.checking;
    if (this.server?.isRunning) return this.server;
    this.starting ??= this.startAppServer().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async startAppServer(): Promise<CodexAppServer> {
    const install = await this.deps.install();
    if (!install.chatStart.allowed) throw new Error(install.chatStart.message);
    if (install.path === null) throw new Error('Codex is not installed on this computer.');
    this.pendingNote = install.note ?? null;
    fs.mkdirSync(this.deps.chatFolder, { recursive: true });
    const server = await CodexAppServer.start(install.path, install.env, this.deps.chatFolder);
    this.server = server;
    this.running.add(server);
    void server.stopped.then(() => {
      this.running.delete(server);
      if (this.server === server) this.server = null;
    });
    return server;
  }
}
