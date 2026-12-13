/**
 * Audit logging for team vault operations: `logAudit` fires and forgets (errors are logged),
 * `recordAudit` is awaited where the server's answer decides what happens next.
 *
 * Skips silently for personal vaults and events of no open team vault (no team).
 */

import type { AppState } from './state.js';

export interface AuditEvent {
  action: string;
  targetType?: string;
  targetId?: string;
  targetName?: string;
  details?: Record<string, unknown>;
  /** The team vault the event happened in. */
  teamVaultId?: string;
  /** The team, for team-level events (invitations); else the team of the open team vault named. */
  teamId?: string;
}

export function logAudit(state: Pick<AppState, 'teamService' | 'teamVaultManager'>, event: AuditEvent): void {
  recordAudit(state, event).catch((err: unknown) => {
    console.warn('[audit] Failed to log event:', event.action, err);
  });
}

/** Writes the event to its team's audit log; resolves at once with no team, rejects when the server refuses or cannot be reached. */
export async function recordAudit(state: Pick<AppState, 'teamService' | 'teamVaultManager'>, event: AuditEvent): Promise<void> {
  const teamVaultId = event.teamVaultId ?? null;
  const teamId = event.teamId ?? (teamVaultId === null ? null : state.teamVaultManager.teamIdOf(teamVaultId));

  if (!teamId) return; // personal vault — skip

  await state.teamService.recordAuditEvent({
    teamId,
    teamVaultId: teamVaultId ?? undefined,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    targetName: event.targetName,
    details: event.details,
  });
}
