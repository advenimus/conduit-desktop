import WebSocket from 'ws';
import type { OpenRelaySocket } from './relay-link.js';

const MAX_FRAME_BYTES = 65_544;

/**
 * A relay socket on the `ws` package, which (unlike the built-in WebSocket) can send the session
 * header and read the status of a refused upgrade.
 */
export const openRelaySocket: OpenRelaySocket = (url, headers, events) => {
  const ws = new WebSocket(url, { headers, perMessageDeflate: false, maxPayload: MAX_FRAME_BYTES });
  let ended = false;
  const end = (report: () => void) => {
    if (ended) return;
    ended = true;
    report();
  };
  ws.on('open', () => events.onOpen());
  ws.on('ping', () => events.onPing());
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
