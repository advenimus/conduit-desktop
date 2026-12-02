import type { AppState } from '../services/state.js';
import { MANUAL, originOf, type SessionRecord } from '../services/session-record.js';

export interface ManualSession {
  readonly sessionId: string;
  readonly connectionType: string;
  readonly host: string | null;
  readonly port: number | null;
  /** The entry the user opened it from; null for a local shell or a quick connect. */
  readonly entryId: string | null;
  /** The name when there is no entry, or the entry is not in the open vault. */
  readonly fallbackName: string;
  readonly gatewayId?: string;
}

type ManualState = Pick<AppState, 'mcpConnections' | 'currentVaultPath' | 'vault' | 'teamVaultManager' | 'getActiveVault'>;

function entryName(state: ManualState, entryId: string | null): string | null {
  if (!entryId) return null;
  try {
    const vault = state.getActiveVault();
    if (!vault.isUnlocked()) return null;
    return vault.listEntries().find((e) => e.id === entryId)?.name ?? null;
  } catch {
    return null;
  }
}

/** Records a session the user opened from the app's screens. */
export function registerManualSession(state: ManualState, session: ManualSession): SessionRecord {
  const record: SessionRecord = {
    session_id: session.sessionId,
    name: entryName(state, session.entryId) ?? session.fallbackName,
    connection_type: session.connectionType,
    host: session.host,
    port: session.port,
    status: 'connected',
    created_at: Date.now(),
    ...(session.gatewayId ? { gateway_id: session.gatewayId } : {}),
    origin: originOf(state, session.entryId, MANUAL),
  };
  state.mcpConnections.register(record);
  return record;
}
