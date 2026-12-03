// Builds a Claude chat from the app's own parts: the Agent SDK, the install check (with its version
// note shown once), Conduit's MCP server with a session token, and a folder of its own per chat.

import fs from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { agentSessionTokens } from '../agent-session-tokens.js';
import { findInstall } from '../ai/providers/provider-check.js';
import { noteOnce } from '../ai/providers/provider-help.js';
import { getChatInstructions } from '../ai/instructions.js';
import { getEnvConfig, getSocketPath } from '../env-config.js';
import { readSettings, writeSettings } from '../../ipc/settings.js';
import { ClaudeChat } from './claude-chat.js';
import { AppState } from '../state.js';
import { callAsksItself, describeToolCall } from '../../ipc-server/tool-call-question.js';
import { ChatToolApproval } from './chat-tool-approval.js';
import { toolCallPasses } from './tool-call-passes.js';
import type { ProviderChatFactory } from './chat-host.js';

export interface ClaudeChatFactoryOptions {
  /** Conduit's MCP server script, or null when Conduit's tools are off. */
  mcpServerPath(): string | null;
  dataDir(): string;
}

async function installWithNoteOnce() {
  const install = await findInstall('claude');
  const settings = readSettings();
  const { note, shown } = noteOnce(install.chatStart, 'claude', install.version, settings.provider_version_notes_shown ?? []);
  if (note) writeSettings({ ...settings, provider_version_notes_shown: shown });
  return { ...install, note };
}

/** The chat's own empty working folder; Claude Code keys the chat's session files on it. */
function chatFolder(dataDir: string, chatId: string): string {
  const dir = path.join(dataDir, 'chats', 'work', chatId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function claudeChatFactory(opts: ClaudeChatFactoryOptions): ProviderChatFactory {
  return (chatId, emit) =>
    new ClaudeChat(
      {
        query,
        findInstall: installWithNoteOnce,
        conduitServer: (tokenEnv) => {
          const mcpPath = opts.mcpServerPath();
          if (!mcpPath) return null;
          return {
            type: 'stdio',
            command: 'node',
            args: [mcpPath],
            env: { CONDUIT_SOCKET_PATH: getSocketPath(), CONDUIT_ENV: getEnvConfig().environment, CONDUIT_INTERNAL_AGENT: '1', ...tokenEnv },
          };
        },
        tokens: agentSessionTokens,
        workDir: chatFolder(opts.dataDir(), chatId),
        instructions: getChatInstructions(),
        chatId,
        toolApproval: (token, chat) => {
          const state = AppState.getInstance();
          return new ChatToolApproval({
            chat,
            agentName: 'Claude',
            describe: (tool, input) => describeToolCall(tool, input, state),
            asksItself: callAsksItself,
            queue: state.approvalQueue,
            passes: toolCallPasses.register(token, chat),
          });
        },
      },
      emit,
    );
}
