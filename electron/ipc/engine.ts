/**
 * Engine IPC handlers — expose the unified engine abstraction to the renderer.
 *
 * These handlers run alongside the existing ai_* handlers.  The built-in
 * engine continues to use the old ai_* IPC path; these handlers are for
 * the SDK engines (Claude Code, Codex).
 */

import { ipcMain, shell } from 'electron';
import type { AppState } from '../services/state.js';
import type { EngineType, ChatEngineEvent } from '../services/ai/engines/engine.js';
import { readSettings, writeSettings } from './settings.js';
import { getSocketPath } from '../ipc-server/server.js';
import { getDataDir, getEnvConfig } from '../services/env-config.js';
import {
  checkAllHarnessesAvailable,
  ENGINE_TYPES,
  getHarness,
  isKnownEngineType,
  PROGRAMS,
  writeProjectMcpFiles,
} from '../services/ai/cli-harnesses.js';
import { checkProvider, findInstall } from '../services/ai/providers/provider-check.js';
import { noteOnce } from '../services/ai/providers/provider-help.js';
import { resolveAgentWorkingDir } from '../services/ai/agent-working-dir.js';
import { conduitMcpLaunch } from '../services/ai/conduit-mcp-launch.js';
import { getAgentHelperPath } from '../services/agent-instructions.js';

/**
 * Write the canonical project-scoped `.mcp.json` into the in-app agent's
 * working directory. Called every time we use an auto-created agent dir, so
 * the file always points at the current build's MCP — old paths from
 * previous installs (e.g. the predecessor `~/Github/conduit/` repo) get
 * overwritten transparently. Only ever touches conduit-managed agent dirs;
 * never user-chosen working directories.
 */
function writeAgentMcpConfig(agentDir: string, engineType: EngineType, helperPath: string): void {
  try {
    writeProjectMcpFiles(
      agentDir,
      engineType,
      conduitMcpLaunch(helperPath),
      getSocketPath(),
      getEnvConfig().environment,
    );
  } catch (err) {
    console.warn('[engine:ipc] Failed to write agent MCP config:', err);
  }
}

/** Active abort controllers for engine turns, keyed by sessionId. */
const activeAbortControllers = new Map<string, AbortController>();

// ── Handler registration ─────────────────────────────────────────────────────

