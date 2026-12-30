// One `codex app-server` process serving many chats. Every thread it starts, resumes or forks gets
// Conduit's full chat settings, with the user's own MCP servers read fresh from config/read and turned
// off by name, and Codex's answer is checked before the chat may run. Notifications and Codex's own
// requests are routed to each chat by threadId.

import { spawn } from 'node:child_process';
import { answerServerRequest, type ServerRequestReply } from './codex-server-requests.js';
import { chatSettings, CodexSettingsError, settingsProblems, type ConduitServer } from './codex-chat-settings.js';
import { CodexRpc, CodexRpcError } from './codex-rpc.js';
import { programCommand } from '../providers/program-command.js';
import { withDetails } from '../../chats/error-detail.js';
import { signedOutChatMessage } from '../providers/provider-help.js';
import { codexSignInFromAccount } from '../providers/sign-in.js';
import { EFFORT_LEVELS, type ChatEffort } from '../../chats/chat-effort.js';
import type { ModelChoice } from '../../chats/chat-events.js';

type Params = Record<string, unknown>;

/** How Conduit names itself to Codex; Codex shows it as the originator in the user's own history. */
export const CODEX_CLIENT_INFO = { name: 'conduit', title: 'Conduit', version: '1' };

export interface ThreadListener {
  notification(method: string, params: Params): void;
  /** A request Codex sent about the thread; the answer may wait on the user. */
  serverRequest(method: string, params: Params, id: number | string): ServerRequestReply | Promise<ServerRequestReply>;
  exit(): void;
}

/** A thread open with Conduit's settings, and the name Conduit's server has in it. */
export interface OpenedThread {
  threadId: string;
  serverName: string;
}

export interface ThreadSetup {
  cwd: string;
  model: string | null;
  effort?: ChatEffort | null;
  conduitServer: ConduitServer;
}

/** What a turn changes for itself and the turns after it; absent: the thread's own. */
export interface TurnOverrides {
  effort?: ChatEffort;
  model?: string;
}

export interface CodexTurn {
  id: string;
  status: string;
  /** The user's message that started the turn, as Codex got it; null when the answer did not carry it. */
  text: string | null;
}

const settingsRefusal = (refused: 'start' | 'continue'): string =>
  `Codex did not accept the settings Conduit needs for a safe chat, so the chat did not ${refused}. Check Codex's own config for approval or sandbox settings, then send again.`;

const record = (v: unknown): Params => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Params) : {});

const isEffort = (v: unknown): v is ChatEffort => typeof v === 'string' && (EFFORT_LEVELS as readonly string[]).includes(v);

/** A model `model/list` names, as the chat offers it; null for a hidden one or one without a name. */
function modelChoice(raw: unknown): ModelChoice | null {
  const m = record(raw);
  if (m.hidden === true || typeof m.model !== 'string' || m.model === '') return null;
  const label = typeof m.displayName === 'string' && m.displayName !== '' ? m.displayName : m.model;
  const efforts = (Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : []).map((e) => record(e).reasoningEffort).filter(isEffort);
  return { value: m.model, label, ...(typeof m.description === 'string' && m.description !== '' ? { description: m.description } : {}), efforts };
}

const textInput = (text: string) => [{ type: 'text', text, text_elements: [] }];

/** The text of a turn's user message, from the items `thread/turns/list` gives. */
function userText(items: unknown): string | null {
  const message = (Array.isArray(items) ? items : []).map(record).find((item) => item.type === 'userMessage');
  if (!message || !Array.isArray(message.content)) return null;
  return message.content.map(record).filter((part) => part.type === 'text' && typeof part.text === 'string').map((part) => part.text as string).join('');
}

export class CodexAppServer {
  private readonly threads = new Map<string, ThreadListener>();
  private readonly rpc: CodexRpc;
  /** Settles when the process is gone. */
  readonly stopped: Promise<void>;
  private markStopped!: () => void;

  private constructor(executable: string, env: Record<string, string>, cwd: string) {
    const command = programCommand(executable, ['app-server']);
    const child = spawn(command.file, command.args, { env, cwd, stdio: ['pipe', 'pipe', 'ignore'], shell: command.shell, windowsHide: true });
    this.stopped = new Promise((resolve) => {
      this.markStopped = resolve;
    });
    this.rpc = new CodexRpc(child, {
      notification: (method, params) => this.threads.get(String(params.threadId))?.notification(method, params),
      serverRequest: (method, params, id) => {
        const listener = this.threads.get(String(params.threadId));
        return listener ? listener.serverRequest(method, params, id) : answerServerRequest(method, params).reply;
      },
      exit: () => {
        for (const listener of [...this.threads.values()]) listener.exit();
        this.threads.clear();
        this.markStopped();
      },
    });
  }

  /** Starts `<executable> app-server` in `cwd` with `env` and completes the start-up exchange. */
  static async start(executable: string, env: Record<string, string>, cwd: string): Promise<CodexAppServer> {
    const server = new CodexAppServer(executable, env, cwd);
    try {
      await server.rpc.request('initialize', { clientInfo: CODEX_CLIENT_INFO, capabilities: { experimentalApi: true, requestAttestation: false } });
    } catch (err) {
      server.close();
      throw err;
    }
    server.rpc.notify('initialized');
    return server;
  }

