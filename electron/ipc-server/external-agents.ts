/**
 * The "Allow external agents" switch. While it is off, a request is let through only when it
 * carries the session token of an agent Conduit started itself; everything else is an external
 * agent and is refused before any tool runs. Nothing tells outside programs apart.
 */

import { errorResponse, type IpcResponse } from './ipc-response.js';
import type { Caller } from '../services/request-caller.js';

export const EXTERNAL_AGENTS_OFF_CODE = 'EXTERNAL_AGENTS_OFF';

export const EXTERNAL_AGENTS_OFF_MESSAGE =
  'External agents are turned off in Conduit. To let this program use Conduit\'s tools, ' +
  'turn on "Allow external agents" in Conduit\'s Settings, under AI.';

export interface ExternalAgentsDeps {
  /** The saved switch; anything but true is off. */
  readonly allowExternalAgents: () => unknown;
  readonly tokens: { isValid(raw: unknown): boolean };
}

export function callerOf(request: { token?: unknown }, deps: Pick<ExternalAgentsDeps, 'tokens'>): Caller {
  return deps.tokens.isValid(request.token) ? 'conduit' : 'outside';
}

export const EXTERNAL_AGENTS_TURNED_OFF_NOTE = 'External agents were turned off in Conduit.';

/** Called when settings are saved: turning the switch off denies what external agents still wait on. */
export function externalAgentsSettingChanged(
  before: unknown,
  after: unknown,
  queue: { denyFromOutside(note: string | null): void },
): void {
  if (before === true && after !== true) queue.denyFromOutside(EXTERNAL_AGENTS_TURNED_OFF_NOTE);
}

export function externalAgentsRefusal(caller: Caller, deps: Pick<ExternalAgentsDeps, 'allowExternalAgents'>): IpcResponse | null {
  if (caller === 'conduit' || deps.allowExternalAgents() === true) return null;
  return errorResponse(EXTERNAL_AGENTS_OFF_CODE, EXTERNAL_AGENTS_OFF_MESSAGE);
}