export function registerEngineHandlers(state: AppState): void {
  const em = state.engineManager;
  const sendToMainWindow = (channel: string, payload: unknown) => state.getMainWindow()?.webContents.send(channel, payload);

  // The agent helper program, so chats can have their provider start Conduit's MCP server
  const mcpPath = getAgentHelperPath();
  em.setMcpServerPath(mcpPath);

  // Gate MCP path access behind tier check
  em.setMcpGateCheck(() => state.mcpGatekeeper.isAllowed());

  // Initialize all engines (non-blocking — logs warnings for unavailable ones)
  em.initializeAll().then(() => {
    // Seed in-memory model caches from disk (instant, no network)
    try {
      const settings = readSettings();
      if (settings.cached_engine_models) {
        for (const [engineType, cached] of Object.entries(settings.cached_engine_models)) {
          const engine = em.get(engineType as EngineType);
          if (engine?.seedModelCache) {
            engine.seedModelCache(cached.models);
          }
        }
        console.log('[engine:ipc] Seeded model caches from disk');
      }
    } catch (err) {
      console.warn('[engine:ipc] Failed to seed model caches:', err);
    }
  }).catch((err) => {
    console.warn('[engine:ipc] Engine initialization error:', err);
  });

  // ── MCP server path ─────────────────────────────────────────────────────

  ipcMain.handle('engine_get_mcp_launch', () => {
    if (!state.mcpGatekeeper.isAllowed()) return null;
    return conduitMcpLaunch(mcpPath);
  });

  ipcMain.handle('engine_get_socket_path', () => {
    if (!state.mcpGatekeeper.isAllowed()) return null;
    return getSocketPath();
  });

  // ── Availability ────────────────────────────────────────────────────────

  ipcMain.handle('engine_check_availability', async () => {
    return checkAllHarnessesAvailable();
  });

  // Where each provider program is and its version against the tested one; with signIn, also how it
  // is signed in (that starts `claude auth status` and a short `codex app-server`, so only on request).
  // Runs the user's programs: from Settings, AI, and, without the sign-in, from the empty chat that warns
  // about a missing or too old program before anything is typed (`--version` only).
  ipcMain.handle('provider_status', async (_e, args?: { signIn?: boolean }) => {
    const signIn = args?.signIn === true;
    const statuses = await Promise.all(ENGINE_TYPES.map(async (type) => [type, await checkProvider(PROGRAMS[type], { signIn })] as const));
    return Object.fromEntries(statuses);
  });

  ipcMain.handle('engine_open_install_docs', async (_e, args: { engineType: EngineType }) => {
    if (!isKnownEngineType(args.engineType)) {
      throw new Error(`Invalid engine type: ${args.engineType}`);
    }
    await shell.openExternal(getHarness(args.engineType).installUrl);
  });

  ipcMain.handle('engine_list_models', async (_e, args) => {
    const { engineType } = args as { engineType: EngineType };
    const models = await em.listModels(engineType);
    // Opportunistically persist to disk for next cold start
    if (models.length > 0) {
      try {
        const s = readSettings();
        if (!s.cached_engine_models) s.cached_engine_models = {};
        s.cached_engine_models[engineType] = { models, updatedAt: new Date().toISOString() };
        writeSettings(s);
      } catch { /* non-critical */ }
    }
    return models;
  });

  // ── Session lifecycle ───────────────────────────────────────────────────

  ipcMain.handle('engine_create_session', async (_e, args) => {
    const { engineType, model, workingDirectory: explicitCwd } = args as {
      engineType: EngineType;
      model?: string;
      workingDirectory?: string;
    };

    // Tier check: ensure CLI agents are allowed
    try {
      const settings = readSettings();
      const caps = settings.cached_tier_capabilities as Record<string, unknown> | undefined;
      if (caps && caps.cli_agents_enabled === false) {
        throw new Error('CLI agents require a Pro plan');
      }
    } catch (err) {
      // If it's our own tier error, rethrow
      if (err instanceof Error && err.message === 'CLI agents require a Pro plan') throw err;
      // Otherwise ignore settings read errors
    }

    if (!isKnownEngineType(engineType)) {
      throw new Error(`Invalid engine type: ${engineType}`);
    }

    const install = await findInstall(PROGRAMS[engineType]);
    if (!install.chatStart.allowed) throw new Error(install.chatStart.message);
    const settingsNow = readSettings();
    const { note: versionNote, shown } = noteOnce(
      install.chatStart, PROGRAMS[engineType], install.version, settingsNow.provider_version_notes_shown ?? [],
    );
    if (versionNote) writeSettings({ ...settingsNow, provider_version_notes_shown: shown });

    // A Codex chat runs in its own empty Conduit folder and gets Conduit's server per chat, so no folder
    // is resolved and no project config is written for it.
    if (engineType === 'codex') {
      const session = await em.createSession(engineType, { model });
      return versionNote ? { ...session, versionNote } : session;
    }

    // Resolve working directory with same priority as terminal agent:
    // 1. Explicit cwd arg (if provided and exists)
    // 2. default_working_directory from settings (if set and exists)
    // 3. Agent-specific data directory (auto-created)
    const settings = readSettings();
    const { cwd: workingDirectory, usedManagedAgentDir } = resolveAgentWorkingDir({
      engineType,
      explicitCwd,
      defaultWorkingDirectory: settings.default_working_directory,
      dataDir: getDataDir(),
    });
    if (usedManagedAgentDir) {
      writeAgentMcpConfig(workingDirectory, engineType, mcpPath);
    }

    const session = await em.createSession(engineType, { model, workingDirectory });
    return versionNote ? { ...session, versionNote } : session;
  });

  ipcMain.handle('engine_destroy_session', async (_e, args) => {
    const { engineType, sessionId } = args as {
      engineType: EngineType;
      sessionId: string;
    };
    activeAbortControllers.delete(sessionId);
    await em.destroySession(engineType, sessionId);
  });

  ipcMain.handle('engine_list_sessions', async (_e, args) => {
    const { engineType } = (args ?? {}) as { engineType?: EngineType };
    if (engineType) {
      return em.listSessions(engineType);
    }
    return em.listAllSessions();
  });

  // ── Session updates ────────────────────────────────────────────────────

  ipcMain.handle('engine_update_session', async (_e, args) => {
    const { engineType, sessionId, updates } = args as {
      engineType: EngineType;
      sessionId: string;
      updates: { model?: string };
    };
    await em.updateSession(engineType, sessionId, updates);
  });

  // ── Messaging ───────────────────────────────────────────────────────────

  ipcMain.handle('engine_send_message', async (_e, args) => {
    const { engineType, sessionId, message } = args as {
      engineType: EngineType;
      sessionId: string;
      message: string;
    };

    const abortController = new AbortController();
    activeAbortControllers.set(sessionId, abortController);

    console.log(`[engine:ipc] send_message engine=${engineType} session=${sessionId}`);

    try {
      await em.sendMessage(
        engineType,
        sessionId,
        message,
        (event: ChatEngineEvent) => {
          // Forward every engine event to the renderer
          sendToMainWindow('ai:engine-stream', {
            sessionId,
            engineType,
            event,
          });
        },
        abortController.signal,
      );
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error(`[engine:ipc] send_message failed: ${errorMsg}`);

      sendToMainWindow('ai:engine-stream', {
        sessionId,
        engineType,
        event: { type: 'error', message: errorMsg } as ChatEngineEvent,
      });
      sendToMainWindow('ai:engine-stream', {
        sessionId,
        engineType,
        event: { type: 'done' } as ChatEngineEvent,
      });
    } finally {
      activeAbortControllers.delete(sessionId);
    }
  });

  // ── Edit / Retry ────────────────────────────────────────────────────────

  ipcMain.handle('engine_edit_message', async (_e, args) => {
    const { engineType, sessionId, messageIndex, newMessage } = args as {
      engineType: EngineType;
      sessionId: string;
      messageIndex: number;
      newMessage: string;
    };

    const abortController = new AbortController();
    activeAbortControllers.set(sessionId, abortController);

    console.log(`[engine:ipc] edit_message engine=${engineType} session=${sessionId} from=${messageIndex}`);

    // Prepare the engine (reset session state from this point)
    try {
      await em.prepareForEdit(engineType, sessionId, 0);
    } catch (err) {
      console.warn('[engine:ipc] prepareForEdit failed:', err);
    }

    try {
      await em.sendMessage(
        engineType,
        sessionId,
        newMessage,
        (event: ChatEngineEvent) => {
          sendToMainWindow('ai:engine-stream', {
            sessionId,
            engineType,
            event,
          });
        },
        abortController.signal,
      );
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error(`[engine:ipc] edit_message failed: ${errorMsg}`);

      sendToMainWindow('ai:engine-stream', {
        sessionId,
        engineType,
        event: { type: 'error', message: errorMsg } as ChatEngineEvent,
      });
      sendToMainWindow('ai:engine-stream', {
        sessionId,
        engineType,
        event: { type: 'done' } as ChatEngineEvent,
      });
    } finally {
      activeAbortControllers.delete(sessionId);
    }
  });

  ipcMain.handle('engine_retry_message', async (_e, args) => {
    const { engineType, sessionId, userMessage } = args as {
      engineType: EngineType;
      sessionId: string;
      userMessage: string;
    };

    const abortController = new AbortController();
    activeAbortControllers.set(sessionId, abortController);

    console.log(`[engine:ipc] retry_message engine=${engineType} session=${sessionId}`);

    // Reset engine session state before re-running the user message.
    try {
      await em.prepareForEdit(engineType, sessionId, 0);
    } catch (err) {
      console.warn('[engine:ipc] prepareForEdit failed:', err);
    }

    try {
      await em.sendMessage(
        engineType,
        sessionId,
        userMessage,
        (event: ChatEngineEvent) => {
          sendToMainWindow('ai:engine-stream', {
            sessionId,
            engineType,
            event,
          });
        },
        abortController.signal,
      );
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error(`[engine:ipc] retry_message failed: ${errorMsg}`);

      sendToMainWindow('ai:engine-stream', {
        sessionId,
        engineType,
        event: { type: 'error', message: errorMsg } as ChatEngineEvent,
      });
      sendToMainWindow('ai:engine-stream', {
        sessionId,
        engineType,
        event: { type: 'done' } as ChatEngineEvent,
      });
    } finally {
      activeAbortControllers.delete(sessionId);
    }
  });

  // ── Control ─────────────────────────────────────────────────────────────

  ipcMain.handle('engine_cancel_turn', async (_e, args) => {
    const { engineType, sessionId } = args as {
      engineType: EngineType;
      sessionId: string;
    };
    // Abort local controller
    const controller = activeAbortControllers.get(sessionId);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(sessionId);
    }
    // Also tell the engine
    await em.cancelTurn(engineType, sessionId);
  });

  ipcMain.handle('engine_respond_approval', async (_e, args) => {
    const { engineType, sessionId, approvalId, approved } = args as {
      engineType: EngineType;
      sessionId: string;
      approvalId: string;
      approved: boolean;
    };
    await em.respondToApproval(engineType, sessionId, approvalId, approved);
  });
}
