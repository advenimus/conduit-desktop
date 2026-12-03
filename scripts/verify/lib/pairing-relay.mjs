// PLACEHOLDER relay for the pairing suite until the real relay service exists. It runs on
// 127.0.0.1 in the harness process and forwards each frame byte for byte between the remotes and
// the host of one account and one host id. It trusts the account the client names: the real relay
// checks the signed-in session and re-checks it as sessions expire, so scenarios that need that
// stay pending until it exists. It never reads, parses or keeps a frame.

import { WebSocketServer } from 'ws';

export const RELAY_PATH = '/link';
const ROLES = new Set(['host', 'remote']);
export const REFUSED_STATUS = 400;

function linkOf(requestUrl) {
  const url = new URL(requestUrl, 'http://relay');
  if (url.pathname !== RELAY_PATH) return null;
  const account = url.searchParams.get('account') ?? '';
  const host = url.searchParams.get('host') ?? '';
  const role = url.searchParams.get('role') ?? '';
  if (!account || !host || !ROLES.has(role)) return null;
  return { account, host, role };
}

/**
 * Starts the stand-in relay. Clients connect to `${url}?account=<id>&host=<host id>&role=host|remote`.
 * `stats()` counts forwarded and dropped frames, so a scenario can tell "not sent" from "not delivered".
 */
export async function startStandInRelay() {
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    verifyClient: ({ req }, done) => done(linkOf(req.url ?? '') !== null, REFUSED_STATUS, 'account, host and role (host or remote) are required'),
  });
  await new Promise((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });
  const clients = new Set();
  let forwarded = 0;
  let dropped = 0;

  wss.on('connection', (socket, request) => {
    const link = linkOf(request.url ?? '');
    const client = { socket, ...link };
    clients.add(client);
    socket.on('close', () => clients.delete(client));
    socket.on('message', (data, isBinary) => {
      const peers = [...clients].filter(
        (c) => c !== client && c.account === link.account && c.host === link.host && c.role !== link.role,
      );
      if (peers.length === 0) dropped += 1;
      for (const peer of peers) {
        peer.socket.send(data, { binary: isBinary });
        forwarded += 1;
      }
    });
  });

  const { port } = wss.address();
  return {
    url: `ws://127.0.0.1:${port}${RELAY_PATH}`,
    port,
    stats: () => ({ connected: clients.size, forwarded, dropped }),
    close: () =>
      new Promise((resolve) => {
        for (const c of clients) c.socket.terminate();
        wss.close(() => resolve());
      }),
  };
}
