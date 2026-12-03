/** The app's own answers to what the action logger asks about a request. */

import { randomUUID } from 'node:crypto';
import { writeAction } from '../services/action-log/action-sink.js';
import type { RecordAsset } from '../services/action-log/action-record.js';
import type { SessionRecord } from '../services/session-record.js';
import type { ActionLogging, LoggedRequest } from './action-logging.js';
import { callerOf, conduitNameOf, externalAgentsRefusal, type ExternalAgentsDeps } from './external-agents.js';
import { parseAgentIdentity } from './agent-requests.js';
import { requestClass } from './request-classes.js';
import { requestTarget } from './request-detail.js';
import { scrubberFor } from './secret-guard.js';
import type { RequestVault } from './request-vault.js';

export type ActionLoggingState = {
  readonly authService?: { getAuthState(): { user: { id: string } | null } } | null;
  readonly mcpConnections: { get(sessionId: string): SessionRecord | undefined };
};

function entryName(reached: RequestVault | null, entryId: string): string | null {
  try {
    return (reached?.unlocked() as { getEntryMeta(id: string): { name: string } } | null)?.getEntryMeta(entryId).name || null;
  } catch {
    return null;
  }
}

function assetOf(state: ActionLoggingState, reached: RequestVault | null, request: LoggedRequest): RecordAsset | null {
  const target = requestTarget(request.type, request.payload ?? {});
  if (target === null) return null;
  if (target.kind === 'entry') return { id: target.id, name: entryName(reached, target.id), session_id: null };
  const session = state.mcpConnections.get(target.id);
  return { id: session?.origin.entryId ?? null, name: session?.name ?? null, session_id: target.id };
}

function isOwnSession(state: ActionLoggingState, request: LoggedRequest, sessionId: string): boolean {
  const agent = parseAgentIdentity(request.agent);
  const openedBy = state.mcpConnections.get(sessionId)?.origin.openedBy;
  return !!agent && openedBy?.kind === 'external_agent' && openedBy.agent?.id === agent.id;
}

/** `reached` is the vault the request reaches; null when the request was refused for the vault it named. */
export function actionLoggingFor(
  state: ActionLoggingState,
  externalAgents: ExternalAgentsDeps,
  reached: RequestVault | null,
): ActionLogging {
  return {
    now: Date.now,
    newId: randomUUID,
    callerOf: (request) => callerOf(request, externalAgents),
    conduitNameOf: (request) => conduitNameOf(request, externalAgents),
    admitted: (caller) => externalAgentsRefusal(caller, externalAgents) === null,
    userId: () => state.authService?.getAuthState().user?.id ?? null,
    vault: () => reached?.record() ?? null,
    classOf: (request) => requestClass(request, { isOwnSession: (id) => isOwnSession(state, request, id) }),
    asset: (request) => assetOf(state, reached, request),
    scrub: () => scrubberFor(reached?.reached().map((r) => r.vault) ?? []),
    write: writeAction,
  };
}
