// Codex chats: one app-server for every open chat, started on the first chat and stopped when the last
// one closes. Each chat runs in Conduit's own empty folder, gets Conduit's MCP server with its own
// agent session token (so its tool calls count as Conduit-started), and reports what happens as chat
// events.

import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { AGENT_TOKEN_ENV, type AgentSessionTokens } from '../../agent-session-tokens.js';
import type { ChatRef } from '../../request-caller.js';
import type { ChatStart } from '../providers/provider-help.js';
import { CodexAppServer, type CodexTurn, type OpenedThread, type ThreadSetup } from './codex-app-server.js';
import { answerServerRequest, type ServerRequestReply } from './codex-server-requests.js';
import { TOOL_APPROVAL_METHOD } from './codex-tool-requests.js';
import { CodexToolApproval, type ChatApprover } from './codex-tool-approval.js';
import { chatEventsFor } from './codex-chat-events.js';
import type { ChatEvent, ModelChoice } from '../../chats/chat-events.js';
import type { ProviderChat } from '../../chats/chat-host.js';
import type { ConduitServer } from './codex-chat-settings.js';
import { defaultEffort, type ChatEffort } from '../../chats/chat-effort.js';
import { NO_TOOLS_MESSAGE } from '../../chats/conduit-tools.js';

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

export interface ChatOptions {
  model: string | null;
  /** The effort the thread opens at; absent or null: medium. */
  effort?: ChatEffort | null;
  onEvent: (event: ChatEvent) => void;
  /** The chat the thread belongs to, as its questions name it; absent: its tool calls are said no to. */
  chat?: () => ChatRef;
}

const STOPPED = 'Codex stopped working on this chat';

type Params = Record<string, unknown>;

interface RunningTurn {
  id: string | null;
  stopAsked: boolean;
}

export class CodexChat implements ProviderChat {
  private turn: RunningTurn | null = null;
  private ended = false;
  /** The effort picked after the thread opened, sent with each turn from then on; null while the thread's own stands. */
  private turnEffort: ChatEffort | null = null;
  /** The model picked after the thread opened, sent with each turn from then on; null while the thread's own stands. */
  private turnModel: string | null = null;
  /** The Codex turn of each message this chat sent, by the message's id; a fork keeps these turn ids. */
  readonly turnIds = new Map<string, string>();
  private readonly unlisten: () => void;

  constructor(
    private readonly server: CodexAppServer,
    readonly threadId: string,
    private readonly emit: (event: ChatEvent) => void,
    private readonly onClosed: () => void,
    private readonly approval: CodexToolApproval | null = null,
  ) {
    this.unlisten = server.listen(threadId, {
      notification: (method, params) => this.received(method, params),
      serverRequest: (method, params, id) => this.serverRequest(method, params, id),
      exit: () => this.end(STOPPED),
    });
  }

  /** A reply is in flight. */
  get running(): boolean {
    return this.turn !== null;
  }

  /**
   * Sends the user's message; settles once Codex took the turn, as a Claude chat's send settles once
   * its process took the message. The reply comes as events, ending with `turn_ended`.
   */
  async send(text: string): Promise<void> {
    if (this.ended) throw new Error('This chat has ended. Start a new chat to carry on.');
    if (this.turn) throw new Error('A reply is still running in this chat.');
    const turn: RunningTurn = { id: null, stopAsked: false };
    this.turn = turn;
    const id = randomUUID();
    this.emit({ type: 'user_message', text, id });
    try {
      turn.id = await this.server.startTurn(this.threadId, text, { effort: this.turnEffort ?? undefined, model: this.turnModel ?? undefined });
      this.turnIds.set(id, turn.id);
      // Stopped before Codex named the turn: asked to, or the chat closed meanwhile.
      if (this.ended || (turn.stopAsked && this.turn === turn)) await this.server.interruptTurn(this.threadId, turn.id);
    } catch (err) {
      if (this.turn === turn) {
        this.emit({ type: 'turn_ended', outcome: 'error', message: 'Codex could not start this reply', detail: err instanceof Error ? err.message : String(err) });
        this.finishTurn();
      }
    }
  }

