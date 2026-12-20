/**
 * How MCP requests meet a session the user took over: until the user hands it back, every request
 * that types, clicks, navigates or closes in it is refused, whichever agent sends it. Reading is
 * still allowed.
 */

import { actingSessionId, isSharedScreenProtocol } from './agent-requests.js';

export const SESSION_TAKEN_OVER_CODE = 'SESSION_TAKEN_OVER';

export interface TakenOverLookup {
  readonly sessionDrivers: { isTakenOver(sessionId: string): boolean };
  readonly mcpConnections: { get(sessionId: string): { readonly name?: string; readonly connection_type: string } | undefined };
}

interface ErrorResponse {
  type: 'Error';
  payload: { code: string; message: string; reason: 'user' };
}

export function sessionTakenOverMessage(name: string | null, connectionType: string | null): string {
  const which = name ? `this session (${name})` : 'this session';
  const reading = connectionType === 'ssh' || connectionType === 'local_shell' ? 'terminal_read_pane' : 'screenshots';
  const second = isSharedScreenProtocol(connectionType) && connectionType !== 'web'
    ? ' Do not open a second login to the same machine.'
    : '';
  return `The user took over ${which} and is driving it by hand. Do not act in it until they hand it back.${second} ` +
    `Tell the user you are waiting for it, or go on with other work. Reading it (${reading}) is still allowed.`;
}

export function sessionTakenOverResponse(state: TakenOverLookup, sessionId: string): ErrorResponse {
  const record = state.mcpConnections.get(sessionId);
  return {
    type: 'Error',
    payload: {
      code: SESSION_TAKEN_OVER_CODE,
      message: sessionTakenOverMessage(record?.name ?? null, record?.connection_type ?? null),
      reason: 'user',
    },
  };
}

/** The refusal for an acting request on a taken-over session, or null when the request may run. */
export function takenOverRefusal(
  request: { type: string; payload?: Record<string, unknown> },
  state: TakenOverLookup,
): ErrorResponse | null {
  const sessionId = actingSessionId(request.type, request.payload);
  if (!sessionId || !state.sessionDrivers.isTakenOver(sessionId)) return null;
  return sessionTakenOverResponse(state, sessionId);
}
