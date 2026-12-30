// One `codex app-server` process serving many chats. Every thread it starts, resumes or forks gets
// Conduit's full chat settings, with the user's own MCP servers read fresh from config/read and turned
// off by name, and Codex's answer is checked before the chat may run. Notifications and Codex's own
// requests are routed to each chat by threadId.

import { spawn, type ChildProcess } from 'node:child_process';
import { answerServerRequest, type ServerRequestReply } from './codex-server-requests.js';
import { chatSettings, CodexSettingsError, settingsProblems, type ConduitServer } from './codex-chat-settings.js';
import { CODEX_ANSWER_LIMIT_MS, CODEX_CLOSE_LIMIT_MS } from './codex-limits.js';
import { within } from '../../chats/provider-waits.js';
import { CodexRefusal, CodexRpc, CodexRpcError } from './codex-rpc.js';
import { stopProgram } from '../providers/stop-program.js';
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

/**
 * How much of a thread goes on without a turn that may still run on it: WHOLE_THREAD, that turn as
 * interrupted; the turns up to the one with this id; or nothing (null).
 */
export type KeptOfThread = string | null;
export const WHOLE_THREAD = 'all';

/** Codex's words for a turn it cannot stop because it is over. */
const TURN_IS_OVER = /no active turn|expected active turn|thread not found/;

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
  private readonly child: ChildProcess;
  /** The threads this process holds with the settings they were last opened with. */
  private readonly held = new Set<string>();
  /** The threads a turn may still run on that no chat follows any more, with what a chat goes on from. */
  private readonly left = new Map<string, KeptOfThread>();
  /** Settles when the process is gone. */
  readonly stopped: Promise<void>;
  private markStopped!: () => void;

  private constructor(executable: string, env: Record<string, string>, cwd: string) {
    const command = programCommand(executable, ['app-server']);
    const child = spawn(command.file, command.args, { env, cwd, stdio: ['pipe', 'pipe', 'ignore'], shell: command.shell, windowsHide: true });
    this.child = child;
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

  /**
   * Resumes a saved thread with the full settings, then reads its turns. A thread with a turn that may
   * still run is not resumed, as that joins the turn with the settings it has: a new one takes its place.
   */
  async resumeThread(threadId: string, setup: ThreadSetup): Promise<OpenedThread & { turns: CodexTurn[] }> {
    const kept = this.left.get(threadId);
    if (kept === null) return { ...(await this.startThread(setup)), turns: [] };
    let opened: OpenedThread;
    try {
      if (kept !== undefined) opened = await this.threadWithSettings('thread/fork', { threadId, ...(kept === WHOLE_THREAD ? {} : { lastTurnId: kept }), excludeTurns: true }, setup, 'continue');
      else {
        // Codex ignores the settings of a resume while a connection still follows the thread.
        if (this.held.delete(threadId)) await this.rpc.request('thread/unsubscribe', { threadId });
        opened = await this.threadWithSettings('thread/resume', { threadId, excludeTurns: true }, setup, 'continue');
      }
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

  /**
   * Takes over a turn whose chat let go of it, and asks for it to stop until Codex confirms. `turnId` is
   * null while Codex has not named it: whatever runs on the thread is then stopped.
   */
  leaveTurn(threadId: string, turnId: string | null, keep: KeptOfThread): void {
    this.left.set(threadId, keep);
    if (turnId === null) this.interruptTurn(threadId, '').catch((err) => console.warn('[codex] could not stop a turn without a name:', err));
    else void this.stopLeft(threadId, turnId);
    this.rpc.request('thread/unsubscribe', { threadId }).then(
      () => this.held.delete(threadId),
      (err) => console.warn('[codex] could not let go of a thread:', err),
    );
  }

  /** A request without an answer takes as long as Codex gets for one, so this never asks in a rush. */
  private async stopLeft(threadId: string, turnId: string): Promise<void> {
    while (this.isRunning) {
      try {
        await this.interruptTurn(threadId, turnId);
        break;
      } catch (err) {
        if (!(err instanceof CodexRefusal)) continue;
        if (TURN_IS_OVER.test(err.message)) break;
        console.warn('[codex] Codex would not stop a turn its chat let go of:', err);
        return;
      }
    }
    // Only a thread kept whole is as its chat shows it.
    if (this.left.get(threadId) === WHOLE_THREAD) this.left.delete(threadId);
  }

  /** Whether Codex says anything at all within a few seconds, to this question or about any chat. */
  async isAnswering(): Promise<boolean> {
    const { heard } = this.rpc;
    const asked = this.rpc.request('config/read', { includeLayers: false }).catch(() => {});
    await within(asked, CODEX_ANSWER_LIMIT_MS);
    return this.rpc.heard > heard;
  }

  /** Closes Codex's input, which ends it at once, also while a turn runs; one that stays is killed. */
  close(): void {
    this.rpc.close();
    const limit = setTimeout(() => this.kill(), CODEX_CLOSE_LIMIT_MS);
    void this.stopped.then(() => clearTimeout(limit));
  }

  /** Ends the process whether or not it still reads anything; every chat on it ends. */
  kill(): void {
    const { child } = this;
    const { pid, exitCode, signalCode } = child;
    stopProgram({ pid, exitCode, signalCode, kill: () => child.kill('SIGKILL') });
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
    const threadId = String(record(record(answer).thread).id);
    this.held.add(threadId);
    return { threadId, serverName };
  }
}
