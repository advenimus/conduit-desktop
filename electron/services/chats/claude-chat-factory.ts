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
import { ClaudeChat } from './claude-chat.js';
import { ChatToolApproval, type ChatToolApprovalDeps } from './chat-tool-approval.js';
import { toolCallPasses } from './tool-call-passes.js';
import { chatApprovals } from './chat-approvals.js';
import { chatWorkFolder } from './chat-work-folder.js';
import type { ProviderChatFactory } from './chat-host.js';

export interface ClaudeChatFactoryOptions {
  /** Conduit's MCP server script, or null when Conduit's tools are off. */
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

export function claudeChatFactory(opts: ClaudeChatFactoryOptions): ProviderChatFactory {
  return (chatId, emit, { model }) =>
    new ClaudeChat(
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
          new ChatToolApproval({ ...opts.approvals(chatId), chat, agentName: 'Claude', passes: toolCallPasses.register(token, chat), rules: chatApprovals, emit: record }),
        model,
      },
      emit,
    );
}
