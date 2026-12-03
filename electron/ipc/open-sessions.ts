/**
 * The session record for the renderer, read only: every live session, the vault and entry it was
 * opened from, and who opened it. Read on request and pushed after every change.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { SessionRegistry, SessionVault } from '../services/session-record.js';
import { agentDisplayName } from '../ipc-server/agent-names.js';

export const OPEN_SESSIONS_CHANGED_EVENT = 'open-sessions:changed';

/** An external agent is shown by the name it gives itself; its connection id and process stay in main. */
export type OpenSessionOpener =
  | { readonly kind: 'manual' }
  | { readonly kind: 'external_agent'; readonly name: string | null };

export interface OpenSessionSummary {
  readonly sessionId: string;
  readonly name: string;
  readonly connectionType: string;
  readonly vault: SessionVault | null;
  readonly entryId: string | null;
  readonly openedBy: OpenSessionOpener;
}

export function listOpenSessions(registry: SessionRegistry): OpenSessionSummary[] {
  return [...registry.values()].map((r) => ({
    sessionId: r.session_id,
    name: r.name,
    connectionType: r.connection_type,
    vault: r.origin.vault,
    entryId: r.origin.entryId,
    openedBy: r.origin.openedBy.kind === 'manual'
      ? { kind: 'manual' }
      : { kind: 'external_agent', name: r.origin.openedBy.agent?.client?.trim() ? agentDisplayName(r.origin.openedBy.agent) : null },
  }));
}

export function pushOpenSessions(registry: SessionRegistry, send: (channel: string, payload: OpenSessionSummary[]) => void): void {
  registry.onChange(() => send(OPEN_SESSIONS_CHANGED_EVENT, listOpenSessions(registry)));
}

export function registerOpenSessionHandlers(): void {
  const state = AppState.getInstance();
  pushOpenSessions(state.mcpConnections, (channel, payload) => {
    const win = state.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  });
  ipcMain.handle('open_sessions_list', () => listOpenSessions(state.mcpConnections));
}
