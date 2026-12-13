import WebSocket from 'ws';
import type { OpenRelaySocket } from './relay-link.js';

/** A link frame, plus the lane byte the relay puts in front of a notification lookup's frames. */
const MAX_MESSAGE_BYTES = 65_544 + 1;
/** A ping is answered only while the send queue is under this, so a relay that pings without reading cannot grow it. */
const PONG_QUEUE_LIMIT_BYTES = 1024 * 1024;
const UNANSWERED_PINGS_MAX = 3;
const CLOSE_POLICY = 1008;

/**
 * A relay socket on the `ws` package, which (unlike the built-in WebSocket) can send the session
 * header and read the status of a refused upgrade.
 */
export const openRelaySocket: OpenRelaySocket = (url, headers, events) => {
  const ws = new WebSocket(url, { headers, perMessageDeflate: false, maxPayload: MAX_MESSAGE_BYTES, autoPong: false });
  let ended = false;
  let unanswered = 0;
  const end = (report: () => void) => {
    if (ended) return;
    ended = true;
    report();
  };
  ws.on('open', () => events.onOpen());
  ws.on('ping', (data) => {
    if (ws.bufferedAmount < PONG_QUEUE_LIMIT_BYTES) {
      unanswered = 0;
      ws.pong(data);
    } else if (++unanswered > UNANSWERED_PINGS_MAX && ws.readyState === WebSocket.OPEN) {
      ws.close(CLOSE_POLICY, 'too many pings');
    }
    events.onPing();
  });
  ws.on('message', (data, isBinary) => events.onMessage(data as Buffer, isBinary));
  ws.on('unexpected-response', (_req, res) => {
    const raw = res.headers['retry-after'];
    const retry = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : null;
    res.resume();
    end(() => events.onRefused(res.statusCode ?? 0, retry));
    ws.terminate();
  });
  ws.on('error', () => {});
  ws.on('close', (code) => end(() => events.onClose(code)));
  return {
    send: (data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data, { binary: typeof data !== 'string' });
    },
    close: (code) => ws.close(code),
    terminate: () => ws.terminate(),
  };
};
