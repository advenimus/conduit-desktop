/**
 * The open-session list behind connection_list: live sessions from the session record, each with
 * the vault it was opened from, then the saved assets of every open vault the list reaches that
 * are not open.
 */

import type { AppState } from '../services/state.js';
import type { SessionRecord } from '../services/session-record.js';
import { isHiddenEntry } from '../services/knowledge/kb-model.js';
import { sameVault } from '../services/vault-lock-scope.js';
import type { ConduitVault } from '../services/vault/vault.js';
import type { AgentIdentity, SessionOwner } from './session-claims.js';
import { ownerOf, pruneClosedSessions } from './agent-sessions.js';
import type { RequestVault, VaultLabel } from './request-vault.js';
import { sessionVaultField } from './session-vault.js';

export interface ListedConnection {
  id: string;
  /** The entry the session was opened from, while its vault holds it; null for a session of no entry. */
  entry_id: string | null;
  name: string;
  connection_type: string;
  host: string | null;
  port: number | null;
  status: string;
  owner?: SessionOwner;
  vault?: VaultLabel;
}

export interface ConnectionListing {
  connections: ListedConnection[];
  /** Open vaults whose saved assets were not read because they are locked. */
  skipped_vaults: { id: string; name: string; reason: string }[];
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

type Entry = ReturnType<ConduitVault['listEntries']>[number];

/** One vault the list read: its saved entries, and how sessions of it are recognised. */
interface ReadVault {
  readonly label: VaultLabel | null;
  readonly entries: readonly Entry[];
  readonly ids: ReadonlySet<string>;
}

/** The saved entries of every vault the list reaches. The vault in front (no registry yet) has no label. */
function readVaults(reached: RequestVault<ConduitVault>): ReadVault[] {
  return reached.reached().map(({ vault, label }) => {
    const entries = vault.listEntries();
    return { label, entries, ids: new Set(entries.map((e) => e.id)) };
  });
}

/** The vault a session's entry is read from: the one it was opened from, or the vault in front before the registry. */
function vaultOfRecord(vaults: readonly ReadVault[], c: SessionRecord): ReadVault | null {
  const opened = c.origin.vault;
  return vaults.find((v) => (v.label === null ? true : opened !== null && sameVault(opened, { kind: opened.kind, vaultId: v.label.id }))) ?? null;
}

export function listConnections(
  state: AppState,
  agent: AgentIdentity | null,
  reached: RequestVault<ConduitVault>,
  onlyNamed: boolean,
): ConnectionListing {
  pruneClosedSessions(state);
  const vaults = readVaults(reached);
  // An entry deleted since, or one of a vault the list did not read, is not an entry it can name.
  const entryOf = (c: SessionRecord | undefined): string | null => {
    const id = c?.origin.entryId ?? null;
    return id !== null && c !== undefined && vaultOfRecord(vaults, c)?.ids.has(id) ? id : null;
  };
  const named = reached.ref();
  const listed = (c: SessionRecord | undefined): boolean => !onlyNamed || (c !== undefined && sameVault(c.origin.vault, named));

  for (const c of [...state.mcpConnections.values()]) {
    if (!isLive(state, c)) state.mcpConnections.delete(c.session_id);
  }

  const connections: ListedConnection[] = [...state.mcpConnections.values()]
    .filter((c) => !LISTED_SEPARATELY.has(c.connection_type) && listed(c))
    .map((c) => ({
      id: c.session_id,
      entry_id: entryOf(c),
      name: c.name,
      connection_type: c.connection_type,
      host: c.host,
      port: c.port,
      status: c.status,
      owner: ownerOf(state, c.session_id, agent),
      ...sessionVaultField(state, c.origin.vault),
    }));

  for (const ws of state.webManager.listSessions()) {
    const c = state.mcpConnections.get(ws.id);
    if (ws.state !== 'connected' || !listed(c)) continue;
    connections.push({
      id: ws.id,
      entry_id: entryOf(c),
      name: ws.title || ws.url,
      connection_type: 'web',
      host: hostOf(ws.url),
      port: portOf(ws.url),
      status: 'connected',
      owner: ownerOf(state, ws.id, agent),
      ...(c ? sessionVaultField(state, c.origin.vault) : {}),
    });
  }

  const open = connections.filter((c) => c.entry_id !== null).map((c) => `${c.vault?.id ?? ''}\n${c.entry_id}`);
  for (const { label, entries } of vaults) {
    for (const e of entries) {
      if (e.entry_type === 'credential' || isHiddenEntry(e) || open.includes(`${label?.id ?? ''}\n${e.id}`)) continue;
      connections.push({
        id: e.id,
        entry_id: e.id,
        name: e.name,
        connection_type: e.entry_type,
        host: e.host ?? null,
        port: e.port ?? null,
        status: 'disconnected',
        ...(label ? { vault: label } : {}),
      });
    }
  }

  return { connections, skipped_vaults: reached.skipped() };
}
