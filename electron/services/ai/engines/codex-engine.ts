// The chat panel's Codex engine: Codex chats on the user's own Codex, all served by one
// `codex app-server` (see ../codex/codex-chats.ts), with each chat's events passed to the panel.

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ChatEngine, ChatEngineEvent, ChatEngineSession, CreateSessionOptions, EngineModelInfo, EngineType } from './engine.js';
import type { EngineManager } from './engine-manager.js';
import { getDataDir, getEnvConfig, getSocketPath } from '../../env-config.js';
import { agentSessionTokens } from '../../agent-session-tokens.js';
import { findInstall } from '../providers/provider-check.js';
import { CodexChats, type CodexChat, type CodexChatsDeps } from '../codex/codex-chats.js';
import { conduitMcpLaunch } from '../conduit-mcp-launch.js';
import { installWithNoteOnce } from '../providers/install-note.js';
import type { ChatEvent } from '../../chats/chat-events.js';
import { ChatToolApproval, type ChatToolApprovalDeps } from '../../chats/chat-tool-approval.js';
import { toolCallPasses } from '../../chats/tool-call-passes.js';
import { chatApprovals } from '../../chats/chat-approvals.js';
import { restartAnswers } from '../../chats/restart-answers.js';

/** What a chat's questions say about a tool call, and the queue they wait in, for the chat `chatId`. */
export type CodexChatApprovals = (chatId: string) => Pick<ChatToolApprovalDeps, 'describe' | 'asksItself' | 'queue'>;

/** Conduit's own folder for Codex chats, apart from the terminal agent's folder and the user's projects. */
export const CODEX_CHAT_FOLDER = 'codex-chat';

interface OpenChat {
  session: ChatEngineSession;
  chat: CodexChat;
  /** Where the running reply's events go. */
  listener: ((event: ChatEvent) => void) | null;
}

/** The panel's event for a chat event; null for the ones the engine reports itself (the end of a reply). */
function panelEvent(event: ChatEvent): ChatEngineEvent | null {
  switch (event.type) {
    case 'text_delta':
      return { type: 'text_delta', content: event.text };
    case 'tool_call':
      return { type: 'tool_start', id: event.id, name: event.name, input: event.input };
    case 'tool_result':
      return { type: 'tool_end', id: event.id, name: '', output: event.output, isError: event.isError };
    case 'notice':
      return { type: 'notice', text: event.text };
    case 'turn_ended':
      return event.outcome === 'error' ? { type: 'error', message: event.message } : null;
    case 'ended':
      return { type: 'error', message: event.message ?? 'Codex stopped.' };
    default:
      return null;
  }
}

/**
 * A Codex chat's tool approval: Claude's, with the chat's session token in the same pass registry, its
 * rules, and the answers given to questions asked again after a restart.
 */
export function codexToolApproval(approvals: CodexChatApprovals): NonNullable<CodexChatsDeps['toolApproval']> {
  return (token, chat, emit) =>
    new ChatToolApproval({
      ...approvals(chat().id),
      chat,
      agentName: 'Codex',
      passes: toolCallPasses.register(token, chat),
      rules: chatApprovals,
      emit,
      restart: restartAnswers,
    });
}

/**
 * Codex chats on the user's own Codex, in Conduit's own folder, each with Conduit's MCP server. With
 * `approvals`, a chat's tool calls go through its approval mode and questions like a Claude chat's,
 * and its session token is the chat's in the main process; without, they are said no to.
 */
