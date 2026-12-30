// The app's Codex chats: the user's own Codex, all served by one `codex app-server` (see ./codex-chats.ts).

import path from 'node:path';
import { getDataDir, getEnvConfig, getSocketPath } from '../../env-config.js';
import { agentSessionTokens } from '../../agent-session-tokens.js';
import { CodexChats, type CodexChatsDeps } from './codex-chats.js';
import { conduitMcpLaunch } from '../conduit-mcp-launch.js';
import { installWithNoteOnce } from '../providers/install-note.js';
import type { McpServerPath } from '../mcp-server-path.js';
import { ChatToolApproval, type ChatToolApprovalDeps } from '../../chats/chat-tool-approval.js';
import { toolCallPasses } from '../../chats/tool-call-passes.js';
import { chatApprovals } from '../../chats/chat-approvals.js';
import { restartAnswers } from '../../chats/restart-answers.js';

/** What a chat's questions say about a tool call, and the queue they wait in, for the chat `chatId`. */
export type CodexChatApprovals = (chatId: string) => Pick<ChatToolApprovalDeps, 'describe' | 'asksItself' | 'queue' | 'logDenied'>;

/** Conduit's own folder for Codex chats, apart from the terminal agent's folder and the user's projects. */
export const CODEX_CHAT_FOLDER = 'codex-chat';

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
      passes: toolCallPasses.register(token, chat, 'codex'),
      rules: chatApprovals,
      emit,
      restart: restartAnswers,
    });
}

/**
 * Codex chats on the user's own Codex, in Conduit's own folder, each with Conduit's MCP server. With
 * `approvals`, a chat's tool calls go through its approval mode and questions like a Claude chat's,
 * and its session token is the chat's in the main process; without, the main process refuses them.
 */
export function appCodexChats(mcpServer: Pick<McpServerPath, 'get'>, approvals?: CodexChatApprovals): CodexChats {
  return new CodexChats({
    install: () => installWithNoteOnce('codex'),
    chatFolder: path.join(getDataDir(), CODEX_CHAT_FOLDER),
    conduitServer: (tokenEnv) => {
      const mcpPath = mcpServer.get();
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
