import type { WebSocket } from 'ws';

/** Pings in a row a peer may send while its socket is past the limit before it is closed. */
export const UNANSWERED_PINGS_MAX = 3;
const CLOSE_POLICY = 1008;

/**
 * Answers a peer's pings itself, for a socket made with `autoPong: false`: only while the socket's
 * send queue is under `limitBytes`, so a peer that pings without reading cannot grow it. One that
 * keeps pinging past the limit is closed with 1008.
 */
export function answerPings(ws: WebSocket, limitBytes: number): void {
  let unanswered = 0;
  ws.on('ping', (data) => {
    if (ws.bufferedAmount < limitBytes) {
      unanswered = 0;
      ws.pong(data);
    } else if (++unanswered > UNANSWERED_PINGS_MAX && ws.readyState === ws.OPEN) {
      ws.close(CLOSE_POLICY, 'too many pings');
    }
  });
}