export function appCodexChats(engineManager: Pick<EngineManager, 'getMcpServerPath'>, approvals?: CodexChatApprovals): CodexChats {
  return new CodexChats({
    install: () => installWithNoteOnce('codex'),
    chatFolder: path.join(getDataDir(), CODEX_CHAT_FOLDER),
    conduitServer: (tokenEnv) => {
      const mcpPath = engineManager.getMcpServerPath();
      if (!mcpPath) return null;
      const launch = conduitMcpLaunch(mcpPath);
      return {
        command: launch.command,
        args: launch.args,
        env: { ...launch.env, CONDUIT_SOCKET_PATH: getSocketPath(), CONDUIT_ENV: getEnvConfig().environment, CONDUIT_INTERNAL_AGENT: '1', ...tokenEnv },
      };
    },
    tokens: agentSessionTokens,
    ...(approvals ? { toolApproval: codexToolApproval(approvals) } : {}),
  });
}

export class CodexEngine implements ChatEngine {
  readonly engineType: EngineType = 'codex';

  private readonly open = new Map<string, OpenChat>();
  private readonly chats: CodexChats;

  /** `chats` is the app's one set of Codex chats, shared with the Chat tab's chat host. */
  constructor(engineManager: EngineManager, chats: CodexChats = appCodexChats(engineManager)) {
    this.chats = chats;
  }

  async initialize(): Promise<void> {}

  async isAvailable(): Promise<boolean> {
    return (await findInstall('codex')).chatStart.allowed;
  }

  /** A Codex chat always runs in Conduit's own empty folder, so `workingDirectory` is not used. */
  async createSession(opts?: CreateSessionOptions): Promise<ChatEngineSession> {
    const id = randomUUID();
    const chat = await this.chats.start({ model: opts?.model ?? null, onEvent: (event) => this.open.get(id)?.listener?.(event) });
    const session: ChatEngineSession = {
      id,
      engineType: 'codex',
      externalId: chat.threadId,
      model: opts?.model,
      workingDirectory: path.join(getDataDir(), CODEX_CHAT_FOLDER),
      createdAt: new Date().toISOString(),
    };
    this.open.set(id, { session, chat, listener: null });
    return session;
  }

  async resumeSession(sessionId: string): Promise<ChatEngineSession> {
    return this.require(sessionId).session;
  }

  async sendMessage(sessionId: string, message: string, onEvent: (e: ChatEngineEvent) => void, signal?: AbortSignal): Promise<void> {
    const entry = this.require(sessionId);
    entry.listener = (event) => {
      const forPanel = panelEvent(event);
      if (forPanel) onEvent(forPanel);
    };
    const stop = () => {
      entry.chat.interrupt().catch((err) => console.warn('[codex-engine] could not stop the reply:', err));
    };
    signal?.addEventListener('abort', stop, { once: true });
    try {
      await entry.chat.send(message);
    } catch (err) {
      onEvent({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      signal?.removeEventListener('abort', stop);
      entry.listener = null;
    }
    onEvent({ type: 'done' });
  }

  /** Codex's questions are answered by the chat itself; the panel has none to answer. */
  async respondToApproval(_sessionId: string, approvalId: string): Promise<void> {
    throw new Error(`No pending approval: ${approvalId}`);
  }

  async cancelTurn(sessionId: string): Promise<void> {
    await this.open.get(sessionId)?.chat.interrupt();
  }

  async updateSession(sessionId: string, updates: { model?: string }): Promise<void> {
    const entry = this.require(sessionId);
    if (updates.model !== undefined && updates.model !== entry.session.model) {
      throw new Error('A Codex chat keeps the model it started with. Start a new chat to use another model.');
    }
  }

  /** Codex picks its default model; choosing one is not offered yet. */
  async getAvailableModels(): Promise<EngineModelInfo[]> {
    return [];
  }

  async destroySession(sessionId: string): Promise<void> {
    this.open.get(sessionId)?.chat.close();
    this.open.delete(sessionId);
  }

  listSessions(): ChatEngineSession[] {
    return [...this.open.values()].map((entry) => entry.session);
  }

  async dispose(): Promise<void> {
    this.open.clear();
    await this.chats.dispose();
  }

  private require(sessionId: string): OpenChat {
    const entry = this.open.get(sessionId);
    if (!entry) throw new Error(`Codex chat not found: ${sessionId}`);
    return entry;
  }
}
