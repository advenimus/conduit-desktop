/**
 * IPC handlers for terminal operations.
 *
 * Port of src-tauri/src/commands/terminal.rs
 *
 * Channel names match the original Tauri command names so
 * the frontend `invoke()` calls work without modification.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { handleUserInput } from './user-input.js';
import type { SshAuth } from '../services/ssh/client.js';
import { resolveSshAuth, resolveSshAuthSystem } from '../services/ssh/resolve-auth.js';
import { readSettings } from './settings.js';
import { getDataDir, getEnvConfig } from '../services/env-config.js';
import { getSocketPath } from '../ipc-server/server.js';
import { getExternalAgentHelperPath } from '../services/agent-instructions.js';
import { conduitMcpLaunch } from '../services/ai/conduit-mcp-launch.js';
import { isKnownEngineType, writeProjectMcpFiles } from '../services/ai/cli-harnesses.js';
import { terminalChatLaunch } from '../services/ai/terminal-chat-launch.js';
import { findInstall } from '../services/ai/providers/provider-check.js';
import { resolveAgentWorkingDir } from '../services/ai/agent-working-dir.js';
import type { EngineType } from '../services/ai/engines/engine.js';
import { openingManualSession, registerManualSession } from './manual-session.js';
import { openingAddress, openingLogin } from '../services/session-login.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { refuseIfLocked } from '../services/vault-lock-scope.js';
import { agentSessionTokens } from '../services/agent-session-tokens.js';

export function registerTerminalHandlers(): void {
  const state = AppState.getInstance();

  // ── local_shell_create ───────────────────────────────────────────
  ipcMain.handle(
    'local_shell_create',
    async (_e, args?: { shellType?: string; cwd?: string }) => {
      const sessionId = state.terminalManager.createLocalShell(
        args?.shellType,
        args?.cwd,
      );

      registerManualSession(state, openingManualSession(state, {}), {
        sessionId,
        connectionType: 'local_shell',
        host: null,
        port: null,
        fallbackName: 'Local Shell',
      });

      return sessionId;
    },
  );

  // ── agent_terminal_create ────────────────────────────────────────
  // Starts a terminal chat: the user's own Claude Code or Codex in a terminal pane.
  // Does NOT register in mcpConnections: the pane is the chat, not a session.
  ipcMain.handle(
    'agent_terminal_create',
    async (_e, args: { engineType: EngineType; cwd?: string | null }) => {
      const { engineType, cwd: explicitCwd } = args;
      if (!isKnownEngineType(engineType)) {
        throw new Error(`Invalid engine type: ${engineType}`);
      }

      // Read before the install check: an account that ends meanwhile closes agent terminals, and this one never starts.
      const startedIn = state.terminalManager.agentTerminalsEpoch;
      const launch = await terminalChatLaunch({ findInstall: (program) => findInstall(program), tokens: agentSessionTokens }, engineType);
      try {
        const settings = readSettings();
        const { cwd, usedManagedAgentDir } = resolveAgentWorkingDir({
          engineType,
          explicitCwd,
          defaultWorkingDirectory: settings.default_working_directory,
          dataDir: getDataDir(),
        });

        if (usedManagedAgentDir) {
          writeProjectMcpFiles(
            cwd,
            engineType,
            conduitMcpLaunch(getExternalAgentHelperPath()),
            getSocketPath(),
            getEnvConfig().environment,
          );
        }

        return state.terminalManager.createAgentTerminal({
          command: launch.command,
          args: launch.args,
          cwd,
          env: launch.env,
          onExit: launch.release,
          chatProvider: engineType === 'codex' ? 'codex' : 'claude',
          startedIn,
        });
      } catch (err) {
        // The program never started, so its exit will not end the token.
        launch.release();
        throw err;
      }
    },
  );

  // ── ssh_session_create ─────────────────────────────────────────
  // An entry's address and login are read from its vault here; the window sends only ids.
  // A quick connect uses what the user typed, or a stored login named by id.
  ipcMain.handle(
    'ssh_session_create',
    async (_e, args: {
      /** Only for a quick connect; an entry's address is read from its vault. */
      host?: string;
      port?: number;
      /** A stored login the user picked, in the named vault. */
      credentialId?: string | null;
      /** Only for a quick connect; an entry's login is read from its vault. */
      username?: string | null;
      password?: string | null;
      privateKey?: string | null;
      sshAuthMethod?: string | null;
      /** The open vault the entry or stored login is in; absent when neither is used. */
      vaultId?: string | null;
      /** The entry the user opened; absent for a quick connect. */
      entryId?: string | null;
    }) => {
      const opening = openingManualSession<ConduitVault>(state, { vaultId: args.vaultId, entryId: args.entryId, uses: [args.credentialId] });
      const login = openingLogin(state, opening, args.credentialId, {
        username: args.username ?? undefined,
        password: args.password ?? undefined,
        privateKey: args.privateKey ?? undefined,
      });
      const { host, port } = openingAddress(opening, args, 22);
      const auth: SshAuth = login.username !== undefined || login.password !== undefined || login.privateKey !== undefined
        ? resolveSshAuth({
          username: login.username ?? null,
          password: login.password ?? null,
          private_key: login.privateKey ?? null,
          ssh_auth_method: login.sshAuthMethod ?? null,
        }, args.sshAuthMethod ?? null)
        : resolveSshAuthSystem();

      const sessionId = await state.terminalManager.createSshSession({ host, port, auth, checkIdentity: state.hostTrust.forUser(opening.entryName) });
      await refuseIfLocked(state, opening.origin.vault, () => state.terminalManager.close(sessionId));

      registerManualSession(state, opening, {
        sessionId,
        connectionType: 'ssh',
        host,
        port,
        fallbackName: `SSH ${host}`,
      });

      return sessionId;
    },
  );

  // ── terminal_start ───────────────────────────────────────────────
  // Called by the frontend after setting up its event listener.
  ipcMain.handle(
    'terminal_start',
    async (_e, args?: { sessionId?: string }) => {
      const sessionId = args?.sessionId;
      if (!sessionId) throw new Error('sessionId is required');
      state.terminalManager.startReading(sessionId);
    },
  );

  // ── terminal_write ───────────────────────────────────────────────
  handleUserInput(
    'terminal_write',
    async (_e, args?: { sessionId?: string; data?: number[] }) => {
      const sessionId = args?.sessionId;
      const data = args?.data;
      if (!sessionId) throw new Error('sessionId is required');
      if (!data) throw new Error('data is required');
      state.terminalManager.write(sessionId, new Uint8Array(data));
    },
  );

  // ── terminal_resize ──────────────────────────────────────────────
  ipcMain.handle(
    'terminal_resize',
    async (_e, args?: { sessionId?: string; cols?: number; rows?: number }) => {
      const sessionId = args?.sessionId;
      const cols = args?.cols;
      const rows = args?.rows;
      if (!sessionId) throw new Error('sessionId is required');
      if (cols == null || rows == null) throw new Error('cols and rows are required');
      state.terminalManager.resize(sessionId, cols, rows);
    },
  );

  // ── terminal_read_buffer ─────────────────────────────────────────
  ipcMain.handle(
    'terminal_read_buffer',
    async (_e, args?: { sessionId?: string; lines?: number }) => {
      const sessionId = args?.sessionId;
      const lines = args?.lines ?? 100;
      if (!sessionId) throw new Error('sessionId is required');
      return state.terminalManager.readBuffer(sessionId, lines);
    },
  );

  // ── terminal_close ───────────────────────────────────────────────
  ipcMain.handle(
    'terminal_close',
    async (_e, args?: { sessionId?: string }) => {
      const sessionId = args?.sessionId;
      if (!sessionId) throw new Error('sessionId is required');
      state.terminalManager.close(sessionId);
    },
  );

  // ── terminal_is_connected ────────────────────────────────────────
  ipcMain.handle(
    'terminal_is_connected',
    async (_e, args?: { sessionId?: string }) => {
      const sessionId = args?.sessionId;
      if (!sessionId) throw new Error('sessionId is required');
      return state.terminalManager.isConnected(sessionId);
    },
  );

  // ── terminal_list ────────────────────────────────────────────────
  ipcMain.handle('terminal_list', async () => {
    return state.terminalManager.listSessions();
  });
}