  get isRunning(): boolean {
    return this.rpc.isOpen;
  }

  listen(threadId: string, listener: ThreadListener): () => void {
    this.threads.set(threadId, listener);
    return () => {
      if (this.threads.get(threadId) === listener) this.threads.delete(threadId);
    };
  }

  async startThread(setup: ThreadSetup): Promise<OpenedThread> {
    return this.threadWithSettings('thread/start', {}, setup);
  }

  /** Resumes a saved thread with the full settings, then reads its turns (a running turn comes back interrupted). */
  async resumeThread(threadId: string, setup: ThreadSetup): Promise<OpenedThread & { turns: CodexTurn[] }> {
    let opened: OpenedThread;
    try {
      opened = await this.threadWithSettings('thread/resume', { threadId, excludeTurns: true }, setup, 'continue');
    } catch (err) {
      if (!(err instanceof CodexRpcError)) throw err;
      throw new CodexRpcError(`Codex could not open this chat's conversation again, so the chat cannot continue (${err.message}). Start a new chat to carry on.`);
    }
    return { ...opened, turns: await this.listTurns(opened.threadId) };
  }

  /** A new thread holding the history up to `lastTurnId`; the original keeps every turn. */
  async forkThread(threadId: string, lastTurnId: string, setup: ThreadSetup): Promise<OpenedThread & { turns: CodexTurn[] }> {
    const opened = await this.threadWithSettings('thread/fork', { threadId, lastTurnId, excludeTurns: true }, setup);
    return { ...opened, turns: await this.listTurns(opened.threadId) };
  }

  /** The thread's latest turns, newest first (the first page only). */
  async listTurns(threadId: string): Promise<CodexTurn[]> {
    const answer = record(await this.rpc.request('thread/turns/list', { threadId }));
    const turns = Array.isArray(answer.data) ? answer.data : [];
    return turns.map((t) => ({ id: String(record(t).id), status: String(record(t).status), text: userText(record(t).items) }));
  }

  /** Whether the thread's latest turn holds the user message the client sent as `messageId`; the thread need not be open. */
  async holdsMessage(threadId: string, messageId: string): Promise<boolean> {
    // Only the full view lists a message steered into a turn; the summary has the one that opened it.
    const answer = record(await this.rpc.request('thread/turns/list', { threadId, itemsView: 'full', limit: 1 }));
    const items = (Array.isArray(answer.data) ? answer.data : []).flatMap((turn) => record(turn).items ?? []);
    return items.map(record).some((item) => item.type === 'userMessage' && item.clientId === messageId);
  }

  /** `effort` and `model` override the thread's reasoning effort and model for this turn and the ones after it. */
  async startTurn(threadId: string, text: string, { effort, model }: TurnOverrides = {}): Promise<string> {
    const answer = record(
      await this.rpc.request('turn/start', { threadId, input: textInput(text), ...(effort ? { effort } : {}), ...(model ? { model } : {}) }),
    );
    return String(record(answer.turn).id);
  }

  /** Adds a message to the running turn `turnId`, under the client's own id for it; rejects when that turn does not run. */
  async steerTurn(threadId: string, turnId: string, message: { id: string; text: string }): Promise<void> {
    await this.rpc.request('turn/steer', { threadId, clientUserMessageId: message.id, input: textInput(message.text), expectedTurnId: turnId });
  }

  /** The models Codex offers, as its picker lists them (the first page; hidden ones left out). */
  async listModels(): Promise<ModelChoice[]> {
    const answer = record(await this.rpc.request('model/list', {}));
    return (Array.isArray(answer.data) ? answer.data : []).flatMap((m) => modelChoice(m) ?? []);
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    await this.rpc.request('turn/interrupt', { threadId, turnId });
  }

  close(): void {
    this.rpc.close();
  }

  /** Whether Codex has no login: a refusal of the settings is then really a sign-in problem. An unanswered check says no. */
  private async signedOut(): Promise<boolean> {
    try {
      return codexSignInFromAccount(await this.rpc.request('account/read', { refreshToken: false })).state === 'signed-out';
    } catch {
      return false;
    }
  }

  private async userMcpServers(cwd: string): Promise<string[]> {
    const answer = record(await this.rpc.request('config/read', { includeLayers: false, cwd }));
    return Object.keys(record(record(answer.config).mcp_servers));
  }

  private async threadWithSettings(method: string, extra: Params, setup: ThreadSetup, refused: 'start' | 'continue' = 'start'): Promise<OpenedThread> {
    const { params, serverName } = chatSettings({ ...setup, userMcpServers: await this.userMcpServers(setup.cwd) });
    const answer = await this.rpc.request(method, { ...extra, ...params });
    const problems = settingsProblems(answer);
    if (problems.length > 0) {
      if (await this.signedOut()) throw new CodexSettingsError(signedOutChatMessage('codex'));
      throw new CodexSettingsError(withDetails(settingsRefusal(refused), problems.join('; ')));
    }
    return { threadId: String(record(record(answer).thread).id), serverName };
  }
}
