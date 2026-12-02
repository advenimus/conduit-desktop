/**
 * The app asks the user before typing a stored secret anywhere but the asset it belongs to, and
 * answers only once they reply. Requests that may raise that question wait with no time limit.
 */

const REF_START = /\{\{(?:secret|cred):/i;

/** Fields of each typing request that the app scans for secret refs. */
const TEXT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  TerminalExecute: ['command'],
  RdpType: ['text'],
  VncType: ['text'],
  WebSessionType: ['text'],
  WebSessionFillInput: ['value'],
  ConnectionOpen: ['username', 'password'],
};

export function mayAskBeforeTyping(request: { type: string; payload?: Record<string, unknown> }): boolean {
  const payload = request.payload ?? {};
  if (request.type === 'ConnectionOpen' && typeof payload.credential_id === 'string' && payload.credential_id) return true;
  if (request.type === 'TerminalSendKeys' && Array.isArray(payload.data)) {
    return REF_START.test(Buffer.from(payload.data as number[]).toString('utf8'));
  }
  return (TEXT_FIELDS[request.type] ?? []).some((f) => typeof payload[f] === 'string' && REF_START.test(payload[f] as string));
}
