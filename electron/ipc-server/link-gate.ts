/**
 * The app's side of the agent link on one connection: answer the helper's hello with proof of the
 * link key, then take the request only if it proves the key in turn.
 */

import { answerLine, helperProof, newChallenge, parseHello, proofMatches } from '../services/agent-link/link-proof.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';

export type LinkStep =
  | { readonly kind: 'answer'; readonly line: string }
  | { readonly kind: 'request'; readonly request: Record<string, unknown> }
  | { readonly kind: 'refuse'; readonly response: IpcResponse };

const HELPER_TOO_OLD = errorResponse(
  'AGENT_LINK_REQUIRED',
  'This agent helper is older than the Conduit app. Restart the agent so it starts the helper that came with this app.',
);
const NOT_THIS_USERS_HELPER = errorResponse(
  'AGENT_LINK_REFUSED',
  "Conduit only takes requests from an agent helper that holds this user's agent link key.",
);

function parseRequest(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' ? (value as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
}

/** Steps through one connection's lines: the hello, then the request. */
export function linkGate(key: string, appChallenge: string = newChallenge()): (line: string) => LinkStep {
  let greeted = false;
  return (line) => {
    if (!greeted) {
      const challenge = parseHello(line);
      if (challenge === null) return { kind: 'refuse', response: HELPER_TOO_OLD };
      greeted = true;
      return { kind: 'answer', line: answerLine(key, challenge, appChallenge) };
    }
    const parsed = parseRequest(line);
    if (parsed === null) return { kind: 'refuse', response: errorResponse('PARSE_ERROR', 'The request is not a JSON object') };
    const { link, ...request } = parsed;
    if (!proofMatches(helperProof(key, appChallenge), link)) return { kind: 'refuse', response: NOT_THIS_USERS_HELPER };
    return { kind: 'request', request };
  };
}
