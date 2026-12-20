/**
 * Provider IPC handlers: where Conduit's MCP server is, and each provider program's install and
 * sign-in status (Claude Code and Codex).
 */

import { ipcMain, shell } from 'electron';
import type { AppState } from '../services/state.js';
import type { EngineType } from '../services/ai/engines/engine.js';
import { getSocketPath } from '../ipc-server/server.js';
import { ENGINE_TYPES, getHarness, isKnownEngineType, PROGRAMS } from '../services/ai/cli-harnesses.js';
import { checkProvider } from '../services/ai/providers/provider-check.js';
import { conduitMcpLaunch } from '../services/ai/conduit-mcp-launch.js';
import { getAgentHelperPath, getExternalAgentHelperPath } from '../services/agent-instructions.js';

export function registerEngineHandlers(state: AppState): void {
  // The agent helper program, so chats can have their provider start Conduit's MCP server
  const mcpPath = getAgentHelperPath();
  state.mcpServerPath.set(mcpPath);

  // Gate MCP path access behind tier check
  state.mcpServerPath.setGate(() => state.mcpGatekeeper.isAllowed());

  ipcMain.handle('engine_get_mcp_launch', () => {
    if (!state.mcpGatekeeper.isAllowed()) return null;
    return conduitMcpLaunch(getExternalAgentHelperPath());
  });

  ipcMain.handle('engine_get_socket_path', () => {
    if (!state.mcpGatekeeper.isAllowed()) return null;
    return getSocketPath();
  });

  // Where each provider program is and its version against the tested one; with signIn, also how it
  // is signed in (that starts `claude auth status` and a short `codex app-server`, so only on request).
  // Runs the user's programs: from Settings, Chats and agents, and from the empty chat that warns about a missing, too
  // old or signed-out program before anything is typed (`--version` for both, the sign-in for the one
  // provider the chat is about: `signInFor`).
  ipcMain.handle('provider_status', async (_e, args?: { signIn?: boolean; signInFor?: EngineType }) => {
    const all = args?.signIn === true;
    const statuses = await Promise.all(
      ENGINE_TYPES.map(async (type) => [type, await checkProvider(PROGRAMS[type], { signIn: all || args?.signInFor === type })] as const),
    );
    return Object.fromEntries(statuses);
  });

  ipcMain.handle('engine_open_install_docs', async (_e, args: { engineType: EngineType }) => {
    if (!isKnownEngineType(args.engineType)) {
      throw new Error(`Invalid engine type: ${args.engineType}`);
    }
    await shell.openExternal(getHarness(args.engineType).installUrl);
  });
}
