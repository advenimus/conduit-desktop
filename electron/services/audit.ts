/**
 * Fire-and-forget audit logging for team vault operations.
 *
 * Skips silently for personal vaults and events of no open team vault (no team).
 * Never awaits — errors are logged to console.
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
  const teamVaultId = event.teamVaultId ?? null;
  const teamId = event.teamId ?? (teamVaultId === null ? null : state.teamVaultManager.teamIdOf(teamVaultId));

  if (!teamId) return; // personal vault — skip

  state.teamService.recordAuditEvent({
    teamId,
    teamVaultId: teamVaultId ?? undefined,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    targetName: event.targetName,
    details: event.details,
  }).catch((err: unknown) => {
    console.warn('[audit] Failed to log event:', event.action, err);
  });
}
