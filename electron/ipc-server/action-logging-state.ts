/** The app's own answers to what the action logger asks about a request. */

import { randomUUID } from 'node:crypto';
import { questionVaultOf, type QuestionVaultSource } from '../services/question-vault.js';
import { writeAction } from '../services/action-log/action-sink.js';
import type { RecordAsset, RecordVault } from '../services/action-log/action-record.js';
import type { SessionRecord } from '../services/session-record.js';
import type { ActionLogging, LoggedRequest } from './action-logging.js';
import { callerOf, externalAgentsRefusal, type ExternalAgentsDeps } from './external-agents.js';
import { parseAgentIdentity } from './agent-requests.js';
import { requestClass } from './request-classes.js';
import { requestTarget } from './request-detail.js';
import { vaultScrubber } from './secret-guard.js';

export type ActionLoggingState = QuestionVaultSource & {
  readonly authService?: { getAuthState(): { user: { id: string } | null } } | null;
  readonly mcpConnections: { get(sessionId: string): SessionRecord | undefined };
  getActiveVault(): unknown;
};

/** Today's open vault as a record names it. */
export function recordVaultOf(state: ActionLoggingState): RecordVault | null {
  const vault = questionVaultOf(state);
  if (!vault) return null;
  const kind = state.teamVaultManager.getActiveVaultId() === vault.id ? 'team' : 'personal';
  return { id: vault.id, name: vault.name, kind };
}

function entryName(state: ActionLoggingState, entryId: string): string | null {
  try {
    return (state.getActiveVault() as { getEntryMeta(id: string): { name: string } }).getEntryMeta(entryId).name || null;
  } catch {
    return null;
  }
}

function assetOf(state: ActionLoggingState, request: LoggedRequest): RecordAsset | null {
  const target = requestTarget(request.type, request.payload ?? {});
  if (target === null) return null;
  if (target.kind === 'entry') return { id: target.id, name: entryName(state, target.id), session_id: null };
  const session = state.mcpConnections.get(target.id);
  return { id: session?.origin.entryId ?? null, name: session?.name ?? null, session_id: target.id };
}

function isOwnSession(state: ActionLoggingState, request: LoggedRequest, sessionId: string): boolean {
  const agent = parseAgentIdentity(request.agent);
  const openedBy = state.mcpConnections.get(sessionId)?.origin.openedBy;
  return !!agent && openedBy?.kind === 'external_agent' && openedBy.agent?.id === agent.id;
}

export function actionLoggingFor(state: ActionLoggingState, externalAgents: ExternalAgentsDeps): ActionLogging {
  return {
    now: Date.now,
    newId: randomUUID,
    callerOf: (request) => callerOf(request, externalAgents),
    admitted: (caller) => externalAgentsRefusal(caller, externalAgents) === null,
    userId: () => state.authService?.getAuthState().user?.id ?? null,
    vault: () => recordVaultOf(state),
    classOf: (request) => requestClass(request, { isOwnSession: (id) => isOwnSession(state, request, id) }),
    asset: (request) => assetOf(state, request),
    scrub: () => vaultScrubber(state),
    write: writeAction,
  };
}
