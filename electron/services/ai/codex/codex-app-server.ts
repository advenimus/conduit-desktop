// One `codex app-server` process serving many chats. Every thread it starts, resumes or forks gets
// Conduit's full chat settings, with the user's own MCP servers read fresh from config/read and turned
// off by name, and Codex's answer is checked before the chat may run. Notifications and Codex's own
// requests are routed to each chat by threadId.

import { spawn } from 'node:child_process';
import { answerServerRequest } from './codex-server-requests.js';
import { chatSettings, CodexSettingsError, settingsProblems, type ConduitServer } from './codex-chat-settings.js';
import { CodexRpc, CodexRpcError } from './codex-rpc.js';

type Params = Record<string, unknown>;

/** How Conduit names itself to Codex; Codex shows it as the originator in the user's own history. */
export const CODEX_CLIENT_INFO = { name: 'conduit', title: 'Conduit', version: '1' };

export interface ThreadListener {
  notification(method: string, params: Params): void;
  /** A question Codex asked, already answered; `notice` is what to tell the user, if anything. */
  answered(notice: string | null): void;
  exit(): void;
}

export interface ThreadSetup {
  cwd: string;
  model: string | null;
  conduitServer: ConduitServer | null;
}

export interface CodexTurn {
  id: string;
  status: string;
  /** The user's message that started the turn, as Codex got it; null when the answer did not carry it. */
  text: string | null;
}

const record = (v: unknown): Params => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Params) : {});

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
    const child = spawn(executable, ['app-server'], {
      env,
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: process.platform === 'win32' && executable.toLowerCase().endsWith('.cmd'),
    });
    this.stopped = new Promise((resolve) => {
      this.markStopped = resolve;
    });
    this.rpc = new CodexRpc(child, {
      notification: (method, params) => this.threads.get(String(params.threadId))?.notification(method, params),
      serverRequest: (method, params) => {
        const answer = answerServerRequest(method, params);
        this.threads.get(String(params.threadId))?.answered(answer.notice);
        return answer.reply;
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

  async startThread(setup: ThreadSetup): Promise<string> {
    return this.threadWithSettings('thread/start', {}, setup);
  }

  /** Resumes a saved thread with the full settings, then reads its turns (a running turn comes back interrupted). */
  async resumeThread(threadId: string, setup: ThreadSetup): Promise<{ threadId: string; turns: CodexTurn[] }> {
    let id: string;
    try {
      id = await this.threadWithSettings('thread/resume', { threadId, excludeTurns: true }, setup, 'continue');
    } catch (err) {
      if (!(err instanceof CodexRpcError)) throw err;
      throw new CodexRpcError(`Codex could not open this chat's conversation again, so the chat cannot continue (${err.message}). Start a new chat to carry on.`);
    }
    return { threadId: id, turns: await this.listTurns(id) };
  }

  /** A new thread holding the history up to `lastTurnId`; the original keeps every turn. */
  async forkThread(threadId: string, lastTurnId: string, setup: ThreadSetup): Promise<{ threadId: string; turns: CodexTurn[] }> {
    const id = await this.threadWithSettings('thread/fork', { threadId, lastTurnId, excludeTurns: true }, setup);
    return { threadId: id, turns: await this.listTurns(id) };
  }

  /** The thread's latest turns, newest first (the first page only). */
  async listTurns(threadId: string): Promise<CodexTurn[]> {
    const answer = record(await this.rpc.request('thread/turns/list', { threadId }));
    const turns = Array.isArray(answer.data) ? answer.data : [];
    return turns.map((t) => ({ id: String(record(t).id), status: String(record(t).status), text: userText(record(t).items) }));
  }

  async startTurn(threadId: string, text: string): Promise<string> {
    const answer = record(await this.rpc.request('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }] }));
    return String(record(answer.turn).id);
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    await this.rpc.request('turn/interrupt', { threadId, turnId });
  }

  close(): void {
    this.rpc.close();
  }

  private async userMcpServers(cwd: string): Promise<string[]> {
    const answer = record(await this.rpc.request('config/read', { includeLayers: false, cwd }));
    return Object.keys(record(record(answer.config).mcp_servers));
  }

  private async threadWithSettings(method: string, extra: Params, setup: ThreadSetup, refused: 'start' | 'continue' = 'start'): Promise<string> {
    const { params } = chatSettings({ ...setup, userMcpServers: await this.userMcpServers(setup.cwd) });
    const answer = await this.rpc.request(method, { ...extra, ...params });
    const problems = settingsProblems(answer);
    if (problems.length > 0) {
      throw new CodexSettingsError(`Codex did not take Conduit's settings for this chat, so the chat did not ${refused}: ${problems.join('; ')}.`);
    }
    return String(record(record(answer).thread).id);
  }
}
