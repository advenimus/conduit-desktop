/**
 * The open-session list behind connection_list: live sessions from the session record, then the
 * vault's saved entries that are not open.
 */

import type { AppState } from '../services/state.js';
import type { SessionRecord } from '../services/session-record.js';
import { isHiddenEntry } from '../services/knowledge/kb-model.js';
import type { AgentIdentity, SessionOwner } from './session-claims.js';
import { ownerOf, pruneClosedSessions } from './agent-sessions.js';

export interface ListedConnection {
  id: string;
  entry_id: string | null;
  name: string;
  connection_type: string;
  host: string | null;
  port: number | null;
  status: string;
  owner?: SessionOwner;
}

/** Web sessions are listed from the web manager; command runs are not listed. */
const LISTED_SEPARATELY: ReadonlySet<string> = new Set(['web', 'command']);

function isLive(state: AppState, c: SessionRecord): boolean {
  switch (c.connection_type) {
    case 'rdp': return !!state.rdpManager.get(c.session_id)?.isConnected();
    case 'vnc': return !!state.vncManager.get(c.session_id)?.isConnected;
    case 'web': return state.webManager.listSessions().some((s) => s.id === c.session_id);
    case 'command': return true;
    default: return state.terminalManager.isConnected(c.session_id);
  }
}

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

function portOf(url: string): number | null {
  try {
    const u = new URL(url);
    return u.port ? parseInt(u.port, 10) : (u.protocol === 'https:' ? 443 : 80);
  } catch {
    return null;
  }
}

export function listConnections(state: AppState, agent: AgentIdentity | null): ListedConnection[] {
  pruneClosedSessions(state);
  const vaultEntries = state.getActiveVault().isUnlocked() ? state.getActiveVault().listEntries() : [];
  const entryIds = new Set(vaultEntries.map((e) => e.id));
  // An entry of another vault, or one deleted since, is not an entry of the open vault.
  const entryOf = (c: SessionRecord | undefined): string | null => {
    const id = c?.origin.entryId ?? null;
    return id && entryIds.has(id) ? id : null;
  };

  for (const c of [...state.mcpConnections.values()]) {
    if (!isLive(state, c)) state.mcpConnections.delete(c.session_id);
  }

  const connections: ListedConnection[] = [...state.mcpConnections.values()]
    .filter((c) => !LISTED_SEPARATELY.has(c.connection_type))
    .map((c) => ({
      id: c.session_id,
      entry_id: entryOf(c),
      name: c.name,
      connection_type: c.connection_type,
      host: c.host,
      port: c.port,
      status: c.status,
      owner: ownerOf(state, c.session_id, agent),
    }));

  for (const ws of state.webManager.listSessions()) {
    if (ws.state !== 'connected') continue;
    connections.push({
      id: ws.id,
      entry_id: entryOf(state.mcpConnections.get(ws.id)),
      name: ws.title || ws.url,
      connection_type: 'web',
      host: hostOf(ws.url),
      port: portOf(ws.url),
      status: 'connected',
      owner: ownerOf(state, ws.id, agent),
    });
  }

  const openEntries = new Set(connections.map((c) => c.entry_id).filter((id): id is string => id !== null));
  for (const e of vaultEntries) {
    if (e.entry_type === 'credential' || isHiddenEntry(e) || openEntries.has(e.id)) continue;
    connections.push({
      id: e.id,
      entry_id: e.id,
      name: e.name,
      connection_type: e.entry_type,
      host: e.host ?? null,
      port: e.port ?? null,
      status: 'disconnected',
    });
  }

  return connections;
}
