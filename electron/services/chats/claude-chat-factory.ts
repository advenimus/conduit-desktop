// Builds a Claude chat from the app's own parts: the Agent SDK, the install check (with its version
// note shown once), Conduit's MCP server with a session token, and a folder of its own per chat.

import fs from 'node:fs';
import { forkSession, getSessionMessages, query } from '@anthropic-ai/claude-agent-sdk';
import { agentSessionTokens } from '../agent-session-tokens.js';
import { findInstall } from '../ai/providers/provider-check.js';
import { noteOnce } from '../ai/providers/provider-help.js';
import { getChatInstructions } from '../ai/instructions.js';
import { conduitMcpLaunch } from '../ai/conduit-mcp-launch.js';
import { getEnvConfig, getSocketPath } from '../env-config.js';
import { readSettings, writeSettings } from '../../ipc/settings.js';
import { ClaudeChat, type ClaudeChatResume, type SavedClaudeLine } from './claude-chat.js';
import { ChatToolApproval, type ChatToolApprovalDeps } from './chat-tool-approval.js';
import { toolCallPasses } from './tool-call-passes.js';
import { chatApprovals } from './chat-approvals.js';
import { chatWorkFolder } from './chat-work-folder.js';
import { restartAnswers } from './restart-answers.js';
import { NO_LINES, type AgentLine } from './chat-lines.js';
import { usableConversation } from './chat-record.js';
import type { ChatEvent } from './chat-events.js';
import type { ProviderChatFactory, ProviderChatResumer } from './chat-host.js';

export interface ClaudeChatFactoryOptions {
  /** The agent helper program that runs Conduit's MCP server, or null when Conduit's tools are off. */
  mcpServerPath(): string | null;
  dataDir(): string;
  /** What the chat's questions say about a tool call, and the queue they wait in. */
  approvals(chatId: string): Pick<ChatToolApprovalDeps, 'describe' | 'asksItself' | 'queue'>;
}

async function installWithNoteOnce() {
  const install = await findInstall('claude');
  const settings = readSettings();
  const { note, shown } = noteOnce(install.chatStart, 'claude', install.version, settings.provider_version_notes_shown ?? []);
  if (note) writeSettings({ ...settings, provider_version_notes_shown: shown });
  return { ...install, note };
}

function chatFolder(dataDir: string, chatId: string): string {
  const dir = chatWorkFolder(dataDir, chatId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function claudeChat(opts: ClaudeChatFactoryOptions, chatId: string, emit: (event: ChatEvent) => void, model: string | null, resume?: ClaudeChatResume): ClaudeChat {
  return new ClaudeChat(
    {
      query,
      findInstall: installWithNoteOnce,
      conduitServer: (tokenEnv) => {
        const mcpPath = opts.mcpServerPath();
        if (!mcpPath) return null;
        const launch = conduitMcpLaunch(mcpPath);
        return {
          type: 'stdio',
          command: launch.command,
          args: launch.args,
          env: { ...launch.env, CONDUIT_SOCKET_PATH: getSocketPath(), CONDUIT_ENV: getEnvConfig().environment, CONDUIT_INTERNAL_AGENT: '1', ...tokenEnv },
        };
      },
      tokens: agentSessionTokens,
      workDir: chatFolder(opts.dataDir(), chatId),
      sessions: { fork: forkSession, messages: (sessionId) => getSessionMessages(sessionId) },
      instructions: getChatInstructions(),
      chatId,
      toolApproval: (token, chat, record) =>
        new ChatToolApproval({
          ...opts.approvals(chatId),
          chat,
          agentName: 'Claude',
          passes: toolCallPasses.register(token, chat),
          rules: chatApprovals,
          emit: record,
          restart: restartAnswers,
        }),
      model,
      ...(resume ? { resume } : {}),
    },
    emit,
  );
}

export function claudeChatFactory(opts: ClaudeChatFactoryOptions): ProviderChatFactory {
  return (chatId, emit, { model }) => claudeChat(opts, chatId, emit, model);
}

const savedLine = (line: AgentLine): SavedClaudeLine => ({
  sessionId: usableConversation(line)?.conversationId ?? null,
  messageIds: line.messages.flatMap((m) => (m.id === null ? [] : [m.id])),
});

/**
 * A saved Claude chat starts a process on its saved session at once (a plain resume, never a cut of
 * the session in place), so a refusal shows before the user types. The lines of its hidden parts
 * come back too, so it can switch back to them.
 */
export function claudeChatResumer(opts: ClaudeChatFactoryOptions): ProviderChatResumer {
  return async (chatId, emit, { conversationId, model, lines = NO_LINES, firstMessage = null }) => {
    const hidden = new Map([...lines.hidden].map(([part, line]) => [part, savedLine(line)]));
    const current = { ...savedLine(lines.current), sessionId: conversationId };
    const chat = claudeChat(opts, chatId, emit, model, { current, hidden, firstMessage });
    await chat.open();
    return chat;
  };
}