  /** Changes the effort for the next replies; null is Codex's default for Conduit's chats, medium. */
  async setEffort(effort: ChatEffort | null): Promise<void> {
    this.turnEffort = effort ?? defaultEffort('codex');
  }

  /** Changes the model from the next reply on; a reply that runs finishes on the model it started on. */
  async setModel(model: string): Promise<void> {
    this.turnModel = model;
  }

  /** Stops the running reply, if any. */
  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (!turn) return;
    if (turn.id === null) turn.stopAsked = true;
    else await this.server.interruptTurn(this.threadId, turn.id);
  }

  /** Closes the chat: its reply stops and its token stops working. */
  close(): void {
    if (this.ended) return;
    const running = this.turn?.id;
    if (running) this.server.interruptTurn(this.threadId, running).catch((err) => console.warn('[codex] could not stop the reply of a closed chat:', err));
    this.ended = true;
    this.unlisten();
    this.approval?.end('chat_closed');
    this.finishTurn();
    this.onClosed();
  }

  private async serverRequest(method: string, params: Params, id: number | string): Promise<ServerRequestReply> {
    const answer = method === TOOL_APPROVAL_METHOD && this.approval ? await this.approval.answer(params, id) : answerServerRequest(method, params);
    if (answer.notice) this.emit({ type: 'notice', text: answer.notice });
    return answer.reply;
  }

  private received(method: string, params: Params): void {
    this.approval?.notification(method, params);
    const ending = method === 'turn/completed';
    if (ending && !this.isRunningTurn(params)) return;
    for (const event of chatEventsFor(method, params)) this.emit(event);
    if (ending) this.finishTurn();
  }

  private isRunningTurn(params: Params): boolean {
    const id = (params.turn as { id?: unknown } | undefined)?.id;
    return this.turn !== null && (this.turn.id === null || this.turn.id === id);
  }

  private finishTurn(): void {
    this.turn = null;
  }

  private end(message: string): void {
    if (this.ended) return;
    this.ended = true;
    this.unlisten();
    this.approval?.end('process_ended');
    this.emit({ type: 'ended', message });
    this.finishTurn();
    this.onClosed();
  }
}

export class CodexChats {
  private server: CodexAppServer | null = null;
  /** Every app-server started whose process has not ended, the one in use and any still stopping. */
  private readonly running = new Set<CodexAppServer>();
  private starting: Promise<CodexAppServer> | null = null;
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

  /** The models Codex offers, for an open chat to change to; the app-server stays up only while a chat is open. */
  async listModels(): Promise<ModelChoice[]> {
    this.opening++;
    try {
      return await (await this.appServer()).listModels();
    } finally {
      this.opening--;
      if (this.server) this.stopWhenIdle(this.server);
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
    { model, effort = null, onEvent, chat: chatRef }: ChatOptions,
    /** The thread the chat is already saved on; any other thread is named to the chat. */
    known: string | null,
    open: (server: CodexAppServer, setup: ThreadSetup) => Promise<OpenedThread & { turns: CodexTurn[] }>,
  ): Promise<{ chat: CodexChat; turns: CodexTurn[] }> {
    this.opening++;
    let server: CodexAppServer | null = null;
    let chat: CodexChat | null = null;
    try {
      const running = (server = await this.appServer());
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
        () => {
          launch.release();
          this.open.delete(opening);
          this.stopWhenIdle(running);
        },
        approval,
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
      if (chat === null && server !== null) this.stopWhenIdle(server);
    }
  }

  private stopWhenIdle(server: CodexAppServer): void {
    if (this.open.size > 0 || this.opening > 0 || this.server !== server) return;
    this.server = null;
    server.close();
  }

  private appServer(): Promise<CodexAppServer> {
    if (this.server?.isRunning) return Promise.resolve(this.server);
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
