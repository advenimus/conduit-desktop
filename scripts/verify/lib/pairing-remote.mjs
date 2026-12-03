// PLACEHOLDER remote for the pairing suite: it stands in for a paired phone. Today it only joins the
// stand-in relay for an account and host id and sends and receives opaque frames. Pairing (QR, short
// code, per-link keys) and the chat requests are added by the changes that build them, and it then
// speaks the real protocol to the real relay.

import WebSocket from 'ws';

const DEFAULT_TIMEOUT_MS = 5_000;

/** Joins the relay as `role` (a remote unless told otherwise) for `account` and `host`. */
export async function connectStandInRemote(relayUrl, { account, host, role = 'remote' }) {
  const url = new URL(relayUrl);
  url.searchParams.set('account', account);
  url.searchParams.set('host', host);
  url.searchParams.set('role', role);
  const socket = new WebSocket(url);
  const queued = [];
  const waiting = [];
  let closed = null;

  socket.on('message', (data) => {
    const frame = new Uint8Array(Buffer.isBuffer(data) ? data : Buffer.concat(data));
    const next = waiting.shift();
    if (next) next.resolve(frame);
    else queued.push(frame);
  });
  socket.on('close', (code, reason) => {
    closed = { code, reason: reason.toString() };
    for (const w of waiting.splice(0)) w.reject(new Error(`the relay closed the link (${code} ${closed.reason})`));
  });

  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', (err) => reject(new Error(`the relay refused the link (${err.message})`)));
  });

  return {
    send(bytes) {
      socket.send(bytes, { binary: true });
    },
    /** The next frame from the other side; rejects after `timeoutMs` with nothing received. */
    nextFrame({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
      if (queued.length > 0) return Promise.resolve(queued.shift());
      if (closed) return Promise.reject(new Error(`the relay closed the link (${closed.code})`));
      return new Promise((resolve, reject) => {
        const entry = { resolve, reject };
        const timer = setTimeout(() => {
          waiting.splice(waiting.indexOf(entry), 1);
          reject(new Error(`no frame within ${timeoutMs} ms`));
        }, timeoutMs);
        entry.resolve = (f) => (clearTimeout(timer), resolve(f));
        entry.reject = (e) => (clearTimeout(timer), reject(e));
        waiting.push(entry);
      });
    },
    received: () => queued.length,
    close() {
      if (closed) return Promise.resolve();
      return new Promise((resolve) => {
        socket.once('close', () => resolve());
        socket.close();
      });
    },
  };
}
