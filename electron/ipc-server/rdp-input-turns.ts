/**
 * An agent's input on one remote desktop goes out in the order it was asked for. RDP types a text
 * letter by letter: a key or a click sent meanwhile would split a line that was checked whole.
 * VNC sends a text in one go, and the user's own input does not come through here.
 */

import { inTurn } from '../services/in-turn.js';

export const RDP_INPUT: ReadonlySet<string> = new Set(['RdpType', 'RdpSendKey', 'RdpClick', 'RdpMouseMove', 'RdpMouseDrag', 'RdpMouseScroll']);

const turns = new WeakMap<object, ReturnType<typeof inTurn>>();

export function inRdpInputTurn<T>(
  request: { readonly type: string; readonly payload?: Record<string, unknown> },
  state: { readonly rdpManager: { get(sessionId: string): object | undefined } },
  send: () => Promise<T>,
): Promise<T> {
  const session = RDP_INPUT.has(request.type) ? state.rdpManager.get(String(request.payload?.connection_id)) : undefined;
  if (!session) return send();
  const turn = turns.get(session) ?? inTurn();
  turns.set(session, turn);
  return turn(send);
}
