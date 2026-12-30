/**
 * Shared session-creation helpers for MCP connection tools.
 *
 * Both `connection_open` (manual host/port/credential params) and
 * `connection_open_entry` (open a saved vault entry by id) resolve their
 * parameters differently, but the actual session lifecycle — create via the
 * protocol manager, connect, register in the MCP connection
 * registry, and notify the renderer to spawn a tab — is identical. These
 * helpers own that shared lifecycle so the two handlers stay in lock-step.
 */

import { randomUUID } from 'node:crypto';
import { AppState } from '../services/state.js';
import { SESSION_CLOSED_EVENT } from '../services/session-closed-event.js';
import type { SshAuth } from '../services/ssh/client.js';
import type { SessionOrigin } from '../services/session-record.js';
import { mustStillBeWanted } from '../services/request-caller.js';
import { refuseIfLocked } from '../services/vault-lock-scope.js';
import { AGENT_TAB_EVENT, agentTabEvent } from './agent-tab-event.js';
import type { RdpEngineConfig } from '../services/rdp/engine.js';
import { ensureFreeRdpReady } from '../services/rdp/engines/factory.js';
import type { IdentityCheck } from '../services/host-trust/host-trust.js';

// Pure RDP-entry → engine-config translation lives in its own electron-free
// module so it can be unit-tested in isolation; re-exported here for callers.
export { buildRdpEngineConfigFromEntry } from './rdp-entry-config.js';

export interface OpenedSession {
  session_id: string;
  connection_type: 'ssh' | 'rdp' | 'vnc';
  host: string;
  port: number;
  status: string;
  width?: number;
  height?: number;
}

/** Notify the renderer to create a tab for an MCP-created session; a chat's session names its chat, whose tab holds it. */
function notifyRendererTab(
  sessionId: string,
  type: 'ssh' | 'rdp' | 'vnc',
  title: string,
  host: string,
  port: number,
  origin: SessionOrigin,
): void {
  const mainWindow = AppState.getInstance().getMainWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(AGENT_TAB_EVENT, agentTabEvent({ sessionId, type, title, host, port }, origin));
  }
}

/** The agent closed a session the window may hold a tab for; the window drops the tab. */
export function notifyRendererTabClosed(sessionId: string): void {
  const mainWindow = AppState.getInstance().getMainWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(SESSION_CLOSED_EVENT, { sessionId });
  }
}

/** Register a freshly-opened session so MCP/AI tools can see it via connection_list. */
function registerMcpConnection(
  state: AppState,
  sessionId: string,
  connectionType: 'ssh' | 'rdp' | 'vnc',
  name: string,
  host: string,
  port: number,
  origin: SessionOrigin,
  gatewayId?: string,
): void {
  state.mcpConnections.register({
    session_id: sessionId,
    name,
    connection_type: connectionType,
    host,
    port,
    status: 'connected',
    created_at: Date.now(),
    ...(gatewayId ? { gateway_id: gatewayId } : {}),
    origin,
  });
}

/**
 * The end of a connect. Until `record` puts the session on record nothing else can close it, so it is closed
 * here when its vault locked or its caller left meanwhile; `record` runs in the turn of the last check.
 */
async function keepUnlessLeft(state: AppState, vault: SessionOrigin['vault'], close: () => void | Promise<void>, record: () => void): Promise<void> {
  const closed = async () => {
    try {
      await close();
    } catch (err) {
      console.warn('[ipc-server] a connection nobody waits for could not be closed', { name: err instanceof Error ? err.name : 'Error' });
    }
  };
  await refuseIfLocked(state, vault, closed);
  try {
    mustStillBeWanted();
  } catch (err) {
    await closed();
    throw err;
  }
  record();
}

/** Open an SSH terminal session and wire it into the MCP registry + UI. */
export async function openSshSession(
  state: AppState,
  opts: { host: string; port: number; auth: SshAuth; name: string; origin: SessionOrigin; checkIdentity: IdentityCheck },
): Promise<OpenedSession> {
  const sessionId = await state.terminalManager.createSshSession({
    host: opts.host,
    port: opts.port,
    auth: opts.auth,
    checkIdentity: opts.checkIdentity,
  });
  await keepUnlessLeft(state, opts.origin.vault, () => state.terminalManager.close(sessionId), () => {
    state.terminalManager.startReading(sessionId);
    registerMcpConnection(state, sessionId, 'ssh', opts.name, opts.host, opts.port, opts.origin);
    notifyRendererTab(sessionId, 'ssh', opts.name, opts.host, opts.port, opts.origin);
  });

  return {
    session_id: sessionId,
    connection_type: 'ssh',
    host: opts.host,
    port: opts.port,
    status: 'connected',
  };
}

/** Open an RDP session from a fully-built engine config and wire it into the MCP registry + UI. */
export async function openRdpSession(
  state: AppState,
  opts: { config: RdpEngineConfig; name: string; origin: SessionOrigin; gatewayId?: string; checkIdentity: IdentityCheck },
): Promise<OpenedSession> {
  // Ensure FreeRDP helper binary is available (auto-builds if missing)
  await ensureFreeRdpReady();
  mustStillBeWanted();

  const sessionId = randomUUID();
  const session = state.rdpManager.create(sessionId, { ...opts.config, checkIdentity: opts.checkIdentity });
  try {
    await session.connect();
  } catch (err) {
    await state.rdpManager.remove(sessionId);
    throw err;
  }

  const { host, port } = opts.config;
  await keepUnlessLeft(state, opts.origin.vault, () => state.rdpManager.remove(sessionId), () => {
    registerMcpConnection(state, sessionId, 'rdp', opts.name, host, port, opts.origin, opts.gatewayId);
    notifyRendererTab(sessionId, 'rdp', opts.name, host, port, opts.origin);
  });

  const dims = session.getDimensions();
  return {
    session_id: sessionId,
    connection_type: 'rdp',
    host,
    port,
    status: 'connected',
    width: dims.width,
    height: dims.height,
  };
}

/** Open a VNC session and wire it into the MCP registry + UI. */
export async function openVncSession(
  state: AppState,
  opts: { host: string; port: number; password?: string; username?: string; name: string; origin: SessionOrigin },
): Promise<OpenedSession> {
  const sessionId = randomUUID();
  await state.vncManager.create(sessionId, {
    host: opts.host,
    port: opts.port,
    password: opts.password,
    username: opts.username,
  });
  await state.vncManager.connect(sessionId);
  await keepUnlessLeft(state, opts.origin.vault, () => state.vncManager.disconnect(sessionId), () => {
    registerMcpConnection(state, sessionId, 'vnc', opts.name, opts.host, opts.port, opts.origin);
    notifyRendererTab(sessionId, 'vnc', opts.name, opts.host, opts.port, opts.origin);
  });

  const dims = state.vncManager.getOrThrow(sessionId).getDimensions();
  return {
    session_id: sessionId,
    connection_type: 'vnc',
    host: opts.host,
    port: opts.port,
    status: 'connected',
    width: dims.width,
    height: dims.height,
  };
}

