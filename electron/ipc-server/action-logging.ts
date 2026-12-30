/**
 * Every request on the socket writes one action record, whatever stops it: the "Allow external
 * agents" switch, the plan, the approval mode, the user, the handler, or a throw. The request is
 * read before it runs; the record is written before the answer goes back.
 */

import type { ToolClass } from '../services/ai/tool-classes.js';
import { collectApprovals } from '../services/action-log/action-context.js';
import { buildActionRecord, type ActionFacts, type ActionRecord, type NotedChat, type RecordAsset, type RecordVault } from '../services/action-log/action-record.js';
import { redactChatName, redactSummary, type Scrub } from '../services/action-log/action-redaction.js';
import type { Caller } from '../services/request-caller.js';
import { agentDisplayName } from './agent-names.js';
import { parseAgentIdentity } from './agent-requests.js';
import type { IpcResponse } from './ipc-response.js';
import { requestSummary } from './request-detail.js';

export interface LoggedRequest {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
  readonly agent?: unknown;
  readonly token?: unknown;
}

export interface ActionLogging {
  readonly now: () => number;
  readonly newId: () => string;
  readonly callerOf: (request: LoggedRequest) => Caller;
  /** The name Conduit gave the caller when it started it (a terminal chat), or null. */
  readonly conduitNameOf: (request: LoggedRequest) => string | null;
  /** False when the "Allow external agents" switch refuses the request: its record reads nothing from the vault. */
  readonly admitted: (caller: Caller) => boolean;
  readonly userId: () => string | null;
  readonly vault: () => RecordVault | null;
  readonly classOf: (request: LoggedRequest) => ToolClass | null;
  readonly asset: (request: LoggedRequest) => RecordAsset | null;
  /** Scrubs vault secret values out of text; null when no open vault can. */
  readonly scrub: () => Scrub | null;
  readonly write: (record: ActionRecord) => void;
}

/** The MCP process asking for the plan it runs under: not an agent action. */
const UNLOGGED = new Set(['GetTierInfo']);

function read<T>(what: string, fn: () => T): T | null {
  try {
    return fn();
  } catch (err) {
    console.warn(`[action-log] could not read the ${what} of a request`, { name: err instanceof Error ? err.name : 'Error' });
    return null;
  }
}

type Before = Omit<ActionFacts, 'durationMs' | 'approvals' | 'outcome'> & {
  /** False when nothing may be read from the vault for this request. */
  readonly admitted: boolean;
};

function factsBefore(request: LoggedRequest, logging: ActionLogging): Before {
  const payload = request.payload ?? {};
  const agent = parseAgentIdentity(request.agent);
  const caller = logging.callerOf(request);
  const admitted = logging.admitted(caller);
  const scrub = admitted ? read('scrubber', logging.scrub) : null;
  return {
    admitted,
    id: logging.newId(),
    at: logging.now(),
    userId: read('account', logging.userId),
    caller,
    agentName: logging.conduitNameOf(request) ?? (agent?.client ? agentDisplayName(agent) : null),
    requestType: request.type,
    toolClass: read('tool class', () => logging.classOf(request)),
    vault: read('vault', logging.vault),
    asset: admitted ? read('asset', () => logging.asset(request)) : null,
    summary: read('text', () => redactSummary(request.type, requestSummary(request.type, payload), scrub)),
  };
}

function write(logging: ActionLogging, record: ActionRecord): void {
  try {
    logging.write(record);
  } catch (err) {
    console.warn('[action-log] could not write an action record', { name: err instanceof Error ? err.name : 'Error' });
  }
}

export async function logRequest(
  request: LoggedRequest,
  logging: ActionLogging,
  run: () => Promise<IpcResponse>,
): Promise<IpcResponse> {
  if (UNLOGGED.has(request.type)) return run();
  const { admitted, ...before } = factsBefore(request, logging);
  const { notes, chat, result } = collectApprovals(run);
  const scrubbed = (noted: NotedChat | null): NotedChat | null =>
    noted && { ...noted, name: admitted && noted.name !== null ? redactChatName(noted.name, logging.scrub) : null };
  const finish = (outcome: ActionFacts['outcome']) =>
    write(logging, buildActionRecord({ ...before, durationMs: logging.now() - before.at, approvals: notes, chat: scrubbed(chat()), outcome }));
  try {
    const response = await result;
    finish(response);
    return response;
  } catch (err) {
    finish('threw');
    throw err;
  }
}
