/**
 * The session record for the renderer: every live session, the vault and entry it was opened from,
 * who opened it and whether the user took it over. Read on request and pushed after every change.
 * Take over and Hand back of an agent's session, and closing a session no tab shows, are asked for here.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { SessionOpener, SessionRegistry, SessionVault } from '../services/session-record.js';
import type { SessionDrivers } from '../services/session-drivers.js';
import { agentDisplayName } from '../ipc-server/agent-names.js';
import { chatTitleNow } from '../services/chats/chat-title-now.js';

export const OPEN_SESSIONS_CHANGED_EVENT = 'open-sessions:changed';

/** An external agent is shown by the name it gives itself; its connection id and process stay in main. */
export type OpenSessionOpener =
  | { readonly kind: 'manual' }
  | { readonly kind: 'external_agent'; readonly name: string | null }
  /** The chat that owns the session, by its id and its name when it opened the session. */
  | { readonly kind: 'chat'; readonly chatId: string; readonly name: string };

function openerOf(openedBy: SessionOpener): OpenSessionOpener {
  if (openedBy.kind === 'manual') return { kind: 'manual' };
  if (openedBy.kind === 'chat') return { kind: 'chat', chatId: openedBy.chat.id, name: chatTitleNow(openedBy.chat.id, openedBy.chat.name) };
  return { kind: 'external_agent', name: openedBy.agent?.client?.trim() ? agentDisplayName(openedBy.agent) : null };
}

export interface OpenSessionSummary {
  readonly sessionId: string;
  readonly name: string;
  readonly connectionType: string;
  readonly vault: SessionVault | null;
  readonly entryId: string | null;
  readonly openedBy: OpenSessionOpener;
  /** The user took this agent's session over; its agent waits until Hand back. */
  readonly takenOver: boolean;
}

export function listOpenSessions(registry: SessionRegistry, drivers: SessionDrivers): OpenSessionSummary[] {
  return [...registry.values()].map((r) => ({
    sessionId: r.session_id,
    name: r.name,
    connectionType: r.connection_type,
    vault: r.origin.vault,
    entryId: r.origin.entryId,
    openedBy: openerOf(r.origin.openedBy),
    takenOver: drivers.isTakenOver(r.session_id),
  }));
}

export function pushOpenSessions(
  registry: SessionRegistry,
  drivers: SessionDrivers,
  send: (channel: string, payload: OpenSessionSummary[]) => void,
): void {
  const push = () => send(OPEN_SESSIONS_CHANGED_EVENT, listOpenSessions(registry, drivers));
  registry.onChange(push);
  drivers.onChange(push);
}

/** The sessions the user opened themselves; a chat's or an outside agent's are not in it. */
export function sessionsOpenedByUser(registry: Pick<SessionRegistry, 'values'>): string[] {
  return [...registry.values()].filter((r) => r.origin.openedBy.kind === 'manual').map((r) => r.session_id);
}

function sessionIdOf(args: unknown): string {
  const id = (args as { sessionId?: unknown } | null)?.sessionId;
  if (typeof id !== 'string' || id.length === 0) throw new Error('No session was named.');
  return id;
}

const TAKEN_OVER_NOTE = 'The user took over this session. Do not act in it until they hand it back';

/** Gives the user an agent's session; what still waited for an answer to act in it is denied. */
export function takeOverSession(state: Pick<AppState, 'sessionDrivers' | 'approvalQueue'>, sessionId: string): boolean {
  const taken = state.sessionDrivers.takeOver(sessionId);
  if (taken) state.approvalQueue.denyForSession(sessionId, TAKEN_OVER_NOTE);
  return taken;
}

export function registerOpenSessionHandlers(): void {
  const state = AppState.getInstance();
  pushOpenSessions(state.mcpConnections, state.sessionDrivers, (channel, payload) => {
    const win = state.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  });
  ipcMain.handle('open_sessions_list', () => listOpenSessions(state.mcpConnections, state.sessionDrivers));
  ipcMain.handle('session_take_over', (_e, args: unknown) => takeOverSession(state, sessionIdOf(args)));
  ipcMain.handle('session_hand_back', (_e, args: unknown) => state.sessionDrivers.handBack(sessionIdOf(args)));
  // Closes a live session by id, whether or not a tab shows it (an agent's session may have none).
  ipcMain.handle('open_session_close', async (_e, args: unknown) => {
    const id = sessionIdOf(args);
    if (state.mcpConnections.get(id) === undefined) return;
    await state.closeSessions([id]);
  });
  // Tools, Close my sessions: only what the user opened; the sessions of chats and outside agents stay.
  ipcMain.handle('sessions_close_mine', async () => {
    const ids = sessionsOpenedByUser(state.mcpConnections);
    await state.closeSessions(ids);
    return { closed: ids.length };
  });
}
