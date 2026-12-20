import type { AppState } from '../services/state.js';
import { MANUAL, type SessionOrigin, type SessionRecord } from '../services/session-record.js';

export const VAULT_NOT_NAMED_MESSAGE = 'Name the vault this entry is in.';
export const VAULT_NOT_OPEN_MESSAGE = 'This vault is not open. Unlock it and try again.';
export const ENTRY_NOT_IN_VAULT_MESSAGE = 'This entry is not in that vault.';

/** The slice of an open vault a manual session reads. */
export interface ManualVault {
  isUnlocked(): boolean;
  getEntryMeta(id: string): { name: string };
}

/** What the renderer says about where a session comes from. */
export interface ManualSource {
  /** The open vault the entry (or stored credential) is in, by its registry id. */
  readonly vaultId?: string | null;
  /** The entry the user opened it from; absent for a local shell or a quick connect. */
  readonly entryId?: string | null;
  /** Other entries it reads (a stored login, an RD Gateway); they must be in the named vault too. */
  readonly uses?: readonly (string | null | undefined)[];
}

/** A manual session's vault and entry, checked before anything connects. */
export interface ManualOpening<V extends ManualVault = ManualVault> {
  readonly origin: SessionOrigin;
  /** The named vault, to read the entry and its login from; null when the session uses no vault. */
  readonly vault: V | null;
  readonly entryName: string | null;
}

type OpeningState<V> = { readonly openVaults: { get(id: string): { kind: 'personal' | 'team'; vault: V; lockReason: unknown } | null } };

function openAndUnlocked<V extends { isUnlocked(): boolean }>(state: OpeningState<V>, vaultId: string): { kind: 'personal' | 'team'; vault: V } | null {
  const open = state.openVaults.get(vaultId);
  return open !== null && open.lockReason === null && open.vault.isUnlocked() ? open : null;
}

/** The open, unlocked vault a session was recorded against; null when it has none or that vault is not open. */
export function vaultOfSession<V extends { isUnlocked(): boolean }>(
  state: OpeningState<V> & { readonly mcpConnections: { get(id: string): SessionRecord | undefined } },
  sessionId: string,
): V | null {
  const recorded = state.mcpConnections.get(sessionId)?.origin.vault ?? null;
  if (recorded === null) return null;
  const open = openAndUnlocked(state, recorded.vaultId);
  return open !== null && open.kind === recorded.kind ? open.vault : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function holds(vault: ManualVault, id: string): { name: string } | null {
  try {
    return vault.getEntryMeta(id);
  } catch {
    return null;
  }
}

/**
 * Refuses a session whose named vault is not open and unlocked, or does not hold the named entry
 * and every entry it uses. A session that names no entry and uses none uses no vault.
 */
export function openingManualSession<V extends ManualVault>(state: OpeningState<V>, source: ManualSource): ManualOpening<V> {
  const vaultId = text(source.vaultId);
  const entryId = text(source.entryId);
  const uses = (source.uses ?? []).map(text).filter((id): id is string => id !== null);
  if (vaultId === null) {
    if (entryId !== null || uses.length > 0) throw new Error(VAULT_NOT_NAMED_MESSAGE);
    return { origin: { vault: null, entryId: null, openedBy: MANUAL }, vault: null, entryName: null };
  }
  const open = openAndUnlocked(state, vaultId);
  if (open === null) throw new Error(VAULT_NOT_OPEN_MESSAGE);
  const entry = entryId === null ? null : holds(open.vault, entryId);
  if ((entryId !== null && entry === null) || uses.some((id) => holds(open.vault, id) === null)) {
    throw new Error(ENTRY_NOT_IN_VAULT_MESSAGE);
  }
  return {
    origin: { vault: { kind: open.kind, vaultId }, entryId, openedBy: MANUAL },
    vault: open.vault,
    entryName: entry?.name ?? null,
  };
}

export interface ManualSession {
  readonly sessionId: string;
  readonly connectionType: string;
  readonly host: string | null;
  readonly port: number | null;
  /** The name when the session has no entry. */
  readonly fallbackName: string;
  readonly gatewayId?: string;
}

/** Records a session the user opened from the app's screens. */
export function registerManualSession(state: Pick<AppState, 'mcpConnections'>, opening: ManualOpening, session: ManualSession): SessionRecord {
  const record: SessionRecord = {
    session_id: session.sessionId,
    name: opening.entryName ?? session.fallbackName,
    connection_type: session.connectionType,
    host: session.host,
    port: session.port,
    status: 'connected',
    created_at: Date.now(),
    ...(session.gatewayId ? { gateway_id: session.gatewayId } : {}),
    origin: opening.origin,
  };
  state.mcpConnections.register(record);
  return record;
}
